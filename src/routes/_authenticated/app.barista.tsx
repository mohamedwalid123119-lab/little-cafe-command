import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Ban, BellRing, Check, ChefHat, Clock3, Printer, RefreshCw, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { recordOrderPrint } from "@/lib/print-record";
import { q } from "@/lib/queries";
import { buildCafePrintHtml, printCafeHtml } from "@/lib/printing";
import { linesForStation } from "@/lib/stations";
import { buildStationRounds, type StationRound } from "@/lib/table-rounds";
import { useTicketSettings } from "@/lib/ticket-settings";
import { useAppPreferences } from "@/components/app-preferences";

const authRoute = getRouteApi("/_authenticated");

type BaristaOrder = {
  id: string;
  order_number: number;
  tenant_id: string;
  branch_id: string;
  cash_session_id?: string | null;
  order_type: string;
  status: string;
  payment_status: string | null;
  barista_status: string;
  barista_preparation_status: string;
  table_label: string | null;
  notes: string | null;
  total: number;
  created_at: string;
  sent_to_barista_at: string | null;
  barista_rejection_reason: string | null;
  subtotal?: number | null;
  discount?: number | null;
  tax?: number | null;
  payment_method?: string | null;
  order_items: Array<{
    id: string;
    product_name: string;
    quantity: number;
    unit_price?: number | null;
    line_total?: number | null;
    notes: string | null;
    station?: string | null;
    round_no?: number | null;
    sent_to_barista_at?: string | null;
    barista_ready_at?: string | null;
  }>;
  /** Shisha lines on this invoice, shown as a note: they are at the shisha station, not here. */
  shisha_line_count?: number;
};

type Branch = { id: string; name: string; is_main: boolean };

/** One round of one ticket: what the station prints, works and closes. */
type BaristaRound = StationRound<BaristaOrder, BaristaOrder["order_items"][number]>;

// Support trail: a station that stops printing can be checked in the browser
// console (window.__cafeosBaristaPrint) without attaching a debugger.
function noteBaristaPrint(entry: Record<string, unknown>) {
  try {
    const target = window as unknown as { __cafeosBaristaPrint?: Array<Record<string, unknown>> };
    const log = Array.isArray(target.__cafeosBaristaPrint) ? target.__cafeosBaristaPrint : [];
    log.push({ at: new Date().toISOString(), ...entry });
    if (log.length > 50) log.splice(0, log.length - 50);
    target.__cafeosBaristaPrint = log;
  } catch {
    // Diagnostics only; never let logging break the print.
  }
}

export const Route = createFileRoute("/_authenticated/app/barista")({
  head: () => ({ meta: [{ title: "Barista Station — CAFE OS" }] }),
  component: Page,
});

function Page() {
  const { user } = authRoute.useRouteContext();
  const { language } = useAppPreferences();
  const ar = language === "ar";
  const tr = (arText: string, enText: string) => ar ? arText : enText;
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];
  const queryClient = useQueryClient();
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [showStopList, setShowStopList] = useState(false);
  const audioContext = useRef<AudioContext | null>(null);
  const latestOrderId = useRef<string | null>(null);
  const hasInitializedOrders = useRef(false);
  const printedOrders = useRef<Set<string>>(new Set());
  const seenOrders = useRef<Set<string>>(new Set());
  const autoPrintInitialized = useRef(false);
  // Paper is the barista's primary channel, so a ticket that did not print has to
  // be visible on the station itself, not only in the console.
  const [printFailures, setPrintFailures] = useState<BaristaRound[]>([]);

  const tenantId = membership?.tenant_id ?? "";
  const role = membership?.role ?? "";
  const canUseStation = role === "owner" || role === "manager" || role === "barista" || Boolean((membership as { support_session_id?: string } | undefined)?.support_session_id);

  const branchesQuery = useQuery({
    queryKey: ["barista-branches", tenantId],
    enabled: Boolean(tenantId && canUseStation),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("branches")
        .select("id, name, is_main")
        .eq("tenant_id", tenantId)
        .eq("is_active", true)
        .order("is_main", { ascending: false })
        .order("name");
      if (error) throw error;
      return (data ?? []) as Branch[];
    },
  });

  const tenantQuery = useQuery({
    queryKey: ["barista-tenant", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("tenants")
        .select("name, currency")
        .eq("id", tenantId)
        .single();
      if (error) throw error;
      return data as { name: string; currency: string };
    },
  });

  const branches = branchesQuery.data ?? [];
  const activeBranchId = membership?.branch_id || selectedBranchId || "";
  // The printed ticket's look comes from ticket_settings: the branch's own row
  // when it has one, otherwise the cafe default. Read failures fall back to the
  // defaults so a settings problem can never stop the paper.
  const ticketSettings = useTicketSettings(tenantId, activeBranchId || null);

  const ordersQuery = useQuery({
    queryKey: ["barista-station-orders", tenantId, activeBranchId],
    enabled: Boolean(tenantId && canUseStation),
    refetchInterval: 4000,
    // The station is usually behind the till's own tab, and React Query stops the
    // interval when a tab is in the background. Without this the queue only moved
    // when someone looked at it, so a ticket could wait minutes.
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      let query = (supabase as any)
        .from("orders")
        .select(`
          id, order_number, tenant_id, branch_id, cash_session_id, order_type, status,
          payment_status, barista_status, barista_preparation_status, table_label, notes, total,
          created_at, sent_to_barista_at, barista_rejection_reason,
          subtotal, discount, tax, payment_method,
          order_items(id, product_name, quantity, unit_price, line_total, notes, station,
            round_no, sent_to_barista_at, barista_ready_at)
        `)
        .eq("tenant_id", tenantId)
        .eq("status", "pending")
        .in("barista_status", ["sent", "accepted"])
        .is("deleted_at", null)
        .order("sent_to_barista_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true })
        .limit(100);
      if (activeBranchId) query = query.eq("branch_id", activeBranchId);
      const { data, error } = await query;
      if (error) throw error;
      // The station is decided by the item's category. The barista queue only carries
      // the barista lines: a shisha line belongs to the shisha screen, and an order with
      // nothing left for the barista is not a barista order at all.
      return ((data ?? []) as BaristaOrder[])
        .map((order) => {
          const baristaLines = linesForStation(order.order_items ?? [], "barista");
          return {
            ...order,
            order_items: baristaLines,
            shisha_line_count: (order.order_items ?? []).length - baristaLines.length,
          };
        })
        .filter((order) => order.order_items.length > 0);
    },
  });

  const orders = ordersQuery.data ?? [];

  // An order stays in this queue until it is paid or voided, even if its shift
  // has closed, so the barista is told when nobody can collect it at the till.
  const sessionsQuery = useQuery({
    queryKey: ["barista-cash-sessions", tenantId, activeBranchId],
    enabled: Boolean(tenantId && canUseStation),
    refetchInterval: 30000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      let query = (supabase as any)
        .from("cash_sessions")
        .select("id, status")
        .eq("tenant_id", tenantId);
      if (activeBranchId) query = query.eq("branch_id", activeBranchId);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as { id: string; status: string }[];
    },
  });

  const closedSessionIds = useMemo(
    () => new Set((sessionsQuery.data ?? []).filter((session) => session.status !== "open").map((session) => session.id)),
    [sessionsQuery.data],
  );
  // A table keeps one bill and sends its additions as further rounds, so the
  // station works a round at a time: the paper, the ready button and the queue
  // column all belong to the round, never to the whole ticket.
  const rounds = useMemo<BaristaRound[]>(() => buildStationRounds<BaristaOrder, BaristaOrder["order_items"][number]>(orders), [orders]);
  const newRounds = useMemo(
    () => rounds.filter((round) => !round.ready && round.order.barista_status === "sent"),
    [rounds],
  );
  const preparingRounds = useMemo(
    () => rounds.filter((round) => !round.ready && round.order.barista_status === "accepted"),
    [rounds],
  );
  const readyRounds = useMemo(() => rounds.filter((round) => round.ready), [rounds]);

  // 86 list: the barista can stop a sold-out item without leaving the station.
  const catalogQuery = useQuery({ ...q.posCatalog(tenantId), enabled: Boolean(tenantId && canUseStation) });
  const variantRows = useMemo(
    () =>
      (catalogQuery.data?.products ?? [])
        .flatMap((product: { name: string; product_variants?: Array<{ id: string; name: string; is_active: boolean }> }) =>
          (product.product_variants ?? []).map((variant) => ({
            id: variant.id,
            name: variant.name,
            productName: product.name,
            isActive: Boolean(variant.is_active),
          })),
        )
        .sort((left, right) => Number(left.isActive) - Number(right.isActive) || left.productName.localeCompare(right.productName)),
    [catalogQuery.data],
  );
  const stoppedCount = variantRows.filter((row) => !row.isActive).length;

  const stopMutation = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => {
      const { error } = await supabase
        .from("product_variants")
        .update({ is_active: active })
        .eq("id", id)
        .eq("tenant_id", tenantId);
      if (error) throw error;
    },
    onSuccess: async (_result, variables) => {
      await queryClient.invalidateQueries({ queryKey: ["pos-catalog", tenantId] });
      toast.success(
        variables.active
          ? tr("تم إرجاع الصنف، هيظهر تاني في البيع والمنيو.", "Item restored and visible again.")
          : tr("تم إيقاف الصنف لحد ما ترجّعه من هنا.", "Item stopped until you restore it here."),
      );
    },
    onError: (error) =>
      toast.error(
        error instanceof Error
          ? error.message
          : tr("تعذر تغيير حالة الصنف.", "Could not change the item status."),
      ),
  });

  function playAlert() {
    const context = audioContext.current;
    if (!context || context.state !== "running") return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    oscillator.frequency.setValueAtTime(660, context.currentTime + 0.16);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.44);
  }

  useEffect(() => {
    if (!ordersQuery.isFetched) return;
    const newest = newRounds[newRounds.length - 1]?.key ?? null;
    if (hasInitializedOrders.current && newest && newest !== latestOrderId.current && soundEnabled) {
      playAlert();
    }
    latestOrderId.current = newest;
    hasInitializedOrders.current = true;
  }, [ordersQuery.isFetched, newRounds, soundEnabled]);

  function markPrintFailure(round: BaristaRound) {
    setPrintFailures((current) => (current.some((entry) => entry.key === round.key) ? current : [...current, round]));
  }

  function clearPrintFailure(key: string) {
    setPrintFailures((current) => (current.length ? current.filter((entry) => entry.key !== key) : current));
  }

  async function printBaristaTicket(round: BaristaRound, options?: { reprint?: boolean }) {
    const order = round.order;
    const html = buildCafePrintHtml({
      kind: "barista_ticket",
      cafeName: tenantQuery.data?.name ?? "CAFE OS",
      currency: tenantQuery.data?.currency ?? "EGP",
      language: ar ? "ar" : "en",
      settings: ticketSettings,
      order: {
        orderNumber: order.order_number,
        orderType: order.order_type,
        tableLabel: order.table_label,
        createdAt: round.sentAt ?? order.created_at,
        notes: order.notes,
        // A round ticket carries the round's own lines and its own total: the
        // bar makes what is on the paper, not the whole bill again.
        subtotal: round.items.reduce((sum, item) => sum + Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)), 0),
        discount: 0,
        tax: 0,
        total: round.items.reduce((sum, item) => sum + Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)), 0),
        paymentMethod: order.payment_method ?? null,
        items: round.items.map((item) => ({
          name: item.product_name,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price ?? 0),
          lineTotal: Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)),
          notes: item.notes ?? null,
        })),
      },
    });

    // record_order_print writes the print request to order_events and returns how
    // many times this round has asked for a barista ticket, so a second station
    // stays quiet. It is the audit trail, not a gate: a refused or failed call
    // must never swallow the ticket the barista needs, so the ticket prints anyway.
    const recorded = await recordOrderPrint(order.id, "barista_ticket", round.round);
    if (recorded === null) {
      noteBaristaPrint({ order: order.order_number, round: round.round, stage: "record-failed", message: "print record failed" });
    } else if (recorded !== 1) {
      noteBaristaPrint({ order: order.order_number, round: round.round, stage: "claimed-elsewhere", count: recorded });
      // A deliberate reprint by the barista prints even though another station
      // already claimed the first ticket; the count is the audit trail only.
      if (!options?.reprint) return;
    } else {
      noteBaristaPrint({ order: order.order_number, round: round.round, stage: "recorded" });
    }

    const frame = printCafeHtml(html, round.key);
    noteBaristaPrint({ order: order.order_number, round: round.round, stage: frame ? "printed" : "print-failed" });
    if (!frame) {
      printedOrders.current.delete(round.key);
      markPrintFailure(round);
      toast.error(tr("تعذرت الطباعة التلقائية.", "Automatic printing failed."));
    } else {
      clearPrintFailure(round.key);
    }
  }

  // Auto-print only orders that arrive while the station is already open. The
  // first completed fetch only records what is on screen, so opening the station
  // in the morning never reprints yesterday's queue.
  useEffect(() => {
    if (!ordersQuery.isFetched) return;
    const keys = rounds.map((round) => round.key);
    if (!autoPrintInitialized.current) {
      keys.forEach((key) => seenOrders.current.add(key));
      autoPrintInitialized.current = true;
      return;
    }
    const fresh = rounds.filter((round) => !seenOrders.current.has(round.key));
    keys.forEach((key) => seenOrders.current.add(key));
    if (fresh.length === 0) return;
    for (const round of fresh) {
      if (printedOrders.current.has(round.key)) continue;
      printedOrders.current.add(round.key);
      void printBaristaTicket(round);
    }
  }, [ordersQuery.isFetched, rounds]);

  async function enableSound() {
    try {
      const AudioContextClass = window.AudioContext;
      if (!AudioContextClass) {
        toast.error(tr("المتصفح لا يدعم التنبيه الصوتي.", "This browser does not support audio alerts."));
        return;
      }
      if (!audioContext.current) audioContext.current = new AudioContextClass();
      await audioContext.current.resume();
      setSoundEnabled(true);
      toast.success(tr("تم تفعيل التنبيه الصوتي.", "Audio alerts enabled."));
      playAlert();
    } catch {
      toast.error(tr("تعذر تفعيل الصوت. تحقق من إعدادات المتصفح.", "Could not enable audio. Check your browser settings."));
    }
  }

  const respondMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await supabase.rpc("respond_to_barista_order", {
        _order: orderId,
        _decision: "accepted",
        _reason: null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success(tr("بدأ تحضير الطلب.", "Preparation started."));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["barista-station-orders", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow", tenantId] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر تحديث حالة الطلب.", "Could not update order status.")),
  });

  // «جاهز» is one press. mark_barista_order_ready does accept + ready in one call
  // and works for a paid order. Until that migration is applied the function does
  // not exist, so fall back to the old two-step calls rather than throwing on
  // every press.
  const readyMutation = useMutation({
    mutationFn: async (round: BaristaRound) => {
      const order = round.order;
      // The round is the unit: pressing ready finishes this round's drinks, and the
      // ticket only reads ready when every round on it is done.
      const roundCall = await (supabase as any).rpc("mark_barista_round_ready", {
        _order: order.id,
        _round: round.round,
      });
      if (!roundCall.error) return "round";
      const missing = roundCall.error.code === "PGRST202"
        || /could not find the function|schema cache/i.test(roundCall.error.message ?? "");
      if (!missing) throw roundCall.error;
      const single = await (supabase as any).rpc("mark_barista_order_ready", { _order: order.id });
      if (!single.error) return "single";
      const singleMissing = single.error.code === "PGRST202"
        || /could not find the function|schema cache/i.test(single.error.message ?? "");
      if (!singleMissing) throw single.error;
      if (order.barista_status === "sent") {
        const accepted = await (supabase as any).rpc("respond_to_barista_order", {
          _order: order.id,
          _decision: "accepted",
          _reason: null,
        });
        if (accepted.error) throw accepted.error;
      }
      const ready = await (supabase as any).rpc("set_barista_preparation_status", {
        _order: order.id,
        _status: "ready",
      });
      if (ready.error) throw ready.error;
      return "two-step";
    },
    onSuccess: async () => {
      toast.success(tr("تم إنهاء التحضير وإبلاغ الكاشير.", "Preparation completed. Cashier notified."));
      await queryClient.invalidateQueries({ queryKey: ["barista-station-orders", tenantId] });
      await queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر إنهاء التحضير.", "Could not complete preparation.")),
  });

  // A paid order has to leave the station when the cup is handed over. Paying it
  // again is impossible (pay_order refuses a paid order), so the station is the
  // only place that can close it.
  const completeMutation = useMutation({
    mutationFn: async (order: BaristaOrder) => {
      const result = await (supabase as any).rpc("complete_paid_order", { _order: order.id });
      if (result.error) throw result.error;
      return result.data as string;
    },
    onSuccess: async () => {
      toast.success(tr("تم تسليم الطلب وإغلاقه.", "Order delivered and closed."));
      await queryClient.invalidateQueries({ queryKey: ["barista-station-orders", tenantId] });
      await queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر تسليم الطلب.", "Could not deliver the order.")),
  });

  if (!membership) {
    return <div dir={ar ? "rtl" : "ltr"} className="p-6 text-center text-muted-foreground">{tr("لا يوجد كافيه مرتبط بحسابك.", "No cafe is linked to your account.")}</div>;
  }

  if (!canUseStation) {
    return (
      <div dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-xl p-6">
        <div className="rounded-2xl border bg-card p-6 text-center">
          <ChefHat className="mx-auto size-10 text-primary" />
          <h1 className="mt-3 text-xl font-black">{tr("محطة الباريستا", "Barista station")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{tr("هذه الشاشة مخصصة للباريستا أو إدارة الكافيه. اطلب من مالك الكافيه مراجعة دور حسابك.", "This screen is for baristas or cafe management. Ask the cafe owner to review your account role.")}</p>
        </div>
      </div>
    );
  }

  if (branchesQuery.isLoading) {
    return <div dir={ar ? "rtl" : "ltr"} className="p-6 text-center text-muted-foreground">{tr("جارٍ تحميل الفروع...", "Loading branches...")}</div>;
  }

  if (branchesQuery.isError) {
    return <div dir={ar ? "rtl" : "ltr"} className="p-6 text-center text-destructive">{tr("تعذر تحميل الفروع:", "Could not load branches:")} {branchesQuery.error.message}</div>;
  }

  if (!branches.length) {
    return <div dir={ar ? "rtl" : "ltr"} className="p-6 text-center text-muted-foreground">{tr("لا يوجد فرع نشط لاستقبال الطلبات.", "No active branch is available to receive orders.")}</div>;
  }

  const orderTypeLabel = (order: BaristaOrder) =>
    order.order_type === "takeaway" ? tr("تيك أواي", "Takeaway") :
    order.order_type === "delivery" ? tr("دليفري", "Delivery") :
    order.table_label ? (ar ? `ترابيزة ${order.table_label}` : `Table ${order.table_label}`) : tr("صالة", "Dine-in");

  const timeLabel = (value: string) =>
    new Date(value).toLocaleTimeString(ar ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit" });

  function OrderCard({ round, accepted, ready }: { round: BaristaRound; accepted: boolean; ready: boolean }) {
    const order = round.order;
    return (
      <article className={`rounded-2xl border bg-card p-4 shadow-sm ${accepted ? "border-emerald-500/40" : "border-amber-500/50"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-black">{tr("طلب", "Order")} #{order.order_number}</span>
              {round.round > 1 && (
                <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
                  {tr(`دور ${round.round}`, `Round ${round.round}`)}
                </span>
              )}
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-bold">{orderTypeLabel(order)}</span>
              {order.payment_status === "paid" && <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">{tr("مدفوع", "Paid")}</span>}
              {order.payment_status !== "paid" && order.cash_session_id && closedSessionIds.has(order.cash_session_id) && (
                <span className="rounded-full bg-amber-500/15 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">{tr("وردية مقفولة · غير محصّلة", "Shift closed · unpaid")}</span>
              )}
              {ready
                ? <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">{order.payment_status === "paid" ? tr("مدفوع وجاهز", "Paid and ready") : tr("جاهز للتحصيل", "Ready for collection")}</span>
                : accepted
                  ? <span className="rounded-full bg-sky-500/10 px-3 py-1 text-xs font-bold text-sky-700 dark:text-sky-300">{tr("قيد التحضير", "Preparing")}</span>
                  : <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">{tr("طلب جديد", "New order")}</span>}
            </div>
            <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
              <Clock3 className="size-3.5" /> {timeLabel(round.sentAt ?? order.sent_to_barista_at ?? order.created_at)}
            </p>
          </div>
          {!accepted && <BellRing className="size-5 text-amber-500" />}
        </div>

        <div className="mt-4 divide-y rounded-xl border">
          {round.items.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-3 p-3">
              <div>
                <p className="font-bold">{item.product_name}</p>
                {item.notes && <p className="mt-1 text-xs text-muted-foreground">{item.notes}</p>}
              </div>
              <span className="shrink-0 rounded-lg bg-muted px-3 py-1 font-black">× {item.quantity}</span>
            </div>
          ))}
        </div>

        {order.shisha_line_count ? (
          <p className="mt-3 rounded-xl bg-amber-500/10 p-3 text-xs font-bold text-amber-800 dark:text-amber-200">
            {tr("أصناف الشيشة في الفاتورة دي عند محطة الشيشة، مش عندك.", "The shisha lines on this invoice are at the shisha station, not here.")}
          </p>
        ) : null}

        {order.notes && (
          <div className="mt-3 rounded-xl bg-amber-500/10 p-3 text-sm">
            <span className="font-bold">{tr("ملاحظات الطلب:", "Order notes:")} </span>{order.notes}
          </div>
        )}

        {!ready && (
          <button
            type="button"
            disabled={readyMutation.isPending}
            onClick={() => readyMutation.mutate(round)}
            className="mt-4 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-lg font-black text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <Check className="size-5" /> {readyMutation.isPending ? tr("جارٍ تحديث الحالة...", "Updating status...") : tr("جاهز", "Ready")}
          </button>
        )}

        {ready && order.payment_status === "paid" && (
          <button
            type="button"
            disabled={completeMutation.isPending}
            onClick={() => completeMutation.mutate(order)}
            className="mt-2 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 text-lg font-black text-white hover:bg-sky-800 disabled:opacity-50"
          >
            <Check className="size-5" /> {completeMutation.isPending ? tr("جارٍ التسليم...", "Delivering...") : tr("تم التسليم", "Delivered")}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            printedOrders.current.delete(round.key);
            void printBaristaTicket(round, { reprint: true });
          }}
          className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-bold"
        >
          <Printer className="size-4" /> {tr("إعادة طباعة التذكرة", "Reprint ticket")}
        </button>

      </article>
    );
  }

  return (
    <div dir={ar ? "rtl" : "ltr"} className="mx-auto w-full max-w-7xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <div>
          <div className="flex items-center gap-2"><ChefHat className="size-6 text-primary" /><h1 className="text-2xl font-black">{tr("محطة الباريستا", "Barista station")}</h1></div>
          <p className="mt-1 text-sm text-muted-foreground">{tr("استقبال الطلبات وبدء تحضيرها ومتابعة جاهزيتها.", "Receive orders, start preparation, and track readiness.")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!membership.branch_id && branches.length > 0 && (
            <select value={activeBranchId} onChange={(event) => setSelectedBranchId(event.target.value)} className="h-10 rounded-lg border bg-background px-3 text-sm">
              <option value="">{tr("كل فروع الكافيه", "All cafe branches")}</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          )}
          <button type="button" onClick={() => void ordersQuery.refetch()} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold">
            <RefreshCw className={`size-4 ${ordersQuery.isFetching ? "animate-spin" : ""}`} /> {tr("تحديث", "Refresh")}
          </button>
          <button type="button" onClick={() => soundEnabled ? setSoundEnabled(false) : void enableSound()} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold">
            {soundEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />}
            {soundEnabled ? tr("الصوت مفعّل", "Sound on") : tr("تفعيل الصوت", "Enable sound")}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("جديد", "New")}</p><p className="mt-1 text-3xl font-black tabular-nums">{newRounds.length + preparingRounds.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("جاهز للتحصيل", "Ready for collection")}</p><p className="mt-1 text-3xl font-black tabular-nums text-emerald-600">{readyRounds.length}</p></div>
      </div>

      {ordersQuery.isError && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{tr("تعذر تحميل الطلبات:", "Could not load orders:")} {ordersQuery.error.message}</div>}

      {printFailures.length > 0 && (
        <section className="rounded-xl border-2 border-red-600 bg-red-50 p-4 dark:bg-red-950/40">
          <h2 className="text-lg font-black text-red-800 dark:text-red-200">
            {tr("تذاكر لم تُطبع", "Tickets that did not print")}
          </h2>
          <p className="mt-1 text-sm text-red-800 dark:text-red-200">
            {tr("هذه الطلبات وصلت ولم تخرج لها تذكرة. أعد المحاولة أو اطبعها من نقطة البيع.", "These orders arrived without a ticket. Retry, or print from the POS.")}
          </p>
          <ul className="mt-3 space-y-2">
            {printFailures.map((round) => (
              <li key={round.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-white p-3 dark:bg-background">
                <span className="font-bold">
                  {tr("طلب", "Order")} #{round.order.order_number}
                  {round.round > 1 ? ` · ${tr(`دور ${round.round}`, `Round ${round.round}`)}` : ""}
                  {" · "}{orderTypeLabel(round.order)} · {timeLabel(round.sentAt ?? round.order.created_at)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    printedOrders.current.delete(round.key);
                    void printBaristaTicket(round);
                  }}
                  className="rounded-lg bg-red-700 px-3 py-2 text-sm font-bold text-white"
                >
                  {tr("إعادة الطباعة", "Retry print")}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-lg font-black">{tr("طلبات جديدة", "New orders")}</h2><span className="text-xs text-muted-foreground">{tr("تحديث تلقائي كل 4 ثوانٍ", "Auto-refresh every 4 seconds")}</span></div>
        {ordersQuery.isLoading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">{tr("جارٍ تحميل الطلبات...", "Loading orders...")}</div>
        ) : newRounds.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{newRounds.map((round) => <OrderCard key={round.key} round={round} accepted={false} ready={false} />)}</div>
        ) : (
          <div className="rounded-xl border border-dashed bg-card p-8 text-center">
            <ChefHat className="mx-auto size-9 text-muted-foreground" />
            <p className="mt-2 font-bold">{tr("لا توجد طلبات جديدة", "No new orders")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{tr("أي طلب يرسله الكاشير سيظهر هنا تلقائيًا.", "Orders sent by the cashier will appear here automatically.")}</p>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-black">{tr("طلبات قيد التحضير", "Orders being prepared")}</h2>
        {preparingRounds.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{preparingRounds.map((round) => <OrderCard key={round.key} round={round} accepted ready={false} />)}</div>
        ) : (
          <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{tr("لا توجد طلبات قيد التحضير.", "No orders are being prepared.")}</p>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-black">{tr("إيقاف صنف خلص (86)", "Stop a sold-out item (86)")}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{tr("الصنف الموقوف بيختفي من البيع والمنيو لحد ما ترجّعه من هنا.", "A stopped item disappears from sales and the menu until you restore it here.")}</p>
          </div>
          <button type="button" onClick={() => setShowStopList((current) => !current)} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold">
            <Ban className="size-4" />
            {showStopList
              ? tr("إخفاء القائمة", "Hide list")
              : tr(`فتح القائمة${stoppedCount ? ` (${stoppedCount} موقوف)` : ""}`, `Open list${stoppedCount ? ` (${stoppedCount} stopped)` : ""}`)}
          </button>
        </div>
        {showStopList && (
          catalogQuery.isLoading ? (
            <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{tr("جارٍ تحميل الأصناف...", "Loading items...")}</p>
          ) : catalogQuery.isError ? (
            <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{tr("تعذر تحميل الأصناف:", "Could not load items:")} {catalogQuery.error.message}</p>
          ) : variantRows.length ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {variantRows.map((row) => (
                <div key={row.id} className={`flex items-center justify-between gap-2 rounded-xl border p-3 ${row.isActive ? "" : "border-red-500/40 bg-red-500/5"}`}>
                  <div className="min-w-0">
                    <p className="truncate font-bold">{row.productName}</p>
                    <p className="truncate text-xs text-muted-foreground">{row.name}</p>
                  </div>
                  <button
                    type="button"
                    disabled={stopMutation.isPending}
                    onClick={() => stopMutation.mutate({ id: row.id, active: !row.isActive })}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold text-white disabled:opacity-50 ${row.isActive ? "bg-red-700" : "bg-emerald-700"}`}
                  >
                    {row.isActive ? <><Ban className="size-3.5" /> {tr("خلص", "Stop")}</> : <><RotateCcw className="size-3.5" /> {tr("رجّع", "Restore")}</>}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{tr("مفيش أصناف متاحة على الحساب ده.", "No items found for this account.")}</p>
          )
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-black">{tr("طلبات جاهزة للتحصيل", "Orders ready for collection")}</h2>
        {readyRounds.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{readyRounds.map((round) => <OrderCard key={round.key} round={round} accepted ready />)}</div>
        ) : (
          <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{tr("لا توجد طلبات جاهزة للتحصيل.", "No orders are ready for collection.")}</p>
        )}
      </section>
    </div>
  );
}

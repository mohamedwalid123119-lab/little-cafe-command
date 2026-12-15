import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Check, Clock3, Flame, Printer, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { recordOrderPrint } from "@/lib/print-record";
import { q } from "@/lib/queries";
import { buildCafePrintHtml, printCafeHtml } from "@/lib/printing";
import { linesForStation } from "@/lib/stations";
import { buildStationRounds, type StationRound } from "@/lib/table-rounds";
import { useStationRing } from "@/lib/station-alerts";
import { PushToggle } from "@/components/push-toggle";
import { useTicketSettings } from "@/lib/ticket-settings";
import { useAppPreferences } from "@/components/app-preferences";

const authRoute = getRouteApi("/_authenticated");

type ShishaOrder = {
  id: string;
  order_number: number;
  tenant_id: string;
  branch_id: string;
  cash_session_id?: string | null;
  order_type: string;
  status: string;
  payment_status: string | null;
  shisha_status: string | null;
  table_label: string | null;
  notes: string | null;
  total: number;
  created_at: string;
  shisha_sent_at: string | null;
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
};

type Branch = { id: string; name: string; is_main: boolean };

// Same support trail as the barista station: a shisha station that stops printing can
// be checked from the browser console (window.__cafeosShishaPrint).
function noteShishaPrint(entry: Record<string, unknown>) {
  try {
    const target = window as unknown as { __cafeosShishaPrint?: Array<Record<string, unknown>> };
    const log = Array.isArray(target.__cafeosShishaPrint) ? target.__cafeosShishaPrint : [];
    log.push({ at: new Date().toISOString(), ...entry });
    if (log.length > 50) log.splice(0, log.length - 50);
    target.__cafeosShishaPrint = log;
  } catch {
    // Diagnostics only; never let logging break the print.
  }
}

/** One round of one ticket: what the shisha station prints, works and closes. */
type ShishaRound = StationRound<ShishaOrder, ShishaOrder["order_items"][number]>;

export const Route = createFileRoute("/_authenticated/app/shisha")({
  head: () => ({ meta: [{ title: "Shisha Station — CAFE OS" }] }),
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
  const ring = useStationRing("shisha");
  const printedOrders = useRef<Set<string>>(new Set());
  const seenOrders = useRef<Set<string>>(new Set());
  const autoPrintInitialized = useRef(false);
  const [printFailures, setPrintFailures] = useState<ShishaRound[]>([]);

  const tenantId = membership?.tenant_id ?? "";
  const role = membership?.role ?? "";
  const canUseStation = role === "owner" || role === "manager" || role === "barista" || role === "shisha"
    || Boolean((membership as { support_session_id?: string } | undefined)?.support_session_id);

  const branchesQuery = useQuery({
    queryKey: ["shisha-branches", tenantId],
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
    queryKey: ["shisha-tenant", tenantId],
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
  const ticketSettings = useTicketSettings(tenantId, activeBranchId || null);

  // A shisha line is on this screen from the moment the till sent the order: there is
  // no acceptance step, so the queue is every pending order that carries shisha lines.
  const ordersQuery = useQuery({
    queryKey: ["shisha-station-orders", tenantId, activeBranchId],
    enabled: Boolean(tenantId && canUseStation),
    refetchInterval: 4000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      let query = (supabase as any)
        .from("orders")
        .select(`
          id, order_number, tenant_id, branch_id, cash_session_id, order_type, status,
          payment_status, shisha_status, table_label, notes, total, created_at, shisha_sent_at,
          subtotal, discount, tax, payment_method,
          order_items(id, product_name, quantity, unit_price, line_total, notes, station,
            round_no, sent_to_barista_at, barista_ready_at)
        `)
        .eq("tenant_id", tenantId)
        .eq("status", "pending")
        .eq("shisha_status", "sent")
        .is("deleted_at", null)
        .order("shisha_sent_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true })
        .limit(100);
      if (activeBranchId) query = query.eq("branch_id", activeBranchId);
      const { data, error } = await query;
      if (error) throw error;
      return ((data ?? []) as ShishaOrder[])
        .map((order) => ({
          ...order,
          order_items: linesForStation(order.order_items ?? [], "shisha"),
        }))
        .filter((order) => order.order_items.length > 0);
    },
  });

  const orders = ordersQuery.data ?? [];
  // One ticket carries the additions as rounds; the shisha station works and
  // prints a round at a time, exactly like the bar.
  const rounds = useMemo<ShishaRound[]>(() => buildStationRounds<ShishaOrder, ShishaOrder["order_items"][number]>(orders), [orders]);

  // A new shisha round rings for thirty seconds, or until this station handles it.
  const latestRoundKey = useRef<string | null>(null);
  const seenRounds = useRef(false);
  useEffect(() => {
    if (!ordersQuery.isFetched) return;
    const newest = rounds[rounds.length - 1]?.key ?? null;
    if (seenRounds.current && newest && newest !== latestRoundKey.current) ring.ring(newest);
    latestRoundKey.current = newest;
    seenRounds.current = true;
  }, [ordersQuery.isFetched, rounds, ring]);

  useEffect(() => {
    if (!ring.ringing) return;
    if (!rounds.some((round) => round.key === ring.ringing)) ring.stop();
  }, [rounds, ring]);

  function markPrintFailure(round: ShishaRound) {
    setPrintFailures((current) => (current.some((entry) => entry.key === round.key) ? current : [...current, round]));
  }

  function clearPrintFailure(key: string) {
    setPrintFailures((current) => (current.length ? current.filter((entry) => entry.key !== key) : current));
  }

  async function printShishaTicket(round: ShishaRound, options?: { reprint?: boolean }) {
    const order = round.order;
    const html = buildCafePrintHtml({
      kind: "shisha_ticket",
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

    // The audit trail, not a gate: a failed record must never swallow the ticket.
    const recorded = await recordOrderPrint(order.id, "shisha_ticket", round.round);
    if (recorded === null) {
      noteShishaPrint({ order: order.order_number, round: round.round, stage: "record-failed", message: "print record failed" });
    } else if (recorded !== 1) {
      noteShishaPrint({ order: order.order_number, round: round.round, stage: "claimed-elsewhere", count: recorded });
      if (!options?.reprint) return;
    } else {
      noteShishaPrint({ order: order.order_number, round: round.round, stage: "recorded" });
    }

    const frame = printCafeHtml(html, round.key);
    noteShishaPrint({ order: order.order_number, round: round.round, stage: frame ? "printed" : "print-failed" });
    if (!frame) {
      printedOrders.current.delete(round.key);
      markPrintFailure(round);
      toast.error(tr("تعذرت الطباعة التلقائية.", "Automatic printing failed."));
    } else {
      clearPrintFailure(round.key);
    }
  }

  // Print only what arrives while the station is open, so opening it in the morning
  // never reprints the queue that is already on screen.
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
      void printShishaTicket(round);
    }
  }, [ordersQuery.isFetched, rounds]);

  const readyMutation = useMutation({
    mutationFn: async (round: ShishaRound) => {
      const order = round.order;
      // The round is the unit: a second round of shisha is its own ticket on this
      // screen, and the ticket only reads ready when every round is done.
      const roundCall = await (supabase as any).rpc("mark_shisha_round_ready", {
        _order: order.id,
        _round: round.round,
      });
      if (!roundCall.error) return;
      const missing = roundCall.error.code === "PGRST202"
        || /could not find the function|schema cache/i.test(roundCall.error.message ?? "");
      if (!missing) throw roundCall.error;
      const { error } = await (supabase as any).rpc("mark_shisha_order_ready", { _order: order.id });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success(tr("تم إنهاء الشيشة وإبلاغ الكاشير.", "Shisha ready. Cashier notified."));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["shisha-station-orders", tenantId] }),
        queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow", tenantId] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر إنهاء الشيشة.", "Could not complete the shisha order.")),
  });

  if (!membership) {
    return <div dir={ar ? "rtl" : "ltr"} className="p-6 text-center text-muted-foreground">{tr("لا يوجد كافيه مرتبط بحسابك.", "No cafe is linked to your account.")}</div>;
  }

  if (!canUseStation) {
    return (
      <div dir={ar ? "rtl" : "ltr"} className="mx-auto max-w-xl p-6">
        <div className="rounded-2xl border bg-card p-6 text-center">
          <Flame className="mx-auto size-10 text-primary" />
          <h1 className="mt-3 text-xl font-black">{tr("محطة الشيشة", "Shisha station")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{tr("هذه الشاشة مخصصة لصنايعي الشيشة أو إدارة الكافيه. اطلب من مالك الكافيه مراجعة دور حسابك.", "This screen is for the shisha station or cafe management. Ask the cafe owner to review your account role.")}</p>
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

  const orderTypeLabel = (order: ShishaOrder) =>
    order.order_type === "takeaway" ? tr("تيك أواي", "Takeaway") :
    order.order_type === "delivery" ? tr("دليفري", "Delivery") :
    order.table_label ? (ar ? `ترابيزة ${order.table_label}` : `Table ${order.table_label}`) : tr("صالة", "Dine-in");

  const timeLabel = (value: string) =>
    new Date(value).toLocaleTimeString(ar ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit" });

  return (
    <div dir={ar ? "rtl" : "ltr"} className="mx-auto w-full max-w-7xl space-y-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <div>
          <div className="flex items-center gap-2"><Flame className="size-6 text-primary" /><h1 className="text-2xl font-black">{tr("محطة الشيشة", "Shisha station")}</h1></div>
          <p className="mt-1 text-sm text-muted-foreground">{tr("أصناف الشيشة توصل هنا فور إرسال الطلب من الكاشير، وتُطبع تذكرتها لوحدها.", "Shisha items arrive here the moment the till sends the order, with their own ticket.")}</p>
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
          <button type="button" onClick={() => (ring.armed ? ring.toggleMute() : void ring.arm())} className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold ${ring.ringing ? "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100" : ""}`}>
            {ring.muted || !ring.armed ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            {!ring.armed ? tr("تفعيل الصوت", "Enable sound") : ring.muted ? tr("الصوت مكتوم", "Sound muted") : tr("الصوت مفعّل", "Sound on")}
          </button>
          <PushToggle tenantId={tenantId} station="shisha" tr={tr} />
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("مطلوب تحضيره", "To prepare")}</p><p className="mt-1 text-3xl font-black tabular-nums">{orders.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("تحديث تلقائي", "Auto-refresh")}</p><p className="mt-1 text-3xl font-black tabular-nums">4s</p></div>
      </div>

      {ordersQuery.isError && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{tr("تعذر تحميل الطلبات:", "Could not load orders:")} {ordersQuery.error.message}</div>}

      {printFailures.length > 0 && (
        <section className="rounded-xl border-2 border-red-600 bg-red-50 p-4 dark:bg-red-950/40">
          <h2 className="text-lg font-black text-red-800 dark:text-red-200">{tr("تذاكر لم تُطبع", "Tickets that did not print")}</h2>
          <p className="mt-1 text-sm text-red-800 dark:text-red-200">{tr("هذه الطلبات وصلت ولم تخرج لها تذكرة. أعد المحاولة أو اطبعها من نقطة البيع.", "These orders arrived without a ticket. Retry, or print from the POS.")}</p>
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
                    void printShishaTicket(round);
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
        <div className="flex items-center justify-between"><h2 className="text-lg font-black">{tr("طلبات الشيشة", "Shisha orders")}</h2><span className="text-xs text-muted-foreground">{tr("تحديث تلقائي كل 4 ثوانٍ", "Auto-refresh every 4 seconds")}</span></div>
        {ordersQuery.isLoading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">{tr("جارٍ تحميل الطلبات...", "Loading orders...")}</div>
        ) : rounds.length ? (
          <div className="grid gap-3 lg:grid-cols-2">
            {rounds.map((round) => {
              const order = round.order;
              return (
              <article key={round.key} className="rounded-2xl border border-amber-500/50 bg-card p-4 shadow-sm">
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
                      <span className="rounded-full bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-700 dark:text-amber-300">{tr("جديد", "New")}</span>
                      {order.payment_status === "paid" && <span className="rounded-full bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">{tr("مدفوع", "Paid")}</span>}
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <Clock3 className="size-3.5" /> {timeLabel(round.sentAt ?? order.shisha_sent_at ?? order.created_at)}
                    </p>
                  </div>
                  <Flame className="size-5 text-amber-500" />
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

                {order.notes && (
                  <div className="mt-3 rounded-xl bg-amber-500/10 p-3 text-sm">
                    <span className="font-bold">{tr("ملاحظات الطلب:", "Order notes:")} </span>{order.notes}
                  </div>
                )}

                <button
                  type="button"
                  disabled={readyMutation.isPending}
                  onClick={() => readyMutation.mutate(round)}
                  className="mt-4 inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 text-lg font-black text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <Check className="size-5" /> {readyMutation.isPending ? tr("جارٍ تحديث الحالة...", "Updating status...") : tr("جاهز", "Ready")}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    printedOrders.current.delete(round.key);
                    void printShishaTicket(round, { reprint: true });
                  }}
                  className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-bold"
                >
                  <Printer className="size-4" /> {tr("إعادة طباعة التذكرة", "Reprint ticket")}
                </button>
              </article>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed bg-card p-8 text-center">
            <Flame className="mx-auto size-9 text-muted-foreground" />
            <p className="mt-2 font-bold">{tr("لا توجد طلبات شيشة", "No shisha orders")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{tr("أي طلب فيه صنف شيشة هيظهر هنا فورًا بعد إرساله من الكاشير.", "Any order with a shisha item appears here as soon as the till sends it.")}</p>
          </div>
        )}
      </section>
    </div>
  );
}

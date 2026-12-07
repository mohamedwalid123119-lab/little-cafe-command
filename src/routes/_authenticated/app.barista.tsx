import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Ban, BellRing, Check, ChefHat, Clock3, Printer, RefreshCw, RotateCcw, Volume2, VolumeX } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { q } from "@/lib/queries";
import { buildCafePrintHtml, printCafeHtml } from "@/lib/printing";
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
    notes: string | null;
  }>;
};

type Branch = { id: string; name: string; is_main: boolean };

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

const AUTO_PRINT_KEY = "cafeos.baristaAutoPrint";
const PRINTER_SETTINGS_PREFIX = "cafe-os-printer-settings-v1";

// The station switch is the setting the print path reads. When nobody has set it
// on this browser yet, the barista printer configured in the settings screen
// decides, so the two screens never contradict each other.
function storedAutoPrintChoice(): boolean | null {
  try {
    const value = window.localStorage.getItem(AUTO_PRINT_KEY);
    if (value === "on") return true;
    if (value === "off") return false;
  } catch {
    // A locked-down browser keeps the in-memory choice for this session only.
  }
  return null;
}

function baristaPrinters(tenantId: string): Array<{ role?: string; enabled?: boolean; autoBarista?: boolean }> {
  if (!tenantId) return [];
  try {
    const raw = window.localStorage.getItem(`${PRINTER_SETTINGS_PREFIX}:${tenantId}`);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((printer) =>
      printer && (printer.role === "barista" || printer.role === "all") && printer.enabled !== false,
    );
  } catch {
    return [];
  }
}

function readAutoPrintChoice(tenantId: string): boolean {
  const stored = storedAutoPrintChoice();
  if (stored !== null) return stored;
  const printers = baristaPrinters(tenantId);
  if (printers.length > 0) return printers.some((printer) => printer.autoBarista !== false);
  return true;
}

// Keep the printer settings screen in step with the station switch, so turning
// automatic tickets off at the station does not leave «تذكرة عند إرسال الطلب»
// ticked on a barista printer.
function syncBaristaPrinterFlag(tenantId: string, enabled: boolean) {
  const printers = baristaPrinters(tenantId);
  if (printers.length === 0) return;
  try {
    const key = `${PRINTER_SETTINGS_PREFIX}:${tenantId}`;
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return;
    const next = parsed.map((printer) =>
      printer && (printer.role === "barista" || printer.role === "all")
        ? { ...printer, autoBarista: enabled }
        : printer,
    );
    window.localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Settings stay unchanged when storage is unavailable.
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
  const [autoPrint, setAutoPrint] = useState(() => readAutoPrintChoice(""));

  const tenantId = membership?.tenant_id ?? "";
  const role = membership?.role ?? "";
  const canUseStation = role === "owner" || role === "barista" || Boolean((membership as { support_session_id?: string } | undefined)?.support_session_id);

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
          order_items(id, product_name, quantity, notes)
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
      return (data ?? []) as BaristaOrder[];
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
  const newOrders = useMemo(() => orders.filter((order) => order.barista_status === "sent"), [orders]);
  const preparingOrders = useMemo(() => orders.filter((order) => order.barista_status === "accepted" && order.barista_preparation_status === "preparing"), [orders]);
  const readyOrders = useMemo(() => orders.filter((order) => order.barista_status === "accepted" && order.barista_preparation_status === "ready"), [orders]);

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
    const newest = newOrders[newOrders.length - 1]?.id ?? null;
    if (hasInitializedOrders.current && newest && newest !== latestOrderId.current && soundEnabled) {
      playAlert();
    }
    latestOrderId.current = newest;
    hasInitializedOrders.current = true;
  }, [ordersQuery.isFetched, newOrders, soundEnabled]);

  function toggleAutoPrint() {
    setAutoPrint((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(AUTO_PRINT_KEY, next ? "on" : "off");
      } catch {
        // A locked-down browser still keeps the in-memory choice for this session.
      }
      syncBaristaPrinterFlag(tenantId, next);
      return next;
    });
  }

  // The tenant is only known after the membership query resolves, and the printer
  // settings are stored per tenant, so settle the switch once it arrives.
  const autoPrintSettled = useRef(false);
  useEffect(() => {
    if (autoPrintSettled.current || !tenantId) return;
    autoPrintSettled.current = true;
    if (storedAutoPrintChoice() !== null) return;
    setAutoPrint(readAutoPrintChoice(tenantId));
  }, [tenantId]);

  async function printBaristaTicket(order: BaristaOrder) {
    const html = buildCafePrintHtml({
      kind: "barista_ticket",
      cafeName: tenantQuery.data?.name ?? "CAFE OS",
      currency: tenantQuery.data?.currency ?? "EGP",
      language: ar ? "ar" : "en",
      order: {
        orderNumber: order.order_number,
        orderType: order.order_type,
        tableLabel: order.table_label,
        createdAt: order.created_at,
        notes: order.notes,
        subtotal: Number(order.subtotal ?? 0),
        discount: Number(order.discount ?? 0),
        tax: Number(order.tax ?? 0),
        total: Number(order.total ?? 0),
        paymentMethod: order.payment_method ?? null,
        items: (order.order_items ?? []).map((item) => ({
          name: item.product_name,
          quantity: Number(item.quantity),
          unitPrice: 0,
          lineTotal: 0,
          notes: item.notes ?? null,
        })),
      },
    });

    // record_order_print writes the print request to order_events and returns how
    // many times this order has asked for a barista ticket, so a second station
    // stays quiet. It is the audit trail, not a gate: a refused or failed call
    // must never swallow the ticket the barista needs, so the ticket prints anyway.
    try {
      const { data, error } = await (supabase as any).rpc("record_order_print", {
        _order: order.id,
        _print_kind: "barista_ticket",
      });
      if (error) {
        noteBaristaPrint({ order: order.order_number, stage: "record-failed", message: error.message });
        console.warn("barista ticket: print request not recorded", error.message);
      } else if (Number(data ?? 0) !== 1) {
        noteBaristaPrint({ order: order.order_number, stage: "claimed-elsewhere", count: Number(data ?? 0) });
        return;
      } else {
        noteBaristaPrint({ order: order.order_number, stage: "recorded" });
      }
    } catch (error) {
      noteBaristaPrint({ order: order.order_number, stage: "record-failed", message: String(error) });
      console.warn("barista ticket: print request not recorded", error);
    }

    const frame = printCafeHtml(html, order.id);
    noteBaristaPrint({ order: order.order_number, stage: frame ? "printed" : "print-failed" });
    if (!frame) {
      printedOrders.current.delete(order.id);
      toast.error(tr("تعذرت الطباعة التلقائية.", "Automatic printing failed."));
    }
  }

  // Auto-print only orders that arrive while the station is already open. The
  // first completed fetch only records what is on screen, so opening the station
  // in the morning never reprints yesterday's queue.
  useEffect(() => {
    if (!ordersQuery.isFetched) return;
    const ids = orders.map((order) => order.id);
    if (!autoPrintInitialized.current) {
      ids.forEach((id) => seenOrders.current.add(id));
      autoPrintInitialized.current = true;
      return;
    }
    const fresh = orders.filter((order) => !seenOrders.current.has(order.id));
    ids.forEach((id) => seenOrders.current.add(id));
    if (!autoPrint || fresh.length === 0) return;
    for (const order of fresh) {
      if (printedOrders.current.has(order.id)) continue;
      printedOrders.current.add(order.id);
      void printBaristaTicket(order);
    }
  }, [ordersQuery.isFetched, orders, autoPrint]);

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

  const readyMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await (supabase as any).rpc("set_barista_preparation_status", {
        _order: orderId,
        _status: "ready",
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success(tr("تم إنهاء التحضير وإبلاغ الكاشير.", "Preparation completed. Cashier notified."));
      await queryClient.invalidateQueries({ queryKey: ["barista-station-orders", tenantId] });
      await queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow", tenantId] });
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : tr("تعذر إنهاء التحضير.", "Could not complete preparation.")),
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

  function OrderCard({ order, accepted, ready }: { order: BaristaOrder; accepted: boolean; ready: boolean }) {
    return (
      <article className={`rounded-2xl border bg-card p-4 shadow-sm ${accepted ? "border-emerald-500/40" : "border-amber-500/50"}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-lg font-black">{tr("طلب", "Order")} #{order.order_number}</span>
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
              <Clock3 className="size-3.5" /> {timeLabel(order.sent_to_barista_at ?? order.created_at)}
            </p>
          </div>
          {!accepted && <BellRing className="size-5 text-amber-500" />}
        </div>

        <div className="mt-4 divide-y rounded-xl border">
          {order.order_items?.map((item) => (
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

        {!accepted && (
          <button
            type="button"
            disabled={respondMutation.isPending}
            onClick={() => respondMutation.mutate(order.id)}
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 font-bold text-white hover:bg-sky-800 disabled:opacity-50"
          >
            <ChefHat className="size-4" /> {respondMutation.isPending ? tr("جارٍ بدء التحضير...", "Starting preparation...") : tr("استلام الطلب وبدء التحضير", "Accept order & start preparation")}
          </button>
        )}

        {accepted && !ready && (
          <button
            type="button"
            disabled={readyMutation.isPending}
            onClick={() => readyMutation.mutate(order.id)}
            className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
          >
            <Check className="size-4" /> {readyMutation.isPending ? tr("جارٍ تحديث الحالة...", "Updating status...") : tr("إنهاء التحضير · جاهز للتحصيل", "Finish preparation · Ready for collection")}
          </button>
        )}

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
          <button type="button" onClick={toggleAutoPrint} className="inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-sm font-bold">
            <Printer className="size-4" />
            {autoPrint ? tr("طباعة تلقائية", "Auto-print on") : tr("الطباعة متوقفة", "Auto-print off")}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("طلبات جديدة", "New orders")}</p><p className="mt-1 text-3xl font-black tabular-nums">{newOrders.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("قيد التحضير", "Preparing")}</p><p className="mt-1 text-3xl font-black tabular-nums text-sky-600">{preparingOrders.length}</p></div>
        <div className="rounded-xl border bg-card p-4"><p className="text-sm text-muted-foreground">{tr("جاهز للتحصيل", "Ready for collection")}</p><p className="mt-1 text-3xl font-black tabular-nums text-emerald-600">{readyOrders.length}</p></div>
      </div>

      {ordersQuery.isError && <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{tr("تعذر تحميل الطلبات:", "Could not load orders:")} {ordersQuery.error.message}</div>}

      <section className="space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-lg font-black">{tr("طلبات جديدة", "New orders")}</h2><span className="text-xs text-muted-foreground">{tr("تحديث تلقائي كل 4 ثوانٍ", "Auto-refresh every 4 seconds")}</span></div>
        {ordersQuery.isLoading ? (
          <div className="rounded-xl border bg-card p-8 text-center text-muted-foreground">{tr("جارٍ تحميل الطلبات...", "Loading orders...")}</div>
        ) : newOrders.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{newOrders.map((order) => <OrderCard key={order.id} order={order} accepted={false} ready={false} />)}</div>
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
        {preparingOrders.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{preparingOrders.map((order) => <OrderCard key={order.id} order={order} accepted ready={false} />)}</div>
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
        {readyOrders.length ? (
          <div className="grid gap-3 lg:grid-cols-2">{readyOrders.map((order) => <OrderCard key={order.id} order={order} accepted ready />)}</div>
        ) : (
          <p className="rounded-xl border border-dashed p-5 text-center text-sm text-muted-foreground">{tr("لا توجد طلبات جاهزة للتحصيل.", "No orders are ready for collection.")}</p>
        )}
      </section>
    </div>
  );
}

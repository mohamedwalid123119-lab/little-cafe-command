
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Receipt, ChefHat, Globe, Check, X } from "lucide-react";
import { toast } from "sonner";
import { createFileRoute, redirect, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { ModulePage } from "@/components/module-page";
import { supabase } from "@/integrations/supabase/client";
import { recordOrderPrint } from "@/lib/print-record";
import { q } from "@/lib/queries";
import {
  addToCart, changeDue, computeTotals, discountAmount, DISCOUNT_TYPES, dominantMethod, isPaidOrder, itemCount,
  MAX_DISCOUNT_PERCENT,
  PAYMENT_METHOD_LABELS, partsFromFields, partsRemaining, partsTotal, removeLine, SELECTABLE_PAYMENT_METHODS,
  saleItems, setQuantity, type CartLine, type DiscountType, type OrderType, type PaymentFields,
  type PaymentMethod, type PaymentPart,
} from "@/lib/pos";
import { PaymentMethodsPanel } from "@/components/pos/payment-methods";
import { groupOpenTableOrders, groupOpenShiftTables, type OpenShiftTable, type OpenShiftTableRow } from "@/lib/table-orders";
import { ShiftClosePanel } from "@/components/pos/shift-close-panel";
import { PosAlerts } from "@/components/pos-alerts";
import { PushToggle } from "@/components/push-toggle";
import { Money, moneyText } from "@/components/money";
import {
  buildCafePrintHtml, buildShiftClosePackHtml, buildShiftItemsReportHtml, buildShiftReportHtml,
  buildRefundSlipHtml, buildTableCustomerBillHtml, printCafeHtml,
  type CafePrintOrder, type ShiftItemsReportInput, type ShiftReportInput, type DrawerOutLine } from "@/lib/printing";
import { buildShiftItemsReportInput, drawerFigures } from "@/lib/shift-report";
import { useAutoPrintReceipt, useTicketSettings } from "@/lib/ticket-settings";
import { useAppPreferences } from "@/components/app-preferences";
import { canAdjustStock, type TenantRole } from "@/lib/permissions";
import {
  deviceId,
  listSales,
  patchSale,
  queueSale,
  removeSale,
  type OfflineSale,
} from "@/lib/offline-sales";
import {
  createLocalShift,
  currentShift,
  ensureLocalShift,
  listShifts,
  patchShift,
  pruneShifts,
  type OfflineShift,
} from "@/lib/offline-shifts";
import { syncOutbox } from "@/lib/offline-sync";

export const Route = createFileRoute("/_authenticated/app/pos")({
  head: () => ({ meta: [{ title: "نقطة البيع — CAFE OS" }] }),
  beforeLoad: async ({ context }) => {
    const memberships = await context.queryClient.ensureQueryData(q.myMemberships(context.user.id));
    if (memberships[0]?.role === "barista") throw redirect({ to: "/app/barista", replace: true });
    // A shisha worker holds the pos module for the station's queries, but the till is
    // not his screen: send him to the shisha station instead of opening the POS.
    if (memberships[0]?.role === "shisha") throw redirect({ to: "/app/shisha", replace: true });
  },
  component: Page,
});

type Screen = "operations" | "sale";

type VariantStockRow = {
  variant_id: string;
  sellable_units: number | null;
  out_of_stock: boolean;
};
type CashMovementRow = {
  id: string;
  movement_type: "withdrawal" | "deposit";
  source: "manual" | "refund" | null;
  amount: number;
  reason: string;
  created_at: string;
  created_by: string;
};

type OrderEventRow = {
  id: string;
  event_type: string;
  details: Record<string, unknown>;
  actor_id: string | null;
  created_at: string;
};

type OrderRow = {
  id: string;
  tenant_id: string;
  branch_id: string;
  cash_session_id?: string | null;
  order_number: number | null;
  order_type: string;
  status: string;
  order_source?: "pos" | "qr";
  online_order_status?: "awaiting_cashier" | "accepted" | "sent" | "cancelled" | null;
  online_order_cancel_reason?: string | null;
  online_order_cancelled_at?: string | null;
  payment_status?: string;
  total: number;
  subtotal?: number;
  discount?: number;
  /** The percentage the discount was taken as, on a bill discounted by percent. */
  discount_percent?: number | null;
  tax?: number;
  service?: number;
  payment_method: string | null;
  created_at: string;
  created_by?: string | null;
  table_label?: string | null;
  notes?: string | null;
  barista_status?: string | null;
  barista_preparation_status?: string | null;
  barista_rejection_reason?: string | null;
  deleted_at?: string | null;
  deleted_by?: string | null;
  refunded_amount?: number | null;
  shisha_status?: string | null;
  order_items?: { id?: string; variant_id: string; product_name: string; quantity: number; unit_price?: number; line_total?: number; notes?: string | null; refunded_quantity?: number | null; station?: string | null }[];
};

type OrderRefundRow = {
  id: string;
  amount: number;
  reason: string;
  restocked: boolean;
  created_at: string;
  actor_id: string | null;
  order_refund_items?: { quantity: number; amount: number; order_item_id: string }[];
};

const money = (n: number, currency: string) => <Money value={Number(n || 0)} currency={currency} />;

/**
 * The drawer difference the way the printed report says it: «عجز 10», «زيادة 10»
 * or «مطابق». A bare minus sign in front of an Arabic figure reads at the wrong
 * end of the number, so the screen names the difference instead.
 */
const varianceLine = (variance: number, currency: string) => {
  if (Math.round(variance * 100) === 0) return "مطابق";
  return (
    <>
      {variance < 0 ? "عجز" : "زيادة"} {money(Math.abs(variance), currency)}
    </>
  );
};

const time = (value: string) =>
  new Date(value).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });

const dateLabel = (value: string) =>
  new Date(value).toLocaleDateString("ar-EG", { day: "2-digit", month: "short", year: "numeric" });

const paymentLabel: Record<string, string> = {
  ...PAYMENT_METHOD_LABELS,
  split: "مقسومة",
};

/**
 * The database refuses a second open ticket for a table and names the ticket that
 * is already open. This reads that refusal so the till can offer to add to it
 * instead of guessing what the cashier meant.
 */
type OpenTableTicket = { orderId: string | null; orderNumber: number | string | null; total: number | null; tableLabel: string | null };

function parseTicketConflict(error: unknown, code: "open_table_ticket" | "target_table_has_ticket"): OpenTableTicket | null {
  const details = (error as { details?: unknown } | null)?.details;
  const raw = typeof details === "string" ? details : null;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { code?: string; order_id?: string; order_number?: number | string; total?: number | string; table_label?: string };
    if (parsed?.code !== code) return null;
    return {
      orderId: parsed.order_id ?? null,
      orderNumber: parsed.order_number ?? null,
      total: parsed.total == null ? null : Number(parsed.total),
      tableLabel: parsed.table_label ?? null,
    };
  } catch {
    return null;
  }
}

function parseOpenTableTicket(error: unknown): OpenTableTicket | null {
  return parseTicketConflict(error, "open_table_ticket");
}

/**
 * The table a ticket is being moved to already carries an open bill. The server
 * names that bill instead of merging the two, so the cashier decides.
 */
function parseTargetTableTicket(error: unknown): OpenTableTicket | null {
  return parseTicketConflict(error, "target_table_has_ticket");
}

/** Thrown when the table already has an open ticket and the cashier must choose. */
class OpenTableTicketError extends Error {
  ticket: OpenTableTicket;
  constructor(ticket: OpenTableTicket) {
    super("open_table_ticket");
    this.ticket = ticket;
  }
}

const typeLabel = (type: string, table?: string | null) =>
  type === "takeaway" ? "تيك أواي" : type === "delivery" ? "دليفري" : `صالة${table ? ` · طاولة ${table}` : ""}`;

/**
 * The server names the ingredient it refused in the sale error:
 * «مخزون غير كافٍ: معسل تفاح — الرصيد المتاح 900.000». The count fix reads that
 * name back so the cashier corrects the ingredient the server actually blocked.
 */
function shortageName(error: string | null): string | null {
  if (!error) return null;
  const name = error.match(/مخزون غير كافٍ:\s*(.+?)\s*—/)?.[1];
  return name ? name.trim() : null;
}

/** The balance the server said was left, when it said one. */
function shortageBalance(error: string | null): number | null {
  if (!error) return null;
  const value = error.match(/الرصيد المتاح\s*(-?\d+(?:\.\d+)?)/)?.[1];
  return value ? Number(value) : null;
}

/**
 * What happens when a sale blocked by stock is cancelled. The cashier refunds the
 * customer by default, because the drink was never made: the drawer is right
 * without a second record. The other choice keeps the cash in the drawer and
 * records it as a deposit, for a cafe that hands out a replacement instead of money.
 */
type ConflictCancelDefault = "refund" | "keep_cash";

function readConflictDefault(): ConflictCancelDefault {
  try {
    return window.localStorage.getItem("cafeos-conflict-cancel-default") === "keep_cash" ? "keep_cash" : "refund";
  } catch {
    return "refund";
  }
}

function writeConflictDefault(value: ConflictCancelDefault) {
  try {
    window.localStorage.setItem("cafeos-conflict-cancel-default", value);
  } catch {
    // A device that refuses local storage keeps the default; nothing else breaks.
  }
}

type ConflictMovementRow = {
  id: string;
  movement_type: string;
  quantity: number;
  notes: string | null;
  created_at: string;
  created_by: string | null;
};

function Page() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];

  if (!membership) return <ModulePage module="pos">لا يوجد فرع مرتبط بحسابك.</ModulePage>;

  return (
    <ModulePage module="pos" wide>
      <Cashier
        tenantId={membership.tenant_id}
        preferredBranch={membership.branch_id}
        canCollect={membership.role !== "captain"}
        canOpenShift={membership.role !== "captain"}
        role={membership.role as TenantRole}
      />
    </ModulePage>
  );
}

type ClosedShiftSummary = {
  closedAt: string;
  openedAt?: string;
  sales: number;
  paidCount: number;
  unpaidCount: number;
  unpaidTotal: number;
  cash: number;
  discount: number;
  /** The same discounts split by kind; empty on a shift that took no percentage discount. */
  discountAmountPart?: number;
  discountPercentPart?: number;
  discountPercentBills?: number;
  tax: number;
  openingBalance: number;
  expected: number;
  counted: number;
  variance: number;
  withdrawals: number;
  deposits: number;
  /** Every method the shift took, biggest first. */
  methods: Array<{ method: string; total: number; orders_count: number }>;
  cashRefunded: number;
  /** Cash expenses paid out of the drawer during the shift. */
  cashExpenses: number;
  /** What left the drawer line by line: withdrawals with their reason, and cash expenses. */
  drawerLines: DrawerOutLine[];
  refundsTotal: number;
  splitCount: number;
  splitTotal: number;
  lateCount: number;
  lateTotal: number;
  /**
   * Every item sold in the shift, and who sold it, for the second sheet at
   * close. Absent when the database never answered, which is not the same as a
   * shift that sold nothing.
   */
  items?: NonNullable<ShiftSummaryPayload["items"]>;
  staff?: NonNullable<ShiftSummaryPayload["staff"]>;
};

/** What public.shift_summary returns: the shift's own figures, added up by the database. */
type ShiftSummaryPayload = {
  session: {
    id: string;
    branch_id: string;
    status: string;
    opened_at: string;
    closed_at: string | null;
    opening_balance: number;
    expected_balance: number | null;
    closing_balance: number | null;
  };
  orders_count: number;
  sales: number;
  discount: number;
  discount_amount_part?: number;
  discount_percent_part?: number;
  discount_percent_bills?: number;
  tax: number;
  methods: Array<{ method: string; orders_count: number; total: number }>;
  drawer: {
    cash_in: number;
    outside: number;
    withdrawals: number;
    deposits: number;
    cash_refunded: number;
    expenses?: number;
    lines?: Array<{ kind?: string | null; amount?: number | null; label?: string | null; at?: string | null; who?: string | null }>;
  };
  refunds: { count: number; total: number };
  split_bills: { count: number; total: number };
  late_orders: { count: number; total: number };
  unpaid: { count: number; total: number };
  items?: Array<{ category?: string | null; name: string; quantity: number; unit_price: number; total: number }>;
  staff?: Array<{ user_id?: string | null; name: string; orders_count?: number; items_count: number; sales?: number }>;
};

function Cashier({ tenantId, preferredBranch, canCollect, canOpenShift, role }: { tenantId: string; preferredBranch: string | null; canCollect: boolean; canOpenShift: boolean; role: TenantRole }) {
  const { user } = Route.useRouteContext();
  // Correcting a balance writes an `adjustment` movement, which the database
  // allows only for the owner and the manager.
  const canFixStock = canAdjustStock(role);
  const canPrintCustomerBill = role === "owner" || role === "manager" || role === "cashier";
  const { language } = useAppPreferences();
  const queryClient = useQueryClient();
  const { data: tenant } = useSuspenseQuery(q.tenant(tenantId));
  const { data: branches } = useSuspenseQuery(q.branches(tenantId));
  const { data: catalog } = useSuspenseQuery(q.posCatalog(tenantId));

  const { data: members = [] } = useQuery({ ...q.members(tenantId), enabled: Boolean(tenantId) });
  // Attribution has to survive a member who never filled in a profile: the role
  // is still the truth about who could have done it, and «مستخدم غير معروف» told
  // the owner nothing.
  const roleLabels: Record<string, string> = {
    owner: "المالك", manager: "المدير", cashier: "الكاشير", barista: "الباريستا", captain: "الكابتن",
  };
  const actorNames = useMemo(
    () => new Map((members as any[]).map((member) => [
      member.user_id,
      member.profile?.full_name?.trim()
        || member.profile?.phone
        || roleLabels[member.role as string]
        || "مستخدم غير معروف",
    ])),
    [members],
  );
  const actorName = (userId?: string | null) => (userId ? actorNames.get(userId) ?? "مستخدم غير معروف" : "النظام");

  const [branchId, setBranchId] = useState(
    preferredBranch ?? branches.find((b) => b.is_main)?.id ?? branches[0]?.id ?? "",
  );

  // Sold out comes from stock, not from a switch someone has to remember to flip:
  // the database says how many of each variant this branch can still make from
  // its recipe's ingredients. A failed read leaves the till selling, because a
  // cashier mid-rush must not be stopped by a settings problem.
  const { data: variantStock = [] } = useQuery({
    queryKey: ["pos-variant-stock", tenantId, branchId],
    enabled: Boolean(tenantId && branchId),
    staleTime: 30_000,
    queryFn: async (): Promise<VariantStockRow[]> => {
      const { data, error } = await (supabase as any)
        .from("v_variant_stock")
        .select("variant_id, sellable_units, out_of_stock")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId);
      if (error) {
        console.warn("variant stock: read failed, the till stays open", error.message);
        return [];
      }
      return (data ?? []) as VariantStockRow[];
    },
  });

  const soldOut = useMemo(
    () => new Set(variantStock.filter((row) => row.out_of_stock).map((row) => row.variant_id)),
    [variantStock],
  );
  const ticketSettings = useTicketSettings(tenantId, branchId || null);
  const autoPrintReceipt = useAutoPrintReceipt(tenantId, branchId || null);
  const [screen, setScreen] = useState<Screen>("operations");
  const [selectedOrder, setSelectedOrder] = useState<OrderRow | null>(null);
  const [refundFormOpen, setRefundFormOpen] = useState(false);
  const [payFields, setPayFields] = useState<PaymentFields>({});
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>("cash");
  const [refundLines, setRefundLines] = useState<Record<string, string>>({});
  const [refundReason, setRefundReason] = useState("");
  const [refundRestock, setRefundRestock] = useState(true);
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [showSummary, setShowSummary] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [tab, setTab] = useState<"all" | "deleted" | "online">("all");
  const [onlineCancelOrderId, setOnlineCancelOrderId] = useState<string | null>(null);
  const [onlineCancelReason, setOnlineCancelReason] = useState("");
  const [search, setSearch] = useState("");
  // The till works in shifts, so the list opens on the open shift. Today is one
  // of the choices in the filter for whoever wants the calendar day.
  const [dateFilter, setDateFilter] = useState("shift");
  const [paymentFilter, setPaymentFilter] = useState("all");
  const [discountFilter, setDiscountFilter] = useState("all");

  const [categoryId, setCategoryId] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState("0");
  // A discount is typed either as money off the bill or as a percentage of it.
  // The fixed amount stays the default, exactly as it behaved before.
  const [discountType, setDiscountType] = useState<DiscountType>("amount");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  // Empty on purpose: a table's payment method is a decision the cashier makes
  // per table. A pre-filled value is how a cash table once went in as "أخرى".
  const [tablePaymentMethod, setTablePaymentMethod] = useState<PaymentMethod | "">("");
  // Settling a table from the close screen is its own decision: it must not
  // inherit whatever method the last single bill happened to use.
  const [shiftTableMethod, setShiftTableMethod] = useState<PaymentMethod | "">("");
  const [orderType, setOrderType] = useState<OrderType>("dine_in");
  const [deliveryName, setDeliveryName] = useState("");
  const [deliveryPhone, setDeliveryPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [tableLabel, setTableLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [received, setReceived] = useState("");
  const [openingBalance, setOpeningBalance] = useState("0");
  const [closingBalance, setClosingBalance] = useState("");
  const [closingNote, setClosingNote] = useState("");
  const [closedShiftSummary, setClosedShiftSummary] = useState<ClosedShiftSummary | null>(null);
  // The table already has an open ticket: the till asks before it adds to it.
  const [openTablePrompt, setOpenTablePrompt] = useState<OpenTableTicket | null>(null);
  const appendToOpenTable = useRef(false);
  /** The open bill on this table the cashier chose to add to, when there is one. */
  const [appendTarget, setAppendTarget] = useState<string | null>(null);
  // Moving an open ticket to another table, and taking one line off it. Both used
  // to be done by hand on the database at a live cafe, so the till does them now.
  const [moveTableOpen, setMoveTableOpen] = useState(false);
  const [moveTableTarget, setMoveTableTarget] = useState("");
  const [moveTableConflict, setMoveTableConflict] = useState<OpenTableTicket | null>(null);
  const [removeLineTarget, setRemoveLineTarget] = useState<{ id: string; name: string } | null>(null);
  const [removeLineReason, setRemoveLineReason] = useState("");
  // 'refund' is a withdrawal that stands for money handed back to a guest: the
  // drawer subtracts it, the expenses screen must not list it as spending.
  const [reopenFormOpen, setReopenFormOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [movementType, setMovementType] = useState<"withdrawal" | "deposit" | "refund">("withdrawal");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementReason, setMovementReason] = useState("");
  const [message, setMessage] = useState("");
  // Bumped when the server refuses an offline sale, so the till can ring for it.
  const [refusedAt, setRefusedAt] = useState(0);

  // Selling with no connection: the queue lives on the device, so a reload in
  // the middle of a service does not lose a sale the customer already paid for.
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [queuedSales, setQueuedSales] = useState<OfflineSale[]>([]);
  // The device's own record of the shifts it opened and closed, including the ones
  // that have not reached the server yet. A shift is the drawer's unit, so its
  // open, its sales and its close replay together.
  const [localShifts, setLocalShifts] = useState<OfflineShift[]>([]);
  const [queueOpen, setQueueOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const [conflictDefault, setConflictDefault] = useState<ConflictCancelDefault>(() => readConflictDefault());
  const [conflictBusy, setConflictBusy] = useState<string | null>(null);
  // Fixing the count of the ingredient that blocked a queued sale, without
  // leaving the till screen.
  const [stockFix, setStockFix] = useState<{
    saleId: string;
    name: string;
    ingredientId: string | null;
    balance: number | null;
    baseUnit: string;
    /** Why the count is short: the last movements on this ingredient, who and from where. */
    movements: ConflictMovementRow[];
    reviewMessage: string | null;
  } | null>(null);
  const [stockFixCount, setStockFixCount] = useState("");
  const [stockFixNote, setStockFixNote] = useState("");
  const [stockFixBusy, setStockFixBusy] = useState(false);
  const [stockFixMessage, setStockFixMessage] = useState("");

  const pendingSales = useMemo(() => queuedSales.filter((sale) => sale.status !== "done"), [queuedSales]);

  const reloadQueue = useCallback(async () => {
    try {
      setQueuedSales(await listSales());
    } catch (error) {
      console.warn("offline queue: read failed", error);
    }
    try {
      // A closed shift with nothing left to send is dropped after a week, so the
      // device's list stays the shifts that still matter.
      await pruneShifts();
      setLocalShifts(await listShifts());
    } catch (error) {
      console.warn("offline shifts: read failed", error);
    }
  }, []);

  const runSync = useCallback(async () => {
    if (syncingRef.current) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      const result = await syncOutbox();
      await reloadQueue();
      if (result.sent > 0) {
        setMessage(`تم رفع ${result.sent} بيعة كانت محفوظة على الجهاز.`);
        await refreshData();
      }
      if (result.shiftsOpened > 0 || result.shiftsClosed > 0) {
        await queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] });
      }
      if (result.held) {
        toast.error(result.held);
      }
      if (result.refused > 0) {
        toast.error(`${result.refused} بيعة السيرفر رفضها. افتح «عرض المعلقة» واقرا السبب.`);
        setRefusedAt(Date.now());
      }
    } catch (error) {
      console.warn("offline queue: sync failed", error);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [reloadQueue, queryClient, tenantId, branchId]);

  useEffect(() => {
    void reloadQueue();
    const goOnline = () => {
      setOnline(true);
      void runSync();
    };
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    const timer = window.setInterval(() => {
      if (navigator.onLine) void runSync();
    }, 30000);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
      window.clearInterval(timer);
    };
  }, [reloadQueue, runSync]);

  /**
   * «راجع المخزون»: the ingredient, its balance now, and the movements that took
   * it down. Two tills selling the same last unit is invisible in a bare error
   * message, so the review shows the sale from the other device that emptied it.
   */
  const openStockFix = useCallback(async (sale: OfflineSale) => {
    const name = shortageName(sale.error);
    setStockFixCount("");
    setStockFixNote("");
    setStockFixMessage("");
    if (!name) {
      toast.error("رسالة السيرفر مش موضحة الخامة الناقصة. راجع المخزون من شاشة المخزون.");
      return;
    }
    setStockFix({
      saleId: sale.id,
      name,
      ingredientId: null,
      balance: shortageBalance(sale.error),
      baseUnit: "",
      movements: [],
      reviewMessage: "جارٍ قراءة رصيد الخامة وحركاتها...",
    });
    try {
      const { data: ingredient } = await (supabase as any)
        .from("ingredients")
        .select("id, name, base_unit")
        .eq("tenant_id", tenantId)
        .ilike("name", name)
        .maybeSingle();
      if (!ingredient) {
        setStockFix((current) => current && current.saleId === sale.id
          ? { ...current, reviewMessage: `مش لاقي خامة اسمها «${name}» في مخزون الفرع. راجع المخزون.` }
          : current);
        return;
      }
      const [{ data: stockRow }, { data: movements, error: movementError }] = await Promise.all([
        (supabase as any)
          .from("v_ingredient_stock")
          .select("quantity")
          .eq("tenant_id", tenantId)
          .eq("branch_id", branchId)
          .eq("ingredient_id", ingredient.id)
          .maybeSingle(),
        (supabase as any)
          .from("inventory_movements")
          .select("id, movement_type, quantity, notes, created_at, created_by")
          .eq("tenant_id", tenantId)
          .eq("ingredient_id", ingredient.id)
          .order("created_at", { ascending: false })
          .limit(6),
      ]);
      setStockFix({
        saleId: sale.id,
        name: ingredient.name,
        ingredientId: ingredient.id,
        balance: Number(stockRow?.quantity ?? 0),
        baseUnit: ingredient.base_unit ?? "",
        movements: (movements ?? []) as ConflictMovementRow[],
        reviewMessage: movementError ? "اتقرأ الرصيد، لكن حركات المخزون مش ظاهرة دلوقتي." : null,
      });
    } catch (error) {
      console.warn("offline queue: stock review read failed", error);
      setStockFix((current) => current && current.saleId === sale.id
        ? { ...current, reviewMessage: "تعذر قراءة رصيد الخامة. جرب تاني أو راجع المخزون." }
        : current);
    }
  }, [tenantId, branchId]);

  /**
   * Closes the owner's record of a conflict once the cashier decided it, so the
   * reports page shows a resolution instead of a permanently open item. Best
   * effort: a database without the table yet keeps the till working.
   */
  const markConflictResolved = useCallback(async (sale: OfflineSale, status: "adjusted" | "refunded" | "cash_kept") => {
    try {
      const { error } = await (supabase as any)
        .from("offline_stock_conflicts")
        .update({ status, resolved_by: user.id, resolved_at: new Date().toISOString() })
        .eq("tenant_id", tenantId)
        .eq("device_id", sale.deviceId)
        .eq("local_number", sale.localNumber);
      if (error) console.warn("stock conflict not updated", error.message);
    } catch (error) {
      console.warn("stock conflict update failed", error);
    }
  }, [tenantId, user.id]);

  const saveStockFix = useCallback(async () => {
    if (!stockFix?.ingredientId) return;
    const counted = Number(stockFixCount);
    if (!Number.isFinite(counted) || counted < 0) {
      setStockFixMessage("اكتب الرصيد الفعلي بالعد (صفر أو أكتر).");
      return;
    }
    const balance = stockFix.balance ?? 0;
    const delta = Math.round((counted - balance) * 1000) / 1000;
    if (delta <= 0) {
      setStockFixMessage("الرصيد اللي كتبته مش أكبر من المسجل، فمش هيزود المخزون. الهالك والتالف بيتسجلوا من شاشة المخزون.");
      return;
    }
    setStockFixBusy(true);
    setStockFixMessage("");
    try {
      const { data: ingredient } = await (supabase as any)
        .from("ingredients")
        .select("cost_per_base_unit")
        .eq("id", stockFix.ingredientId)
        .single();
      const { data: movement, error } = await (supabase as any)
        .from("inventory_movements")
        .insert({
          tenant_id: tenantId,
          branch_id: branchId,
          ingredient_id: stockFix.ingredientId,
          movement_type: "adjustment",
          quantity: delta,
          unit_cost: Number(ingredient?.cost_per_base_unit ?? 0),
          notes: stockFixNote.trim() || "تصحيح رصيد من شاشة البيع بعد رفض بيعة أوفلاين",
        })
        .select("id")
        .single();
      if (error) throw error;
      if (!movement) throw new Error("لم يتم تسجيل حركة المخزون.");
      const fixedSale = queuedSales.find((row) => row.id === stockFix.saleId);
      if (fixedSale) await markConflictResolved(fixedSale, "adjusted");
      setMessage(`تم تعديل مخزون ${stockFix.name} بـ +${delta} ${stockFix.baseUnit}. جارٍ إعادة رفع البيعة...`);
      setStockFix(null);
      setStockFixMessage("");
      await runSync();
      await reloadQueue();
      await refreshData();
    } catch (error) {
      const detail = error instanceof Error ? error.message : "تعذر حفظ تعديل المخزون.";
      setStockFixMessage(detail);
      toast.error(detail);
    } finally {
      setStockFixBusy(false);
    }
  }, [stockFix, stockFixCount, stockFixNote, tenantId, branchId, queuedSales, runSync, reloadQueue, markConflictResolved]);

  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");

  const { data: session, isLoading: sessionLoading } = useQuery({
    ...q.openSession(tenantId, branchId),
    enabled: Boolean(branchId),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
  });

  // The shift this till is working under. The server row wins when there is one:
  // a shift belongs to the branch, so another till may have opened it. With no
  // connection there is no row to read, and the device's own record is the shift.
  const deviceShift = useMemo(() => currentShift(localShifts.filter((shift) => shift.branchId === branchId)), [localShifts, branchId]);
  const shiftOpen = Boolean(session || deviceShift);
  const shiftOnDevice = !session && Boolean(deviceShift);
  const shiftOpenedAt = (session as any)?.opened_at ?? deviceShift?.openedAt ?? null;
  const shiftOpeningBalance = session ? Number((session as any).opening_balance) : (deviceShift?.openingBalance ?? 0);
  const shiftClosingQueued = Boolean(deviceShift?.closedAt);
  // With no server row, the expected drawer is worked out on the device from the
  // cash sales it holds. It is shown as a device figure, never as the drawer of record.
  const deviceExpectedBalance = useMemo(() => {
    if (!deviceShift) return null;
    const cash = queuedSales
      .filter((sale) => sale.localShiftId === deviceShift.id && sale.method === "cash")
      .reduce((sum, sale) => sum + Number(sale.total || 0), 0);
    return Math.round((deviceShift.openingBalance + cash) * 100) / 100;
  }, [deviceShift, queuedSales]);
  // A shift this device thinks is open may have been closed from another till
  // while it was offline. Reading that row keeps the till from selling into a
  // shift that no longer exists, and stops a stale record from blocking the next
  // shift's open.
  useEffect(() => {
    if (!deviceShift?.serverSessionId) return;
    if (session?.id === deviceShift.serverSessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data } = await (supabase as any)
          .from("cash_sessions")
          .select("id, status, closed_at")
          .eq("id", deviceShift.serverSessionId)
          .maybeSingle();
        if (cancelled) return;
        const closed = !data || data.status === "closed";
        if (!closed) return;
        await patchShift(deviceShift.id, {
          state: "closed",
          closedAt: (data?.closed_at as string | null) ?? new Date().toISOString(),
          error: data ? null : "الوردية اتشالت من السيرفر",
        });
        await reloadQueue();
      } catch (error) {
        console.warn("offline shifts: could not read the shift row", error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [deviceShift?.id, deviceShift?.serverSessionId, session?.id, reloadQueue]);

  // What the drawer should hold, from the server when there is a row for it and
  // from the device's own sales when there is not.
  const expectedForClose = session
    ? Number((session as any).expected_balance ?? (session as any).opening_balance)
    : (deviceExpectedBalance ?? 0);

  /**
   * The two honest endings for a sale the stock could not cover. Both remove the
   * sale from the device; they differ in what happens to the cash the customer
   * already paid, and that difference is the drawer.
   */
  const cancelBlockedSale = useCallback(async (sale: OfflineSale, keepCash: boolean) => {
    setConflictBusy(sale.id);
    try {
      if (keepCash) {
        const sessionForCash = session?.id ?? null;
        if (!sessionForCash) {
          toast.error("مفيش وردية مفتوحة على السيرفر. الكاش اللي فضل معاك بيتسجل داخل وردية، افتح وردية الأول.");
          return;
        }
        const { error } = await (supabase as any).from("cash_movements").insert({
          tenant_id: tenantId,
          branch_id: branchId,
          cash_session_id: sessionForCash,
          movement_type: "deposit",
          amount: Number(sale.total),
          reason: `كاش بيعة أوفلاين بدون صنف — ${sale.localNumber} (المخزون خلص وقت الرفع)`,
        });
        if (error) throw error;
        setMessage(`اتسجل ${moneyText(sale.total, { currency: (tenant as { currency?: string } | null)?.currency ?? "EGP" })} إيداع في الوردية (${sale.localNumber}) والبيعة اتشالت من الجهاز.`);
      } else {
        setMessage(`اتلغت البيعة ${sale.localNumber} ورجّعت ${moneyText(sale.total, { currency: (tenant as { currency?: string } | null)?.currency ?? "EGP" })} للعميل. الدرج زي ما هو.`);
      }
      // The draft the upload created is still open on the server. Left there it
      // would block closing the shift, so the ending closes it too.
      if (sale.serverOrderId) {
        const { error } = await (supabase as any).rpc("soft_delete_order", {
          _order: sale.serverOrderId,
          _reason: `بيعة أوفلاين بدون مخزون — ${sale.localNumber}`,
        });
        if (error) console.warn("stock conflict: the draft order was not cancelled", error.message);
      }
      await markConflictResolved(sale, keepCash ? "cash_kept" : "refunded");
      await removeSale(sale.id);
      setStockFix(null);
      await reloadQueue();
      await refreshData();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر إغلاق البيعة المتعارضة.");
    } finally {
      setConflictBusy(null);
    }
  }, [session, tenantId, branchId, tenant, reloadQueue, refreshData, markConflictResolved]);


  // What the open shift has collected, added up by the database: the cash half
  // and the half that never touches the drawer. The close screen shows both so a
  // cashier can see where the money went before typing a count.
  const { data: openShiftSummary } = useQuery<ShiftSummaryPayload | null>({
    queryKey: ["pos-open-shift-summary", session?.id],
    enabled: Boolean(session?.id),
    refetchInterval: 15000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("shift_summary", { _session: session!.id });
      if (error) return null;
      return data as ShiftSummaryPayload;
    },
  });

  const { data: cashMovements = [] } = useQuery<CashMovementRow[]>({
    queryKey: ["pos-cash-movements", tenantId, branchId, session?.id],
    enabled: Boolean(session?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("cash_movements")
        .select("id, movement_type, source, amount, reason, created_at, created_by")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .eq("cash_session_id", session!.id)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as CashMovementRow[];
    },
  });

  const { data: orders = [], refetch: refetchOrders, isFetching, isFetched: ordersFetched } = useQuery<OrderRow[]>({
    queryKey: ["pos-orders-workflow", tenantId, branchId, session?.id],
    // The list is branch-wide so an unpaid ticket stays reachable after its shift
    // closes. Everything shift-scoped below is filtered through sessionOrders.
    enabled: Boolean(tenantId && branchId),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("orders")
        .select(`
          id, tenant_id, branch_id, cash_session_id, order_number, order_type, status, order_source, online_order_status, online_order_cancel_reason, online_order_cancelled_at, payment_status,
          subtotal, discount, discount_percent, tax, service, total, payment_method, created_at, table_label, created_by,
          deleted_at, notes, barista_status, barista_preparation_status, barista_rejection_reason, refunded_amount, shisha_status,
          order_items(id, variant_id, product_name, quantity, unit_price, line_total, notes, refunded_quantity, station, round_no, barista_ready_at)
        `)
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .order("created_at", { ascending: false })
        .limit(200);
      if (error) throw error;
      return (data ?? []) as OrderRow[];
    },
  });

  const { data: orderRefunds = [], refetch: refetchOrderRefunds } = useQuery<OrderRefundRow[]>({
    queryKey: ["pos-order-refunds", tenantId, selectedOrder?.id],
    enabled: Boolean(selectedOrder?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("order_refunds")
        .select("id, amount, reason, restocked, created_at, actor_id, order_refund_items(quantity, amount, order_item_id)")
        .eq("order_id", selectedOrder!.id)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as OrderRefundRow[];
    },
  });

  // A refund is an owner/manager money action on the server; the platform team's
  // support session can open the till but must not see a button it cannot use.
  const { data: canRefundOrder = false } = useQuery<boolean>({
    queryKey: ["can-refund-order", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("can_perform_action", {
        _tenant: tenantId,
        _action: "refund_order_items",
      });
      if (error) return false;
      return data === true;
    },
    staleTime: 60_000,
  });

  // Reopening a collected table is an owner/manager money action on the server,
  // so the button follows the same rule instead of showing for everyone.
  const { data: canReopenOrder = false } = useQuery<boolean>({
    queryKey: ["can-reopen-order", tenantId],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("can_perform_action", {
        _tenant: tenantId,
        _action: "reopen_paid_order",
      });
      if (error) return false;
      return data === true;
    },
    staleTime: 60_000,
  });

  const refundableLines = (selectedOrder?.order_items ?? []).filter(
    (item) => Number(item.quantity) - Number(item.refunded_quantity ?? 0) > 0,
  );
  const orderRefundedTotal = Number(selectedOrder?.refunded_amount ?? 0);

  const { data: onlineOrders = [], refetch: refetchOnlineOrders } = useQuery<OrderRow[]>({
    queryKey: ["pos-online-orders", tenantId, branchId],
    enabled: Boolean(branchId),
    refetchInterval: 5000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("orders")
        .select(`
          id, tenant_id, branch_id, order_number, order_type, status, order_source,
          online_order_status, online_order_cancel_reason, online_order_cancelled_at,
          payment_status, subtotal, discount, tax, total, payment_method, created_at,
          table_label, created_by, deleted_at, notes, barista_status, barista_preparation_status,
          barista_rejection_reason,
          order_items(variant_id, product_name, quantity, unit_price, line_total, notes)
        `)
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .eq("order_source", "qr")
        .in("online_order_status", ["awaiting_cashier", "accepted", "cancelled"])
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return (data ?? []) as OrderRow[];
    },
  });

  const { data: orderEvents = [], isLoading: orderEventsLoading } = useQuery<OrderEventRow[]>({
    queryKey: ["pos-order-events", tenantId, branchId, selectedOrder?.id],
    enabled: Boolean(selectedOrder?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("order_events")
        .select("id, event_type, details, actor_id, created_at")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .eq("order_id", selectedOrder!.id)
        .order("created_at", { ascending: false })
        .limit(30);
      if (error) throw error;
      return (data ?? []) as OrderEventRow[];
    },
  });

  const { data: printCounts = { receipt: 0, barista_ticket: 0, customer_bill: 0 } } = useQuery({
    queryKey: ["pos-order-print-counts", tenantId, branchId, selectedOrder?.id],
    enabled: Boolean(selectedOrder?.id),
    queryFn: async () => {
      const base = () => supabase.from("order_events").select("id", { count: "exact", head: true })
        .eq("tenant_id", tenantId).eq("branch_id", branchId).eq("order_id", selectedOrder!.id)
        .eq("event_type", "order_print_requested");
      const [receipt, ticket, customerBill] = await Promise.all([
        base().contains("details", { print_kind: "receipt" }),
        base().contains("details", { print_kind: "barista_ticket" }),
        base().contains("details", { print_kind: "customer_bill" }),
      ]);
      if (receipt.error) throw receipt.error;
      if (ticket.error) throw ticket.error;
      if (customerBill.error) throw customerBill.error;
      return { receipt: receipt.count ?? 0, barista_ticket: ticket.count ?? 0, customer_bill: customerBill.count ?? 0 };
    },
  });

  // Paid orders that carry no receipt print record: what the printer still owes the
  // cashier. It is read from the database rather than held on the page, so a
  // reload, a second device or a fresh login shows the same list. A barista who
  // refreshes mid-shift must not lose the invoices they still have to print.
  const openSessionId = (session as { id?: string } | null | undefined)?.id ?? null;
  const { data: unprintedOrders = [] } = useQuery<OrderRow[]>({
    queryKey: ["pos-unprinted-paid", tenantId, branchId, openSessionId ?? "recent"],
    enabled: Boolean(tenantId && branchId),
    refetchInterval: 20000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      let request = (supabase as any)
        .from("orders")
        .select("id, order_number, order_type, table_label, created_at, notes, subtotal, discount, discount_percent, tax, total, payment_method, payment_status, status, cash_session_id, order_items(variant_id, product_name, quantity, unit_price, line_total, notes)")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .eq("payment_status", "paid")
        .not("status", "in", '("cancelled","refunded")')
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(60);
      request = openSessionId ? request.eq("cash_session_id", openSessionId) : request.gte("created_at", since);
      const { data: paid, error } = await request;
      if (error) throw error;
      const rows = (paid ?? []) as unknown as OrderRow[];
      if (!rows.length) return [];
      const { data: printed, error: printError } = await (supabase as any)
        .from("order_events")
        .select("order_id")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .eq("event_type", "order_print_requested")
        .contains("details", { print_kind: "receipt" })
        .in("order_id", rows.map((row) => row.id));
      if (printError) throw printError;
      const printedIds = new Set(((printed ?? []) as { order_id: string }[]).map((row) => row.order_id));
      return rows.filter((row) => !printedIds.has(row.id));
    },
  });

  async function recordReceiptPrint(orderId: string): Promise<void> {
    // Quiet by design: a record that fails keeps the invoice in the alert, which is
    // the safe direction, and the cashier is never shown the failure.
    await recordOrderPrint(orderId, "receipt");
  }

  /**
   * The bill's parts as the database holds them. Every receipt reads them here
   * instead of carrying them from the till, so the paper a customer walks out
   * with and a reprint months later are the same document.
   */
  async function fetchOrderPaymentParts(orderId: string): Promise<PaymentPart[]> {
    const { data, error } = await (supabase as any)
      .from("order_payments")
      .select("method, amount")
      .eq("order_id", orderId)
      .order("created_at");
    if (error) return [];
    return ((data ?? []) as { method: string; amount: number }[])
      .map((part) => ({ method: part.method as PaymentMethod, amount: Number(part.amount) }))
      .filter((part) => Number.isFinite(part.amount) && part.amount > 0);
  }

  async function printReceiptFor(order: OrderRow): Promise<boolean> {
    const parts = await fetchOrderPaymentParts(order.id);
    const html = buildCafePrintHtml({
      kind: "receipt",
      language,
      settings: ticketSettings,
      cafeName: (tenant as { name?: string } | null)?.name ?? "CAFE OS",
      currency: (tenant as { currency?: string } | null)?.currency ?? "EGP",
      order: {
        orderNumber: order.order_number ?? "—",
        orderType: order.order_type,
        tableLabel: order.table_label ?? null,
        createdAt: order.created_at,
        notes: order.notes ?? null,
        subtotal: Number(order.subtotal ?? 0),
        discount: Number(order.discount ?? 0),
        discountPercent: order.discount_percent != null ? Number(order.discount_percent) : null,
        tax: Number(order.tax ?? 0),
        service: Number(order.service ?? 0),
        total: Number(order.total ?? 0),
        paymentMethod: order.payment_method ?? null,
        paymentParts: parts,
        cashierName: actorName(order.created_by),
        items: (order.order_items ?? []).map((item) => ({
          name: item.product_name,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price ?? 0),
          lineTotal: Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)),
          notes: item.notes ?? null,
        })),
      },
    });
    const frame = printCafeHtml(html, order.id);
    if (!frame) {
      // Nothing is recorded, so the invoice stays in the unprinted list until
      // someone prints it or confirms they printed it by hand.
      toast.error("تم التحصيل، لكن لم تُطبع الفاتورة. اطبعها من قائمة الفواتير غير المطبوعة.");
      await queryClient.invalidateQueries({ queryKey: ["pos-unprinted-paid", tenantId, branchId] });
      return false;
    }
    // The paper came out: record it, so the alert clears and stays cleared after a
    // reload or from another device.
    await recordReceiptPrint(order.id);
    await queryClient.invalidateQueries({ queryKey: ["pos-unprinted-paid", tenantId, branchId] });
    return true;
  }

  async function printSelectedOrder(kind: "receipt" | "barista_ticket" | "customer_bill") {
    if (!selectedOrder) return;
    if (kind === "customer_bill" && (selectedOrder.deleted_at || ["cancelled", "refunded"].includes(selectedOrder.status))) {
      toast.error("لا يمكن طباعة فاتورة مؤقتة لطلب ملغي أو مرتجع."); return;
    }
    if (kind === "receipt" && selectedOrder.payment_status !== "paid") {
      toast.error("لا يمكن طباعة فاتورة تحصيل قبل إتمام الدفع.");
      return;
    }
    if (kind === "barista_ticket" && (selectedOrder.status !== "pending" || !["sent", "accepted"].includes(selectedOrder.barista_status ?? ""))) {
      toast.error("تذكرة التحضير متاحة للطلبات المرسلة للباريستا فقط.");
      return;
    }
    // A reprint reads the parts the bill was actually paid with, so it carries the
    // same breakdown as the copy the customer left with.
    const parts = kind === "receipt" ? await fetchOrderPaymentParts(selectedOrder.id) : [];
    const printWindow = window.open("", "_blank", "width=420,height=720");
    if (!printWindow) {
      toast.error("المتصفح منع نافذة الطباعة. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.");
      return;
    }
    printWindow.document.open();
    printWindow.document.write(buildCafePrintHtml({
      kind,
      language,
      settings: ticketSettings,
      cafeName: tenant.name,
      currency: tenant.currency,
      order: {
        orderNumber: selectedOrder.order_number ?? "—",
        orderType: selectedOrder.order_type,
        tableLabel: selectedOrder.table_label ?? null,
        createdAt: selectedOrder.created_at,
        notes: selectedOrder.notes ?? null,
        subtotal: Number(selectedOrder.subtotal ?? 0),
        discount: Number(selectedOrder.discount ?? 0),
        discountPercent: selectedOrder.discount_percent != null ? Number(selectedOrder.discount_percent) : null,
        tax: Number(selectedOrder.tax ?? 0),
        total: Number(selectedOrder.total ?? 0),
        refundedAmount: Number(selectedOrder.refunded_amount ?? 0),
        paymentMethod: selectedOrder.payment_method ?? null,
        paymentParts: parts,
        cashierName: actorName(selectedOrder.created_by),
        items: (selectedOrder.order_items ?? []).map((item) => ({
          name: item.product_name,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price ?? 0),
          lineTotal: Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)),
          notes: item.notes ?? null,
        })),
      },
    }));
    printWindow.document.close();
    printWindow.focus();
    window.setTimeout(() => printWindow.print(), 250);

    const printed = await recordOrderPrint(selectedOrder.id, kind);
    if (printed === null) {
      // The document is already on its way to the printer. A failed audit record is
      // logged quietly instead of being handed to the cashier mid-shift.
      toast.success("تم إرسال المستند للطباعة.");
      return;
    }
    toast.success(`تم إرسال المستند للطباعة. عدد مرات الإرسال: ${printed}`);
    await queryClient.invalidateQueries({ queryKey: ["pos-order-print-counts", tenantId, branchId, selectedOrder.id] });
    await queryClient.invalidateQueries({ queryKey: ["pos-order-events", tenantId, branchId, selectedOrder.id] });
  }

  function printTableCustomerBill(tableLabel: string, tableOrders: OrderRow[]) {
    const tickets: CafePrintOrder[] = tableOrders.map(order => ({
      orderNumber: order.order_number ?? "—", orderType: order.order_type, tableLabel: order.table_label ?? tableLabel,
      createdAt: order.created_at, notes: order.notes ?? null, subtotal: Number(order.subtotal ?? 0),
      discount: Number(order.discount ?? 0), discountPercent: order.discount_percent != null ? Number(order.discount_percent) : null,
      tax: Number(order.tax ?? 0), service: Number(order.service ?? 0), total: Number(order.total ?? 0),
      refundedAmount: Number(order.refunded_amount ?? 0),
      paymentMethod: order.payment_method ?? null,
      items: (order.order_items ?? []).map(item => ({ name: item.product_name, quantity: Number(item.quantity),
        unitPrice: Number(item.unit_price ?? 0), lineTotal: Number(item.line_total ?? Number(item.unit_price ?? 0) * Number(item.quantity)), notes: item.notes ?? null })),
    }));
    const popup = window.open("", "_blank", "width=420,height=720");
    if (!popup) { toast.error("المتصفح منع نافذة الطباعة. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة."); return; }
    popup.document.open();
    popup.document.write(buildTableCustomerBillHtml({ cafeName: tenant.name, currency: tenant.currency, language, settings: ticketSettings, tableLabel, tickets }));
    popup.document.close(); popup.focus(); window.setTimeout(() => popup.print(), 250);
    void Promise.all(tableOrders.map(order => recordOrderPrint(order.id, "customer_bill"))).then(async () => {
      await Promise.all(tableOrders.map(order => queryClient.invalidateQueries({ queryKey: ["pos-order-print-counts", tenantId, branchId, order.id] })));
      await queryClient.invalidateQueries({ queryKey: ["pos-order-events", tenantId, branchId] });
    });
  }

  const eventLabel: Record<string, string> = {
    order_created: "إنشاء الطلب",
    order_updated: "تعديل الطلب",
    order_soft_deleted: "نقل إلى المحذوفات",
    order_restored: "استعادة الطلب",
    order_deleted: "حذف نهائي",
    order_print_requested: "طلب طباعة",
    online_order_accepted: "قبول طلب أونلاين",
    online_order_sent_to_barista: "إرسال طلب أونلاين للباريستا",
    online_order_cancelled: "إلغاء طلب أونلاين",
    barista_preparation_status_changed: "إنهاء تحضير الطلب",
    item_added: "إضافة صنف",
    item_updated: "تعديل صنف",
    item_removed: "حذف صنف",
    table_moved: "نقل الطاولة",
  };

  // What the cashier typed, as money. A percentage is read on the bill's items
  // before the discount, and the database repeats the same rule when it saves.
  const discountPercentValue = discountType === "percent" ? Number(discount) || 0 : null;
  const discountPercentInvalid = discountPercentValue != null && discountPercentValue > MAX_DISCOUNT_PERCENT;
  const totals = useMemo(
    () => computeTotals(cart, Number(discount) || 0, Number(tenant.vat_percent) || 0, tenant.prices_include_vat, Number(tenant.service_percent) || 0, discountPercentValue),
    [cart, discount, discountPercentValue, tenant.vat_percent, tenant.prices_include_vat, tenant.service_percent],
  );

  /**
   * The discount as the two database calls take it: a fixed amount, or a
   * percentage. A percentage of zero is no discount, so it goes in as an amount
   * and the bill is left with nothing to explain.
   */
  function discountForRpc(): { _discount: number | null; _discount_percent: number | null } {
    const typed = Number(discount) || 0;
    if (discountType === "percent" && typed > 0) {
      return { _discount: null, _discount_percent: Math.min(typed, MAX_DISCOUNT_PERCENT) };
    }
    return { _discount: typed, _discount_percent: null };
  }

  function assertDiscountValid() {
    if (discountPercentInvalid) {
      throw new Error(`نسبة الخصم لا تزيد عن ${MAX_DISCOUNT_PERCENT}%.`);
    }
  }

  const products = useMemo(() => {
    if (!categoryId) return [];
    const term = productSearch.trim().toLowerCase();
    return catalog.products.flatMap((product) => {
      if (product.category_id !== categoryId) return [];
      return (product.product_variants ?? [])
        .filter((variant) => variant.is_active)
        .filter((variant) => `${product.name} ${variant.name ?? ""}`.toLowerCase().includes(term))
        .map((variant) => ({
          id: variant.id,
          name: variant.name && variant.name !== product.name ? `${product.name} - ${variant.name}` : product.name,
          price: Number(variant.selling_price),
          soldOut: soldOut.has(variant.id),
        }));
    });
  }, [catalog.products, categoryId, productSearch, soldOut]);

  const createOrderMutation = useMutation({
    mutationFn: async () => {
      if (!branchId) throw new Error("اختر الفرع أولاً.");
      if (!session?.id) throw new Error("لا توجد وردية مفتوحة.");
      if (!cart.length) throw new Error("السلة فارغة.");
      assertDiscountValid();
      const soldOutLine = cart.find((line) => soldOut.has(line.variantId));
      if (soldOutLine) throw new Error(`«${soldOutLine.name}» نفدت كميته. شيله من السلة قبل إرسال الطلب.`);
      if (orderType === "dine_in" && !tableLabel.trim()) throw new Error("اكتب رقم الطاولة.");
      if (orderType === "delivery") {
        if (!deliveryName.trim()) throw new Error("اكتب اسم العميل للتوصيل.");
        if (deliveryPhone.trim().length < 6) throw new Error("اكتب رقم تليفون العميل.");
        if (!deliveryAddress.trim()) throw new Error("اكتب عنوان التوصيل.");
      }

      // The bill the cashier picked, if the table is carrying one: the new lines
      // join it as the next round instead of the till opening a second ticket.
      const target = !editingOrderId && appendTarget
        && openTicketsForTable.some((ticket) => ticket.id === appendTarget)
        ? appendTarget
        : null;
      const createTicket = (append: boolean) => (supabase as any).rpc("create_draft_order", {
        _tenant: tenantId,
        _branch: branchId,
        _items: saleItems(cart),
        _order_type: orderType,
        _table_label: tableLabel.trim() || null,
        ...discountForRpc(),
        _notes: notes.trim() || null,
        _append: append,
        ...(target ? { _append_order: target } : {}),
      });

      const append = appendToOpenTable.current || Boolean(target);
      let { data: orderId, error } = await createTicket(append);

      // The table already has an open ticket. The guest keeps one bill, so the
      // cashier is asked whether to add to it instead of the till opening a second.
      if (error && !append) {
        const openTicket = parseOpenTableTicket(error);
        if (openTicket) throw new OpenTableTicketError(openTicket);
      }
      if (error) throw error;
      appendToOpenTable.current = false;

      await saveDeliveryDetails(orderId as string);

      const { error: sendError } = await (supabase as any).rpc("send_order_to_barista", { _order: orderId });
      if (sendError) throw new Error(`تم حفظ الطلب، لكن تعذر إرسال الأصناف الجديدة للباريستا: ${sendError.message}`);
      return orderId as string;
    },
    onSuccess: async (id) => {
      setMessage("تم إرسال الطلب للباريستا بنجاح. لو الطاولة كانت مفتوحة، الطلب اتضاف على نفس الفاتورة.");
      setCart([]);
      setDiscount("0");
      setDiscountType("amount");
      setOrderType("dine_in");
      setTableLabel("");
      setNotes("");
      setDeliveryName("");
      setDeliveryPhone("");
      setDeliveryAddress("");
      setReceived("");
      setScreen("operations");
      await refreshData();
    },
    onError: (error) => {
      if (error instanceof OpenTableTicketError) {
        appendToOpenTable.current = false;
        setOpenTablePrompt(error.ticket);
        return;
      }
      appendToOpenTable.current = false;
      setMessage(error instanceof Error ? error.message : "تعذر إنشاء الطلب.");
    },
  });

  const updateOrderMutation = useMutation({
    mutationFn: async () => {
      if (!editingOrderId) throw new Error("لا يوجد طلب قيد التعديل.");
      if (!session?.id) throw new Error("الوردية غير مفتوحة.");
      if (!cart.length) throw new Error("لا يمكن حفظ طلب فارغ.");
      assertDiscountValid();
      if (orderType === "dine_in" && !tableLabel.trim()) throw new Error("اكتب رقم الطاولة.");
      if (orderType === "delivery") {
        if (!deliveryName.trim()) throw new Error("اكتب اسم العميل للتوصيل.");
        if (deliveryPhone.trim().length < 6) throw new Error("اكتب رقم تليفون العميل.");
        if (!deliveryAddress.trim()) throw new Error("اكتب عنوان التوصيل.");
      }
      const { error } = await (supabase as any).rpc("update_draft_order", {
        _order: editingOrderId,
        _items: saleItems(cart),
        _order_type: orderType,
        _table_label: tableLabel.trim() || null,
        ...discountForRpc(),
        _notes: notes.trim() || null,
      });
      if (error) throw error;
      await saveDeliveryDetails(editingOrderId);
      const { error: sendError } = await (supabase as any).rpc("send_order_to_barista", {
        _order: editingOrderId,
      });
      if (sendError) throw new Error(`تم حفظ التعديلات، لكن تعذر إعادة إرسال الطلب للباريستا: ${sendError.message}`);
    },
    onSuccess: async () => {
      setMessage("تم حفظ تعديلات الطلب وإعادة إرساله للباريستا.");
      setEditingOrderId(null);
      setCart([]);
      setDiscount("0");
      setDiscountType("amount");
      setOrderType("dine_in");
      setTableLabel("");
      setNotes("");
        setScreen("operations");
      await refreshData();
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذر تعديل الطلب."),
  });

  /**
   * A ticket the drawer is showing has just changed on the server: read it again so
   * the totals and the lines on screen are the ones the database now holds.
   */
  async function reloadSelectedOrder(orderId: string) {
    const { data } = await refetchOrders();
    const updated = ((data ?? []) as OrderRow[]).find((row) => row.id === orderId);
    if (updated) setSelectedOrder(updated);
  }

  /**
   * Moving a guest to another table. A table number is only a label on the ticket,
   * so the whole open bill moves together. A table that already carries an open
   * ticket is never merged: the server names that ticket and the cashier chooses
   * whether the two share the table or the move is dropped.
   */
  const moveTableMutation = useMutation({
    mutationFn: async (input: { order: OrderRow; table: string; allowShared: boolean }) => {
      const { error } = await (supabase as any).rpc("move_order_table", {
        _order: input.order.id,
        _table_label: input.table,
        _allow_shared: input.allowShared,
      });
      if (error) throw error;
      return input;
    },
    onSuccess: async ({ order, table }) => {
      toast.success(`الفاتورة #${order.order_number ?? order.id.slice(0, 8)} اتنقلت من طاولة ${order.table_label ?? "—"} لطاولة ${table}.`);
      setMoveTableOpen(false);
      setMoveTableConflict(null);
      setMoveTableTarget("");
      await refreshData();
      await reloadSelectedOrder(order.id);
    },
    onError: (error) => {
      const ticket = parseTargetTableTicket(error);
      if (ticket) {
        setMoveTableConflict(ticket);
        return;
      }
      toast.error(error instanceof Error ? error.message : "تعذر نقل الفاتورة.");
    },
  });

  /**
   * Taking one line off an open ticket, even after the bar accepted it. The server
   * recomputes the bill with the till's own formula and logs who removed what.
   */
  const removeTicketLineMutation = useMutation({
    mutationFn: async (input: { orderId: string; itemId: string; reason: string }) => {
      const { error } = await (supabase as any).rpc("remove_order_item", {
        _order: input.orderId,
        _item_id: input.itemId,
        _reason: input.reason.trim() || null,
      });
      if (error) throw error;
      return input;
    },
    onSuccess: async ({ orderId }) => {
      toast.success("الصنف اتشال من الفاتورة، والإجمالي اتحسب من جديد.");
      setRemoveLineTarget(null);
      setRemoveLineReason("");
      await refreshData();
      await reloadSelectedOrder(orderId);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر مسح الصنف."),
  });

  /**
   * Opening a shift writes the device's own record first and lets the outbox put
   * it on the server. With a connection that happens in the same second; without
   * one, the till keeps selling and the shift opens on the server later, with the
   * time it really opened.
   */
  const openSessionMutation = useMutation({
    mutationFn: async () => {
      const amount = Number(openingBalance);
      if (!Number.isFinite(amount) || amount < 0) throw new Error("رصيد الفتح غير صحيح.");
      await createLocalShift({
        tenantId,
        branchId,
        deviceId: deviceId(),
        openedAt: new Date().toISOString(),
        openingBalance: amount,
      });
      await reloadQueue();
      await runSync();
      return navigator.onLine;
    },
    onSuccess: async (wasOnline: boolean) => {
      setMessage(wasOnline
        ? "تم فتح الوردية."
        : "اتفتحت وردية على الجهاز وهتتسجل على السيرفر أول ما النت يرجع. البيع شغال عادي.");
      setClosingBalance("");
      await reloadQueue();
      await queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] });
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذر فتح الوردية."),
  });

  /**
   * The shift's own figures, added up by the database. A page of 200 orders is
   * not a shift, so the close screen and the printed report never add up the list
   * the till happens to be holding.
   */
  async function loadShiftSummary(sessionId: string): Promise<ShiftSummaryPayload | null> {
    const { data, error } = await (supabase as any).rpc("shift_summary", { _session: sessionId });
    if (error || !data) return null;
    return data as ShiftSummaryPayload;
  }

  /**
   * The two sheets a shift close hands the printer: the money, then what was
   * sold and who sold it. Both are built from the shift's own closed figures, so
   * the item sheet's total is the same money the close sheet collected.
   */
  function shiftCloseSheets(summary: ClosedShiftSummary) {
    const branchName = branches.find((branch) => branch.id === branchId)?.name;
    const identity = {
      cafeName: (tenant as { name?: string } | null)?.name ?? "CAFE OS",
      ...(branchName ? { branchName } : {}),
      currency: shiftCurrency,
      language,
      settings: ticketSettings,
    };
    const shiftInput: ShiftReportInput = {
      ...identity,
      openedAt: summary.openedAt ?? summary.closedAt,
      closedAt: summary.closedAt,
      ordersCount: summary.paidCount,
      sales: summary.sales,
      discount: summary.discount,
      ...(summary.discountPercentBills
        ? {
            discountAmountPart: summary.discountAmountPart ?? 0,
            discountPercentPart: summary.discountPercentPart ?? 0,
            discountPercentBills: summary.discountPercentBills,
          }
        : {}),
      tax: summary.tax,
      methods: summary.methods,
      openingBalance: summary.openingBalance,
      expected: summary.expected,
      counted: summary.counted,
      variance: summary.variance,
      withdrawals: summary.withdrawals,
      deposits: summary.deposits,
      cashRefunded: summary.cashRefunded,
      cashExpenses: summary.cashExpenses,
      drawerLines: summary.drawerLines,
      refundsTotal: summary.refundsTotal,
      unpaidCount: summary.unpaidCount,
      unpaidTotal: summary.unpaidTotal,
      splitCount: summary.splitCount,
      splitTotal: summary.splitTotal,
      lateCount: summary.lateCount,
      lateTotal: summary.lateTotal,
    };
    const itemsInput: ShiftItemsReportInput | null = summary.items == null
      ? null
      : {
        ...identity,
        openedAt: summary.openedAt ?? summary.closedAt,
        closedAt: summary.closedAt,
        items: summary.items,
        staff: summary.staff ?? [],
        collectedSales: summary.sales,
      };
    return { shiftInput, itemsInput };
  }

  function printShiftReport(summary: ClosedShiftSummary) {
    const { shiftInput, itemsInput } = shiftCloseSheets(summary);
    // No order id: a shift report is not a bill, so it is not added to the
    // unprinted-invoice list, which only tracks paid orders.
    if (!itemsInput) {
      // The database never answered, so the item lines are unknown. One sheet
      // now beats a second sheet of zeros the cashier cannot explain.
      const frame = printCafeHtml(buildShiftReportHtml(shiftInput));
      if (!frame) toast.error("الوردية اتقفلت، لكن الطباعة اتقفلت. اطبع التقرير من الزرار تحت.");
      else toast.error("النت كان واقف، فتقرير مبيعات الأصناف هيتطبع من صفحة التقارير.");
      return;
    }
    // One print job with a page break between the sheets: the browser refuses a
    // second print() on the same tab, and the item sheet must not be lost.
    const frame = printCafeHtml(buildShiftClosePackHtml(shiftInput, itemsInput));
    if (!frame) toast.error("الوردية اتقفلت، لكن الطباعة اتقفلت. اطبع التقرير من الزرار تحت.");
  }

  /** The item sheet on its own, for a cashier who only needs the second paper. */
  function printShiftItemsReport(summary: ClosedShiftSummary) {
    const { itemsInput } = shiftCloseSheets(summary);
    if (!itemsInput) {
      toast.error("أرقام الأصناف مش موجودة على الجهاز. اطبعها من صفحة التقارير.");
      return;
    }
    const frame = printCafeHtml(buildShiftItemsReportHtml(itemsInput));
    if (!frame) toast.error("مقدرناش نفتح الطباعة. جرّب تاني.");
  }

  /**
   * Closing a shift is queued on the device and replayed by the outbox, so a
   * drawer counted with no connection still closes: its sales go up first, then
   * the close, and the shift ends with the time it really ended. With a
   * connection the same path runs immediately.
   */
  const closeSessionMutation = useMutation({
    mutationFn: async () => {
      const amount = Number(closingBalance);
      if (!Number.isFinite(amount) || amount < 0 || closingBalance.trim() === "") {
        throw new Error("أدخل رصيد الإغلاق الفعلي بشكل صحيح.");
      }
      const expected = session
        ? Number((session as any).expected_balance ?? (session as any).opening_balance)
        : (deviceExpectedBalance ?? 0);
      const variance = Math.round((amount - expected) * 100) / 100;
      const reason = closingNote.trim();
      if ((variance !== 0 || expected < 0) && reason.length < 3) {
        throw new Error(
          expected < 0 && variance === 0
            ? `الخزنة المتوقعة بالسالب (${expected.toFixed(2)}). اكتب سبب الفرق قبل إغلاق الوردية.`
            : `فرق الخزنة ${variance > 0 ? "زيادة" : "عجز"} ${Math.abs(variance).toFixed(2)} عن المتوقع (${expected.toFixed(2)}). اكتب سبب الفرق قبل إغلاق الوردية.`
        );
      }
      const localShift = deviceShift ?? (session
        ? await ensureLocalShift({
          tenantId,
          branchId,
          deviceId: deviceId(),
          sessionId: session.id,
          openedAt: (session as any).opened_at as string,
          openingBalance: Number((session as any).opening_balance),
          shifts: localShifts,
        })
        : null);
      if (!localShift) throw new Error("لا توجد وردية مفتوحة.");
      await patchShift(localShift.id, {
        state: "closing",
        closedAt: new Date().toISOString(),
        closingBalance: amount,
        closeNotes: variance !== 0 ? `فرق الخزنة: ${variance.toFixed(2)} — ${reason}` : (reason || null),
      });
      await reloadQueue();
      await runSync();
      const after = (await listShifts()).find((row) => row.id === localShift.id);
      return {
        variance,
        closed: after?.state === "closed",
        held: after?.error ?? null,
        // The device shift knows which server shift it belongs to, and the open
        // session query can still be empty on the tick the close lands. Without
        // this id the sheets fall back to what the screen happens to hold.
        sessionId: after?.serverSessionId ?? localShift.serverSessionId ?? null,
      };
    },
    onSuccess: async (result: { variance: number; closed: boolean; held: string | null; sessionId: string | null }) => {
      const { variance, closed, held } = result;
      if (!closed) {
        // The drawer is counted and safe on the device. It closes on the server as
        // soon as the sales it holds are accepted, so nothing is lost by waiting.
        setMessage(held
          ? `الوردية اتقفلت على الجهاز، لكن قفلها على السيرفر مستني: ${held}`
          : "الوردية اتقفلت على الجهاز وهتتقفل على السيرفر أول ما بيوعها ترفع.");
        await queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] });
        return;
      }
      setMessage(
        variance === 0
          ? "تم إغلاق الوردية وحفظ رصيد الخزنة."
          : `تم إغلاق الوردية. فرق الخزنة ${variance > 0 ? "+" : ""}${variance.toFixed(2)} ${tenant.currency} وتم تسجيل السبب.`
      );
      const shiftId = session?.id ?? result.sessionId ?? null;
      const sessionOpenedAt = (session as unknown as { opened_at?: string } | null)?.opened_at;
      const summary = shiftId ? await loadShiftSummary(shiftId) : null;
      const counted = Number(closingBalance);
      const withdrawals = cashMovements.filter((m) => m.movement_type === "withdrawal").reduce((sum, m) => sum + Number(m.amount), 0);
      const deposits = cashMovements.filter((m) => m.movement_type === "deposit").reduce((sum, m) => sum + Number(m.amount), 0);
      // The database is the source of truth; the list on screen is only a
      // fallback for a database that has not received the shift-summary call yet.
      const built: ClosedShiftSummary = summary
        ? {
          closedAt: summary.session.closed_at ?? new Date().toISOString(),
          ...(summary.session.opened_at ? { openedAt: summary.session.opened_at } : {}),
          sales: Number(summary.sales),
          paidCount: Number(summary.orders_count),
          unpaidCount: Number(summary.unpaid.count),
          unpaidTotal: Number(summary.unpaid.total),
          cash: Number(summary.drawer.cash_in),
          discount: Number(summary.discount),
          ...(Number(summary.discount_percent_bills ?? 0) > 0
            ? {
                discountAmountPart: Number(summary.discount_amount_part ?? 0),
                discountPercentPart: Number(summary.discount_percent_part ?? 0),
                discountPercentBills: Number(summary.discount_percent_bills ?? 0),
              }
            : {}),
          tax: Number(summary.tax),
          openingBalance: Number(summary.session.opening_balance),
          expected: Number(summary.session.expected_balance ?? 0),
          counted,
          variance,
          withdrawals: Number(summary.drawer.withdrawals),
          deposits: Number(summary.drawer.deposits),
          methods: summary.methods.map((row) => ({
            method: row.method,
            total: Number(row.total),
            orders_count: Number(row.orders_count),
          })),
          cashRefunded: Number(summary.drawer.cash_refunded),
          cashExpenses: Number(summary.drawer.expenses ?? 0),
          drawerLines: (summary.drawer.lines ?? []).map((line) => ({
            kind: line.kind === "expense" ? ("expense" as const) : ("withdrawal" as const),
            amount: Number(line.amount ?? 0),
            label: line.label ?? null,
            at: line.at ?? null,
            who: line.who ?? null,
          })),
          refundsTotal: Number(summary.refunds.total),
          splitCount: Number(summary.split_bills.count),
          splitTotal: Number(summary.split_bills.total),
          lateCount: Number(summary.late_orders.count),
          lateTotal: Number(summary.late_orders.total),
          items: summary.items ?? [],
          staff: summary.staff ?? [],
        }
        : {
          closedAt: new Date().toISOString(),
          ...(sessionOpenedAt ? { openedAt: sessionOpenedAt } : {}),
          sales: salesTotal,
          paidCount: paidOrders.length,
          unpaidCount: unpaidOrders.length,
          unpaidTotal,
          cash: cashTotal,
          discount: discountTotal,
          tax: taxTotal,
          openingBalance: Number((session as any)?.opening_balance ?? 0),
          expected: Number((session as any)?.expected_balance ?? 0),
          counted,
          variance,
          withdrawals,
          deposits,
          methods: methodTotals,
          cashRefunded: 0,
          cashExpenses: 0,
          drawerLines: [],
          refundsTotal: 0,
          splitCount: 0,
          splitTotal: 0,
          lateCount: 0,
          lateTotal: 0,
          // No shift_summary answer came back, so the item lines are unknown.
          // The close sheet still goes out; the item sheet prints from the
          // reports page once the shift is on the server, instead of a second
          // sheet of zeros the cashier would have to explain.
        };
      setClosedShiftSummary(built);
      // Paper at the moment the shift closes, so a busy close never leaves the
      // report to be remembered later.
      printShiftReport(built);
      setClosingBalance("");
      setClosingNote("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      ]);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذر إغلاق الوردية."),
  });

  const cashMovementMutation = useMutation({
    mutationFn: async () => {
      if (!session?.id) throw new Error("لا توجد وردية مفتوحة.");
      const amount = Number(movementAmount);
      const reason = movementReason.trim();
      if (!Number.isFinite(amount) || amount <= 0) throw new Error("أدخل مبلغًا أكبر من صفر.");
      if (reason.length < 3 || reason.length > 500) throw new Error("اكتب سبب الحركة من 3 إلى 500 حرف.");
      const { error } = await (supabase as any).from("cash_movements").insert({
        tenant_id: tenantId,
        branch_id: branchId,
        cash_session_id: session.id,
        movement_type: movementType === "refund" ? "withdrawal" : movementType,
        source: movementType === "refund" ? "refund" : "manual",
        amount,
        reason,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage(
        movementType === "withdrawal"
          ? "تم تسجيل السحب النقدي."
          : movementType === "refund"
            ? "تم تسجيل المرتجع النقدي على الدرج، ومش هيتحسب في المصروفات."
            : "تم تسجيل الإضافة النقدية.",
      );
      setMovementAmount("");
      setMovementReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pos-cash-movements", tenantId, branchId] }),
        queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] }),
      ]);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذر تسجيل الحركة النقدية."),
  });

  const { data: orderPayments = [] } = useQuery<{ id: string; method: string; amount: number }[]>({
    queryKey: ["pos-order-payments", tenantId, selectedOrder?.id],
    enabled: Boolean(selectedOrder?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("order_payments")
        .select("id, method, amount")
        .eq("order_id", selectedOrder!.id)
        .order("created_at");
      if (error) return [];
      return (data ?? []) as { id: string; method: string; amount: number }[];
    },
  });

  const { data: orderDelivery } = useQuery<{ customer_name: string; phone: string; address: string } | null>({
    queryKey: ["pos-order-delivery", tenantId, selectedOrder?.id],
    enabled: Boolean(selectedOrder?.id),
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from("order_delivery_details")
        .select("customer_name, phone, address")
        .eq("order_id", selectedOrder!.id)
        .maybeSingle();
      if (error) return null;
      return (data ?? null) as { customer_name: string; phone: string; address: string } | null;
    },
  });

  /**
   * The guest leaves with a paper for the money that went back: which bill, what
   * came back, why and who handed it over. Same 80mm roll as the bill.
   */
  function printRefundSlip(
    result: { amount?: number; restocked?: boolean; items?: Array<{ product_name?: string; quantity?: number; amount?: number }> } | null,
    reason: string,
  ) {
    if (!selectedOrder || !result) return;
    const frame = printCafeHtml(buildRefundSlipHtml({
      cafeName: tenant.name,
      currency: tenant.currency,
      language,
      settings: ticketSettings,
      orderNumber: selectedOrder.order_number ?? "—",
      tableLabel: selectedOrder.table_label ?? null,
      refundedAt: new Date().toISOString(),
      amount: Number(result.amount ?? 0),
      reason,
      restocked: Boolean(result.restocked),
      cashierName: actorName(selectedOrder.created_by),
      items: (result.items ?? []).map((item) => ({
        name: String(item.product_name ?? ""),
        quantity: Number(item.quantity ?? 0),
        amount: Number(item.amount ?? 0),
      })),
    }), selectedOrder.id);
    if (!frame) toast.error("تم تسجيل المرتجع، لكن المتصفح منع الطباعة.");
  }

  // The paid bill is left exactly as it is; the table gets a fresh empty ticket
  // on the open shift, so nothing already collected is sold or charged twice.
  const reopenOrderMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrder?.id) throw new Error("مفيش فاتورة محددة.");
      const reason = reopenReason.trim();
      if (reason.length < 3) throw new Error("اكتب سبب إعادة الفتح.");
      const { data, error } = await (supabase as any).rpc("reopen_paid_order", {
        _order: selectedOrder.id,
        _reason: reason,
      });
      if (error) throw error;
      return data as { order_id?: string; order_number?: number } | null;
    },
    onSuccess: async (data) => {
      setMessage(
        data?.order_number
          ? `تمت إعادة فتح الترابيزة على فاتورة #${data.order_number}. الفاتورة القديمة زي ما هي.`
          : "تمت إعادة فتح الترابيزة على فاتورة جديدة. الفاتورة القديمة زي ما هي.",
      );
      setReopenFormOpen(false);
      setReopenReason("");
      setSelectedOrder(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["pos-orders-workflow"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-open-session"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      ]);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذرت إعادة فتح الترابيزة."),
  });

  const refundMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrder) throw new Error("اختر الطلب أولاً.");
      const items = Object.entries(refundLines)
        .map(([order_item_id, quantity]) => ({ order_item_id, quantity: Number(quantity) }))
        .filter((item) => Number.isFinite(item.quantity) && item.quantity > 0);
      if (items.length === 0) throw new Error("حدد كمية الإرجاع للصنف الراجع.");
      if (refundReason.trim().length < 3) throw new Error("اكتب سبب المرتجع من 3 أحرف على الأقل.");
      const { data, error } = await (supabase as any).rpc("refund_order_items", {
        _order: selectedOrder.id,
        _items: items,
        _reason: refundReason.trim(),
        _restock: refundRestock,
      });
      if (error) throw error;
      // Which pocket the money went back to. A database that has not received the
      // refund-method column yet keeps the refund and simply does not move the
      // drawer, which is how it behaved before.
      const refundId = (data as { refund_id?: string } | null)?.refund_id;
      if (refundId) {
        const stamped = await (supabase as any).rpc("set_refund_method", {
          _refund: refundId,
          _method: refundMethod,
        });
        if (stamped.error) {
          console.warn("refund method not recorded", stamped.error.message);
        }
      }
      return data;
    },
    onSuccess: async (refundResult) => {
      const orderId = selectedOrder?.id;
      printRefundSlip(refundResult as { amount?: number; restocked?: boolean; items?: Array<{ product_name?: string; quantity?: number; amount?: number }> } | null, refundReason.trim());
      toast.success(refundRestock ? "تم تسجيل المرتجع ورجوع المخزون إلى طبقاته." : "تم تسجيل المرتجع بدون إرجاع مخزون.");
      setRefundFormOpen(false);
      setRefundLines({});
      setRefundReason("");
      const { data } = await refetchOrders();
      const fresh = (data ?? []).find((order) => order.id === orderId);
      if (fresh) setSelectedOrder(fresh);
      await Promise.all([
        refetchOrderRefunds(),
        queryClient.invalidateQueries({ queryKey: ["pos-cash-movements", tenantId, branchId] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      ]);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تسجيل المرتجع."),
  });

  // A paid order that was never handed over stays open for ever: paying it again is
  // refused, so the till needs the same closing action the barista station has.
  const completePaidMutation = useMutation({
    mutationFn: async (orderId: string) => {
      const { error } = await (supabase as any).rpc("complete_paid_order", { _order: orderId });
      if (error) throw error;
    },
    onSuccess: async () => {
      toast.success("تم تسليم الطلب وإغلاقه.");
      await refreshData();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تسليم الطلب."),
  });

  const deleteOrderMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrder) throw new Error("اختر الطلب أولاً.");
      if (deleteReason.trim().length < 3) throw new Error("اكتب سبب الحذف.");
      const { error } = await (supabase as any).rpc("soft_delete_order", {
        _order: selectedOrder.id,
        _reason: deleteReason.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage("تم نقل الطلب إلى المحذوفات. إذا كان مدفوعًا فقد تم إلغاء البيع وإرجاع المخزون.");
      setSelectedOrder(null);
      setDeleteReason("");
      await refreshData();
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذر حذف الطلب."),
  });

  const reviewOnlineOrderMutation = useMutation({
    mutationFn: async ({ orderId, decision, reason }: { orderId: string; decision: "accept" | "send" | "cancel"; reason?: string }) => {
      const { error } = await (supabase as any).rpc("review_online_menu_order", {
        _order: orderId,
        _decision: decision,
        _reason: reason?.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async (_data, variables) => {
      setOnlineCancelOrderId(null);
      setOnlineCancelReason("");
      if (variables.decision === "send") setTab("all");
      toast.success(variables.decision === "accept"
        ? "تم قبول الطلب. اضغط إرسال للباريستا عند الجاهزية."
        : variables.decision === "send"
          ? "تم إرسال الطلب للباريستا ونقله إلى قائمة الطلبات المنتظرة للتحصيل."
          : "تم إلغاء الطلب وحفظه في سجل طلبات الأونلاين.");
      await refreshData();
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "تعذر تحديث طلب الأونلاين."),
  });

  const restoreOrderMutation = useMutation({
    mutationFn: async () => {
      if (!selectedOrder) throw new Error("اختر الطلب أولاً.");
      const { error } = await (supabase as any).rpc("restore_deleted_order", {
        _order: selectedOrder.id,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      setMessage("تمت استعادة سجل الطلب. الفاتورة المدفوعة الملغاة تظل ملغاة ولا يعاد تحصيلها.");
      setSelectedOrder(null);
      await refreshData();
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "تعذرت استعادة الطلب."),
  });

  /**
   * A sale the cashier took with no connection: the paper comes out now, the
   * server gets it when the connection returns. Cash only, because a card
   * payment cannot be verified on the device.
   */
  async function checkoutOffline() {
    if (!cart.length) {
      toast.error("السلة فارغة.");
      return;
    }
    if (!shiftOpen) {
      toast.error("لا توجد وردية مفتوحة. افتح وردية الأول — بتتفتح أوفلاين عادي.");
      return;
    }
    if (paymentMethod !== "cash") {
      toast.error("أوفلاين الكاش فقط. الشبكة والمحفظة محتاجين اتصال.");
      return;
    }
    if (orderType === "dine_in" && !tableLabel.trim()) {
      toast.error("اكتب رقم الطاولة.");
      return;
    }
    if (orderType === "delivery" && (!deliveryName.trim() || deliveryPhone.trim().length < 6 || !deliveryAddress.trim())) {
      toast.error("كمّل بيانات التوصيل: الاسم والتليفون والعنوان.");
      return;
    }

    const localNumber = `O-${String((await listSales()).length + 1).padStart(2, "0")}`;
    const deliveryNote = orderType === "delivery"
      ? ["توصيل", deliveryName.trim(), deliveryPhone.trim(), deliveryAddress.trim()].join(" · ")
      : "";

    try {
      const sale = await queueSale({
        tenantId,
        branchId,
        sessionId: session?.id ?? null,
        localShiftId: deviceShift?.id ?? null,
        orderType,
        tableLabel: tableLabel.trim() || null,
        notes: [notes.trim(), deliveryNote].filter(Boolean).join(" | ") || null,
        discount: totals.discount,
        discountPercent: totals.discountPercent ?? null,
        subtotal: totals.subtotal,
        tax: totals.tax,
        total: totals.total,
        method: "cash",
        localNumber,
        items: cart.map((line) => ({
          variantId: line.variantId,
          name: line.name,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          notes: line.notes ?? null,
          station: line.station ?? "barista",
        })),
      });
      printOfflineTicket(sale);
      // The barista station is on the server, and the server has not heard of this
      // sale yet. The till's own printer is the only way the paper gets made now.
      if (printOfflineBaristaTicket(sale)) {
        // Remember it, so the station does not print the same round when the queue
        // replays. A print the browser blocked leaves this unset and the station
        // prints instead: one paper, never none.
        await patchSale(sale.id, { baristaTicketRounds: [1] });
        await reloadQueue();
      }
      setCart([]);
      setDiscount("0");
      setDiscountType("amount");
      setOrderType("dine_in");
      setTableLabel("");
      setNotes("");
      setDeliveryName("");
      setDeliveryPhone("");
      setDeliveryAddress("");
      setReceived("");
      setMessage(`اتحفظت البيعة ${sale.localNumber} على الجهاز (${moneyText(sale.total, { currency: tenant.currency })}). هتترفع لوحدها أول ما النت يرجع.`);
      await reloadQueue();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذر حفظ البيعة على الجهاز.");
    }
  }

  function printOfflineTicket(sale: OfflineSale) {
    const html = buildCafePrintHtml({
      kind: "receipt",
      language,
      settings: ticketSettings,
      cafeName: (tenant as { name?: string } | null)?.name ?? "CAFE OS",
      currency: (tenant as { currency?: string } | null)?.currency ?? "EGP",
      order: {
        orderNumber: sale.localNumber,
        orderType: sale.orderType,
        tableLabel: sale.tableLabel,
        createdAt: sale.createdAt,
        notes: [sale.notes, "أوفلاين — لم تُرسل للسيرفر بعد"].filter(Boolean).join(" | "),
        subtotal: sale.subtotal,
        discount: sale.discount,
        discountPercent: sale.discountPercent ?? null,
        tax: sale.tax,
        total: sale.total,
        paymentMethod: sale.method,
        items: sale.items.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
          notes: item.notes ?? null,
        })),
      },
    });
    const frame = printCafeHtml(html, sale.id);
    if (!frame) {
      toast.error("البيعة اتحفظت، لكن الطباعة اتقفلت. اطبعها من قائمة المعلقة.");
    }
  }

  /** The barista's copy of an offline sale, printed at the till. */
  function printOfflineBaristaTicket(sale: OfflineSale): boolean {
    const lines = sale.items.filter((item) => (item.station ?? "barista") !== "shisha");
    if (lines.length === 0) return false;
    const total = lines.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
    const html = buildCafePrintHtml({
      kind: "barista_ticket",
      language,
      settings: ticketSettings,
      cafeName: (tenant as { name?: string } | null)?.name ?? "CAFE OS",
      currency: (tenant as { currency?: string } | null)?.currency ?? "EGP",
      order: {
        orderNumber: sale.localNumber,
        orderType: sale.orderType,
        tableLabel: sale.tableLabel,
        createdAt: sale.createdAt,
        notes: [sale.notes, "أوفلاين — رقم مؤقت، هيتحول لرقم الطلب لما النت يرجع"].filter(Boolean).join(" | "),
        subtotal: Math.round(total * 100) / 100,
        discount: 0,
        tax: 0,
        total: Math.round(total * 100) / 100,
        paymentMethod: sale.method,
        items: lines.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          lineTotal: Math.round(item.quantity * item.unitPrice * 100) / 100,
          notes: item.notes ?? null,
        })),
      },
    });
    return Boolean(printCafeHtml(html, `${sale.id}-barista`));
  }

  const payMutation = useMutation({
    mutationFn: async ({ orderId, parts }: { orderId: string; parts: PaymentPart[] }) => {
      // One call whatever the bill is made of: the split call takes a single part
      // too, and keeps the bill's own method name when there is only one.
      const { error } = await (supabase as any).rpc("pay_order_split", {
        _order: orderId,
        _payments: parts.map((part) => ({ method: part.method, amount: part.amount })),
      });
      if (error) {
        // A database that has not received the payment-method migration still has
        // to be able to take money: a one-method bill falls back to the old call.
        const missing = String((error as { code?: string }).code ?? "") === "PGRST202"
          || /pay_order_split/.test(String((error as { message?: string }).message ?? ""));
        if (missing && parts.length === 1) {
          const fallback = await (supabase as any).rpc("pay_order", {
            _order: orderId, _payment_method: parts[0].method,
          });
          if (fallback.error) throw fallback.error;
          return parts;
        }
        throw error;
      }
      return parts;
    },
    onSuccess: async (parts, variables) => {
      setMessage("تم تحصيل الطلب بنجاح.");
      toast.success("تم تحصيل الطلب بنجاح.");
      setSelectedOrder(null);
      // Never carry the last bill's numbers into the next customer's: a cashier
      // who typed 50 cash once would otherwise collect the next bill the same way.
      setPayFields({});
      setPaymentMethod("cash");
      setReceived("");
      if (autoPrintReceipt) {
        const paid = orders.find((order) => order.id === variables.orderId);
        if (paid) {
          await printReceiptFor({
            ...paid,
            payment_method: parts.length > 1 ? "split" : parts[0].method,
            payment_status: "paid",
          });
        }
      }
      await refreshData();
    },
    onError: (error) => {
      const detail = error instanceof Error ? error.message : "تعذر إتمام الدفع.";
      setMessage(detail);
      toast.error(detail);
    },
  });

  const payTableMutation = useMutation({
    mutationFn: async ({ tableLabel, orderIds, method, total }: {
      tableLabel: string;
      orderIds: string[];
      method: PaymentMethod;
      total: number;
    }) => {
      const { data, error } = await (supabase as any).rpc("pay_table_orders", {
        _tenant: tenantId, _branch: branchId, _table_label: tableLabel,
        _order_ids: orderIds, _payment_method: method,
      });
      if (error) throw error;
      return { count: Number(data ?? 0), orderIds, method, tableLabel, total };
    },
    onSuccess: async ({ count, orderIds, method, tableLabel, total }) => {
      const named = paymentLabel[method] ?? method;
      const line = `اتحصّلت طاولة ${tableLabel}: ${count} طلبات بمبلغ ${moneyText(total, { currency: tenant.currency })} — ${named}.`;
      setMessage(line);
      toast.success(line);
      // Do not leave the previous method selected: the next table must be a
      // deliberate choice, not a carry-over.
      setTablePaymentMethod("");
      if (autoPrintReceipt) {
        // A table settles several orders in one payment, and paper has to match a
        // single-order collection: one receipt per order, staggered so the browser
        // does not drop print jobs.
        orderIds
          .map((id) => orders.find((order) => order.id === id))
          .forEach((order, index) => {
            if (!order) return;
            window.setTimeout(() => {
              printReceiptFor({ ...order, payment_method: method, payment_status: "paid" });
            }, index * 500);
          });
      }
      await refreshData();
    },
    onError: (error) => {
      const detail = error instanceof Error ? error.message : "تعذر تحصيل الطاولة بالكامل.";
      setMessage(detail);
      toast.error(detail);
    },
  });

  // Closing the invoice also drops the last payment error so a stale error never
  // greets the next customer, and a payment in flight keeps the invoice open.
  function closeOrderDetails() {
    if (payMutation.isPending) return;
    setSelectedOrder(null);
    payMutation.reset();
    setMoveTableOpen(false);
    setMoveTableTarget("");
    setMoveTableConflict(null);
    setRemoveLineTarget(null);
    setRemoveLineReason("");
  }

  async function saveDeliveryDetails(orderId: string) {
    if (orderType !== "delivery") return;
    const { error } = await (supabase as any).from("order_delivery_details").upsert({
      order_id: orderId,
      tenant_id: tenantId,
      branch_id: branchId,
      customer_name: deliveryName.trim(),
      phone: deliveryPhone.trim(),
      address: deliveryAddress.trim(),
      updated_at: new Date().toISOString(),
    }, { onConflict: "order_id" });
    if (error) throw new Error(`تم إنشاء الطلب، لكن تعذر حفظ بيانات التوصيل: ${error.message}`);
  }

  async function refreshData() {
    await Promise.all([
      refetchOrders(),
      refetchOnlineOrders(),
      queryClient.invalidateQueries({ queryKey: ["dashboard-overview"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredients"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] }),
      queryClient.invalidateQueries({ queryKey: ["pos-order-events"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-order-print-counts"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-unprinted-paid"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-order-refunds"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-order-payments"] }),
      queryClient.invalidateQueries({ queryKey: ["pos-cash-movements"] }),
      // The drawer figures and the "unpaid order" warning come from the database
      // summary, not from the list on screen. Without this the panel kept showing
      // the numbers from before the collection for a whole refresh cycle: a
      // cashier saw 0 collected and an order that was already paid still flagged
      // as unpaid, right next to a shift they were trying to close.
      queryClient.invalidateQueries({ queryKey: ["pos-open-shift-summary"] }),
    ]);
  }

  function beginEditOrder(order: OrderRow) {
    if (!order.order_items?.length || order.order_items.some((item) => !item.variant_id)) {
      setMessage("تعذر تحميل تفاصيل الأصناف اللازمة للتعديل.");
      return;
    }
    setEditingOrderId(order.id);
    setCart(order.order_items.map((item) => ({
      variantId: item.variant_id,
      name: item.product_name,
      unitPrice: Number(item.unit_price ?? 0),
      quantity: Number(item.quantity),
      notes: item.notes ?? undefined,
    })));
    // The bill keeps its own kind of discount when it comes back for editing.
    const editPercent = order.discount_percent != null && Number(order.discount_percent) > 0
      ? Number(order.discount_percent)
      : null;
    setDiscountType(editPercent != null ? "percent" : "amount");
    setDiscount(String(editPercent ?? Number(order.discount ?? 0)));
    setOrderType(order.order_type as OrderType);
    setTableLabel(order.table_label ?? "");
    setNotes(order.notes ?? "");
    setSelectedOrder(null);
    setMessage("");
    setScreen("sale");
  }

  function resetFilters() {
    setDateFilter("shift");
    setPaymentFilter("all");
    setDiscountFilter("all");
    setFilterFrom("");
    setFilterTo("");
    setSearch("");
  }

  const activeSessionId: string | null = (session as { id?: string } | null)?.id ?? null;

  // Lines can come off a ticket while it is open and unpaid, even after the bar
  // took it. The last line stays: an empty ticket is not a ticket.
  const canEditSelectedLines = canCollect
    && Boolean(selectedOrder)
    && !selectedOrder?.deleted_at
    && ["draft", "pending"].includes(selectedOrder?.status ?? "")
    && selectedOrder?.payment_status !== "paid"
    && (selectedOrder?.order_items?.length ?? 0) > 1;

  const filteredOrders = useMemo(() => {
    const term = search.trim().toLowerCase();
    const sourceOrders = tab === "online" ? onlineOrders : orders;
    return sourceOrders.filter((order) => {
      const isDeleted = Boolean(order.deleted_at);
      if (tab === "deleted") {
        if (!isDeleted) return false;
      } else if (tab === "online") {
        if (isDeleted || order.order_source !== "qr" || !["awaiting_cashier", "accepted", "cancelled"].includes(order.online_order_status ?? "")) return false;
      } else {
        if (isDeleted || (order.order_source === "qr" && order.online_order_status !== "sent")) return false;
      }

      const searchable = [
        String(order.order_number ?? ""),
        order.table_label ?? "",
        ...(order.order_items ?? []).map((item) => item.product_name),
      ].join(" ").toLowerCase();
      if (term && !searchable.includes(term)) return false;

      if (tab !== "online") {
        const openUnpaidPending = order.payment_status !== "paid" && order.status === "pending" && !order.deleted_at;
        if (!openUnpaidPending && paymentFilter !== "all" && order.payment_method !== paymentFilter) return false;
        if (!openUnpaidPending && discountFilter === "yes" && Number(order.discount ?? 0) <= 0) return false;
        if (!openUnpaidPending && discountFilter === "no" && Number(order.discount ?? 0) > 0) return false;
        const created = new Date(order.created_at);
        const today = new Date();
        const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
        // An invoice that belongs to the shift still open stays reachable whatever
        // the calendar period says: a shift runs past midnight, and hiding its
        // earlier invoices made collected money look lost.
        const inOpenShift = Boolean(activeSessionId) && order.cash_session_id === activeSessionId;
        if (!openUnpaidPending && !inOpenShift && dateFilter === "today" && created < start) return false;
        if (!openUnpaidPending && dateFilter === "shift" && !inOpenShift) return false;
        if (!openUnpaidPending && !inOpenShift && dateFilter === "custom") {
          if (filterFrom && created < new Date(`${filterFrom}T00:00:00`)) return false;
          if (filterTo && created > new Date(`${filterTo}T23:59:59`)) return false;
        }
      }
      return true;
    });
  }, [orders, onlineOrders, search, tab, paymentFilter, discountFilter, dateFilter, filterFrom, filterTo, activeSessionId]);

  /**
   * The open bills on the table being rung up, on this shift. The server can only
   * add to a ticket that belongs to the open shift, so the till shows exactly
   * those and nothing else.
   */
  const openTicketsForTable = useMemo(() => {
    const wanted = tableLabel.trim().replace(/\s+/g, " ");
    if (!wanted || orderType !== "dine_in") return [];
    return orders
      .filter((order) => !order.deleted_at
        && order.order_type === "dine_in"
        && (order.status === "draft" || order.status === "pending")
        && order.payment_status !== "paid"
        && (order.table_label ?? "").trim().replace(/\s+/g, " ") === wanted
        && (!session?.id || order.cash_session_id === session.id))
      .sort((left, right) => left.created_at.localeCompare(right.created_at));
  }, [orders, tableLabel, orderType, session?.id]);

  // The oldest bill is what the server would pick on its own, so it is the
  // default; a table carrying two bills lets the cashier say which one.
  useEffect(() => {
    if (openTicketsForTable.length === 0) {
      if (appendTarget !== null) setAppendTarget(null);
      return;
    }
    if (!appendTarget || !openTicketsForTable.some((ticket) => ticket.id === appendTarget)) {
      setAppendTarget(openTicketsForTable[0]?.id ?? null);
    }
  }, [openTicketsForTable, appendTarget]);

  const openTableGroups = useMemo(() => {
    if (tab === "online") return [];
    const visibleIds = new Set(filteredOrders.map((order) => order.id));
    return groupOpenTableOrders(
      orders.filter((order) => !order.deleted_at && order.order_type === "dine_in"
        && (order.order_source !== "qr" || order.online_order_status === "sent"))
    ).filter((group) => group.orders.some((order) => visibleIds.has(order.id)));
  }, [orders, filteredOrders, tab]);
  const groupedOpenOrderIds = useMemo(
    () => new Set(openTableGroups.flatMap((group) => group.orders.map((order) => order.id))),
    [openTableGroups],
  );
  const visibleOrders = tab === "online" ? filteredOrders : filteredOrders.filter((order) => !groupedOpenOrderIds.has(order.id));

  const sessionOrders = useMemo(
    () => (activeSessionId ? orders.filter((order) => order.cash_session_id === activeSessionId) : []),
    [orders, activeSessionId],
  );
  const staleUnpaidOrders = useMemo(
    () => orders.filter((order) => !order.deleted_at
      && order.payment_status !== "paid"
      && order.status !== "cancelled"
      && order.status !== "refunded"
      && order.online_order_status !== "cancelled"
      && (!activeSessionId || order.cash_session_id !== activeSessionId)),
    [orders, activeSessionId],
  );
  const paidOrders = sessionOrders.filter(isPaidOrder);
  const salesTotal = paidOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
  // Every method the shift took, from the bills on this page: a fallback for a
  // database that has not received shift_summary yet, never the number of record.
  const methodTotals = useMemo(() => {
    const totals = new Map<string, { total: number; orders_count: number }>();
    for (const order of paidOrders) {
      const method = order.payment_method ?? "other";
      const row = totals.get(method) ?? { total: 0, orders_count: 0 };
      row.total += Number(order.total || 0);
      row.orders_count += 1;
      totals.set(method, row);
    }
    return [...totals.entries()]
      .map(([method, row]) => ({ method, total: Math.round(row.total * 100) / 100, orders_count: row.orders_count }))
      .sort((a, b) => b.total - a.total);
  }, [paidOrders]);
  const cashTotal = paidOrders.filter((o) => o.payment_method === "cash").reduce((sum, o) => sum + Number(o.total || 0), 0);
  // The database's own split when it has answered; the list on screen only as a
  // fallback, because a split bill's cash part cannot be read off one column.
  const expectedDrawer = Number((session as any)?.expected_balance ?? (session as any)?.opening_balance ?? 0);
  const shiftDrawer = openShiftSummary
    ? drawerFigures(openShiftSummary)
    : {
      cashCollected: cashTotal,
      outsideCollected: Math.max(0, Math.round((salesTotal - cashTotal) * 100) / 100),
      expected: expectedDrawer,
      negativeExpected: expectedDrawer < 0,
    };
  const unpaidOrders = sessionOrders.filter((o) => !o.deleted_at && o.payment_status !== "paid" && o.online_order_status !== "cancelled" && (o.order_source !== "qr" || o.online_order_status === "sent"));

  // Why the shift cannot close yet, in the cashier's own words. The button used to be
  // disabled while the only message on screen talked about unpaid orders, so a cashier
  // who had not counted the drawer yet was sent to look for orders that were not there.
  const closeShiftBlockers = useMemo(() => {
    const blockers: string[] = [];
    if (closingBalance.trim() === "") blockers.push("اكتب المبلغ النقدي الفعلي اللي عدّيته في الدرج.");
    else if (!Number.isFinite(Number(closingBalance)) || Number(closingBalance) < 0) blockers.push("المبلغ الفعلي لازم يكون رقم صحيح.");
    const unpaid = sessionOrders.filter((o) => (o.status === "pending" || o.status === "draft") && o.payment_status !== "paid" && !o.deleted_at && o.online_order_status !== "cancelled");
    if (unpaid.length) {
      blockers.push(`فيه ${unpaid.length} طلب غير مدفوع لازم يتحصّل أو يتلغي الأول: ${unpaid.map((o) => `#${o.order_number}`).join("، ")}`);
    }
    return blockers;
  }, [closingBalance, sessionOrders]);

  // Sales still on the device do not stop the close: the outbox uploads them
  // before it closes the shift, so the drawer and the report still match. The
  // cashier is told they are riding along instead of being sent away.
  const closeShiftNotes = useMemo(() => {
    const notes: string[] = [];
    if (pendingSales.length > 0) {
      notes.push(`فيه ${pendingSales.length} بيعة لسه على الجهاز. هتترفع الأول وبعدها تتقفل الوردية، فالسجل هيطابق الدرج.`);
    }
    if (shiftOnDevice) {
      notes.push("الوردية دي متسجلة على الجهاز وهتتسجل على السيرفر أول ما النت يرجع، بوقتها الحقيقي.");
    }
    return notes;
  }, [pendingSales, shiftOnDevice]);
  // What stands between the cashier and a closed shift, straight from the database.
  // The close itself refuses while any of these is open, so the list has to be on
  // screen with a way out for each one, not only in the error message.
  const { data: openShiftTableRows = [], refetch: refetchOpenShiftTables, isFetched: tablesFetched } = useQuery<OpenShiftTableRow[]>({
    queryKey: ["pos-open-shift-tables", session?.id],
    enabled: Boolean(session?.id),
    refetchInterval: 10000,
    refetchIntervalInBackground: true,
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("open_shift_tables", { _session: session!.id });
      if (error) throw error;
      return (data ?? []) as OpenShiftTableRow[];
    },
  });
  const openShiftTables = useMemo(() => groupOpenShiftTables(openShiftTableRows), [openShiftTableRows]);
  const [shiftTableMessage, setShiftTableMessage] = useState<string | null>(null);
  const [busyTableKey, setBusyTableKey] = useState<string | null>(null);

  const refreshAfterShiftTableAction = async () => {
    await Promise.all([
      refetchOpenShiftTables(),
      refetchOrders(),
      queryClient.invalidateQueries({ queryKey: ["pos-open-session", tenantId, branchId] }),
    ]);
  };

  const settleShiftTableMutation = useMutation({
    mutationFn: async ({ table, method }: { table: OpenShiftTable; method: PaymentMethod }) => {
      for (const orderId of table.orderIds) {
        const { error } = await (supabase as any).rpc("settle_open_table", {
          _order: orderId,
          _payment_method: method,
        });
        if (error) throw error;
      }
      return { table, method };
    },
    onMutate: ({ table }) => { setBusyTableKey(table.key); setShiftTableMessage(null); },
    onSuccess: async ({ table, method }) => {
      setShiftTableMessage(
        `اتحصّلت طاولة ${table.label} (${PAYMENT_METHOD_LABELS[method] ?? method}) على الوردية الحالية.`,
      );
      await refreshAfterShiftTableAction();
    },
    onError: (error) => setShiftTableMessage(error instanceof Error ? error.message : "تعذر تحصيل الطاولة."),
    onSettled: () => setBusyTableKey(null),
  });

  const voidShiftTableMutation = useMutation({
    mutationFn: async ({ table, reason }: { table: OpenShiftTable; reason: string }) => {
      for (const orderId of table.orderIds) {
        const { error } = await (supabase as any).rpc("void_open_table", { _order: orderId, _reason: reason });
        if (error) throw error;
      }
      return table;
    },
    onMutate: ({ table }) => { setBusyTableKey(table.key); setShiftTableMessage(null); },
    onSuccess: async (table) => {
      setShiftTableMessage(`اتلغت طاولة ${table.label} والسبب متسجل في التقرير.`);
      await refreshAfterShiftTableAction();
    },
    onError: (error) => setShiftTableMessage(error instanceof Error ? error.message : "تعذر إلغاء الطاولة."),
    onSettled: () => setBusyTableKey(null),
  });

  const unpaidTotal = unpaidOrders.reduce((sum, o) => sum + Number(o.total || 0), 0);
  const taxTotal = paidOrders.reduce((sum, o) => sum + Number(o.tax || 0), 0);
  const discountTotal = paidOrders.reduce((sum, o) => sum + Number(o.discount || 0), 0);

  const cashChange = paymentMethod === "cash" ? changeDue(totals.total, Number(received)) : null;
  const shiftCurrency = (tenant as any)?.currency ?? "EGP";

  function addProduct(product: { id: string; name: string; price: number }) {
    if (soldOut.has(product.id)) {
      toast.error(`«${product.name}» نفدت كميته ومش هينفع يتباع.`);
      return;
    }
    // The station comes from the category the item was picked under: it decides
    // whether the till prints this line on the barista's paper.
    const station = (catalog.categories as Array<{ id: string; station?: string | null }>)
      .find((category) => category.id === categoryId)?.station ?? "barista";
    setCart((current) => addToCart(current, {
      variantId: product.id, name: product.name, unitPrice: product.price, station,
    }));
  }

  function statusText(order: OrderRow) {
    const lines = order.order_items ?? [];
    // A mixed invoice goes to two stations, so the label must not read as if the barista
    // owns the whole ticket: the shisha lines are already at the shisha station.
    const hasShisha = Boolean(order.shisha_status) || lines.some((line) => line.station === "shisha");
    const hasBarista = lines.some((line) => (line.station ?? "barista") !== "shisha");
    const sentTo = hasShisha && hasBarista ? "للباريستا ومحطة الشيشة" : hasShisha ? "لمحطة الشيشة" : "للباريستا";
    const shishaReady = hasShisha && order.shisha_status === "ready";
    const shishaSuffix = shishaReady ? " · الشيشة جاهزة" : "";
    if (order.online_order_status === "cancelled") return "طلب أونلاين ملغي";
    if (order.online_order_status === "awaiting_cashier") return "طلب أونلاين بانتظار مراجعة الكاشير";
    if (order.status === "completed" && order.payment_status === "paid") return "مدفوع ومكتمل";
    if (order.barista_status === "rejected") return "مرفوض من الباريستا";
    if (order.order_source === "qr" && order.online_order_status === "sent" && order.payment_status !== "paid") {
      if (order.barista_status === "accepted" && order.barista_preparation_status === "ready") return `منتظر التحصيل · جاهز${shishaSuffix}`;
      if (order.barista_status === "accepted") return `منتظر التحصيل · قيد التحضير${shishaSuffix}`;
      return `منتظر التحصيل · تم الإرسال ${sentTo}`;
    }
    if (order.payment_status === "paid" && order.barista_status === "sent") return `مدفوع — تم الإرسال ${sentTo}${shishaSuffix}`;
    if (order.barista_status === "sent") return `تم الإرسال ${sentTo} — لم يُستلم بعد${shishaSuffix}`;
    if (order.barista_status === "accepted" && order.barista_preparation_status === "ready") return (order.payment_status === "paid" ? "مدفوع — جاهز" : "جاهز للتحصيل") + shishaSuffix;
    if (order.barista_status === "accepted") return (order.payment_status === "paid" ? "مدفوع — قيد التحضير" : "قيد التحضير") + shishaSuffix;
    return hasShisha && !hasBarista ? "لم يُرسل لمحطة الشيشة بعد" : "لم يُرسل للباريستا بعد";
  }

  return (
    <div dir="rtl" className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4">
        <div>
          <h2 className="text-xl font-black">نقطة البيع</h2>
          <p className="mt-1 text-sm text-muted-foreground">{tenant.name} · {screen === "sale" ? "عملية بيع جديدة" : "إدارة العمليات"}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`rounded-lg px-3 py-2 text-xs font-bold ${session ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-amber-100 text-amber-800"}`}>
            {shiftOpen
              ? shiftOnDevice ? "وردية على الجهاز — مستنية الرفع" : "الوردية مفتوحة"
              : sessionLoading ? "جارٍ تحميل الوردية" : "لا توجد وردية"}
          </span>
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="h-10 max-w-40 rounded-lg border bg-background px-3">
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
          </select>
          <PushToggle tenantId={tenantId} station="pos" />
        </div>
      </header>

      <PosAlerts
        orders={orders as never}
        openTables={openShiftTableRows as never}
        role={role}
        userId={user.id}
        canCollect={canCollect}
        refusedAt={refusedAt}
        ready={ordersFetched && tablesFetched}
      />

      {canCollect && (!online || pendingSales.length > 0 || localShifts.some((shift) => shift.state !== "closed")) && (
        <section
          className={`rounded-xl border-2 p-3 ${pendingSales.length > 0 ? "border-amber-600 bg-amber-50 dark:bg-amber-950/40" : "border-slate-400 bg-slate-50 dark:bg-slate-900/40"}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-sm font-bold">
              {online ? "متصل" : "أوفلاين — البيع شغال والبيعات بتتحفظ على الجهاز"}
              {pendingSales.length > 0 && (
                <span className="text-amber-800 dark:text-amber-200"> · {pendingSales.length} بيعة مستنية الرفع</span>
              )}
              {shiftOnDevice && (
                <span className="text-amber-800 dark:text-amber-200"> · الوردية على الجهاز</span>
              )}
            </div>
            <div className="flex gap-2">
              {(pendingSales.length > 0 || shiftOnDevice) && (
                <button type="button" onClick={() => setQueueOpen((open) => !open)} className="rounded-lg border px-3 py-1.5 text-sm font-bold">
                  {queueOpen ? "إخفاء المعلقة" : "عرض المعلقة"}
                </button>
              )}
              {online && (pendingSales.length > 0 || shiftOnDevice) && (
                <button type="button" onClick={() => void runSync()} disabled={syncing} className="rounded-lg bg-amber-700 px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
                  {syncing ? "جارٍ الرفع..." : "ارفع الآن"}
                </button>
              )}
            </div>
          </div>
          {queueOpen && (
            <ul className="mt-3 space-y-2">
              {localShifts
                .filter((shift) => shift.state !== "closed")
                .map((shift) => (
                  <li key={shift.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-2 text-sm dark:bg-background">
                    <span className="font-bold">
                      وردية · {new Date(shift.openedAt).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })} · فتح {money(shift.openingBalance, (tenant as { currency?: string } | null)?.currency ?? "EGP")}
                    </span>
                    <span className={shift.state === "refused" ? "text-red-700" : "text-muted-foreground"}>
                      {shift.state === "refused"
                        ? `مش عارفة ترفع: ${shift.error ?? ""}`
                        : shift.closedAt
                          ? `اتقفلت على الجهاز الساعة ${new Date(shift.closedAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })} — هتتقفل على السيرفر بعد رفع بيوعها`
                          : shift.serverSessionId
                            ? "مفتوحة على السيرفر"
                            : "مفتوحة على الجهاز — مستنية الرفع"}
                    </span>
                  </li>
                ))}
              {pendingSales.map((sale) => (
                <li key={sale.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white p-2 text-sm dark:bg-background">
                  <span className="font-bold">
                    {sale.localNumber} · {money(sale.total, tenant.currency)} · {new Date(sale.createdAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <span className={sale.status === "refused" || sale.status === "needs_stock" ? "text-red-700" : sale.status === "needs_shift" ? "text-amber-800 dark:text-amber-200" : "text-muted-foreground"}>
                    {sale.status === "refused"
                      ? `مرفوضة: ${sale.error ?? ""}`
                      : sale.status === "needs_stock"
                        ? `المخزون خلص والسيرفر رفضها: ${sale.error ?? ""}`
                        : sale.status === "needs_shift"
                          ? `الوردية اتقفلت قبل تحصيلها: ${sale.error ?? ""} — افتح وردية ثم ارفع المعلقة`
                          : sale.status === "sent"
                            ? "اترفعت، باقي التحصيل"
                            : sale.status === "drafted"
                              ? "اتسجلت، باقي الإرسال"
                              : "مستنية الرفع"}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {sale.status === "needs_stock" && (
                      <>
                        <button
                          type="button"
                          onClick={() => { void openStockFix(sale); }}
                          className="rounded border px-2 py-1 text-xs font-bold"
                        >
                          راجع المخزون
                        </button>
                        {canFixStock && (
                          <button
                            type="button"
                            onClick={() => { void openStockFix(sale); }}
                            className="rounded border border-amber-600 bg-amber-100 px-2 py-1 text-xs font-bold dark:bg-amber-900/40"
                          >
                            عدّل المخزون
                          </button>
                        )}
                        <Link to="/app/inventory" className="rounded border px-2 py-1 text-xs">
                          صفحة المخزون
                        </Link>
                      </>
                    )}
                    {(sale.status === "refused" || sale.status === "needs_stock") && (
                      <>
                        <button
                          type="button"
                          disabled={conflictBusy === sale.id}
                          onClick={() => { void cancelBlockedSale(sale, conflictDefault === "keep_cash"); }}
                          className="rounded border border-red-500 px-2 py-1 text-xs font-bold text-red-700 disabled:opacity-50"
                        >
                          {conflictBusy === sale.id
                            ? "جارٍ..."
                            : conflictDefault === "keep_cash"
                              ? "اقفل البيعة والكاش فضل معانا"
                              : "اقفل البيعة ورجّع الكاش"}
                        </button>
                        <button
                          type="button"
                          disabled={conflictBusy === sale.id}
                          onClick={() => { void cancelBlockedSale(sale, conflictDefault !== "keep_cash"); }}
                          className="rounded border px-2 py-1 text-xs disabled:opacity-50"
                        >
                          {conflictDefault === "keep_cash" ? "ورجّع الكاش بدل كده" : "والكاش فضل معانا"}
                        </button>
                      </>
                    )}
                  </div>
                  {stockFix?.saleId === sale.id && (
                    <div className="mt-2 w-full rounded-lg border-2 border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
                      <p className="font-bold">«{stockFix.name}» — الرصيد المسجل دلوقتي: {stockFix.balance ?? "؟"} {stockFix.baseUnit}</p>
                      {stockFix.movements.length > 0 ? (
                        <div className="mt-2 overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-muted-foreground">
                                <th className="text-start font-bold">الوقت</th>
                                <th className="text-start font-bold">الحركة</th>
                                <th className="text-start font-bold">الكمية</th>
                                <th className="text-start font-bold">مين</th>
                                <th className="text-start font-bold">ملاحظة</th>
                              </tr>
                            </thead>
                            <tbody>
                              {stockFix.movements.map((movement) => (
                                <tr key={movement.id} className="border-t">
                                  <td className="py-1">{new Date(movement.created_at).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</td>
                                  <td className="py-1">{movement.movement_type === "sale" ? "بيع" : movement.movement_type === "purchase" ? "شراء" : movement.movement_type === "adjustment" ? "تسوية" : movement.movement_type}</td>
                                  <td className={`py-1 font-bold ${Number(movement.quantity) < 0 ? "text-red-700" : "text-emerald-700"}`}>{Number(movement.quantity)}</td>
                                  <td className="py-1">{actorName(movement.created_by)}</td>
                                  <td className="py-1">{movement.notes ?? "—"}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          <p className="mt-1 text-xs text-muted-foreground">لو آخر حركة بيع من جهاز تاني، يبقى آخر كمية اتباعت هناك فعلاً. راجع المخزون أو اقفل البيعة.</p>
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-muted-foreground">{stockFix.reviewMessage ?? "مفيش حركات مسجلة على الخامة دي."}</p>
                      )}
                      {canFixStock && stockFix.ingredientId && (
                        <>
                          <p className="mt-3 font-bold">عدّل الرصيد بعد العد</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            الزيادة بتتسجل حركة تسوية باسمك، والبيعة بتترفع تاني لوحدها.
                          </p>
                          <div className="mt-2 flex flex-wrap items-end gap-2">
                            <label className="flex flex-col text-xs font-bold">
                              الرصيد الفعلي
                              <input
                                value={stockFixCount}
                                onChange={(event) => setStockFixCount(event.target.value)}
                                inputMode="decimal"
                                placeholder="0"
                                className="mt-1 w-28 rounded border px-2 py-1 text-sm"
                              />
                            </label>
                            <label className="flex flex-col text-xs font-bold">
                              ملاحظة (اختياري)
                              <input
                                value={stockFixNote}
                                onChange={(event) => setStockFixNote(event.target.value)}
                                className="mt-1 w-44 rounded border px-2 py-1 text-sm"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => { void saveStockFix(); }}
                              disabled={stockFixBusy}
                              className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50"
                            >
                              {stockFixBusy ? "جارٍ الحفظ..." : "احفظ وارفع البيعة"}
                            </button>
                          </div>
                        </>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-2">
                        <span className="text-xs font-bold">الافتراضي عند قفل بيعة متعارضة:</span>
                        <select
                          value={conflictDefault}
                          onChange={(event) => {
                            const value = event.target.value === "keep_cash" ? "keep_cash" : "refund";
                            setConflictDefault(value);
                            writeConflictDefault(value);
                          }}
                          className="rounded border px-2 py-1 text-xs"
                        >
                          <option value="refund">أرجّع الكاش للعميل</option>
                          <option value="keep_cash">الكاش يفضل معانا ونسجله إيداع</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => { setStockFix(null); setStockFixMessage(""); }}
                          className="ms-auto rounded border px-3 py-1 text-xs"
                        >
                          إغلاق
                        </button>
                      </div>
                      {stockFixMessage && <p className="mt-2 font-bold text-red-700">{stockFixMessage}</p>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canCollect && unprintedOrders.length > 0 && (
        <section className="rounded-xl border-2 border-red-600 bg-red-50 p-4 dark:bg-red-950/40">
          <h3 className="font-black text-red-800 dark:text-red-200">فواتير مدفوعة بلا سجل طباعة ({unprintedOrders.length})</h3>
          <p className="mt-1 text-sm text-red-800 dark:text-red-200">التحصيل تم، لكن لا يوجد سجل أن الفاتورة خرجت للطابعة. أعد طباعتها الآن، أو أكّد أنك طبعت النسخة يدويًا.</p>
          <ul className="mt-3 space-y-2">
            {unprintedOrders.slice(0, 10).map((order) => (
              <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-300 bg-white p-3 dark:bg-background">
                <span className="font-bold">فاتورة #{order.order_number ?? order.id.slice(0, 8)} · {money(Number(order.total), (tenant as { currency?: string } | null)?.currency ?? "EGP")}</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => { void printReceiptFor(order); }} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-bold text-white">
                    إعادة الطباعة
                  </button>
                  <button type="button" onClick={() => { void recordReceiptPrint(order.id).then(() => queryClient.invalidateQueries({ queryKey: ["pos-unprinted-paid", tenantId, branchId] })); }} className="rounded-lg border px-3 py-2 text-sm">
                    تم الطباعة يدويًا
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {unprintedOrders.length > 10 && (
            <p className="mt-2 text-xs text-red-800 dark:text-red-200">تظهر أحدث 10 فواتير؛ اطبعها ثم ستظهر الباقي.</p>
          )}
        </section>
      )}

      {canCollect && !sessionLoading && !shiftOpen && !canOpenShift && (
        <section className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <h3 className="font-black text-foreground">لا توجد وردية مفتوحة</h3>
          <p className="mt-1">فتح الوردية وتسجيل رصيد الخزنة من مهام الكاشير أو المدير. الكابتن يفتح الطلبات ويخدم الطاولات، ولا يفتح وردية ولا يحصّل نقدية.</p>
        </section>
      )}

      {!sessionLoading && !shiftOpen && canOpenShift && (
        <section className="rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <h3 className="font-black">فتح وردية جديدة</h3>
          <p className="mt-1">سجّل المبلغ النقدي الموجود في درج الكاشير عند بداية الوردية.</p>
          {!online && <p className="mt-1 font-semibold">مفيش نت: الوردية بتتفتح على الجهاز دلوقتي وبتتسجل على السيرفر أول ما النت يرجع.</p>}
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-44 flex-1 font-semibold">رصيد الفتح بالجنيه
              <input type="number" min="0" step="0.01" value={openingBalance} onChange={(e) => setOpeningBalance(e.target.value)} className="mt-1 h-11 w-full rounded-lg border bg-background px-3 text-foreground" />
            </label>
            <button disabled={openSessionMutation.isPending || !branchId} onClick={() => openSessionMutation.mutate()} className="h-11 rounded-lg bg-emerald-700 px-5 font-bold text-white disabled:opacity-50">
              {openSessionMutation.isPending ? "جارٍ فتح الوردية..." : "فتح الوردية"}
            </button>
          </div>
        </section>
      )}

      {canCollect && shiftOpen && (
        <section className="rounded-xl border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-black">الوردية الحالية والخزنة</h3>
              <p className="mt-1 text-sm text-muted-foreground">رصيد بداية الوردية: {money(shiftOpeningBalance, tenant.currency)}</p>
              <p className="text-xs text-muted-foreground">
                {shiftOpenedAt ? `بدأت ${new Date(shiftOpenedAt).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })} · ` : ""}
                الرصيد المتوقع يتحدث تلقائيًا من رصيد الفتح ومبيعات الكاش والإيداعات والسحوبات.
              </p>
              <p className="mt-2 text-lg font-black text-primary">
                الخزنة المتوقعة: {money(expectedForClose, tenant.currency)}
                {shiftOnDevice && <span className="ms-2 text-xs font-bold text-amber-700 dark:text-amber-300">(حساب على الجهاز)</span>}
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border bg-background p-2">
                  <p className="text-xs font-semibold text-muted-foreground">محصّل كاش (داخل الدرج)</p>
                  <b className="text-base">{money(shiftDrawer.cashCollected, tenant.currency)}</b>
                </div>
                <div className="rounded-lg border bg-background p-2">
                  <p className="text-xs font-semibold text-muted-foreground">محصّل خارج الدرج (بطاقة / محفظة / إنستا باي / أخرى)</p>
                  <b className="text-base">{money(shiftDrawer.outsideCollected, tenant.currency)}</b>
                </div>
              </div>
              {shiftDrawer.negativeExpected && (
                <p className="mt-2 rounded-lg bg-red-50 p-2 text-sm font-bold text-red-800 dark:bg-red-950 dark:text-red-200">
                  الخزنة المتوقعة بالسالب ({money(shiftDrawer.expected, tenant.currency)}): السحوبات أو المصروفات النقدية أكبر من الكاش اللي اتسجل في الدرج، فمفيش عد هيساويها. راجع حركة الخزنة الأول، وأي فرق لازم يتكتب سببه.
                </p>
              )}
            </div>
            <span className={`rounded-lg px-3 py-2 text-xs font-bold ${shiftOnDevice ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200" : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"}`}>
              {shiftOnDevice ? "على الجهاز — مستنية الرفع" : "مفتوحة"}
            </span>
          </div>
          {shiftClosingQueued && (
            <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs font-bold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              الوردية دي اتقفلت على الجهاز وهتتقفل على السيرفر بعد ما بيوعها ترفع.
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-3 border-t pt-3">
            <label className="min-w-44 flex-1 text-sm font-semibold">النقد الفعلي عند الإغلاق بالجنيه
              <input type="number" min="0" step="0.01" value={closingBalance} onChange={(e) => setClosingBalance(e.target.value)} placeholder="أدخل المبلغ بعد العد" className="mt-1 h-11 w-full rounded-lg border bg-background px-3" />
            </label>
            {closingBalance.trim() !== "" && Number.isFinite(Number(closingBalance)) && (() => {
              const expected = expectedForClose;
              const variance = Math.round((Number(closingBalance) - expected) * 100) / 100;
              if (variance === 0) {
                return (
                  <p className="w-full rounded-lg bg-emerald-50 p-2 text-sm font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
                    الخزنة مطابقة للمتوقع ({money(expected, tenant.currency)}).
                  </p>
                );
              }
              return (
                <p className={`w-full rounded-lg p-2 text-sm font-semibold ${variance < 0 ? "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200" : "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200"}`}>
                  {variance < 0 ? "عجز" : "زيادة"} {money(Math.abs(variance), tenant.currency)} عن المتوقع ({money(expected, tenant.currency)}). لازم تكتب السبب قبل الإغلاق.
                </p>
              );
            })()}
            {(shiftDrawer.negativeExpected || (closingBalance.trim() !== "" && Number.isFinite(Number(closingBalance)) && Math.round((Number(closingBalance) - expectedForClose) * 100) / 100 !== 0)) && (
              <label className="min-w-56 flex-1 text-sm font-semibold">سبب الفرق (إلزامي)
                <input value={closingNote} onChange={(e) => setClosingNote(e.target.value)} maxLength={200} placeholder="مثال: فكة ناقصة أو سحب غير مسجل" className="mt-1 h-11 w-full rounded-lg border bg-background px-3" />
              </label>
            )}
            <button disabled={closeSessionMutation.isPending || closeShiftBlockers.length > 0} onClick={() => closeSessionMutation.mutate()} className="h-11 rounded-lg bg-red-700 px-5 font-bold text-white disabled:opacity-50">
              {closeSessionMutation.isPending ? "جارٍ إغلاق الوردية..." : "إغلاق الوردية"}
            </button>
            {closeShiftNotes.length > 0 && (
              <ul className="w-full space-y-1 rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                {closeShiftNotes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            )}
          </div>
          {openShiftTables.length > 0 && (
            <div className="mt-3">
              <ShiftClosePanel
                tables={openShiftTables}
                currency={shiftCurrency}
                busyKey={busyTableKey}
                message={shiftTableMessage}
                method={shiftTableMethod}
                onMethodChange={setShiftTableMethod}
                onSettle={(table) => settleShiftTableMutation.mutate({ table, method: shiftTableMethod })}
                onVoid={(table, reason) => voidShiftTableMutation.mutate({ table, reason })}
              />
            </div>
          )}
          {closeShiftBlockers.length > 0 && (
            <ul className="mt-2 space-y-1 rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {closeShiftBlockers.map((blocker) => <li key={blocker}>• {blocker}</li>)}
            </ul>
          )}

          <div className="mt-4 space-y-3 border-t pt-4">
            <h4 className="font-black">حركة الخزنة</h4>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-sm font-semibold">نوع الحركة
                <select value={movementType} onChange={(e) => setMovementType(e.target.value as "withdrawal" | "deposit" | "refund")} className="mt-1 h-11 w-full rounded-lg border bg-background px-3">
                  <option value="withdrawal">سحب نقدي</option>
                  <option value="deposit">إضافة نقدية</option>
                  <option value="refund">مرتجع نقدي (مش مصروف)</option>
                </select>
              </label>
              <label className="text-sm font-semibold">المبلغ بالجنيه
                <input type="number" min="0.01" step="0.01" value={movementAmount} onChange={(e) => setMovementAmount(e.target.value)} placeholder="0.00" className="mt-1 h-11 w-full rounded-lg border bg-background px-3" />
              </label>
              <label className="text-sm font-semibold">سبب الحركة
                <input value={movementReason} onChange={(e) => setMovementReason(e.target.value)} maxLength={500} placeholder="اكتب سبب السحب أو الإضافة" className="mt-1 h-11 w-full rounded-lg border bg-background px-3" />
              </label>
            </div>
            <button disabled={cashMovementMutation.isPending || !movementAmount.trim() || movementReason.trim().length < 3} onClick={() => cashMovementMutation.mutate()} className="rounded-lg bg-primary px-5 py-3 text-sm font-bold text-primary-foreground disabled:opacity-50">
              {cashMovementMutation.isPending
                ? "جارٍ حفظ الحركة..."
                : movementType === "withdrawal"
                  ? "تسجيل السحب"
                  : movementType === "refund"
                    ? "تسجيل المرتجع"
                    : "تسجيل الإضافة"}
            </button>
            <div className="space-y-2">
              {cashMovements.length === 0 ? (
                <p className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">لا توجد حركات نقدية مسجلة في الوردية.</p>
              ) : cashMovements.map((movement) => (
                <div key={movement.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                  <div>
                    <b className={movement.source === "refund" ? "text-amber-700" : undefined}>
                      {movement.source === "refund" ? "مرتجع نقدي" : movement.movement_type === "withdrawal" ? "سحب نقدي" : "إضافة نقدية"}
                    </b>
                    <p className="mt-1 text-xs text-muted-foreground">{movement.reason} · {time(movement.created_at)}</p>
                  </div>
                  <b className={movement.movement_type === "withdrawal" ? "text-red-600" : "text-emerald-600"}>
                    {movement.movement_type === "withdrawal" ? "−" : "+"}{money(Number(movement.amount), tenant.currency)}
                  </b>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {canCollect && !shiftOpen && closedShiftSummary && (
        <section className="rounded-xl border border-emerald-600/40 bg-emerald-50/60 p-4 dark:bg-emerald-950/20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-black">ملخص الوردية التي أغلقتها</h3>
            <div className="flex gap-2">
              <button type="button" onClick={() => printShiftReport(closedShiftSummary)} className="rounded-lg bg-primary px-3 py-2 text-sm font-bold text-primary-foreground">اطبع تقرير الوردية</button>
              <button type="button" onClick={() => printShiftItemsReport(closedShiftSummary)} className="rounded-lg border px-3 py-2 text-sm font-bold">اطبع مبيعات الأصناف</button>
              <button type="button" onClick={() => setClosedShiftSummary(null)} className="rounded-lg border px-3 py-2 text-sm font-bold">إخفاء</button>
            </div>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">أرقام الوردية زي ما كانت لحظة الإغلاق، من غير أي تكلفة أو ربح.</p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([
              ["المبيعات المحصلة", money(closedShiftSummary.sales, shiftCurrency)],
              ["طلبات مدفوعة", String(closedShiftSummary.paidCount)],
              ["طلبات غير محصلة", String(closedShiftSummary.unpaidCount)],
              ["قيمة غير المحصل", money(closedShiftSummary.unpaidTotal, shiftCurrency)],
              ["كاش في الدرج", money(closedShiftSummary.cash, shiftCurrency)],
              ["الخصومات", money(closedShiftSummary.discount, shiftCurrency)],
              // A shift that took a percentage discount names that part, so the
              // owner can tell it from a fixed amount.
              ...(closedShiftSummary.discountPercentBills
                ? [[
                    `خصومات بنسبة % (${closedShiftSummary.discountPercentBills})`,
                    money(closedShiftSummary.discountPercentPart ?? 0, shiftCurrency),
                  ] as [string, string][]]
                : []),
            ] as [string, string][]).map(([label, value]) => (
              <div key={label} className="rounded-lg border bg-card p-2">
                <p className="text-xs text-muted-foreground">{label}</p>
                <b className="text-sm">{value}</b>
              </div>
            ))}
          </div>

          <div className="mt-3 rounded-xl border bg-card p-3">
            <p className="text-sm font-bold">تفصيل طرق الدفع</p>
            <div className="mt-2 space-y-1 text-sm">
              {closedShiftSummary.methods.length === 0 && (
                <p className="text-xs text-muted-foreground">لا توجد مبيعات محصلة في هذه الوردية.</p>
              )}
              {closedShiftSummary.methods.map((row) => (
                <div key={row.method} className="flex justify-between border-b py-1 last:border-b-0">
                  <span>{paymentLabel[row.method] ?? row.method} <span className="text-xs text-muted-foreground">· {row.orders_count} طلب</span></span>
                  <b>{money(row.total, shiftCurrency)}</b>
                </div>
              ))}
            </div>
            <div className="mt-2 grid gap-1 border-t pt-2 text-xs text-muted-foreground">
              <div className="flex justify-between"><span>داخل الدرج (كاش)</span><b className="text-foreground">{money(closedShiftSummary.cash, shiftCurrency)}</b></div>
              <div className="flex justify-between"><span>محصّل خارج الدرج</span><b className="text-foreground">{money(closedShiftSummary.methods.filter((row) => row.method !== "cash").reduce((sum, row) => sum + row.total, 0), shiftCurrency)}</b></div>
              {closedShiftSummary.cashRefunded > 0 && (
                <div className="flex justify-between"><span>مرتجع نقدي</span><b className="text-foreground">{money(closedShiftSummary.cashRefunded, shiftCurrency)}</b></div>
              )}
              {closedShiftSummary.cashExpenses > 0 && (
                <div className="flex justify-between"><span>مصروفات من الدرج</span><b className="text-foreground">{money(closedShiftSummary.cashExpenses, shiftCurrency)}</b></div>
              )}
              {closedShiftSummary.splitCount > 0 && (
                <div className="flex justify-between"><span>فواتير مقسومة</span><b className="text-foreground">{closedShiftSummary.splitCount} · {money(closedShiftSummary.splitTotal, shiftCurrency)}</b></div>
              )}
              {closedShiftSummary.lateCount > 0 && (
                <div className="flex justify-between"><span>بيعات أوفلاين وصلت متأخرة</span><b className="text-foreground">{closedShiftSummary.lateCount} · {money(closedShiftSummary.lateTotal, shiftCurrency)}</b></div>
              )}
            </div>
          </div>
          <div className="mt-3 space-y-1 border-t pt-3 text-sm">
            <div className="flex justify-between"><span>رصيد الفتح</span><b>{money(closedShiftSummary.openingBalance, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>المتوقع عند الإغلاق</span><b>{money(closedShiftSummary.expected, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>المعدود فعليًا</span><b>{money(closedShiftSummary.counted, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>الفرق</span><b className={closedShiftSummary.variance === 0 ? "text-emerald-600" : closedShiftSummary.variance < 0 ? "text-red-600" : "text-amber-600"}>{varianceLine(closedShiftSummary.variance, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>السحوبات النقدية</span><b>{money(closedShiftSummary.withdrawals, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>الإضافات النقدية</span><b>{money(closedShiftSummary.deposits, shiftCurrency)}</b></div>
            <div className="flex justify-between"><span>الضريبة المحصلة</span><b>{money(closedShiftSummary.tax, shiftCurrency)}</b></div>
          </div>
        </section>
      )}

      {openTablePrompt && (
        <section role="alertdialog" aria-label="الطاولة عليها فاتورة مفتوحة" className="mb-4 rounded-2xl border-2 border-amber-500 bg-amber-50 p-4 dark:bg-amber-950/40">
          <h3 className="text-lg font-black text-amber-900 dark:text-amber-200">الطاولة {openTablePrompt.tableLabel ?? tableLabel} عليها فاتورة مفتوحة</h3>
          <p className="mt-1 text-sm font-semibold text-amber-800 dark:text-amber-300">
            فاتورة رقم {openTablePrompt.orderNumber ?? "-"}
            {openTablePrompt.total != null ? ` بمبلغ ${moneyText(openTablePrompt.total, { currency: tenant.currency })}` : ""}
            {" — مينفعش تتفتح لها فاتورة تانية بنفس الرقم، والأصناف الجديدة هتتضاف على نفس الفاتورة."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                appendToOpenTable.current = true;
                setOpenTablePrompt(null);
                createOrderMutation.mutate();
              }}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white"
            >
              ضيف على نفس الفاتورة
            </button>
            <button
              type="button"
              onClick={() => { setOpenTablePrompt(null); setMessage("الطاولة عليها فاتورة مفتوحة. اقفلها الأول أو اضغط «ضيف على نفس الفاتورة»."); }}
              className="rounded-lg border px-4 py-2 text-sm font-bold"
            >
              رجوع
            </button>
          </div>
        </section>
      )}

      {screen === "operations" ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xl font-black">العمليات</h3>
              <p className="text-sm text-muted-foreground">{filteredOrders.length} عملية</p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setShowFilters((v) => !v)} className={`rounded-xl border px-4 py-2 text-sm font-semibold ${showFilters ? "bg-primary/10 text-primary" : "bg-card"}`}>
                <span className="ml-2">☷</span> الفلتر
              </button>
              <button onClick={() => void refetchOrders()} className="rounded-xl border bg-card px-4 py-2 text-sm">تحديث</button>
            </div>
          </div>

          {canCollect && <button onClick={() => setShowSummary(true)} className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border bg-card p-4 text-right transition hover:border-primary">
            <div>
              <p className="text-sm text-muted-foreground">صافي المبيعات المسجلة · الوردية الحالية</p>
              <p className="mt-1 text-2xl font-black text-primary">{money(salesTotal, tenant.currency)}</p>
            </div>
            <span className="rounded-lg bg-primary/10 px-4 py-2 text-sm font-bold text-primary">تفاصيل المبيعات ←</span>
          </button>}

          {showFilters && (
            <section className="grid gap-3 rounded-2xl border bg-card p-4 md:grid-cols-3">
              <label className="text-sm font-semibold">
                الفترة الزمنية
                <select value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="mt-2 h-11 w-full rounded-lg border bg-background px-3">
                  <option value="today">اليوم</option>
                  <option value="shift">الوردية الحالية</option>
                  <option value="all">كل الفترات</option>
                  <option value="custom">فترة مخصصة</option>
                </select>
                {dateFilter === "custom" && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <input type="date" value={filterFrom} onChange={(e) => setFilterFrom(e.target.value)} className="h-10 min-w-0 rounded-lg border bg-background px-2" />
                    <input type="date" value={filterTo} onChange={(e) => setFilterTo(e.target.value)} className="h-10 min-w-0 rounded-lg border bg-background px-2" />
                  </div>
                )}
              </label>
              <label className="text-sm font-semibold">
                طرق الدفع
                <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className="mt-2 h-11 w-full rounded-lg border bg-background px-3">
                  <option value="all">كل طرق الدفع</option>
                  {Object.entries(paymentLabel).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className="text-sm font-semibold">
                الخصم
                <select value={discountFilter} onChange={(e) => setDiscountFilter(e.target.value)} className="mt-2 h-11 w-full rounded-lg border bg-background px-3">
                  <option value="all">الكل</option>
                  <option value="yes">بخصم</option>
                  <option value="no">بدون خصم</option>
                </select>
              </label>
              <div className="md:col-span-3">
                <button onClick={resetFilters} className="rounded-lg border px-4 py-2 text-sm">مسح الفلاتر</button>
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setTab("all")} className={`rounded-xl px-5 py-2 text-sm font-bold ${tab === "all" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>الكل</button>
            <button onClick={() => setTab("deleted")} className={`rounded-xl px-5 py-2 text-sm font-bold ${tab === "deleted" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>المحذوفات</button>
            {canCollect && <button onClick={() => setTab("online")} className={`inline-flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold ${tab === "online" ? "bg-primary text-primary-foreground" : "border bg-card"}`}>
              <Globe className="size-4"/> طلب أونلاين
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs">{onlineOrders.length}</span>
            </button>}
          </div>

          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث برقم الفاتورة أو الطاولة أو اسم المنتج..." className="h-12 w-full rounded-xl border bg-background px-4" />

          {canCollect && staleUnpaidOrders.length > 0 && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-50/70 p-4 text-sm dark:bg-amber-950/20">
              <p className="font-bold text-amber-800 dark:text-amber-200">
                {staleUnpaidOrders.length} فاتورة غير محصلة من وردية سابقة
              </p>
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                الفواتير دي لسه مفتوحة ومحتاجة تحصيل أو إلغاء. لو مش ظاهرة في القائمة وسّع الفترة الزمنية.
              </p>
              {dateFilter !== "all" && (
                <button type="button" onClick={() => setDateFilter("all")} className="mt-2 rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold">
                  عرض كل الفترات
                </button>
              )}
            </div>
          )}

          {tab !== "online" && dateFilter === "shift" && !sessionLoading && !shiftOpen && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-50/70 p-4 text-sm dark:bg-amber-950/20">
              <p className="font-bold text-amber-800 dark:text-amber-200">مفيش وردية مفتوحة</p>
              <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                القائمة معمولة على «الوردية الحالية»، ومفيش وردية مفتوحة دلوقتي، فمفيش فواتير تابعة لوردية حالية. تقدر تشوف فواتير النهارده من الفلتر، وفيه كمان «كل الفترات».
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => setDateFilter("today")} className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold">
                  عرض فواتير اليوم
                </button>
                {!showFilters && (
                  <button type="button" onClick={() => setShowFilters(true)} className="rounded-lg border border-amber-500/50 px-3 py-1.5 text-xs font-bold">
                    فتح الفلتر
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="space-y-3">
            {canCollect && tab === "online" && (
              <div className="rounded-xl border bg-card p-3 text-sm text-muted-foreground">
                طلبات QR تظهر هنا أولًا. القبول يرسل الطلب للباريستا وينقله إلى «الكل» ضمن الطلبات المنتظرة للتحصيل. الإلغاء يحفظ الطلب في السجل ولا يحذفه.
              </div>
            )}
            {openTableGroups.map((group) => {
              const groupOrders = group.orders.map((item) => orders.find((order) => order.id === item.id)).filter((order): order is OrderRow => Boolean(order));
              return (
                <section key={group.key} className="rounded-2xl border-2 border-primary/30 bg-card p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="text-lg font-black">طاولة {group.tableLabel}</h4>
                      <p className="mt-1 text-xs text-muted-foreground">{group.orders.length} فواتير مفتوحة · إجمالي الطاولة</p>
                      <p className="mt-1 text-xs text-muted-foreground">فتحها: {actorName(groupOrders[0]?.created_by)} · {groupOrders[0] ? time(groupOrders[0].created_at) : ""}</p>
                    </div>
                    <p className="text-xl font-black text-primary">{money(group.total, tenant.currency)}</p>
                  </div>
                  <div className="mt-3 space-y-2 border-t pt-3">
                    {groupOrders.map((order) => (
                      <div key={order.id} className="flex items-stretch gap-2">
                        <button onClick={() => setSelectedOrder(order)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-right hover:border-primary">
                          <span className="text-sm font-semibold">{group.orders.find((item) => item.id === order.id)?.additionNumber === 1 ? "الطلب الأساسي" : "إضافة #" + group.orders.find((item) => item.id === order.id)?.additionNumber} · فاتورة #{order.order_number ?? order.id.slice(0, 8)}</span>
                          <span className="text-sm font-bold">{money(Number(order.total), tenant.currency)}</span>
                          <span className="w-full text-xs text-muted-foreground">{statusText(order)} · {time(order.created_at)} · أضافها: {actorName(order.created_by)}</span>
                        </button>
                        {canCollect && (
                          <button
                            type="button"
                            title={`نقل فاتورة #${order.order_number ?? order.id.slice(0, 8)} لطاولة تانية`}
                            onClick={() => {
                              setSelectedOrder(order);
                              setMoveTableOpen(true);
                              setMoveTableTarget("");
                              setMoveTableConflict(null);
                            }}
                            className="shrink-0 self-center rounded-lg border border-primary/40 px-3 py-2 text-xs font-bold text-primary"
                          >
                            نقل طاولة
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingOrderId(null);
                        setCart([]);
                        setDiscount("0");
                        setDiscountType("amount");
                        setOrderType("dine_in");
                        setTableLabel(group.tableLabel);
                        setAppendTarget(groupOrders[0]?.id ?? null);
                        setNotes("");
                        setMessage("");
                        setScreen("sale");
                      }}
                      disabled={!session?.id}
                      className="min-h-10 flex-1 rounded-lg border border-primary px-4 py-2 text-sm font-bold text-primary disabled:opacity-40"
                    >
                      + إضافة طلب للطاولة {group.tableLabel}
                    </button>
                    {canCollect && <>
                      <label className="min-w-36 flex-1 text-xs font-semibold">طريقة الدفع
                        <select value={tablePaymentMethod} onChange={(event) => setTablePaymentMethod(event.target.value as PaymentMethod | "")} className="mt-1 h-10 w-full rounded-lg border bg-background px-3 text-sm">
                          <option value="">اختار الطريقة</option>
                          {SELECTABLE_PAYMENT_METHODS.map((key) => <option key={key} value={key}>{paymentLabel[key] ?? key}</option>)}
                        </select>
                      </label>
                      <button type="button" disabled={payTableMutation.isPending || groupOrders.length !== group.orders.length || !tablePaymentMethod}
                        onClick={() => {
                          if (!tablePaymentMethod) return;
                          payTableMutation.mutate({
                            tableLabel: group.tableLabel,
                            orderIds: group.orders.map((order) => order.id),
                            method: tablePaymentMethod,
                            total: group.total,
                          });
                        }}
                        className="min-h-10 flex-1 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-40">
                        {payTableMutation.isPending
                          ? "جارٍ تحصيل الطاولة..."
                          : groupOrders.length !== group.orders.length
                            ? "جارٍ تحديث فواتير الطاولة..."
                            : tablePaymentMethod
                              ? `تحصيل الفاتورة المجمعة — ${paymentLabel[tablePaymentMethod] ?? tablePaymentMethod}`
                              : "اختار طريقة الدفع الأول"}
                      </button>
                    </>}
                    {canPrintCustomerBill && <button type="button" title="فاتورة مؤقتة للطاولة" aria-label="فاتورة مؤقتة للطاولة" onClick={() => printTableCustomerBill(group.tableLabel, groupOrders)} className="inline-flex size-10 items-center justify-center rounded-lg border"><Receipt className="size-5" /></button>}
                  </div>
                </section>
              );
            })}
            {visibleOrders.length === 0 && openTableGroups.length === 0 ? (
              <div className="rounded-2xl border border-dashed bg-card p-10 text-center text-sm text-muted-foreground">
                {tab === "online" ? "لا توجد طلبات أونلاين في هذه الوردية." : "لا توجد عمليات مطابقة للفلاتر الحالية."}
              </div>
            ) : visibleOrders.map((order) => tab === "online" ? (
              <article key={order.id} className={`rounded-2xl border bg-card p-4 ${order.online_order_status === "cancelled" ? "border-red-500/30 opacity-90" : "border-amber-500/40"}`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-lg font-black">طلب أونلاين #{order.order_number ?? order.id.slice(0, 8)}</h4>
                      <span className={`rounded-full px-3 py-1 text-xs font-bold ${order.online_order_status === "cancelled" ? "bg-red-500/10 text-red-700 dark:text-red-300" : "bg-amber-500/10 text-amber-700 dark:text-amber-300"}`}>
                        {order.online_order_status === "cancelled" ? "ملغي" : order.online_order_status === "accepted" ? "تم القبول · بانتظار الإرسال" : "بانتظار قرار الكاشير"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">ترابيزة {order.table_label ?? "—"} · {dateLabel(order.created_at)} · {time(order.created_at)}</p>
                  </div>
                  <b className="text-xl text-primary">{money(Number(order.total), tenant.currency)}</b>
                </div>
                <div className="mt-3 divide-y rounded-xl border">
                  {(order.order_items ?? []).map((item, index) => (
                    <div key={index} className="flex items-center justify-between gap-3 p-3 text-sm">
                      <span>{item.product_name}</span><b>× {item.quantity}</b>
                    </div>
                  ))}
                </div>
                {order.notes && <p className="mt-3 rounded-lg bg-muted p-3 text-sm">ملاحظات العميل: {order.notes}</p>}
                {order.online_order_status === "cancelled" ? (
                  <div className="mt-3 rounded-xl bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-300">
                    <b>تم إلغاء هذا الطلب</b>
                    {order.online_order_cancel_reason && <p className="mt-1">السبب: {order.online_order_cancel_reason}</p>}
                    <p className="mt-1 text-xs opacity-75">{order.online_order_cancelled_at ? "وقت الإلغاء: " + dateLabel(order.online_order_cancelled_at) + " · " + time(order.online_order_cancelled_at) : "محفوظ في سجل الطلبات"}</p>
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {order.online_order_status === "awaiting_cashier" ? (
                      <button type="button" disabled={reviewOnlineOrderMutation.isPending} onClick={() => reviewOnlineOrderMutation.mutate({orderId:order.id,decision:"accept"})} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-50">
                        <Check className="size-4"/> قبول الطلب
                      </button>
                    ) : (
                      <button type="button" disabled={reviewOnlineOrderMutation.isPending} onClick={() => reviewOnlineOrderMutation.mutate({orderId:order.id,decision:"send"})} className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-2 font-bold text-white disabled:opacity-50">
                        <Check className="size-4"/> إرسال الطلب للباريستا
                      </button>
                    )}
                    <button type="button" disabled={reviewOnlineOrderMutation.isPending} onClick={() => {setOnlineCancelOrderId(order.id);setOnlineCancelReason("");}} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-red-500/40 px-4 py-2 font-bold text-red-700 dark:text-red-300 disabled:opacity-50">
                      <X className="size-4"/> إلغاء
                    </button>
                  </div>
                )}
              </article>
            ) : (
              <div key={order.id} className="flex items-stretch gap-2">
              <button onClick={() => setSelectedOrder(order)} className="block w-full rounded-2xl border bg-card p-4 text-right transition hover:border-primary hover:shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h4 className="font-black">فاتورة #{order.order_number ?? order.id.slice(0, 8)}</h4>
                    <p className="mt-1 text-xs text-muted-foreground">{typeLabel(order.order_type, order.table_label)} · {dateLabel(order.created_at)} · {time(order.created_at)}</p>
                  </div>
                  <div className="text-left">
                    <p className="text-lg font-black text-primary">{money(Number(order.total), tenant.currency)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{paymentLabel[order.payment_method ?? ""] ?? "لم يتم الدفع"}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                  <div className="flex flex-wrap gap-2">
                    {(order.order_items ?? []).slice(0, 4).map((item, i) => (
                      <span key={i} className="rounded-full bg-muted px-3 py-1 text-xs">{item.product_name} × {item.quantity}</span>
                    ))}
                    {(order.order_items?.length ?? 0) > 4 && <span className="text-xs text-muted-foreground">+ المزيد</span>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {order.payment_status !== "paid" && order.status !== "cancelled" && order.status !== "refunded" && order.cash_session_id !== activeSessionId && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300">وردية سابقة · غير محصلة</span>
                    )}
                    <span className={`text-xs font-bold ${order.status === "completed" ? "text-emerald-700 dark:text-emerald-300" : order.barista_status === "rejected" ? "text-red-600" : "text-amber-700 dark:text-amber-300"}`}>{statusText(order)}</span>
                  </div>
                </div>
                <p className="mt-2 text-xs font-semibold text-primary">عرض تفاصيل الفاتورة ←</p>
              </button>
              {canCollect && order.payment_status === "paid" && order.status === "pending" && (
                <button
                  type="button"
                  disabled={completePaidMutation.isPending}
                  onClick={() => completePaidMutation.mutate(order.id)}
                  className="shrink-0 self-center rounded-xl border border-sky-600 px-3 py-2 text-xs font-bold text-sky-700 disabled:opacity-50 dark:text-sky-300"
                >
                  تم التسليم
                </button>
              )}
              </div>
            ))}
          </div>

          <button onClick={() => { setMessage(""); setScreen("sale"); }} className="fixed bottom-7 left-6 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-3xl font-light text-primary-foreground shadow-xl transition hover:scale-105" aria-label="عملية بيع جديدة">+</button>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xl font-black">{editingOrderId ? "تعديل طلب قائم" : "عملية بيع جديدة"}</h3>
              <p className="text-sm text-muted-foreground">{editingOrderId ? "عدّل الأصناف والكميات والخصم والطاولة ثم أعد الإرسال للباريستا" : "اختر المنتجات وأضفها إلى الفاتورة"}</p>
            </div>
            <button onClick={() => { setEditingOrderId(null); setCart([]); setDiscount("0"); setDiscountType("amount"); setTableLabel(""); setNotes(""); setScreen("operations"); }} className="rounded-xl border px-4 py-2 text-sm">إلغاء والعودة للعمليات</button>
          </div>

          <div className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-3 xl:grid-cols-[210px_minmax(400px,1.8fr)_minmax(260px,0.9fr)] xl:gap-4">
            <aside className="order-3 col-span-2 space-y-4 rounded-2xl border bg-card p-4 xl:col-span-1 xl:order-3">
              <div className="flex items-center justify-between">
                <div><h4 className="font-black">الفاتورة الحالية</h4><p className="text-xs text-muted-foreground">{itemCount(cart)} قطعة</p></div>
                {cart.length > 0 && <button onClick={() => setCart([])} className="text-xs font-semibold text-destructive">إفراغ السلة</button>}
              </div>

              {cart.length === 0 ? (
                <div className="rounded-xl border border-dashed p-7 text-center text-sm text-muted-foreground">السلة فارغة<br />اختر منتجاً لإضافته</div>
              ) : (
                <div className="max-h-80 space-y-3 overflow-y-auto">
                  {cart.map((line) => (
                    <div key={line.variantId} className="rounded-xl border p-3">
                      <div className="flex items-start justify-between gap-2"><b className="text-sm">{line.name}</b><button onClick={() => setCart((c) => removeLine(c, line.variantId))} className="text-xs text-destructive">حذف</button></div>
                      <p className="mt-1 text-xs text-muted-foreground">سعر الوحدة: {money(line.unitPrice, tenant.currency)}</p>
                      <label className="mt-3 block text-xs font-semibold text-amber-700 dark:text-amber-300">تعليق الباريستا لهذا المشروب
                        <textarea value={line.notes ?? ""} onChange={(e) => setCart((current) => current.map((item) => item.variantId === line.variantId ? { ...item, notes: e.target.value.slice(0, 300) } : item))} rows={2} maxLength={300} placeholder="مثال: بدون سكر، ثلج زيادة..." className="mt-1 w-full rounded-lg border border-amber-300 bg-background p-2 text-sm font-normal" />
                      </label>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1">
                          <button onClick={() => setCart((c) => setQuantity(c, line.variantId, line.quantity - 1))} className="h-8 w-8 rounded-lg border">−</button>
                          <span className="min-w-8 text-center text-sm font-bold">{line.quantity}</span>
                          <button onClick={() => setCart((c) => setQuantity(c, line.variantId, line.quantity + 1))} className="h-8 w-8 rounded-lg border">+</button>
                        </div>
                        <b className="text-sm">{money(line.quantity * line.unitPrice, tenant.currency)}</b>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3 border-t pt-4">
                <label className="block text-sm font-semibold">نوع الطلب
                  <select value={orderType} onChange={(e) => setOrderType(e.target.value as OrderType)} className="mt-1 h-10 w-full rounded-lg border bg-background px-3">
                    <option value="dine_in">صالة</option><option value="takeaway">تيك أواي</option><option value="delivery">دليفري</option>
                  </select>
                </label>
                {orderType === "dine_in" && <label className="block text-sm font-semibold">رقم الطاولة
                  <select value={tableLabel} onChange={(e) => setTableLabel(e.target.value)} className="mt-1 h-10 w-full rounded-lg border bg-background px-3">
                    <option value="">اختر رقم الطاولة</option>
                    {Array.from({ length: 100 }, (_, index) => String(index + 1)).map((table) => (
                      <option key={table} value={table}>{table}</option>
                    ))}
                  </select>
                </label>}
                {orderType === "delivery" && (
                  <div className="space-y-2 rounded-xl border border-sky-500/30 p-3">
                    <p className="text-sm font-bold">بيانات التوصيل</p>
                    <label className="block text-sm font-semibold">اسم العميل
                      <input value={deliveryName} onChange={(e) => setDeliveryName(e.target.value)} className="mt-1 h-10 w-full rounded-lg border bg-background px-3" placeholder="اسم العميل" />
                    </label>
                    <label className="block text-sm font-semibold">تليفون العميل
                      <input value={deliveryPhone} onChange={(e) => setDeliveryPhone(e.target.value)} inputMode="tel" className="mt-1 h-10 w-full rounded-lg border bg-background px-3" placeholder="01xxxxxxxxx" />
                    </label>
                    <label className="block text-sm font-semibold">العنوان
                      <textarea value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border bg-background p-2 text-sm" placeholder="الشارع، رقم العمارة، الدور، علامة مميزة" />
                    </label>
                  </div>
                )}
                <div className="block text-sm font-semibold">
                  <span>الخصم</span>
                  <div className="mt-1 flex gap-2">
                    <div role="group" aria-label="نوع الخصم" className="flex shrink-0 overflow-hidden rounded-lg border">
                      {DISCOUNT_TYPES.map((kind) => (
                        <button
                          key={kind}
                          type="button"
                          aria-pressed={discountType === kind}
                          onClick={() => { setDiscountType(kind); setDiscount("0"); }}
                          className={`h-10 px-3 text-sm font-bold ${discountType === kind ? "bg-primary text-primary-foreground" : "bg-background"}`}
                        >
                          {kind === "amount" ? "مبلغ" : "نسبة %"}
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max={discountType === "percent" ? MAX_DISCOUNT_PERCENT : totals.subtotal}
                      value={discount}
                      onChange={(e) => setDiscount(e.target.value)}
                      aria-label={discountType === "percent" ? "نسبة الخصم" : "الخصم بالجنيه"}
                      className="h-10 w-full rounded-lg border bg-background px-3"
                    />
                  </div>
                  <p className={`mt-1 text-xs ${discountPercentInvalid ? "font-bold text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>
                    {discountType === "percent"
                      ? discountPercentInvalid
                        ? `النسبة لا تزيد عن ${MAX_DISCOUNT_PERCENT}%.`
                        : `النسبة على إجمالي ${money(totals.subtotal, tenant.currency)} = خصم ${money(totals.discount, tenant.currency)}`
                      : `الخصم بالجنيه على إجمالي ${money(totals.subtotal, tenant.currency)}`}
                  </p>
                </div>
                <label className="block text-sm font-semibold">ملاحظات الطلب / العميل
                  <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={500} className="mt-1 w-full rounded-lg border bg-background p-3" placeholder="ملاحظات عامة على الطلب أو طلبات العميل..." />
                </label>
              </div>

              <div className="space-y-2 border-t pt-4 text-sm">
                <div className="flex justify-between"><span>الإجمالي قبل الخصم</span><b>{money(totals.subtotal, tenant.currency)}</b></div>
                <div className="flex justify-between"><span>الخصم{totals.discountPercent ? ` (${totals.discountPercent}%)` : ""}</span><b>{money(totals.discount, tenant.currency)}</b></div>
                <div className="flex justify-between"><span>الخدمة</span><b>{money(totals.service, tenant.currency)}</b></div>
                <div className="flex justify-between"><span>الضريبة</span><b>{money(totals.tax, tenant.currency)}</b></div>
                <div className="flex justify-between border-t pt-3 text-lg font-black"><span>الإجمالي</span><span className="text-primary">{money(totals.total, tenant.currency)}</span></div>
              </div>

              {!editingOrderId && openTicketsForTable.length > 0 && (
                <div role="status" className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
                  <p className="font-black text-amber-900 dark:text-amber-200">
                    {openTicketsForTable.length === 1
                      ? `الطاولة ${tableLabel.trim()} عليها فاتورة مفتوحة — الأصناف هتتضاف عليها كجولة جديدة.`
                      : `الطاولة ${tableLabel.trim()} عليها ${openTicketsForTable.length} فواتير مفتوحة — اختار الفاتورة اللي هتتضاف عليها.`}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {openTicketsForTable.map((ticket) => (
                      <li key={ticket.id}>
                        <label className="flex cursor-pointer items-center gap-2 rounded-lg border bg-card px-2 py-1.5">
                          <input
                            type="radio"
                            name="append-ticket"
                            checked={appendTarget === ticket.id}
                            onChange={() => setAppendTarget(ticket.id)}
                          />
                          <span className="font-bold">فاتورة #{ticket.order_number ?? ticket.id.slice(0, 8)}</span>
                          <span>{money(Number(ticket.total ?? 0), tenant.currency)}</span>
                          <span className="text-xs text-muted-foreground">{time(ticket.created_at)}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {`اضغط «إرسال الطلب للباريستا» عادي — الأصناف الجديدة هتتضاف على الفاتورة المختارة، مش هتفتح فاتورة تانية.`}
                  </p>
                </div>
              )}

              {canCollect && !online && !editingOrderId ? (
                <button type="button" disabled={!shiftOpen || !cart.length} onClick={() => void checkoutOffline()} className="w-full rounded-xl bg-amber-700 py-3 font-bold text-white disabled:opacity-40">
                  تحصيل أوفلاين وحفظ على الجهاز
                </button>
              ) : (
              <button disabled={!session?.id || !cart.length || createOrderMutation.isPending || updateOrderMutation.isPending || (orderType === "dine_in" && !tableLabel.trim())} onClick={() => editingOrderId ? updateOrderMutation.mutate() : createOrderMutation.mutate()} className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white disabled:opacity-40">
                {updateOrderMutation.isPending || createOrderMutation.isPending ? "جارٍ الحفظ..." : editingOrderId ? "حفظ التعديلات وإعادة الإرسال" : "إرسال الطلب للباريستا"}
              </button>
              )}
            </aside>

            <section className="order-2 min-w-0 space-y-4 xl:order-2">
              <input value={productSearch} onChange={(e) => setProductSearch(e.target.value)} disabled={!categoryId} placeholder={categoryId ? "ابحث داخل القسم..." : "اختر قسمًا أولًا"} className="h-12 w-full rounded-xl border bg-background px-4 disabled:cursor-not-allowed disabled:opacity-50" />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {products.map((product) => (
                  <button
                    key={product.id}
                    onClick={() => addProduct(product)}
                    disabled={product.soldOut}
                    aria-disabled={product.soldOut}
                    className={`flex min-h-36 flex-col items-center justify-between rounded-2xl border bg-card p-3 text-center transition ${product.soldOut ? "cursor-not-allowed opacity-50" : "hover:border-primary hover:shadow-sm"}`}
                  >
                    <div className="flex h-16 w-full items-center justify-center rounded-xl bg-muted text-3xl">☕</div>
                    <span className="mt-2 line-clamp-2 text-sm font-bold">{product.name}</span>
                    <span className="mt-2 font-black text-primary">{money(product.price, tenant.currency)}</span>
                    <span className={`mt-1 text-xs ${product.soldOut ? "font-bold text-destructive" : "text-muted-foreground"}`}>
                      {product.soldOut ? "نفدت الكمية" : "+ إضافة"}
                    </span>
                  </button>
                ))}
              </div>
              {!categoryId ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">اختر قسمًا من الشريط الجانبي لعرض منتجاته.</p> : products.length === 0 ? <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">لا توجد منتجات مطابقة في هذا القسم.</p> : null}
            </section>

            <aside className="order-1 min-w-0 space-y-2 rounded-2xl border bg-card p-2 xl:order-1 xl:p-3">
              <h4 className="mb-3 text-center font-black text-sm xl:text-base">الأقسام</h4>
              <div className="max-h-[70vh] space-y-2 overflow-y-auto overscroll-contain">
                {catalog.categories.map((category) => (
                  <button key={category.id} onClick={() => setCategoryId(category.id)} aria-pressed={categoryId === category.id} className={`w-full rounded-xl px-2 py-3 text-center text-xs font-semibold leading-snug transition xl:px-3 xl:text-right xl:text-sm ${categoryId === category.id ? "bg-primary text-primary-foreground shadow-sm" : "border bg-background hover:border-primary/60"}`}>{category.name}</button>
                ))}
                {catalog.categories.length === 0 && <p className="text-center text-xs text-muted-foreground">لا توجد أقسام</p>}
              </div>
            </aside>
          </div>
        </>
      )}

      {onlineCancelOrderId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={() => setOnlineCancelOrderId(null)}>
          <section role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border bg-card p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black">تأكيد إلغاء طلب الأونلاين</h3>
            <p className="mt-1 text-sm text-muted-foreground">سيظل الطلب محفوظًا في سجل طلبات الأونلاين بحالة «ملغي» ولن يُرسل للباريستا أو يُحصّل.</p>
            <label className="mt-4 block text-sm font-semibold">سبب الإلغاء (اختياري)
              <textarea value={onlineCancelReason} onChange={(event) => setOnlineCancelReason(event.target.value)} maxLength={500} rows={3} placeholder="اكتب سبب الإلغاء..." className="mt-2 w-full rounded-xl border bg-background p-3"/>
            </label>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={() => setOnlineCancelOrderId(null)} className="min-h-11 flex-1 rounded-xl border px-4 font-bold">رجوع</button>
              <button type="button" disabled={reviewOnlineOrderMutation.isPending} onClick={() => reviewOnlineOrderMutation.mutate({orderId:onlineCancelOrderId,decision:"cancel",reason:onlineCancelReason})} className="min-h-11 flex-1 rounded-xl bg-red-700 px-4 font-bold text-white disabled:opacity-50">{reviewOnlineOrderMutation.isPending ? "جارٍ الإلغاء..." : "تأكيد الإلغاء"}</button>
            </div>
          </section>
        </div>
      )}

      {removeLineTarget && selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={() => { if (!removeTicketLineMutation.isPending) setRemoveLineTarget(null); }}>
          <section role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border bg-card p-5 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <h3 className="text-lg font-black">مسح صنف من الفاتورة</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              هيتشال «{removeLineTarget.name}» من الفاتورة #{selectedOrder.order_number ?? selectedOrder.id.slice(0, 8)}، والإجمالي هيتحسب من جديد. الفاتورة هتفضل مفتوحة.
            </p>
            <label className="mt-4 block text-sm font-semibold">سبب المسح (اختياري)
              <textarea value={removeLineReason} onChange={(event) => setRemoveLineReason(event.target.value)} maxLength={300} rows={2} placeholder="مثال: العميل غير الطلب" className="mt-2 w-full rounded-xl border bg-background p-3" />
            </label>
            <div className="mt-4 flex gap-2">
              <button type="button" disabled={removeTicketLineMutation.isPending} onClick={() => setRemoveLineTarget(null)} className="min-h-11 flex-1 rounded-xl border px-4 font-bold disabled:opacity-50">رجوع</button>
              <button
                type="button"
                disabled={removeTicketLineMutation.isPending}
                onClick={() => removeTicketLineMutation.mutate({ orderId: selectedOrder.id, itemId: removeLineTarget.id, reason: removeLineReason })}
                className="min-h-11 flex-1 rounded-xl bg-red-700 px-4 font-bold text-white disabled:opacity-50"
              >
                {removeTicketLineMutation.isPending ? "جارٍ المسح..." : "تأكيد المسح"}
              </button>
            </div>
          </section>
        </div>
      )}

      {selectedOrder && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-3" onClick={closeOrderDetails}>
          <section role="dialog" aria-modal="true" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between gap-3">
              <div><h3 className="text-xl font-black">تفاصيل الفاتورة</h3><p className="text-sm text-muted-foreground">رقم #{selectedOrder.order_number ?? selectedOrder.id.slice(0, 8)}</p></div>
              <div className="flex items-center gap-2">
                {canPrintCustomerBill && !selectedOrder.deleted_at && !["cancelled", "refunded"].includes(selectedOrder.status) && (
                  <button type="button" title="فاتورة مؤقتة" aria-label="فاتورة مؤقتة" onClick={() => void printSelectedOrder("customer_bill")} className="relative inline-flex size-10 items-center justify-center rounded-lg border">
                    <Receipt className="size-5" />{printCounts.customer_bill > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-[9px] leading-4 text-primary-foreground">{printCounts.customer_bill}</span>}
                  </button>
                )}
                {canCollect && !selectedOrder.deleted_at && selectedOrder.status === "pending" && ["sent", "accepted"].includes(selectedOrder.barista_status ?? "") && (
                  <button type="button" title="تذكرة تحضير" aria-label="تذكرة تحضير" onClick={() => void printSelectedOrder("barista_ticket")} className="relative inline-flex size-10 items-center justify-center rounded-lg border">
                    <ChefHat className="size-5" />{printCounts.barista_ticket > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-primary px-1 text-[9px] leading-4 text-primary-foreground">{printCounts.barista_ticket}</span>}
                  </button>
                )}
                <button onClick={closeOrderDetails} disabled={payMutation.isPending} className="rounded-lg border px-3 py-2 disabled:opacity-40">إغلاق</button>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-muted-foreground">نوع الطلب</p><b>{typeLabel(selectedOrder.order_type, selectedOrder.table_label)}</b></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-muted-foreground">التاريخ والوقت</p><b>{dateLabel(selectedOrder.created_at)} · {time(selectedOrder.created_at)}</b></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-muted-foreground">الحالة</p><b>{statusText(selectedOrder)}</b></div>
              <div className="rounded-xl bg-muted/50 p-3"><p className="text-muted-foreground">الدفع</p><b>{paymentLabel[selectedOrder.payment_method ?? ""] ?? "لم يتم الدفع"}</b></div>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl border">
              <div className={`grid ${canEditSelectedLines ? "grid-cols-[1fr_auto_auto_auto]" : "grid-cols-[1fr_auto_auto]"} gap-2 bg-muted p-3 text-xs font-bold`}><span>الصنف</span><span>الكمية</span><span>الإجمالي</span>{canEditSelectedLines && <span>مسح</span>}</div>
              {(selectedOrder.order_items ?? []).map((item, i) => (
                <div key={i} className={`grid ${canEditSelectedLines ? "grid-cols-[1fr_auto_auto_auto]" : "grid-cols-[1fr_auto_auto]"} items-start gap-2 border-t p-3 text-sm`}>
                  <div>{item.product_name}{item.notes && <p className="mt-1 whitespace-pre-wrap rounded-md bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100"><b>تعليق الباريستا:</b> {item.notes}</p>}
                    {Number(item.refunded_quantity ?? 0) > 0 && (
                      <p className="mt-1 rounded-md bg-rose-500/10 p-2 text-xs font-bold text-rose-700 dark:text-rose-300">
                        مرتجع × {Number(item.refunded_quantity)} · {money(Number(item.refunded_quantity) * Number(item.unit_price ?? 0), tenant.currency)}
                        {Number(item.refunded_quantity) < Number(item.quantity) && <span className="opacity-80"> (من أصل {Number(item.quantity)})</span>}
                      </p>
                    )}
                  </div>
                  <span>{item.quantity}</span>
                  <b>{money(Number(item.line_total ?? Number(item.unit_price ?? 0) * item.quantity), tenant.currency)}</b>
                  {canEditSelectedLines && (item.id ? (
                    <button
                      type="button"
                      title={`مسح «${item.product_name}» من الفاتورة`}
                      onClick={() => { setRemoveLineTarget({ id: item.id as string, name: item.product_name }); setRemoveLineReason(""); }}
                      className="rounded-lg border border-red-500/40 px-2 py-1 text-xs font-bold text-red-700 dark:text-red-300"
                    >
                      مسح
                    </button>
                  ) : <span />)}
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-2 text-sm">
              <div className="flex justify-between"><span>قبل الخصم</span><b>{money(Number(selectedOrder.subtotal ?? 0), tenant.currency)}</b></div>
              <div className="flex justify-between"><span>الخصم{Number(selectedOrder.discount_percent ?? 0) > 0 ? ` (${Number(selectedOrder.discount_percent)}%)` : ""}</span><b>{money(Number(selectedOrder.discount ?? 0), tenant.currency)}</b></div>
              <div className="flex justify-between"><span>الضريبة</span><b>{money(Number(selectedOrder.tax ?? 0), tenant.currency)}</b></div>
              <div className="flex justify-between border-t pt-3 text-xl font-black"><span>الإجمالي</span><span className="text-primary">{money(Number(selectedOrder.total), tenant.currency)}</span></div>
              {orderRefundedTotal > 0 && (
                <>
                  <div className="flex justify-between"><span>المدفوع في الأصل</span><b>{money(Number(selectedOrder.total), tenant.currency)}</b></div>
                  <div className="flex justify-between text-rose-700 dark:text-rose-300"><span>المرتجع</span><b>{money(orderRefundedTotal, tenant.currency)}</b></div>
                  <div className="flex justify-between border-t pt-3 text-lg font-black"><span>الصافي بعد المرتجع</span><span>{money(Number(selectedOrder.total) - orderRefundedTotal, tenant.currency)}</span></div>
                </>
              )}
            </div>
            {canCollect && !selectedOrder.deleted_at && ["draft", "pending"].includes(selectedOrder.status) && selectedOrder.payment_status !== "paid" && (
              <div className="mt-4 rounded-xl border border-primary/30 p-3">
                <h4 className="font-bold">تعديل الفاتورة</h4>
                {selectedOrder.order_type !== "dine_in" ? (
                  <p className="mt-1 text-xs text-muted-foreground">نقل الطاولة متاح لطلبات الصالة بس. لمسح صنف استخدم زر «مسح» جنب الصنف.</p>
                ) : moveTableOpen ? (
                  <div className="mt-2 space-y-2">
                    <label className="block text-sm font-semibold">الطاولة الجديدة
                      <select
                        value={moveTableTarget}
                        onChange={(event) => { setMoveTableTarget(event.target.value); setMoveTableConflict(null); }}
                        className="mt-1 h-10 w-full rounded-lg border bg-background px-3"
                      >
                        <option value="">اختار رقم الطاولة</option>
                        {Array.from({ length: 100 }, (_, index) => String(index + 1))
                          .filter((table) => table !== (selectedOrder.table_label ?? "").trim())
                          .map((table) => (
                            <option key={table} value={table}>{table}</option>
                          ))}
                      </select>
                    </label>
                    {moveTableConflict && (
                      <div role="alertdialog" aria-label="الطاولة عليها فاتورة مفتوحة" className="rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
                        <p className="font-black text-amber-900 dark:text-amber-200">
                          الطاولة {moveTableConflict.tableLabel} عليها فاتورة مفتوحة رقم #{moveTableConflict.orderNumber ?? "—"} بمبلغ {money(Number(moveTableConflict.total ?? 0), tenant.currency)}
                        </p>
                        <p className="mt-1 text-xs text-amber-800 dark:text-amber-200">
                          لو نقلت، الفاتورتين هيبقوا على نفس الطاولة، كل واحدة بذمتها. مش هيتدمجوا ومش هيتلغوا.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" disabled={moveTableMutation.isPending} onClick={() => moveTableMutation.mutate({ order: selectedOrder, table: moveTableTarget, allowShared: true })} className="min-h-10 flex-1 rounded-lg bg-amber-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
                            {moveTableMutation.isPending ? "جارٍ النقل..." : "انقل برضه"}
                          </button>
                          <button type="button" disabled={moveTableMutation.isPending} onClick={() => setMoveTableConflict(null)} className="min-h-10 flex-1 rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-50">
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" disabled={!moveTableTarget || moveTableMutation.isPending} onClick={() => moveTableMutation.mutate({ order: selectedOrder, table: moveTableTarget, allowShared: false })} className="min-h-10 flex-1 rounded-lg border border-primary px-3 py-2 text-sm font-bold text-primary disabled:opacity-40">
                        {moveTableMutation.isPending ? "جارٍ النقل..." : `نقل الفاتورة لطاولة ${moveTableTarget || "..."}`}
                      </button>
                      <button type="button" onClick={() => { setMoveTableOpen(false); setMoveTableTarget(""); setMoveTableConflict(null); }} className="min-h-10 rounded-lg border px-3 py-2 text-sm font-bold">
                        رجوع
                      </button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => { setMoveTableOpen(true); setMoveTableTarget(""); setMoveTableConflict(null); }} className="mt-2 w-full rounded-xl border border-primary py-3 font-bold text-primary">
                    نقل الفاتورة لطاولة تانية
                  </button>
                )}
              </div>
            )}
            {selectedOrder.notes && <p className="mt-3 rounded-xl bg-muted p-3 text-sm">ملاحظات الطلب / العميل: {selectedOrder.notes}</p>}
            {orderDelivery && (
              <div className="mt-3 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-sm">
                <p className="font-bold">بيانات التوصيل</p>
                <p className="mt-1">العميل: {orderDelivery.customer_name}</p>
                <a href={`tel:${orderDelivery.phone}`} className="mt-1 block font-bold text-sky-700 underline dark:text-sky-300">{orderDelivery.phone}</a>
                <p className="mt-1 whitespace-pre-wrap">{orderDelivery.address}</p>
              </div>
            )}
            {orderPayments.length > 0 && (
              <div className="mt-3 rounded-xl border p-3 text-sm">
                <p className="font-bold">تفاصيل الدفع</p>
                <div className="mt-2 space-y-1">
                  {orderPayments.map((part) => (
                    <div key={part.id} className="flex justify-between">
                      <span>{paymentLabel[part.method] ?? part.method}</span>
                      <b>{money(Number(part.amount), tenant.currency)}</b>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {canCollect && canRefundOrder && (selectedOrder.payment_status === "paid" || orderRefundedTotal > 0) && (
              <div className="mt-4 rounded-xl border border-rose-500/30 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-rose-700 dark:text-rose-300">مرتجع</h4>
                  {refundableLines.length > 0 && selectedOrder.payment_status !== "cancelled" && (
                    <button type="button" onClick={() => {
                        setRefundFormOpen((open) => !open);
                        setRefundLines({});
                        // The refund comes out of the pocket that carried the most of
                        // this bill, so the drawer stays honest by default.
                        const largest = dominantMethod(
                          orderPayments.map((part) => ({ method: part.method as PaymentMethod, amount: Number(part.amount) })),
                        );
                        setRefundMethod(largest ?? "cash");
                      }} className="rounded-lg border border-rose-500/40 px-3 py-2 text-sm font-bold text-rose-700 dark:text-rose-300">
                      {refundFormOpen ? "إلغاء" : "تسجيل مرتجع"}
                    </button>
                  )}
                </div>
                {refundFormOpen && (
                  <div className="mt-3 space-y-3">
                    {refundableLines.map((item) => (
                      <label key={item.id} className="flex items-center justify-between gap-2 text-sm">
                        <span>{item.product_name} <span className="text-xs text-muted-foreground">(متاح {Number(item.quantity) - Number(item.refunded_quantity ?? 0)})</span></span>
                        <input type="number" min="0" max={Number(item.quantity) - Number(item.refunded_quantity ?? 0)} step="1" value={refundLines[item.id ?? ""] ?? ""} onChange={(e) => setRefundLines((current) => ({ ...current, [item.id ?? ""]: e.target.value }))} className="h-9 w-20 rounded-lg border bg-background px-2 text-center" placeholder="0" />
                      </label>
                    ))}
                    <label className="block text-sm font-semibold">المرتجع بيتنزل من
                      <select
                        value={refundMethod}
                        onChange={(e) => setRefundMethod(e.target.value as PaymentMethod)}
                        className="mt-1 h-10 w-full rounded-lg border bg-background px-3"
                      >
                        {(Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map((method) => (
                          <option key={method} value={method}>{PAYMENT_METHOD_LABELS[method]}</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-semibold">سبب المرتجع
                      <input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} className="mt-1 h-10 w-full rounded-lg border bg-background px-3" placeholder="مثال: العميل رجع المشروب" />
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={refundRestock} onChange={(e) => setRefundRestock(e.target.checked)} />
                      إرجاع المخزون (يرجع للمخزون ومن طبقات التكلفة اللي خرج منها)
                    </label>
                    <button type="button" disabled={refundMutation.isPending} onClick={() => refundMutation.mutate()} className="min-h-11 w-full rounded-xl bg-rose-700 px-4 py-2 font-bold text-white disabled:opacity-50">
                      {refundMutation.isPending ? "جارٍ تسجيل المرتجع..." : "تأكيد المرتجع"}
                    </button>
                    <p className="text-xs text-muted-foreground">المرتجع بيتسجل على الوردية المفتوحة الآن، والورديات المقفولة مابتتفتحش تاني.</p>
                  </div>
                )}
                {orderRefunds.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {orderRefunds.map((refund) => (
                      <div key={refund.id} className="rounded-lg bg-rose-500/5 p-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <b>{money(Number(refund.amount), tenant.currency)} · {refund.restocked ? "مع إرجاع مخزون" : "بدون إرجاع مخزون"}</b>
                          <time className="text-muted-foreground">{dateLabel(refund.created_at)} · {time(refund.created_at)}</time>
                        </div>
                        <p className="mt-1">السبب: {refund.reason}</p>
                        <p className="mt-1 text-muted-foreground">الأصناف: {(refund.order_refund_items ?? []).map((line) => "× " + Number(line.quantity)).join(" · ") || "—"}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {canCollect && canReopenOrder && selectedOrder.payment_status === "paid" && orderRefundedTotal === 0 && (
              <div className="mt-4 rounded-xl border border-amber-500/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="font-bold text-amber-700 dark:text-amber-300">إعادة فتح الترابيزة</h4>
                  <button type="button" onClick={() => {
                    setReopenFormOpen((open) => !open);
                    setReopenReason("");
                  }} className="rounded-lg border border-amber-500/40 px-3 py-2 text-sm font-bold text-amber-700 dark:text-amber-300">
                    {reopenFormOpen ? "إلغاء" : "إعادة فتح الترابيزة"}
                  </button>
                </div>
                {reopenFormOpen && (
                  <div className="mt-3 space-y-3">
                    <p className="text-xs text-muted-foreground">
                      الفاتورة دي مدفوعة ومقفولة. إعادة الفتح بتفتح ترابيزة {selectedOrder.table_label ?? ""} على وردية جديدة فارغة، والفاتورة الحالية (#{selectedOrder.order_number ?? "—"}) ودفعها بيفضلوا زي ما هما في الوردية اللي اتدفعوا فيها.
                    </p>
                    <label className="block text-sm font-semibold">سبب إعادة الفتح
                      <input value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} maxLength={300} className="mt-1 h-10 w-full rounded-lg border bg-background px-3" placeholder="مثال: الترابيزة اتحصّلت بالغلط والزبون لسه قاعد" />
                    </label>
                    <button type="button" disabled={reopenOrderMutation.isPending || reopenReason.trim().length < 3} onClick={() => reopenOrderMutation.mutate()} className="min-h-11 w-full rounded-xl bg-amber-600 px-4 py-2 font-bold text-white disabled:opacity-50">
                      {reopenOrderMutation.isPending ? "جارٍ إعادة الفتح..." : "تأكيد إعادة الفتح"}
                    </button>
                    <p className="text-xs text-muted-foreground">السبب بيتسجل في سجل التدقيق باسمك ووقت التنفيذ.</p>
                  </div>
                )}
              </div>
            )}
            <div className="mt-4 rounded-xl border p-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-bold">سجل عمليات الطلب</h4>
                <span className="text-xs text-muted-foreground">آخر 30 حدث</span>
              </div>
              {orderEventsLoading ? (
                <p className="mt-3 text-sm text-muted-foreground">جارٍ تحميل السجل...</p>
              ) : orderEvents.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">لا توجد أحداث مسجلة لهذا الطلب.</p>
              ) : (
                <div className="mt-3 max-h-64 space-y-3 overflow-y-auto">
                  {orderEvents.map((event) => (
                    <div key={event.id} className="border-r-2 border-primary/40 pr-3">
                      <div className="flex items-center justify-between gap-2">
                        <b className="text-sm">{eventLabel[event.event_type] ?? event.event_type}</b>
                        <time className="text-xs text-muted-foreground">{dateLabel(event.created_at)} · {time(event.created_at)}</time>
                      </div>
                      {event.event_type === "order_print_requested" && (
                        <p className="mt-1 text-xs text-muted-foreground">نوع المستند: {event.details.print_kind === "receipt" ? "فاتورة مبيعات" : event.details.print_kind === "customer_bill" ? "فاتورة مؤقتة" : "تذكرة تحضير"}</p>
                      )}
                      {event.event_type === "barista_preparation_status_changed" && (
                        <p className="mt-1 text-xs text-muted-foreground">الحالة: {event.details.to === "ready" ? "جاهز للتحصيل" : "قيد التحضير"}</p>
                      )}
                      {event.event_type === "order_soft_deleted" && typeof event.details.reason_and_notes === "string" && (
                        <p className="mt-1 text-xs text-muted-foreground">{event.details.reason_and_notes}</p>
                      )}
                      {event.event_type === "item_added" || event.event_type === "item_removed" ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {String(event.details.product_name ?? "")} · كمية {String(event.details.quantity ?? "")}
                          {typeof event.details.reason === "string" && event.details.reason ? ` · السبب: ${event.details.reason}` : ""}
                        </p>
                      ) : null}
                      {event.event_type === "table_moved" && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          من طاولة {String(event.details.from_table ?? "—")} لطاولة {String(event.details.to_table ?? "—")}
                          {typeof event.details.shared_with === "string" && event.details.shared_with ? ` · مع فاتورة ${event.details.shared_with}` : ""}
                        </p>
                      )}
                      {event.event_type === "item_updated" && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {String(event.details.old_quantity ?? "")} ← {String(event.details.new_quantity ?? "")} · {String(event.details.new_product_name ?? event.details.old_product_name ?? "")}
                        </p>
                      )}
                      <p className="mt-1 text-[11px] text-muted-foreground">المنفذ: {actorName(event.actor_id)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canCollect && (selectedOrder.deleted_at ? (
              <div className="mt-4 space-y-2 border-t pt-4">
                {selectedOrder.status === "cancelled" && selectedOrder.payment_status === "paid" && (
                  <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                    هذه فاتورة مدفوعة تم إلغاؤها وإرجاع مخزونها. الاستعادة هنا تعيد السجل إلى قائمة العمليات كفاتورة ملغاة فقط، ولا تعيد البيع أو تخصم المخزون مرة أخرى.
                  </p>
                )}
                <button disabled={restoreOrderMutation.isPending} onClick={() => restoreOrderMutation.mutate()} className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white disabled:opacity-50">
                  {restoreOrderMutation.isPending ? "جارٍ الاستعادة..." : "استعادة من المحذوفات"}
                </button>
              </div>
            ) : (
              <div className="mt-4 space-y-2 border-t pt-4">
                {selectedOrder.payment_status === "paid" && (
                  <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                    حذف فاتورة مدفوعة يعني إلغاء البيع وإرجاع المخزون، ومتاح للمالك أو المدير فقط. الاستعادة لاحقًا تعيد السجل كملغى ولا تعيد التحصيل.
                  </p>
                )}
                <label className="block text-sm font-semibold">سبب الحذف
                  <textarea value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} minLength={3} maxLength={500} rows={2} placeholder="اكتب سبب الحذف..." className="mt-1 w-full rounded-lg border bg-background p-3" />
                </label>
                <button disabled={deleteOrderMutation.isPending || deleteReason.trim().length < 3} onClick={() => deleteOrderMutation.mutate()} className="w-full rounded-xl bg-red-700 py-3 font-bold text-white disabled:opacity-50">
                  {deleteOrderMutation.isPending ? "جارٍ نقل الطلب..." : "نقل إلى المحذوفات"}
                </button>
              </div>
            ))}

            {!selectedOrder.deleted_at
              && selectedOrder.status === "pending"
              && selectedOrder.payment_status === "unpaid"
              && selectedOrder.order_source !== "qr"
              && ["not_sent", "rejected", "sent"].includes(selectedOrder.barista_status ?? "") && (
                <button onClick={() => beginEditOrder(selectedOrder)} className="mt-4 w-full rounded-xl border border-primary py-3 font-bold text-primary">
                  تعديل الطلب قبل إعادة إرساله
                </button>
              )}
            {selectedOrder.barista_rejection_reason && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">سبب الرفض: {selectedOrder.barista_rejection_reason}</p>}
            {canCollect && !selectedOrder.deleted_at && selectedOrder.status === "pending" && selectedOrder.payment_status === "unpaid" && selectedOrder.barista_status !== "rejected" && (() => {
              const total = Math.round(Number(selectedOrder.total) * 100) / 100;
              const parts = partsFromFields(payFields, total);
              const remaining = partsRemaining(payFields, total);
              const ready = parts.length > 0 && Math.abs(remaining) < 0.005;
              const summary = parts.length
                ? parts.map((part) => `${PAYMENT_METHOD_LABELS[part.method]} ${part.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`).join(" + ")
                : "حدد المبلغ";
              return (
                <div className="mt-4 space-y-3 border-t pt-4">
                  <PaymentMethodsPanel
                    total={total}
                    currency={tenant.currency}
                    fields={payFields}
                    onChange={(method, value) => setPayFields((current) => ({ ...current, [method]: value }))}
                    onFillCash={() => {
                      // Everything still owed lands on the cash field, which is how
                      // nine bills out of ten are paid.
                      const owed = Math.round((total - partsTotal(payFields) + Number.EPSILON) * 100) / 100;
                      const nextCash = Math.round((Math.max(0, Number(payFields.cash ?? 0) || 0) + owed) * 100) / 100;
                      setPayFields((current) => ({ ...current, cash: nextCash > 0 ? String(nextCash) : "" }));
                    }}
                    onClear={() => { setPayFields({}); setReceived(""); }}
                    received={received}
                    onReceivedChange={setReceived}
                    disabled={payMutation.isPending}
                    error={payMutation.isError
                      ? (payMutation.error instanceof Error ? payMutation.error.message : "تعذر إتمام الدفع.")
                      : null}
                  />
                  <button
                    disabled={payMutation.isPending || !ready}
                    onClick={() => payMutation.mutate({ orderId: selectedOrder.id, parts })}
                    className="w-full rounded-xl bg-emerald-600 py-3 font-bold text-white disabled:opacity-50"
                  >
                    {payMutation.isPending
                      ? "جارٍ التحصيل..."
                      : ready
                        ? `تحصيل ${total.toLocaleString("en-US", { maximumFractionDigits: 2 })}: ${summary}`
                        : remaining > 0
                          ? `ناقص ${remaining.toLocaleString("en-US", { maximumFractionDigits: 2 })} من ${total.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
                          : `زيادة ${Math.abs(remaining).toLocaleString("en-US", { maximumFractionDigits: 2 })} على ${total.toLocaleString("en-US", { maximumFractionDigits: 2 })}`}
                  </button>
                </div>
              );
            })()}
          </section>
        </div>
      )}

      {canCollect && showSummary && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-3" onClick={() => setShowSummary(false)}>
          <section role="dialog" aria-modal="true" className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border bg-card p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between"><h3 className="text-xl font-black">ملخص مبيعات الوردية</h3><button onClick={() => setShowSummary(false)} className="rounded-lg border px-3 py-2">إغلاق</button></div>
            <p className="mt-1 text-sm text-muted-foreground">الأرقام محسوبة من الطلبات المسجلة في الوردية الحالية.</p>
            <div className="mt-4 rounded-2xl bg-primary/10 p-4"><p className="text-sm text-muted-foreground">إجمالي المبيعات المحصلة</p><p className="mt-1 text-2xl font-black text-primary">{money(salesTotal, tenant.currency)}</p></div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الطلبات المدفوعة</p><b className="text-xl">{paidOrders.length}</b></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">الطلبات غير المحصلة</p><b className="text-xl">{unpaidOrders.length}</b></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">قيمة غير المحصل</p><b>{money(unpaidTotal, tenant.currency)}</b></div>
              <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">إجمالي الخصومات</p><b>{money(discountTotal, tenant.currency)}</b></div>
            </div>
            <h4 className="mt-5 font-bold">تفصيل طرق الدفع</h4>
            <div className="mt-2 space-y-2">
              {methodTotals.length === 0 && (
                <p className="rounded-lg border border-dashed p-3 text-center text-sm text-muted-foreground">لا توجد مبيعات محصلة بعد.</p>
              )}
              {methodTotals.map((row) => (
                <div key={row.method} className="flex justify-between rounded-lg border p-3 text-sm">
                  <span>{paymentLabel[row.method] ?? row.method} <span className="text-xs text-muted-foreground">· {row.orders_count} طلب</span></span>
                  <b>{money(row.total, tenant.currency)}</b>
                </div>
              ))}
              {methodTotals.some((row) => row.method === "split") && (
                <p className="text-xs text-muted-foreground">الفواتير المقسومة بتظهر هنا بإجماليها؛ التوزيع على الطرق موجود في تقرير الوردية.</p>
              )}
            </div>
            <div className="mt-5 space-y-2 border-t pt-4 text-sm">
              <div className="flex justify-between"><span>إجمالي الضريبة</span><b>{money(taxTotal, tenant.currency)}</b></div>
              <div className="flex justify-between"><span>إجمالي السحوبات</span><b>{money(cashMovements.filter((m) => m.movement_type === "withdrawal").reduce((sum, m) => sum + Number(m.amount), 0), tenant.currency)}</b></div>
              <div className="flex justify-between"><span>إجمالي الإضافات</span><b>{money(cashMovements.filter((m) => m.movement_type === "deposit").reduce((sum, m) => sum + Number(m.amount), 0), tenant.currency)}</b></div>
              <div className="flex justify-between"><span>الخزنة المتوقعة</span><b>{money(expectedForClose, tenant.currency)}</b></div>
            </div>
          </section>
        </div>
      )}

      {message && <div role="status" className="rounded-xl border bg-muted p-3 text-sm">{message}</div>}
      {isFetching && <p className="text-center text-xs text-muted-foreground">جارٍ تحديث العمليات...</p>}
    </div>
  );
}

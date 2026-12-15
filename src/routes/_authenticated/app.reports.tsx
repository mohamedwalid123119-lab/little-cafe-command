
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";

import { ModulePage } from "@/components/module-page";
import { useAppPreferences } from "@/components/app-preferences";
import { supabase } from "@/integrations/supabase/client";
import { q } from "@/lib/queries";
import { Money } from "@/components/money";
import { ORDER_TYPE_LABELS, PAYMENT_LABELS, presetRange, todayIn, type DashboardData } from "@/lib/dashboard";
import { csvDownload, localDateTime, money2 } from "@/lib/csv";
import { canSeeCosts, type TenantRole } from "@/lib/permissions";
import { buildShiftBillsHtml, buildShiftItemsReportHtml, buildShiftReportHtml, printCafeHtml } from "@/lib/printing";
import {
  buildShiftBillsReportInput,
  buildShiftItemsReportInput,
  buildShiftReportInput,
  type ShiftBillsPayload,
  type ShiftSummaryPayload,
} from "@/lib/shift-report";
import { resolveTicketSettings, useTicketSettingsRows } from "@/lib/ticket-settings";

export const Route = createFileRoute("/_authenticated/app/reports")({
  head: () => ({
    meta: [
      { title: "التقارير — CAFE OS" },
      { name: "description", content: "تقارير المبيعات والأرباح." },
    ],
  }),
  component: Page,
});

type Report = {
  period: {
    from: string;
    to: string;
    timezone: string;
  };
  sales: {
    orders_count: number;
    subtotal: number;
    discounts: number;
    taxes: number;
    service?: number;
    total_sales: number;
    net_sales: number;
  };
  costs: {
    fifo_cogs: number;
    incomplete_fifo_movements: number;
    fifo_complete: boolean;
    uncosted_items: number;
    uncovered_orders: number;
    cost_complete: boolean;
    waste_cost_estimate: number;
    waste_movements: number;
  };
  profit: {
    gross_profit: number | null;
    net_profit: number | null;
    profit_status: string;
  };
  expenses: {
    total: number;
    details: {
      category: string;
      description: string | null;
      amount: number;
      date: string;
      payment_method: string | null;
    }[];
  };
  products: {
    name: string;
    quantity_sold: number;
    orders_count: number;
    revenue: number;
    estimated_cost: number;
    estimated_profit: number;
    cost_status: string;
  }[];
  order_types: {
    order_type: string;
    orders_count: number;
    sales: number;
  }[];
  payments: {
    payment_method: string;
    orders_count: number;
    total: number;
  }[];
  shifts: {
    shifts_count: number;
    opening_balance: number;
    closing_balance: number;
    expected_balance: number;
  };
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  paid: "مدفوعة",
  unpaid: "غير مدفوعة",
  refunded: "مرتجعة",
  partially_refunded: "مرتجعة جزئيًا",
};

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "قيد التحضير",
  completed: "مكتملة",
  cancelled: "ملغاة",
  voided: "ملغاة",
};

type ShiftRow = {
  id: string;
  branch_id: string | null;
  opened_at: string;
  closed_at: string | null;
  opening_balance: number;
  expected_balance: number | null;
  closing_balance: number | null;
  status: string;
  orders: number;
  sales: number;
};

function Page() {
  const { user } = Route.useRouteContext();
  const { data: memberships } = useSuspenseQuery(q.myMemberships(user.id));
  const membership = memberships[0];

  return (
    <ModulePage module="reports" wide>
      {membership ? (
        <Reports
          tenantId={membership.tenant_id}
          preferredBranch={membership.branch_id}
          role={membership.role as TenantRole}
          modules={membership.modules}
        />
      ) : null}
    </ModulePage>
  );
}

function Reports({
  tenantId,
  preferredBranch,
  role,
  modules,
}: {
  tenantId: string;
  preferredBranch: string | null;
  role: TenantRole;
  modules: string[] | null;
}) {
  const { data: tenant } = useSuspenseQuery(q.tenant(tenantId));
  const { data: branches } = useSuspenseQuery(q.branches(tenantId));
  const tenantTimeZone = (tenant as { timezone?: string | null } | null)?.timezone || "Africa/Cairo";
  // A reprint is the till's sheet, so it prints with the cafe's own ticket
  // settings and the language the app is running in, exactly like the close does.
  const { language } = useAppPreferences();
  const ticketSettingsRows = useTicketSettingsRows(tenantId);
  const [printingShift, setPrintingShift] = useState<string | null>(null);
  const [shiftPrintError, setShiftPrintError] = useState("");

  const [branch, setBranch] = useState(preferredBranch ?? "all");
  // The dashboard opens on the last 7 days, so this page does too. Opening on
  // "today" made the two screens disagree about the same thing: the dashboard
  // showed a week of profit while this page showed zero for one empty day.
  const [from, setFrom] = useState(() => presetRange("7d", todayIn(tenantTimeZone)).from);
  const [to, setTo] = useState(() => todayIn(tenantTimeZone));

  // A daily report has to come from the same numbers as the dashboard, so it asks
  // the same RPC instead of re-adding totals in the browser.
  const dailyQuery = useQuery({
    queryKey: ["report-daily", tenantId, branch, from, to],
    enabled: Boolean(tenantId && from && to && from <= to),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("dashboard_overview", {
        _tenant: tenantId,
        ...(branch === "all" ? {} : { _branch: branch }),
        _from: from,
        _to: to,
      });
      if (error) throw new Error(error.message);
      return ((data as unknown as DashboardData)?.daily ?? []) as DashboardData["daily"];
    },
  });

  // One row per shift: the drawer numbers from cash_sessions, and the sales that
  // were collected inside that shift from its orders.
  const shiftsQuery = useQuery({
    queryKey: ["report-shifts", tenantId, branch, from, to, tenantTimeZone],
    enabled: Boolean(tenantId && from && to && from <= to),
    queryFn: async (): Promise<ShiftRow[]> => {
      const tz = tenantTimeZone;
      const shifted = (day: string, days: number) =>
        new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString();
      const localDay = (iso: string) =>
        new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
          .format(new Date(iso));

      let sessionQuery = supabase
        .from("cash_sessions")
        .select(
          "id, branch_id, opened_at, closed_at, opening_balance, expected_balance, closing_balance, status",
        )
        .eq("tenant_id", tenantId)
        .gte("opened_at", shifted(from, -2))
        .lte("opened_at", shifted(to, 2))
        .order("opened_at", { ascending: false });
      if (branch !== "all") sessionQuery = sessionQuery.eq("branch_id", branch);

      const { data: sessions, error } = await sessionQuery;
      if (error) throw new Error(error.message);

      const rows = (sessions ?? []).filter((session) => {
        const day = localDay(session.opened_at);
        return day >= from && day <= to;
      });
      if (!rows.length) return [];

      const { data: paidOrders, error: ordersError } = await (supabase as any)
        .from("orders")
        .select("cash_session_id, total, status, payment_status, deleted_at")
        .eq("tenant_id", tenantId)
        .in("cash_session_id", rows.map((row) => row.id));
      if (ordersError) throw new Error(ordersError.message);

      const totals = new Map<string, { orders: number; sales: number }>();
      for (const order of (paidOrders ?? []) as {
        cash_session_id: string | null;
        total: number | null;
        status: string | null;
        payment_status: string | null;
        deleted_at: string | null;
      }[]) {
        if (!order.cash_session_id) continue;
        if (order.deleted_at) continue;
        if (order.payment_status !== "paid") continue;
        if (order.status === "voided" || order.status === "cancelled") continue;
        const entry = totals.get(order.cash_session_id) ?? { orders: 0, sales: 0 };
        entry.orders += 1;
        entry.sales += Number(order.total ?? 0);
        totals.set(order.cash_session_id, entry);
      }

      return rows.map((row) => ({
        ...row,
        orders: totals.get(row.id)?.orders ?? 0,
        sales: totals.get(row.id)?.sales ?? 0,
      }));
    },
  });

  const reportQuery = useQuery({
    queryKey: ["detailed-profit-report", tenantId, branch, from, to],
    enabled: Boolean(from && to && from <= to),
    queryFn: async () => {
      const { data, error } = await supabase.rpc("detailed_profit_report", {
        _tenant: tenantId,
        _branch: branch === "all" ? null : branch,
        _from: from,
        _to: to,
        _cash_session: null,
      });

      if (error) throw new Error(error.message);
      if (!data || typeof data !== "object") {
        throw new Error("لم تُرجع قاعدة البيانات بيانات تقرير صالحة. أعد المحاولة، وإذا تكرر الخطأ راجع سجل الخادم.");
      }
      return data as Report;
    },
    staleTime: 30000,
  });

  const refundsQuery = useQuery<{ count: number; amount: number; restocked_amount: number } | null>({
    queryKey: ["refunds-summary", tenantId, branch, from, to],
    enabled: Boolean(from && to && from <= to),
    staleTime: 30000,
    queryFn: async () => {
      const { data: summary, error } = await (supabase as any).rpc("refunds_summary", {
        _tenant: tenantId,
        _branch: branch === "all" ? null : branch,
        _from: from,
        _to: to,
      });
      // The function arrives with the refunds migration; until that is applied the
      // reports page simply has no returns figure rather than failing to load.
      if (error) return null;
      return summary as unknown as { count: number; amount: number; restocked_amount: number };
    },
  });

  const data = reportQuery.data;
  const daily = dailyQuery.data ?? [];
  const shifts = shiftsQuery.data ?? [];
  const currency = tenant.currency || "EGP";

  function money(value: number | null | undefined) {
    return <Money value={value} currency={currency} />;
  }

  function num(value: number | null | undefined) {
    return (value ?? 0).toLocaleString("ar-EG");
  }

  const branchNameById = new Map(branches.map((row) => [row.id, row.name]));

  /** The cafe's own identity on every shift sheet: the same values the till prints with. */
  function shiftSheetContext(shift: ShiftRow) {
    const branchName = shift.branch_id ? branchNameById.get(shift.branch_id) : undefined;
    return {
      cafeName: (tenant as { name?: string } | null)?.name ?? "CAFE OS",
      ...(branchName ? { branchName } : {}),
      currency,
      language,
      settings: resolveTicketSettings(ticketSettingsRows, shift.branch_id),
    };
  }

  function refuseOpenShift() {
    setShiftPrintError("الوردية دي لسه مفتوحة. تقريرها بيتطبع من الكاشير لحظة الإغلاق.");
  }

  /**
   * Reprint a shift that has already closed. The sheet is rebuilt from
   * shift_summary, the same call the till reads at close, so it works days later
   * on a device that never held that shift in memory.
   *
   * `kind` picks the sheet: the close report, or the item sales that the till
   * prints as the second paper at close.
   */
  async function printSavedShiftReport(shift: ShiftRow, kind: "shift" | "items" = "shift") {
    if (shift.status !== "closed") {
      refuseOpenShift();
      return;
    }
    setPrintingShift(`${shift.id}:${kind}`);
    setShiftPrintError("");
    try {
      const { data: summary, error } = await (supabase as any).rpc("shift_summary", {
        _session: shift.id,
      });
      if (error) throw new Error(`تعذر قراءة أرقام الوردية من قاعدة البيانات: ${error.message}`);
      const context = shiftSheetContext(shift);
      let html: string;
      if (kind === "items") {
        const built = buildShiftItemsReportInput(summary as ShiftSummaryPayload, context);
        if (!built.ok) {
          throw new Error(`الوردية المحفوظة ناقصة ${built.missing.join("، ")}، فمفيش طباعة بأرقام ناقصة.`);
        }
        html = buildShiftItemsReportHtml(built.input);
      } else {
        const built = buildShiftReportInput(summary as ShiftSummaryPayload, context);
        if (!built.ok) {
          throw new Error(`الوردية المحفوظة ناقصة ${built.missing.join("، ")}، فمفيش طباعة بأرقام ناقصة.`);
        }
        html = buildShiftReportHtml(built.input);
      }
      const frame = printCafeHtml(html);
      if (!frame) throw new Error("المتصفح رفض يفتح نافذة الطباعة. جرّب تاني.");
    } catch (error) {
      setShiftPrintError(error instanceof Error ? error.message : "تعذر طباعة تقرير الوردية.");
    } finally {
      setPrintingShift(null);
    }
  }

  /**
   * Every bill of a closed shift, itemized. This one is a page rather than a
   * straight print: a busy shift runs metres of paper, so it opens in its own
   * tab to be read, printed on 80mm or saved, and the page carries its own print
   * button.
   */
  async function openSavedShiftBills(shift: ShiftRow) {
    if (shift.status !== "closed") {
      refuseOpenShift();
      return;
    }
    setPrintingShift(`${shift.id}:bills`);
    setShiftPrintError("");
    try {
      const { data, error } = await (supabase as any).rpc("shift_bills", { _session: shift.id });
      if (error) throw new Error(`تعذر قراءة فواتير الوردية من قاعدة البيانات: ${error.message}`);
      const built = buildShiftBillsReportInput(data as ShiftBillsPayload, shiftSheetContext(shift));
      if (!built.ok) {
        throw new Error(`الوردية المحفوظة ناقصة ${built.missing.join("، ")}، فمفيش فواتير بأرقام ناقصة.`);
      }
      const page = window.open(URL.createObjectURL(new Blob([buildShiftBillsHtml(built.input)], { type: "text/html;charset=utf-8" })), "_blank");
      if (!page) throw new Error("المتصفح منع فتح صفحة الفواتير. اسمح بالنوافذ المنبثقة وجرّب تاني.");
    } catch (error) {
      setShiftPrintError(error instanceof Error ? error.message : "تعذر فتح فواتير الوردية.");
    } finally {
      setPrintingShift(null);
    }
  }

  const showCosts = canSeeCosts({ role, modules });

  // One row per invoice, for the accountant. This screen shows totals, so the
  // export reads the orders themselves with the same period, branch and tenant
  // timezone the screen is filtered by.
  const [exportingSales, setExportingSales] = useState(false);
  const [exportError, setExportError] = useState("");
  async function exportSalesCsv() {
    if (from > to) return;
    setExportingSales(true);
    setExportError("");
    try {
      const shifted = (day: string, days: number) =>
        new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString();
      let request = (supabase as any)
        .from("orders")
        .select("order_number, created_at, order_type, payment_method, subtotal, discount, tax, service, total, refunded_amount, status, payment_status, branch_id, deleted_at")
        .eq("tenant_id", tenantId)
        .gte("created_at", shifted(from, -2))
        .lte("created_at", shifted(to, 2))
        .order("created_at", { ascending: true });
      if (branch !== "all") request = request.eq("branch_id", branch);
      const { data: orderRows, error } = await request;
      if (error) throw new Error(error.message);

      const branchNames = new Map(branches.map((row) => [row.id, row.name]));
      const rows = ((orderRows ?? []) as {
        order_number: number | null;
        created_at: string;
        order_type: string | null;
        payment_method: string | null;
        subtotal: number | null;
        discount: number | null;
        tax: number | null;
        service: number | null;
        total: number | null;
        refunded_amount: number | null;
        status: string | null;
        payment_status: string | null;
        branch_id: string | null;
        deleted_at: string | null;
      }[])
        .filter((order) => {
          if (order.deleted_at) return false;
          const day = localDateTime(order.created_at, tenantTimeZone).date;
          return day >= from && day <= to;
        })
        .map((order) => {
          const { date, time } = localDateTime(order.created_at, tenantTimeZone);
          return [
            order.order_number ?? "",
            date,
            time,
            order.branch_id ? branchNames.get(order.branch_id) ?? "" : "",
            order.order_type ? ORDER_TYPE_LABELS[order.order_type] ?? order.order_type : "",
            order.payment_method ? PAYMENT_LABELS[order.payment_method] ?? order.payment_method : "",
            money2(order.subtotal),
            money2(order.discount),
            money2(order.tax),
            money2(order.service),
            money2(order.total),
            money2(order.refunded_amount),
            order.payment_status ? PAYMENT_STATUS_LABELS[order.payment_status] ?? order.payment_status : "",
            order.status ? ORDER_STATUS_LABELS[order.status] ?? order.status : "",
          ];
        });

      csvDownload(
        `sales-${from}_${to}.csv`,
        ["رقم الفاتورة", "التاريخ", "الوقت", "الفرع", "نوع الطلب", "طريقة الدفع", "قيمة الأصناف", "الخصم", "الضريبة", "الخدمة", "الإجمالي", "المسترد", "حالة الدفع", "حالة الطلب"],
        rows,
      );
    } catch (error) {
      setExportError((error as Error).message || "تعذر تصدير المبيعات.");
    } finally {
      setExportingSales(false);
    }
  }
  const refundsAmount = Number(refundsQuery.data?.amount ?? 0);
  const refundsCount = Number(refundsQuery.data?.count ?? 0);

  // The database returns null profit when costing is incomplete, which used to show as
  // "غير متاح" for every profit line. The same numbers are computable from the payload, so
  // show them labelled as estimates instead of hiding them, and say what is missing.
  const netSales = Number(data?.sales.net_sales ?? 0);
  const fifoCogs = Number(data?.costs.fifo_cogs ?? 0);
  const expensesTotal = Number(data?.expenses.total ?? 0);
  const wasteEstimate = Number(data?.costs.waste_cost_estimate ?? 0);
  const uncostedItems = Number(data?.costs.uncosted_items ?? 0);
  const uncoveredOrders = Number(data?.costs.uncovered_orders ?? 0);
  const round2 = (value: number) => Math.round(value * 100) / 100;
  const grossProfit = data
    ? data.profit.gross_profit ?? round2(netSales - fifoCogs)
    : null;
  const netProfit = data
    ? data.profit.net_profit ?? round2(netSales - expensesTotal)
    : null;
  const netAfterWaste = netProfit == null ? null : round2(netProfit - wasteEstimate);
  const profitIsEstimated = Boolean(data && data.profit.net_profit == null);
  const marginIsEstimated = Boolean(data && data.profit.gross_profit == null);

  const cards: [string, string][] = data
    ? [
        ["إجمالي المبيعات", money(data.sales.total_sales)],
        ["صافي المبيعات", money(data.sales.net_sales)],
        ...(showCosts
          ? ([
              ["تكلفة الخامات FIFO", money(data.costs.fifo_cogs)],
              [
                marginIsEstimated ? "هامش الربح (تقديري)" : "هامش الربح (بعد تكلفة الخامات)",
                money(grossProfit),
              ],
              ["إجمالي المصروفات", money(data.expenses.total)],
              [
                profitIsEstimated ? "الربح قبل الهالك (تقديري)" : "الربح قبل الهالك (المبيعات − المصروفات)",
                money(netProfit),
              ],
              ["تكلفة الهالك التقديرية", money(data.costs.waste_cost_estimate)],
              [
                profitIsEstimated
                  ? "الربح بعد خصم الهالك (تقديري)"
                  : "الربح بعد خصم الهالك التقديري",
                money(netAfterWaste),
              ],
            ] as [string, string][])
          : []),
        ["عدد الطلبات", num(data.sales.orders_count)],
        ["الخصومات", money(data.sales.discounts)],
        ["الضرائب", money(data.sales.taxes)],
        ["الخدمة", money(data.sales.service ?? 0)],
      ]
    : [];

  return (
    <div className="space-y-5" dir="rtl">
      <section className="rounded-xl border bg-card p-4">
        <h2 className="mb-4 text-lg font-bold">تحديد التقرير</h2>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">من تاريخ</span>
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3"
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">إلى تاريخ</span>
            <input
              type="date"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3"
            />
          </label>

          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">الفرع</span>
            <select
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="h-10 w-full rounded-md border bg-background px-3"
            >
              <option value="all">كل الفروع</option>
              {branches.filter((b) => b.is_active).map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </select>
          </label>

          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={() => reportQuery.refetch()}
              disabled={reportQuery.isFetching || from > to}
              className="h-10 w-full rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            >
              {reportQuery.isFetching ? "جاري التحديث..." : "تحديث التقرير"}
            </button>
            <button
              type="button"
              onClick={exportSalesCsv}
              disabled={exportingSales || from > to}
              className="h-10 whitespace-nowrap rounded-md border px-4 text-sm font-semibold disabled:opacity-50"
            >
              {exportingSales ? "جارٍ التصدير..." : "تصدير المبيعات CSV"}
            </button>
          </div>
        </div>

        {from > to && (
          <p className="mt-3 text-sm text-destructive">
            تاريخ البداية يجب أن يكون قبل تاريخ النهاية.
          </p>
        )}

        {exportError && (
          <p className="mt-3 text-sm text-destructive">تعذر تصدير المبيعات: {exportError}</p>
        )}
      </section>

      {reportQuery.isFetching && (
        <div className="rounded-xl border p-8 text-center text-muted-foreground">
          جاري تحميل التقرير...
        </div>
      )}

      {reportQuery.isError && (
        <div className="rounded-xl border border-destructive p-4 text-sm text-destructive">
          تعذر تحميل التقرير: {reportQuery.error.message}
          <p className="mt-2">
            تأكد أن Migration التقارير تم تطبيقه على قاعدة البيانات.
          </p>
        </div>
      )}

      {data && (
        <>
          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">ملخص الأداء المالي</h2>
              <span className="text-xs text-muted-foreground">
                {data.period.from} — {data.period.to}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {cards.map(([label, value]) => (
                <article key={label} className="rounded-xl border bg-card p-4">
                  <p className="text-sm text-muted-foreground">{label}</p>
                  <p className="mt-2 text-xl font-bold tabular-nums">{value}</p>
                </article>
              ))}
              {refundsCount > 0 && (
                <article className="rounded-xl border border-rose-500/30 bg-card p-4">
                  <p className="text-sm text-muted-foreground">المرتجعات ({num(refundsCount)})</p>
                  <p className="mt-2 text-xl font-bold tabular-nums text-rose-700 dark:text-rose-300">{money(refundsAmount)}</p>
                </article>
              )}
            </div>

            {showCosts && (
              <p className="mt-3 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                الربح = صافي المبيعات − إجمالي المصروفات. فاتورة الشراء المستلمة بتتحسب مصروف، وتكلفة الخامات معروضة في هامش الربح لوحدها ومش بتتخصم تاني من الربح.
              </p>
            )}

            {showCosts && marginIsEstimated && (
              <p className="mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">
                هامش الربح هنا تقديري: التكلفة ناقصة لـ{uncostedItems} صنف و{uncoveredOrders} طلب، فالتكلفة المسجلة أقل من الحقيقية والهامش المعروض أعلى من الفعلي. الربح نفسه محسوب من المصروفات ومش متأثر بنقص التكلفة. سجّل وصفة أو فاتورة شراء للأصناف الناقصة عشان الرقم يبقى دقيق.
              </p>
            )}

            {!showCosts && (
              <p className="mt-3 rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                أنت بتشوف المبيعات فقط. التكلفة والأرباح والمصروفات متاحة للمالك أو المدير.
              </p>
            )}
          </section>

          <section className="rounded-xl border bg-card p-4" hidden={!showCosts}>
            <h2 className="mb-3 font-bold">حالة دقة التكلفة والأرباح</h2>

            <div className="flex flex-wrap gap-2 text-sm">
              <span className={`rounded-lg px-3 py-2 ${
                data.costs.cost_complete
                  ? "bg-green-100 text-green-800"
                  : "bg-amber-100 text-amber-800"
              }`}>
                {data.costs.cost_complete
                  ? "تكلفة المخزون مكتملة"
                  : "توجد بيانات تكلفة ناقصة"}
              </span>
              <span className="rounded-lg bg-muted px-3 py-2">
                حركات FIFO الناقصة: {num(data.costs.incomplete_fifo_movements)}
              </span>
              <span className="rounded-lg bg-muted px-3 py-2">
                أصناف بلا تكلفة: {num(data.costs.uncosted_items)}
              </span>
              <span className="rounded-lg bg-muted px-3 py-2">
                طلبات بلا حركة مخزون: {num(data.costs.uncovered_orders)}
              </span>
              <span className="rounded-lg bg-muted px-3 py-2">
                حركات الهالك: {num(data.costs.waste_movements)}
              </span>
            </div>

            {!data.costs.cost_complete && (
              <p className="mt-3 text-sm text-amber-700">
                الأرباح غير معروضة كأرقام نهائية لأن بعض تكاليف المبيعات لم تكتمل.
              </p>
            )}
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border bg-card p-4">
              <h2 className="mb-3 font-bold">تفاصيل المصروفات</h2>
              <div className="mb-3 flex justify-between border-b pb-3">
                <span className="text-sm text-muted-foreground">إجمالي المصروفات</span>
                <b>{money(data.expenses.total)}</b>
              </div>

              {data.expenses.details.length ? (
                <div className="space-y-3">
                  {data.expenses.details.map((expense, index) => (
                    <div key={`${expense.date}-${index}`} className="flex justify-between gap-3 border-b pb-2 last:border-0">
                      <div>
                        <p className="font-medium">{expense.category}</p>
                        <p className="text-xs text-muted-foreground">
                          {expense.description || "بدون وصف"} · {expense.date}
                        </p>
                      </div>
                      <b className="whitespace-nowrap">{money(expense.amount)}</b>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="py-5 text-center text-sm text-muted-foreground">
                  لا توجد مصروفات في الفترة.
                </p>
              )}
            </div>

            <div className="rounded-xl border bg-card p-4">
              <h2 className="mb-3 font-bold">الهالك</h2>
              <p className="text-sm text-muted-foreground">تكلفة الهالك التقديرية</p>
              <p className="my-2 text-2xl font-bold">
                {money(data.costs.waste_cost_estimate)}
              </p>
              <p className="text-sm text-muted-foreground">
                عدد حركات الهالك: {num(data.costs.waste_movements)}
              </p>
            </div>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <h2 className="mb-3 font-bold">الأصناف المباعة</h2>
            {data.products.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[650px] text-sm">
                  <thead>
                    <tr className="border-b text-right text-muted-foreground">
                      <th className="p-3">الصنف</th>
                      <th className="p-3">الكمية</th>
                      <th className="p-3">عدد الطلبات</th>
                      <th className="p-3">المبيعات</th>
                      <th className="p-3">التكلفة التقديرية</th>
                      <th className="p-3">الربح التقديري</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.products.map((product, index) => (
                      <tr key={`${product.name}-${index}`} className="border-b last:border-0">
                        <td className="p-3 font-medium">{product.name}</td>
                        <td className="p-3">{num(product.quantity_sold)}</td>
                        <td className="p-3">{num(product.orders_count)}</td>
                        <td className="p-3">{money(product.revenue)}</td>
                        <td className="p-3">{money(product.estimated_cost)}</td>
                        <td className="p-3">{money(product.estimated_profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-5 text-center text-sm text-muted-foreground">
                لا توجد أصناف مباعة في الفترة.
              </p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              تكلفة الصنف هي تكلفة طبقات المخزون (FIFO) التي خصمها النظام عند تحصيل الطلب، وليست متوسط سعر الخامة.
            </p>
          </section>

          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-xl border bg-card p-4">
              <h2 className="mb-3 font-bold">أنواع الطلبات</h2>
              {data.order_types.length ? data.order_types.map((item) => (
                <div key={item.order_type} className="flex justify-between gap-3 border-b py-3 last:border-0">
                  <div>
                    <p className="font-medium">
                      {item.order_type === "dine_in" ? "صالة" :
                       item.order_type === "takeaway" ? "تيك أواي" :
                       item.order_type === "delivery" ? "توصيل" : item.order_type}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {num(item.orders_count)} طلب
                    </p>
                  </div>
                  <b>{money(item.sales)}</b>
                </div>
              )) : (
                <p className="text-sm text-muted-foreground">لا توجد بيانات.</p>
              )}
            </div>

            <div className="rounded-xl border bg-card p-4">
              <h2 className="mb-3 font-bold">وسائل الدفع</h2>
              {data.payments.length ? data.payments.map((item) => (
                <div key={item.payment_method} className="flex justify-between gap-3 border-b py-3 last:border-0">
                  <div>
                    <p className="font-medium">
                      {item.payment_method === "cash" ? "كاش" :
                       item.payment_method === "instapay" ? "إنستا باي" :
                       item.payment_method === "card" ? "كارت" :
                       item.payment_method === "wallet" ? "محفظة إلكترونية" :
                       item.payment_method === "bank_transfer" ? "تحويل بنكي" :
                       item.payment_method === "other" ? "أخرى" :
                       item.payment_method === "split" ? "مقسومة على أكتر من طريقة" : item.payment_method}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {num(item.orders_count)} طلب
                    </p>
                  </div>
                  <b>{money(item.total)}</b>
                </div>
              )) : (
                <p className="text-sm text-muted-foreground">لا توجد بيانات.</p>
              )}
            </div>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <h2 className="mb-3 font-bold">التقرير اليومي</h2>
            {daily.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b text-right text-muted-foreground">
                      <th className="p-3">اليوم</th>
                      <th className="p-3">الطلبات</th>
                      <th className="p-3">المبيعات</th>
                      <th className="p-3">صافي المبيعات</th>
                      <th className="p-3">التكلفة</th>
                      <th className="p-3">المصروفات</th>
                      <th className="p-3">صافي الربح</th>
                    </tr>
                  </thead>
                  <tbody>
                    {daily.map((day) => (
                      <tr key={day.date} className="border-b last:border-0">
                        <td className="p-3 font-medium">{day.date}</td>
                        <td className="p-3 tabular-nums">{num(day.orders)}</td>
                        <td className="p-3 tabular-nums">{money(day.sales)}</td>
                        <td className="p-3 tabular-nums">{money(day.net_sales)}</td>
                        <td className="p-3 tabular-nums">{money(day.cogs)}</td>
                        <td className="p-3 tabular-nums">{money(day.expenses)}</td>
                        <td className="p-3 font-bold tabular-nums">{money(day.net_profit)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-5 text-center text-sm text-muted-foreground">لا توجد أيام بها مبيعات في الفترة.</p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              اليوم هنا هو يوم فتح الوردية، مثل لوحة التحكم، فطلب بعد منتصف الليل يتبع الوردية التي بدأ فيها.
            </p>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <h2 className="mb-3 font-bold">تقرير الورديات</h2>
            {shifts.length ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-sm">
                  <thead>
                    <tr className="border-b text-right text-muted-foreground">
                      <th className="p-3">الوردية</th>
                      <th className="p-3">الحالة</th>
                      <th className="p-3">الطلبات</th>
                      <th className="p-3">المبيعات المحصّلة</th>
                      <th className="p-3">رصيد الفتح</th>
                      <th className="p-3">المتوقع</th>
                      <th className="p-3">الإغلاق</th>
                      <th className="p-3">الفرق</th>
                      <th className="p-3">طباعة</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shifts.map((shift) => {
                      const difference = shift.closing_balance !== null && shift.expected_balance !== null
                        ? Number(shift.closing_balance) - Number(shift.expected_balance)
                        : null;
                      return (
                        <tr key={shift.id} className="border-b last:border-0">
                          <td className="p-3 font-medium">
                            {new Date(shift.opened_at).toLocaleString("ar-EG", {
                              timeZone: tenantTimeZone,
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </td>
                          <td className="p-3">{shift.status === "open" ? "مفتوحة" : "مقفولة"}</td>
                          <td className="p-3 tabular-nums">{num(shift.orders)}</td>
                          <td className="p-3 tabular-nums">{money(shift.sales)}</td>
                          <td className="p-3 tabular-nums">{money(shift.opening_balance)}</td>
                          <td className="p-3 tabular-nums">{money(shift.expected_balance)}</td>
                          <td className="p-3 tabular-nums">{money(shift.closing_balance)}</td>
                          <td className={`p-3 tabular-nums font-bold ${difference !== null && Math.abs(difference) > 0.5 ? "text-red-600" : ""}`}>
                            {difference === null ? "—" : money(difference)}
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                onClick={() => void printSavedShiftReport(shift, "shift")}
                                disabled={shift.status !== "closed" || printingShift !== null}
                                title={
                                  shift.status !== "closed"
                                    ? "الوردية لسه مفتوحة، تقريرها بيتطبع من الكاشير عند الإغلاق"
                                    : "اطبع نفس تقرير الإغلاق من جديد"
                                }
                                className="rounded-lg border bg-card px-2 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {printingShift === `${shift.id}:shift` ? "بيطبع…" : "تقرير الوردية"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void printSavedShiftReport(shift, "items")}
                                disabled={shift.status !== "closed" || printingShift !== null}
                                title="مبيعات الأصناف في الوردية: العدد والقيمة لكل صنف، وكل موظف باع كام"
                                className="rounded-lg border bg-card px-2 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {printingShift === `${shift.id}:items` ? "بيطبع…" : "مبيعات الأصناف"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void openSavedShiftBills(shift)}
                                disabled={shift.status !== "closed" || printingShift !== null}
                                title="كل فواتير الوردية بالتفصيل، صفحة تتقرأ أو تتطبع أو تتحفظ"
                                className="rounded-lg border bg-card px-2 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {printingShift === `${shift.id}:bills` ? "بيفتح…" : "الفواتير"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-5 text-center text-sm text-muted-foreground">لا توجد ورديات في الفترة.</p>
            )}
            {shiftPrintError && (
              <p className="mt-3 rounded-lg border border-red-300 bg-red-50 p-2 text-xs font-bold text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                {shiftPrintError}
              </p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              الفرق = رصيد الإغلاق ناقص المتوقع. الرقم بالأحمر يعني عجز أو زيادة في الدرج.
            </p>
          </section>

          <section className="rounded-xl border bg-card p-4">
            <h2 className="mb-3 font-bold">ملخص الورديات</h2>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <div>
                <p className="text-sm text-muted-foreground">عدد الورديات</p>
                <b>{num(data.shifts.shifts_count)}</b>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">أرصدة الفتح</p>
                <b>{money(data.shifts.opening_balance)}</b>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">أرصدة الإغلاق</p>
                <b>{money(data.shifts.closing_balance)}</b>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">الأرصدة المتوقعة</p>
                <b>{money(data.shifts.expected_balance)}</b>
              </div>
            </div>
          </section>

          <OfflineStockConflicts tenantId={tenantId} />
        </>
      )}
    </div>
  );
}

type StockConflictRow = {
  id: string;
  local_number: string | null;
  sale_total: number;
  ingredient_name: string | null;
  balance: number | null;
  status: string;
  created_at: string;
  device_id: string | null;
};

/**
 * Sales two tills fought over: the item ran out on one while the other was still
 * selling it with no connection. They live on the till that took the cash, so
 * without this list the owner only hears about them when the drawer does not add
 * up. A database without the table yet shows nothing instead of an error.
 */
function OfflineStockConflicts({ tenantId }: { tenantId: string }) {
  const { data = [] } = useQuery<StockConflictRow[]>({
    queryKey: ["offline-stock-conflicts", tenantId],
    queryFn: async () => {
      const { data: rows, error } = await (supabase as any)
        .from("offline_stock_conflicts")
        .select("id, local_number, sale_total, ingredient_name, balance, status, created_at, device_id")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) {
        console.warn("stock conflicts: read failed", error.message);
        return [];
      }
      return (rows ?? []) as StockConflictRow[];
    },
  });

  if (data.length === 0) return null;

  return (
    <section className="rounded-xl border-2 border-amber-500 bg-amber-50 p-4 dark:bg-amber-950/40">
      <h2 className="font-bold text-amber-900 dark:text-amber-100">تعارضات مخزون من البيع أوفلاين ({data.length})</h2>
      <p className="mt-1 text-sm text-amber-900 dark:text-amber-100">
        بيعات اتصادمت مع آخر كمية في المخزون. اتاخد كاشها على جهاز الكاشير، والسطر هنا بيقول اتحلت إزاي.
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-amber-900 dark:text-amber-100">
              <th className="text-start font-bold">الوقت</th>
              <th className="text-start font-bold">الطلب</th>
              <th className="text-start font-bold">الخامة</th>
              <th className="text-start font-bold">الرصيد وقت الرفض</th>
              <th className="text-start font-bold">القيمة</th>
              <th className="text-start font-bold">الحالة</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.id} className="border-t border-amber-300/60">
                <td className="py-1">{new Date(row.created_at).toLocaleString("ar-EG", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}</td>
                <td className="py-1 font-bold">{row.local_number ?? "—"}</td>
                <td className="py-1">{row.ingredient_name ?? "—"}</td>
                <td className="py-1">{row.balance ?? "—"}</td>
                <td className="py-1">{row.sale_total}</td>
                <td className="py-1">
                  {row.status === "adjusted"
                    ? "اتعدل المخزون واترفعت"
                    : row.status === "refunded"
                      ? "اتلغت ورجع الكاش"
                      : row.status === "cash_kept"
                        ? "اتلغت والكاش فضل إيداع"
                        : "مفتوحة — محتاجة قرار"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

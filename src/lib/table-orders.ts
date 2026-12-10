export type TableOrderForGrouping = {
  id: string;
  tenant_id: string;
  branch_id: string;
  order_type: string;
  table_label: string | null;
  status: string;
  payment_status: string | null;
  total: number | string | null;
  created_at: string;
  deleted_at?: string | null;
};

export type OpenTableOrderGroup = {
  key: string;
  tenantId: string;
  branchId: string;
  tableLabel: string;
  orders: Array<TableOrderForGrouping & { additionNumber: number }>;
  total: number;
};

/**
 * One physical table, one label.
 *
 * A cashier types "٦" on the till and "6" on the captain's tablet, and the same
 * table showed twice: once with a bill and once with nothing. The database does
 * the same fold in normalize_table_label, so the till and the close guard agree.
 */
export function normalizeTableLabel(label: string | null | undefined): string {
  return (label ?? "")
    .toLowerCase()
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Groups unpaid dine-in orders into a single table session view.
 * The database must still enforce table-level concurrency and settlement;
 * this helper is presentation logic only.
 */
export function groupOpenTableOrders(
  orders: TableOrderForGrouping[],
): OpenTableOrderGroup[] {
  const groups = new Map<string, OpenTableOrderGroup>();

  const eligible = orders
    .filter((order) =>
      order.order_type === "dine_in" &&
      Boolean(order.table_label?.trim()) &&
      order.status === "pending" &&
      order.payment_status === "unpaid" &&
      !order.deleted_at
    )
    .slice()
    .sort((a, b) => {
      const byTime = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      return byTime || a.id.localeCompare(b.id);
    });

  for (const order of eligible) {
    const tableLabel = order.table_label!.trim();
    const key = [
      order.tenant_id,
      order.branch_id,
      normalizeTableLabel(tableLabel),
    ].join(":");
    let group = groups.get(key);

    if (!group) {
      group = {
        key,
        tenantId: order.tenant_id,
        branchId: order.branch_id,
        tableLabel,
        orders: [],
        total: 0,
      };
      groups.set(key, group);
    }

    group.orders.push({ ...order, additionNumber: group.orders.length + 1 });
    group.total += Number(order.total ?? 0);
  }

  return [...groups.values()].sort((a, b) =>
    a.tableLabel.localeCompare(b.tableLabel, "ar", { numeric: true })
  );
}

/** One open table as the shift close screen needs it, however many tickets it holds. */
export type OpenShiftTable = {
  key: string;
  label: string;
  total: number;
  oldestOpenedAt: string;
  ageMinutes: number;
  fromPreviousShift: boolean;
  orderIds: string[];
};

export type OpenShiftTableRow = {
  table_key: string | null;
  table_label: string | null;
  order_id: string;
  order_number: number | string | null;
  amount: number | string | null;
  opened_at: string;
  age_minutes: number | null;
  order_session: string | null;
  from_previous_shift: boolean;
};

/**
 * Folds the rows returned by the database's open_shift_tables into one card per
 * physical table. The database already folds the labels; this only groups, so a
 * table with two open tickets settles, voids and carries as one decision.
 */
export function groupOpenShiftTables(rows: OpenShiftTableRow[]): OpenShiftTable[] {
  const groups = new Map<string, OpenShiftTable>();

  for (const row of rows) {
    const key = row.table_key ?? normalizeTableLabel(row.table_label);
    // Show the folded label, so the card reads "طاولة 6" whether the cashier
    // typed ٦ or 6 on the device that opened the ticket.
    const label = key || (row.table_label ?? "").trim();
    let group = groups.get(key);

    if (!group) {
      group = {
        key,
        label,
        total: 0,
        oldestOpenedAt: row.opened_at,
        ageMinutes: row.age_minutes ?? 0,
        fromPreviousShift: false,
        orderIds: [],
      };
      groups.set(key, group);
    }

    group.total += Number(row.amount ?? 0);
    group.orderIds.push(row.order_id);
    group.fromPreviousShift = group.fromPreviousShift || row.from_previous_shift;
    if (new Date(row.opened_at).getTime() < new Date(group.oldestOpenedAt).getTime()) {
      group.oldestOpenedAt = row.opened_at;
    }
    group.ageMinutes = Math.max(group.ageMinutes, row.age_minutes ?? 0);
  }

  return [...groups.values()].sort((a, b) =>
    a.label.localeCompare(b.label, "ar", { numeric: true })
  );
}

/** "من ٣ ساعات" / "من ٩ أيام" — how long a table has been sitting. */
function arabicCount(count: number, one: string, two: string, few: string, many: string): string {
  if (count === 1) return one;
  if (count === 2) return two;
  if (count >= 3 && count <= 10) return few;
  return many;
}

/** The dual form drops the numeral: "من يومين", not "من 2 يومين". */
function agePhrase(count: number, one: string, two: string, few: string, many: string): string {
  if (count === 2) return `من ${two}`;
  return `من ${count} ${arabicCount(count, one, two, few, many)}`;
}

export function describeTableAge(ageMinutes: number): string {
  const minutes = Math.max(0, Math.round(ageMinutes));
  if (minutes < 60) {
    return agePhrase(minutes, "دقيقة", "دقيقتين", "دقائق", "دقيقة");
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return agePhrase(hours, "ساعة", "ساعتين", "ساعات", "ساعة");
  }
  const days = Math.round(hours / 24);
  if (days < 30) {
    return agePhrase(days, "يوم", "يومين", "أيام", "يوم");
  }
  const months = Math.round(days / 30);
  return agePhrase(months, "شهر", "شهرين", "شهور", "شهر");
}

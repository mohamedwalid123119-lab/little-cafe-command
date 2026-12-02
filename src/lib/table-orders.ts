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
      ["draft", "pending"].includes(order.status) &&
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
    const key = [order.tenant_id, order.branch_id, tableLabel.toLocaleLowerCase()].join(":");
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

import { describe, expect, it } from "vitest";
import { groupOpenTableOrders, type TableOrderForGrouping } from "./table-orders";

const order = (overrides: Partial<TableOrderForGrouping> = {}): TableOrderForGrouping => ({
  id: "order-1",
  tenant_id: "tenant-1",
  branch_id: "branch-1",
  order_type: "dine_in",
  table_label: "12",
  status: "pending",
  payment_status: "unpaid",
  total: 100,
  created_at: "2026-12-01T10:00:00.000Z",
  deleted_at: null,
  ...overrides,
});

describe("groupOpenTableOrders", () => {
  it("groups the initial order and later additions for one table", () => {
    const result = groupOpenTableOrders([
      order({ id: "addition-2", total: 45, created_at: "2026-12-01T10:10:00.000Z" }),
      order({ id: "initial", total: 100, created_at: "2026-12-01T10:00:00.000Z" }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].orders.map((item) => item.id)).toEqual(["initial", "addition-2"]);
    expect(result[0].orders.map((item) => item.additionNumber)).toEqual([1, 2]);
    expect(result[0].total).toBe(145);
  });

  it("keeps tenants, branches, and table labels isolated", () => {
    const result = groupOpenTableOrders([
      order(),
      order({ id: "other-branch", branch_id: "branch-2" }),
      order({ id: "other-tenant", tenant_id: "tenant-2" }),
      order({ id: "other-table", table_label: "13" }),
    ]);

    expect(result).toHaveLength(4);
  });

  it("excludes paid, deleted, takeaway, and closed orders", () => {
    const result = groupOpenTableOrders([
      order(),
      order({ id: "paid", payment_status: "paid" }),
      order({ id: "deleted", deleted_at: "2026-12-01T11:00:00.000Z" }),
      order({ id: "takeaway", order_type: "takeaway" }),
      order({ id: "draft", status: "draft" }),
      order({ id: "closed", status: "completed" }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].orders).toHaveLength(1);
  });

  it("normalizes table labels and handles numeric totals", () => {
    const result = groupOpenTableOrders([
      order({ table_label: " 12 ", total: "25.5" }),
      order({ id: "second", table_label: "12", total: "10" }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].tableLabel).toBe("12");
    expect(result[0].total).toBe(35.5);
  });
});

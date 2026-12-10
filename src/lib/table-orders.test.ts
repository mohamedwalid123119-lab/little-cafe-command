import { describe, expect, it } from "vitest";
import {
  describeTableAge,
  groupOpenShiftTables,
  groupOpenTableOrders,
  normalizeTableLabel,
  type OpenShiftTableRow,
  type TableOrderForGrouping,
} from "./table-orders";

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

describe("normalizeTableLabel", () => {
  it("folds Arabic-Indic digits onto the Latin ones", () => {
    expect(normalizeTableLabel("٦")).toBe("6");
    expect(normalizeTableLabel(" ٤٢ ")).toBe("42");
    expect(normalizeTableLabel("T.1")).toBe("t.1");
    expect(normalizeTableLabel(null)).toBe("");
  });
});

describe("groupOpenTableOrders label folding", () => {
  it("shows طاولة ٦ and طاولة 6 as one table", () => {
    const result = groupOpenTableOrders([
      order({ id: "arabic", table_label: "٦", total: 140 }),
      order({ id: "latin", table_label: "6", total: 110, created_at: "2026-12-01T10:20:00.000Z" }),
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].orders.map((item) => item.id)).toEqual(["arabic", "latin"]);
    expect(result[0].total).toBe(250);
  });
});

describe("groupOpenShiftTables", () => {
  const row = (overrides: Partial<OpenShiftTableRow> = {}): OpenShiftTableRow => ({
    table_key: "6",
    table_label: "6",
    order_id: "order-1",
    order_number: 9,
    amount: 140,
    opened_at: "2026-12-02T21:36:00.000Z",
    age_minutes: 184 * 60,
    order_session: "session-1",
    from_previous_shift: false,
    ...overrides,
  });

  it("gathers every open ticket of one table into one decision", () => {
    const [table] = groupOpenShiftTables([
      row({ order_id: "a", amount: 140, age_minutes: 60 }),
      row({ order_id: "b", amount: 110, table_label: "٦", age_minutes: 300 }),
    ]);

    expect(table.orderIds).toEqual(["a", "b"]);
    expect(table.total).toBe(250);
    expect(table.ageMinutes).toBe(300);
    expect(table.label).toBe("6");
  });

  it("marks a table left behind by an earlier shift", () => {
    const [table] = groupOpenShiftTables([
      row({ order_id: "a", from_previous_shift: false }),
      row({ order_id: "b", from_previous_shift: true }),
    ]);

    expect(table.fromPreviousShift).toBe(true);
  });

  it("describes how long a table has been sitting", () => {
    expect(describeTableAge(45)).toBe("من 45 دقيقة");
    expect(describeTableAge(3 * 60)).toBe("من 3 ساعات");
    expect(describeTableAge(9 * 24 * 60)).toBe("من 9 أيام");
    expect(describeTableAge(2 * 24 * 60)).toBe("من يومين");
  });
});

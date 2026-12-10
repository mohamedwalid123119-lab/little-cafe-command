import { describe, expect, it } from "vitest";
import { addToCart, changeDue, computeTotals, expectedCash, isPaidOrder, itemCount, removeLine, saleItems, setQuantity, type CartLine } from "./pos";

const latte = { variantId: "v1", name: "لاتيه", unitPrice: 60 };
const esp = { variantId: "v2", name: "إسبريسو", unitPrice: 35.5 };

describe("cart", () => {
  it("adding the same product twice increases its quantity", () => {
    const c = addToCart(addToCart([], latte), latte);
    expect(c).toHaveLength(1);
    expect(c[0]?.quantity).toBe(2);
  });
  it("setting quantity to zero removes the line", () => {
    const c = setQuantity(addToCart([], latte), "v1", 0);
    expect(c).toEqual([]);
  });
  it("remove deletes only that product", () => {
    const c = removeLine(addToCart(addToCart([], latte), esp), "v1");
    expect(c.map((l) => l.variantId)).toEqual(["v2"]);
  });
  it("quantity is capped at 1000 per line", () => {
    expect(setQuantity(addToCart([], latte), "v1", 5000)[0]?.quantity).toBe(1000);
  });
  it("counts items and builds the sale payload", () => {
    const c: CartLine[] = addToCart(addToCart([], latte, 2), esp);
    expect(itemCount(c)).toBe(3);
    expect(saleItems(c)).toEqual([{ variant_id: "v1", quantity: 2 }, { variant_id: "v2", quantity: 1 }]);
  });
  it("keeps each barista comment attached to its own order item", () => {
    const c: CartLine[] = [
      { ...latte, quantity: 1, notes: "حليب قليل وثلج زيادة" },
      { ...esp, quantity: 2, notes: "بدون سكر" },
    ];
    expect(saleItems(c)).toEqual([
      { variant_id: "v1", quantity: 1, notes: "حليب قليل وثلج زيادة" },
      { variant_id: "v2", quantity: 2, notes: "بدون سكر" },
    ]);
  });
});

describe("totals (mirror of create_sale)", () => {
  const cart = addToCart(addToCart([], latte, 2), esp); // 120 + 35.5 = 155.5
  it("no VAT", () => {
    expect(computeTotals(cart, 10, 0, true)).toEqual({ subtotal: 155.5, discount: 10, service: 0, tax: 0, total: 145.5 });
  });
  it("VAT included in prices: total unchanged, tax extracted", () => {
    expect(computeTotals(cart, 0, 14, true)).toEqual({ subtotal: 155.5, discount: 0, service: 0, tax: 19.1, total: 155.5 });
  });
  it("VAT added on top of prices after discount", () => {
    expect(computeTotals(cart, 5.5, 14, false)).toEqual({ subtotal: 155.5, discount: 5.5, service: 0, tax: 21, total: 171 });
  });
  it("service charge is taken on the items, and VAT is charged on items plus service", () => {
    const t = computeTotals(cart, 0, 14, false, 15);
    expect(t.service).toBe(23.33);
    expect(t.tax).toBe(25.04);
    expect(t.total).toBe(203.87);
  });
  it("with VAT inside the prices, the service is added and the VAT is read out of the gross", () => {
    const t = computeTotals(cart, 0, 14, true, 15);
    expect(t.service).toBe(23.33);
    expect(t.tax).toBe(21.96);
    expect(t.total).toBe(178.83);
  });
  it("a cafe with no service charge adds nothing", () => {
    expect(computeTotals(cart, 0, 14, false, 0)).toEqual(computeTotals(cart, 0, 14, false));
  });
  it("discount cannot exceed subtotal or be negative", () => {
    expect(computeTotals(cart, 999, 0, true).total).toBe(0);
    expect(computeTotals(cart, -20, 0, true).discount).toBe(0);
  });
});

describe("paid-order predicate (matches Supabase reporting)", () => {
  it("includes paid pending orders and legacy completed orders with null payment status", () => {
    expect(isPaidOrder({ status: "pending", payment_status: "paid" })).toBe(true);
    expect(isPaidOrder({ status: "completed", payment_status: null })).toBe(true);
  });
  it("excludes unpaid, cancelled, refunded, and soft-deleted orders", () => {
    expect(isPaidOrder({ status: "pending", payment_status: "unpaid" })).toBe(false);
    expect(isPaidOrder({ status: "cancelled", payment_status: "paid" })).toBe(false);
    expect(isPaidOrder({ status: "refunded", payment_status: "paid" })).toBe(false);
    expect(isPaidOrder({ status: "completed", payment_status: "paid", deleted_at: "2026-12-07T00:00:00Z" })).toBe(false);
  });
});

describe("cash", () => {
  it("change due", () => {
    expect(changeDue(145.5, 200)).toBe(54.5);
    expect(changeDue(145.5, 100)).toBeNull();
  });
  it("expected drawer includes paid pending cash orders and legacy completed cash orders", () => {
    const orders = [
      { status: "completed", payment_status: "paid", payment_method: "cash", total: 170 },
      { status: "pending", payment_status: "paid", payment_method: "cash", total: 155 },
      { status: "completed", payment_method: "cash", total: 25 },
      { status: "completed", payment_status: "paid", payment_method: "card", total: 80 },
      { status: "pending", payment_status: "unpaid", payment_method: "cash", total: 40 },
      { status: "cancelled", payment_status: "paid", payment_method: "cash", total: 50 },
      { status: "refunded", payment_status: "paid", payment_method: "cash", total: 30 },
      { status: "completed", payment_status: "paid", payment_method: "cash", total: 999, deleted_at: "2026-12-07T00:00:00Z" },
    ];
    expect(expectedCash(500, orders)).toBe(850);
  });
});

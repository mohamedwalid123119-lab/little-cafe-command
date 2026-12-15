import { describe, expect, it } from "vitest";

import { buildStationRounds, lastRound } from "./table-rounds";

type Item = {
  id: string;
  round_no?: number | null;
  sent_to_barista_at?: string | null;
  barista_ready_at?: string | null;
  product_name?: string;
};

const item = (id: string, round: number, extra: Partial<Item> = {}): Item => ({
  id,
  round_no: round,
  sent_to_barista_at: round === 1 ? "2026-12-14T17:30:00.000Z" : "2026-12-14T18:29:00.000Z",
  barista_ready_at: null,
  ...extra,
});

const order = (id: string, items: Item[]) => ({ id, order_items: items });

describe("one ticket, one card per round", () => {
  it("splits a running ticket into its rounds, oldest first", () => {
    const rounds = buildStationRounds([
      order("o1", [item("a", 1), item("b", 1), item("c", 2)]),
    ]);
    expect(rounds.map((row) => row.round)).toEqual([1, 2]);
    expect(rounds[0]?.items.map((row) => row.id)).toEqual(["a", "b"]);
    expect(rounds[1]?.items.map((row) => row.id)).toEqual(["c"]);
    expect(rounds[0]?.key).toBe("o1:1");
  });

  it("keeps a ready round out of the queue only when asked", () => {
    const readyItem = item("a", 1, { barista_ready_at: "2026-12-14T17:40:00.000Z" });
    const fresh = item("b", 2);
    const orders = [order("o1", [readyItem, fresh])];
    expect(buildStationRounds(orders, { includeReady: false }).map((row) => row.round)).toEqual([2]);
    expect(buildStationRounds(orders).map((row) => row.round)).toEqual([1, 2]);
  });

  it("calls a round ready only when every one of its items is ready", () => {
    const orders = [
      order("o1", [
        item("a", 1, { barista_ready_at: "2026-12-14T17:40:00.000Z" }),
        item("b", 1),
      ]),
    ];
    expect(buildStationRounds(orders)[0]?.ready).toBe(false);
  });

  it("orders rounds across tickets by when they reached the station", () => {
    const rounds = buildStationRounds([
      order("late", [item("x", 1, { sent_to_barista_at: "2026-12-14T19:00:00.000Z" })]),
      order("early", [item("y", 1, { sent_to_barista_at: "2026-12-14T17:00:00.000Z" })]),
    ]);
    expect(rounds.map((row) => row.order.id)).toEqual(["early", "late"]);
  });

  it("treats items from before rounds existed as round one", () => {
    const legacy = { id: "old", order_items: [{ id: "z" }] };
    const rounds = buildStationRounds([legacy]);
    expect(rounds).toHaveLength(1);
    expect(rounds[0]?.round).toBe(1);
    expect(rounds[0]?.sentAt).toBeNull();
  });

  it("reads the highest round on a ticket", () => {
    expect(lastRound([item("a", 1), item("b", 3), item("c", 2)])).toBe(3);
    expect(lastRound([])).toBe(0);
  });

  it("drops an order with nothing for this station", () => {
    expect(buildStationRounds([order("o1", [])])).toEqual([]);
  });
});

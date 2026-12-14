/**
 * One guest bill, several rounds at the kitchen.
 *
 * A table now keeps a single running ticket: a second round of drinks is appended
 * to the same bill, so the guest has one number and one total. The bar still has
 * to be told only what is new, so every item carries the round it belongs to and
 * the station prints and closes a round at a time.
 *
 * This file is the presentation rule for that: turn the orders a station reads
 * into one card per round, oldest first, with the items of that round only.
 */
export type RoundItemLike = {
  id: string;
  round_no?: number | null;
  sent_to_barista_at?: string | null;
  barista_ready_at?: string | null;
  [key: string]: unknown;
};

export type StationRound<TOrder, TItem> = {
  /** Print and dedupe key: the order plus the round. */
  key: string;
  round: number;
  order: TOrder;
  items: TItem[];
  /** Every item of this round has been marked ready at the station. */
  ready: boolean;
  /** When this round reached the station, for ordering and for the ticket time. */
  sentAt: string | null;
};

function roundOf(item: RoundItemLike): number {
  const round = Number(item.round_no ?? 1);
  return Number.isFinite(round) && round >= 1 ? Math.floor(round) : 1;
}

/**
 * Splits the station's orders into rounds.
 *
 * `order.order_items` is expected to hold only the lines this station owns; the
 * caller filters by station before calling. Rounds that are fully ready stay in
 * the list, because the station shows them as ready for collection until the
 * order is paid and delivered.
 */
export function buildStationRounds<TOrder extends { id: string; order_items?: TItem[] }, TItem extends RoundItemLike>(
  orders: TOrder[],
  options: { includeReady?: boolean } = {},
): Array<StationRound<TOrder, TItem>> {
  const includeReady = options.includeReady ?? true;
  const rounds: Array<StationRound<TOrder, TItem>> = [];

  for (const order of orders) {
    const items = order.order_items ?? [];
    const byRound = new Map<number, TItem[]>();
    for (const item of items) {
      const round = roundOf(item);
      const bucket = byRound.get(round);
      if (bucket) bucket.push(item);
      else byRound.set(round, [item]);
    }

    for (const [round, roundItems] of byRound) {
      const ready = roundItems.every((item) => Boolean(item.barista_ready_at));
      if (ready && !includeReady) continue;
      const sentAt = roundItems
        .map((item) => item.sent_to_barista_at ?? null)
        .filter((value): value is string => Boolean(value))
        .sort()[0] ?? null;
      rounds.push({
        key: `${order.id}:${round}`,
        round,
        order,
        items: roundItems,
        ready,
        sentAt,
      });
    }
  }

  return rounds.sort((left, right) => {
    const leftAt = left.sentAt ? Date.parse(left.sentAt) : 0;
    const rightAt = right.sentAt ? Date.parse(right.sentAt) : 0;
    if (leftAt !== rightAt) return leftAt - rightAt;
    if (left.round !== right.round) return left.round - right.round;
    return left.order.id.localeCompare(right.order.id);
  });
}

/** The highest round a ticket carries, so the next append knows which number to use. */
export function lastRound(items: RoundItemLike[]): number {
  return items.reduce((max, item) => Math.max(max, roundOf(item)), 0);
}

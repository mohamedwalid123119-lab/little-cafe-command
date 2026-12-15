// What the till has to hear about, and only what belongs to the person at it.
//
// The cashier hears about work arriving: an order the captain sent, an order
// that came in from the menu, a table waiting to pay, and a sale the server
// refused after an offline upload. The captain hears about the floor: a table
// opened, an addition sent to one, and a table whose order is ready to collect.
// Nothing fires twice for the same event, and the ring can be muted on this till.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useStationRing } from "@/lib/station-alerts";
import type { TenantRole } from "@/lib/permissions";
import { Volume2, VolumeX, X } from "lucide-react";

type AlertOrder = {
  id: string;
  order_number: number | string | null;
  table_label?: string | null;
  status?: string | null;
  payment_status?: string | null;
  deleted_at?: string | null;
  created_by?: string | null;
  order_source?: string | null;
  online_order_status?: string | null;
  barista_preparation_status?: string | null;
  order_items?: Array<{
    station?: string | null;
    round_no?: number | null;
    barista_ready_at?: string | null;
  }> | null;
};

type AlertTable = { table_key: string | null; table_label: string | null };

type PosAlert = { key: string; text: string };

function tableName(order: AlertOrder): string {
  const label = (order.table_label ?? "").trim();
  if (label) return `ترابيزة ${label}`;
  return `طلب #${order.order_number ?? "—"}`;
}

/**
 * The newest round on an order that the station has finished. A round counts as
 * ready only when every line that belongs to that station on it is ready.
 */
function readyRounds(order: AlertOrder): number[] {
  const all = order.order_items ?? [];
  const newest = all.length ? Math.max(...all.map((item) => Number(item.round_no ?? 1))) : 1;
  const lines = all.filter((item) => item.barista_ready_at);
  // The station can mark the whole order ready in one press, which the order
  // records rather than each line. Either way the floor hears about it once.
  if (lines.length === 0) {
    return order.barista_preparation_status === "ready" ? [newest] : [];
  }
  const rounds = new Set<number>();
  for (const item of lines) {
    const round = Number(item.round_no ?? 1);
    const sameRound = (order.order_items ?? []).filter((line) => Number(line.round_no ?? 1) === round);
    const allReady = sameRound.every((line) => Boolean(line.barista_ready_at));
    if (allReady) rounds.add(round);
  }
  return [...rounds].sort((a, b) => a - b);
}

export function PosAlerts({
  orders,
  openTables,
  role,
  userId,
  canCollect,
  refusedAt,
  ready,
}: {
  orders: AlertOrder[];
  openTables: AlertTable[];
  role: TenantRole | null;
  userId: string | null;
  canCollect: boolean;
  /** Bumped when an offline sale is refused on upload. */
  refusedAt: number;
  /** False until the first load has settled, so nothing rings for old work. */
  ready: boolean;
}) {
  const ring = useStationRing("pos");
  const [alerts, setAlerts] = useState<PosAlert[]>([]);
  const seenOrders = useRef<Set<string> | null>(null);
  const seenTables = useRef<Set<string> | null>(null);
  const seenRounds = useRef<Set<string>>(new Set());
  const roundCount = useRef<Map<string, number>>(new Map());
  const lastRefused = useRef(0);

  const isCaptain = role === "captain";
  const hearsCashier = canCollect;
  const hearsFloor = isCaptain || role === "owner" || role === "manager";

  const raise = useCallback((key: string, text: string) => {
    setAlerts((current) => (current.some((alert) => alert.key === key) ? current : [{ key, text }, ...current].slice(0, 6)));
    ring.ring(key);
  }, [ring]);

  const live = useMemo(
    () => orders.filter((order) => !order.deleted_at && order.status !== "cancelled" && order.online_order_status !== "cancelled"),
    [orders],
  );

  useEffect(() => {
    if (!ready) return;

    if (seenOrders.current === null) {
      // The first look is the state of the floor, not news. It only counts once
      // both lists have answered: seeding from a list that is still loading would
      // turn every existing order into an alert.
      seenOrders.current = new Set(live.map((order) => order.id));
      for (const order of live) {
        const rounds = (order.order_items ?? []).map((item) => Number(item.round_no ?? 1));
        roundCount.current.set(order.id, rounds.length ? Math.max(...rounds) : 0);
        for (const round of readyRounds(order)) seenRounds.current.add(`${order.id}:${round}`);
      }
      seenTables.current = new Set(openTables.map((table) => table.table_key ?? table.table_label ?? ""));
      return;
    }

    for (const order of live) {
      const isNew = !seenOrders.current.has(order.id);
      if (isNew) {
        seenOrders.current.add(order.id);
        if (hearsCashier) {
          if (order.order_source === "qr") {
            raise(`order:${order.id}`, `طلب جديد من المنيو — ${tableName(order)}`);
          } else if (order.created_by && order.created_by !== userId) {
            raise(`order:${order.id}`, `طلب جديد من الكابتن — ${tableName(order)}`);
          }
        }
      }

      const rounds = (order.order_items ?? []).map((item) => Number(item.round_no ?? 1));
      const newestRound = rounds.length ? Math.max(...rounds) : 0;
      const previous = roundCount.current.get(order.id) ?? 0;
      if (!isNew && newestRound > previous && hearsFloor) {
        raise(`addition:${order.id}:${newestRound}`, `إضافة اتنزلت على ${tableName(order)} (جولة ${newestRound})`);
      }
      roundCount.current.set(order.id, newestRound);

      if (hearsFloor && order.payment_status !== "paid") {
        for (const round of readyRounds(order)) {
          const key = `${order.id}:${round}`;
          if (seenRounds.current.has(key)) continue;
          seenRounds.current.add(key);
          raise(`ready:${key}`, `${tableName(order)} جاهزة للتحصيل (جولة ${round})`);
        }
      }
    }

    if (seenTables.current && hearsFloor) {
      for (const table of openTables) {
        const key = table.table_key ?? table.table_label ?? "";
        if (!key || seenTables.current.has(key)) continue;
        seenTables.current.add(key);
        raise(`table:${key}`, `ترابيزة ${table.table_label ?? key} اتفتحت`);
      }
    }
    if (seenTables.current) {
      const present = new Set(openTables.map((table) => table.table_key ?? table.table_label ?? ""));
      for (const key of present) seenTables.current.add(key);
    }
  }, [live, openTables, ready, hearsCashier, hearsFloor, raise, userId]);

  useEffect(() => {
    if (!refusedAt || refusedAt === lastRefused.current) return;
    lastRefused.current = refusedAt;
    if (!hearsCashier) return;
    raise(`refused:${refusedAt}`, "بيعة أوفلاين السيرفر رفضها — افتح «عرض المعلقة» واقرا السبب");
  }, [refusedAt, hearsCashier, raise]);

  const dismiss = (key: string) => {
    setAlerts((current) => current.filter((alert) => alert.key !== key));
    if (ring.ringing === key) ring.stop();
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => (ring.armed ? ring.toggleMute() : void ring.arm())}
          className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-bold ${ring.ringing ? "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100" : ""}`}
        >
          {ring.muted || !ring.armed ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
          {!ring.armed ? "تفعيل صوت التنبيه" : ring.muted ? "الصوت مكتوم" : "الصوت مفعّل"}
        </button>
      </div>
      {alerts.length > 0 && (
        <ul className="space-y-1">
          {alerts.map((alert) => (
            <li
              key={alert.key}
              className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm font-bold ${ring.ringing === alert.key ? "border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-100" : "bg-card"}`}
            >
              <span>{alert.text}</span>
              <button type="button" onClick={() => dismiss(alert.key)} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
                <X className="size-3" /> تم
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

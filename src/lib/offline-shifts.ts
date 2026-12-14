// A shift opened or closed with no connection, kept on the till until it can be
// replayed.
//
// A shift is the drawer's own unit: the cash that was counted at the start, the
// sales taken under it, and the cash counted at the end. Opening or closing one
// offline is therefore not a second kind of record: it is the same shift, written
// down on the device first and sent to the server when the connection returns.
// The local id is the idempotency key, so a retry after a lost answer adopts the
// shift that already exists instead of opening a second one.

import { SHIFTS_STORE, deleteRecord, getAllRecords, putRecord } from "./offline-store";

export type LocalShiftState = "open" | "closing" | "closed" | "refused";

export interface OfflineShift {
  /** Local id. Also the idempotency key sent with the open, never reused. */
  id: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  /** When the shift really opened, on the till's own clock. */
  openedAt: string;
  openingBalance: number;
  /** The server row once it exists, from an upload or from another till's shift. */
  serverSessionId: string | null;
  /** True while the open itself has not reached the server yet. */
  openedOnDevice: boolean;
  /** When the shift was closed on the till, or null while it is still open. */
  closedAt: string | null;
  closingBalance: number | null;
  closeNotes: string | null;
  state: LocalShiftState;
  error: string | null;
  attempts: number;
  updatedAt: string;
}

export type LocalShiftInput = {
  tenantId: string;
  branchId: string;
  deviceId: string;
  openedAt: string;
  openingBalance: number;
  serverSessionId?: string | null;
  openedOnDevice?: boolean;
};

function newId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return `shift-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function createLocalShift(input: LocalShiftInput): Promise<OfflineShift> {
  const now = new Date().toISOString();
  const shift: OfflineShift = {
    id: newId(),
    tenantId: input.tenantId,
    branchId: input.branchId,
    deviceId: input.deviceId,
    openedAt: input.openedAt,
    openingBalance: input.openingBalance,
    serverSessionId: input.serverSessionId ?? null,
    openedOnDevice: input.openedOnDevice ?? input.serverSessionId == null,
    closedAt: null,
    closingBalance: null,
    closeNotes: null,
    state: "open",
    error: null,
    attempts: 0,
    updatedAt: now,
  };
  await putRecord(SHIFTS_STORE, shift);
  return shift;
}

export async function listShifts(): Promise<OfflineShift[]> {
  const rows = await getAllRecords<OfflineShift>(SHIFTS_STORE);
  return rows.sort((a, b) => a.openedAt.localeCompare(b.openedAt));
}

/** Shifts that still have something to send: an open, a close, or a blocked sale. */
export async function pendingShifts(): Promise<OfflineShift[]> {
  const rows = await listShifts();
  return rows.filter(
    (shift) => shift.state === "open" || shift.state === "closing" || shift.state === "refused",
  );
}

export async function patchShift(id: string, patch: Partial<OfflineShift>): Promise<void> {
  const rows = await getAllRecords<OfflineShift>(SHIFTS_STORE);
  const current = rows.find((row) => row.id === id);
  if (!current) return;
  await putRecord(SHIFTS_STORE, { ...current, ...patch, updatedAt: new Date().toISOString() });
}

export async function removeShift(id: string): Promise<void> {
  await deleteRecord(SHIFTS_STORE, id);
}

/**
 * The shift this till is working under: the newest one still open, whether it was
 * opened here or on another till of the same branch.
 */
export function currentShift(shifts: OfflineShift[]): OfflineShift | null {
  const open = shifts
    .filter((shift) => shift.state === "open" || shift.state === "closing")
    .sort((a, b) => a.openedAt.localeCompare(b.openedAt));
  return open.length ? open[open.length - 1]! : null;
}

/** A local record for a shift that was opened on the server, so its close can queue. */
export async function ensureLocalShift(input: {
  tenantId: string;
  branchId: string;
  deviceId: string;
  sessionId: string;
  openedAt: string;
  openingBalance: number;
  shifts: OfflineShift[];
}): Promise<OfflineShift> {
  const existing = input.shifts.find((shift) => shift.serverSessionId === input.sessionId);
  if (existing) return existing;
  return createLocalShift({
    tenantId: input.tenantId,
    branchId: input.branchId,
    deviceId: input.deviceId,
    openedAt: input.openedAt,
    openingBalance: input.openingBalance,
    serverSessionId: input.sessionId,
    openedOnDevice: false,
  });
}

/** Closed shifts with nothing left to send are dropped after a week. */
export async function pruneShifts(olderThanDays = 7): Promise<void> {
  const cutoff = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
  for (const shift of await listShifts()) {
    if (shift.state !== "closed") continue;
    if (Date.parse(shift.updatedAt) > cutoff) continue;
    await removeShift(shift.id);
  }
}

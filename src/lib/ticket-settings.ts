import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";

/**
 * Barista ticket printing settings, read from public.ticket_settings.
 *
 * The table holds one tenant-wide default row (branch_id is null) and optional
 * branch overrides. A branch without its own row prints the tenant default, and
 * a tenant without a row prints today's ticket: the defaults below are exactly
 * what the app printed before this table existed.
 */

export type TicketFontSize = "small" | "medium" | "large";

export type TicketSettingsRow = {
  id: string;
  tenant_id: string;
  branch_id: string | null;
  show_notes: boolean;
  show_prices: boolean;
  font_size: TicketFontSize;
  header_name: string;
  header_branch: string;
  header_phone: string;
  header_address: string;
  footer_text: string;
  /** Inline image (data URL) of the cafe logo; empty prints no logo. */
  logo_data_url: string;
  /** URL encoded in the receipt QR code; empty prints no QR block. */
  qr_target_url: string;
  /** Instagram handle printed under the name; empty prints nothing. */
  instagram_handle: string;
};

export type TicketSettingsValues = Omit<
  TicketSettingsRow,
  "id" | "tenant_id" | "branch_id"
>;

export type ResolvedTicketSettings = TicketSettingsValues & {
  id: string | null;
  branch_id: string | null;
  /** True when no row of the branch's own was used. */
  inherited: boolean;
};

export const DEFAULT_TICKET_FOOTER = "يرجى مراجعة الأصناف والملاحظات قبل التجهيز";

export const DEFAULT_TICKET_SETTINGS: TicketSettingsValues = {
  show_notes: true,
  show_prices: false,
  font_size: "medium",
  header_name: "",
  header_branch: "",
  header_phone: "",
  header_address: "",
  footer_text: DEFAULT_TICKET_FOOTER,
  logo_data_url: "",
  qr_target_url: "",
  instagram_handle: "",
};

const SETTINGS_COLUMNS_BASE =
  "id, tenant_id, branch_id, show_notes, show_prices, font_size, header_name, header_branch, header_phone, header_address, footer_text";
// Receipt identity lives in its own columns so a database that has not received
// the receipt-identity migration yet still reads the rest of the settings.
const SETTINGS_COLUMNS = SETTINGS_COLUMNS_BASE + ", logo_data_url, qr_target_url, instagram_handle";

export function resolveTicketSettings(
  rows: TicketSettingsRow[],
  branchId?: string | null,
): ResolvedTicketSettings {
  const branchRow = branchId
    ? rows.find((row) => row.branch_id === branchId)
    : undefined;
  const tenantRow = rows.find((row) => row.branch_id === null);
  const row = branchRow ?? tenantRow;
  if (!row) {
    return { ...DEFAULT_TICKET_SETTINGS, id: null, branch_id: null, inherited: true };
  }
  return {
    show_notes: row.show_notes ?? DEFAULT_TICKET_SETTINGS.show_notes,
    show_prices: row.show_prices ?? DEFAULT_TICKET_SETTINGS.show_prices,
    font_size: (row.font_size ?? DEFAULT_TICKET_SETTINGS.font_size) as TicketFontSize,
    header_name: row.header_name ?? "",
    header_branch: row.header_branch ?? "",
    header_phone: row.header_phone ?? "",
    header_address: row.header_address ?? "",
    footer_text: row.footer_text ?? DEFAULT_TICKET_SETTINGS.footer_text,
    logo_data_url: row.logo_data_url ?? "",
    qr_target_url: row.qr_target_url ?? "",
    instagram_handle: row.instagram_handle ?? "",
    id: row.id,
    branch_id: row.branch_id,
    inherited: !branchRow,
  };
}

export function ticketSettingsQuery(tenantId: string) {
  return {
    queryKey: ["ticket-settings", tenantId],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      // Printing must never stop because settings could not be read: a barista
      // without the settings module gets an empty list from RLS, and any other
      // failure falls back to the defaults instead of throwing.
      try {
        const { data, error } = await (supabase as any)
          .from("ticket_settings")
          .select(SETTINGS_COLUMNS)
          .eq("tenant_id", tenantId);
        if (error) {
          // A database without the receipt-identity columns still has to print:
          // read the original columns and let identity fall back to empty.
          const fallback = await (supabase as any)
            .from("ticket_settings")
            .select(SETTINGS_COLUMNS_BASE)
            .eq("tenant_id", tenantId);
          if (fallback.error) {
            console.warn("ticket settings: read failed, using defaults", error.message);
            return [] as TicketSettingsRow[];
          }
          return (fallback.data ?? []) as TicketSettingsRow[];
        }
        return (data ?? []) as TicketSettingsRow[];
      } catch (error) {
        console.warn("ticket settings: read failed, using defaults", error);
        return [] as TicketSettingsRow[];
      }
    },
  };
}

export function useTicketSettingsRows(tenantId: string): TicketSettingsRow[] {
  const { data } = useQuery(ticketSettingsQuery(tenantId));
  return data ?? [];
}

export function useTicketSettings(
  tenantId: string,
  branchId?: string | null,
): ResolvedTicketSettings {
  return resolveTicketSettings(useTicketSettingsRows(tenantId), branchId);
}

const IDENTITY_COLUMNS = ["logo_data_url", "qr_target_url", "instagram_handle"] as const;

/**
 * The receipt-identity columns arrive with a migration the owner approves. Until
 * it is applied the rest of the settings still save, and the identity fields say
 * plainly that they are waiting on that database change.
 */
export class ReceiptIdentityNeedsMigrationError extends Error {
  constructor() {
    super("receipt identity columns are not in the database yet");
    this.name = "ReceiptIdentityNeedsMigrationError";
  }
}

function missingIdentityColumn(error: { message?: string; details?: string } | null): boolean {
  const text = `${error?.message ?? ""} ${error?.details ?? ""}`;
  return IDENTITY_COLUMNS.some((column) => text.includes(column));
}

export async function saveTicketSettings({
  tenantId,
  branchId,
  existingId,
  values,
}: {
  tenantId: string;
  branchId: string | null;
  existingId: string | null;
  values: TicketSettingsValues;
}): Promise<void> {
  const base = {
    show_notes: values.show_notes,
    show_prices: values.show_prices,
    font_size: values.font_size,
    header_name: values.header_name.trim(),
    header_branch: values.header_branch.trim(),
    header_phone: values.header_phone.trim(),
    header_address: values.header_address.trim(),
    footer_text: values.footer_text,
  };
  const identity = {
    logo_data_url: values.logo_data_url.trim(),
    qr_target_url: values.qr_target_url.trim(),
    instagram_handle: values.instagram_handle.trim(),
  };

  const write = async (withIdentity: boolean) => {
    const body = withIdentity ? { ...base, ...identity } : base;
    if (existingId) {
      return await (supabase as any)
        .from("ticket_settings")
        .update({ ...body, updated_at: new Date().toISOString() })
        .eq("id", existingId);
    }
    return await (supabase as any)
      .from("ticket_settings")
      .insert({ ...body, tenant_id: tenantId, branch_id: branchId });
  };

  // A cafe that filled none of the identity fields saves the settings it always
  // had, so a database that has not received the receipt-identity migration yet
  // keeps working for everything except those fields.
  const wantsIdentity = IDENTITY_COLUMNS.some((column) => identity[column]);
  const first = await write(wantsIdentity);
  if (!first.error) return;
  if (!wantsIdentity || !missingIdentityColumn(first.error)) throw first.error;
  const retry = await write(false);
  if (retry.error) throw retry.error;
  throw new ReceiptIdentityNeedsMigrationError();
}

export async function deleteTicketSettingsRow(id: string): Promise<void> {
  const { error } = await (supabase as any)
    .from("ticket_settings")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

/**
 * Whether collecting payment should print the receipt by itself.
 *
 * Kept in its own query so the rest of the ticket settings keep working if this
 * column has not been applied to the database yet: a missing column reads as
 * "on", which is the behaviour the cafe wants by default.
 */
export function useAutoPrintReceipt(tenantId: string, branchId?: string | null): boolean {
  const { data } = useQuery({
    queryKey: ["ticket-settings-receipt", tenantId, branchId ?? "default"],
    enabled: Boolean(tenantId),
    staleTime: 60_000,
    queryFn: async () => {
      try {
        const { data, error } = await (supabase as any)
          .from("ticket_settings")
          .select("branch_id, print_receipt_on_payment")
          .eq("tenant_id", tenantId);
        if (error) return null;
        const rows = (data ?? []) as Array<{ branch_id: string | null; print_receipt_on_payment: boolean | null }>;
        const branchRow = branchId ? rows.find((row) => row.branch_id === branchId) : undefined;
        const tenantRow = rows.find((row) => row.branch_id === null);
        const row = branchRow ?? tenantRow;
        return row ? row.print_receipt_on_payment !== false : true;
      } catch {
        return null;
      }
    },
  });
  return data ?? true;
}

export async function saveAutoPrintReceipt({
  tenantId,
  branchId,
  enabled,
}: {
  tenantId: string;
  branchId: string | null;
  enabled: boolean;
}): Promise<void> {
  const query = (supabase as any).from("ticket_settings");
  const { data, error } = await query
    .select("id")
    .eq("tenant_id", tenantId)
    .is("branch_id", branchId);
  if (error) throw error;
  const existing = (data ?? [])[0];
  if (existing) {
    const { error: updateError } = await (supabase as any)
      .from("ticket_settings")
      .update({ print_receipt_on_payment: enabled, updated_at: new Date().toISOString() })
      .eq("id", existing.id);
    if (updateError) throw updateError;
    return;
  }
  const { error: insertError } = await (supabase as any)
    .from("ticket_settings")
    .insert({ tenant_id: tenantId, branch_id: branchId, print_receipt_on_payment: enabled });
  if (insertError) throw insertError;
}

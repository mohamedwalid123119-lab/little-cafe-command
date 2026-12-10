-- The receipt prints an optional cafe logo, a QR target and an Instagram handle,
-- and the print settings screen saves all three. Production has had the columns
-- since 2026-12-09, but no migration creates them, so any database built from
-- this repo comes up without them and the settings save fails on those fields.
--
-- Definitions are copied from production exactly: text, not null, default ''.
-- add column if not exists keeps the file re-runnable, and leaves a column that
-- already exists (production) untouched.
alter table public.ticket_settings
  add column if not exists logo_data_url text not null default '',
  add column if not exists qr_target_url text not null default '',
  add column if not exists instagram_handle text not null default '';

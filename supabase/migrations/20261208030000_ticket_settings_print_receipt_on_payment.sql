-- Whether collecting payment prints the receipt by itself.
--
-- Paper is the record in this cafe, so the default is on: a collected order
-- prints its receipt without anyone pressing a button, and a failed print shows
-- the same visible failure banner the barista station already uses. Owners can
-- turn it off from the ticket settings screen, and then the receipt stays a
-- manual button as it is today.

alter table public.ticket_settings
  add column if not exists print_receipt_on_payment boolean not null default true;

comment on column public.ticket_settings.print_receipt_on_payment is
  'Print the receipt automatically when payment is collected. Default true.';

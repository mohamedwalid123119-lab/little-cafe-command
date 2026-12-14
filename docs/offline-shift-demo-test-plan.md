# Demo-tenant test plan — offline shift + stock conflicts

Branch: `feat/offline-shift-and-stock-conflicts` (never merge to main, never touch a real cafe).
Migration `supabase/migrations/20261214090000_offline_shift_and_stock_conflicts.sql` must stay unapplied.

## Blocker to clear first

A preview deploy of the branch needs the Cloudflare token, which the vault refuses to copy into
the sandbox without the owner's approval (`vault write-file` → `sandbox_not_allowed`). The main
agent holds the approval link and hands it to him when he wakes.

Without the deploy, these are the checks that can still be done: unit tests (`bunx vitest run`),
`bun run build`, and the type-error comparison against `main`.

## Once the preview is live

Sign in as the demo cashier: vault login "CAFE OS offline test cashier — demo tenant"
(tenant: كافيه تجريبي). Never sign in to any other tenant.

1. **Open a shift with no connection.** Load the POS, open devtools, set the network to offline,
   open a shift with an opening balance. Expect: the header says «وردية على الجهاز — مستنية الرفع»,
   the till keeps selling, and the shift appears in «عرض المعلقة».
2. **Sell offline.** Two cash sales. Expect: the ticket prints with a local number (O-01), and both
   sales sit in the queue as «مستنية الرفع».
3. **Reload while offline.** Expect: the offline page names the queued sales and their total, and
   says they will upload on their own. (The POS screen itself does not reopen offline — known gap.)
4. **Back online.** Expect: the shift opens on the server with the time it really opened, both sales
   upload in order, and the till shows «الوردية مفتوحة» with the server session.
5. **Close offline, then reconnect.** Count the drawer, close with no connection. Expect: the queue
   shows the shift as «اتقفلت على الجهاز…». On reconnect: sales upload first, then the shift closes
   on the server. Without the migration the close time is the upload time; with it, the real time.
6. **Stock conflict.** From another till (or by lowering an ingredient's stock in the demo tenant),
   make the last unit disappear, then replay a queued sale for that item. Expect: the sale shows
   «المخزون خلص والسيرفر رفضها», «راجع المخزون» lists the balance and the last six movements with
   who sold it, and the two endings work:
   - «اقفل البيعة ورجّع الكاش» → sale removed, drawer untouched.
   - «والكاش فضل معانا» → a deposit movement in the open shift, then the sale is removed.
7. **Owner report.** As the demo owner, open Reports. Without the migration the section is hidden;
   with it, the conflict appears and its status follows the cashier's decision.

## Known gaps to state honestly in the morning report

- The POS screen does not open without a connection (the service worker never caches HTML). Sales
  survive a refresh and a killed app; selling stops until the network returns.
- Closing a shift offline does not print the shift report at that moment. The report prints from the
  Reports page once the shift closes on the server.
- The offline receipt carries a local number (O-01) that differs from the server's order number.

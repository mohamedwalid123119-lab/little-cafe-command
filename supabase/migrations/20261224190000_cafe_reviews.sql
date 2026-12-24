-- Testimonials submitted from /rate and rendered on /reviews.
--
-- A new table only: no existing table, column, policy or grant is touched.
-- The worker API is the only reader and writer, through the service role, so the
-- table grants nothing to anon or authenticated and RLS has no policy for them.
-- `status` is how a testimonial is hidden without deleting it: 'hidden' rows are
-- never returned by GET /api/reviews.
-- `ip_hash` is a salted hash of the submitter's address, kept only to enforce the
-- three-per-day limit. It is never returned to a browser.

create table if not exists public.cafe_reviews (
  id uuid primary key default gen_random_uuid(),
  cafe_name text not null,
  area text not null,
  rating smallint not null,
  q1_before text not null,
  q2_first_change text not null,
  q3_recommend text not null,
  extra_text text,
  status text not null default 'published',
  ip_hash text,
  created_at timestamptz not null default now(),
  constraint cafe_reviews_name_len check (char_length(cafe_name) between 2 and 80),
  constraint cafe_reviews_area_len check (char_length(area) between 2 and 80),
  constraint cafe_reviews_rating_range check (rating between 1 and 5),
  constraint cafe_reviews_q1_len check (char_length(q1_before) between 2 and 120),
  constraint cafe_reviews_q2_len check (char_length(q2_first_change) between 2 and 120),
  constraint cafe_reviews_q3_len check (char_length(q3_recommend) between 2 and 40),
  constraint cafe_reviews_extra_len check (extra_text is null or char_length(extra_text) <= 400),
  constraint cafe_reviews_status_check check (status in ('published', 'hidden'))
);

create index if not exists cafe_reviews_published_created_idx
  on public.cafe_reviews (created_at desc)
  where status = 'published';

create index if not exists cafe_reviews_ip_hash_created_idx
  on public.cafe_reviews (ip_hash, created_at desc);

comment on table public.cafe_reviews is
  'Cafe testimonials submitted from /rate. Written and read only by the worker API (service role); no anon or authenticated access.';

alter table public.cafe_reviews enable row level security;
revoke all on public.cafe_reviews from anon, authenticated;

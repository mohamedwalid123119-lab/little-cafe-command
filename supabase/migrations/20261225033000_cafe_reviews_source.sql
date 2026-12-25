-- cafe_reviews: record where a testimonial came from.
--
-- Why: Google requires the AggregateRating in structured data to come from the
-- people who used the product themselves. Testimonials that we recorded while
-- signed in as platform admin are still shown on the page as attributed quotes,
-- but they must not enter the average or the schema. This column is what tells
-- the two apart; without it the page could not be honest about which is which.
--
-- Default is 'public' because every existing row was submitted through the
-- public /rate form. Rows recorded from an admin session are marked 'admin'.

alter table public.cafe_reviews
  add column if not exists source text not null default 'public';

alter table public.cafe_reviews
  drop constraint if exists cafe_reviews_source_check;

alter table public.cafe_reviews
  add constraint cafe_reviews_source_check check (source in ('public', 'admin'));

-- submit_cafe_review gains p_source. The parameter list changes, so the old
-- function is dropped first: two overloads would make the RPC call ambiguous.
drop function if exists public.submit_cafe_review(text, text, integer, text, text, text, text, text, boolean);

create function public.submit_cafe_review(
  p_cafe_name text,
  p_area text,
  p_rating integer,
  p_q1 text,
  p_q2 text,
  p_q3 text,
  p_extra text,
  p_ip_hash text,
  p_hidden boolean default false,
  p_source text default 'public'
)
returns jsonb
language plpgsql
security definer
set search_path = 'public', 'pg_temp'
as $function$
declare
  v_name text := btrim(coalesce(p_cafe_name, ''));
  v_area text := btrim(coalesce(p_area, ''));
  v_q1 text := btrim(coalesce(p_q1, ''));
  v_q2 text := btrim(coalesce(p_q2, ''));
  v_q3 text := btrim(coalesce(p_q3, ''));
  v_extra text := nullif(btrim(coalesce(p_extra, '')), '');
  v_source text := case when lower(coalesce(p_source, 'public')) = 'admin' then 'admin' else 'public' end;
  v_all text;
  v_recent integer;
  v_id uuid;
begin
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_cafe_name');
  end if;
  if char_length(v_area) < 2 or char_length(v_area) > 80 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_area');
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 5 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_rating');
  end if;
  if char_length(v_q1) < 2 or char_length(v_q1) > 120
     or char_length(v_q2) < 2 or char_length(v_q2) > 120
     or char_length(v_q3) < 2 or char_length(v_q3) > 40 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_answers');
  end if;
  if v_extra is not null and char_length(v_extra) > 400 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_extra');
  end if;

  v_all := v_name || ' ' || v_area || ' ' || v_q1 || ' ' || v_q2 || ' ' || v_q3 || ' ' || coalesce(v_extra, '');
  if not coalesce(p_hidden, false) and v_all ~* '(https?://|www\.|\.com|\.eg|\.net|@)' then
    return jsonb_build_object('ok', false, 'reason', 'links_not_allowed');
  end if;

  if p_ip_hash is not null and p_ip_hash <> '' then
    select count(*) into v_recent
    from public.cafe_reviews
    where ip_hash = p_ip_hash and created_at > now() - interval '24 hours';
    if v_recent >= 3 and not coalesce(p_hidden, false) then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
  end if;

  insert into public.cafe_reviews
    (cafe_name, area, rating, q1_before, q2_first_change, q3_recommend, extra_text, status, ip_hash, source)
  values
    (v_name, v_area, p_rating, v_q1, v_q2, v_q3, v_extra,
     case when coalesce(p_hidden, false) then 'hidden' else 'published' end,
     nullif(p_ip_hash, ''), v_source)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'hidden', coalesce(p_hidden, false), 'source', v_source);
end;
$function$;

revoke all on function public.submit_cafe_review(text, text, integer, text, text, text, text, text, boolean, text) from public, anon;
grant execute on function public.submit_cafe_review(text, text, integer, text, text, text, text, text, boolean, text) to anon, authenticated, service_role;

-- list_cafe_reviews returns the source so the page can separate the quotes it
-- shows from the rows that may enter the average. Return type changes, so the
-- function is recreated.
drop function if exists public.list_cafe_reviews(integer);

create function public.list_cafe_reviews(p_limit integer default 100)
returns table(
  id uuid,
  cafe_name text,
  area text,
  rating smallint,
  q1_before text,
  q2_first_change text,
  q3_recommend text,
  extra_text text,
  created_at timestamptz,
  source text
)
language sql
security definer
set search_path = 'public', 'pg_temp'
as $function$
  select r.id, r.cafe_name, r.area, r.rating, r.q1_before, r.q2_first_change,
         r.q3_recommend, r.extra_text, r.created_at, r.source
  from public.cafe_reviews r
  where r.status = 'published'
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$function$;

revoke all on function public.list_cafe_reviews(integer) from public, anon;
grant execute on function public.list_cafe_reviews(integer) to anon, authenticated, service_role;

-- Backfill: three of the five published rows were submitted from the same
-- browser address (one ip_hash), the address the platform admin session was
-- recording from; the other two came from outside. Only rows with that shared
-- hash are marked 'admin'. Everything else stays 'public'.
update public.cafe_reviews
   set source = 'admin'
 where ip_hash = '3f149790fdde8cfd9fab19c24d8a463d401301be065f8785cede400aec822109';

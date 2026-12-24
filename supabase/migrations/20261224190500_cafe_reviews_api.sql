-- The only door into public.cafe_reviews.
--
-- The table itself grants nothing to anon or authenticated (see
-- 20261224190000_cafe_reviews.sql), so a browser holding the publishable key
-- cannot read or write it directly. These two SECURITY DEFINER functions are the
-- whole surface:
--   submit_cafe_review(...)  validates, rate-limits and inserts, returning jsonb
--   list_cafe_reviews(...)   returns published rows only, never ip_hash
-- Validation and the three-per-day limit live here rather than only in the Worker
-- API, so calling the REST endpoint directly gets the same rules.

create or replace function public.submit_cafe_review(
  p_cafe_name text,
  p_area text,
  p_rating integer,
  p_q1 text,
  p_q2 text,
  p_q3 text,
  p_extra text,
  p_ip_hash text
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := btrim(coalesce(p_cafe_name, ''));
  v_area text := btrim(coalesce(p_area, ''));
  v_q1 text := btrim(coalesce(p_q1, ''));
  v_q2 text := btrim(coalesce(p_q2, ''));
  v_q3 text := btrim(coalesce(p_q3, ''));
  v_extra text := nullif(btrim(coalesce(p_extra, '')), '');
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
  if v_all ~* '(https?://|www\.|\.com|\.eg|\.net|@)' then
    return jsonb_build_object('ok', false, 'reason', 'links_not_allowed');
  end if;

  if p_ip_hash is not null and p_ip_hash <> '' then
    select count(*) into v_recent
    from public.cafe_reviews
    where ip_hash = p_ip_hash and created_at > now() - interval '24 hours';
    if v_recent >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
  end if;

  insert into public.cafe_reviews
    (cafe_name, area, rating, q1_before, q2_first_change, q3_recommend, extra_text, status, ip_hash)
  values
    (v_name, v_area, p_rating, v_q1, v_q2, v_q3, v_extra, 'published', nullif(p_ip_hash, ''))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.submit_cafe_review(text, text, integer, text, text, text, text, text) from public;
grant execute on function public.submit_cafe_review(text, text, integer, text, text, text, text, text) to anon, authenticated;

create or replace function public.list_cafe_reviews(p_limit integer default 100)
returns table (
  id uuid,
  cafe_name text,
  area text,
  rating smallint,
  q1_before text,
  q2_first_change text,
  q3_recommend text,
  extra_text text,
  created_at timestamptz
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select r.id, r.cafe_name, r.area, r.rating, r.q1_before, r.q2_first_change,
         r.q3_recommend, r.extra_text, r.created_at
  from public.cafe_reviews r
  where r.status = 'published'
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

revoke all on function public.list_cafe_reviews(integer) from public;
grant execute on function public.list_cafe_reviews(integer) to anon, authenticated;

comment on function public.submit_cafe_review(text, text, integer, text, text, text, text, text) is
  'Validates and stores one /rate testimonial, enforcing the three-per-day-per-address limit. Returns {"ok":true,"id":...} or {"ok":false,"reason":...}.';
comment on function public.list_cafe_reviews(integer) is
  'Published testimonials, newest first, without ip_hash. The only read path for /reviews.';

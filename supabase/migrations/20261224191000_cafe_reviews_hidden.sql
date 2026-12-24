-- A honeypot hit is stored as 'hidden' instead of being thrown away.
--
-- Losing a real testimonial because a browser filled a field the visitor never
-- saw is worse than storing one spam row that nobody ever reads. The visitor's
-- form reports success either way, and a hidden row never reaches /reviews.
--
-- The old 8-argument function is dropped so there is exactly one submit path.

drop function if exists public.submit_cafe_review(text, text, integer, text, text, text, text, text);

create or replace function public.submit_cafe_review(
  p_cafe_name text,
  p_area text,
  p_rating integer,
  p_q1 text,
  p_q2 text,
  p_q3 text,
  p_extra text,
  p_ip_hash text,
  p_hidden boolean default false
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
    (cafe_name, area, rating, q1_before, q2_first_change, q3_recommend, extra_text, status, ip_hash)
  values
    (v_name, v_area, p_rating, v_q1, v_q2, v_q3, v_extra,
     case when coalesce(p_hidden, false) then 'hidden' else 'published' end,
     nullif(p_ip_hash, ''))
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'hidden', coalesce(p_hidden, false));
end;
$$;

revoke all on function public.submit_cafe_review(text, text, integer, text, text, text, text, text, boolean) from public;
grant execute on function public.submit_cafe_review(text, text, integer, text, text, text, text, text, boolean) to anon, authenticated;

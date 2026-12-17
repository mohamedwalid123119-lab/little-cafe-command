-- Opening a cafe from the control centre.
--
-- Until now a cafe could only exist by signing itself up: the onboarding page is
-- the only path that writes a tenant, its main branch and its owner account. A
-- cafe that signs up over the phone, or that wants the platform owner to set it
-- up, had no way in.
--
-- This creates the whole thing in one audited call: the cafe, its main branch,
-- the owner's login account, the owner membership and a trial subscription on the
-- chosen plan. The password is generated here and returned once to the platform
-- owner so he can hand it to the cafe; it is never written to the audit log and
-- never stored anywhere in clear text.
--
-- The account is a real email login (the same kind the signup page makes), so the
-- owner signs in on /auth with the email and the password, and can change the
-- password from settings afterwards.

create or replace function private.platform_admin_create_cafe(
  _name text,
  _owner_name text,
  _owner_email text,
  _owner_phone text,
  _plan_id uuid,
  _trial_days integer,
  _reason text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_name text := nullif(trim(coalesce(_name, '')), '');
  v_owner text := nullif(trim(coalesce(_owner_name, '')), '');
  v_email text := lower(nullif(trim(coalesce(_owner_email, '')), ''));
  v_phone text := nullif(trim(coalesce(_owner_phone, '')), '');
  v_reason text := nullif(trim(coalesce(_reason, '')), '');
  v_days integer := coalesce(_trial_days, 14);
  v_plan public.subscription_plans%rowtype;
  v_tenant uuid;
  v_branch uuid;
  v_user uuid := gen_random_uuid();
  v_sub uuid;
  v_trial_end timestamptz;
  v_password text;
  v_digits text;
  v_tz text := 'Africa/Cairo';
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: إنشاء الكافيهات لمالك المنصة فقط' using errcode = '42501';
  end if;

  if v_name is null or char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'اسم الكافيه يجب أن يكون من 2 إلى 120 حرف';
  end if;
  if v_owner is null or char_length(v_owner) < 2 or char_length(v_owner) > 100 then
    raise exception 'اسم صاحب الكافيه يجب أن يكون من 2 إلى 100 حرف';
  end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 200 then
    raise exception 'أدخل بريد إلكتروني صحيح لصاحب الكافيه';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) = v_email) then
    raise exception 'هذا البريد الإلكتروني مسجل بالفعل. استخدم بريدًا آخر أو اربط الحساب الموجود بكافيه من تبويب الكافيهات';
  end if;

  v_digits := regexp_replace(coalesce(v_phone, ''), '\D', '', 'g');
  if left(v_digits, 4) = '0020' then v_digits := substr(v_digits, 3);
  elsif left(v_digits, 1) = '0' then v_digits := '20' || substr(v_digits, 2);
  elsif left(v_digits, 2) <> '20' then v_digits := '20' || v_digits;
  end if;
  if v_digits !~ '^20(10|11|12|15)\d{8}$' then
    raise exception 'أدخل رقم موبايل مصري صحيح بصيغة 01xxxxxxxxx أو +201xxxxxxxxx';
  end if;
  v_phone := '+' || v_digits;

  select * into v_plan from public.subscription_plans where id = _plan_id;
  if not found then raise exception 'اختر باقة صالحة'; end if;
  if not v_plan.is_active then raise exception 'هذه الباقة غير مفعلة'; end if;

  if v_days < 1 or v_days > 365 then
    raise exception 'مدة التجربة يجب أن تكون بين يوم و365 يومًا';
  end if;
  if v_reason is null or char_length(v_reason) < 5 then
    raise exception 'اكتب سبب إنشاء الكافيه (5 أحرف على الأقل)';
  end if;

  -- The trial ends at the end of the chosen day in the cafe's own timezone, the
  -- same way a subscription period does, so the cafe stops on the morning after.
  v_trial_end := (date_trunc('day', (now() at time zone v_tz) + make_interval(days => v_days)) - interval '1 second') at time zone v_tz;

  insert into public.tenants (name, phone, currency, locale, timezone, status, is_demo, created_by)
  values (v_name, v_phone, 'EGP', 'ar-EG', v_tz, 'trial'::public.tenant_status, false, v_actor)
  returning id into v_tenant;

  insert into public.branches (tenant_id, name, phone, is_main)
  values (v_tenant, 'الفرع الرئيسي', v_phone, true)
  returning id into v_branch;

  v_password := encode(extensions.gen_random_bytes(6), 'hex');

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000'::uuid, v_user, 'authenticated', 'authenticated', v_email,
    extensions.crypt(v_password, extensions.gen_salt('bf')),
    now(), now(), now(),
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    jsonb_build_object(
      'full_name', v_owner,
      'phone_login', v_phone,
      'account_type', 'cafe_owner',
      'email_verified', true,
      'created_by_platform', true
    ),
    '', '', '', ''
  );

  insert into auth.identities (id, user_id, provider, provider_id, identity_data, last_sign_in_at, created_at, updated_at)
  values (
    gen_random_uuid(), v_user, 'email', v_user::text,
    jsonb_build_object('sub', v_user::text, 'email', v_email, 'email_verified', true, 'phone_verified', false),
    now(), now(), now()
  );

  insert into public.memberships (tenant_id, user_id, role, branch_id, modules, is_active, invited_by)
  values (
    v_tenant, v_user, 'owner'::public.tenant_role, v_branch,
    array['dashboard','pos','products','recipes','cost','inventory','purchasing','suppliers','expenses','reports','employees','settings'],
    true, v_actor
  );

  v_sub := public.platform_admin_manage_subscription(
    v_tenant, 'trial'::public.tenant_status, 'trialing'::public.subscription_status,
    _plan_id, now(), v_trial_end, v_trial_end, null, v_days, v_reason
  );

  insert into public.audit_logs (tenant_id, actor_id, action, entity_type, entity_id, summary, details)
  values (
    v_tenant, v_actor, 'platform_admin.tenant_created', 'tenant', v_tenant,
    'إنشاء كافيه من مركز التحكم: ' || v_name,
    jsonb_build_object(
      'reason', v_reason,
      'tenant_name', v_name,
      'owner_name', v_owner,
      'owner_email', v_email,
      'owner_phone', v_phone,
      'plan', v_plan.name_ar,
      'trial_days', v_days,
      'trial_ends_at', v_trial_end,
      'owner_user_id', v_user,
      'subscription_id', v_sub
    )
  );

  return jsonb_build_object(
    'tenant_id', v_tenant,
    'tenant_name', v_name,
    'branch_id', v_branch,
    'owner_user_id', v_user,
    'owner_email', v_email,
    'owner_phone', v_phone,
    'password', v_password,
    'plan', v_plan.name_ar,
    'trial_days', v_days,
    'trial_ends_at', v_trial_end,
    'subscription_id', v_sub
  );
end;
$function$;

create or replace function public.platform_admin_create_cafe(
  _name text,
  _owner_name text,
  _owner_email text,
  _owner_phone text,
  _plan_id uuid,
  _trial_days integer,
  _reason text
) returns jsonb
language sql
security definer
set search_path = ''
as $function$
  select private.platform_admin_create_cafe(_name, _owner_name, _owner_email, _owner_phone, _plan_id, _trial_days, _reason)
$function$;

revoke all on function public.platform_admin_create_cafe(text, text, text, text, uuid, integer, text) from public, anon;
grant execute on function public.platform_admin_create_cafe(text, text, text, text, uuid, integer, text) to authenticated;
revoke all on function private.platform_admin_create_cafe(text, text, text, text, uuid, integer, text) from public, anon, authenticated;

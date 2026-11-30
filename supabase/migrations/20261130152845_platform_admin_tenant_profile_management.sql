create or replace function private.platform_admin_update_tenant_profile(
  _tenant_id uuid,
  _name text,
  _phone text,
  _city text,
  _currency text,
  _locale text,
  _timezone text,
  _target_food_cost_percent numeric,
  _vat_percent numeric,
  _prices_include_vat boolean,
  _reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_tenant public.tenants%rowtype;
  v_before jsonb;
  v_after jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح: تعديل بيانات الكافيهات لمالك المنصة فقط'
      using errcode = '42501';
  end if;

  if nullif(trim(_reason), '') is null or char_length(trim(_reason)) not between 5 and 1000 then
    raise exception 'سبب التعديل يجب أن يكون من 5 إلى 1000 حرف';
  end if;
  if nullif(trim(_name), '') is null or char_length(trim(_name)) > 120 then
    raise exception 'اسم الكافيه مطلوب وبحد أقصى 120 حرفًا';
  end if;
  if _phone is not null and char_length(trim(_phone)) > 40 then
    raise exception 'رقم الهاتف أطول من الحد المسموح';
  end if;
  if _city is not null and char_length(trim(_city)) > 100 then
    raise exception 'اسم المدينة أطول من الحد المسموح';
  end if;
  if _currency !~ '^[A-Z]{3}$' then
    raise exception 'رمز العملة يجب أن يتكون من 3 أحرف إنجليزية كبيرة';
  end if;
  if _locale not in ('ar','en') then
    raise exception 'اللغة غير مدعومة';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = _timezone) then
    raise exception 'المنطقة الزمنية غير معروفة';
  end if;
  if _target_food_cost_percent is null or _target_food_cost_percent not between 0 and 100 then
    raise exception 'نسبة تكلفة المواد يجب أن تكون بين 0 و100';
  end if;
  if _vat_percent is null or _vat_percent not between 0 and 100 then
    raise exception 'نسبة الضريبة يجب أن تكون بين 0 و100';
  end if;
  if _prices_include_vat is null then
    raise exception 'حدد هل الأسعار تشمل الضريبة';
  end if;

  select * into v_tenant
  from public.tenants
  where id = _tenant_id
  for update;

  if not found then
    raise exception 'الكافيه غير موجود';
  end if;

  v_before := jsonb_build_object(
    'name',v_tenant.name,'phone',v_tenant.phone,'city',v_tenant.city,
    'currency',v_tenant.currency,'locale',v_tenant.locale,'timezone',v_tenant.timezone,
    'target_food_cost_percent',v_tenant.target_food_cost_percent,
    'vat_percent',v_tenant.vat_percent,'prices_include_vat',v_tenant.prices_include_vat
  );

  update public.tenants
  set name = trim(_name),
      phone = nullif(trim(coalesce(_phone,'')), ''),
      city = nullif(trim(coalesce(_city,'')), ''),
      currency = _currency,
      locale = _locale,
      timezone = _timezone,
      target_food_cost_percent = _target_food_cost_percent,
      vat_percent = _vat_percent,
      prices_include_vat = _prices_include_vat,
      updated_at = now()
  where id = _tenant_id
  returning jsonb_build_object(
    'name',name,'phone',phone,'city',city,'currency',currency,'locale',locale,
    'timezone',timezone,'target_food_cost_percent',target_food_cost_percent,
    'vat_percent',vat_percent,'prices_include_vat',prices_include_vat
  ) into v_after;

  insert into public.audit_logs(
    tenant_id,actor_id,action,entity_type,entity_id,summary,details
  ) values (
    null,v_actor,'platform_admin.tenant_profile_updated','tenant',_tenant_id,
    'تعديل بيانات كافيه بواسطة إدارة المنصة',
    jsonb_build_object('tenant_id',_tenant_id,'reason',trim(_reason),'before',v_before,'after',v_after)
  );

  return _tenant_id;
end;
$function$;

revoke all on function private.platform_admin_update_tenant_profile(uuid,text,text,text,text,text,text,numeric,numeric,boolean,text) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.platform_admin_update_tenant_profile(uuid,text,text,text,text,text,text,numeric,numeric,boolean,text) to authenticated;

create or replace function public.platform_admin_update_tenant_profile(
  _tenant_id uuid,
  _name text,
  _phone text,
  _city text,
  _currency text,
  _locale text,
  _timezone text,
  _target_food_cost_percent numeric,
  _vat_percent numeric,
  _prices_include_vat boolean,
  _reason text
)
returns uuid
language sql
security invoker
set search_path = ''
as $function$
  select private.platform_admin_update_tenant_profile(
    _tenant_id,_name,_phone,_city,_currency,_locale,_timezone,
    _target_food_cost_percent,_vat_percent,_prices_include_vat,_reason
  );
$function$;

revoke all on function public.platform_admin_update_tenant_profile(uuid,text,text,text,text,text,text,numeric,numeric,boolean,text) from public, anon;
grant execute on function public.platform_admin_update_tenant_profile(uuid,text,text,text,text,text,text,numeric,numeric,boolean,text) to authenticated;

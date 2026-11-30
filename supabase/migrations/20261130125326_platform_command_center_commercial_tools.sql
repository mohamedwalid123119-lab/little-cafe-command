create table if not exists public.platform_feature_catalog (
  id uuid primary key default gen_random_uuid(),
  feature_key text not null unique check (feature_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  label_ar text not null check (char_length(trim(label_ar)) between 2 and 100),
  description text,
  category text not null default 'general',
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.platform_promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code = upper(trim(code)) and char_length(code) between 3 and 40),
  name text not null check (char_length(trim(name)) between 2 and 120),
  description text,
  discount_type text not null check (discount_type in ('percent','fixed')),
  discount_value numeric(12,2) not null check (discount_value > 0),
  starts_at timestamptz,
  ends_at timestamptz,
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  redemption_count integer not null default 0 check (redemption_count >= 0),
  plan_id uuid references public.subscription_plans(id) on delete set null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (discount_type <> 'percent' or discount_value <= 100)
);

create table if not exists public.platform_billing_records (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  amount_egp numeric(12,2) not null check (amount_egp >= 0),
  status text not null default 'pending' check (status in ('pending','paid','void','refunded')),
  payment_method text check (payment_method is null or payment_method in ('cash','bank_transfer','wallet','card','other')),
  reference text,
  description text,
  period_start timestamptz,
  period_end timestamptz,
  due_at timestamptz,
  paid_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (period_end is null or period_start is null or period_end > period_start),
  check ((status = 'paid' and paid_at is not null) or status <> 'paid')
);

create index if not exists platform_billing_records_tenant_created_idx on public.platform_billing_records(tenant_id, created_at desc);
create index if not exists platform_billing_records_status_due_idx on public.platform_billing_records(status, due_at);
create index if not exists platform_promotions_active_window_idx on public.platform_promotions(is_active, starts_at, ends_at);

alter table public.platform_feature_catalog enable row level security;
alter table public.platform_promotions enable row level security;
alter table public.platform_billing_records enable row level security;

drop policy if exists platform_admin_read_feature_catalog on public.platform_feature_catalog;
create policy platform_admin_read_feature_catalog on public.platform_feature_catalog
for select to authenticated using (public.has_role(auth.uid(), 'platform_admin'::public.app_role));

drop policy if exists platform_admin_read_promotions on public.platform_promotions;
create policy platform_admin_read_promotions on public.platform_promotions
for select to authenticated using (public.has_role(auth.uid(), 'platform_admin'::public.app_role));

drop policy if exists platform_admin_read_billing_records on public.platform_billing_records;
create policy platform_admin_read_billing_records on public.platform_billing_records
for select to authenticated using (public.has_role(auth.uid(), 'platform_admin'::public.app_role));

revoke all on public.platform_feature_catalog, public.platform_promotions, public.platform_billing_records from anon, authenticated;
grant select on public.platform_feature_catalog, public.platform_promotions, public.platform_billing_records to authenticated;

create or replace function public.platform_admin_upsert_feature(
  _feature_id uuid, _feature_key text, _label_ar text, _description text,
  _category text, _is_active boolean, _sort_order integer
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := auth.uid(); v_id uuid; v_before jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  if coalesce(length(trim(_feature_key)),0) < 2 or trim(_feature_key) !~ '^[a-z][a-z0-9_]{1,63}$'
     or coalesce(length(trim(_label_ar)),0) not between 2 and 100
     or coalesce(length(trim(_category)),0) not between 2 and 60 then
    raise exception 'بيانات الميزة غير صالحة';
  end if;
  if _feature_id is not null then
    select to_jsonb(f) into v_before from public.platform_feature_catalog f where f.id=_feature_id for update;
    if not found then raise exception 'الميزة غير موجودة'; end if;
  end if;
  insert into public.platform_feature_catalog(feature_key,label_ar,description,category,is_active,sort_order,updated_at)
  values(trim(_feature_key),trim(_label_ar),nullif(trim(_description),''),trim(_category),coalesce(_is_active,true),coalesce(_sort_order,0),now())
  on conflict (feature_key) do update set label_ar=excluded.label_ar, description=excluded.description,
    category=excluded.category, is_active=excluded.is_active, sort_order=excluded.sort_order, updated_at=now()
  returning id into v_id;
  if _feature_id is not null and v_id <> _feature_id then raise exception 'مفتاح الميزة مستخدم بالفعل'; end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  values(null,v_actor,case when _feature_id is null then 'feature.created' else 'feature.updated' end,
    'platform_feature',v_id,'تحديث كتالوج ميزات المنصة',
    jsonb_build_object('before',v_before,'after',(select to_jsonb(f) from public.platform_feature_catalog f where f.id=v_id)));
  return v_id;
end $$;

create or replace function public.platform_admin_upsert_promotion(
  _promotion_id uuid, _code text, _name text, _description text,
  _discount_type text, _discount_value numeric, _starts_at timestamptz,
  _ends_at timestamptz, _max_redemptions integer, _plan_id uuid, _is_active boolean
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := auth.uid(); v_id uuid; v_before jsonb;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode='42501';
  end if;
  if coalesce(length(trim(_code)),0) not between 3 and 40
    or coalesce(length(trim(_name)),0) not between 2 and 120
    or _discount_type not in ('percent','fixed') or _discount_value is null or _discount_value <= 0
    or (_discount_type='percent' and _discount_value>100)
    or (_starts_at is not null and _ends_at is not null and _ends_at<=_starts_at)
    or (_max_redemptions is not null and _max_redemptions<=0) then
    raise exception 'بيانات العرض غير صالحة';
  end if;
  if _promotion_id is not null then
    select to_jsonb(p) into v_before from public.platform_promotions p where p.id=_promotion_id for update;
    if not found then raise exception 'العرض غير موجود'; end if;
  end if;
  insert into public.platform_promotions(code,name,description,discount_type,discount_value,starts_at,ends_at,max_redemptions,plan_id,is_active,created_by,updated_at)
  values(upper(trim(_code)),trim(_name),nullif(trim(_description),''),_discount_type,_discount_value,_starts_at,_ends_at,_max_redemptions,_plan_id,coalesce(_is_active,true),v_actor,now())
  on conflict(code) do update set name=excluded.name,description=excluded.description,discount_type=excluded.discount_type,
    discount_value=excluded.discount_value,starts_at=excluded.starts_at,ends_at=excluded.ends_at,
    max_redemptions=excluded.max_redemptions,plan_id=excluded.plan_id,is_active=excluded.is_active,updated_at=now()
  returning id into v_id;
  if _promotion_id is not null and v_id<>_promotion_id then raise exception 'كود العرض مستخدم بالفعل'; end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  values(null,v_actor,case when _promotion_id is null then 'promotion.created' else 'promotion.updated' end,
    'platform_promotion',v_id,'إنشاء أو تعديل عرض ترويجي',
    jsonb_build_object('before',v_before,'after',(select to_jsonb(p) from public.platform_promotions p where p.id=v_id)));
  return v_id;
end $$;

create or replace function public.platform_admin_record_billing(
  _record_id uuid, _tenant_id uuid, _subscription_id uuid, _amount_egp numeric,
  _status text, _payment_method text, _reference text, _description text,
  _period_start timestamptz, _period_end timestamptz, _due_at timestamptz
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_actor uuid := auth.uid(); v_id uuid; v_number text; v_before jsonb; v_paid_at timestamptz;
begin
  if v_actor is null or not public.has_role(v_actor, 'platform_admin'::public.app_role) then
    raise exception 'غير مصرح' using errcode='42501';
  end if;
  if not exists(select 1 from public.tenants t where t.id=_tenant_id) then raise exception 'الكافيه غير موجود'; end if;
  if _amount_egp is null or _amount_egp<0 or _status not in ('pending','paid','void','refunded')
    or (_payment_method is not null and _payment_method not in ('cash','bank_transfer','wallet','card','other'))
    or (_period_start is not null and _period_end is not null and _period_end<=_period_start) then
    raise exception 'بيانات الفاتورة غير صالحة';
  end if;
  if _subscription_id is not null and not exists(select 1 from public.subscriptions s where s.id=_subscription_id and s.tenant_id=_tenant_id) then
    raise exception 'الاشتراك لا يتبع الكافيه المحدد';
  end if;
  if _record_id is not null then
    select to_jsonb(b) into v_before from public.platform_billing_records b where b.id=_record_id for update;
    if not found then raise exception 'سجل الفاتورة غير موجود'; end if;
  end if;
  v_number := 'CAFE-' || to_char(now() at time zone 'UTC','YYYYMMDD') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  v_paid_at := case when _status='paid' then now() else null end;
  if _record_id is null then
    insert into public.platform_billing_records(invoice_number,tenant_id,subscription_id,amount_egp,status,payment_method,reference,description,period_start,period_end,due_at,paid_at,created_by)
    values(v_number,_tenant_id,_subscription_id,_amount_egp,_status,_payment_method,nullif(trim(_reference),''),nullif(trim(_description),''),_period_start,_period_end,_due_at,v_paid_at,v_actor)
    returning id into v_id;
  else
    update public.platform_billing_records set tenant_id=_tenant_id,subscription_id=_subscription_id,amount_egp=_amount_egp,status=_status,
      payment_method=_payment_method,reference=nullif(trim(_reference),''),description=nullif(trim(_description),''),period_start=_period_start,
      period_end=_period_end,due_at=_due_at,paid_at=case when _status='paid' then coalesce(paid_at,now()) else null end,updated_at=now()
    where id=_record_id returning id into v_id;
  end if;
  insert into public.audit_logs(tenant_id,actor_id,action,entity_type,entity_id,summary,details)
  values(null,v_actor,case when _record_id is null then 'billing_record.created' else 'billing_record.updated' end,
    'platform_billing_record',v_id,'تسجيل أو تعديل فاتورة اشتراك',
    jsonb_build_object('before',v_before,'after',(select to_jsonb(b) from public.platform_billing_records b where b.id=v_id)));
  return v_id;
end $$;

revoke all on function public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) from public, anon;
revoke all on function public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) from public, anon;
revoke all on function public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz) from public, anon;
grant execute on function public.platform_admin_upsert_feature(uuid,text,text,text,text,boolean,integer) to authenticated;
grant execute on function public.platform_admin_upsert_promotion(uuid,text,text,text,text,numeric,timestamptz,timestamptz,integer,uuid,boolean) to authenticated;
grant execute on function public.platform_admin_record_billing(uuid,uuid,uuid,numeric,text,text,text,text,timestamptz,timestamptz,timestamptz) to authenticated;

insert into public.platform_feature_catalog(feature_key,label_ar,description,category,sort_order)
values
('dashboard','لوحة التحكم','الوصول إلى لوحة المؤشرات الرئيسية','core',10),
('pos','نقطة البيع','إنشاء وإدارة الطلبات والمدفوعات داخل الكافيه','sales',20),
('products','المنتجات','إدارة المنتجات والقوائم والأسعار','catalog',30),
('recipes','الوصفات','إدارة الوصفات ومكوناتها','operations',40),
('cost','التكلفة','حساب تكلفة الوصفات وهوامش المساهمة','finance',50),
('inventory','المخزون','إدارة المخزون وحركاته','operations',60),
('purchasing','المشتريات','إدارة فواتير الشراء والاستلام','operations',70),
('suppliers','الموردين','إدارة الموردين','operations',80),
('expenses','المصروفات','تسجيل ومتابعة المصروفات','finance',90),
('reports','التقارير','تقارير المبيعات والتشغيل','analytics',100),
('employees','الموظفين','إدارة الموظفين والصلاحيات','management',110),
('settings','الإعدادات','إعدادات الكافيه','management',120),
('multi_branch','تعدد الفروع','إدارة أكثر من فرع','scale',130),
('qr_menu','قائمة QR','قائمة رقمية عبر رمز QR','digital',140),
('advanced_analytics','تحليلات متقدمة','تحليلات ومؤشرات تفصيلية','analytics',150)
on conflict(feature_key) do nothing;

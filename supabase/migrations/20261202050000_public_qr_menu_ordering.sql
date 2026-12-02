begin;

alter table public.categories add column if not exists name_en text;
alter table public.products add column if not exists name_en text;
alter table public.products add column if not exists description_en text;
alter table public.product_variants add column if not exists name_en text;

create table if not exists public.public_menu_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  branch_id uuid not null,
  token uuid not null default gen_random_uuid() unique,
  table_label text not null,
  is_active boolean not null default true,
  last_order_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint public_menu_tokens_table_label_check
    check (char_length(trim(table_label)) between 1 and 80),
  constraint public_menu_tokens_branch_tenant_fkey
    foreign key (branch_id, tenant_id)
    references public.branches(id, tenant_id)
    on delete cascade
);

create index if not exists idx_public_menu_tokens_tenant_created
  on public.public_menu_tokens (tenant_id, created_at desc);

create index if not exists idx_public_menu_tokens_branch_active
  on public.public_menu_tokens (tenant_id, branch_id, is_active);

create unique index if not exists uq_public_menu_tokens_one_table
  on public.public_menu_tokens (tenant_id, branch_id, lower(btrim(table_label)));

alter table public.public_menu_tokens enable row level security;
revoke all on table public.public_menu_tokens from public, anon, authenticated;

create or replace function private.public_menu_feature_enabled(_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    public.tenant_is_writable(_tenant)
    and exists (
      select 1
      from public.subscriptions s
      left join public.subscription_plans p on p.id = s.plan_id
      where s.tenant_id = _tenant
        and s.id = (
          select s2.id from public.subscriptions s2
          where s2.tenant_id = _tenant
          order by s2.created_at desc
          limit 1
        )
        and coalesce(s.plan_snapshot -> 'features', p.features, '{}'::jsonb) ->> 'qr_menu' = 'true'
    );
$function$;

revoke all on function private.public_menu_feature_enabled(uuid)
from public, anon, authenticated;

create or replace function public.create_public_menu_token(
  _tenant uuid,
  _branch uuid,
  _table_label text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_token public.public_menu_tokens%rowtype;
begin
  if v_uid is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not public.can_write(_tenant, 'settings') then
    raise exception 'ليس لديك صلاحية إدارة روابط المنيو';
  end if;

  if not private.public_menu_feature_enabled(_tenant) then
    raise exception 'ميزة منيو QR غير متاحة في اشتراك الكافيه الحالي';
  end if;

  if _table_label is null or char_length(trim(_table_label)) not between 1 and 80 then
    raise exception 'اكتب رقم أو اسم الترابيزة بشكل صحيح';
  end if;

  if not exists (
    select 1 from public.branches b
    where b.id = _branch
      and b.tenant_id = _tenant
      and b.is_active
  ) then
    raise exception 'الفرع غير موجود أو غير نشط';
  end if;

  if exists (
    select 1 from public.public_menu_tokens mt
    where mt.tenant_id = _tenant
      and mt.branch_id = _branch
      and lower(btrim(mt.table_label)) = lower(btrim(_table_label))
  ) then
    raise exception 'يوجد رابط QR مسجل لهذه الترابيزة بالفعل. استخدم الرابط الموجود أو أعد تفعيله';
  end if;

  insert into public.public_menu_tokens (
    tenant_id, branch_id, table_label, created_by
  )
  values (
    _tenant, _branch, trim(_table_label), v_uid
  )
  returning * into v_token;

  return jsonb_build_object(
    'id', v_token.id,
    'token', v_token.token,
    'tenant_id', v_token.tenant_id,
    'branch_id', v_token.branch_id,
    'table_label', v_token.table_label,
    'is_active', v_token.is_active,
    'created_at', v_token.created_at
  );
end;
$function$;

revoke execute on function public.create_public_menu_token(uuid, uuid, text)
from public, anon;
grant execute on function public.create_public_menu_token(uuid, uuid, text)
to authenticated;

create or replace function public.list_public_menu_tokens(_tenant uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result jsonb;
begin
  if auth.uid() is null or not public.can_write(_tenant, 'settings') then
    raise exception 'ليس لديك صلاحية عرض روابط المنيو';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'token', t.token,
        'branch_id', t.branch_id,
        'branch_name', b.name,
        'table_label', t.table_label,
        'is_active', t.is_active,
        'created_at', t.created_at,
        'last_order_at', t.last_order_at
      )
      order by t.created_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.public_menu_tokens t
  join public.branches b
    on b.id = t.branch_id
   and b.tenant_id = t.tenant_id
  where t.tenant_id = _tenant;

  return v_result;
end;
$function$;

revoke execute on function public.list_public_menu_tokens(uuid)
from public, anon;
grant execute on function public.list_public_menu_tokens(uuid)
to authenticated;

create or replace function public.set_public_menu_token_active(
  _token_id uuid,
  _is_active boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tenant uuid;
begin
  select tenant_id
  into v_tenant
  from public.public_menu_tokens
  where id = _token_id
  for update;

  if not found then
    raise exception 'رابط المنيو غير موجود';
  end if;

  if auth.uid() is null or not public.can_write(v_tenant, 'settings') then
    raise exception 'ليس لديك صلاحية تعديل رابط المنيو';
  end if;

  update public.public_menu_tokens
  set is_active = coalesce(_is_active, false),
      updated_at = now()
  where id = _token_id;

  return coalesce(_is_active, false);
end;
$function$;

revoke execute on function public.set_public_menu_token_active(uuid, boolean)
from public, anon;
grant execute on function public.set_public_menu_token_active(uuid, boolean)
to authenticated;

create or replace function public.get_public_menu(_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_tenant uuid;
  v_branch uuid;
  v_table_label text;
  v_tenant_name text;
  v_branch_name text;
  v_currency text;
  v_result jsonb;
begin
  select
    mt.tenant_id,
    mt.branch_id,
    mt.table_label,
    t.name,
    b.name,
    t.currency
  into
    v_tenant,
    v_branch,
    v_table_label,
    v_tenant_name,
    v_branch_name,
    v_currency
  from public.public_menu_tokens mt
  join public.tenants t on t.id = mt.tenant_id
  join public.branches b on b.id = mt.branch_id and b.tenant_id = mt.tenant_id
  where mt.token = _token
    and mt.is_active
    and b.is_active;

  if not found then
    raise exception 'رابط المنيو غير متاح';
  end if;

  if not private.public_menu_feature_enabled(v_tenant) then
    raise exception 'منيو هذا الكافيه غير متاح حاليًا';
  end if;

  select jsonb_build_object(
    'tenant_name', v_tenant_name,
    'branch_name', v_branch_name,
    'currency', v_currency,
    'table_label', v_table_label,
    'categories', (
      select coalesce(
        jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order, c.name),
        '[]'::jsonb
      )
      from public.categories c
      where c.tenant_id = v_tenant
        and c.is_active
        and c.deleted_at is null
    ),
    'products', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'id', p.id,
            'name', p.name,
            'name_en', p.name_en,
            'description', p.description,
            'description_en', p.description_en,
            'image_path', p.image_path,
            'category_id', p.category_id,
            'category_name', c.name,
            'category_name_en', c.name_en,
            'variants', (
              select coalesce(
                jsonb_agg(
                  jsonb_build_object(
                    'id', v.id,
                    'name', v.name,
                    'name_en', v.name_en,
                    'temperature', v.temperature::text,
                    'price', v.selling_price
                  )
                  order by v.sort_order, v.name
                ),
                '[]'::jsonb
              )
              from public.product_variants v
              where v.tenant_id = v_tenant
                and v.product_id = p.id
                and v.is_active
            )
          )
          order by p.sort_order, p.name
        ),
        '[]'::jsonb
      )
      from public.products p
      left join public.categories c
        on c.id = p.category_id
       and c.tenant_id = p.tenant_id
      where p.tenant_id = v_tenant
        and p.is_active
        and p.deleted_at is null
        and (p.category_id is null or (c.is_active and c.deleted_at is null))
        and exists (
          select 1 from public.product_variants v
          where v.tenant_id = v_tenant
            and v.product_id = p.id
            and v.is_active
        )
    )
  )
  into v_result;

  return v_result;
end;
$function$;

revoke execute on function public.get_public_menu(uuid)
from public;
grant execute on function public.get_public_menu(uuid)
to anon, authenticated;

create or replace function public.submit_public_menu_order(
  _token uuid,
  _items jsonb,
  _notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_token_id uuid;
  v_tenant uuid;
  v_branch uuid;
  v_table_label text;
  v_tenant_name text;
  v_currency text;
  v_vat_percent numeric;
  v_prices_include_vat boolean;
  v_session uuid;
  v_order uuid;
  v_order_number bigint;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_tax numeric := 0;
  v_total numeric := 0;
  v_line_total numeric;
  v_product_id uuid;
  v_variant_id uuid;
  v_product_name text;
  v_variant_name text;
  v_price numeric;
  v_unit_cost numeric;
  v_quantity numeric;
  v_item_notes text;
  v_items jsonb := '[]'::jsonb;
  v_item record;
begin
  if _items is null or jsonb_typeof(_items) <> 'array'
     or jsonb_array_length(_items) = 0
     or jsonb_array_length(_items) > 50 then
    raise exception 'السلة فارغة أو تحتوي على عدد أصناف غير مسموح به';
  end if;

  select
    mt.id,
    mt.tenant_id,
    mt.branch_id,
    mt.table_label,
    t.name,
    t.currency,
    t.vat_percent,
    t.prices_include_vat
  into
    v_token_id,
    v_tenant,
    v_branch,
    v_table_label,
    v_tenant_name,
    v_currency,
    v_vat_percent,
    v_prices_include_vat
  from public.public_menu_tokens mt
  join public.tenants t on t.id = mt.tenant_id
  join public.branches b on b.id = mt.branch_id and b.tenant_id = mt.tenant_id
  where mt.token = _token
    and mt.is_active
    and b.is_active
  for update of mt;

  if not found then
    raise exception 'رابط الطلب غير متاح';
  end if;

  if not private.public_menu_feature_enabled(v_tenant) then
    raise exception 'الطلب الإلكتروني غير متاح حاليًا لهذا الكافيه';
  end if;

  if exists (
    select 1 from public.public_menu_tokens mt
    where mt.id = v_token_id
      and mt.last_order_at > now() - interval '2 seconds'
  ) then
    raise exception 'انتظر لحظات قبل إرسال طلب آخر';
  end if;

  select cs.id
  into v_session
  from public.cash_sessions cs
  where cs.tenant_id = v_tenant
    and cs.branch_id = v_branch
    and cs.status = 'open'
  order by cs.opened_at desc
  limit 1;

  if v_session is null then
    raise exception 'الكاشير غير متاح حاليًا. حاول مرة أخرى بعد فتح الوردية';
  end if;

  for v_item in
    select *
    from jsonb_to_recordset(_items)
      as x(variant_id uuid, quantity numeric, notes text)
  loop
    if v_item.variant_id is null
       or v_item.quantity is null
       or v_item.quantity <= 0
       or v_item.quantity > 50 then
      raise exception 'صنف أو كمية غير صحيحة';
    end if;

    select
      v.id,
      v.product_id,
      v.name,
      v.selling_price,
      coalesce(r.cost_per_portion, 0),
      p.name
    into
      v_variant_id,
      v_product_id,
      v_variant_name,
      v_price,
      v_unit_cost,
      v_product_name
    from public.product_variants v
    join public.products p
      on p.id = v.product_id
     and p.tenant_id = v.tenant_id
    left join public.categories c
      on c.id = p.category_id
     and c.tenant_id = p.tenant_id
    left join public.recipes r
      on r.id = v.recipe_id
    where v.id = v_item.variant_id
      and v.tenant_id = v_tenant
      and v.is_active
      and p.is_active
      and p.deleted_at is null
      and (p.category_id is null or (c.is_active and c.deleted_at is null));

    if not found then
      raise exception 'أحد المنتجات لم يعد متاحًا';
    end if;

    v_quantity := v_item.quantity;
    v_item_notes := nullif(left(trim(coalesce(v_item.notes, '')), 250), '');
    v_line_total := round(v_quantity * v_price, 2);
    v_subtotal := v_subtotal + v_line_total;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'product_id', v_product_id,
      'variant_id', v_variant_id,
      'product_name', left(
        v_product_name ||
        case
          when v_variant_name is not null
            and v_variant_name <> ''
            and v_variant_name <> v_product_name
          then ' - ' || v_variant_name
          else ''
        end,
        200
      ),
      'quantity', v_quantity,
      'unit_price', v_price,
      'unit_cost', v_unit_cost,
      'notes', v_item_notes
    ));
  end loop;

  if v_prices_include_vat then
    v_total := v_subtotal;
    v_tax := round(v_total - v_total / (1 + v_vat_percent / 100), 2);
  else
    v_tax := round(v_subtotal * v_vat_percent / 100, 2);
    v_total := v_subtotal + v_tax;
  end if;

  insert into public.orders (
    tenant_id,
    branch_id,
    cash_session_id,
    order_type,
    status,
    subtotal,
    discount,
    tax,
    total,
    payment_method,
    notes,
    created_by,
    payment_status,
    table_label,
    barista_status,
    sent_to_barista_at
  )
  values (
    v_tenant,
    v_branch,
    v_session,
    'dine_in',
    'pending',
    v_subtotal,
    v_discount,
    v_tax,
    v_total,
    null,
    nullif(left(trim(coalesce(_notes, '')), 500), ''),
    null,
    'unpaid',
    v_table_label,
    'sent',
    now()
  )
  returning id, order_number
  into v_order, v_order_number;

  insert into public.order_items (
    tenant_id,
    order_id,
    product_id,
    variant_id,
    product_name,
    quantity,
    unit_price,
    unit_cost,
    notes
  )
  select
    v_tenant,
    v_order,
    x.product_id,
    x.variant_id,
    x.product_name,
    x.quantity,
    x.unit_price,
    x.unit_cost,
    x.notes
  from jsonb_to_recordset(v_items)
    as x(
      product_id uuid,
      variant_id uuid,
      product_name text,
      quantity numeric,
      unit_price numeric,
      unit_cost numeric,
      notes text
    );

  update public.public_menu_tokens
  set last_order_at = now(),
      updated_at = now()
  where id = v_token_id;

  return jsonb_build_object(
    'order_id', v_order,
    'order_number', v_order_number,
    'total', v_total,
    'currency', v_currency,
    'table_label', v_table_label
  );
end;
$function$;

revoke execute on function public.submit_public_menu_order(uuid, jsonb, text)
from public;
grant execute on function public.submit_public_menu_order(uuid, jsonb, text)
to anon, authenticated;

commit;

-- Products catalog defaults and safe catalog deletion.
-- New non-demo tenants receive the starter catalog automatically.
alter table public.categories add column if not exists deleted_at timestamptz;
alter table public.products add column if not exists deleted_at timestamptz;

create index if not exists categories_live_tenant_sort_idx
  on public.categories (tenant_id, sort_order, name) where deleted_at is null;
create index if not exists products_live_tenant_sort_idx
  on public.products (tenant_id, sort_order, name) where deleted_at is null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = false,
  file_size_limit = 5242880,
  allowed_mime_types = array['image/jpeg','image/png','image/webp'];

drop policy if exists "tenant members read product images" on storage.objects;
create policy "tenant members read product images"
on storage.objects for select to authenticated
using (
  bucket_id = 'product-images'
  and public.is_tenant_member(((storage.foldername(name))[1])::uuid)
);

drop policy if exists "products module upload product images" on storage.objects;
create policy "products module upload product images"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-images'
  and public.can_write(((storage.foldername(name))[1])::uuid, 'products')
);

drop policy if exists "products module update product images" on storage.objects;
create policy "products module update product images"
on storage.objects for update to authenticated
using (
  bucket_id = 'product-images'
  and public.can_write(((storage.foldername(name))[1])::uuid, 'products')
)
with check (
  bucket_id = 'product-images'
  and public.can_write(((storage.foldername(name))[1])::uuid, 'products')
);

drop policy if exists "products module delete product images" on storage.objects;
create policy "products module delete product images"
on storage.objects for delete to authenticated
using (
  bucket_id = 'product-images'
  and public.can_write(((storage.foldername(name))[1])::uuid, 'products')
);

create or replace function public.seed_default_products_catalog(_tenant uuid)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_group jsonb;
  v_product jsonb;
  v_category uuid;
  v_product_id uuid;
  v_order integer := 0;
  v_product_order integer;
  v_price numeric(12,2);
  v_catalog jsonb := '[["قهوة ساخنة",["إسبريسو","دبل إسبريسو","ريستريتو","لونجو","أمريكانو","لونج بلاك","ماكياتو","كون بانا","كابتشينو","لاتيه","كورتادو","فلات وايت","موكا","وايت موكا","سبانيش لاتيه ساخن","كاراميل لاتيه","فانيليا لاتيه","بندق لاتيه","قهوة تركي","قهوة تركي فرنساوي","قهوة بندق","V60","فرنش برس"]],["قهوة باردة",["آيس أمريكانو","آيس لاتيه","آيس كابتشينو","كولد برو","آيس سبانيش لاتيه","آيس كاراميل لاتيه","آيس بندق لاتيه","آيس فانيليا لاتيه","آيس موكا","آيس وايت موكا","آيس شوكولاتة لاتيه","آيس بستاشيو لاتيه","آيس وايت شوكليت موكا","آيس كراميل ماكياتو","آيس كوكونت لاتيه","آيس أوريو لاتيه","آيس لوتس لاتيه"]],["عصاير فريش",["مانجو","برتقال","فراولة","جوافة","ليمون","ليمون نعناع","بطيخ","كنتالوب","رمان","كيوي","خوخ","موز","كركديه بارد"]],["سموزي",["سموزي مانجو","سموزي فراولة","سموزي بطيخ","سموزي موز","سموزي كيوي","سموزي أناناس","سموزي توت","سموزي خوخ","سموزي رمان","سموزي أفوكادو","سموزي ميكس بيري"]],["فرابيه",["فرابيه موكا","فرابيه كراميل","فرابيه وايت موكا","فرابيه فانيليا","فرابيه سبانيش لاتيه","فرابيه إسبريسو","فرابيه أوريو","فرابيه شوكولاتة"]],["بوبا",["ماتشا بوبا","سبانيش ميلك تي بوبا","فراولة بوبا","مانجو بوبا","باشن فروت بوبا","بلو بيري بوبا","ليتشي بوبا","خوخ بوبا","أناناس بوبا","رمان بوبا","تفاح أخضر بوبا"]],["موخيتو",["موخيتو كلاسيك","موخيتو بلو بيري","موخيتو راسبيري","موخيتو فراولة","موخيتو مانجو","موخيتو باشن فروت","موخيتو خوخ","موخيتو ليمون نعناع","موخيتو ليمون","موخيتو بطيخ","موخيتو كيوي","موخيتو رمان"]],["ميلك شيك",["ميلك شيك فراولة","ميلك شيك مانجو","ميلك شيك خوخ","ميلك شيك توت","ميلك شيك أفوكادو","ميلك شيك كيوي","ميلك شيك شوكولاتة","ميلك شيك نوتيلا","ميلك شيك أوريو","ميلك شيك كيت كات","ميلك شيك سنيكرز","ميلك شيك وايت شوكليت","ميلك شيك لوتس","ميلك شيك كراميل","ميلك شيك بندق","ميلك شيك فانيليا","ميلك شيك بستاشيو","ميلك شيك كوكيز"]],["حلويات",["تشيز كيك","براونيز","شوكولاتة كيك","سان سباستيان","بلاك فورست","مولتن كيك","وافل شوكولاتة","وافل نوتيلا","وافل لوتس","وافل أوريو","بان كيك كلاسيك","بان كيك لوتس","بان كيك نوتيلا"]],["شاي ومشروبات ساخنة",["شاي أحمر","شاي أخضر","شاي حليب","ينسون","نعناع","قرفة","كركديه ساخن","زنجبيل","قرفة بالزنجبيل","ليمون ساخن","خلطة أعشاب","سحلب","هوت شوكليت","قرفة بالحليب","هوت سيدر"]],["سوفت درينك",["بيبسي","شويبس جولد","مياه معدنية صغيرة"]],["آيس كريم",["فانيليا","شوكولاتة","مانجو","فراولة","مانجو وفانيليا","بلوبيري","كراميل","توت","بستاشيو","لوتس","أوريو","سكوب آيس كريم","دبل سكوب","تريبل سكوب","آيس كريم صنداي"]],["إضافات",["إسبريسو شوت إضافي","حليب إضافي","صوص شوكولاتة","آيس كريم سكوب"]],["كوكتيلات",["كوكتيل فواكه","فلوريدا","بيناكولادا","فروت سلات"]]]'::jsonb;
begin
  if not exists (select 1 from public.tenants where id = _tenant and is_demo = false) then
    return;
  end if;

  for v_group in select value from jsonb_array_elements(v_catalog)
  loop
    v_order := v_order + 1;
    insert into public.categories (tenant_id, name, sort_order, is_active)
    values (_tenant, v_group->>0, v_order, true)
    on conflict (tenant_id, name) do update
      set deleted_at = null, is_active = true
    returning id into v_category;

    v_product_order := 0;
    for v_product in select value from jsonb_array_elements(v_group->1)
    loop
      v_product_order := v_product_order + 1;
      select id into v_product_id
      from public.products
      where tenant_id = _tenant
        and category_id = v_category
        and name = v_product#>>'{}'
      order by deleted_at nulls first
      limit 1;

      if v_product_id is null then
        insert into public.products
          (tenant_id, category_id, name, is_active, sort_order)
        values
          (_tenant, v_category, v_product#>>'{}', true, v_product_order)
        returning id into v_product_id;
      else
        update public.products
        set deleted_at = null, is_active = true
        where id = v_product_id and tenant_id = _tenant;
      end if;

      v_price := case v_group->>0
        when 'قهوة ساخنة' then
          case
            when v_product#>>'{}' in ('إسبريسو','ريستريتو','لونجو') then 60
            when v_product#>>'{}' = 'دبل إسبريسو' then 80
            when v_product#>>'{}' in ('أمريكانو','لونج بلاك') then 75
            when v_product#>>'{}' in ('ماكياتو','كون بانا') then 75
            when v_product#>>'{}' in ('كابتشينو','لاتيه','كورتادو') then 95
            when v_product#>>'{}' = 'فلات وايت' then 100
            when v_product#>>'{}' in ('موكا','وايت موكا') then 105
            when v_product#>>'{}' like '%لاتيه%' then 110
            when v_product#>>'{}' like '%تركي%' then 55
            when v_product#>>'{}' = 'قهوة بندق' then 75
            when v_product#>>'{}' in ('V60','فرنش برس') then 130
            else 90
          end
        when 'قهوة باردة' then
          case
            when v_product#>>'{}' = 'آيس أمريكانو' then 80
            when v_product#>>'{}' in ('آيس لاتيه','آيس كابتشينو','كولد برو') then 95
            when v_product#>>'{}' like '%بستاشيو%' then 140
            when v_product#>>'{}' like '%لوتس%' or v_product#>>'{}' like '%أوريو%' then 130
            else 115
          end
        when 'عصاير فريش' then
          case when v_product#>>'{}' in ('كيوي','رمان','خوخ') then 95
               when v_product#>>'{}' in ('مانجو','فراولة') then 90 else 75 end
        when 'سموزي' then
          case when v_product#>>'{}' like '%أفوكادو%' or v_product#>>'{}' like '%بيري%' then 120 else 100 end
        when 'فرابيه' then 110
        when 'بوبا' then 120
        when 'موخيتو' then
          case when v_product#>>'{}' like '%باشن%' or v_product#>>'{}' like '%بلو بيري%' or v_product#>>'{}' like '%راسبيري%' then 110 else 95 end
        when 'ميلك شيك' then
          case when v_product#>>'{}' like '%بستاشيو%' or v_product#>>'{}' like '%لوتس%' or v_product#>>'{}' like '%سنيكرز%' or v_product#>>'{}' like '%كيت كات%' then 135 else 115 end
        when 'حلويات' then
          case when v_product#>>'{}' like 'وافل%' then 145
               when v_product#>>'{}' like 'بان كيك%' then 130
               when v_product#>>'{}' in ('سان سباستيان','مولتن كيك') then 140
               else 120 end
        when 'شاي ومشروبات ساخنة' then
          case when v_product#>>'{}' in ('شاي حليب','سحلب','هوت شوكليت','قرفة بالحليب') then 75
               when v_product#>>'{}' = 'هوت سيدر' then 80
               else 45 end
        when 'سوفت درينك' then
          case when v_product#>>'{}' = 'مياه معدنية صغيرة' then 25 else 35 end
        when 'آيس كريم' then
          case when v_product#>>'{}' = 'سكوب آيس كريم' then 55
               when v_product#>>'{}' = 'دبل سكوب' then 95
               when v_product#>>'{}' = 'تريبل سكوب' then 130
               when v_product#>>'{}' = 'آيس كريم صنداي' then 120
               else 60 end
        when 'إضافات' then
          case when v_product#>>'{}' = 'إسبريسو شوت إضافي' then 45
               when v_product#>>'{}' = 'حليب إضافي' then 20
               when v_product#>>'{}' = 'صوص شوكولاتة' then 25
               else 40 end
        when 'كوكتيلات' then
          case when v_product#>>'{}' in ('فلوريدا','بيناكولادا') then 125 else 115 end
        else 85
      end;

      insert into public.product_variants
        (tenant_id, product_id, name, temperature, selling_price, is_default, is_active, sort_order)
      select _tenant, v_product_id, 'عادي', 'none', v_price, true, true, 0
      where not exists (
        select 1 from public.product_variants
        where tenant_id = _tenant and product_id = v_product_id and is_default = true
      );
    end loop;
  end loop;
end
$function$;

revoke all on function public.seed_default_products_catalog(uuid) from public, anon, authenticated;
grant execute on function public.seed_default_products_catalog(uuid) to service_role;

create or replace function public.seed_catalog_after_tenant_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if coalesce(new.is_demo, false) = false then
    perform public.seed_default_products_catalog(new.id);
  end if;
  return new;
end
$function$;

drop trigger if exists trg_seed_catalog_after_tenant_insert on public.tenants;
create trigger trg_seed_catalog_after_tenant_insert
after insert on public.tenants
for each row execute function public.seed_catalog_after_tenant_insert();

-- Catalog deletion is final from the operational UI, while historical order
-- references and snapshots remain intact. Related catalog rows are hidden,
-- not physically cascaded into transaction history.
create or replace function public.delete_catalog_product(_product uuid)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant
  from public.products
  where id = _product and deleted_at is null
  for update;

  if v_tenant is null or not public.can_write(v_tenant, 'products') then
    raise exception 'المنتج غير موجود أو ليس لديك صلاحية حذفه';
  end if;

  update public.products
  set deleted_at = now(), is_active = false
  where id = _product and tenant_id = v_tenant;

  update public.product_variants
  set is_active = false
  where product_id = _product and tenant_id = v_tenant;
end
$function$;

create or replace function public.delete_catalog_category(_category uuid)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant
  from public.categories
  where id = _category and deleted_at is null
  for update;

  if v_tenant is null or not public.can_write(v_tenant, 'products') then
    raise exception 'القسم غير موجود أو ليس لديك صلاحية حذفه';
  end if;

  update public.products
  set deleted_at = now(), is_active = false
  where category_id = _category and tenant_id = v_tenant and deleted_at is null;

  update public.product_variants
  set is_active = false
  where tenant_id = v_tenant
    and product_id in (select id from public.products where category_id = _category and tenant_id = v_tenant);

  update public.categories
  set deleted_at = now(), is_active = false
  where id = _category and tenant_id = v_tenant;
end
$function$;

revoke all on function public.delete_catalog_product(uuid) from public, anon;
revoke all on function public.delete_catalog_category(uuid) from public, anon;
grant execute on function public.delete_catalog_product(uuid) to authenticated;
grant execute on function public.delete_catalog_category(uuid) to authenticated;

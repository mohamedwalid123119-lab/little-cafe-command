CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS storage;

DO $role$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $role$;
DO $role$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $role$;
DO $role$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $role$;

DO $$ BEGIN
  CREATE TYPE public.tenant_role AS ENUM ('owner','manager','cashier','barista','captain','inventory_manager');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION storage.foldername(name text)
RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1)-1]
$$;

CREATE TABLE public.tenants (id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active');
CREATE TABLE public.branches (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  UNIQUE (id, tenant_id)
);
CREATE TABLE public.suppliers (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  name text NOT NULL,
  UNIQUE (id, tenant_id)
);
CREATE TABLE public.memberships (
  tenant_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role public.tenant_role NOT NULL,
  modules text[],
  is_active boolean NOT NULL DEFAULT true,
  branch_id uuid,
  UNIQUE (tenant_id, user_id)
);
CREATE OR REPLACE FUNCTION public.has_module(_tenant uuid, _module text)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.can_write(_tenant uuid, _module text)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE OR REPLACE FUNCTION public.audit_row()
RETURNS trigger LANGUAGE plpgsql AS $audit$
BEGIN
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $audit$;

CREATE TABLE public.units (
  code text PRIMARY KEY,
  name_ar text,
  dimension text NOT NULL,
  factor_to_base numeric NOT NULL,
  sort_order integer
);
INSERT INTO public.units (code, name_ar, dimension, factor_to_base, sort_order) VALUES
  ('g','جرام','mass',1,1), ('kg','كيلو','mass',1000,2),
  ('ml','مللي','volume',1,3), ('l','لتر','volume',1000,4),
  ('pcs','قطعة','count',1,5), ('dozen','دستة','count',12,6);

CREATE TABLE public.ingredients (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  cost_per_base_unit numeric(14,4) NOT NULL DEFAULT 0,
  purchase_unit text NOT NULL DEFAULT 'g',
  purchase_quantity numeric(14,4) NOT NULL DEFAULT 1,
  purchase_price numeric(14,4) NOT NULL DEFAULT 0,
  base_unit text NOT NULL DEFAULT 'g',
  UNIQUE (id, tenant_id)
);
CREATE TABLE public.cash_sessions (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'open',
  opened_at timestamptz NOT NULL DEFAULT now(),
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  UNIQUE (id, branch_id, tenant_id),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id)
);
CREATE TABLE public.cash_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  cash_session_id uuid NOT NULL REFERENCES public.cash_sessions(id),
  movement_type text NOT NULL,
  amount numeric(12,2) NOT NULL,
  reason text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL,
  supplier_id uuid,
  reference_number text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','received','cancelled')),
  total_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  invoice_date date NOT NULL DEFAULT CURRENT_DATE,
  subtotal_amount numeric(14,2) NOT NULL DEFAULT 0,
  discount_amount numeric(14,2) NOT NULL DEFAULT 0,
  tax_amount numeric(14,2) NOT NULL DEFAULT 0,
  paid_amount numeric(14,2) NOT NULL DEFAULT 0,
  supplier_credit_amount numeric(14,2) NOT NULL DEFAULT 0,
  cancellation_reason text,
  notes text,
  received_at timestamptz,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (supplier_id, tenant_id) REFERENCES public.suppliers(id, tenant_id)
);
CREATE TABLE public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  purchase_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(12,4) NOT NULL CHECK (unit_cost >= 0),
  line_total numeric(14,2) GENERATED ALWAYS AS (round(quantity * unit_cost, 2)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (purchase_id, tenant_id) REFERENCES public.purchases(id, tenant_id),
  FOREIGN KEY (ingredient_id, tenant_id) REFERENCES public.ingredients(id, tenant_id)
);
CREATE TABLE public.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  movement_type text NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(12,4) NOT NULL DEFAULT 0,
  reference_id uuid,
  notes text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id),
  FOREIGN KEY (ingredient_id, tenant_id) REFERENCES public.ingredients(id, tenant_id)
);
CREATE VIEW public.v_ingredient_stock AS
SELECT tenant_id, branch_id, ingredient_id, sum(quantity) AS quantity
FROM public.inventory_movements
GROUP BY tenant_id, branch_id, ingredient_id;

CREATE TABLE public.inventory_cost_layers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  source_movement_id uuid NOT NULL UNIQUE,
  received_at timestamptz NOT NULL,
  original_quantity numeric(14,3) NOT NULL,
  remaining_quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4) NOT NULL
);
CREATE OR REPLACE FUNCTION public.consume_inventory_cost_layers()
RETURNS trigger LANGUAGE plpgsql AS $consume$ BEGIN RETURN NEW; END $consume$;
CREATE TRIGGER trg_consume_inventory_cost_layers
AFTER INSERT ON public.inventory_movements
FOR EACH ROW
WHEN (NEW.quantity < 0 AND COALESCE(NEW.notes, '') NOT LIKE 'عكس مخزون بسبب إلغاء فاتورة شراء%')
EXECUTE FUNCTION public.consume_inventory_cost_layers();

CREATE TABLE public.inventory_cost_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  ingredient_id uuid NOT NULL,
  movement_id uuid NOT NULL,
  cost_layer_id uuid NOT NULL,
  quantity numeric(14,3) NOT NULL,
  unit_cost numeric(14,4) NOT NULL
);

CREATE OR REPLACE FUNCTION public.purchase_item_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_status text;
BEGIN
  SELECT status INTO v_status FROM public.purchases WHERE id = COALESCE(NEW.purchase_id, OLD.purchase_id);
  IF v_status IS NOT NULL AND v_status <> 'draft' THEN
    RAISE EXCEPTION 'invoice is locked';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE TRIGGER trg_purchase_item_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_items
FOR EACH ROW EXECUTE FUNCTION public.purchase_item_guard();

CREATE OR REPLACE FUNCTION public.create_inventory_cost_layer()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.quantity > 0 THEN
    INSERT INTO public.inventory_cost_layers (
      tenant_id, branch_id, ingredient_id, source_movement_id,
      received_at, original_quantity, remaining_quantity, unit_cost
    ) VALUES (
      NEW.tenant_id, NEW.branch_id, NEW.ingredient_id, NEW.id,
      NEW.created_at, NEW.quantity, NEW.quantity, NEW.unit_cost
    );
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_create_inventory_cost_layer
AFTER INSERT ON public.inventory_movements
FOR EACH ROW EXECUTE FUNCTION public.create_inventory_cost_layer();

CREATE OR REPLACE FUNCTION public.purchase_item_total()
RETURNS trigger LANGUAGE plpgsql AS $noop$ BEGIN RETURN NULL; END $noop$;
CREATE TRIGGER trg_purchase_item_total
AFTER INSERT OR UPDATE OR DELETE ON public.purchase_items
FOR EACH ROW EXECUTE FUNCTION public.purchase_item_total();

CREATE TABLE public.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  branch_id uuid NOT NULL,
  category text NOT NULL,
  description text,
  amount numeric(14,2) NOT NULL CONSTRAINT expenses_amount_check CHECK (amount > 0),
  payment_method text,
  spent_at date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (branch_id, tenant_id) REFERENCES public.branches(id, tenant_id)
);
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_movements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_layers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_cost_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY "purchases read" ON public.purchases FOR SELECT USING (true);
CREATE POLICY "purchases insert" ON public.purchases FOR INSERT WITH CHECK (true);
CREATE POLICY "purchases update" ON public.purchases FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "purchases delete drafts" ON public.purchases FOR DELETE USING (true);
CREATE POLICY "purchase items read" ON public.purchase_items FOR SELECT USING (true);
CREATE POLICY "purchase items insert" ON public.purchase_items FOR INSERT WITH CHECK (true);
CREATE POLICY "purchase items update" ON public.purchase_items FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "purchase items delete" ON public.purchase_items FOR DELETE USING (true);
CREATE POLICY "movements read" ON public.inventory_movements FOR SELECT USING (true);
CREATE POLICY "members read inventory cost layers" ON public.inventory_cost_layers FOR SELECT USING (true);
CREATE POLICY "members read inventory cost allocations" ON public.inventory_cost_allocations FOR SELECT USING (true);
CREATE POLICY "expenses read" ON public.expenses FOR SELECT USING (true);
CREATE POLICY "expenses insert" ON public.expenses FOR INSERT WITH CHECK (true);
CREATE POLICY "expenses update" ON public.expenses FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "expenses delete" ON public.expenses FOR DELETE USING (true);

CREATE TABLE storage.buckets (
  id text PRIMARY KEY,
  name text NOT NULL,
  public boolean NOT NULL DEFAULT false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
CREATE TABLE storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_id text NOT NULL,
  name text NOT NULL
);
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END
$roles$;

CREATE TYPE public.app_role AS ENUM ('platform_admin','platform_support');
CREATE TYPE public.tenant_role AS ENUM ('owner','manager','cashier','barista','captain','inventory_manager');

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text,
  phone text,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_sign_in_at timestamptz
);
CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TABLE public.tenants (id uuid PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.branches (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  name text NOT NULL
);
CREATE TABLE public.user_roles (
  user_id uuid NOT NULL,
  role public.app_role NOT NULL,
  PRIMARY KEY (user_id, role)
);
CREATE TABLE public.memberships (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  role public.tenant_role NOT NULL,
  branch_id uuid,
  modules text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid,
  actor_id uuid,
  action text,
  entity_type text,
  entity_id uuid,
  summary text,
  details jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.expenses (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  purchase_id uuid,
  reversal_of uuid,
  category text,
  amount numeric(14,2) NOT NULL CONSTRAINT expenses_amount_check1 CHECK (amount > 0)
);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.user_roles r WHERE r.user_id=_user_id AND r.role=_role
) $$;

CREATE OR REPLACE FUNCTION public.role_default_modules(_role public.tenant_role)
RETURNS text[] LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE WHEN _role='owner'::public.tenant_role
  THEN ARRAY['dashboard','pos','products','recipes','cost','inventory','purchasing','suppliers','expenses','reports','employees','settings','multi_branch','qr_menu','advanced_analytics']::text[]
  ELSE ARRAY['dashboard','pos']::text[] END $$;

GRANT USAGE ON SCHEMA public, auth TO authenticated;

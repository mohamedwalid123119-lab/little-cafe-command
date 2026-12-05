-- Pin the immutable role-to-module helper to an empty search_path.
alter function public.role_default_modules(public.tenant_role)
  set search_path = '';
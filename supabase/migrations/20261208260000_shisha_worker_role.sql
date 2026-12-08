-- A shisha worker is its own role: he lands on the shisha station and sees nothing else.
-- tenant_role is a closed enum, so the value has to exist before any membership can use it.
alter type public.tenant_role add value if not exists 'shisha';

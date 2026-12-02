-- Consolidate equivalent permissive RLS policies without changing their boolean semantics.
-- PostgreSQL ORs permissive policies. This migration materializes that OR once per
-- table/command for the authenticated role, including the platform support-session
-- predicates, while leaving restrictive policies and all other role grants intact.

begin;

create temporary table rls_policy_merge_work (
  schema_name text not null,
  table_name text not null,
  command_name text not null,
  command_code "char" not null,
  had_all_policy boolean not null,
  using_expression text,
  check_expression text,
  primary key (schema_name, table_name, command_name)
) on commit drop;

do $merge$
declare
  v_relation record;
  v_action record;
  v_has_all boolean;
  v_count integer;
  v_using text;
  v_check text;
  v_policy record;
  v_policy_name text;
begin
  for v_relation in
    select distinct n.nspname as schema_name, c.relname as table_name, c.oid as relation_id
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'storage')
      and p.polpermissive
      and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
      and p.polcmd in ('*', 'r', 'a', 'w', 'd')
  loop
    select exists (
      select 1 from pg_policy p
      where p.polrelid = v_relation.relation_id
        and p.polpermissive
        and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
        and p.polcmd = '*'
    ) into v_has_all;

    for v_action in
      select * from (values
        ('SELECT', 'r'::"char"),
        ('INSERT', 'a'::"char"),
        ('UPDATE', 'w'::"char"),
        ('DELETE', 'd'::"char")
      ) as actions(command_name, command_code)
    loop
      select count(*)
      into v_count
      from pg_policy p
      where p.polrelid = v_relation.relation_id
        and p.polpermissive
        and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
        and p.polcmd in ('*', v_action.command_code);

      -- Merge duplicate action policies, and expand FOR ALL policies only on
      -- tables where they overlap with an action-specific policy.
      if v_count > 1 or (v_has_all and v_count > 0) then
        v_using := null;
        v_check := null;

        if v_action.command_name in ('SELECT', 'UPDATE', 'DELETE') then
          select string_agg(
            '(' || coalesce(pg_get_expr(p.polqual, p.polrelid), 'true') || ')',
            ' OR ' order by p.polname
          )
          into v_using
          from pg_policy p
          where p.polrelid = v_relation.relation_id
            and p.polpermissive
            and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
            and p.polcmd in ('*', v_action.command_code);
        end if;

        if v_action.command_name in ('INSERT', 'UPDATE') then
          select string_agg(
            '(' || coalesce(
              pg_get_expr(p.polwithcheck, p.polrelid),
              pg_get_expr(p.polqual, p.polrelid),
              'true'
            ) || ')',
            ' OR ' order by p.polname
          )
          into v_check
          from pg_policy p
          where p.polrelid = v_relation.relation_id
            and p.polpermissive
            and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
            and p.polcmd in ('*', v_action.command_code);
        end if;

        insert into rls_policy_merge_work (
          schema_name, table_name, command_name, command_code,
          had_all_policy, using_expression, check_expression
        ) values (
          v_relation.schema_name, v_relation.table_name,
          v_action.command_name, v_action.command_code,
          v_has_all, v_using, v_check
        );
      end if;
    end loop;
  end loop;

  -- Remove only the original permissive policies represented in the work set.
  for v_relation in
    select distinct schema_name, table_name, had_all_policy
    from rls_policy_merge_work
  loop
    if v_relation.had_all_policy then
      for v_policy in
        select p.polname
        from pg_policy p
        join pg_class c on c.oid = p.polrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = v_relation.schema_name
          and c.relname = v_relation.table_name
          and p.polpermissive
          and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
          and p.polcmd in ('*', 'r', 'a', 'w', 'd')
      loop
        execute format(
          'drop policy %I on %I.%I',
          v_policy.polname, v_relation.schema_name, v_relation.table_name
        );
      end loop;
    else
      for v_policy in
        select p.polname, p.polcmd
        from pg_policy p
        join pg_class c on c.oid = p.polrelid
        join pg_namespace n on n.oid = c.relnamespace
        join rls_policy_merge_work w
          on w.schema_name = n.nspname
         and w.table_name = c.relname
         and w.command_code = p.polcmd
        where n.nspname = v_relation.schema_name
          and c.relname = v_relation.table_name
          and p.polpermissive
          and p.polroles = array[(select oid from pg_roles where rolname = 'authenticated')]
      loop
        execute format(
          'drop policy %I on %I.%I',
          v_policy.polname, v_relation.schema_name, v_relation.table_name
        );
      end loop;
    end if;
  end loop;

  -- Recreate one equivalent permissive policy for each affected command.
  for v_action in
    select * from rls_policy_merge_work
    order by schema_name, table_name, command_code
  loop
    v_policy_name := left(
      'rls_merged_' || v_action.table_name || '_' || lower(v_action.command_name),
      63
    );

    if v_action.command_name = 'SELECT' or v_action.command_name = 'DELETE' then
      execute format(
        'create policy %I on %I.%I for %s to authenticated using (%s)',
        v_policy_name, v_action.schema_name, v_action.table_name,
        v_action.command_name, v_action.using_expression
      );
    elsif v_action.command_name = 'INSERT' then
      execute format(
        'create policy %I on %I.%I for INSERT to authenticated with check (%s)',
        v_policy_name, v_action.schema_name, v_action.table_name,
        v_action.check_expression
      );
    else
      execute format(
        'create policy %I on %I.%I for UPDATE to authenticated using (%s) with check (%s)',
        v_policy_name, v_action.schema_name, v_action.table_name,
        v_action.using_expression, v_action.check_expression
      );
    end if;
  end loop;
end
$merge$;

commit;

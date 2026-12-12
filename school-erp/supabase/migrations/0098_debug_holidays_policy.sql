create or replace function public.__debug_holidays_policy()
returns table(scope_row text, policy_qual text, generated boolean, has_row boolean)
language sql stable security definer set search_path = public as $$
  select
    (select row(m.table_name, m.resource_path, m.self_select_expr, m.generated)::text
       from iam.scope_map m where m.table_name = 'holidays'),
    (select p.qual from pg_policies p
      where p.schemaname = 'public' and p.tablename = 'holidays' and p.policyname = 'holidays_select'),
    (select m.generated from iam.scope_map m where m.table_name = 'holidays'),
    (select exists(select 1 from iam.scope_map m where m.table_name = 'holidays'))
$$;

grant execute on function public.__debug_holidays_policy() to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0026_iam_rls_self_read.sql — IAM phase I-2, correction to 0023/0024
--
-- 0023's re-apply loop regenerated the policies on `roles` and
-- `role_permissions`, and in doing so silently reverted migration 0016.
--
-- 0016 exists because reading `role_permissions` was gated on the `roles` page
-- grant, while getSession() reads exactly that table to discover what the
-- caller may do. A user without the `roles` grant therefore got an empty
-- permission map and was denied every page — including the pages the database
-- had explicitly granted them. Administrators never saw it, because
-- can_access() short-circuits for them before it reads the table at all.
--
-- So the regression was invisible to the admin login and total for everyone
-- else. G5 caught it within the same session:
--
--     teacher@demo.school   attendance.view: legacy=false ts=true
--     frontdesk@demo.school admissions.edit: legacy=false ts=true
--     accounts@demo.school  fees.export:     legacy=false ts=true
--
-- THE LESSON, which is the reason this is a migration and not a hotfix: a
-- policy generator that is re-run over tables whose policies were later
-- hand-corrected will revert those corrections, quietly, and only for the users
-- who are not administrators. The exception cannot live in a one-off migration
-- that runs once; it has to live in the generator, next to everything else the
-- generator knows about the table.
--
-- iam.scope_map gains `self_select_expr` — an extra clause OR'd into the SELECT
-- policy that bypasses BOTH permission engines. It is deliberately narrow: it
-- answers "may I read the row that defines me", and nothing else. Insert,
-- update and delete are untouched, so no one can widen their own access.
--
-- BEHAVIOUR CHANGE: restores what 0016 established. Nothing else moves; the
-- rollout flag is still off for every tenant.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The exception, as a property of the table
-- -----------------------------------------------------------------------------
alter table iam.scope_map
  add column if not exists self_select_expr text;

comment on column iam.scope_map.self_select_expr is
  'A SQL predicate OR''d into this table''s SELECT policy ahead of both '
  'permission engines, for rows a caller must be able to read in order to be '
  'authorised at all. Written only by migrations — it is interpolated into DDL, '
  'so it is not user input and the table is not writable by anyone but the '
  'service role.';

update iam.scope_map
   set self_select_expr = 'role_id = (select public.current_role_id())'
 where table_name = 'role_permissions';

update iam.scope_map
   set self_select_expr = 'id = (select public.current_role_id())'
 where table_name = 'roles';


-- -----------------------------------------------------------------------------
-- 2. The generator, carrying the exception
-- -----------------------------------------------------------------------------
create or replace function public.apply_tenant_rls(p_table text, p_page_key text)
returns void language plpgsql set search_path = '' as $$
declare
  v_resource text;
  v_scoped   boolean;
  v_self     text;
  v_self_or  text := '';
begin
  select m.resource_path, true, m.self_select_expr
    into v_resource, v_scoped, v_self
    from iam.scope_map m
   where m.table_name = p_table and m.generated;

  execute format('alter table public.%I enable row level security', p_table);

  if not coalesce(v_scoped, false) then
    ------------------------------------------------------------------------
    -- Legacy shape, byte-for-byte what 0001 produced. Still reached on a
    -- fresh deploy, where 0002-0015 call this before iam.scope_map exists.
    ------------------------------------------------------------------------
    execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, false)))',
      p_table || '_select', p_table, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_insert', p_table);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (school_id = (select public.current_school_id())
                     and (select public.can_access(%L, true)))',
      p_table || '_insert', p_table, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_update', p_table);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, true)))
         with check (school_id = (select public.current_school_id())
                     and (select public.can_access(%L, true)))',
      p_table || '_update', p_table, p_page_key, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_delete', p_table);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, true)))',
      p_table || '_delete', p_table, p_page_key);

    return;
  end if;

  -- Ahead of both engines: if you cannot read the row that defines your own
  -- permissions, you cannot be authorised for anything.
  if v_self is not null then
    v_self_or := '(' || v_self || ') or ';
  end if;

  ------------------------------------------------------------------------
  -- Dual-path shape. The flag decides which engine answers.
  ------------------------------------------------------------------------
  execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated
       using (school_id = (select public.current_school_id())
              and (
                %s
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, false)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''view''))
                    and %s)))',
    p_table || '_select', p_table, v_self_or, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'view'));

  execute format('drop policy if exists %I on public.%I', p_table || '_insert', p_table);
  execute format(
    'create policy %I on public.%I for insert to authenticated
       with check (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''create''))
                    and %s)))',
    p_table || '_insert', p_table, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'create'));

  execute format('drop policy if exists %I on public.%I', p_table || '_update', p_table);
  execute format(
    'create policy %I on public.%I for update to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''edit''))
                    and %s)))
       with check (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''edit''))
                    and %s)))',
    p_table || '_update', p_table,
    p_page_key, v_resource, iam.scope_predicate(p_table, v_resource, 'edit'),
    p_page_key, v_resource, iam.scope_predicate(p_table, v_resource, 'edit'));

  execute format('drop policy if exists %I on public.%I', p_table || '_delete', p_table);
  execute format(
    'create policy %I on public.%I for delete to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''delete''))
                    and %s)))',
    p_table || '_delete', p_table, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'delete'));
end $$;


-- -----------------------------------------------------------------------------
-- 3. Re-apply
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  v_ok int := 0;
  v_failed int := 0;
  v_pred text;
begin
  for r in
    select m.table_name, m.resource_path, res.legacy_page_key
      from iam.scope_map m
      join iam.resources res on res.path = m.resource_path
     where m.generated and res.legacy_page_key is not null
     order by m.table_name
  loop
    v_pred := iam.scope_predicate(r.table_name, r.resource_path, 'view');
    begin
      perform public.apply_tenant_rls(r.table_name, r.legacy_page_key);
      insert into iam.rls_apply_log (table_name, page_key, resource, ok, predicate)
      values (r.table_name, r.legacy_page_key, r.resource_path, true, v_pred)
      on conflict (table_name) do update
        set ok = true, sqlstate = null, message = null,
            predicate = excluded.predicate, applied_at = now();
      v_ok := v_ok + 1;
    exception when others then
      insert into iam.rls_apply_log (table_name, page_key, resource, ok, sqlstate, message, predicate)
      values (r.table_name, r.legacy_page_key, r.resource_path, false, sqlstate, sqlerrm, v_pred)
      on conflict (table_name) do update
        set ok = false, sqlstate = excluded.sqlstate, message = excluded.message,
            predicate = excluded.predicate, applied_at = now();
      v_failed := v_failed + 1;
    end;
  end loop;

  raise notice 'I-2 self-read: rewrote % table(s), % failed', v_ok, v_failed;
end $$;


-- -----------------------------------------------------------------------------
-- 4. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_bad text[];
begin
  select coalesce(array_agg(l.table_name order by l.table_name), '{}')
    into v_bad from iam.rls_apply_log l where not l.ok;
  if array_length(v_bad, 1) > 0 then
    raise exception 'policy rewrite failing on: %', array_to_string(v_bad, ', ');
  end if;
end $$;

-- The specific invariant 0016 established, asserted structurally. G5 asserts it
-- behaviourally, by signing in as a non-admin and comparing every tuple — which
-- is what actually caught the regression. This is the cheap early warning; that
-- is the real test.
do $$
declare
  r record;
  v_qual text;
begin
  for r in select m.table_name, m.self_select_expr from iam.scope_map m
            where m.self_select_expr is not null
  loop
    select p.qual into v_qual from pg_policies p
     where p.schemaname = 'public' and p.tablename = r.table_name
       and p.policyname = r.table_name || '_select';

    if coalesce(v_qual, '') not like '%current_role_id%' then
      raise exception
        'public.%: the self-read exception is missing from its select policy. '
        'A non-admin cannot read their own permissions and will be denied every page.',
        r.table_name;
    end if;
  end loop;
end $$;

-- Every table that can narrow still calls scope_of().
do $$
declare
  r record;
  v_qual text;
  v_bad text[] := '{}';
begin
  for r in
    select m.table_name from iam.scope_map m
     where m.generated
       and (m.class_col is not null or m.section_col is not null
            or m.owner_col is not null or m.department_col is not null
            or m.branch_col is not null)
  loop
    select p.qual into v_qual from pg_policies p
     where p.schemaname = 'public' and p.tablename = r.table_name
       and p.policyname = r.table_name || '_select';
    if coalesce(v_qual, '') not like '%scope_of%' then
      v_bad := v_bad || r.table_name;
    end if;
  end loop;

  if array_length(v_bad, 1) > 0 then
    raise exception 'tables with scope columns whose policy never calls scope_of(): %',
      array_to_string(v_bad, ', ');
  end if;
end $$;

-- Nothing flipped.
do $$
declare v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';

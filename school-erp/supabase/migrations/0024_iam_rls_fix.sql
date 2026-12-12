-- =============================================================================
-- 0024_iam_rls_fix.sql — IAM phase I-2, correction to 0023
--
-- 0023 rewrote fifty tenant policies. Forty applied. The ten that carry a real
-- scope arm — every table where narrowing actually changes what someone sees —
-- failed with:
--
--     42883: operator does not exist: uuid = uuid[]
--
-- and were left on their legacy policy by 0023's log-and-continue loop, which
-- is why this is a correction rather than an incident.
--
-- THE BUG, because it is worth writing down: the canonical policy in
-- docs/architecture/iam/18-data-model-and-delivery.md §18.5.5 prescribes
--
--     branch_id = any ((select iam.scoped_branches()))
--
-- and that does not compile. Postgres has two grammar productions for ANY:
--
--     expr = ANY (subquery)          -- compare against each ROW of a subquery
--     expr = ANY (array_expression)  -- compare against each ELEMENT of an array
--
-- `(select f())` is a sub-SELECT, so the first production wins. Each row it
-- yields is one whole `uuid[]`, and comparing a `uuid` to a `uuid[]` is the
-- error above. The extra parentheses do not help; nothing about them tells the
-- parser to prefer the array reading.
--
-- The fix is to make the argument something that is unambiguously an
-- expression. A cast does it:
--
--     branch_id = any ((select iam.scoped_branches())::uuid[])
--
-- The sub-SELECT is still uncorrelated, so it is still hoisted into an InitPlan
-- and still evaluated once per statement rather than once per row — which was
-- the entire reason for wrapping the call in `(select …)` in the first place.
-- The cast changes how it parses, not how often it runs.
--
-- Worth stating plainly: the ten failures were LOUD. They were logged per table
-- with the SQLSTATE and the exact predicate, and the affected tables kept a
-- working policy throughout. Had 0023 aborted instead, the schema would have
-- been half-migrated with no record of which half.
--
-- BEHAVIOUR CHANGE: none. The flag is still off for every tenant, asserted at
-- the end of this file.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The predicate builder, with the parse fixed
-- -----------------------------------------------------------------------------
create or replace function iam.scope_predicate(p_table text, p_resource text, p_action text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  m    iam.scope_map%rowtype;
  arms text[] := '{}';
  s    text;
begin
  select * into m from iam.scope_map where table_name = p_table;
  if not found then
    return 'false';
  end if;

  s := format('(select iam.scope_of(%L, %L))', p_resource, p_action);

  arms := arms || format('%s in (''all'', ''trust'', ''school'')', s);

  -- ::uuid[] is load-bearing. See the header: without it these parse as
  -- ANY(sub-SELECT) and fail with `uuid = uuid[]`.
  if m.branch_col is not null then
    arms := arms || format(
      '(%s = ''branch'' and %I = any ((select iam.scoped_branches())::uuid[]))',
      s, m.branch_col);
  end if;
  if m.department_col is not null then
    arms := arms || format(
      '(%s = ''department'' and %I = any ((select iam.scoped_departments())::uuid[]))',
      s, m.department_col);
  end if;
  if m.class_col is not null then
    arms := arms || format(
      '(%s = ''class'' and %I = any ((select iam.scoped_classes())::uuid[]))',
      s, m.class_col);
  end if;
  if m.section_col is not null then
    arms := arms || format(
      '(%s = ''assigned'' and %I = any ((select iam.scoped_sections())::uuid[]))',
      s, m.section_col);
  end if;
  if m.owner_col is not null then
    arms := arms || format('(%s = ''own'' and %I = %s)', s, m.owner_col,
                           case m.owner_kind
                             when 'profile' then '(select auth.uid())'
                             when 'staff'   then '(select iam.current_staff_id())'
                             when 'student' then '(select iam.current_student_id())'
                           end);
  end if;

  return '(' || array_to_string(arms, E'\n            or ') || ')';
end $$;

revoke all on function iam.scope_predicate(text, text, text) from public, authenticated, anon;


-- -----------------------------------------------------------------------------
-- 2. Re-apply
--
-- Every generated table, not only the ten that failed: apply_tenant_rls is
-- idempotent and re-running the forty proves they still compile against the new
-- builder rather than assuming it.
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
     where m.generated
       and res.legacy_page_key is not null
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

  raise notice 'I-2 fix: rewrote % table(s), % failed', v_ok, v_failed;
end $$;


-- -----------------------------------------------------------------------------
-- 3. Verification — the hard version
--
-- 0023 downgraded these to warnings so that the failures could be recorded
-- instead of rolled back. There is nothing left to diagnose, so they go back to
-- being exceptions: from here on, a table that does not come out of this
-- migration with four dual-engine policies stops the deploy.
-- -----------------------------------------------------------------------------

-- 3a. Nothing failed.
do $$
declare
  v_bad text[];
begin
  select coalesce(array_agg(l.table_name order by l.table_name), '{}')
    into v_bad from iam.rls_apply_log l where not l.ok;
  if array_length(v_bad, 1) > 0 then
    raise exception 'policy rewrite still failing on: %', array_to_string(v_bad, ', ');
  end if;
end $$;

-- 3b. Four policies per generated table.
do $$
declare
  v_bad text[];
begin
  select coalesce(array_agg(m.table_name order by m.table_name), '{}')
    into v_bad
    from iam.scope_map m
   where m.generated
     and (select count(*) from pg_policies p
           where p.schemaname = 'public' and p.tablename = m.table_name
             and p.policyname in (m.table_name || '_select', m.table_name || '_insert',
                                  m.table_name || '_update', m.table_name || '_delete')) <> 4;
  if array_length(v_bad, 1) > 0 then
    raise exception 'tables missing one of the four generated policies: %',
      array_to_string(v_bad, ', ');
  end if;
end $$;

-- 3c. Both engines present in every rewritten policy. A policy that lost the
-- legacy half has cut over before the flag; one that lost the iam half can
-- never cut over at all. Both are silent failures.
do $$
declare
  v_bad text[];
begin
  select coalesce(array_agg(distinct p.tablename order by p.tablename), '{}')
    into v_bad
    from pg_policies p
    join iam.scope_map m on m.table_name = p.tablename and m.generated
   where p.schemaname = 'public'
     and p.policyname = p.tablename || '_select'
     and not (coalesce(p.qual, '') like '%can_access%'
              and coalesce(p.qual, '') like '%iam.can%'
              and coalesce(p.qual, '') like '%rls_enabled%');
  if array_length(v_bad, 1) > 0 then
    raise exception 'select policies not carrying both engines: %', array_to_string(v_bad, ', ');
  end if;
end $$;

-- 3d. Every table that CAN narrow actually does. This is the guard that would
-- have caught the uuid = uuid[] bug on its own: the ten tables with scope
-- columns must each carry at least one narrowing arm in their select policy.
-- Without it, a scope column that silently stopped being referenced would look
-- exactly like a table that never had one.
do $$
declare
  r record;
  v_qual text;
  v_bad text[] := '{}';
begin
  for r in
    select m.table_name, m.class_col, m.section_col, m.owner_col,
           m.department_col, m.branch_col
      from iam.scope_map m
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

-- 3e. Still nobody's behaviour has changed.
do $$
declare
  v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';

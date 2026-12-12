-- =============================================================================
-- 0073 — Re-run the policy generator, and stop this from happening again.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- `apply_tenant_rls(table, page_key)` decides which SHAPE of policy to write by
-- looking the table up in `iam.scope_map`:
--
--     select m.resource_path, true into v_resource, v_scoped
--       from iam.scope_map m where m.table_name = p_table and m.generated;
--
-- No row means no scope decision, which it reads as "legacy table" and writes
-- the pre-IAM policy: school id plus `can_access(page_key)`, and nothing else.
--
-- Every migration that adds a scoped table therefore has an ORDER dependency
-- nobody wrote down: the `iam.scope_map` row must exist BEFORE the
-- `apply_tenant_rls` call. 0071 did it the other way round — three
-- `apply_tenant_rls` calls, then the `insert into iam.scope_map` — and so the
-- examination tables were given legacy policies and the scope decision sitting
-- beside them has never been read by anything.
--
-- It is not only 0071. Twenty tables are in this state, because
-- `apply_tenant_rls` has been called directly by every migration since 0026
-- while the generator loop that logs its work has not been re-run since.
--
-- ── What it actually costs ─────────────────────────────────────────────────
-- Nothing today: `iam.rls_enabled()` is false for every school, so both shapes
-- fall through to `can_access` and answer identically. This is a trap, not an
-- open door — which is exactly why it survived. Nothing was broken enough to
-- notice.
--
-- At cutover it costs two different things:
--
--   `exam_marks` is the only one of the twenty that can narrow below school
--   level (class_id, section_id). A teacher restricted to their own sections
--   would read every mark in the school — the headline defect of §18.11,
--   reintroduced in the one module where it is least defensible.
--
--   The other nineteen are school-level config, so no row moves. But they would
--   keep answering to the LEGACY engine while their neighbours answer to IAM,
--   which means the rollout flag would not mean what it says. 0027 syncs
--   `role_permissions` into IAM grants so the two normally agree; "normally
--   agree" is not a security property.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Re-run the generator loop from 0026 verbatim. It reads `iam.scope_map`, which
-- is now fully populated, rewrites every table it finds, and — the part that
-- matters — records each one in `iam.rls_apply_log`, which is what G6 inspects.
-- The twenty tables become visible to the guard by being fixed.
--
-- The generator is the supported way to do this. A migration that adds a scoped
-- table should insert its `iam.scope_map` row and then run this loop, rather
-- than calling `apply_tenant_rls` and hoping the order was right.
-- =============================================================================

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

  raise notice '0073: rewrote % table(s), % failed', v_ok, v_failed;
end $$;

-- -----------------------------------------------------------------------------
-- The question the guard should have been asking.
--
-- G6 check 1 compares `iam.scope_map` rows against `iam.rls_apply_log` rows and
-- passes when there are AT LEAST as many decisions as generated tables. That is
-- one-directional: it catches a generated table with no scope decision, and is
-- silent on a scope decision with no generated policy — which is this bug. It
-- got quieter with every table added, because each one raised the number it was
-- comparing against.
--
-- This asks the other direction, and asks it of `pg_policies` rather than of
-- the apply log, so a policy edited by hand afterwards is caught too. Empty is
-- the passing answer.
-- -----------------------------------------------------------------------------
create or replace function public.iam_scope_ungenerated()
returns table (table_name text, resource_path text, page_key text, narrowable boolean)
language sql stable security definer set search_path = '' as $$
  select m.table_name,
         m.resource_path,
         res.legacy_page_key,
         (m.class_col is not null or m.section_col is not null or m.branch_col is not null
          or m.department_col is not null or m.owner_col is not null)
    from iam.scope_map m
    join iam.resources res on res.path = m.resource_path
   where m.generated
     and res.legacy_page_key is not null
     and not exists (
       select 1 from pg_policies p
        where p.schemaname = 'public'
          and p.tablename  = m.table_name
          and p.policyname = m.table_name || '_select'
          and p.qual like '%rls_enabled%')
   order by m.table_name
$$;

comment on function public.iam_scope_ungenerated() is
  'Tables carrying a scope decision that never became a scoped policy. Empty is '
  'the passing answer; anything listed answers to the legacy engine alone.';

revoke all on function public.iam_scope_ungenerated() from public, authenticated, anon;
grant execute on function public.iam_scope_ungenerated() to service_role;

-- -----------------------------------------------------------------------------
-- Self-verification.
--
-- Reads the POLICY TEXT out of pg_policies, not the catalogue rows that were
-- supposed to produce it. 0071's own verification passed while this bug was in
-- it, because it asked whether `iam.resources` had a row — which it did. The
-- question worth asking is what the database will actually execute.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_leaky   text;
begin
  -- Every table with a scope decision must carry the dual-path select policy.
  select string_agg(u.table_name, ', ' order by u.table_name) into v_missing
    from public.iam_scope_ungenerated() u;

  if v_missing is not null then
    raise exception '0073: these tables have a scope decision but a legacy policy: %', v_missing;
  end if;

  -- And every table that can narrow below school level must resolve through
  -- iam.scope_of — the difference between "scoped" and "scoped in principle".
  select string_agg(m.table_name, ', ' order by m.table_name) into v_leaky
    from iam.scope_map m
    join iam.resources res on res.path = m.resource_path
   where m.generated and res.legacy_page_key is not null
     and (m.class_col is not null or m.section_col is not null
          or m.branch_col is not null or m.department_col is not null
          or m.owner_col is not null)
     and not exists (
       select 1 from pg_policies p
        where p.schemaname = 'public'
          and p.tablename = m.table_name
          and p.policyname = m.table_name || '_select'
          and p.qual like '%scope_of%');

  if v_leaky is not null then
    raise exception '0073: these narrowable tables do not resolve scope: %', v_leaky;
  end if;

  -- The specific regression, named, so a future reader knows what was wrong.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'exam_marks'
       and policyname = 'exam_marks_select' and qual like '%scope_of%'
  ) then
    raise exception '0073: a teacher can still read every mark in the school';
  end if;

  if exists (select 1 from iam.rls_apply_log where not ok) then
    raise exception '0073: at least one table failed to rewrite — see iam.rls_apply_log';
  end if;
end $$;

notify pgrst, 'reload schema';

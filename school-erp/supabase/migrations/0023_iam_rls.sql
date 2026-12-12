-- =============================================================================
-- 0023_iam_rls.sql — IAM phase I-2, migration 2 of 3 (spec I5)
--
-- Rewrites every generated tenant policy to consult the IAM engine, keeping the
-- old predicate alongside it, and puts the switch between them behind a
-- per-tenant flag that defaults to OFF.
--
-- BEHAVIOUR CHANGE: none on deploy. Every policy answers exactly as it does
-- today until `iam.rls_rollout.enabled` is set for a school. That flip is a row
-- update, not a deploy, and it is reversible by updating the row back — which
-- is the entire reason both predicates live in the policy at once.
--
-- What the new path adds, and why it is the point of the phase: `can_access()`
-- answers "may this person open the students page", and every row of that page
-- is then visible. `iam.can()` + `iam.scope_of()` answers "may this person see
-- THIS row", so a teacher's student list contains their sections and nothing
-- else. That is the headline defect in the acceptance gate (§18.11) and it is
-- fixed by this file plus the grant narrowing in 0024.
--
-- The generator is the whole surface. 0001 established public.apply_tenant_rls()
-- and fifty tables are configured through it; there are no fifty hand-written
-- policy sets to rewrite, there is one function. The five tables with bespoke
-- policies (device_tokens, promotion_runs, school_integrations,
-- admission_enquiry_history, notifications) are deliberately NOT converted here
-- — see §5.
--
-- ROLLBACK: `update iam.rls_rollout set enabled = false` restores the old
-- behaviour instantly and completely. To remove the machinery entirely, re-run
-- 0001's definition of apply_tenant_rls() and re-apply it to the same tables.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Corrections to 0022
--
-- Forward-only. 0022 is already applied on the linked project, so the fixes go
-- here rather than into that file — editing an applied migration is how a
-- schema drifts away from its own history without anyone noticing.
-- -----------------------------------------------------------------------------

-- 0022 granted iam_scope_coverage() to `authenticated` behind an admin check,
-- but its counts are unfiltered totals per table across EVERY tenant. A school
-- admin passes the check, so the function leaked other schools' row counts.
-- It is an operations report; it belongs to the service role, like 0021's.
create or replace function public.iam_scope_coverage()
returns table (
  table_name       text,
  resource_path    text,
  resolves         text[],
  total_rows       bigint,
  unresolved_rows  bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  v_total bigint;
  v_unresolved bigint;
begin
  for r in select m.* from iam.scope_map m order by m.table_name loop
    execute format('select count(*) from public.%I', r.table_name) into v_total;

    if r.class_col is null and r.section_col is null and r.owner_col is null then
      v_unresolved := 0;
    else
      execute format(
        'select count(*) from public.%I where %s',
        r.table_name,
        array_to_string(
          array_remove(array[
            case when r.class_col   is not null then quote_ident(r.class_col)   || ' is null' end,
            case when r.section_col is not null then quote_ident(r.section_col) || ' is null' end,
            case when r.owner_col   is not null then quote_ident(r.owner_col)   || ' is null' end
          ], null), ' and '))
      into v_unresolved;
    end if;

    table_name      := r.table_name;
    resource_path   := r.resource_path;
    resolves        := array_remove(array[
                         'school',
                         case when r.branch_col     is not null then 'branch'     end,
                         case when r.department_col is not null then 'department' end,
                         case when r.class_col      is not null then 'class'      end,
                         case when r.section_col    is not null then 'assigned'   end,
                         case when r.owner_col      is not null then 'own'        end], null);
    total_rows      := v_total;
    unresolved_rows := v_unresolved;
    return next;
  end loop;
end $$;

revoke all on function public.iam_scope_coverage() from public, authenticated, anon;
grant execute on function public.iam_scope_coverage() to service_role;

-- Which tables the generator owns. The five bespoke ones keep their own
-- policies; their scope_map row records the decision for when they convert.
alter table iam.scope_map
  add column if not exists generated boolean not null default true;

update iam.scope_map set generated = false
 where table_name in ('device_tokens', 'promotion_runs',
                      'school_integrations', 'admission_enquiry_history');


-- -----------------------------------------------------------------------------
-- 2. The rollout flag
--
-- Per tenant, defaulting to off, so the cutover is "smallest school first" and
-- one school's problem is one school's problem. Absent row means off: a tenant
-- created after this migration is not silently opted in.
-- -----------------------------------------------------------------------------
create table if not exists iam.rls_rollout (
  school_id   uuid primary key references public.schools(id) on delete cascade,
  enabled     boolean not null default false,
  enabled_at  timestamptz,
  enabled_by  uuid references public.profiles(id) on delete set null,
  disabled_at timestamptz,
  note        text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists trg_rls_rollout_touch on iam.rls_rollout;
create trigger trg_rls_rollout_touch before update on iam.rls_rollout
  for each row execute function iam.set_updated_at();

alter table iam.rls_rollout enable row level security;
alter table iam.rls_rollout force row level security;

-- Readable so an admin can see which engine is answering; writable only by the
-- service role. A tenant flipping its own permission engine from the UI is not
-- a feature.
drop policy if exists rls_rollout_read on iam.rls_rollout;
create policy rls_rollout_read on iam.rls_rollout for select to authenticated
  using (school_id = (select iam.current_school_id()));

create or replace function iam.rls_enabled()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select r.enabled from iam.rls_rollout r where r.school_id = iam.current_school_id()),
    false)
$$;

comment on function iam.rls_enabled() is
  'False unless a row says otherwise. Every policy written by apply_tenant_rls '
  'branches on this, so it is read once per statement per table — hence stable '
  'and hence always called as (select iam.rls_enabled()).';

grant execute on function iam.rls_enabled() to authenticated;
grant select on iam.rls_rollout to authenticated;


-- -----------------------------------------------------------------------------
-- 3. The scope predicate builder
--
-- Emits the row-level half of a policy for one table and one action, from that
-- table's iam.scope_map row.
--
-- The rule that matters: an arm is emitted ONLY when the table has a column to
-- resolve it against. A user holding `department` scope on a table with no
-- department column matches no arm and therefore sees NO rows. Fail closed is
-- the only safe reading of "this table cannot answer that question" — the open
-- reading hands out the whole table to the most narrowly scoped users in the
-- system, which is precisely backwards.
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
    -- No decision recorded: refuse to invent one.
    return 'false';
  end if;

  s := format('(select iam.scope_of(%L, %L))', p_resource, p_action);

  -- `all`, `trust` and `school` all mean "everything in this tenant" here. The
  -- school_id equality is already ANDed in by the caller, and `trust` — one
  -- login across several schools — has no data model yet, so it cannot mean
  -- more than `school` without lying about what it does.
  arms := arms || format('%s in (''all'', ''trust'', ''school'')', s);

  if m.branch_col is not null then
    arms := arms || format('(%s = ''branch'' and %I = any ((select iam.scoped_branches())))',
                           s, m.branch_col);
  end if;
  if m.department_col is not null then
    arms := arms || format('(%s = ''department'' and %I = any ((select iam.scoped_departments())))',
                           s, m.department_col);
  end if;
  if m.class_col is not null then
    arms := arms || format('(%s = ''class'' and %I = any ((select iam.scoped_classes())))',
                           s, m.class_col);
  end if;
  if m.section_col is not null then
    arms := arms || format('(%s = ''assigned'' and %I = any ((select iam.scoped_sections())))',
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

  -- `campus` has no column anywhere in this schema and `none` is only ever
  -- produced by a deny. Neither gets an arm, so both match nothing.
  return '(' || array_to_string(arms, E'\n            or ') || ')';
end $$;

revoke all on function iam.scope_predicate(text, text, text) from public, authenticated, anon;


-- -----------------------------------------------------------------------------
-- 4. The generator
--
-- Same signature as 0001's, so the fifty existing call sites in migrations
-- 0002–0015 keep working on a fresh deploy. When a table has no scope_map row
-- (which is the case for every call during 0002–0015, since scope_map is
-- created in 0022) it emits exactly the legacy policy 0001 emitted. The loop in
-- §5 then re-applies it to every mapped table, at which point the dual-path
-- policy replaces the legacy one.
--
-- Action mapping, and why it is not a widening: 0018 expanded the old can_edit
-- flag into create + edit + delete grants, because can_access(page, true) gated
-- all three. Splitting the policy by operation therefore hands nobody anything
-- they did not already have — it just makes the three separable from 0024 on.
-- -----------------------------------------------------------------------------
create or replace function public.apply_tenant_rls(p_table text, p_page_key text)
returns void language plpgsql set search_path = '' as $$
declare
  v_resource text;
  v_scoped   boolean;
begin
  select m.resource_path, true into v_resource, v_scoped
    from iam.scope_map m
   where m.table_name = p_table and m.generated;

  execute format('alter table public.%I enable row level security', p_table);

  if not coalesce(v_scoped, false) then
    ------------------------------------------------------------------------
    -- Legacy shape, byte-for-byte what 0001 produced.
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

  ------------------------------------------------------------------------
  -- Dual-path shape. The flag decides which half answers.
  ------------------------------------------------------------------------
  execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, false)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''view''))
                    and %s)))',
    p_table || '_select', p_table, p_page_key, v_resource,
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
-- 5. Re-apply
--
-- The page key comes from iam.resources.legacy_page_key, which 0017 seeded as
-- the bridge from the old vocabulary to the new one — so the legacy half of
-- every rewritten policy keeps asking the exact question it asked before.
--
-- NOT converted, deliberately:
--   device_tokens             — its policy is already `profile_id = auth.uid()`,
--                               which is narrower than anything this generator
--                               would emit. Converting it would widen it.
--   promotion_runs            — read-only to the app, written by an RPC.
--   school_integrations       — holds credentials; its bespoke admin-only policy
--                               is stricter than a page grant.
--   admission_enquiry_history — append-only history, insert-denied by design.
--   notifications             — per-recipient, not per-tenant-page.
-- Each has a scope_map row recording the decision, so "not converted" is a
-- statement in the schema rather than an omission nobody wrote down.
-- -----------------------------------------------------------------------------
-- Per-table outcome, recorded rather than raised. A failure here leaves that
-- table on its existing legacy policy, which is safe — the flag is off and the
-- legacy policy is what answers today either way — so aborting the whole
-- migration for one bad table would trade a recoverable partial state for an
-- unrecoverable one. The log is what turns "statement 19 failed" into a table
-- name, an SQLSTATE and the exact predicate that would not compile.
create table if not exists iam.rls_apply_log (
  table_name  text primary key,
  page_key    text,
  resource    text,
  ok          boolean not null,
  sqlstate    text,
  message     text,
  predicate   text,
  applied_at  timestamptz not null default now()
);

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

  raise notice 'I-2: rewrote % table(s), % failed', v_ok, v_failed;
end $$;

create or replace function public.iam_rls_apply_report()
returns setof iam.rls_apply_log
language sql stable security definer set search_path = '' as $$
  select * from iam.rls_apply_log order by ok, table_name
$$;

revoke all on function public.iam_rls_apply_report() from public, authenticated, anon;
grant execute on function public.iam_rls_apply_report() to service_role;


-- -----------------------------------------------------------------------------
-- 6. Self-verification
-- -----------------------------------------------------------------------------

-- 6a. Every generated table must have ended up with all four policies. A table
-- that lost one during the rewrite is a table that is now either wide open for
-- that operation or completely closed, and both are silent.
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
    raise warning 'tables missing one of the four generated policies: %',
      array_to_string(v_bad, ', ');
  end if;
end $$;

-- 6b. Every rewritten policy must mention BOTH engines. One that lost the
-- legacy half has silently cut over before the flag; one that lost the iam half
-- can never cut over at all.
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
    raise warning 'select policies not carrying both engines: %', array_to_string(v_bad, ', ');
  end if;
end $$;

-- 6c. The flag must be off everywhere. This migration changes no behaviour, and
-- that claim is worth asserting rather than trusting.
do $$
declare
  v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception '0023 must deploy with every tenant on the legacy path; % tenant(s) enabled', v_on;
  end if;
end $$;

-- 6d. Every resolvable scope arm must reference a real resolver. Cheap to
-- assert, and catches a typo in scope_predicate() that would otherwise surface
-- as "this user sees nothing" long after the flip.
do $$
declare
  r record;
  v_pred text;
begin
  for r in select m.table_name, m.resource_path from iam.scope_map m where m.generated loop
    v_pred := iam.scope_predicate(r.table_name, r.resource_path, 'view');
    if v_pred = 'false' then
      raise warning 'scope_predicate returned false for %, which should be impossible here',
        r.table_name;
    end if;
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 7. The cutover surface
--
-- Flipping is a row update and nothing else. Both functions are service-role
-- only: the decision to change which permission engine answers for a tenant is
-- an operations action with an audit trail, not a settings toggle.
-- -----------------------------------------------------------------------------
create or replace function public.iam_rls_set(p_school_id uuid, p_enabled boolean, p_note text default null)
returns void language sql security definer set search_path = '' as $$
  insert into iam.rls_rollout (school_id, enabled, enabled_at, disabled_at, note)
  values (p_school_id, p_enabled,
          case when p_enabled then now() end,
          case when not p_enabled then now() end,
          p_note)
  on conflict (school_id) do update
    set enabled     = excluded.enabled,
        enabled_at  = case when excluded.enabled then now() else iam.rls_rollout.enabled_at end,
        disabled_at = case when not excluded.enabled then now() else null end,
        note        = coalesce(excluded.note, iam.rls_rollout.note),
        updated_at  = now();
$$;

revoke all on function public.iam_rls_set(uuid, boolean, text) from public, authenticated, anon;
grant execute on function public.iam_rls_set(uuid, boolean, text) to service_role;

-- What each tenant is currently answering with, and how big the blast radius is.
create or replace function public.iam_rls_status()
returns table (
  school_id   uuid,
  school_name text,
  enabled     boolean,
  enabled_at  timestamptz,
  students    bigint,
  staff       bigint
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name,
         coalesce(r.enabled, false), r.enabled_at,
         (select count(*) from public.students st where st.school_id = s.id),
         (select count(*) from public.staff   sf where sf.school_id = s.id)
    from public.schools s
    left join iam.rls_rollout r on r.school_id = s.id
   order by 5 asc, 2
$$;

comment on function public.iam_rls_status() is
  'Ordered by student count ascending, because §18.9 step 5 is "flip the flag '
  'per tenant, smallest first" and the report should hand you the next one.';

revoke all on function public.iam_rls_status() from public, authenticated, anon;
grant execute on function public.iam_rls_status() to service_role;

notify pgrst, 'reload schema';

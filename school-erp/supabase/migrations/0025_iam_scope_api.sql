-- =============================================================================
-- 0025_iam_scope_api.sql — IAM phase I-2, migration 3 of 3
--
-- The API that narrows a grant, and the default scope catalogue it narrows to.
--
-- 0018 landed every migrated grant at scope `all`, which was the honest
-- encoding of a system that had no row-level scope. 0022 gave rows something to
-- resolve against and 0023/0024 taught the policies to ask. This file is the
-- part that actually changes an answer: setting a grant's scope from `all` to
-- `assigned` is what makes a teacher's student list contain their sections and
-- nothing else.
--
-- BEHAVIOUR CHANGE: none on deploy. Narrowing a scope is invisible while
-- iam.rls_rollout says a tenant is on the legacy path, because the legacy half
-- of the policy does not consult scope at all. The two switches are independent
-- on purpose: narrow first, watch the compiled permissions, flip second.
--
-- Nothing here is seeded automatically. §18.5.4's eighteen-role catalogue is a
-- template for tenants that do not exist yet; this tenant's roles are named
-- whatever its administrator named them, and silently deciding that a role
-- called "Teacher" should stop seeing 2,000 students is not a migration's call
-- to make. The defaults are published as data, matched by name, and applied by
-- an explicit call.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The default scope catalogue
--
-- §18.5.4, last column. `own` is the default for eight of the eighteen roles,
-- and that column is the largest behavioural change in the phase.
-- -----------------------------------------------------------------------------
create table if not exists iam.role_scope_defaults (
  role_key      text primary key,
  label         text not null,
  priority      smallint not null,
  default_scope text not null references iam.scopes(scope),
  note          text
);

insert into iam.role_scope_defaults (role_key, label, priority, default_scope, note) values
  ('super_admin',       'Super Admin',        0,  'all',        'Platform, across tenants.'),
  ('school_admin',      'School Admin',      10,  'school',     'Everything inside one school.'),
  ('principal',         'Principal',         20,  'school',     null),
  ('vice_principal',    'Vice Principal',    25,  'school',     null),
  ('hr_manager',        'HR Manager',        30,  'school',     null),
  ('hr_officer',        'HR Officer',        35,  'school',     null),
  ('head_of_dept',      'Head of Dept',      40,  'department', 'Needs a scope binding where the department is not their own.'),
  ('exam_coordinator',  'Exam Coordinator',  45,  'school',     null),
  ('accountant',        'Accountant',        45,  'school',     'School-wide by necessity: fee tables cannot resolve a class.'),
  ('librarian',         'Librarian',         50,  'school',     null),
  ('teacher',           'Teacher',           60,  'assigned',   'The headline case: the sections on their timetable.'),
  ('assistant_teacher', 'Assistant Teacher', 65,  'assigned',   null),
  ('lab_assistant',     'Lab Assistant',     70,  'own',        null),
  ('office_staff',      'Office Staff',      70,  'own',        null),
  ('transport_incharge','Transport Incharge',70,  'own',        null),
  ('support_staff',     'Support Staff',     80,  'own',        null),
  ('student',           'Student',           90,  'own',        null),
  ('guardian',          'Guardian',          90,  'assigned',   'Their children. No parent-child link exists yet, so this resolves empty and fails closed.')
on conflict (role_key) do update
  set label = excluded.label, priority = excluded.priority,
      default_scope = excluded.default_scope, note = excluded.note;

alter table iam.role_scope_defaults enable row level security;
alter table iam.role_scope_defaults force row level security;
drop policy if exists role_scope_defaults_read on iam.role_scope_defaults;
create policy role_scope_defaults_read on iam.role_scope_defaults
  for select to authenticated using (true);
grant select on iam.role_scope_defaults to authenticated;


-- -----------------------------------------------------------------------------
-- 2. Narrowing a grant
--
-- One row update. The recompile triggers from 0019 fire on it, so
-- iam.effective_permissions is correct before this function returns — no queue,
-- no eventual consistency, no window in which a narrowed permission is still
-- wide.
-- -----------------------------------------------------------------------------
create or replace function public.iam_set_grant_scope(
  p_role_id       uuid,
  p_resource_path text,
  p_action        text,
  p_scope         text,
  p_reason        text default null
)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_rows int;
begin
  if not exists (select 1 from iam.scopes where scope = p_scope) then
    raise exception 'unknown scope %; the vocabulary is closed', p_scope
      using hint = 'see iam.scopes';
  end if;

  update iam.role_grants g
     set scope  = p_scope,
         reason = coalesce(p_reason, g.reason),
         updated_at = now()
   where g.role_id = p_role_id
     and g.resource_path = p_resource_path
     and (p_action = '*' or g.action = p_action)
     and g.effect = 'allow';

  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

revoke all on function public.iam_set_grant_scope(uuid, text, text, text, text)
  from public, authenticated, anon;
grant execute on function public.iam_set_grant_scope(uuid, text, text, text, text)
  to service_role;

-- Narrow every grant a role holds, in one call, to that role's catalogue
-- default. Matched on the role's name, lowercased and underscored — and it
-- reports what it matched so a name that did not map is visible rather than
-- quietly left at `all`.
create or replace function public.iam_apply_default_scopes(
  p_school_id uuid,
  p_dry_run   boolean default true
)
returns table (role_name text, role_key text, applied_scope text, grants_changed int)
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_key text;
  v_scope text;
  v_rows int;
begin
  for r in select ro.id, ro.name from public.roles ro where ro.school_id = p_school_id loop
    v_key := lower(regexp_replace(btrim(r.name), '[^a-zA-Z0-9]+', '_', 'g'));

    select d.default_scope into v_scope
      from iam.role_scope_defaults d where d.role_key = v_key;

    if v_scope is null then
      role_name := r.name; role_key := v_key;
      applied_scope := null; grants_changed := 0;
      return next;
      continue;
    end if;

    if p_dry_run then
      select count(*)::int into v_rows from iam.role_grants g
       where g.role_id = r.id and g.effect = 'allow' and g.scope is distinct from v_scope;
    else
      update iam.role_grants g set scope = v_scope, updated_at = now()
       where g.role_id = r.id and g.effect = 'allow' and g.scope is distinct from v_scope;
      get diagnostics v_rows = row_count;
    end if;

    role_name := r.name; role_key := v_key;
    applied_scope := v_scope; grants_changed := v_rows;
    return next;
  end loop;
end $$;

revoke all on function public.iam_apply_default_scopes(uuid, boolean)
  from public, authenticated, anon;
grant execute on function public.iam_apply_default_scopes(uuid, boolean) to service_role;


-- -----------------------------------------------------------------------------
-- 3. Inspection
--
-- "Why can they see that?" needs an answer that is not a query someone writes
-- from memory at the time it matters.
-- -----------------------------------------------------------------------------
create or replace function public.iam_grant_scopes(p_school_id uuid default null)
returns table (
  school_id     uuid,
  role_id       uuid,
  role_name     text,
  scope         text,
  grants        bigint,
  sample_paths  text[]
)
language sql stable security definer set search_path = '' as $$
  select g.school_id, g.role_id, ro.name, g.scope, count(*),
         (array_agg(g.resource_path order by g.resource_path))[1:5]
    from iam.role_grants g
    join public.roles ro on ro.id = g.role_id
   where p_school_id is null or g.school_id = p_school_id
   group by g.school_id, g.role_id, ro.name, g.scope
   order by ro.name, g.scope
$$;

revoke all on function public.iam_grant_scopes(uuid) from public, authenticated, anon;
grant execute on function public.iam_grant_scopes(uuid) to service_role;

-- What one user actually resolves to, right now: their compiled scope on a
-- resource and the sets that scope expands into. This is the function that
-- answers a support ticket.
create or replace function public.iam_explain_scope(
  p_profile_id uuid,
  p_path       text,
  p_action     text default 'view'
)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'profile_id',  p_profile_id,
    'resource',    p_path,
    'action',      p_action,
    'scope',       (select ep.scope from iam.effective_permissions ep
                     where ep.profile_id = p_profile_id
                       and ep.resource_path = p_path and ep.action = p_action),
    'source',      (select ep.source from iam.effective_permissions ep
                     where ep.profile_id = p_profile_id
                       and ep.resource_path = p_path and ep.action = p_action),
    'staff_id',    (select s.id from public.staff s where s.profile_id = p_profile_id),
    'sections',    (select coalesce(jsonb_agg(jsonb_build_object(
                              'section_id', sec.id, 'section', sec.name, 'class', c.name)), '[]'::jsonb)
                      from public.sections sec
                      join public.classes c on c.id = sec.class_id
                     where sec.id in (
                       select t.section_id from public.timetable_entries t
                        where t.staff_id = (select s.id from public.staff s where s.profile_id = p_profile_id)
                       union
                       select cs.section_id from public.class_subjects cs
                        where cs.staff_id = (select s.id from public.staff s where s.profile_id = p_profile_id)
                          and cs.section_id is not null
                       union
                       select b.scope_id from iam.scope_bindings b
                        where b.profile_id = p_profile_id and b.scope_kind = 'section'
                          and (b.valid_to is null or b.valid_to > now()))),
    'rls_enabled', (select coalesce(r.enabled, false)
                      from public.profiles p
                      left join iam.rls_rollout r on r.school_id = p.school_id
                     where p.id = p_profile_id)
  )
$$;

revoke all on function public.iam_explain_scope(uuid, text, text) from public, authenticated, anon;
grant execute on function public.iam_explain_scope(uuid, text, text) to service_role;


-- -----------------------------------------------------------------------------
-- 4. Verification
-- -----------------------------------------------------------------------------

-- Every default scope must be in the closed vocabulary. The FK enforces it;
-- this asserts the catalogue is complete rather than merely valid.
do $$
declare v_n int;
begin
  select count(*) into v_n from iam.role_scope_defaults;
  if v_n <> 18 then
    raise exception '§18.5.4 defines 18 roles; the catalogue has %', v_n;
  end if;
end $$;

-- Still nothing narrowed, still nothing flipped. This migration ships the
-- ability to change an answer, not the change.
do $$
declare v_narrow int; v_on int;
begin
  select count(*) into v_narrow from iam.role_grants where effect = 'allow' and scope <> 'all';
  select count(*) into v_on from iam.rls_rollout where enabled;
  raise notice 'I-2: % grant(s) narrowed below all, % tenant(s) on the iam path', v_narrow, v_on;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';

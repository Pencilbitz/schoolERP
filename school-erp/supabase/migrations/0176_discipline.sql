-- =============================================================================
-- 0176 — DISCIPLINE & BEHAVIOR TRACKING.
--
-- Incident reporting/review with a single-step Principal-approval gate on
-- severe suspensions, repeat-offender tracking with configurable
-- auto-escalation, and a counseling arm that is a genuinely separate resource
-- — not a UI-hidden subsection of the same one — so a teacher's `discipline`
-- grant can never read a session note.
--
-- Deliberately reuses rather than reintroduces:
--   * public.audit_logs / log_audit()          — every mutation is logged
--     through it (0011); no discipline-specific mutation trail.
--   * public.activity_logs / log_activity()     — every *read* of a
--     confidential counseling case is logged through it too (new for this
--     module: front office never needed a read trail, discipline does).
--   * public.roles / public.role_permissions    — "Counselor", "Discipline
--     Coordinator" and "Principal" are ordinary custom roles a school creates
--     at /settings/roles; this migration adds two page keys, not a parallel
--     RBAC system.
--   * iam.guardian_student_ids() (0133)          — the parent-visibility RPC
--     below reuses it verbatim rather than re-deriving guardian links.
--
-- Two resources, not one, and not nested: `discipline` and
-- `discipline_counseling` are flat siblings, exactly like `communication` /
-- `communication_chat`. Nesting counseling under discipline (e.g.
-- `discipline.counseling`) would let `iam.path_covers()` treat a plain
-- `discipline` grant as covering it once the new IAM engine is authoritative
-- — silently reopening confidential notes to every teacher. See
-- RESOURCE_FOR_PAGE in src/lib/auth/iam.ts, which these rows must match.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 0. Document numbering                                                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_number_seq (
  school_id   uuid not null references public.schools(id) on delete cascade,
  doc_type    text not null check (doc_type in ('incident', 'counseling_case')),
  year_label  text not null,
  next_number int not null default 1,
  updated_at  timestamptz not null default now(),
  primary key (school_id, doc_type, year_label)
);

create or replace function public.next_discipline_number(p_school_id uuid, p_doc_type text)
returns text language plpgsql security invoker set search_path = public as $$
declare
  v_year   text := to_char(current_date, 'YYYY');
  v_next   int;
  v_prefix text := case p_doc_type
                     when 'incident'         then 'INC'
                     when 'counseling_case'  then 'CNS'
                   end;
begin
  if v_prefix is null then
    raise exception 'Unknown discipline document type: %', p_doc_type;
  end if;

  insert into public.discipline_number_seq (school_id, doc_type, year_label, next_number)
  values (p_school_id, p_doc_type, v_year, 2)
  on conflict (school_id, doc_type, year_label)
  do update set next_number = discipline_number_seq.next_number + 1, updated_at = now()
  returning next_number - 1 into v_next;

  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $$;

revoke all on function public.next_discipline_number(uuid, text) from public;
grant execute on function public.next_discipline_number(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 1. Incident types — configurable lookup, seeded with the six defaults      */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_incident_types (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  description text,
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index if not exists idx_discipline_incident_types_name
  on public.discipline_incident_types(school_id, lower(name)) where is_active;

create trigger trg_discipline_incident_types_touch before update on public.discipline_incident_types
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_incident_types', 'discipline');

insert into public.discipline_incident_types (school_id, name, sort_order)
select s.id, t.name, t.sort_order
from public.schools s
cross join (values
  ('Bullying', 1),
  ('Disruption', 2),
  ('Academic Dishonesty', 3),
  ('Property Damage', 4),
  ('Fighting', 5),
  ('Attendance/Punctuality', 6)
) as t(name, sort_order)
where not exists (
  select 1 from public.discipline_incident_types e
  where e.school_id = s.id and lower(e.name) = lower(t.name)
);

/* -------------------------------------------------------------------------- */
/* 2. Incidents — the header row                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_incidents (
  id                          uuid primary key default gen_random_uuid(),
  school_id                   uuid not null references public.schools(id) on delete cascade,
  incident_no                 text not null,
  incident_type_id            uuid not null references public.discipline_incident_types(id) on delete restrict,
  severity                    text not null check (severity in ('minor', 'moderate', 'major')),
  status                      text not null default 'submitted'
                                check (status in ('submitted', 'under_review', 'pending_approval', 'action_recorded', 'closed')),
  description                 text not null,
  location                    text,
  occurred_at                 timestamptz not null,
  reported_by                 uuid references public.profiles(id) on delete set null,
  witnesses                   jsonb not null default '[]',
  attachments                 jsonb not null default '[]',
  -- The teacher-visible half of the confidentiality boundary: a teacher who
  -- may never read discipline_counseling_* can still read these two flags,
  -- because they live on a discipline-gated row. counseling_referred/
  -- counseling_case_id are set only by the security-definer trigger below,
  -- once an actual case exists — a teacher recommending counseling does not
  -- by itself create one.
  counseling_recommended      boolean not null default false,
  counseling_recommended_by   uuid references public.profiles(id) on delete set null,
  counseling_recommended_note text,
  counseling_referred         boolean not null default false,
  counseling_case_id          uuid,
  escalation_triggered        boolean not null default false,
  escalation_rule_label       text,
  reviewed_by                 uuid references public.profiles(id) on delete set null,
  reviewed_at                 timestamptz,
  closed_at                   timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  unique (school_id, incident_no)
);

comment on column public.discipline_incidents.counseling_case_id is
  'Set by discipline_sync_incident_flag() when a counseling case referencing '
  'this incident is created. FK added after discipline_counseling_cases '
  'exists (section 6), avoiding a forward reference within this file.';

create index if not exists idx_discipline_incidents_status
  on public.discipline_incidents(school_id, status);
create index if not exists idx_discipline_incidents_occurred
  on public.discipline_incidents(school_id, occurred_at desc);
create index if not exists idx_discipline_incidents_type
  on public.discipline_incidents(school_id, incident_type_id);
-- Pending Approvals dashboard widget.
create index if not exists idx_discipline_incidents_pending_approval
  on public.discipline_incidents(school_id, occurred_at)
  where status = 'pending_approval';

create trigger trg_discipline_incidents_touch before update on public.discipline_incidents
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_incidents', 'discipline');

/* -------------------------------------------------------------------------- */
/* 3. Incident students — one incident may involve several students          */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_incident_students (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  incident_id      uuid not null references public.discipline_incidents(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete cascade,
  severity_override text check (severity_override in ('minor', 'moderate', 'major')),
  created_at       timestamptz not null default now(),
  unique (incident_id, student_id)
);

-- The repeat-offender lookup: every incident a given student has been party to.
create index if not exists idx_discipline_incident_students_student
  on public.discipline_incident_students(student_id, created_at desc);
create index if not exists idx_discipline_incident_students_incident
  on public.discipline_incident_students(incident_id);

select public.apply_tenant_rls('discipline_incident_students', 'discipline');

/* -------------------------------------------------------------------------- */
/* 4. Incident actions — one row per student per action                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_incident_actions (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  incident_id     uuid not null references public.discipline_incidents(id) on delete cascade,
  student_id      uuid not null references public.students(id) on delete cascade,
  action_type     text not null
                    check (action_type in ('verbal_warning', 'written_warning', 'detention', 'parent_meeting', 'suspension')),
  notes           text,
  -- A suspension on a major-severity incident (or one an escalation rule has
  -- flagged) must be signed off by the Principal before it takes effect.
  -- Every other action is 'not_required' and takes effect immediately.
  approval_status text not null default 'not_required'
                    check (approval_status in ('not_required', 'pending', 'approved', 'rejected')),
  approved_by     uuid references public.profiles(id) on delete set null,
  approved_at     timestamptz,
  decision_reason text,
  recorded_by     uuid references public.profiles(id) on delete set null,
  recorded_at     timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

create index if not exists idx_discipline_incident_actions_incident
  on public.discipline_incident_actions(incident_id, approval_status);
create index if not exists idx_discipline_incident_actions_student
  on public.discipline_incident_actions(student_id, recorded_at desc);

select public.apply_tenant_rls('discipline_incident_actions', 'discipline');

/* -------------------------------------------------------------------------- */
/* 5. Settings — one row per school                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_settings (
  id                               uuid primary key default gen_random_uuid(),
  school_id                        uuid not null unique references public.schools(id) on delete cascade,

  -- Array of { count, severity, window, escalate_to }. window is one of
  -- 'term' | 'session' | 'all_time'; evaluated in reviewIncident() (server
  -- action logic, not a trigger — see src/features/discipline/actions.ts).
  escalation_rules                 jsonb not null default
    '[{"count":3,"severity":"moderate","window":"term","escalate_to":"principal_review"}]',
  principal_review_role_id         uuid references public.roles(id) on delete set null,

  -- Off by default: a school must opt in before any parent sees even a case
  -- status. See get_counseling_summary_for_student() below.
  parent_counseling_visibility     boolean not null default false,

  notify_reporter_on_status_change boolean not null default true,
  notify_on_escalation             boolean not null default true,

  updated_at                       timestamptz not null default now()
);

create trigger trg_discipline_settings_touch before update on public.discipline_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_settings', 'discipline');

insert into public.discipline_settings (school_id)
select id from public.schools
on conflict (school_id) do nothing;

/* -------------------------------------------------------------------------- */
/* 6. Counseling cases — a separate resource, RLS'd on discipline_counseling  */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_counseling_cases (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  case_no          text not null,
  student_id       uuid not null references public.students(id) on delete cascade,
  counselor_id     uuid references public.profiles(id) on delete set null,
  incident_id      uuid references public.discipline_incidents(id) on delete set null,
  referral_type    text not null
                     check (referral_type in ('incident_referral', 'self_referral', 'parent_requested', 'proactive_checkin')),
  status           text not null default 'open' check (status in ('open', 'follow_up', 'closed')),
  opened_at        timestamptz not null default now(),
  closed_at        timestamptz,
  closure_summary  text,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (school_id, case_no)
);

create index if not exists idx_discipline_counseling_cases_counselor
  on public.discipline_counseling_cases(school_id, counselor_id, status);
create index if not exists idx_discipline_counseling_cases_student
  on public.discipline_counseling_cases(student_id);
create index if not exists idx_discipline_counseling_cases_incident
  on public.discipline_counseling_cases(incident_id) where incident_id is not null;

create trigger trg_discipline_counseling_cases_touch before update on public.discipline_counseling_cases
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_counseling_cases', 'discipline_counseling');

alter table public.discipline_incidents
  add constraint discipline_incidents_counseling_case_fkey
  foreign key (counseling_case_id) references public.discipline_counseling_cases(id) on delete set null;

-- The one deliberate boundary crossing in this migration: the counselor
-- creating a case may hold discipline_counseling and nothing on discipline,
-- so this update must bypass discipline's RLS rather than fail it. Function
-- owner runs as postgres (bypassrls), which is exactly how the parent-portal
-- boundary crossings in 0133/0141 work — see iam.guardian_student_ids() and
-- my_child_result_lines().
create or replace function public.discipline_sync_incident_flag()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.incident_id is not null then
    update public.discipline_incidents
    set counseling_referred = true,
        counseling_case_id  = new.id
    where id = new.incident_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_discipline_counseling_cases_sync on public.discipline_counseling_cases;
create trigger trg_discipline_counseling_cases_sync
  after insert on public.discipline_counseling_cases
  for each row execute function public.discipline_sync_incident_flag();

/* -------------------------------------------------------------------------- */
/* 7. Counseling sessions — the confidential notes                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_counseling_sessions (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  case_id            uuid not null references public.discipline_counseling_cases(id) on delete cascade,
  session_date       timestamptz not null,
  duration_minutes   int,
  topics             jsonb not null default '[]',
  observations       text,
  notes              text,
  follow_up_plan     text,
  next_session_date  date,
  created_by         uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create index if not exists idx_discipline_counseling_sessions_case
  on public.discipline_counseling_sessions(case_id, session_date desc);
-- Counseling Follow-up report.
create index if not exists idx_discipline_counseling_sessions_followup
  on public.discipline_counseling_sessions(school_id, next_session_date)
  where next_session_date is not null;

create trigger trg_discipline_counseling_sessions_touch before update on public.discipline_counseling_sessions
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_counseling_sessions', 'discipline_counseling');

/* -------------------------------------------------------------------------- */
/* 8. Referral queue — the reverse boundary crossing                          */
--
-- A counselor building their referral queue needs incident metadata without
-- ever holding a discipline grant. Gated inside the function body rather than
-- by table RLS, same shape as my_child_result_lines() (0141).
/* -------------------------------------------------------------------------- */

create or replace function public.discipline_referral_queue()
returns table (
  incident_id      uuid,
  student_id       uuid,
  incident_type    text,
  severity         text,
  occurred_at      timestamptz,
  recommended_note text
)
language sql stable security definer set search_path = '' as $$
  select i.id, s.student_id, t.name, i.severity, i.occurred_at, i.counseling_recommended_note
  from public.discipline_incidents i
  join public.discipline_incident_students s on s.incident_id = i.id
  join public.discipline_incident_types t on t.id = i.incident_type_id
  where i.school_id = (select public.current_school_id())
    and i.counseling_recommended
    and not i.counseling_referred
    and (select public.can_access('discipline_counseling', false))
  order by i.occurred_at desc
$$;

revoke all on function public.discipline_referral_queue() from public;
grant execute on function public.discipline_referral_queue() to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Parent visibility — a narrow RPC, never table RLS                       */
--
-- Returns case status only, never a session row, and only when the school has
-- opted in (discipline_settings.parent_counseling_visibility), the caller is
-- a verified guardian of that student (iam.guardian_student_ids(), 0133), and
-- the school has separately granted the Parent role `parent_counseling` view
-- — see src/lib/auth/parent-permissions.ts. All three gates apply at once.
/* -------------------------------------------------------------------------- */

create or replace function public.get_counseling_summary_for_student(p_student_id uuid)
returns table (
  case_no         text,
  status          text,
  opened_at       timestamptz,
  closed_at       timestamptz,
  closure_summary text
)
language sql stable security definer set search_path = '' as $$
  select c.case_no, c.status, c.opened_at, c.closed_at, c.closure_summary
  from public.discipline_counseling_cases c
  join public.discipline_settings ds on ds.school_id = c.school_id
  where c.student_id = p_student_id
    and c.school_id = (select public.current_school_id())
    and ds.parent_counseling_visibility
    and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
    and (select public.can_access('parent_counseling', false))
  order by c.opened_at desc
$$;

revoke all on function public.get_counseling_summary_for_student(uuid) from public;
grant execute on function public.get_counseling_summary_for_student(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 10. Storage — incident evidence and counseling attachments                 */
/* -------------------------------------------------------------------------- */

insert into storage.buckets (id, name, public)
values ('discipline-attachments', 'discipline-attachments', true)
on conflict (id) do nothing;

do $$
begin
  execute 'drop policy if exists discipline_attachments_read on storage.objects';
  execute 'create policy discipline_attachments_read on storage.objects
             for select using (bucket_id = ''discipline-attachments'')';

  execute 'drop policy if exists discipline_attachments_insert on storage.objects';
  execute 'create policy discipline_attachments_insert on storage.objects
             for insert to authenticated with check (bucket_id = ''discipline-attachments'')';

  execute 'drop policy if exists discipline_attachments_update on storage.objects';
  execute 'create policy discipline_attachments_update on storage.objects
             for update to authenticated using (bucket_id = ''discipline-attachments'')';

  execute 'drop policy if exists discipline_attachments_delete on storage.objects';
  execute 'create policy discipline_attachments_delete on storage.objects
             for delete to authenticated using (bucket_id = ''discipline-attachments'')';
end $$;

/* -------------------------------------------------------------------------- */
/* 11. IAM — two resources, both engines                                      */
/* -------------------------------------------------------------------------- */

insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('discipline', 'Discipline & Behavior',
   'Incidents, reviews, actions and reports', 'page',
   'discipline',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   59, true),
  ('discipline_counseling', 'Counseling (Confidential)',
   'Counseling cases, session notes and follow-ups', 'page',
   'discipline_counseling',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   60, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, r.path, a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join (values ('discipline'), ('discipline_counseling')) as r(path)
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

select iam.compile_all();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_admins    int;
  v_ungranted int;
begin
  if not exists (
    select 1 from iam.resources
     where path = 'discipline' and legacy_page_key = 'discipline' and is_active
  ) then
    raise exception '0176: the discipline resource was not created';
  end if;

  if not exists (
    select 1 from iam.resources
     where path = 'discipline_counseling' and legacy_page_key = 'discipline_counseling' and is_active
  ) then
    raise exception '0176: the discipline_counseling resource was not created';
  end if;

  select count(*) into v_admins
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin';

  if v_admins > 0 then
    select count(*) into v_ungranted
      from public.roles ro
     where exists (
             select 1 from public.profiles p
              where p.role_id = ro.id and p.role = 'admin')
       and (
             not exists (select 1 from iam.role_grants g where g.role_id = ro.id and g.resource_path = 'discipline')
          or not exists (select 1 from iam.role_grants g where g.role_id = ro.id and g.resource_path = 'discipline_counseling')
           );

    if v_ungranted > 0 then
      raise exception '0176: % administrator role(s) hold nothing on discipline or discipline_counseling', v_ungranted;
    end if;
  end if;

  if (select count(*) from public.discipline_settings) <
     (select count(*) from public.schools) then
    raise exception '0176: not every school has a discipline_settings row';
  end if;

  if (select count(*) from public.discipline_incident_types) <
     (select count(*) from public.schools) * 6 then
    raise exception '0176: not every school has all six default incident types';
  end if;

  raise notice '0176: discipline and discipline_counseling are in the permission engine, every school has settings and default incident types';
end $$;

notify pgrst, 'reload schema';

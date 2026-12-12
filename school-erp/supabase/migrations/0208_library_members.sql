-- =============================================================================
-- 0208 — LIBRARY MANAGEMENT: members (increment L3 of the Library delivery
-- plan, docs/architecture/20-library-module.md).
--
-- A library member is not a new person — it is a student or a staff row (a
-- teacher is a staff row; there is no separate teachers table) wearing a
-- membership. `library_members` is a discriminated reference
-- (`member_type`, `member_id`), not a foreign key into two different tables
-- and not a copy of the person's data, matching Front Office's
-- `person_type`/`person_id` pattern (0154) for exactly the same reason: "a
-- target whose row is gone simply stops matching" is the honest behaviour,
-- and a school's own student/staff master stays the one place that data
-- lives (brief §8: "should preferably be integrated from the School ERP
-- rather than manually recreated").
--
-- Membership is school-wide, not per-library, matching 0206's decision that
-- Membership Types are shared across every library a school runs: a member
-- carries one membership record, usable at any library.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists public.library_members (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  member_type         text not null check (member_type in ('student', 'staff')),
  member_id           uuid not null,

  membership_type_id  uuid not null references public.library_membership_types(id) on delete restrict,
  status              text not null default 'active' check (status in ('active', 'inactive', 'blocked')),
  issued_at           date not null default current_date,
  blocked_reason      text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (school_id, member_type, member_id)
);

create index if not exists idx_library_members_membership_type on public.library_members (membership_type_id);
create index if not exists idx_library_members_status on public.library_members (school_id, status);

drop trigger if exists trg_library_members_touch on public.library_members;
create trigger trg_library_members_touch before update on public.library_members
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* Member list view — one row per member, the person's display fields        */
/* resolved from whichever table `member_type` points at.                    */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_library_members as
select
  m.id, m.school_id, m.member_type, m.member_id,
  m.membership_type_id, mt.name as membership_type_name,
  m.status, m.issued_at, m.blocked_reason,
  coalesce(
    s.first_name || coalesce(' ' || nullif(s.last_name, ''), ''),
    st.first_name || coalesce(' ' || nullif(st.last_name, ''), '')
  ) as display_name,
  coalesce(s.admission_no, st.employee_no) as identifier,
  s.class_name, s.section,
  st.department, st.designation,
  coalesce(s.photo_url, st.photo_url) as photo_url,
  (case when m.member_type = 'student' then s.id else st.id end) is null as person_missing
from public.library_members m
join public.library_membership_types mt on mt.id = m.membership_type_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id;

select public.apply_tenant_rls('library_members', 'library');

grant select on public.vw_library_members to authenticated;

/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_mtype    uuid;
  v_student  uuid;
  v_member   uuid;
  v_row      record;
begin
  insert into public.schools (name, code) values ('zz-probe-0208', 'zzp0208') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.library_membership_types (school_id, name, max_books, loan_period_days)
  values (v_school, 'Student', 2, 14) returning id into v_mtype;

  insert into public.students (school_id, academic_session_id, first_name, last_name, admission_no, class_name, section)
  values (v_school, v_session, 'Probe', 'Student', 'ADM-0208', 'V', 'A') returning id into v_student;

  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
  values (v_school, 'student', v_student, v_mtype) returning id into v_member;

  select * into v_row from public.vw_library_members where id = v_member;
  if v_row.display_name <> 'Probe Student' then
    raise exception '0208: expected display_name "Probe Student", got %', coalesce(v_row.display_name, 'null');
  end if;
  if v_row.identifier <> 'ADM-0208' then
    raise exception '0208: expected identifier ADM-0208, got %', coalesce(v_row.identifier, 'null');
  end if;
  if v_row.membership_type_name <> 'Student' then
    raise exception '0208: expected membership_type_name Student, got %', coalesce(v_row.membership_type_name, 'null');
  end if;
  if v_row.person_missing then
    raise exception '0208: person_missing should be false for a live student';
  end if;

  -- A second membership for the same person must be refused.
  begin
    insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_student, v_mtype);
    raise exception '0208: a duplicate membership for the same person was not refused';
  exception when unique_violation then
    null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0008 — OPERATIONS: attendance, promotion audit, communication, devices.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Attendance — one row per student per day
-- -----------------------------------------------------------------------------
create table if not exists public.attendance (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  student_id          uuid not null references public.students(id) on delete cascade,
  class_name          text,
  section             text,
  date                date not null,
  status              text not null default 'present'
    check (status in ('present', 'absent', 'late', 'leave', 'holiday')),
  remark              text,
  marked_by           uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (student_id, date),
  constraint attendance_not_future check (date <= current_date)
);

drop trigger if exists trg_attendance_touch on public.attendance;
create trigger trg_attendance_touch before update on public.attendance
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Promotion runs — an auditable record of each batch promotion
-- -----------------------------------------------------------------------------
create table if not exists public.promotion_runs (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  from_session_id    uuid references public.academic_sessions(id) on delete set null,
  to_session_id      uuid references public.academic_sessions(id) on delete set null,
  from_class_name    text,
  to_class_name      text,
  student_count      int not null default 0,
  performed_by       uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now()
);

-- Promote a batch of students atomically: copy each row forward into the target
-- session/class (new editable row) and mark the source rows as promoted, which
-- makes them read-only history for their year.
create or replace function public.promote_students(
  p_student_ids   uuid[],
  p_to_session_id uuid,
  p_to_class_name text
)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     int  := 0;
  v_from_session uuid;
  v_from_class   text;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to promote students';
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;

  -- The target session must belong to the caller's school.
  if not exists (
    select 1 from public.academic_sessions
    where id = p_to_session_id and school_id = v_school_id
  ) then
    raise exception 'Target session does not belong to this school';
  end if;

  select academic_session_id, class_name into v_from_session, v_from_class
  from public.students
  where id = p_student_ids[1] and school_id = v_school_id;

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name, gender,
    dob, email, phone, guardian_name, guardian_phone, father_name, mother_name,
    class_name, section, religion, blood_group, date_of_admission, status,
    promoted, username, login_enabled, photo_url, details, custom_fields
  )
  select
    s.school_id, p_to_session_id, s.admission_no, s.first_name, s.last_name, s.gender,
    s.dob, s.email, s.phone, s.guardian_name, s.guardian_phone, s.father_name, s.mother_name,
    p_to_class_name,
    null,              -- section is re-assigned in the new year
    s.religion, s.blood_group, s.date_of_admission, 'active',
    false, s.username, s.login_enabled, s.photo_url, s.details, s.custom_fields
  from public.students s
  where s.id = any (p_student_ids)
    and s.school_id = v_school_id
    and not s.promoted;

  get diagnostics v_count = row_count;

  update public.students
     set promoted = true
   where id = any (p_student_ids)
     and school_id = v_school_id
     and not promoted;

  insert into public.promotion_runs (
    school_id, from_session_id, to_session_id, from_class_name, to_class_name,
    student_count, performed_by)
  values (v_school_id, v_from_session, p_to_session_id, v_from_class, p_to_class_name,
          v_count, auth.uid());

  return v_count;
end $$;

grant execute on function public.promote_students(uuid[], uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Communication — notices / push campaigns
-- -----------------------------------------------------------------------------
create table if not exists public.communications (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  title        text not null,
  body         text not null,
  channel      text not null default 'push' check (channel in ('push', 'sms', 'email', 'notice')),
  audience     text not null default 'all'
    check (audience in ('all', 'students', 'staff', 'parents', 'class')),
  class_name   text,
  section      text,
  status       text not null default 'draft' check (status in ('draft', 'sent', 'failed')),
  sent_at      timestamptz,
  delivered_count int not null default 0,
  failed_count    int not null default 0,
  error        text,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

drop trigger if exists trg_communications_touch on public.communications;
create trigger trg_communications_touch before update on public.communications
  for each row execute function public.touch_updated_at();

-- Firebase Cloud Messaging registration tokens, one row per device.
create table if not exists public.device_tokens (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  token      text not null,
  platform   text not null default 'web' check (platform in ('web', 'ios', 'android')),
  audience   text not null default 'staff',
  last_seen  timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (token)
);

-- A user may always register / refresh their own device token.
alter table public.device_tokens enable row level security;

drop policy if exists device_tokens_select on public.device_tokens;
create policy device_tokens_select on public.device_tokens for select to authenticated
  using (profile_id = auth.uid() or (school_id = (select public.current_school_id())
                                     and (select public.is_school_admin())));

drop policy if exists device_tokens_insert on public.device_tokens;
create policy device_tokens_insert on public.device_tokens for insert to authenticated
  with check (profile_id = auth.uid() and school_id = (select public.current_school_id()));

drop policy if exists device_tokens_update on public.device_tokens;
create policy device_tokens_update on public.device_tokens for update to authenticated
  using (profile_id = auth.uid());

drop policy if exists device_tokens_delete on public.device_tokens;
create policy device_tokens_delete on public.device_tokens for delete to authenticated
  using (profile_id = auth.uid() or (select public.is_school_admin()));

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('attendance',     'attendance');
select public.apply_tenant_rls('communications', 'communication');

alter table public.promotion_runs enable row level security;
drop policy if exists promotion_runs_select on public.promotion_runs;
create policy promotion_runs_select on public.promotion_runs for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('promotion', false)));

create index if not exists idx_attendance_lookup
  on public.attendance(school_id, date, class_name, section);
create index if not exists idx_attendance_student
  on public.attendance(student_id, date desc);
create index if not exists idx_comms_school
  on public.communications(school_id, created_at desc);
create index if not exists idx_device_tokens_school
  on public.device_tokens(school_id, audience);
create index if not exists idx_promotion_runs_school
  on public.promotion_runs(school_id, created_at desc);

notify pgrst, 'reload schema';

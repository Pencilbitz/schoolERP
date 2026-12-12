-- =============================================================================
-- 0174 — FACE ATTENDANCE: a selfie, a consent record, and somebody to say yes.
--
-- Phase 9's last piece. This is NOT the biometric this school already has:
-- 0085-0097 gave eSSL wall terminals, where the face template lives on the
-- device and `/api/iclock` receives punches from it. This is the other kind —
-- a photograph taken on a phone, matched against a stored descriptor, for the
-- staff a terminal cannot reach: a driver starting from the depot, a teacher on
-- a field trip, a caretaker opening up before anybody else arrives.
--
-- The two coexist deliberately. A punch from either lands in
-- `staff_attendance_punches` and rolls into the same day, so a school can run
-- terminals for the building and phones for everyone else without keeping two
-- attendance registers.
--
-- ---------------------------------------------------------------------------
-- STAFF ONLY, and why that is a decision rather than an omission
--
-- `biometric_enrolments` covers staff AND students, and this table deliberately
-- does not. A child's face is biometric data belonging to a minor: under the
-- DPDP Act 2023 that requires VERIFIABLE PARENTAL consent, which is a different
-- record from the one below — it needs the guardian's identity, the means by
-- which it was verified, and a withdrawal path the guardian controls rather
-- than the subject. Hanging students off `consent_given_at` and calling it done
-- would look finished and be unlawful. When student face attendance is wanted,
-- it needs a guardian consent model designed on purpose; the parent portal
-- (0133) is where that would live.
--
-- ---------------------------------------------------------------------------
-- Consent is NOT NULL, and that is the point of the table
--
-- There is no way to enrol a face here without recording that the person agreed
-- and to which wording. That is not a formality — it is the difference between
-- a feature and a liability. `retain_until` states how long rather than leaving
-- it at "for ever", and `withdraw_face_consent` is the subject's own lever,
-- callable by them without anybody's permission.
--
-- ---------------------------------------------------------------------------
-- The threshold never leaves the server
--
-- `face_settings.match_threshold` is read by the matcher and by nothing that
-- answers a handset. A pass mark the phone holds is a pass mark the phone can
-- edit, and the entire value of the check is that the person being checked does
-- not control it. `my_face_status()` below returns what somebody may know about
-- their own enrolment and no threshold at all.
--
-- ---------------------------------------------------------------------------
-- What is stored where
--
--   * `face_enrolments.embedding` is the descriptor. Nullable, because the
--     descriptor is computed by whatever does the matching and this schema does
--     not presume which service that is.
--   * Photographs go in the PRIVATE `face-captures` bucket. Every other bucket
--     this app has is public, which is right for a school logo and completely
--     wrong for a face.
--   * A failed verification keeps its selfie too. A refused punch is exactly
--     the case somebody will want to look at.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Vocabulary
-- -----------------------------------------------------------------------------
do $$ begin
  create type public.face_enrolment_status as enum
    ('pending', 'approved', 'rejected', 'replaced', 'withdrawn');
exception when duplicate_object then null; end $$;

do $$ begin
  -- Every way a check can end, kept apart rather than collapsed into a
  -- boolean: "no face in the frame" and "a face that is not yours" are
  -- different problems and the person holding the phone needs to be told which.
  create type public.face_check_result as enum
    ('match', 'no_match', 'no_face', 'many_faces', 'liveness_failed',
     'poor_quality', 'not_enrolled', 'pending', 'skipped');
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 2. A private bucket
--
-- `public: false`, unlike every other bucket in this schema. A face served from
-- a public URL is a face anybody who guesses the path can download.
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('face-captures', 'face-captures', false)
on conflict (id) do update set public = false;

-- Reachable only by somebody who administers attendance. Not even the subject
-- reads their own photograph directly — the screens serve it through a signed
-- URL, which expires.
drop policy if exists face_captures_read on storage.objects;
create policy face_captures_read on storage.objects for select to authenticated
  using (bucket_id = 'face-captures' and (select public.can_do('attendance', 'view')));

drop policy if exists face_captures_write on storage.objects;
create policy face_captures_write on storage.objects for insert to authenticated
  with check (bucket_id = 'face-captures' and (select public.can_do('attendance', 'edit')));

drop policy if exists face_captures_delete on storage.objects;
create policy face_captures_delete on storage.objects for delete to authenticated
  using (bucket_id = 'face-captures' and (select public.can_do('attendance', 'edit')));


-- -----------------------------------------------------------------------------
-- 3. face_settings — one row per school
-- -----------------------------------------------------------------------------
create table if not exists public.face_settings (
  school_id        uuid primary key references public.schools(id) on delete cascade,

  /** Off until a school turns it on. Nothing accepts a face punch while false. */
  is_enabled       boolean not null default false,

  /**
   * Cosine similarity a match must reach, 0..1. SERVER SIDE ONLY — see the
   * header. 0.62 is a conservative starting point: it refuses more genuine
   * people than it admits impostors, which is the correct way round for a
   * setting a school will tune by watching the rejections.
   */
  match_threshold  numeric(4,3) not null default 0.620,

  require_liveness boolean not null default true,

  /** How long a capture is kept. Enforced by `purge_expired_face_data`. */
  retention_days   integer not null default 365,

  /**
   * The wording somebody agreed to. Changing it does NOT invalidate existing
   * consent — it records that new enrolments agreed to something different,
   * which is what makes an audit answerable years later.
   */
  consent_version  text not null default 'v1',

  /** How many separate captures an enrolment needs before it can be approved. */
  required_samples integer not null default 3,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint face_settings_threshold_check check (match_threshold between 0 and 1),
  constraint face_settings_retention_check check (retention_days between 1 and 3650),
  constraint face_settings_samples_check   check (required_samples between 1 and 10)
);

drop trigger if exists trg_face_settings_touch on public.face_settings;
create trigger trg_face_settings_touch before update on public.face_settings
  for each row execute function public.touch_updated_at();

insert into public.face_settings (school_id)
select s.id from public.schools s
on conflict (school_id) do nothing;


-- -----------------------------------------------------------------------------
-- 4. face_enrolments
--
-- Spelled the way `biometric_enrolments` is, so the two read as siblings.
-- -----------------------------------------------------------------------------
create table if not exists public.face_enrolments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  staff_id       uuid not null references public.staff(id) on delete cascade,

  /** The descriptor, once something computes one. Never the image. */
  embedding      bytea,
  model_version  text,
  quality_score  numeric(4,3),

  /** The reference photograph, in `face-captures`. */
  selfie_path    text,

  -- Not null, and the reason this table has this shape. An enrolment without a
  -- recorded consent is not an enrolment, it is a problem.
  consent_given_at timestamptz not null default now(),
  consent_version  text not null,
  /** Null means "until employment ends", which the exit path enforces. */
  retain_until     date,

  status         public.face_enrolment_status not null default 'pending',
  decided_by     uuid references public.staff(id) on delete set null,
  decided_at     timestamptz,
  decision_note  text,

  enrolled_by    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (id, school_id)
);

-- One APPROVED face per person. A replaced enrolment steps down to 'replaced'
-- before the new one is approved, so this never sees two.
create unique index if not exists face_enrolments_one_approved
  on public.face_enrolments (school_id, staff_id)
  where status = 'approved';

-- And one request in flight at a time, so a queue cannot fill with a person's
-- repeated attempts.
create unique index if not exists face_enrolments_one_pending
  on public.face_enrolments (school_id, staff_id)
  where status = 'pending';

create index if not exists idx_face_enrolments_queue
  on public.face_enrolments (school_id, status, created_at);

drop trigger if exists trg_face_enrolments_touch on public.face_enrolments;
create trigger trg_face_enrolments_touch before update on public.face_enrolments
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 5. face_enrolment_samples — several angles make a better enrolment
-- -----------------------------------------------------------------------------
create table if not exists public.face_enrolment_samples (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  enrolment_id  uuid not null,

  angle         text not null default 'front',
  selfie_path   text,
  embedding     bytea,
  quality_score numeric(4,3),

  created_at    timestamptz not null default now(),

  foreign key (enrolment_id, school_id)
    references public.face_enrolments (id, school_id) on delete cascade,

  constraint face_enrolment_samples_angle_check
    check (angle in ('front', 'left', 'right', 'up', 'down'))
);

create index if not exists idx_face_samples_enrolment
  on public.face_enrolment_samples (school_id, enrolment_id);


-- -----------------------------------------------------------------------------
-- 6. face_verifications — every check, including the refusals
-- -----------------------------------------------------------------------------
create table if not exists public.face_verifications (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  staff_id       uuid not null references public.staff(id) on delete cascade,

  enrolment_id   uuid references public.face_enrolments(id) on delete set null,
  /** The punch this produced, when it produced one. Null for a refusal. */
  punch_id       uuid references public.staff_attendance_punches(id) on delete set null,

  result         public.face_check_result not null default 'pending',
  matched        boolean,
  /** Cosine similarity, 0..1. Null when no face was found at all. */
  score          numeric(5,4),
  /** Recorded so a later threshold change cannot restate an old decision. */
  threshold_used numeric(4,3),

  -- What the handset checked on its own: a face present, one of them, eyes
  -- open, enough light. Identity is not among these, and cannot be.
  liveness_passed boolean,
  faces_found     smallint,

  selfie_path    text,
  captured_at    timestamptz not null default now(),

  latitude       numeric(9,6),
  longitude      numeric(9,6),
  device_hash    text,
  device_label   text,

  created_at     timestamptz not null default now(),

  constraint face_verifications_score_range
    check (score is null or score between 0 and 1)
);

create index if not exists idx_face_verifications_staff
  on public.face_verifications (school_id, staff_id, captured_at desc);
create index if not exists idx_face_verifications_recent
  on public.face_verifications (school_id, captured_at desc);


-- -----------------------------------------------------------------------------
-- 7. A punch can now come from a phone
--
-- `source` allowed 'device' and 'manual'. A face punch is neither: it is not a
-- terminal and it is not the office keying a correction, and collapsing it into
-- either would lose the ability to ask "how did this attendance arrive".
-- -----------------------------------------------------------------------------
alter table public.staff_attendance_punches
  drop constraint if exists staff_attendance_punches_source_check;
alter table public.staff_attendance_punches
  add constraint staff_attendance_punches_source_check
  check (source in ('device', 'manual', 'mobile_face'));


-- -----------------------------------------------------------------------------
-- 8. Tenancy
--
-- The subject reads their own enrolment and their own verification history —
-- being able to see why you were refused is the whole point of keeping the
-- refusals. Everything else needs the attendance grant.
--
-- No direct INSERT/UPDATE on enrolments: `request_face_enrolment`,
-- `decide_face_enrolment` and `withdraw_face_consent` are the only ways in, so
-- nobody can write their own `status = 'approved'`.
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('face_settings', 'attendance');

alter table public.face_enrolments enable row level security;
alter table public.face_enrolments force row level security;

drop policy if exists face_enrolments_select on public.face_enrolments;
create policy face_enrolments_select on public.face_enrolments
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('attendance', 'view'))
    )
  );

drop policy if exists face_enrolments_insert on public.face_enrolments;
drop policy if exists face_enrolments_update on public.face_enrolments;

alter table public.face_enrolment_samples enable row level security;
alter table public.face_enrolment_samples force row level security;

drop policy if exists face_enrolment_samples_select on public.face_enrolment_samples;
create policy face_enrolment_samples_select on public.face_enrolment_samples
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('attendance', 'view'))
      or exists (
        select 1 from public.face_enrolments e
         where e.id = enrolment_id and e.staff_id = (select iam.current_staff_id())
      )
    )
  );

alter table public.face_verifications enable row level security;
alter table public.face_verifications force row level security;

drop policy if exists face_verifications_select on public.face_verifications;
create policy face_verifications_select on public.face_verifications
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('attendance', 'view'))
    )
  );

-- Written by the ingest endpoint under the service role, which RLS does not
-- apply to. No policy means no client can forge a successful check.
drop policy if exists face_verifications_write on public.face_verifications;


-- -----------------------------------------------------------------------------
-- 9. request_face_enrolment — the subject asks
-- -----------------------------------------------------------------------------
create or replace function public.request_face_enrolment(
  p_selfie_path   text default null,
  p_quality_score numeric default null,
  p_model_version text default null
)
returns public.face_enrolments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school  uuid := public.current_school_id();
  v_staff   uuid := (select iam.current_staff_id());
  v_version text;
  v_days    integer;
  v_row     public.face_enrolments;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;

  select consent_version, retention_days into v_version, v_days
    from public.face_settings where school_id = v_school;

  if not coalesce((select is_enabled from public.face_settings where school_id = v_school), false) then
    raise exception 'Face attendance is not switched on for this school'
      using errcode = 'P0001';
  end if;

  -- One in flight at a time; the partial index says so too, but an error the
  -- person can read beats a constraint violation.
  if exists (
    select 1 from public.face_enrolments
     where school_id = v_school and staff_id = v_staff and status = 'pending'
  ) then
    raise exception 'You already have an enrolment waiting to be approved'
      using errcode = 'P0001';
  end if;

  insert into public.face_enrolments
    (school_id, staff_id, selfie_path, quality_score, model_version,
     consent_given_at, consent_version, retain_until, enrolled_by)
  values
    (v_school, v_staff, p_selfie_path, p_quality_score, p_model_version,
     now(), coalesce(v_version, 'v1'),
     (current_date + coalesce(v_days, 365)), (select auth.uid()))
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.request_face_enrolment(text, numeric, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 10. decide_face_enrolment — and never on your own face
--
-- The whole value of this step is that a SECOND person confirms the photograph
-- is who it claims to be. Somebody approving their own enrolment has confirmed
-- nothing, whatever grants they hold.
-- -----------------------------------------------------------------------------
create or replace function public.decide_face_enrolment(
  p_enrolment uuid,
  p_approve   boolean,
  p_note      text default null
)
returns public.face_enrolments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_actor  uuid := (select iam.current_staff_id());
  v_row    public.face_enrolments;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'approve') then
    raise exception 'You do not have permission to approve a face enrolment'
      using errcode = '42501';
  end if;

  select * into v_row from public.face_enrolments
   where id = p_enrolment and school_id = v_school;
  if v_row.id is null then
    raise exception 'No such enrolment' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'That enrolment has already been decided' using errcode = 'P0001';
  end if;
  if v_row.staff_id = v_actor then
    raise exception 'Somebody else has to approve your own face enrolment'
      using errcode = '42501';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why it was rejected' using errcode = 'P0001';
  end if;

  if p_approve then
    -- The one it replaces steps down FIRST, so the partial unique index on
    -- approved never sees two at once.
    update public.face_enrolments
       set status = 'replaced', updated_at = now()
     where school_id = v_school and staff_id = v_row.staff_id
       and status = 'approved' and id <> p_enrolment;
  end if;

  update public.face_enrolments set
    -- Cast explicitly: a bare literal is coerced from `unknown`, but a CASE
    -- resolves to `text`, which will not assign to an enum column.
    status        = (case when p_approve then 'approved' else 'rejected' end)::public.face_enrolment_status,
    decided_by    = v_actor,
    decided_at    = now(),
    decision_note = nullif(btrim(coalesce(p_note, '')), '')
  where id = p_enrolment
  returning * into v_row;

  return v_row;
end;
$$;

comment on function public.decide_face_enrolment(uuid, boolean, text) is
  'Approves or rejects a pending face enrolment. Requires attendance:approve, a '
  'reason to reject, and somebody other than the subject.';

grant execute on function public.decide_face_enrolment(uuid, boolean, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 11. withdraw_face_consent — the subject's own lever
--
-- Callable by the person themselves, with no grant and nobody's approval. A
-- consent that cannot be withdrawn was never consent. HR may also withdraw on
-- somebody's behalf, which is what an exit interview needs.
-- -----------------------------------------------------------------------------
create or replace function public.withdraw_face_consent(
  p_staff  uuid default null,
  p_reason text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_me     uuid := (select iam.current_staff_id());
  v_target uuid := coalesce(p_staff, (select iam.current_staff_id()));
  v_count  integer;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_target is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;
  if v_target <> v_me and not public.can_do('attendance', 'edit') then
    raise exception 'You may only withdraw your own face consent' using errcode = '42501';
  end if;

  update public.face_enrolments set
    status        = 'withdrawn',
    decision_note = coalesce(nullif(btrim(coalesce(p_reason, '')), ''), decision_note),
    updated_at    = now()
  where school_id = v_school
    and staff_id = v_target
    and status in ('pending', 'approved');

  get diagnostics v_count = row_count;

  -- The descriptors go now. The photographs are removed by the purge, which is
  -- what can reach storage; leaving the embedding behind would mean a
  -- withdrawn face could still be matched.
  update public.face_enrolments set embedding = null
   where school_id = v_school and staff_id = v_target and status = 'withdrawn';
  update public.face_enrolment_samples s set embedding = null
    from public.face_enrolments e
   where e.id = s.enrolment_id and e.school_id = v_school
     and e.staff_id = v_target and e.status = 'withdrawn';

  return v_count;
end;
$$;

grant execute on function public.withdraw_face_consent(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 12. my_face_status — what the app may know about its own user
--
-- Deliberately returns no threshold, no embedding and no other person's
-- anything. This is the shape a handset is allowed to see.
-- -----------------------------------------------------------------------------
create or replace function public.my_face_status()
returns table (
  enabled          boolean,
  status           text,
  enrolment_id     uuid,
  samples          integer,
  required_samples integer,
  consent_version  text,
  decided_at       timestamptz,
  decision_note    text
)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(f.is_enabled, false),
    coalesce(e.status::text, 'none'),
    e.id,
    coalesce((select count(*)::integer from public.face_enrolment_samples s
               where s.enrolment_id = e.id), 0),
    coalesce(f.required_samples, 3),
    coalesce(f.consent_version, 'v1'),
    e.decided_at,
    e.decision_note
  from public.face_settings f
  left join lateral (
    select * from public.face_enrolments x
     where x.school_id = f.school_id
       and x.staff_id = (select iam.current_staff_id())
       and x.status in ('pending', 'approved', 'rejected')
     order by case x.status when 'approved' then 0 when 'pending' then 1 else 2 end,
              x.created_at desc
     limit 1
  ) e on true
  where f.school_id = (select public.current_school_id());
$$;

grant execute on function public.my_face_status() to authenticated;


-- -----------------------------------------------------------------------------
-- 13. purge_expired_face_data — retention, enforced rather than promised
--
-- Returns the storage paths it orphaned so the caller can delete the objects;
-- Postgres cannot reach the bucket itself. Run from the same sweeper that
-- drives the other scheduled work.
-- -----------------------------------------------------------------------------
create or replace function public.purge_expired_face_data()
returns table (selfie_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_days   integer;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to purge face data' using errcode = '42501';
  end if;

  select retention_days into v_days from public.face_settings where school_id = v_school;
  v_days := coalesce(v_days, 365);

  return query
  with gone_verifications as (
    delete from public.face_verifications v
     where v.school_id = v_school
       and v.captured_at < now() - make_interval(days => v_days)
    returning v.selfie_path
  ),
  gone_samples as (
    delete from public.face_enrolment_samples s
     using public.face_enrolments e
     where e.id = s.enrolment_id
       and e.school_id = v_school
       and (e.status = 'withdrawn'
            or (e.retain_until is not null and e.retain_until < current_date))
    returning s.selfie_path
  ),
  gone_enrolments as (
    delete from public.face_enrolments e
     where e.school_id = v_school
       and (e.status = 'withdrawn'
            or (e.retain_until is not null and e.retain_until < current_date))
    returning e.selfie_path
  )
  select g.selfie_path from (
    select * from gone_verifications
    union all select * from gone_samples
    union all select * from gone_enrolments
  ) g
  where g.selfie_path is not null;
end;
$$;

grant execute on function public.purge_expired_face_data() to authenticated;


-- -----------------------------------------------------------------------------
-- 14. record_face_punch — what the ingest endpoint calls
--
-- Deliberately NOT granted to `authenticated`. It writes a verification and,
-- when the check passed, the punch that follows from it — which is precisely
-- what a signed-in user must not be able to do for themselves. The route holds
-- the service role and an HMAC secret; see `src/app/api/attendance/face`.
--
-- Idempotent on `(staff_id, punched_at, device_serial)`, which is the key
-- `staff_attendance_punches` already carries for the same reason: a handset
-- that retries after a dropped connection must not punch twice.
-- -----------------------------------------------------------------------------
create or replace function public.record_face_punch(
  p_school       uuid,
  p_staff        uuid,
  p_result       text,
  p_score        numeric default null,
  p_liveness     boolean default null,
  p_faces_found  smallint default null,
  p_selfie_path  text default null,
  p_captured_at  timestamptz default now(),
  p_latitude     numeric default null,
  p_longitude    numeric default null,
  p_device_hash  text default null,
  p_device_label text default null,
  p_punch_type   text default 'unknown'
)
returns public.face_verifications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settings public.face_settings;
  v_enrol    public.face_enrolments;
  v_result   public.face_check_result := p_result::public.face_check_result;
  v_matched  boolean;
  v_punch    uuid;
  v_row      public.face_verifications;
begin
  select * into v_settings from public.face_settings where school_id = p_school;
  if v_settings.school_id is null or not v_settings.is_enabled then
    raise exception 'Face attendance is not switched on for this school'
      using errcode = 'P0001';
  end if;

  select * into v_enrol from public.face_enrolments
   where school_id = p_school and staff_id = p_staff and status = 'approved';

  -- An unenrolled person is recorded as such rather than refused silently: the
  -- log is how somebody finds out their enrolment was never approved.
  if v_enrol.id is null then
    v_result := 'not_enrolled';
  end if;

  /**
   * The decision is made HERE, against the stored threshold — never taken from
   * the caller. The route may report a score; whether that score passes is not
   * the route's to say.
   */
  v_matched := v_result = 'match'
               and p_score is not null
               and p_score >= v_settings.match_threshold
               and (not v_settings.require_liveness or coalesce(p_liveness, false));

  if v_result = 'match' and not v_matched then
    v_result := case
      when v_settings.require_liveness and not coalesce(p_liveness, false) then 'liveness_failed'
      else 'no_match'
    end;
  end if;

  if v_matched then
    insert into public.staff_attendance_punches
      (school_id, staff_id, punched_at, punch_type, verify_mode,
       device_serial, source, note)
    values
      (p_school, p_staff, p_captured_at, coalesce(p_punch_type, 'unknown'), 'face',
       coalesce(p_device_hash, 'mobile'), 'mobile_face', 'Face attendance')
    on conflict (staff_id, punched_at, device_serial) do nothing
    returning id into v_punch;

    -- A retry finds the punch already there; the verification still records
    -- that a check happened, pointing at the punch that exists.
    if v_punch is null then
      select id into v_punch from public.staff_attendance_punches
       where staff_id = p_staff and punched_at = p_captured_at
         and device_serial = coalesce(p_device_hash, 'mobile');
    end if;
  end if;

  insert into public.face_verifications
    (school_id, staff_id, enrolment_id, punch_id, result, matched, score,
     threshold_used, liveness_passed, faces_found, selfie_path, captured_at,
     latitude, longitude, device_hash, device_label)
  values
    (p_school, p_staff, v_enrol.id, v_punch, v_result, v_matched, p_score,
     v_settings.match_threshold, p_liveness, p_faces_found, p_selfie_path,
     p_captured_at, p_latitude, p_longitude, p_device_hash, p_device_label)
  returning * into v_row;

  return v_row;
end;
$$;

-- Postgres grants EXECUTE to PUBLIC by default, so declining to grant is not
-- enough — 0170's verification block caught exactly this. Revoked explicitly:
-- a signed-in user who could call this could punch themselves in.
revoke all on function public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text) from public;
revoke all on function public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text) from anon;
revoke all on function public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text) from authenticated;


-- -----------------------------------------------------------------------------
-- 15. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_public  boolean;
begin
  foreach v_missing in array array[
    'public.request_face_enrolment(text, numeric, text)',
    'public.decide_face_enrolment(uuid, boolean, text)',
    'public.withdraw_face_consent(uuid, text)',
    'public.my_face_status()',
    'public.purge_expired_face_data()',
    'public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text)'
  ] loop
    if to_regprocedure(v_missing) is null then
      raise exception '0174: % was not created', v_missing;
    end if;
  end loop;

  -- THE assertion for this migration. If a signed-in user can call
  -- record_face_punch, they can write their own attendance.
  if has_function_privilege('authenticated',
       'public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text)',
       'execute') then
    raise exception '0174: record_face_punch is executable by authenticated — '
      'anybody could punch themselves in';
  end if;

  -- A face bucket that is public is a face anybody can download.
  select public into v_public from storage.buckets where id = 'face-captures';
  if v_public is null then
    raise exception '0174: the face-captures bucket was not created';
  end if;
  if v_public then
    raise exception '0174: face-captures is a PUBLIC bucket — faces would be '
      'downloadable by anybody who guessed the path';
  end if;

  -- Enrolments must not be writable directly, or somebody approves their own.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'face_enrolments'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'ALL')
  ) then
    raise exception '0174: face_enrolments has a direct write policy — a person '
      'could approve their own face';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'face_verifications'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'ALL')
  ) then
    raise exception '0174: face_verifications has a direct write policy';
  end if;

  -- Consent cannot be optional.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'face_enrolments'
       and column_name in ('consent_given_at', 'consent_version')
       and is_nullable = 'YES'
  ) then
    raise exception '0174: consent columns are nullable — an enrolment could be '
      'recorded without one';
  end if;

  raise notice '0174: face attendance in place, staff only, bucket private';
end $$;

notify pgrst, 'reload schema';

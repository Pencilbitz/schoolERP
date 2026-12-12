-- =============================================================================
-- 0646 — a face is checked on the server, from the phone, the desk and the door
--
-- ── What was asked ───────────────────────────────────────────────────────────
-- "In the CRM we have biometric face attendance — build the same in the ERP,
-- web and app both, but as per the ERP's configurations."
--
-- 0174 laid the tables for face attendance and stopped short of the part that
-- recognises anybody: `face_enrolments.embedding` was "nullable, because the
-- descriptor is computed by whatever does the matching", and nothing ever
-- computed one. Its ingest route took a SCORE from the handset and compared it
-- with the threshold — a phone that could say "0.99" could punch anybody in.
--
-- This is the CRM's design (its 0093-0738), proven there in daily use, moved
-- onto the ERP's own tables, permissions and settings:
--
--   * The phone or browser turns a camera frame into 192 numbers (MobileFaceNet,
--     the same model file on both, `mobilefacenet-192@1`). It never decides
--     whether they match.
--   * `verify_face` compares them with the person's approved captures HERE,
--     against `face_settings.match_threshold`, and never returns the score or
--     the threshold.
--   * `face_punch` spends one successful check on one punch, within 120 seconds,
--     on the surface that took it. The punch lands in `staff_attendance_punches`
--     and rolls into the day exactly as an eSSL terminal's does (0085's
--     trigger), so a school can run wall terminals and phones side by side.
--   * Enrolment is three poses (front, left, right) in one submit, held to the
--     school's quality floors, and approved by somebody else who holds
--     `attendance:approve` — never by the person whose face it is.
--   * A face kiosk: a tablet at the gate, opened by a secret link, that
--     recognises whoever stands in front of it (1:N) and punches them in or
--     out. Service role only; the route holds the link.
--
-- ── The ERP's configuration, not the CRM's ──────────────────────────────────
-- The CRM keeps these on `attendance_policies` and `company_members`. The ERP
-- already has `face_settings`, one row per school, and that is where they go:
-- the quality floors, the enrolment agreement bar and "allow a desk punch"
-- are new columns beside `is_enabled` and `match_threshold`. A campus point and
-- radius stand in for the CRM's geofences, which the ERP does not have. The
-- per-person overrides (desk punch always/never, left out of the kiosk) are one
-- small table, `face_staff_options`.
--
-- `match_threshold` defaults to 0.70, the figure the CRM measured for this
-- model. Schools still on 0174's untouched 0.62 move to 0.70: until today no
-- descriptor existed, so that number has never decided anything.
--
-- ── What is retired ─────────────────────────────────────────────────────────
-- `record_face_punch` (the score-trusting ingest) and `request_face_enrolment`
-- (one photograph, no descriptor, an enrolment nothing could ever match) are
-- dropped, with the route that called the first. `my_face_status` changes its
-- return shape to jsonb; no client called the old one (checked: web and app).
--
-- ── Spelling ────────────────────────────────────────────────────────────────
-- The ERP's tables are `face_enrolment*` (one L), unlike the CRM's
-- `face_enrollment*`. The sample payload keys are `descriptor`, `selfie_path`,
-- `quality`, `angle` — and here a sample WITHOUT a descriptor is refused, the
-- CRM's 0556 lesson (a submit that stores nothing looks like a success).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Arithmetic
-- -----------------------------------------------------------------------------

-- Cosine similarity of two descriptors, clamped to 0..1. Null when the lengths
-- differ — a descriptor from another model is "cannot compare", never a
-- stranger. Set-based rather than a plpgsql loop: the kiosk scores every
-- approved face in the school on each scan.
create or replace function public.face_cosine(a real[], b real[])
returns double precision
language sql
immutable parallel safe strict
set search_path = public
as $$
  select case
           when array_length(a, 1) is distinct from array_length(b, 1) then null
           when s.na is null or s.nb is null or s.na = 0 or s.nb = 0 then null
           else least(1.0, greatest(0.0, s.dot / (sqrt(s.na) * sqrt(s.nb))))
         end
    from (select sum(x::float8 * y::float8) as dot,
                 sum(x::float8 * x::float8) as na,
                 sum(y::float8 * y::float8) as nb
            from unnest(a, b) as t(x, y)) s
$$;

grant execute on function public.face_cosine(real[], real[]) to authenticated;

-- Great-circle distance in metres. For the campus check only.
create or replace function public.face_distance_m(
  p_lat1 numeric, p_lng1 numeric, p_lat2 numeric, p_lng2 numeric
)
returns double precision
language sql
immutable parallel safe strict
set search_path = public
as $$
  select 6371000 * 2 * asin(sqrt(
           power(sin(radians((p_lat2 - p_lat1)::float8) / 2), 2)
           + cos(radians(p_lat1::float8)) * cos(radians(p_lat2::float8))
             * power(sin(radians((p_lng2 - p_lng1)::float8) / 2), 2)))
$$;

grant execute on function public.face_distance_m(numeric, numeric, numeric, numeric) to authenticated;

-- A score or quality clamped to 0..1 and four places, and NULL kept NULL —
-- `greatest(null, 0)` is 0 in Postgres, which would file "no face found" as a
-- score of nought.
create or replace function public.face_unit(p double precision)
returns numeric
language sql
immutable parallel safe
set search_path = public
as $$
  select case when p is null then null
              else round(least(greatest(p, 0), 1)::numeric, 4) end
$$;

grant execute on function public.face_unit(double precision) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. face_settings — the school's configuration grows the CRM's knobs
-- -----------------------------------------------------------------------------
alter table public.face_settings
  -- Each of the three registration photos must reach this (CRM 0492: 0.40).
  add column if not exists capture_min_quality     numeric(4,3) not null default 0.400,
  -- The front one, which every check is measured against first, this (0.70).
  add column if not exists front_min_quality       numeric(4,3) not null default 0.700,
  -- The front capture must agree with the side ones at least this well before
  -- the enrolment can be approved. Two different people score 0.1-0.3.
  add column if not exists enrolment_min_agreement numeric(4,3) not null default 0.550,
  -- A browser punch from a laptop. Off by default: a desk is shared, and two
  -- people can take turns in front of one camera. See the web design notes.
  add column if not exists web_punch_allowed       boolean not null default false,
  -- The campus check. Off until a school sets a point and turns it on.
  add column if not exists location_required       boolean not null default false,
  add column if not exists campus_latitude         numeric(9,6),
  add column if not exists campus_longitude        numeric(9,6),
  add column if not exists campus_radius_m         integer not null default 150,
  -- A fix vaguer than this is "cannot tell", which refuses rather than guesses.
  add column if not exists max_accuracy_m          integer not null default 100;

do $$ begin
  alter table public.face_settings add constraint face_settings_quality_check
    check (capture_min_quality between 0 and 1
       and front_min_quality between 0 and 1
       and enrolment_min_agreement between 0 and 1);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.face_settings add constraint face_settings_campus_check
    check ((campus_latitude is null) = (campus_longitude is null)
       and (campus_latitude is null or campus_latitude between -90 and 90)
       and (campus_longitude is null or campus_longitude between -180 and 180)
       and campus_radius_m between 20 and 5000
       and max_accuracy_m between 10 and 2000
       and (not location_required or campus_latitude is not null));
exception when duplicate_object then null; end $$;

alter table public.face_settings alter column match_threshold set default 0.700;
alter table public.face_settings alter column required_samples set default 3;

-- See the header: 0.62 never decided anything, because nothing could match.
update public.face_settings set match_threshold = 0.700 where match_threshold = 0.620;

-- A school created after 0174 has no row; give every school one, off.
insert into public.face_settings (school_id)
select s.id from public.schools s
on conflict (school_id) do nothing;


-- -----------------------------------------------------------------------------
-- 3. The descriptors themselves
-- -----------------------------------------------------------------------------
alter table public.face_enrolments
  add column if not exists descriptor       real[],
  add column if not exists descriptor_model text,
  add column if not exists angle            text,
  -- The lowest agreement between any two of the three poses, for the queue.
  add column if not exists self_similarity  numeric(5,4);

alter table public.face_enrolment_samples
  add column if not exists descriptor       real[],
  add column if not exists descriptor_model text,
  add column if not exists captured_at      timestamptz not null default now(),
  -- An 'auto' sample remembers the check it was learned from.
  add column if not exists learned_from     uuid references public.face_verifications(id) on delete set null;

-- 'look' is a capture the person added themselves (with glasses, say, CRM 0681);
-- 'auto' is one learned from a confident match at the door (CRM 0738).
alter table public.face_enrolment_samples
  drop constraint if exists face_enrolment_samples_angle_check;
alter table public.face_enrolment_samples
  add constraint face_enrolment_samples_angle_check
  check (angle in ('front', 'left', 'right', 'up', 'down', 'look', 'auto'));

do $$ begin
  alter table public.face_enrolment_samples add constraint face_enrolment_samples_descriptor_len
    check (descriptor is null or array_length(descriptor, 1) between 32 and 1024);
exception when duplicate_object then null; end $$;

create index if not exists idx_face_samples_learned
  on public.face_enrolment_samples (enrolment_id, angle, created_at desc);

alter table public.face_verifications
  add column if not exists descriptor_model   text,
  -- Which surface took the photograph. A check earned in the app cannot be
  -- spent by a browser, and vice versa (CRM 0556).
  add column if not exists surface            text not null default 'handset',
  -- Spent: one check buys one punch.
  add column if not exists consumed_at        timestamptz,
  add column if not exists registration_score numeric(5,4),
  add column if not exists matched_by         text,
  add column if not exists accuracy_m         real,
  add column if not exists kiosk_id           uuid;

do $$ begin
  alter table public.face_verifications add constraint face_verifications_surface_check
    check (surface in ('handset', 'web', 'kiosk'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.face_verifications add constraint face_verifications_matched_by_check
    check (matched_by is null or matched_by in ('registration', 'look', 'auto', 'kiosk'));
exception when duplicate_object then null; end $$;

-- verify_face's rate limit reads the last minute of one person's checks.
create index if not exists idx_face_verifications_staff_created
  on public.face_verifications (staff_id, created_at desc);


-- -----------------------------------------------------------------------------
-- 4. A punch can come from the phone, the desk or the door
-- -----------------------------------------------------------------------------
alter table public.staff_attendance_punches
  drop constraint if exists staff_attendance_punches_source_check;
alter table public.staff_attendance_punches
  add constraint staff_attendance_punches_source_check
  check (source in ('device', 'manual', 'mobile_face', 'web_face', 'kiosk_face'));


-- -----------------------------------------------------------------------------
-- 5. Per-person overrides
--
-- The CRM's `company_members.web_punch` (0556) and its kiosk skip list (0735),
-- in one row per person who differs from the school's setting. No row is
-- "the school's setting".
-- -----------------------------------------------------------------------------
create table if not exists public.face_staff_options (
  school_id  uuid not null references public.schools(id) on delete cascade,
  staff_id   uuid not null references public.staff(id) on delete cascade,
  -- 'always' gives one person a desk punch with the school's switch off;
  -- 'never' takes it from one person with the switch on.
  web_punch  text not null default 'default'
               check (web_punch in ('default', 'always', 'never')),
  -- False keeps this person out of the kiosk's 1:N search (a twin, or somebody
  -- HR has found the kiosk confuses with a colleague).
  use_kiosk  boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (school_id, staff_id)
);

alter table public.face_staff_options enable row level security;
alter table public.face_staff_options force row level security;

drop policy if exists face_staff_options_select on public.face_staff_options;
create policy face_staff_options_select on public.face_staff_options
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (staff_id = (select iam.current_staff_id())
         or (select public.can_do('attendance', 'view')))
  );
-- Written only through set_face_staff_option.
revoke insert, update, delete on public.face_staff_options from anon, authenticated;
revoke all on public.face_staff_options from anon;


-- -----------------------------------------------------------------------------
-- 6. The face kiosk
-- -----------------------------------------------------------------------------
create table if not exists public.face_kiosks (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 1 and 60),
  -- SHA-256 of the link's secret. The secret itself is never stored here.
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Ask "punch out now?" when somebody leaves well before their shift ends.
  ask_before_out boolean not null default true,
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  last_seen_at   timestamptz,
  last_alive_at  timestamptz,
  app_version    text,
  revoked_at     timestamptz,
  revoked_by     uuid references public.profiles(id) on delete set null
);

create index if not exists idx_face_kiosks_school on public.face_kiosks (school_id);

drop trigger if exists trg_face_kiosks_touch on public.face_kiosks;
create trigger trg_face_kiosks_touch before update on public.face_kiosks
  for each row execute function public.touch_updated_at();

alter table public.face_kiosks enable row level security;
alter table public.face_kiosks force row level security;
drop policy if exists face_kiosks_select on public.face_kiosks;
create policy face_kiosks_select on public.face_kiosks
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_do('attendance', 'view')));
revoke insert, update, delete on public.face_kiosks from anon, authenticated;
revoke all on public.face_kiosks from anon;

-- The link's secret, kept so the office can copy the link again. Readable only
-- through face_kiosk_link_key (attendance:edit); no policy, no grant.
create table if not exists public.face_kiosk_keys (
  kiosk_id   uuid primary key references public.face_kiosks(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  link_key   text not null,
  updated_at timestamptz not null default now()
);
alter table public.face_kiosk_keys enable row level security;
alter table public.face_kiosk_keys force row level security;
revoke all on public.face_kiosk_keys from anon, authenticated;

-- Every look at the kiosk, including the ones that punched nobody.
create table if not exists public.face_kiosk_scans (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  kiosk_id       uuid not null references public.face_kiosks(id) on delete cascade,
  staff_id       uuid references public.staff(id) on delete set null,
  other_staff_id uuid references public.staff(id) on delete set null,
  result         text not null check (result in
                   ('no_face', 'no_match', 'duplicate', 'unsure', 'recent', 'asked_out', 'punched')),
  punch_type     text,
  punch_id       uuid references public.staff_attendance_punches(id) on delete set null,
  score          numeric(5,4),
  runner_up      numeric(5,4),
  client_scan_id text,
  detail         jsonb,
  created_at     timestamptz not null default now()
);

create index if not exists idx_face_kiosk_scans_kiosk
  on public.face_kiosk_scans (kiosk_id, created_at desc);
create index if not exists idx_face_kiosk_scans_school
  on public.face_kiosk_scans (school_id, created_at desc);
create index if not exists idx_face_kiosk_scans_replay
  on public.face_kiosk_scans (kiosk_id, client_scan_id) where client_scan_id is not null;

alter table public.face_kiosk_scans enable row level security;
alter table public.face_kiosk_scans force row level security;
drop policy if exists face_kiosk_scans_select on public.face_kiosk_scans;
create policy face_kiosk_scans_select on public.face_kiosk_scans
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_do('attendance', 'view')));
revoke insert, update, delete on public.face_kiosk_scans from anon, authenticated;
revoke all on public.face_kiosk_scans from anon;

do $$ begin
  alter table public.face_verifications add constraint face_verifications_kiosk_id_fkey
    foreign key (kiosk_id) references public.face_kiosks(id) on delete set null;
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 7. Storage — a person may upload into their own folder
--
-- 0174/0395 let only `attendance:edit` write to `face-captures`, which left an
-- ordinary teacher unable to upload their own enrolment photographs. Their own
-- folder, `<school>/<staff>/…`, and nothing else. Reading stays with the
-- office: the subject does not read their own photographs back.
-- -----------------------------------------------------------------------------
drop policy if exists face_captures_own_insert on storage.objects;
create policy face_captures_own_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'face-captures'
    and (storage.foldername(name))[1] = (select public.current_school_id())::text
    and (storage.foldername(name))[2] = (select iam.current_staff_id())::text
  );


-- -----------------------------------------------------------------------------
-- 8. Agreement between the registration photographs
-- -----------------------------------------------------------------------------
create or replace function public.face_self_similarity(p_enrolment uuid)
returns numeric
language sql stable security definer
set search_path = public
as $$
  select min(public.face_cosine(a.descriptor, b.descriptor))::numeric
    from public.face_enrolment_samples a
    join public.face_enrolment_samples b
      on b.enrolment_id = a.enrolment_id and b.id > a.id
   where a.enrolment_id = p_enrolment
     and a.angle in ('front', 'left', 'right', 'up', 'down')
     and b.angle in ('front', 'left', 'right', 'up', 'down')
     and a.descriptor is not null and b.descriptor is not null
     and public.face_cosine(a.descriptor, b.descriptor) is not null;
$$;

-- The front capture against the best of the others.
create or replace function public.face_front_agreement(p_enrolment uuid)
returns numeric
language sql stable security definer
set search_path = public
as $$
  select max(public.face_cosine(f.descriptor, o.descriptor))::numeric
    from public.face_enrolment_samples f
    join public.face_enrolment_samples o
      on o.enrolment_id = f.enrolment_id and o.id <> f.id
   where f.enrolment_id = p_enrolment
     and f.angle = 'front'
     and o.angle in ('left', 'right', 'up', 'down')
     and f.descriptor is not null and o.descriptor is not null
     and public.face_cosine(f.descriptor, o.descriptor) is not null;
$$;

-- The front capture against the WORST of the others — what approval is judged
-- on (CRM 0738). A front that matches one side and not the other is two people
-- as often as it is one.
create or replace function public.face_front_worst_agreement(p_enrolment uuid)
returns table (angle text, agreement numeric)
language sql stable security definer
set search_path = public
as $$
  select o.angle, public.face_cosine(f.descriptor, o.descriptor)::numeric
    from public.face_enrolment_samples f
    join public.face_enrolment_samples o
      on o.enrolment_id = f.enrolment_id and o.id <> f.id
   where f.enrolment_id = p_enrolment
     and f.angle = 'front'
     and o.angle in ('left', 'right', 'up', 'down')
     and f.descriptor is not null and o.descriptor is not null
     and public.face_cosine(f.descriptor, o.descriptor) is not null
   order by 2 asc
   limit 1;
$$;

-- Internal: they take any enrolment id. Only the definer functions below call
-- them, and those run as the owner.
revoke all on function public.face_self_similarity(uuid) from public, anon, authenticated;
revoke all on function public.face_front_agreement(uuid) from public, anon, authenticated;
revoke all on function public.face_front_worst_agreement(uuid) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 9. Who is told
-- -----------------------------------------------------------------------------

-- Everybody in the caller's school who may approve attendance: administrators, and
-- holders of `attendance` with the approve grant on any role they carry.
create or replace function public.face_approver_profiles()
returns uuid[]
language sql stable security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct p.id), '{}'::uuid[])
    from public.profiles p
   where p.school_id = public.current_school_id()
     and p.is_active
     and (
       p.role = 'admin'
       or exists (
         select 1 from public.role_permissions rp
          where rp.page_key = 'attendance'
            and rp.can_view and rp.can_approve
            and (rp.role_id = p.role_id
                 or rp.role_id in (select ra.role_id from iam.role_assignments ra
                                    where ra.profile_id = p.id))
       )
     );
$$;

revoke all on function public.face_approver_profiles() from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 10. my_face_status — everything a phone or a dashboard may know about its
--     own user, and nothing about anybody else. No threshold, no score.
-- -----------------------------------------------------------------------------
drop function if exists public.my_face_status();

create function public.my_face_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_school   uuid := public.current_school_id();
  v_staff    uuid := (select iam.current_staff_id());
  v_set      public.face_settings;
  v_row      public.face_enrolments;
  v_opt      public.face_staff_options;
  v_day      public.staff_attendance_days;
  v_date     date := (now() at time zone 'Asia/Kolkata')::date;
  v_samples  integer := 0;
  v_looks    integer := 0;
  v_agree    numeric;
  v_approved uuid;
  v_web      boolean;
  v_last     text;
  v_last_at  timestamptz;
  v_active   boolean;
begin
  if v_school is null then
    return null;
  end if;

  select * into v_set from public.face_settings where school_id = v_school;

  if v_staff is null then
    return jsonb_build_object(
      'enabled', coalesce(v_set.is_enabled, false),
      'linked', false,
      'status', 'none');
  end if;

  select s.status = 'active' into v_active from public.staff s where s.id = v_staff;

  select * into v_row from public.face_enrolments
   where school_id = v_school and staff_id = v_staff
     and status in ('pending', 'approved', 'rejected')
   order by case status when 'pending' then 0 when 'approved' then 1 else 2 end,
            created_at desc
   limit 1;

  select id into v_approved from public.face_enrolments
   where school_id = v_school and staff_id = v_staff and status = 'approved';

  if v_row.id is not null then
    select count(*) into v_samples from public.face_enrolment_samples
     where enrolment_id = v_row.id and angle in ('front', 'left', 'right', 'up', 'down');
    v_agree := public.face_front_agreement(v_row.id);
  end if;

  if v_approved is not null then
    select count(*) into v_looks from public.face_enrolment_samples
     where enrolment_id = v_approved and angle = 'look';
  end if;

  select * into v_opt from public.face_staff_options
   where school_id = v_school and staff_id = v_staff;

  v_web := case coalesce(v_opt.web_punch, 'default')
             when 'always' then true
             when 'never' then false
             else coalesce(v_set.web_punch_allowed, false)
           end;

  select * into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = v_date;

  -- The last in or out today, from any surface — a terminal's 'unknown' punch
  -- says nothing about which comes next.
  select p.punch_type, p.punched_at into v_last, v_last_at
    from public.staff_attendance_punches p
   where p.staff_id = v_staff
     and p.punched_at >= (v_date::timestamp at time zone 'Asia/Kolkata')
     and p.punched_at <  ((v_date + 1)::timestamp at time zone 'Asia/Kolkata')
     and p.punch_type in ('in', 'out')
   order by p.punched_at desc
   limit 1;

  return jsonb_build_object(
    'enabled',               coalesce(v_set.is_enabled, false),
    'linked',                true,
    'active',                coalesce(v_active, false),
    'staff_id',              v_staff,
    'status',                coalesce(v_row.status::text, 'none'),
    'enrolment_id',          v_row.id,
    'has_approved',          v_approved is not null,
    'submitted_at',          v_row.created_at,
    'decided_at',            v_row.decided_at,
    'decision_note',         case when v_row.status = 'rejected' then v_row.decision_note end,
    'consent_version',       coalesce(v_set.consent_version, 'v1'),
    'captures_required',     3,
    'captures',              v_samples,
    'looks',                 v_looks,
    'agreement',             v_agree,
    'agreement_required',    case when v_agree is not null then v_set.enrolment_min_agreement end,
    'capture_quality_floor', coalesce(v_set.capture_min_quality, 0.40),
    'front_quality_floor',   coalesce(v_set.front_min_quality, 0.70),
    'require_liveness',      coalesce(v_set.require_liveness, true),
    'web_punch',             v_web,
    'location_required',     coalesce(v_set.location_required, false)
                               and v_set.campus_latitude is not null,
    'today', jsonb_build_object(
      'date',      v_date,
      'status',    v_day.status,
      'first_in',  v_day.first_in,
      'last_out',  case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
      'punches',   coalesce(v_day.punches, 0),
      'last_type', v_last,
      'last_at',   v_last_at),
    'next_punch', case when v_last = 'in' then 'out' else 'in' end
  );
end;
$$;

revoke all on function public.my_face_status() from public, anon;
grant execute on function public.my_face_status() to authenticated;


-- -----------------------------------------------------------------------------
-- 11. submit_face_enrolment — three poses, one submit
-- -----------------------------------------------------------------------------
drop function if exists public.request_face_enrolment(text, numeric, text);

create or replace function public.submit_face_enrolment(
  p_consent_version text,
  p_model           text,
  p_samples         jsonb
)
returns public.face_enrolments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school  uuid := public.current_school_id();
  v_staff   uuid := (select iam.current_staff_id());
  v_set     public.face_settings;
  v_row     public.face_enrolments;
  v_sample  jsonb;
  v_best    jsonb;
  v_bad     jsonb;
  v_count   integer;
  v_angles  integer;
  v_floor   numeric;
  v_front   numeric;
  v_prefix  text;
  v_who     text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff where id = v_staff and status = 'active') then
    raise exception 'Your staff record is not active' using errcode = '42501';
  end if;

  select * into v_set from public.face_settings where school_id = v_school;
  if not coalesce(v_set.is_enabled, false) then
    raise exception 'Face attendance is not switched on for this school' using errcode = 'P0001';
  end if;

  if coalesce(btrim(p_consent_version), '') = '' then
    -- Reachable only by a client that skipped the consent screen.
    raise exception 'Face enrolment requires a recorded consent' using errcode = 'P0001';
  end if;
  if coalesce(btrim(p_model), '') = '' then
    raise exception 'Face enrolment needs the face model''s name. Update the app.' using errcode = 'P0001';
  end if;
  if p_samples is null or jsonb_typeof(p_samples) <> 'array' then
    raise exception 'Face enrolment needs its captures' using errcode = 'P0001';
  end if;

  select count(*) into v_count from jsonb_array_elements(p_samples);
  if v_count <> 3 then
    raise exception 'Face enrolment needs three captures, not %', v_count using errcode = 'P0001';
  end if;

  select count(distinct s->>'angle') into v_angles
    from jsonb_array_elements(p_samples) s
   where s->>'angle' in ('front', 'left', 'right');
  if v_angles <> 3 then
    raise exception 'The three captures must be front, left and right' using errcode = 'P0001';
  end if;

  -- Every capture carries its 192 numbers. A sample without them would be
  -- written, queued, approved — and could never match anybody.
  if exists (
    select 1 from jsonb_array_elements(p_samples) s
     where case when jsonb_typeof(s->'descriptor') = 'array'
                then jsonb_array_length(s->'descriptor') <> 192
                else true end
  ) then
    raise exception 'A capture is missing its face reading. Take it again.' using errcode = 'P0001';
  end if;

  v_prefix := v_school::text || '/' || v_staff::text || '/';
  if exists (
    select 1 from jsonb_array_elements(p_samples) s
     where s->>'selfie_path' is not null
       and left(s->>'selfie_path', length(v_prefix)) <> v_prefix
  ) then
    raise exception 'A photograph is not in your own folder' using errcode = 'P0001';
  end if;

  v_floor := coalesce(v_set.capture_min_quality, 0);
  v_front := coalesce(v_set.front_min_quality, 0);

  select s into v_bad
    from jsonb_array_elements(p_samples) s
   where (s->>'quality') is not null and (s->>'quality')::numeric < v_floor
   order by (s->>'quality')::numeric
   limit 1;
  if v_bad is not null then
    raise exception
      'The % capture is too unclear to use: it scored % and needs at least %. '
      'Take that one again with more light on your face, holding still, nothing covering it.',
      v_bad->>'angle', round((v_bad->>'quality')::numeric, 2), v_floor
      using errcode = 'P0001';
  end if;

  select s into v_bad
    from jsonb_array_elements(p_samples) s
   where s->>'angle' = 'front'
     and (s->>'quality') is not null and (s->>'quality')::numeric < v_front
   limit 1;
  if v_bad is not null then
    raise exception
      'The front capture scored % and needs at least %. Every face check is measured '
      'against it first, so look straight at the camera and take it again.',
      round((v_bad->>'quality')::numeric, 2), v_front
      using errcode = 'P0001';
  end if;

  -- A second request replaces the first REQUEST. The approved face stays: the
  -- person keeps punching with the face somebody vouched for until the new one
  -- is approved in its turn.
  update public.face_enrolments
     set status = 'replaced', updated_at = now()
   where school_id = v_school and staff_id = v_staff and status = 'pending';

  -- The clearest capture becomes the enrolment's own — the one the queue shows.
  select s into v_best
    from jsonb_array_elements(p_samples) s
   order by (s->>'angle' = 'front') desc, coalesce((s->>'quality')::numeric, 0) desc
   limit 1;

  insert into public.face_enrolments (
    school_id, staff_id, selfie_path, quality_score, model_version,
    descriptor, descriptor_model, angle,
    consent_given_at, consent_version, retain_until, enrolled_by, status
  )
  values (
    v_school, v_staff,
    v_best->>'selfie_path',
    public.face_unit((v_best->>'quality')::numeric),
    p_model,
    (select array_agg(x::real) from jsonb_array_elements_text(v_best->'descriptor') x),
    p_model,
    v_best->>'angle',
    now(), btrim(p_consent_version),
    current_date + coalesce(v_set.retention_days, 365),
    auth.uid(), 'pending'
  )
  returning * into v_row;

  for v_sample in select * from jsonb_array_elements(p_samples) loop
    insert into public.face_enrolment_samples (
      school_id, enrolment_id, angle, selfie_path, quality_score,
      descriptor, descriptor_model, captured_at
    )
    values (
      v_school, v_row.id, v_sample->>'angle', v_sample->>'selfie_path',
      public.face_unit((v_sample->>'quality')::numeric),
      (select array_agg(x::real) from jsonb_array_elements_text(v_sample->'descriptor') x),
      p_model,
      coalesce((v_sample->>'captured_at')::timestamptz, now())
    );
  end loop;

  update public.face_enrolments
     set self_similarity = public.face_self_similarity(v_row.id)
   where id = v_row.id
  returning * into v_row;

  -- The people who can say yes, never the person who enrolled.
  select btrim(s.first_name || ' ' || coalesce(s.last_name, '')) into v_who
    from public.staff s where s.id = v_staff;

  perform public.notify_users(
    array(select x from unnest(public.face_approver_profiles()) x
           where x is distinct from auth.uid()),
    coalesce(nullif(v_who, ''), 'A staff member') || ' has registered a face',
    'Their face attendance starts once somebody approves it.',
    'info', 'attendance', '/attendance/faces', 'face_enrolment', v_row.id);

  return v_row;
end;
$$;

revoke all on function public.submit_face_enrolment(text, text, jsonb) from public, anon;
grant execute on function public.submit_face_enrolment(text, text, jsonb) to authenticated;


-- -----------------------------------------------------------------------------
-- 12. decide_face_enrolment — and the poses have to agree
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
  v_school  uuid := public.current_school_id();
  v_actor   uuid := (select iam.current_staff_id());
  v_row     public.face_enrolments;
  v_bar     numeric;
  v_agree   numeric;
  v_angle   text;
  v_anchor  text;
  v_subject uuid;
  v_name    text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'approve') then
    raise exception 'You do not have permission to approve a face enrolment' using errcode = '42501';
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
    raise exception 'Somebody else has to approve your own face enrolment' using errcode = '42501';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why it was rejected' using errcode = 'P0001';
  end if;

  if p_approve then
    if v_row.descriptor is null and not exists (
      select 1 from public.face_enrolment_samples s
       where s.enrolment_id = v_row.id and s.descriptor is not null
    ) then
      raise exception 'This enrolment has no face reading and could never match. '
        'Reject it and have them register again from the app or the dashboard.'
        using errcode = 'P0001';
    end if;

    select w.angle, w.agreement into v_angle, v_agree
      from public.face_front_worst_agreement(p_enrolment) w;
    v_anchor := format('the front capture agrees with the %s one at only', coalesce(v_angle, 'other'));

    if v_agree is null then
      v_agree  := public.face_self_similarity(p_enrolment);
      v_anchor := 'these captures agree with each other at worst';
    end if;

    select enrolment_min_agreement into v_bar
      from public.face_settings where school_id = v_school;

    -- Protects the subject as much as the school: captures of two different
    -- people would send somebody to a door that refuses them every time.
    if v_agree is not null and v_bar is not null and v_agree < v_bar then
      raise exception
        'For %, % %, below this school''s enrolment bar of %. Captures that disagree '
        'this much are usually of two different people, or one photo is unusable. '
        'Reject it and have them register again, looking straight at the camera first.',
        coalesce((select nullif(btrim(s.first_name || ' ' || coalesce(s.last_name, '')), '')
                    from public.staff s where s.id = v_row.staff_id), 'this person'),
        v_anchor, round(v_agree, 3), v_bar
        using errcode = 'P0001';
    end if;

    -- The one it replaces steps down FIRST, so the partial unique index on
    -- approved never sees two.
    update public.face_enrolments
       set status = 'replaced', updated_at = now()
     where school_id = v_school and staff_id = v_row.staff_id
       and status = 'approved' and id <> p_enrolment;
  end if;

  update public.face_enrolments set
    status          = (case when p_approve then 'approved' else 'rejected' end)::public.face_enrolment_status,
    decided_by      = v_actor,
    decided_at      = now(),
    decision_note   = nullif(btrim(coalesce(p_note, '')), ''),
    self_similarity = coalesce(self_similarity, public.face_self_similarity(p_enrolment))
  where id = p_enrolment
  returning * into v_row;

  select s.profile_id into v_subject from public.staff s where s.id = v_row.staff_id;
  if v_subject is not null then
    perform public.notify_users(
      array[v_subject],
      case when p_approve then 'Your face is approved' else 'Your face registration was not approved' end,
      coalesce(v_row.decision_note,
               case when p_approve then 'You can now mark your attendance with your face.'
                    else 'Register again from Attendance in the app.' end),
      case when p_approve then 'success' else 'warning' end,
      'attendance', '/dashboard', 'face_enrolment', v_row.id);
  end if;

  return v_row;
end;
$$;

comment on function public.decide_face_enrolment(uuid, boolean, text) is
  'Approves or rejects a pending face enrolment. Requires attendance:approve, a '
  'reason to reject, somebody other than the subject, and (0646) three poses that '
  'agree with each other at the school''s enrolment bar.';

revoke all on function public.decide_face_enrolment(uuid, boolean, text) from public, anon;
grant execute on function public.decide_face_enrolment(uuid, boolean, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 13. withdraw_face_consent — now also takes the new descriptors with it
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
  if v_target is distinct from v_me and not public.can_do('attendance', 'edit') then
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

  -- The numbers go now; a withdrawn face must not be matchable for a moment
  -- longer. The photographs go with the purge, which can reach storage.
  update public.face_enrolments set embedding = null, descriptor = null
   where school_id = v_school and staff_id = v_target and status = 'withdrawn';
  update public.face_enrolment_samples s set embedding = null, descriptor = null
    from public.face_enrolments e
   where e.id = s.enrolment_id and e.school_id = v_school
     and e.staff_id = v_target and e.status = 'withdrawn';

  return v_count;
end;
$$;

revoke all on function public.withdraw_face_consent(uuid, text) from public, anon;
grant execute on function public.withdraw_face_consent(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 14. verify_face — the decision, made here
-- -----------------------------------------------------------------------------
create or replace function public.verify_face(
  p_descriptor      real[]      default null,
  p_model           text        default null,
  p_selfie_path     text        default null,
  p_liveness_passed boolean     default null,
  p_faces_found     smallint    default null,
  p_latitude        numeric     default null,
  p_longitude       numeric     default null,
  p_accuracy_m      real        default null,
  p_device_hash     text        default null,
  p_device_label    text        default null,
  p_surface         text        default 'handset'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school   uuid := public.current_school_id();
  v_staff    uuid := (select iam.current_staff_id());
  v_set      public.face_settings;
  v_enrol    public.face_enrolments;
  v_surface  text := lower(coalesce(nullif(btrim(p_surface), ''), 'handset'));
  v_bar      numeric;
  v_score    double precision;
  v_reg      double precision;
  v_look     double precision;
  v_auto     double precision;
  v_compared integer := 0;
  v_by       text;
  v_result   text;
  v_matched  boolean;
  v_id       uuid;
  v_recent   integer;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff where id = v_staff and status = 'active') then
    raise exception 'Your staff record is not active' using errcode = '42501';
  end if;
  if v_surface not in ('handset', 'web') then
    raise exception 'A face check from % is not one this server knows', v_surface using errcode = 'P0001';
  end if;

  select * into v_set from public.face_settings where school_id = v_school;
  if not coalesce(v_set.is_enabled, false) then
    raise exception 'Face attendance is not switched on for this school' using errcode = 'P0001';
  end if;

  select count(*) into v_recent from public.face_verifications
   where staff_id = v_staff and created_at > now() - interval '1 minute';
  if v_recent >= 10 then
    raise exception 'Too many face checks. Wait a moment and try again.' using errcode = 'P0001';
  end if;

  if p_selfie_path is not null
     and left(p_selfie_path, length(v_school::text || '/' || v_staff::text || '/'))
         <> v_school::text || '/' || v_staff::text || '/' then
    raise exception 'The photograph is not in your own folder' using errcode = 'P0001';
  end if;

  select * into v_enrol from public.face_enrolments
   where school_id = v_school and staff_id = v_staff and status = 'approved';

  v_bar := coalesce(v_set.match_threshold, 0.70);

  if v_enrol.id is null then
    v_result := 'not_enrolled';   v_matched := false;
  elsif coalesce(v_set.require_liveness, true) and p_liveness_passed is distinct from true then
    v_result := 'liveness_failed'; v_matched := false;
  elsif coalesce(p_faces_found, 1) = 0 then
    v_result := 'no_face';        v_matched := false;
  elsif coalesce(p_faces_found, 1) > 1 then
    v_result := 'many_faces';     v_matched := false;
  elsif p_descriptor is null then
    v_result := 'pending';        v_matched := null;
  else
    -- The enrolment's own reading, its registration poses, the looks the
    -- person added and what was learned at the door — each scored once.
    select max(x.c) filter (where x.kind = 'registration'),
           max(x.c) filter (where x.kind = 'look'),
           max(x.c) filter (where x.kind = 'auto'),
           count(x.c)
      into v_reg, v_look, v_auto, v_compared
      from (
        select d.kind, public.face_cosine(p_descriptor, d.descriptor) as c
          from (
            select 'registration'::text as kind, v_enrol.descriptor as descriptor
            union all
            select case s.angle when 'look' then 'look' when 'auto' then 'auto'
                                else 'registration' end,
                   s.descriptor
              from public.face_enrolment_samples s
             where s.enrolment_id = v_enrol.id and s.descriptor is not null
          ) d
         where d.descriptor is not null
      ) x;

    v_score := greatest(v_reg, v_look, v_auto);

    if coalesce(v_compared, 0) = 0 or v_score is null then
      -- Nothing comparable — another model's numbers. Neither yes nor no.
      v_result := 'pending'; v_matched := null;
    else
      if v_reg >= v_bar then
        v_by := 'registration';
      elsif v_look >= v_bar then
        v_by := 'look';
      -- A learned look may carry a match only while the registration itself is
      -- close: drift is allowed to help, never to replace the person HR saw.
      elsif v_auto >= v_bar and v_reg >= v_bar - 0.08 then
        v_by := 'auto';
      end if;
      v_matched := v_by is not null;
      v_result := case when v_matched then 'match' else 'no_match' end;
    end if;
  end if;

  insert into public.face_verifications (
    school_id, staff_id, enrolment_id, result, matched, score, threshold_used,
    liveness_passed, faces_found, selfie_path, captured_at,
    latitude, longitude, accuracy_m, device_hash, device_label,
    descriptor_model, surface, registration_score, matched_by
  )
  values (
    v_school, v_staff, v_enrol.id, v_result::public.face_check_result,
    v_matched, public.face_unit(v_score), v_bar,
    p_liveness_passed, p_faces_found, p_selfie_path, now(),
    p_latitude, p_longitude, p_accuracy_m, left(p_device_hash, 120), left(p_device_label, 120),
    p_model, v_surface,
    public.face_unit(v_reg), v_by
  )
  returning id into v_id;

  -- Learn how this face looks day to day (CRM 0738): a confident, live,
  -- single-face match on the registration itself, at most one every six hours,
  -- the newest three kept.
  if v_matched
     and p_liveness_passed is true
     and coalesce(p_faces_found, 1) = 1
     and v_reg >= greatest(v_bar + 0.04, 0.72)
     and v_reg < 0.995
     and not exists (
       select 1 from public.face_enrolment_samples s
        where s.enrolment_id = v_enrol.id and s.angle = 'auto'
          and s.created_at > now() - interval '6 hours')
  then
    insert into public.face_enrolment_samples
      (school_id, enrolment_id, angle, selfie_path, quality_score,
       descriptor, descriptor_model, captured_at, learned_from)
    values
      (v_school, v_enrol.id, 'auto', p_selfie_path, round(v_reg::numeric, 3),
       p_descriptor, coalesce(p_model, v_enrol.descriptor_model), now(), v_id);

    delete from public.face_enrolment_samples
     where id in (
       select id from public.face_enrolment_samples
        where enrolment_id = v_enrol.id and angle = 'auto'
        order by created_at desc
        offset 3);
  end if;

  -- Deliberately no score and no threshold.
  return jsonb_build_object(
    'verification_id', v_id,
    'matched',         coalesce(v_matched, false),
    'result',          v_result);
end;
$$;

revoke all on function public.verify_face(real[], text, text, boolean, smallint, numeric, numeric, real, text, text, text) from public, anon;
grant execute on function public.verify_face(real[], text, text, boolean, smallint, numeric, numeric, real, text, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 15. face_punch — one check, one punch
-- -----------------------------------------------------------------------------
create or replace function public.face_punch(
  p_verification uuid,
  p_punch_type   text    default null,
  p_latitude     numeric default null,
  p_longitude    numeric default null,
  p_accuracy_m   real    default null,
  p_surface      text    default 'handset'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school  uuid := public.current_school_id();
  v_staff   uuid := (select iam.current_staff_id());
  v_set     public.face_settings;
  v_opt     public.face_staff_options;
  v_check   public.face_verifications;
  v_punch   public.staff_attendance_punches;
  v_day     public.staff_attendance_days;
  v_surface text := lower(coalesce(nullif(btrim(p_surface), ''), 'handset'));
  v_type    text;
  v_last    text;
  v_date    date := (now() at time zone 'Asia/Kolkata')::date;
  v_lat     numeric;
  v_lng     numeric;
  v_acc     real;
  v_dist    double precision;
  v_web     text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff where id = v_staff and status = 'active') then
    raise exception 'Punch refused: your staff record is not active' using errcode = '42501';
  end if;
  if v_surface not in ('handset', 'web') then
    raise exception 'Punch refused: % is not a surface this server knows', v_surface using errcode = 'P0001';
  end if;

  select * into v_set from public.face_settings where school_id = v_school;
  if not coalesce(v_set.is_enabled, false) then
    raise exception 'Punch refused: face attendance is not switched on for this school' using errcode = 'P0001';
  end if;

  -- The desk gate. Declarative, not a security boundary — the client names its
  -- own surface. It decides whether the dashboard offers a punch and refuses
  -- one that arrives when it should not have.
  if v_surface = 'web' then
    select * into v_opt from public.face_staff_options
     where school_id = v_school and staff_id = v_staff;
    v_web := coalesce(v_opt.web_punch, 'default');
    if v_web = 'never' or (v_web = 'default' and not coalesce(v_set.web_punch_allowed, false)) then
      raise exception 'Punch refused: punching from a web browser is not enabled for you' using errcode = 'P0001';
    end if;
  end if;

  if p_verification is null then
    raise exception 'Punch refused: check your face first' using errcode = 'P0001';
  end if;

  select * into v_check from public.face_verifications
   where id = p_verification and school_id = v_school and staff_id = v_staff;

  if v_check.id is null then
    raise exception 'Punch refused: that face check does not belong to you' using errcode = 'P0001';
  end if;

  -- A retry of a punch already made is answered, not re-judged: the network
  -- dropped the first answer, the punch exists.
  if v_check.consumed_at is not null then
    select * into v_punch from public.staff_attendance_punches where id = v_check.punch_id;
    if v_punch.id is null then
      raise exception 'Punch refused: that face check has already been used' using errcode = 'P0001';
    end if;
    select * into v_day from public.staff_attendance_days where id = v_punch.day_id and date = v_punch.day_date;
    return jsonb_build_object(
      'punch_id', v_punch.id, 'punch_type', v_punch.punch_type, 'punched_at', v_punch.punched_at,
      'replayed', true, 'first_in', v_day.first_in,
      'last_out', case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
      'punches', coalesce(v_day.punches, 0));
  end if;

  if v_check.created_at < now() - interval '120 seconds' then
    raise exception 'Punch refused: the face check has expired. Try again.' using errcode = 'P0001';
  elsif v_check.result = 'pending' then
    raise exception 'Punch refused: this app version cannot perform a face check. Update the app.' using errcode = 'P0001';
  elsif v_check.surface <> v_surface then
    raise exception 'Punch refused: that face check was taken somewhere else' using errcode = 'P0001';
  elsif coalesce(v_check.matched, false) = false then
    raise exception 'Punch refused: the face did not match the registered one' using errcode = 'P0001';
  end if;

  -- Still the face HR approved: a withdrawal in the last two minutes counts.
  if not exists (
    select 1 from public.face_enrolments
     where id = v_check.enrolment_id and status = 'approved'
  ) then
    raise exception 'Punch refused: your face registration has changed. Check your face again.' using errcode = 'P0001';
  end if;

  -- The campus. The ERP has no geofences; a point and a radius per school.
  v_lat := coalesce(p_latitude, v_check.latitude);
  v_lng := coalesce(p_longitude, v_check.longitude);
  v_acc := coalesce(p_accuracy_m, v_check.accuracy_m);

  if v_lat is not null and v_lng is not null and v_set.campus_latitude is not null then
    v_dist := public.face_distance_m(v_lat, v_lng, v_set.campus_latitude, v_set.campus_longitude);
  end if;

  if coalesce(v_set.location_required, false) and v_set.campus_latitude is not null then
    if v_lat is null or v_lng is null then
      raise exception 'Punch refused: this school needs your location with every punch. Turn on location and try again.'
        using errcode = 'P0001';
    elsif v_acc is not null and v_acc > v_set.max_accuracy_m then
      raise exception 'Punch refused: your location is only accurate to % m, which is too vague to tell whether you are at school. Step outside or wait for a better fix.',
        round(v_acc::numeric) using errcode = 'P0001';
    elsif v_dist > v_set.campus_radius_m + 50 + coalesce(v_acc, 0) then
      raise exception 'Punch refused: you are % m from school. Punch when you are on campus.',
        round(v_dist::numeric) using errcode = 'P0001';
    end if;
  end if;

  select p.punch_type into v_last
    from public.staff_attendance_punches p
   where p.staff_id = v_staff
     and p.punched_at >= (v_date::timestamp at time zone 'Asia/Kolkata')
     and p.punched_at <  ((v_date + 1)::timestamp at time zone 'Asia/Kolkata')
     and p.punch_type in ('in', 'out')
   order by p.punched_at desc
   limit 1;

  v_type := lower(coalesce(nullif(btrim(p_punch_type), ''),
                           case when v_last = 'in' then 'out' else 'in' end));
  if v_type not in ('in', 'out') then
    raise exception 'Punch refused: % is not a punch this screen makes', v_type using errcode = 'P0001';
  end if;

  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, verify_mode,
     device_serial, source, note, created_by)
  values
    (v_school, v_staff, now(), v_type, 'face',
     'face:' || v_check.id::text,
     case when v_surface = 'web' then 'web_face' else 'mobile_face' end,
     case when v_surface = 'web' then 'Face check · browser' else 'Face check · app' end,
     auth.uid())
  returning * into v_punch;

  update public.face_verifications
     set consumed_at = now(), punch_id = v_punch.id
   where id = v_check.id;

  select * into v_day from public.staff_attendance_days
   where id = v_punch.day_id and date = v_punch.day_date;

  return jsonb_build_object(
    'punch_id',   v_punch.id,
    'punch_type', v_punch.punch_type,
    'punched_at', v_punch.punched_at,
    'replayed',   false,
    'first_in',   v_day.first_in,
    'last_out',   case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
    'punches',    coalesce(v_day.punches, 0),
    'distance_m', case when v_dist is not null then round(v_dist::numeric) end);
end;
$$;

revoke all on function public.face_punch(uuid, text, numeric, numeric, real, text) from public, anon;
grant execute on function public.face_punch(uuid, text, numeric, numeric, real, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 16. add_face_look — "it does not know me in my glasses" (CRM 0681)
--
-- Right after a successful check, the person may add one more photo of how
-- they look today. It has to resemble the registered face (0.50) and not be a
-- copy of one already on file (0.995). The two newest looks are kept.
-- -----------------------------------------------------------------------------
create or replace function public.add_face_look(
  p_verification uuid,
  p_descriptor   real[],
  p_model        text    default null,
  p_selfie_path  text    default null,
  p_quality      numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_staff  uuid := (select iam.current_staff_id());
  v_check  public.face_verifications;
  v_enrol  public.face_enrolments;
  v_best   double precision;
  v_id     uuid;
  v_looks  integer;
  v_prefix text;
begin
  if v_school is null or v_staff is null then
    raise exception 'Your login is not linked to a staff record' using errcode = '42501';
  end if;

  select * into v_check from public.face_verifications
   where id = p_verification and school_id = v_school and staff_id = v_staff;
  if v_check.id is null or v_check.result <> 'match' then
    raise exception 'Confirm it is you first, then add the look.' using errcode = 'P0001';
  end if;
  if v_check.created_at < now() - interval '3 minutes' then
    raise exception 'That check was more than three minutes ago. Check your face again first.' using errcode = 'P0001';
  end if;

  select * into v_enrol from public.face_enrolments
   where school_id = v_school and staff_id = v_staff and status = 'approved';
  if v_enrol.id is null or v_enrol.id is distinct from v_check.enrolment_id then
    raise exception 'Your face registration has changed. Check your face again first.' using errcode = 'P0001';
  end if;

  if p_descriptor is null or array_length(p_descriptor, 1) is distinct from 192 then
    raise exception 'The photo could not be read. Try again.' using errcode = 'P0001';
  end if;
  if v_check.descriptor_model is not null and p_model is distinct from v_check.descriptor_model then
    raise exception 'This app version cannot add a look. Update the app.' using errcode = 'P0001';
  end if;

  v_prefix := v_school::text || '/' || v_staff::text || '/';
  if p_selfie_path is not null and left(p_selfie_path, length(v_prefix)) <> v_prefix then
    raise exception 'The photograph is not in your own folder' using errcode = 'P0001';
  end if;

  select max(public.face_cosine(p_descriptor, d.descriptor)) into v_best
    from (
      select v_enrol.descriptor as descriptor
      union all
      select s.descriptor from public.face_enrolment_samples s
       where s.enrolment_id = v_enrol.id and s.descriptor is not null
    ) d
   where d.descriptor is not null;

  if v_best is null or v_best < 0.50 then
    raise exception 'That photo does not look enough like your registered face to add it.' using errcode = 'P0001';
  end if;
  if v_best > 0.995 then
    raise exception 'That photo is already on file.' using errcode = 'P0001';
  end if;

  delete from public.face_enrolment_samples
   where id in (
     select id from public.face_enrolment_samples
      where enrolment_id = v_enrol.id and angle = 'look'
      order by created_at desc
      offset 1);

  insert into public.face_enrolment_samples
    (school_id, enrolment_id, angle, selfie_path, quality_score,
     descriptor, descriptor_model, captured_at)
  values
    (v_school, v_enrol.id, 'look', p_selfie_path,
     case when p_quality between 0 and 1 then p_quality end,
     p_descriptor, coalesce(p_model, v_check.descriptor_model), now())
  returning id into v_id;

  select count(*) into v_looks from public.face_enrolment_samples
   where enrolment_id = v_enrol.id and angle = 'look';

  return jsonb_build_object('sample_id', v_id, 'looks', v_looks);
end;
$$;

revoke all on function public.add_face_look(uuid, real[], text, text, numeric) from public, anon;
grant execute on function public.add_face_look(uuid, real[], text, text, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- 17. face_enrolment_review — what the approval queue needs to judge
--
-- Per live enrolment: how well the front agrees with the weaker side and the
-- bar it is held to (CRM 0738), what was learned at the door, and for a
-- waiting one, the closest approved face of somebody ELSE at or above the
-- kiosk's 0.72 floor (CRM 0687: one person enrolled twice, or a twin).
-- -----------------------------------------------------------------------------
create or replace function public.face_enrolment_review()
returns table (
  enrolment_id       uuid,
  weakest_angle      text,
  agreement          numeric,
  bar                numeric,
  looks              integer,
  learned            integer,
  learned_last       timestamptz,
  lookalike_staff_id uuid,
  lookalike_name     text,
  lookalike_score    numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'view') then
    raise exception 'You do not have permission to see face enrolments' using errcode = '42501';
  end if;

  return query
  with live as (
    select e.id, e.staff_id, e.status, e.descriptor
      from public.face_enrolments e
     where e.school_id = v_school and e.status in ('pending', 'approved')
  ),
  pd as (
    select l.id, l.staff_id, l.descriptor from live l
     where l.status = 'pending' and l.descriptor is not null
    union all
    select l.id, l.staff_id, s.descriptor
      from live l join public.face_enrolment_samples s on s.enrolment_id = l.id
     where l.status = 'pending' and s.descriptor is not null
  ),
  ad as (
    select l.staff_id, l.descriptor from live l
      join public.staff st on st.id = l.staff_id and st.status = 'active'
     where l.status = 'approved' and l.descriptor is not null
    union all
    select l.staff_id, s.descriptor
      from live l
      join public.staff st on st.id = l.staff_id and st.status = 'active'
      join public.face_enrolment_samples s on s.enrolment_id = l.id
     where l.status = 'approved' and s.descriptor is not null
  ),
  best as (
    select pd.id as e_id, ad.staff_id as o_id,
           max(public.face_cosine(pd.descriptor, ad.descriptor)) as s
      from pd join ad on ad.staff_id <> pd.staff_id
     group by pd.id, ad.staff_id
  ),
  ranked as (
    select b.e_id, b.o_id, b.s,
           row_number() over (partition by b.e_id order by b.s desc) as rn
      from best b
     where b.s >= 0.72
  )
  select l.id,
         w.angle,
         round(w.agreement, 3),
         (select f.enrolment_min_agreement from public.face_settings f where f.school_id = v_school),
         (select count(*)::integer from public.face_enrolment_samples s
           where s.enrolment_id = l.id and s.angle = 'look'),
         (select count(*)::integer from public.face_enrolment_samples s
           where s.enrolment_id = l.id and s.angle = 'auto'),
         (select max(s.created_at) from public.face_enrolment_samples s
           where s.enrolment_id = l.id and s.angle = 'auto'),
         r.o_id,
         (select btrim(st.first_name || ' ' || coalesce(st.last_name, ''))
            from public.staff st where st.id = r.o_id),
         round(r.s::numeric, 3)
    from live l
    left join lateral public.face_front_worst_agreement(l.id) w on true
    left join ranked r on r.e_id = l.id and r.rn = 1;
end;
$$;

revoke all on function public.face_enrolment_review() from public, anon;
grant execute on function public.face_enrolment_review() to authenticated;


-- -----------------------------------------------------------------------------
-- 18. set_face_staff_option — the office's per-person override
-- -----------------------------------------------------------------------------
create or replace function public.set_face_staff_option(
  p_staff     uuid,
  p_web_punch text    default null,
  p_use_kiosk boolean default null
)
returns public.face_staff_options
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.face_staff_options;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to change face attendance' using errcode = '42501';
  end if;
  if not exists (select 1 from public.staff where id = p_staff and school_id = v_school) then
    raise exception 'That person is not on this school''s staff' using errcode = 'P0001';
  end if;
  if p_web_punch is not null and p_web_punch not in ('default', 'always', 'never') then
    raise exception 'Choose default, always or never' using errcode = 'P0001';
  end if;

  insert into public.face_staff_options (school_id, staff_id, web_punch, use_kiosk, updated_by)
  values (v_school, p_staff, coalesce(p_web_punch, 'default'), coalesce(p_use_kiosk, true), auth.uid())
  on conflict (school_id, staff_id) do update set
    web_punch  = coalesce(p_web_punch, public.face_staff_options.web_punch),
    use_kiosk  = coalesce(p_use_kiosk, public.face_staff_options.use_kiosk),
    updated_by = auth.uid(),
    updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.set_face_staff_option(uuid, text, boolean) from public, anon;
grant execute on function public.set_face_staff_option(uuid, text, boolean) to authenticated;


-- -----------------------------------------------------------------------------
-- 19. The kiosk, as the office manages it (attendance:edit)
-- -----------------------------------------------------------------------------
create or replace function public.create_face_kiosk(p_name text, p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_id     uuid;
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to set up a face kiosk' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The kiosk key is malformed' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the kiosk a name of up to 60 characters' using errcode = 'P0001';
  end if;

  insert into public.face_kiosks (school_id, name, token_hash, created_by)
  values (v_school, btrim(p_name), p_token_hash, auth.uid())
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.update_face_kiosk(p_kiosk uuid, p_name text, p_ask_before_out boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to change a face kiosk' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Give the kiosk a name of up to 60 characters' using errcode = 'P0001';
  end if;

  update public.face_kiosks
     set name = btrim(p_name),
         ask_before_out = coalesce(p_ask_before_out, ask_before_out)
   where id = p_kiosk and school_id = v_school;
  if not found then
    raise exception 'That kiosk is not one of this school''s' using errcode = 'P0001';
  end if;
end;
$$;

-- A new key retires the old link at once, and turns a switched-off kiosk back on.
create or replace function public.reset_face_kiosk_link(p_kiosk uuid, p_token_hash text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to change a face kiosk' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The kiosk key is malformed' using errcode = '22023';
  end if;

  update public.face_kiosks
     set token_hash = p_token_hash, revoked_at = null, revoked_by = null
   where id = p_kiosk and school_id = v_school;
  if not found then
    raise exception 'That kiosk is not one of this school''s' using errcode = 'P0001';
  end if;
  delete from public.face_kiosk_keys where kiosk_id = p_kiosk;
end;
$$;

create or replace function public.switch_off_face_kiosk(p_kiosk uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to switch off a face kiosk' using errcode = '42501';
  end if;

  update public.face_kiosks
     set revoked_at = coalesce(revoked_at, now()),
         revoked_by = coalesce(revoked_by, auth.uid())
   where id = p_kiosk and school_id = v_school;
  if not found then
    raise exception 'That kiosk is not one of this school''s' using errcode = 'P0001';
  end if;
  delete from public.face_kiosk_keys where kiosk_id = p_kiosk;
end;
$$;

-- Kept so the office can copy the link again later. The key must open this
-- kiosk: nobody stores a key that does not.
create or replace function public.remember_face_kiosk_key(p_kiosk uuid, p_key text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_kiosk  public.face_kiosks;
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to manage face kiosks' using errcode = '42501';
  end if;

  select * into v_kiosk from public.face_kiosks where id = p_kiosk and school_id = v_school;
  if v_kiosk.id is null then
    raise exception 'That kiosk is not one of this school''s' using errcode = 'P0001';
  end if;
  if p_key is null
     or encode(sha256(convert_to(p_key, 'UTF8')), 'hex') <> v_kiosk.token_hash then
    raise exception 'That key does not open this kiosk' using errcode = 'P0001';
  end if;

  insert into public.face_kiosk_keys (kiosk_id, school_id, link_key)
  values (v_kiosk.id, v_school, p_key)
  on conflict (kiosk_id) do update set link_key = excluded.link_key, updated_at = now();
end;
$$;

create or replace function public.face_kiosk_link_key(p_kiosk uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_key    text;
begin
  if v_school is null or auth.uid() is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to copy a kiosk link' using errcode = '42501';
  end if;

  select k.link_key into v_key
    from public.face_kiosk_keys k
    join public.face_kiosks a on a.id = k.kiosk_id
   where k.kiosk_id = p_kiosk
     and a.school_id = v_school
     and a.revoked_at is null
     and encode(sha256(convert_to(k.link_key, 'UTF8')), 'hex') = a.token_hash;

  return v_key;
end;
$$;

revoke all on function public.create_face_kiosk(text, text) from public, anon;
revoke all on function public.update_face_kiosk(uuid, text, boolean) from public, anon;
revoke all on function public.reset_face_kiosk_link(uuid, text) from public, anon;
revoke all on function public.switch_off_face_kiosk(uuid) from public, anon;
revoke all on function public.remember_face_kiosk_key(uuid, text) from public, anon;
revoke all on function public.face_kiosk_link_key(uuid) from public, anon;
grant execute on function public.create_face_kiosk(text, text) to authenticated;
grant execute on function public.update_face_kiosk(uuid, text, boolean) to authenticated;
grant execute on function public.reset_face_kiosk_link(uuid, text) to authenticated;
grant execute on function public.switch_off_face_kiosk(uuid) to authenticated;
grant execute on function public.remember_face_kiosk_key(uuid, text) to authenticated;
grant execute on function public.face_kiosk_link_key(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 20. The kiosk itself — service role only, through /api/kiosk/[token]
--
-- The route hashes the secret from the link and calls these. Nobody signs in at
-- the door; the link is the credential, and it is checked here against the
-- stored SHA-256.
-- -----------------------------------------------------------------------------
create or replace function public.kiosk_info(p_token_hash text)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
           'kiosk_id',       k.id,
           'name',           k.name,
           'school_id',      s.id,
           'school_name',    s.name,
           'ask_before_out', k.ask_before_out,
           'enabled',        coalesce(f.is_enabled, false))
    from public.face_kiosks k
    join public.schools s on s.id = k.school_id
    left join public.face_settings f on f.school_id = k.school_id
   where k.token_hash = p_token_hash
     and k.revoked_at is null
     and s.is_active;
$$;

create or replace function public.kiosk_alive(p_token_hash text, p_version text default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.face_kiosks k
     set last_alive_at = now(),
         app_version   = left(nullif(btrim(p_version), ''), 60)
    from public.schools s
   where k.token_hash = p_token_hash
     and k.revoked_at is null
     and s.id = k.school_id
     and s.is_active;
  return found;
end;
$$;

create or replace function public.kiosk_punch(
  p_token_hash      text,
  p_descriptor      real[],
  p_model           text     default null,
  p_faces_found     smallint default 1,
  p_liveness_passed boolean  default null,
  p_client_scan_id  text     default null,
  p_can_ask         boolean  default false,
  p_out_confirmed   boolean  default false,
  p_detail          jsonb    default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c_floor   constant numeric  := 0.72;
  c_margin  constant numeric  := 0.08;
  -- Looking again this soon after any punch is somebody still at the door.
  c_gap     constant interval := interval '10 seconds';
  -- An OUT this close to the end of the shift is somebody going home.
  c_going   constant interval := interval '10 minutes';
  -- With no shift end to judge by, an OUT this soon after the IN is asked about.
  c_soon    constant interval := interval '30 minutes';

  v_kiosk      public.face_kiosks;
  v_school     public.schools;
  v_set        public.face_settings;
  v_now        timestamptz := now();
  v_date       date := (now() at time zone 'Asia/Kolkata')::date;
  v_scan_id    text := nullif(btrim(coalesce(p_client_scan_id, '')), '');
  v_recent     integer;
  v_detail     jsonb;
  v_best       uuid;
  v_best_enrol uuid;
  v_best_score double precision;
  v_second     double precision;
  v_second_who uuid;
  v_twin       double precision;
  v_bar        numeric;
  v_name       text;
  v_code       text;
  v_made       public.face_kiosk_scans;
  v_punch      public.staff_attendance_punches;
  v_day        public.staff_attendance_days;
  v_open       boolean := false;
  v_type       text;
  v_last_type  text;
  v_last_at    timestamptz;
  v_shift      public.staff_shifts;
  v_ends_at    timestamptz;
  v_early      boolean := false;
  v_check      uuid;
  v_label      text;
  r            record;
begin
  select * into v_kiosk from public.face_kiosks where token_hash = p_token_hash;
  select * into v_school from public.schools where id = v_kiosk.school_id;

  if v_kiosk.id is null or v_kiosk.revoked_at is not null or not coalesce(v_school.is_active, false) then
    raise exception 'This kiosk link has been switched off. Ask the office for a new one.'
      using errcode = 'P0001', hint = 'kiosk_off';
  end if;

  select * into v_set from public.face_settings where school_id = v_kiosk.school_id;
  if not coalesce(v_set.is_enabled, false) then
    raise exception 'Face attendance is switched off for this school.'
      using errcode = 'P0001', hint = 'kiosk_off';
  end if;

  -- Somebody scripting a stolen link against the door gets a minute's worth.
  select count(*) into v_recent from public.face_kiosk_scans
   where kiosk_id = v_kiosk.id and created_at > v_now - interval '1 minute';
  if v_recent >= 40 then
    raise exception 'Too many scans in a minute. Wait a moment.'
      using errcode = 'P0001', hint = 'kiosk_busy';
  end if;

  update public.face_kiosks set last_seen_at = v_now, last_alive_at = v_now where id = v_kiosk.id;

  if jsonb_typeof(p_detail) = 'object' and pg_column_size(p_detail) <= 1000 then
    v_detail := p_detail;
  end if;

  -- The same scan again: the first answer was lost on the way back. It gets the
  -- answer of the punch it already made.
  if v_scan_id is not null then
    select * into v_made from public.face_kiosk_scans
     where kiosk_id = v_kiosk.id and client_scan_id = v_scan_id and result = 'punched'
     limit 1;
    if v_made.id is not null then
      select * into v_punch from public.staff_attendance_punches where id = v_made.punch_id;
      select * into v_day from public.staff_attendance_days
       where id = v_punch.day_id and date = v_punch.day_date;
      select btrim(s.first_name || ' ' || coalesce(s.last_name, '')), s.employee_no
        into v_name, v_code from public.staff s where s.id = v_made.staff_id;
      return jsonb_build_object(
        'result', 'punched', 'replayed', true, 'name', v_name, 'employee_no', v_code,
        'staff_id', v_made.staff_id, 'school_id', v_kiosk.school_id,
        'punch_id', v_punch.id, 'punch_type', v_punch.punch_type, 'punched_at', v_punch.punched_at,
        'first_in', v_day.first_in,
        'last_out', case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
        'punches', coalesce(v_day.punches, 0));
    end if;
  end if;

  if p_descriptor is null or coalesce(p_faces_found, 1) <> 1 then
    insert into public.face_kiosk_scans (school_id, kiosk_id, result, client_scan_id, detail)
    values (v_kiosk.school_id, v_kiosk.id, 'no_face', v_scan_id, v_detail);
    return jsonb_build_object('result', 'no_face');
  end if;

  -- Everybody's registration and looks; the best two people. Only active staff,
  -- and nobody the office has left out of the kiosk.
  for r in
    select x.staff_id, x.enrolment_id, x.score
      from (
        select d.staff_id, d.enrolment_id,
               max(public.face_cosine(p_descriptor, d.descriptor)) as score
          from (
            select fe.id as enrolment_id, fe.staff_id, fe.descriptor
              from public.face_enrolments fe
             where fe.school_id = v_kiosk.school_id and fe.status = 'approved'
               and fe.descriptor is not null
            union all
            select fe.id, fe.staff_id, s.descriptor
              from public.face_enrolments fe
              join public.face_enrolment_samples s on s.enrolment_id = fe.id
             where fe.school_id = v_kiosk.school_id and fe.status = 'approved'
               and s.descriptor is not null
          ) d
          join public.staff st on st.id = d.staff_id and st.status = 'active'
         where not exists (
           select 1 from public.face_staff_options o
            where o.school_id = v_kiosk.school_id and o.staff_id = d.staff_id
              and not o.use_kiosk)
         group by d.staff_id, d.enrolment_id
      ) x
     where x.score is not null
     order by x.score desc
     limit 2
  loop
    if v_best is null then
      v_best := r.staff_id; v_best_enrol := r.enrolment_id; v_best_score := r.score;
    else
      v_second := r.score; v_second_who := r.staff_id;
    end if;
  end loop;

  v_bar := greatest(coalesce(v_set.match_threshold, 0.70), c_floor);

  if v_best is null or v_best_score < v_bar then
    insert into public.face_kiosk_scans (school_id, kiosk_id, result, score, runner_up, client_scan_id, detail)
    values (v_kiosk.school_id, v_kiosk.id, 'no_match',
            public.face_unit(v_best_score),
            public.face_unit(v_second), v_scan_id, v_detail);
    return jsonb_build_object('result', 'no_match');
  end if;

  -- Two people whose own registrations match each other at the kiosk's floor
  -- are one person enrolled twice, or twins; which scores higher is then down
  -- to the light. Refused, and logged for the office (CRM 0687/0735).
  if v_second_who is not null and v_second >= 0.50 then
    select max(public.face_cosine(a.descriptor, b.descriptor)) into v_twin
      from (
        select fe.descriptor from public.face_enrolments fe
         where fe.school_id = v_kiosk.school_id and fe.staff_id = v_best
           and fe.status = 'approved' and fe.descriptor is not null
        union all
        select s.descriptor from public.face_enrolments fe
          join public.face_enrolment_samples s on s.enrolment_id = fe.id
         where fe.school_id = v_kiosk.school_id and fe.staff_id = v_best
           and fe.status = 'approved' and s.descriptor is not null
      ) a,
      (
        select fe.descriptor from public.face_enrolments fe
         where fe.school_id = v_kiosk.school_id and fe.staff_id = v_second_who
           and fe.status = 'approved' and fe.descriptor is not null
        union all
        select s.descriptor from public.face_enrolments fe
          join public.face_enrolment_samples s on s.enrolment_id = fe.id
         where fe.school_id = v_kiosk.school_id and fe.staff_id = v_second_who
           and fe.status = 'approved' and s.descriptor is not null
      ) b;

    if coalesce(v_twin, 0) >= c_floor then
      insert into public.face_kiosk_scans
        (school_id, kiosk_id, staff_id, other_staff_id, result, score, runner_up, client_scan_id, detail)
      values
        (v_kiosk.school_id, v_kiosk.id, v_best, v_second_who, 'duplicate',
         public.face_unit(v_best_score),
         public.face_unit(v_second), v_scan_id, v_detail);
      return jsonb_build_object('result', 'duplicate');
    end if;
  end if;

  if v_second is not null and v_best_score - v_second < c_margin then
    insert into public.face_kiosk_scans (school_id, kiosk_id, result, score, runner_up, client_scan_id, detail)
    values (v_kiosk.school_id, v_kiosk.id, 'unsure',
            public.face_unit(v_best_score),
            public.face_unit(v_second), v_scan_id, v_detail);
    return jsonb_build_object('result', 'unsure');
  end if;

  select btrim(s.first_name || ' ' || coalesce(s.last_name, '')), s.employee_no
    into v_name, v_code from public.staff s where s.id = v_best;

  -- One person at a time: two screens seeing the same face in the same moment
  -- would otherwise both read "not in yet" and both punch IN.
  perform pg_advisory_xact_lock(hashtextextended('kiosk_punch:' || v_best::text, 0));

  -- Where this person's day stands: walk today's ins and outs from every
  -- surface. An IN while one is open, and an OUT with nothing open, are ignored.
  for r in
    select p.punch_type, p.punched_at
      from public.staff_attendance_punches p
     where p.staff_id = v_best
       and p.punched_at >= (v_date::timestamp at time zone 'Asia/Kolkata')
       and p.punched_at <  ((v_date + 1)::timestamp at time zone 'Asia/Kolkata')
       and p.punch_type in ('in', 'out')
     order by p.punched_at, p.created_at
  loop
    if r.punch_type = 'in' then
      if not v_open then
        v_open := true; v_last_type := 'in'; v_last_at := r.punched_at;
      end if;
    elsif v_open then
      v_open := false; v_last_type := 'out'; v_last_at := r.punched_at;
    end if;
  end loop;

  v_type := case when v_open then 'out' else 'in' end;

  select * into v_day from public.staff_attendance_days where staff_id = v_best and date = v_date;

  -- The door's rule: within ten seconds of the last punch, nothing is saved.
  -- "Yes, punch out" from somebody already out must never become an IN.
  if v_last_at is not null
     and (v_now < v_last_at + c_gap or (coalesce(p_out_confirmed, false) and v_type = 'in')) then
    insert into public.face_kiosk_scans
      (school_id, kiosk_id, staff_id, result, punch_type, score, runner_up, client_scan_id, detail)
    values (v_kiosk.school_id, v_kiosk.id, v_best, 'recent', v_last_type,
            public.face_unit(v_best_score),
            public.face_unit(v_second), v_scan_id, v_detail);
    return jsonb_build_object(
      'result', 'recent', 'name', v_name, 'employee_no', v_code,
      'punch_type', v_last_type, 'punched_at', v_last_at,
      'next_from', v_last_at + c_gap,
      'first_in', v_day.first_in,
      'last_out', case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
      'punches', coalesce(v_day.punches, 0));
  end if;

  -- An OUT well before the shift ends is asked about — never on a leave day.
  if v_type = 'out' and v_kiosk.ask_before_out
     and coalesce(p_can_ask, false) and not coalesce(p_out_confirmed, false)
     and coalesce(v_day.status, '') <> 'leave' then

    select s.* into v_shift
      from public.staff_shift_assignments a
      join public.staff_shifts s on s.id = a.shift_id
     where a.staff_id = v_best
       and a.effective_from <= v_date
       and (a.effective_to is null or a.effective_to >= v_date)
       and (a.weekday is null or a.weekday = extract(dow from v_date)::smallint)
     order by (a.weekday is not null) desc, a.effective_from desc
     limit 1;

    if v_shift.id is not null
       and v_shift.ends_at > v_shift.starts_at
       and not (extract(dow from v_date)::smallint = any (coalesce(v_shift.weekly_offs, '{}'::smallint[]))) then
      v_ends_at := (v_date + v_shift.ends_at) at time zone 'Asia/Kolkata';
      v_early := v_now < v_ends_at - c_going;
    else
      v_early := v_now < v_last_at + c_soon;
    end if;

    if v_early then
      insert into public.face_kiosk_scans
        (school_id, kiosk_id, staff_id, result, punch_type, score, runner_up, client_scan_id, detail)
      values (v_kiosk.school_id, v_kiosk.id, v_best, 'asked_out', 'out',
              public.face_unit(v_best_score),
              public.face_unit(v_second), v_scan_id, v_detail);
      return jsonb_build_object(
        'result', 'ask_out', 'name', v_name, 'employee_no', v_code,
        'punch_type', 'out', 'punched_at', v_last_at, 'ends_at', v_ends_at,
        'first_in', v_day.first_in,
        'last_out', case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
        'punches', coalesce(v_day.punches, 0));
    end if;
  end if;

  v_label := 'Kiosk · ' || v_kiosk.name;

  insert into public.face_verifications (
    school_id, staff_id, enrolment_id, result, matched, score, threshold_used,
    liveness_passed, faces_found, captured_at, device_hash, device_label,
    descriptor_model, surface, matched_by, kiosk_id, consumed_at
  )
  values (
    v_kiosk.school_id, v_best, v_best_enrol, 'match', true,
    public.face_unit(v_best_score), v_bar,
    p_liveness_passed, 1, v_now, 'kiosk:' || v_kiosk.id::text, left(v_label, 120),
    p_model, 'kiosk', 'kiosk', v_kiosk.id, v_now
  )
  returning id into v_check;

  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, verify_mode, device_serial, source, note)
  values
    (v_kiosk.school_id, v_best, v_now, v_type, 'face',
     'kiosk:' || v_kiosk.id::text, 'kiosk_face', left(v_label, 200))
  returning * into v_punch;

  update public.face_verifications set punch_id = v_punch.id where id = v_check;

  select * into v_day from public.staff_attendance_days
   where id = v_punch.day_id and date = v_punch.day_date;

  insert into public.face_kiosk_scans
    (school_id, kiosk_id, staff_id, result, punch_type, punch_id, score, runner_up, client_scan_id, detail)
  values
    (v_kiosk.school_id, v_kiosk.id, v_best, 'punched', v_type, v_punch.id,
     public.face_unit(v_best_score),
     public.face_unit(v_second), v_scan_id, v_detail);

  return jsonb_build_object(
    'result',          'punched',
    'replayed',        false,
    'name',            v_name,
    'employee_no',     v_code,
    'staff_id',        v_best,
    'school_id',       v_kiosk.school_id,
    'punch_id',        v_punch.id,
    'verification_id', v_check,
    'punch_type',      v_type,
    'punched_at',      v_now,
    'first_in',        v_day.first_in,
    'last_out',        case when coalesce(v_day.punches, 0) > 1 then v_day.last_out end,
    'punches',         coalesce(v_day.punches, 0));
end;
$$;

-- The photograph follows the punch: the route uploads it with the service role
-- and pins it to the check it belongs to, in that person's own folder.
create or replace function public.kiosk_attach_photo(p_token_hash text, p_punch uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_kiosk public.face_kiosks;
  v_punch public.staff_attendance_punches;
begin
  select * into v_kiosk from public.face_kiosks where token_hash = p_token_hash;
  if v_kiosk.id is null then
    raise exception 'Unknown kiosk' using errcode = 'P0001';
  end if;

  select * into v_punch from public.staff_attendance_punches
   where id = p_punch
     and school_id = v_kiosk.school_id
     and source = 'kiosk_face'
     and device_serial = 'kiosk:' || v_kiosk.id::text
     and created_at > now() - interval '10 minutes';
  if v_punch.id is null then
    raise exception 'That punch is not this kiosk''s' using errcode = 'P0001';
  end if;

  if p_path is null
     or left(p_path, length(v_kiosk.school_id::text || '/' || v_punch.staff_id::text || '/'))
        <> v_kiosk.school_id::text || '/' || v_punch.staff_id::text || '/' then
    raise exception 'The photograph is not in that person''s folder' using errcode = 'P0001';
  end if;

  update public.face_verifications set selfie_path = p_path
   where punch_id = v_punch.id and school_id = v_kiosk.school_id;
end;
$$;

revoke all on function public.kiosk_info(text) from public, anon, authenticated;
revoke all on function public.kiosk_alive(text, text) from public, anon, authenticated;
revoke all on function public.kiosk_punch(text, real[], text, smallint, boolean, text, boolean, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.kiosk_attach_photo(text, uuid, text) from public, anon, authenticated;
grant execute on function public.kiosk_info(text) to service_role;
grant execute on function public.kiosk_alive(text, text) to service_role;
grant execute on function public.kiosk_punch(text, real[], text, smallint, boolean, text, boolean, boolean, jsonb) to service_role;
grant execute on function public.kiosk_attach_photo(text, uuid, text) to service_role;


-- -----------------------------------------------------------------------------
-- 21. Retired: the score-trusting ingest
-- -----------------------------------------------------------------------------
drop function if exists public.record_face_punch(
  uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text);


-- -----------------------------------------------------------------------------
-- 22. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.my_face_status()',
    'public.submit_face_enrolment(text, text, jsonb)',
    'public.decide_face_enrolment(uuid, boolean, text)',
    'public.withdraw_face_consent(uuid, text)',
    'public.verify_face(real[], text, text, boolean, smallint, numeric, numeric, real, text, text, text)',
    'public.face_punch(uuid, text, numeric, numeric, real, text)',
    'public.add_face_look(uuid, real[], text, text, numeric)',
    'public.face_enrolment_review()',
    'public.set_face_staff_option(uuid, text, boolean)',
    'public.create_face_kiosk(text, text)',
    'public.update_face_kiosk(uuid, text, boolean)',
    'public.reset_face_kiosk_link(uuid, text)',
    'public.switch_off_face_kiosk(uuid)',
    'public.remember_face_kiosk_key(uuid, text)',
    'public.face_kiosk_link_key(uuid)'
  ] loop
    if to_regprocedure(v_fn) is null then
      raise exception '0646: % was not created', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception '0646: authenticated cannot execute %', v_fn;
    end if;
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception '0646: anon can execute %', v_fn;
    end if;
  end loop;

  -- The door's functions answer to the service role and nobody else.
  foreach v_fn in array array[
    'public.kiosk_info(text)',
    'public.kiosk_alive(text, text)',
    'public.kiosk_punch(text, real[], text, smallint, boolean, text, boolean, boolean, jsonb)',
    'public.kiosk_attach_photo(text, uuid, text)'
  ] loop
    if to_regprocedure(v_fn) is null then
      raise exception '0646: % was not created', v_fn;
    end if;
    if has_function_privilege('authenticated', v_fn, 'execute')
       or has_function_privilege('anon', v_fn, 'execute') then
      raise exception '0646: % is callable by a client', v_fn;
    end if;
  end loop;

  foreach v_fn in array array[
    'public.face_self_similarity(uuid)',
    'public.face_front_agreement(uuid)',
    'public.face_front_worst_agreement(uuid)',
    'public.face_approver_profiles()'
  ] loop
    if has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception '0646: % is callable by a client', v_fn;
    end if;
  end loop;

  if to_regprocedure('public.record_face_punch(uuid, uuid, text, numeric, boolean, smallint, text, timestamptz, numeric, numeric, text, text, text)') is not null then
    raise exception '0646: record_face_punch is still there';
  end if;
  if to_regprocedure('public.request_face_enrolment(text, numeric, text)') is not null then
    raise exception '0646: request_face_enrolment is still there';
  end if;

  if (select count(*) from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'face_enrolment_samples' and column_name = 'descriptor')
           or (table_name = 'face_enrolments' and column_name = 'descriptor')
           or (table_name = 'face_verifications' and column_name in ('surface', 'consumed_at'))
           or (table_name = 'face_settings' and column_name in
                ('capture_min_quality', 'front_min_quality', 'enrolment_min_agreement',
                 'web_punch_allowed', 'location_required', 'campus_latitude')))) <> 10 then
    raise exception '0646: a face column is missing';
  end if;

  foreach v_fn in array array['face_staff_options', 'face_kiosks', 'face_kiosk_keys', 'face_kiosk_scans'] loop
    if to_regclass('public.' || v_fn) is null then
      raise exception '0646: table % was not created', v_fn;
    end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || v_fn)::regclass) then
      raise exception '0646: % has no row level security', v_fn;
    end if;
  end loop;

  -- Nobody writes their own enrolment or check: the functions are the only way in.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('face_enrolments', 'face_enrolment_samples', 'face_verifications',
                         'face_staff_options', 'face_kiosks', 'face_kiosk_keys', 'face_kiosk_scans')
       and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0646: a face table has a direct write policy';
  end if;

  -- The arithmetic, on two vectors whose answer is known.
  if abs(public.face_cosine(array[1, 0, 0]::real[], array[1, 0, 0]::real[]) - 1) > 1e-9
     or abs(public.face_cosine(array[1, 0]::real[], array[0, 1]::real[])) > 1e-9
     or public.face_cosine(array[1, 0]::real[], array[1, 0, 0]::real[]) is not null then
    raise exception '0646: face_cosine gives the wrong answer';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

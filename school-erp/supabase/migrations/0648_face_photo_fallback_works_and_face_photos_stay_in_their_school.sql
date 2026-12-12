-- =============================================================================
-- 0648 — the face check's photo fallback works, the phone shows the agreement
--        the office will judge, and face photos stay inside their own school
--
-- Three corrections to 0646, found while building the app and the kiosk on it.
-- 0646's function bodies are carried over unchanged except for the lines
-- named here.
--
-- ── 1. verify_face refused every photo taken by hand ─────────────────────────
-- 0646 refused a check with `p_liveness_passed is distinct from true` whenever
-- the school requires liveness (the default). The app sends NULL for a photo
-- the person took by hand after the live frame would not settle — glasses,
-- poor light, a phone whose eye-open reading never clears its floor — so
-- "Take a photo instead" could never pass. The CRM refuses only an explicit
-- FALSE (a frame that failed the rules), and still compares the rest; it
-- learned that in production when one phone was refused ten times on clear
-- photographs. Now the same here. A null check is never learned from.
--
-- ── 2. my_face_status reported a kinder agreement than approval uses ─────────
-- The phone was shown the front photo against the BEST side photo, while
-- decide_face_enrolment judges it against the WORST. So the app could say
-- "waiting for approval" for poses the office would be refused when it tried
-- to approve. my_face_status now reports what approval judges (worst side,
-- or the three against each other when there is no front), and also the
-- caller's school_id, which the app builds its upload folder from.
--
-- ── 3. Face photos were readable across schools ──────────────────────────────
-- face_captures_read/write/delete (0174, restored by 0395) checked only the
-- caller's attendance permission, never the folder: anybody holding
-- attendance:view in one school could list and read another school's face
-- photographs. Every other private bucket in 0395 is held to the school's own
-- folder; this one now is too. Paths are `<school_id>/<staff_id>/…` from every
-- writer (app, browser, kiosk route), so nothing the code reads moves out of
-- reach. 0646's face_captures_own_insert was already folder-scoped.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1 + 2. my_face_status — the agreement approval judges, and the school
-- -----------------------------------------------------------------------------
create or replace function public.my_face_status()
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
      'school_id', v_school,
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
    -- What decide_face_enrolment will judge: the front against the WORST side,
    -- and all three against each other when there is no front.
    select w.agreement into v_agree from public.face_front_worst_agreement(v_row.id) w;
    if v_agree is null then
      v_agree := public.face_self_similarity(v_row.id);
    end if;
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
    'school_id',             v_school,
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
-- 1. verify_face — refuse a failed liveness check, compare an unvouched one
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
  -- Only a check that FAILED liveness is refused. Null is "not vouched for" —
  -- a photo the person took by hand when the live frame would not settle —
  -- and is still compared (CRM's verify_face). It is never learned from:
  -- learning below asks for `p_liveness_passed is true`.
  elsif coalesce(v_set.require_liveness, true) and p_liveness_passed is false then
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
-- 3. face-captures — the school's own folder, as every other private bucket
-- -----------------------------------------------------------------------------
drop policy if exists face_captures_read on storage.objects;
create policy face_captures_read on storage.objects for select to authenticated
  using (
    bucket_id = 'face-captures'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_do('attendance', 'view'))
  );
drop policy if exists face_captures_write on storage.objects;
create policy face_captures_write on storage.objects for insert to authenticated
  with check (
    bucket_id = 'face-captures'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_do('attendance', 'edit'))
  );
drop policy if exists face_captures_delete on storage.objects;
create policy face_captures_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'face-captures'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_do('attendance', 'edit'))
  );


-- -----------------------------------------------------------------------------
-- Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_def text;
  v_bad text;
begin
  select pg_get_functiondef('public.verify_face(real[], text, text, boolean, smallint, numeric, numeric, real, text, text, text)'::regprocedure)
    into v_def;
  if v_def not like '%p_liveness_passed is false then%' or v_def like '%p_liveness_passed is distinct from true%' then
    raise exception '0648: verify_face still refuses an unvouched check';
  end if;

  select pg_get_functiondef('public.my_face_status()'::regprocedure) into v_def;
  if v_def not like '%face_front_worst_agreement%' or v_def not like '%''school_id''%' then
    raise exception '0648: my_face_status does not report the approval agreement and school';
  end if;

  select string_agg(policyname, ', ') into v_bad
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and policyname in ('face_captures_read', 'face_captures_write', 'face_captures_delete', 'face_captures_own_insert')
     and coalesce(qual, '') || coalesce(with_check, '') not like '%foldername%';
  if v_bad is not null then
    raise exception '0648: face-captures policies not held to the school folder: %', v_bad;
  end if;
  if (select count(*) from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname in ('face_captures_read', 'face_captures_write', 'face_captures_delete', 'face_captures_own_insert')) <> 4 then
    raise exception '0648: expected four face-captures policies';
  end if;

  if not has_function_privilege('authenticated', 'public.my_face_status()', 'execute')
     or has_function_privilege('anon', 'public.my_face_status()', 'execute') then
    raise exception '0648: my_face_status grants are wrong';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0228 — the sibling already studying here, found rather than asked about.
--
-- `options.enable_siblings` has read "Ask whether the child has a sibling at
-- this school" since 0079, and asking is all it ever did: a tick box on a form,
-- answered by the parent, joined to nothing. The office still had to search the
-- student list by surname to find out whether the family was already here — and
-- the answer matters at the counter, because a family with a child in Class VI
-- is a family with a sibling concession, a fee challan that should arrive as
-- one, and a claim on a seat that the school usually honours.
--
-- The school already holds everything needed to answer it. An admission record
-- carries the father's name, the mother's name, a mobile number and an email; a
-- student row carries the same four. So the match is made when the record is
-- written, by the database, for records typed at the counter and records
-- submitted through the public form alike — one trigger rather than a rule
-- copied into the two write paths that exist today and the third that will.
--
-- ── What counts as a match, and what it is allowed to claim ────────────────
-- Four signals, and they are not equal:
--
--   * mobile — the full ten digits, however either side punctuated them
--   * email  — case-folded
--   * father's name, mother's name — punctuation and spacing folded away
--
-- A mobile number or an email address identifies a household. Two parent names
-- matching identifies one nearly as well. ONE name matching does not: this
-- country has villages where half the fathers are named Ramesh Kumar, and a
-- screen that tells the registrar "sibling found" on that basis will be
-- believed the first three times and ignored ever after.
--
-- So the link is stored with the reason and a strength, and the screens say
-- "sibling" for the strong ones and "possible sibling" for the rest. A guess
-- that admits it is a guess is useful; one that does not is worse than silence.
--
-- ── Why a table and not a column on the enquiry ────────────────────────────
-- A family can already have two children here, so the answer is a list. The
-- reason for each match belongs beside it — "same mobile" and "same father's
-- name" are different levels of certainty about different rows, and a registrar
-- deciding whether to act on it needs to see which. `matched_on` carries it.
--
-- ── Why the links are recomputed rather than accumulated ───────────────────
-- The match is derived from fields staff edit. A mobile number corrected from
-- one family's to another's must not leave the first family's link behind, so
-- every recompute clears this enquiry's rows and writes what the record says
-- NOW. Nothing here is a decision a human made — a human-made link between two
-- enrolled children is `student_siblings` (0068) and is not touched by this.
--
-- ── What this deliberately does NOT do ─────────────────────────────────────
-- It does not re-scan when a NEW STUDENT is admitted. A child admitted today
-- does not change what last month's enquiries said, and a trigger on `students`
-- that re-matched every open enquiry would make every admission confirmation
-- pay for it. `recheck_admission_siblings()` re-runs one record on demand, and
-- the workspace offers it as a button.
--
-- It also does not act on what it finds. No fee concession is applied, no seat
-- is reserved, nothing is auto-filled. The school is TOLD, next to the record,
-- and decides. A concession granted by a name match is a concession granted by
-- a coincidence.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Comparison keys                                                         */
/* -------------------------------------------------------------------------- */

-- "R. K. Sharma", "r k sharma" and "R K  Sharma" are one name written by three
-- people. Folding is deliberately blunt — case, punctuation and runs of spaces
-- — because anything cleverer (initials, order, honorifics) starts guessing at
-- identity, and this function's answers become links a school acts on.
create or replace function public.admission_name_key(p_name text)
returns text language sql immutable set search_path = '' as $$
  select nullif(
    btrim(regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', ' ', 'g')),
    '')
$$;

comment on function public.admission_name_key(text) is
  'A parent name folded for comparison: lower case, punctuation and repeated '
  'spaces removed. Null for anything that folds to nothing. See 0228.';

-- The last ten digits, and only when there are ten. `+91 98765 43210`,
-- `098765 43210` and `9876543210` are one number; `98765` is not a number at
-- all for this purpose, and matching families on a fragment would join
-- households that share nothing but a typo.
create or replace function public.admission_phone_key(p_phone text)
returns text language sql immutable set search_path = '' as $$
  select case
    when length(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g')) >= 10
    then right(regexp_replace(p_phone, '\D', '', 'g'), 10)
  end
$$;

comment on function public.admission_phone_key(text) is
  'The last ten digits of a phone number, or null when it holds fewer than '
  'ten. Matching on a shorter fragment joins unrelated families. See 0228.';

create or replace function public.admission_email_key(p_email text)
returns text language sql immutable set search_path = '' as $$
  select nullif(lower(btrim(coalesce(p_email, ''))), '')
$$;

/* -------------------------------------------------------------------------- */
/* 2. The links                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.admission_enquiry_siblings (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  enquiry_id  uuid not null references public.admission_enquiries(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  /** Which signals matched: mobile, email, father, mother, parent. */
  matched_on  text[] not null check (cardinality(matched_on) > 0),
  confidence  text not null check (confidence in ('strong', 'possible')),
  matched_at  timestamptz not null default now(),

  unique (enquiry_id, student_id)
);

comment on table public.admission_enquiry_siblings is
  'An enrolled student who looks like a sibling of an admission record, found '
  'by matching parent names, mobile and email. Derived and recomputed on every '
  'write — never edited by hand, and not the same thing as student_siblings, '
  'which is a link a person made between two enrolled children. See 0228.';

create index if not exists idx_enquiry_siblings_enquiry
  on public.admission_enquiry_siblings (enquiry_id);
create index if not exists idx_enquiry_siblings_student
  on public.admission_enquiry_siblings (student_id);

select public.apply_tenant_rls('admission_enquiry_siblings', 'admissions');

/* -------------------------------------------------------------------------- */
/* 3. The matcher                                                             */
/* -------------------------------------------------------------------------- */

create or replace function public.match_admission_siblings(p_enquiry_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e         record;
  v_enabled boolean;
  v_father  text;
  v_mother  text;
  v_parent  text;
  v_phones  text[];
  v_emails  text[];
  v_count   integer;
begin
  select * into e from public.admission_enquiries where id = p_enquiry_id;
  if not found then return 0; end if;

  -- Recomputed from scratch every time: see the header. Cleared even when the
  -- school has switched the setting off, so switching it off takes the claims
  -- off the screen rather than freezing whatever was last true.
  delete from public.admission_enquiry_siblings where enquiry_id = p_enquiry_id;

  select coalesce(a.options -> 'enable_siblings' = 'true'::jsonb, false)
    into v_enabled
    from public.admission_settings a
   where a.school_id = e.school_id;

  if not coalesce(v_enabled, false) then return 0; end if;

  v_father := public.admission_name_key(e.details ->> 'father_name');
  v_mother := public.admission_name_key(e.details ->> 'mother_name');
  -- The counter form asks for one "Parent / guardian" and the detail tabs ask
  -- for both parents by name. Whichever the office filled in is the one that
  -- has to match, so the single field is tried against all three names on the
  -- student — and reported as `parent`, since which parent it was is unknown.
  v_parent := public.admission_name_key(e.parent_name);

  v_phones := array_remove(array[
    public.admission_phone_key(e.phone),
    public.admission_phone_key(e.details ->> 'father_mobile'),
    public.admission_phone_key(e.details ->> 'mother_mobile'),
    public.admission_phone_key(e.details ->> 'guardian_mobile')], null);

  v_emails := array_remove(array[
    public.admission_email_key(e.email),
    public.admission_email_key(e.details ->> 'father_email'),
    public.admission_email_key(e.details ->> 'mother_email')], null);

  if v_father is null and v_mother is null and v_parent is null
     and cardinality(v_phones) = 0 and cardinality(v_emails) = 0 then
    return 0;
  end if;

  insert into public.admission_enquiry_siblings
    (school_id, enquiry_id, student_id, matched_on, confidence)
  select e.school_id, e.id, s.id, m.matched_on,
         case
           when 'mobile' = any (m.matched_on)
             or 'email' = any (m.matched_on)
             or ('father' = any (m.matched_on) and 'mother' = any (m.matched_on))
           then 'strong'
           else 'possible'
         end
    from public.students s
    cross join lateral (
      select array_remove(array[
        case when v_phones && array_remove(array[
               public.admission_phone_key(s.phone),
               public.admission_phone_key(s.guardian_phone),
               public.admission_phone_key(s.details ->> 'father_mobile'),
               public.admission_phone_key(s.details ->> 'mother_mobile')], null)
             then 'mobile' end,
        case when v_emails && array_remove(array[
               public.admission_email_key(s.email),
               public.admission_email_key(s.details ->> 'father_email'),
               public.admission_email_key(s.details ->> 'mother_email')], null)
             then 'email' end,
        case when v_father is not null
              and v_father = public.admission_name_key(s.father_name)
             then 'father' end,
        case when v_mother is not null
              and v_mother = public.admission_name_key(s.mother_name)
             then 'mother' end,
        case when v_parent is not null
              and v_parent in (public.admission_name_key(s.father_name),
                               public.admission_name_key(s.mother_name),
                               public.admission_name_key(s.guardian_name))
             then 'parent' end
      ], null) as matched_on
    ) m
   where s.school_id = e.school_id
     and s.status = 'active'
     -- A confirmed record has become a student. That student is the child this
     -- record is about, not a sibling of it.
     and (e.student_id is null or s.id <> e.student_id)
     and cardinality(m.matched_on) > 0
   -- A school that stores one office number on every student would otherwise
   -- map the whole roll to one enquiry. Ten is more siblings than any family
   -- has; past that the data is wrong, and a wall of them helps nobody.
   order by (case
               when 'mobile' = any (m.matched_on) or 'email' = any (m.matched_on) then 0
               else 1 end),
            s.admission_no nulls last
   limit 10;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.match_admission_siblings(uuid) is
  'Recompute the enrolled students who look like siblings of one admission '
  'record. Clears the record''s links first, and writes none at all unless the '
  'school has enable_siblings switched on. See 0228.';

revoke all on function public.match_admission_siblings(uuid) from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Kept current                                                            */
/* -------------------------------------------------------------------------- */

create or replace function public.trg_match_admission_siblings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.match_admission_siblings(new.id);
  return null;
end $$;

-- AFTER, and listing its columns: the match reads the row as saved, and a save
-- that touched only the follow-up date has not changed who the family is.
drop trigger if exists trg_enquiry_sibling_match on public.admission_enquiries;
create trigger trg_enquiry_sibling_match
  after insert or update of parent_name, phone, email, details, student_id
  on public.admission_enquiries
  for each row execute function public.trg_match_admission_siblings();

-- The on-demand re-run, for the case the trigger deliberately does not cover:
-- a sibling admitted after this record was taken. Security definer because the
-- matcher is, so the gate is stated here rather than inherited from a policy
-- that does not apply to a function's own reads.
create or replace function public.recheck_admission_siblings(p_enquiry_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
begin
  select school_id into v_school
    from public.admission_enquiries where id = p_enquiry_id;

  if v_school is null or v_school <> public.current_school_id() then
    raise exception 'That admission record is not in this school.';
  end if;

  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to edit admission records.';
  end if;

  return public.match_admission_siblings(p_enquiry_id);
end $$;

comment on function public.recheck_admission_siblings(uuid) is
  'Re-run sibling matching for one record in the caller''s own school, for '
  'when a sibling was admitted after the record was taken. See 0228.';

revoke all on function public.recheck_admission_siblings(uuid) from public, anon;
grant execute on function public.recheck_admission_siblings(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_elder   uuid;
  v_other   uuid;
  v_enquiry uuid;
  v_rows    integer;
begin
  insert into public.schools (name, code) values ('zz-probe-0228', 'zzp0228')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, mother_name, phone, status)
  values (v_school, v_session, 'Elder', 'Sharma', 'VI',
          'R. K. Sharma', 'Sunita Sharma', '+91 98765 43210', 'active')
    returning id into v_elder;

  -- Same surname, different family: the name alone must not make them siblings
  -- of anybody, and the shared surname must not make them strong.
  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, phone, status)
  values (v_school, v_session, 'Unrelated', 'Sharma', 'VIII',
          'Mahesh Sharma', '9000000001', 'active')
    returning id into v_other;

  /* ---- Switched off: nothing is claimed --------------------------------- */
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status,
     parent_name, phone, details)
  values (v_school, v_session, 'Younger Sharma', 'I', 'enquiry',
          'R K Sharma', '098765 43210',
          jsonb_build_object('father_name', 'r k sharma'))
    returning id into v_enquiry;

  if exists (select 1 from public.admission_enquiry_siblings where enquiry_id = v_enquiry) then
    raise exception '0228: siblings were mapped with the setting switched off';
  end if;

  /* ---- Switched on ------------------------------------------------------ */
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || '{"enable_siblings": true}'::jsonb
   where school_id = v_school;

  -- The matcher directly: `recheck_admission_siblings` is the gate for a
  -- signed-in user and refuses this connection, which has no school and no
  -- grants. That it refuses is the point of it; what is being proved here is
  -- what the matcher does once past it.
  v_rows := public.match_admission_siblings(v_enquiry);
  if v_rows < 1 then
    raise exception '0228: the matcher reported % links for a family that is here', v_rows;
  end if;

  if not exists (
    select 1 from public.admission_enquiry_siblings
     where enquiry_id = v_enquiry and student_id = v_elder and confidence = 'strong'
       and 'mobile' = any (matched_on) and 'father' = any (matched_on)) then
    raise exception '0228: the elder sibling was not matched on mobile and father''s name';
  end if;

  if exists (select 1 from public.admission_enquiry_siblings
              where enquiry_id = v_enquiry and student_id = v_other) then
    raise exception '0228: an unrelated child with the same surname was mapped as a sibling';
  end if;

  /* ---- One name alone is a guess, and says so --------------------------- */
  update public.admission_enquiries
     set phone = '9000000009',
         parent_name = 'Mahesh Sharma',
         details = jsonb_build_object('father_name', 'Mahesh Sharma')
   where id = v_enquiry;

  if not exists (
    select 1 from public.admission_enquiry_siblings
     where enquiry_id = v_enquiry and student_id = v_other and confidence = 'possible') then
    raise exception '0228: a lone father-name match was not recorded, or not as a guess';
  end if;

  -- And the household that no longer matches is gone rather than left behind.
  if exists (select 1 from public.admission_enquiry_siblings
              where enquiry_id = v_enquiry and student_id = v_elder) then
    raise exception '0228: a stale sibling link survived the number being corrected';
  end if;

  /* ---- A fragment of a number is not a household ------------------------ */
  update public.admission_enquiries
     set parent_name = null, details = '{}'::jsonb, phone = '43210'
   where id = v_enquiry;

  if exists (select 1 from public.admission_enquiry_siblings where enquiry_id = v_enquiry) then
    raise exception '0228: a five-digit phone fragment matched a family';
  end if;

  -- `purge_school` rather than a plain delete: since 0126 a school carries a
  -- fee ledger no delete may touch, and 0128 made this the one supported way
  -- past it. A probe school left behind would be a tenant nobody owns.
  perform public.purge_school(v_school);
  raise notice '0228: sibling mapping verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

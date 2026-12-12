-- =============================================================================
-- 0259 — the family, on one screen: siblings, staff children, and a decision.
--
-- 0228 taught the database to notice that an applicant's family is already
-- here, and 0229 taught it to notice for every record at once when the setting
-- is switched. What neither did is let anybody ACT on the noticing. The match
-- appears as a badge beside one record at a time, it is recomputed on every
-- save, and there is nowhere to say "yes, that is the brother" or "no, that is
-- a different Ramesh Kumar". A suggestion nobody can accept or dismiss is a
-- suggestion that is read once and scrolled past ever after.
--
-- This adds the two things the office actually needs, and one it has asked for
-- since the first season the ERP ran:
--
--   1. STAFF CHILDREN. A teacher's child applying to the school the teacher
--      teaches at is the same problem as a sibling — a family already here,
--      unrecognised because nobody joined two tables. The fee concession, the
--      seat, the "do not put this child in their mother's section" rule all
--      hang off it, and today it is remembered by whoever happens to know the
--      staff room. Matched the same way and with the same honesty about
--      strength (`admission_enquiry_staff_parents`).
--
--   2. A DECISION. Both kinds of match are guesses, recomputed from fields
--      staff edit. A human's yes or no is not, and must survive every
--      recompute — so it lives in its own table (`admission_family_links`),
--      keyed on the pair, carrying who decided and when. Rejecting is as
--      important as confirming: it is what takes a wrong guess off the screen
--      permanently instead of leaving it to be re-read every morning.
--
--   3. THE LINK, KEPT. A sibling confirmed while the child is still an
--      applicant becomes a `student_siblings` row (0068) the moment that
--      applicant becomes a student — not before, because there is no student to
--      link. The registrar decides once, at the counter, and the student record
--      is right without anybody remembering to go back.
--
-- ── Why the guess and the decision are different tables ────────────────────
-- `admission_enquiry_siblings` is cleared and rewritten on every save of the
-- parent fields. That is correct for a derived claim and fatal for a human's
-- answer. Keeping the decision in the same row would mean a corrected mobile
-- number silently discarding a registrar's confirmation; keeping it in its own
-- table means the two can disagree, which is exactly what a stale confirmation
-- should look like — visible, and someone's to resolve.
--
-- ── Why a decision may exist with no matching guess ────────────────────────
-- The screens let a registrar link a sibling the matcher never proposed: two
-- children of one family whose records share nothing but a surname the office
-- knows. So `admission_family_links` references the student or the staff
-- member directly rather than a row in the guess table, and nothing here
-- requires a guess to have been made first.
--
-- ── What this still deliberately does NOT do ───────────────────────────────
-- No concession is applied, no seat is held, no fee is changed. Confirming
-- records a fact; what the school does about the fact stays the school's. The
-- flags are published as a view for Fees and the reports to read, which is the
-- whole of the automation.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The staff parent a child applied under                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.admission_enquiry_staff_parents (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  enquiry_id  uuid not null references public.admission_enquiries(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  /** Which signals matched: mobile, email, father, mother, parent, spouse. */
  matched_on  text[] not null check (cardinality(matched_on) > 0),
  /** Which parent this staff member appears to be, where the match said so. */
  relation    text check (relation is null or relation in ('father', 'mother', 'parent')),
  confidence  text not null check (confidence in ('strong', 'possible')),
  matched_at  timestamptz not null default now(),

  unique (enquiry_id, staff_id)
);

comment on table public.admission_enquiry_staff_parents is
  'A member of staff who looks like a parent of an admission applicant, found '
  'by matching the parents named on the record against staff names, mobiles, '
  'emails and spouse names. Derived and recomputed on every write — the '
  'human''s answer about it lives in admission_family_links. See 0259.';

create index if not exists idx_enquiry_staff_parents_enquiry
  on public.admission_enquiry_staff_parents (enquiry_id);
create index if not exists idx_enquiry_staff_parents_staff
  on public.admission_enquiry_staff_parents (staff_id);

select public.apply_tenant_rls('admission_enquiry_staff_parents', 'admissions');

/* -------------------------------------------------------------------------- */
/* 2. The matcher                                                             */
/* -------------------------------------------------------------------------- */
--
-- Deliberately shaped like `match_admission_siblings` (0228) rather than merged
-- with it. The two answer different questions against different tables, and the
-- signals that make one strong do not make the other strong: two parent names
-- matching one STUDENT means a shared household, while two parent names
-- matching one STAFF member is impossible — a person is one parent, not both.
--
-- What replaces it here is the spouse. A school that holds "Spouse name" on the
-- staff record can confirm the other half of the couple, and a staff member
-- whose name matches the father AND whose spouse's name matches the mother is
-- not a coincidence in the way a lone shared name is.

create or replace function public.match_admission_staff_parents(p_enquiry_id uuid)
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

  -- Recomputed from scratch, for the reason 0228 gives: a mobile number
  -- corrected from one household's to another's must not leave the first
  -- household's claim behind. Cleared even when the setting is off, so
  -- switching it off takes the claims off the screen.
  delete from public.admission_enquiry_staff_parents where enquiry_id = p_enquiry_id;

  select coalesce(a.options -> 'enable_staff_children' = 'true'::jsonb, false)
    into v_enabled
    from public.admission_settings a
   where a.school_id = e.school_id;

  if not coalesce(v_enabled, false) then return 0; end if;

  v_father := public.admission_name_key(e.details ->> 'father_name');
  v_mother := public.admission_name_key(e.details ->> 'mother_name');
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

  insert into public.admission_enquiry_staff_parents
    (school_id, enquiry_id, staff_id, matched_on, relation, confidence)
  select e.school_id, e.id, s.id, m.matched_on,
         case
           when 'father' = any (m.matched_on) then 'father'
           when 'mother' = any (m.matched_on) then 'mother'
           when 'parent' = any (m.matched_on) then 'parent'
         end,
         case
           when 'mobile' = any (m.matched_on)
             or 'email' = any (m.matched_on)
             or ('spouse' = any (m.matched_on)
                 and (m.matched_on && array['father', 'mother', 'parent']))
           then 'strong'
           else 'possible'
         end
    from public.staff s
    cross join lateral (
      -- A staff member's name as three tables spell it: the two columns, and
      -- the middle name a school may keep in `details`. "Rajesh Sharma" and
      -- "Rajesh Kumar Sharma" are one teacher, and the parent writing the
      -- admission form is the one who decides which of the two gets typed.
      select array_remove(array[
        public.admission_name_key(concat_ws(' ', s.first_name, s.last_name)),
        public.admission_name_key(
          concat_ws(' ', s.first_name, s.details ->> 'middle_name', s.last_name))
      ], null) as names,
      public.admission_name_key(s.details ->> 'spouse_name') as spouse
    ) n
    cross join lateral (
      select array_remove(array[
        case when v_phones && array_remove(array[
               public.admission_phone_key(s.phone),
               public.admission_phone_key(s.details ->> 'alternate_phone')], null)
             then 'mobile' end,
        case when v_emails && array_remove(array[
               public.admission_email_key(s.email),
               public.admission_email_key(s.details ->> 'personal_email')], null)
             then 'email' end,
        case when v_father is not null and v_father = any (n.names) then 'father' end,
        case when v_mother is not null and v_mother = any (n.names) then 'mother' end,
        -- Only where neither parent field named them: `parent` means "one of
        -- the two, and the record does not say which", and reporting it beside
        -- a definite `father` would make the screen say both.
        case when v_parent is not null and v_parent = any (n.names)
              and not (v_father is not null and v_father = any (n.names))
              and not (v_mother is not null and v_mother = any (n.names))
             then 'parent' end,
        -- The other half of the couple. Whichever parent this staff member is
        -- not, matched against the spouse named on the staff record.
        case when n.spouse is not null
              and n.spouse in (coalesce(v_father, ''), coalesce(v_mother, ''),
                               coalesce(v_parent, ''))
             then 'spouse' end
      ], null) as matched_on
    ) m
   where s.school_id = e.school_id
     and s.status = 'active'
     and cardinality(m.matched_on) > 0
   -- A child has two parents. Four allows for a school that holds the same
   -- mobile on a husband and wife who both teach here, and stops a switchboard
   -- number stored on forty staff records from mapping the whole staff room.
   order by (case
               when 'mobile' = any (m.matched_on) or 'email' = any (m.matched_on) then 0
               else 1 end),
            s.employee_no nulls last
   limit 4;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.match_admission_staff_parents(uuid) is
  'Recompute the staff members who look like parents of one admission record. '
  'Clears the record''s claims first, and writes none at all unless the school '
  'has enable_staff_children switched on. See 0259.';

revoke all on function public.match_admission_staff_parents(uuid) from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Kept current                                                            */
/* -------------------------------------------------------------------------- */
--
-- A second trigger rather than an edit to 0228's. The two matchers are gated by
-- two different settings and a school may well want one without the other; one
-- trigger doing both would make a school that wants staff children pay for a
-- sibling scan it switched off, and would make either matcher's failure the
-- other one's failure too.

create or replace function public.trg_match_admission_staff_parents()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.match_admission_staff_parents(new.id);
  return null;
end $$;

drop trigger if exists trg_enquiry_staff_parent_match on public.admission_enquiries;
create trigger trg_enquiry_staff_parent_match
  after insert or update of parent_name, phone, email, details
  on public.admission_enquiries
  for each row execute function public.trg_match_admission_staff_parents();

create or replace function public.recheck_admission_staff_parents(p_enquiry_id uuid)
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

  return public.match_admission_staff_parents(p_enquiry_id);
end $$;

revoke all on function public.recheck_admission_staff_parents(uuid) from public, anon;
grant execute on function public.recheck_admission_staff_parents(uuid) to authenticated;

-- The school-wide sweep, for the two moments 0229 describes: the setting being
-- switched on over records that predate it, and being switched off over records
-- that still carry its claims. A member of staff joining is a third — a teacher
-- hired in June does not change what May's records said, and this is what the
-- workspace's "Check again" runs to make it so.
create or replace function public.recheck_school_admission_staff_parents()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
  v_id     uuid;
  v_total  integer := 0;
begin
  v_school := public.current_school_id();

  if v_school is null then
    raise exception 'No school is selected.';
  end if;

  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to edit admission records.';
  end if;

  for v_id in
    select id from public.admission_enquiries where school_id = v_school
  loop
    v_total := v_total + public.match_admission_staff_parents(v_id);
  end loop;

  return v_total;
end $$;

revoke all on function public.recheck_school_admission_staff_parents() from public, anon;
grant execute on function public.recheck_school_admission_staff_parents() to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The decision                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.admission_family_links (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  enquiry_id  uuid not null references public.admission_enquiries(id) on delete cascade,
  kind        text not null check (kind in ('sibling', 'staff_child')),
  /** Set for `sibling`: the enrolled brother or sister. */
  student_id  uuid references public.students(id) on delete cascade,
  /** Set for `staff_child`: the member of staff who is the parent. */
  staff_id    uuid references public.staff(id) on delete cascade,
  /**
   * Whichever of the two above this row is about.
   *
   * Generated rather than written, because it exists for exactly one reason:
   * to be the third column of a REAL unique constraint. The obvious shape —
   * two partial unique indexes, one per kind — is correct about the data and
   * useless in practice, because `on conflict (enquiry_id, student_id)` cannot
   * use a partial index without repeating its predicate, and no client library
   * can express that. An upsert against it fails outright with 42P10, which is
   * how confirming a match from the board turned out to do nothing at all.
   */
  target_id   uuid generated always as (coalesce(student_id, staff_id)) stored,
  relation    text check (relation is null or relation in ('father', 'mother', 'parent')),
  decision    text not null check (decision in ('confirmed', 'rejected')),
  /** What the matcher claimed at the moment a human answered it. Kept so a
   *  confirmation can be read back as "confirmed against a mobile match"
   *  rather than against whatever the record happens to say today. */
  matched_on  text[],
  note        text,
  decided_by  uuid references public.profiles(id) on delete set null,
  decided_at  timestamptz not null default now(),

  constraint admission_family_links_target check (
    (kind = 'sibling'     and student_id is not null and staff_id is null) or
    (kind = 'staff_child' and staff_id   is not null and student_id is null)),

  -- One pair, one answer. `kind` is in the key rather than implied by which
  -- column is set, so the constraint reads as the rule it enforces.
  unique (enquiry_id, kind, target_id)
);

comment on table public.admission_family_links is
  'A person''s answer about a family match: yes this is the sibling, no this '
  'is a different family with the same name. Survives every recompute of the '
  'guess tables, which is the whole reason it is not a column on them. '
  'Rejections are stored, not deleted — a dismissed guess that comes back '
  'tomorrow was never dismissed. See 0259.';

create index if not exists idx_family_links_enquiry
  on public.admission_family_links (enquiry_id);
create index if not exists idx_family_links_school_kind
  on public.admission_family_links (school_id, kind, decision);

select public.apply_tenant_rls('admission_family_links', 'admissions');

/* -------------------------------------------------------------------------- */
/* 5. The flags, for everybody else to read                                   */
/* -------------------------------------------------------------------------- */
--
-- `security_invoker` so each half is filtered by the reader's own policies: a
-- role that cannot see admission records must not learn how many siblings one
-- has by counting rows in a view.
--
-- Confirmed only. A suggestion is not a fact about the applicant, and the day
-- the Fees screen starts treating one as a fact is the day a concession is
-- granted on a coincidence.

create or replace view public.vw_admission_family_flags
with (security_invoker = true) as
select
  e.id                                                          as enquiry_id,
  e.school_id                                                   as school_id,
  count(*) filter (where l.kind = 'sibling')                     as sibling_count,
  count(*) filter (where l.kind = 'staff_child')                 as staff_parent_count,
  count(*) filter (where l.kind = 'sibling') > 0                 as is_sibling,
  count(*) filter (where l.kind = 'staff_child') > 0             as is_staff_child
from public.admission_enquiries e
left join public.admission_family_links l
  on l.enquiry_id = e.id and l.decision = 'confirmed'
group by e.id, e.school_id;

comment on view public.vw_admission_family_flags is
  'Per applicant: whether a sibling or a staff parent has been CONFIRMED by a '
  'person, and how many. The one thing Fees, concessions and the reports '
  'should read — never the guess tables, which are suggestions. See 0259.';

grant select on public.vw_admission_family_flags to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. A confirmation outlives the application                                 */
/* -------------------------------------------------------------------------- */
--
-- The registrar confirms the sibling while the child is still an applicant, so
-- there is no student row to link to yet — `student_siblings` (0068) is a link
-- between two ENROLLED children and cannot hold one of them as an enquiry.
--
-- The moment the admission is confirmed and `student_id` is set, it can. This
-- writes it then, from the answers already given, so the new student record
-- arrives with its family on it and nobody has to remember a decision taken
-- three months earlier at a counter.
--
-- Insert-only and `on conflict do nothing`: 0068's own trigger mirrors the
-- reverse direction, and a link a person made by hand on the student screen is
-- the same row this would write.

create or replace function public.materialise_admission_family_links()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.student_id is null or new.student_id is not distinct from old.student_id then
    return null;
  end if;

  insert into public.student_siblings (school_id, student_id, sibling_id, created_by)
  select new.school_id, new.student_id, l.student_id, l.decided_by
    from public.admission_family_links l
    join public.students s on s.id = l.student_id
   where l.enquiry_id = new.id
     and l.kind = 'sibling'
     and l.decision = 'confirmed'
     and l.student_id <> new.student_id
  on conflict (student_id, sibling_id) do nothing;

  return null;
end $$;

drop trigger if exists trg_family_links_materialise on public.admission_enquiries;
create trigger trg_family_links_materialise
  after update of student_id on public.admission_enquiries
  for each row execute function public.materialise_admission_family_links();

comment on function public.materialise_admission_family_links() is
  'When an applicant becomes a student, turn the sibling links a registrar '
  'confirmed during admission into student_siblings rows. See 0259.';

/* -------------------------------------------------------------------------- */
/* 7. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_teacher uuid;
  v_other   uuid;
  v_elder   uuid;
  v_child   uuid;
  v_enquiry uuid;
  v_rows    integer;
begin
  insert into public.schools (name, code) values ('zz-probe-0259', 'zzp0259')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  insert into public.staff
    (school_id, employee_no, first_name, last_name, phone, email, status, details)
  values (v_school, 'T-1', 'Rajesh', 'Sharma', '9812345671', 'rajesh@school.test',
          'active', jsonb_build_object('spouse_name', 'Anita Sharma'))
    returning id into v_teacher;

  -- A second teacher sharing nothing but a surname. The wall of false matches
  -- this table could produce is the reason a lone name is never strong.
  insert into public.staff
    (school_id, employee_no, first_name, last_name, status)
  values (v_school, 'T-2', 'Mahesh', 'Sharma', 'active')
    returning id into v_other;

  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, mother_name, phone, status)
  values (v_school, v_session, 'Elder', 'Sharma', 'VI',
          'Rajesh Sharma', 'Anita Sharma', '9812345671', 'active')
    returning id into v_elder;

  /* ---- Switched off: nothing is claimed --------------------------------- */
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status,
     parent_name, phone, details)
  values (v_school, v_session, 'Younger Sharma', 'I', 'enquiry',
          'Rajesh Sharma', '9990000001',
          jsonb_build_object('father_name', 'Rajesh Sharma',
                             'mother_name', 'Anita Sharma'))
    returning id into v_enquiry;

  if exists (select 1 from public.admission_enquiry_staff_parents where enquiry_id = v_enquiry) then
    raise exception '0259: a staff parent was claimed with the setting switched off';
  end if;

  /* ---- Switched on ------------------------------------------------------ */
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || '{"enable_staff_children": true}'::jsonb
   where school_id = v_school;

  v_rows := public.match_admission_staff_parents(v_enquiry);
  if v_rows <> 1 then
    raise exception '0259: the matcher claimed % staff parents, expected exactly the father', v_rows;
  end if;

  -- Father's name AND the spouse named on the staff record: a couple, not a
  -- coincidence, and the row has to say so in both `relation` and `confidence`.
  if not exists (
    select 1 from public.admission_enquiry_staff_parents
     where enquiry_id = v_enquiry and staff_id = v_teacher
       and relation = 'father' and confidence = 'strong'
       and 'father' = any (matched_on) and 'spouse' = any (matched_on)) then
    raise exception '0259: the teacher was not matched as the father, or not strongly';
  end if;

  if exists (select 1 from public.admission_enquiry_staff_parents
              where enquiry_id = v_enquiry and staff_id = v_other) then
    raise exception '0259: an unrelated teacher with the same surname was claimed as a parent';
  end if;

  /* ---- A lone name is a guess, and says so ------------------------------ */
  update public.admission_enquiries
     set parent_name = 'Mahesh Sharma', phone = '9990000002',
         details = jsonb_build_object('father_name', 'Mahesh Sharma')
   where id = v_enquiry;

  if not exists (
    select 1 from public.admission_enquiry_staff_parents
     where enquiry_id = v_enquiry and staff_id = v_other and confidence = 'possible') then
    raise exception '0259: a lone staff-name match was not recorded, or not as a guess';
  end if;

  if exists (select 1 from public.admission_enquiry_staff_parents
              where enquiry_id = v_enquiry and staff_id = v_teacher) then
    raise exception '0259: a stale staff-parent claim survived the record being corrected';
  end if;

  /* ---- The decision survives a recompute -------------------------------- */
  insert into public.admission_family_links
    (school_id, enquiry_id, kind, student_id, decision, matched_on)
  values (v_school, v_enquiry, 'sibling', v_elder, 'confirmed', array['mobile']);

  -- The board answers with an upsert, because changing one's mind is the
  -- normal case. Proven here rather than in the app: a partial unique index
  -- accepts the insert above and refuses this, and the difference is invisible
  -- until somebody presses Confirm twice.
  insert into public.admission_family_links
    (school_id, enquiry_id, kind, student_id, decision, matched_on)
  values (v_school, v_enquiry, 'sibling', v_elder, 'rejected', array['mobile'])
  on conflict (enquiry_id, kind, target_id) do update
    set decision = excluded.decision;

  if (select decision from public.admission_family_links
       where enquiry_id = v_enquiry and student_id = v_elder) <> 'rejected' then
    raise exception '0259: answering the same pair twice did not replace the answer';
  end if;

  -- Put it back, so what follows tests a confirmation rather than a rejection.
  update public.admission_family_links set decision = 'confirmed'
   where enquiry_id = v_enquiry and student_id = v_elder;

  update public.admission_enquiries set phone = '9990000003' where id = v_enquiry;
  perform public.match_admission_siblings(v_enquiry);
  perform public.match_admission_staff_parents(v_enquiry);

  if not exists (select 1 from public.admission_family_links
                  where enquiry_id = v_enquiry and decision = 'confirmed') then
    raise exception '0259: a registrar''s confirmation was wiped by a recompute';
  end if;

  if not (select is_sibling from public.vw_admission_family_flags where enquiry_id = v_enquiry) then
    raise exception '0259: a confirmed sibling did not raise the flag the fee screens read';
  end if;

  /* ---- And becomes a real link when the child is admitted --------------- */
  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name, status)
  values (v_school, v_session, 'Younger', 'Sharma', 'I', 'active')
    returning id into v_child;

  update public.admission_enquiries set student_id = v_child where id = v_enquiry;

  if not exists (select 1 from public.student_siblings
                  where student_id = v_child and sibling_id = v_elder) then
    raise exception '0259: the confirmed sibling was not written to the student record on admission';
  end if;

  -- 0068 mirrors it, so the elder child's own screen shows the new arrival.
  if not exists (select 1 from public.student_siblings
                  where student_id = v_elder and sibling_id = v_child) then
    raise exception '0259: the materialised sibling link was one-way';
  end if;

  -- `purge_school` deletes the enquiries, and 0005 refuses to delete one that
  -- has become a student — which the probe record deliberately just did. The
  -- link is released first, which is the only way past a guard that is doing
  -- exactly its job.
  update public.admission_enquiries set student_id = null where school_id = v_school;

  perform public.purge_school(v_school);
  raise notice '0259: staff-parent matching and family decisions verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

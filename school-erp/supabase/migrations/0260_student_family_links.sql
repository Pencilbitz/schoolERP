-- =============================================================================
-- 0260 — the same question, asked about a student instead of an applicant.
--
-- 0228/0229 and 0259 recognise a family behind an ADMISSION RECORD. That covers
-- the child who arrives through the admission desk and nobody else — and a
-- great many children do not. A school going live types its existing roll
-- straight into the student list; a mid-year joiner is added there by hand; a
-- bulk upload puts four hundred in at once. None of them ever was an
-- `admission_enquiries` row, so none of them has a sibling link, a staff-parent
-- link, or any way to acquire one.
--
-- The office's question is identical in both places: "is this child's family
-- already here — a brother or sister on the roll, or a parent on the staff?"
-- So the answer is built the same way, from the same folded keys, with the same
-- refusal to treat a lone shared name as a fact.
--
-- ── What is deliberately shared with the admission side ────────────────────
-- `admission_name_key`, `admission_phone_key` and `admission_email_key` (0228).
-- They fold a name, a mobile and an email for comparison and know nothing about
-- admissions; a second copy under a student-flavoured name would be a second
-- definition of what "the same person" means, and the two would drift.
--
-- The SETTINGS are shared too: `enable_siblings` and `enable_staff_children`
-- gate this exactly as they gate the admission matchers. A school that has said
-- "recognise families for us" has said it once, about families — being asked
-- again, in a different module, with the two answers free to disagree, is how a
-- school ends up with the badge on one screen and not the other and no idea
-- which switch it missed.
--
-- ── Why there is no trigger on `students` ──────────────────────────────────
-- This is the point 0228 makes about `students` and makes again here, the other
-- way round. Matching one student against the roll is a scan of the roll; doing
-- it inside a trigger means a bulk upload of four hundred children pays for
-- four hundred scans while the clerk watches a progress bar, and a school going
-- live pays for it over its entire roll at once.
--
-- So nothing here runs on a write. `recheck_student_family(p_student_id)` does
-- one child on demand, `recheck_school_student_family()` does the roll, and the
-- board offers the second as a button. The cost lands when somebody asks for
-- it, which is also the only moment anybody is waiting for the answer.
--
-- ── Why a confirmed sibling becomes a `student_siblings` row ───────────────
-- Because that table already exists (0068), the student record's own Siblings
-- tab already reads it, and the fee and messaging code that cares about
-- families already joins to it. A second, parallel notion of "these two are
-- siblings" would mean every later query choosing between them.
--
-- So the decision table is the ANSWER and `student_siblings` is the FACT it
-- produces: confirming writes the row, taking the answer back removes it, and
-- 0068's own trigger mirrors both directions. A link made by hand on the
-- student record has no decision row and is left alone — it is already the fact
-- this would have produced.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The guesses                                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_sibling_matches (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  sibling_id  uuid not null references public.students(id) on delete cascade,
  matched_on  text[] not null check (cardinality(matched_on) > 0),
  confidence  text not null check (confidence in ('strong', 'possible')),
  matched_at  timestamptz not null default now(),

  constraint student_sibling_matches_not_self check (student_id <> sibling_id),
  unique (student_id, sibling_id)
);

comment on table public.student_sibling_matches is
  'An enrolled student who looks like a sibling of another, found by matching '
  'parent names, mobile and email. Derived and rewritten on demand — never '
  'edited, and not the same thing as student_siblings (0068), which is the '
  'fact a person confirmed. See 0260.';

create index if not exists idx_student_sibling_matches_student
  on public.student_sibling_matches (student_id);

create table if not exists public.student_staff_parents (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  matched_on  text[] not null check (cardinality(matched_on) > 0),
  relation    text check (relation is null or relation in ('father', 'mother', 'parent')),
  confidence  text not null check (confidence in ('strong', 'possible')),
  matched_at  timestamptz not null default now(),

  unique (student_id, staff_id)
);

comment on table public.student_staff_parents is
  'A member of staff who looks like a parent of an enrolled student. Derived '
  'and rewritten on demand. See 0260.';

create index if not exists idx_student_staff_parents_student
  on public.student_staff_parents (student_id);
create index if not exists idx_student_staff_parents_staff
  on public.student_staff_parents (staff_id);

select public.apply_tenant_rls('student_sibling_matches', 'students');
select public.apply_tenant_rls('student_staff_parents', 'students');

/* -------------------------------------------------------------------------- */
/* 2. The decision                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_family_links (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  kind        text not null check (kind in ('sibling', 'staff_child')),
  /** Set for `sibling`: the brother or sister, also enrolled. */
  sibling_id  uuid references public.students(id) on delete cascade,
  /** Set for `staff_child`: the member of staff who is the parent. */
  staff_id    uuid references public.staff(id) on delete cascade,
  /** Generated, for the same reason as 0259's: `on conflict` needs a real
   *  unique constraint, and a partial index cannot be one. */
  target_id   uuid generated always as (coalesce(sibling_id, staff_id)) stored,
  relation    text check (relation is null or relation in ('father', 'mother', 'parent')),
  decision    text not null check (decision in ('confirmed', 'rejected')),
  matched_on  text[],
  note        text,
  decided_by  uuid references public.profiles(id) on delete set null,
  decided_at  timestamptz not null default now(),

  constraint student_family_links_target check (
    (kind = 'sibling'     and sibling_id is not null and staff_id is null) or
    (kind = 'staff_child' and staff_id   is not null and sibling_id is null)),

  constraint student_family_links_not_self check (sibling_id is null or sibling_id <> student_id),

  unique (student_id, kind, target_id)
);

comment on table public.student_family_links is
  'A person''s answer about a student''s family: yes this is the brother, no '
  'this is a different Ramesh Kumar. Confirming a sibling produces the '
  'student_siblings row the rest of the ERP already reads. See 0260.';

create index if not exists idx_student_family_links_student
  on public.student_family_links (student_id);
create index if not exists idx_student_family_links_school_kind
  on public.student_family_links (school_id, kind, decision);

select public.apply_tenant_rls('student_family_links', 'students');

/* -------------------------------------------------------------------------- */
/* 3. The matchers                                                            */
/* -------------------------------------------------------------------------- */

create or replace function public.match_student_siblings(p_student_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s         record;
  v_enabled boolean;
  v_father  text;
  v_mother  text;
  v_guard   text;
  v_phones  text[];
  v_emails  text[];
  v_count   integer;
begin
  select * into s from public.students where id = p_student_id;
  if not found then return 0; end if;

  delete from public.student_sibling_matches where student_id = p_student_id;

  select coalesce(a.options -> 'enable_siblings' = 'true'::jsonb, false)
    into v_enabled
    from public.admission_settings a
   where a.school_id = s.school_id;

  if not coalesce(v_enabled, false) then return 0; end if;

  v_father := public.admission_name_key(s.father_name);
  v_mother := public.admission_name_key(s.mother_name);
  v_guard  := public.admission_name_key(s.guardian_name);

  v_phones := array_remove(array[
    public.admission_phone_key(s.phone),
    public.admission_phone_key(s.guardian_phone),
    public.admission_phone_key(s.details ->> 'father_mobile'),
    public.admission_phone_key(s.details ->> 'mother_mobile')], null);

  v_emails := array_remove(array[
    public.admission_email_key(s.email),
    public.admission_email_key(s.details ->> 'father_email'),
    public.admission_email_key(s.details ->> 'mother_email')], null);

  if v_father is null and v_mother is null and v_guard is null
     and cardinality(v_phones) = 0 and cardinality(v_emails) = 0 then
    return 0;
  end if;

  insert into public.student_sibling_matches
    (school_id, student_id, sibling_id, matched_on, confidence)
  select s.school_id, s.id, o.id, m.matched_on,
         case
           when 'mobile' = any (m.matched_on)
             or 'email' = any (m.matched_on)
             or ('father' = any (m.matched_on) and 'mother' = any (m.matched_on))
           then 'strong'
           else 'possible'
         end
    from public.students o
    cross join lateral (
      select array_remove(array[
        case when v_phones && array_remove(array[
               public.admission_phone_key(o.phone),
               public.admission_phone_key(o.guardian_phone),
               public.admission_phone_key(o.details ->> 'father_mobile'),
               public.admission_phone_key(o.details ->> 'mother_mobile')], null)
             then 'mobile' end,
        case when v_emails && array_remove(array[
               public.admission_email_key(o.email),
               public.admission_email_key(o.details ->> 'father_email'),
               public.admission_email_key(o.details ->> 'mother_email')], null)
             then 'email' end,
        case when v_father is not null
              and v_father = public.admission_name_key(o.father_name)
             then 'father' end,
        case when v_mother is not null
              and v_mother = public.admission_name_key(o.mother_name)
             then 'mother' end,
        -- Only where neither parent field settled it. A guardian's name
        -- matching means "the same adult answers for both children", which is
        -- weaker than either parent matching and must not be reported as if it
        -- were one of them.
        case when v_guard is not null
              and v_guard = public.admission_name_key(o.guardian_name)
              and not (v_father is not null
                       and v_father = public.admission_name_key(o.father_name))
              and not (v_mother is not null
                       and v_mother = public.admission_name_key(o.mother_name))
             then 'parent' end
      ], null) as matched_on
    ) m
   where o.school_id = s.school_id
     and o.status = 'active'
     and o.id <> s.id
     and cardinality(m.matched_on) > 0
   order by (case
               when 'mobile' = any (m.matched_on) or 'email' = any (m.matched_on) then 0
               else 1 end),
            o.admission_no nulls last
   -- The same cap and the same reason as 0228: one office number stored on
   -- forty children would otherwise map the whole roll to each of them.
   limit 10;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.match_student_siblings(uuid) is
  'Recompute the enrolled students who look like siblings of one student. '
  'Writes nothing unless enable_siblings is on. See 0260.';

revoke all on function public.match_student_siblings(uuid) from public, anon, authenticated;

create or replace function public.match_student_staff_parents(p_student_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s         record;
  v_enabled boolean;
  v_father  text;
  v_mother  text;
  v_guard   text;
  v_phones  text[];
  v_emails  text[];
  v_count   integer;
begin
  select * into s from public.students where id = p_student_id;
  if not found then return 0; end if;

  delete from public.student_staff_parents where student_id = p_student_id;

  select coalesce(a.options -> 'enable_staff_children' = 'true'::jsonb, false)
    into v_enabled
    from public.admission_settings a
   where a.school_id = s.school_id;

  if not coalesce(v_enabled, false) then return 0; end if;

  v_father := public.admission_name_key(s.father_name);
  v_mother := public.admission_name_key(s.mother_name);
  v_guard  := public.admission_name_key(s.guardian_name);

  v_phones := array_remove(array[
    public.admission_phone_key(s.phone),
    public.admission_phone_key(s.guardian_phone),
    public.admission_phone_key(s.details ->> 'father_mobile'),
    public.admission_phone_key(s.details ->> 'mother_mobile')], null);

  v_emails := array_remove(array[
    public.admission_email_key(s.email),
    public.admission_email_key(s.details ->> 'father_email'),
    public.admission_email_key(s.details ->> 'mother_email')], null);

  if v_father is null and v_mother is null and v_guard is null
     and cardinality(v_phones) = 0 and cardinality(v_emails) = 0 then
    return 0;
  end if;

  insert into public.student_staff_parents
    (school_id, student_id, staff_id, matched_on, relation, confidence)
  select s.school_id, s.id, t.id, m.matched_on,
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
    from public.staff t
    cross join lateral (
      select array_remove(array[
        public.admission_name_key(concat_ws(' ', t.first_name, t.last_name)),
        public.admission_name_key(
          concat_ws(' ', t.first_name, t.details ->> 'middle_name', t.last_name))
      ], null) as names,
      public.admission_name_key(t.details ->> 'spouse_name') as spouse
    ) n
    cross join lateral (
      select array_remove(array[
        case when v_phones && array_remove(array[
               public.admission_phone_key(t.phone),
               public.admission_phone_key(t.details ->> 'alternate_phone')], null)
             then 'mobile' end,
        case when v_emails && array_remove(array[
               public.admission_email_key(t.email),
               public.admission_email_key(t.details ->> 'personal_email')], null)
             then 'email' end,
        case when v_father is not null and v_father = any (n.names) then 'father' end,
        case when v_mother is not null and v_mother = any (n.names) then 'mother' end,
        case when v_guard is not null and v_guard = any (n.names)
              and not (v_father is not null and v_father = any (n.names))
              and not (v_mother is not null and v_mother = any (n.names))
             then 'parent' end,
        case when n.spouse is not null
              and n.spouse in (coalesce(v_father, ''), coalesce(v_mother, ''),
                               coalesce(v_guard, ''))
             then 'spouse' end
      ], null) as matched_on
    ) m
   where t.school_id = s.school_id
     and t.status = 'active'
     and cardinality(m.matched_on) > 0
   order by (case
               when 'mobile' = any (m.matched_on) or 'email' = any (m.matched_on) then 0
               else 1 end),
            t.employee_no nulls last
   limit 4;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.match_student_staff_parents(uuid) is
  'Recompute the staff members who look like parents of one enrolled student. '
  'Writes nothing unless enable_staff_children is on. See 0260.';

revoke all on function public.match_student_staff_parents(uuid) from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Asked for, never triggered                                              */
/* -------------------------------------------------------------------------- */
--
-- See the header for why there is no trigger on `students`. These are the two
-- ways the answer is ever recomputed, and both are somebody pressing a button.

create or replace function public.recheck_student_family(p_student_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
begin
  select school_id into v_school from public.students where id = p_student_id;

  if v_school is null or v_school <> public.current_school_id() then
    raise exception 'That student is not in this school.';
  end if;

  if not public.can_access('students', true) then
    raise exception 'You do not have permission to edit student records.';
  end if;

  return public.match_student_siblings(p_student_id)
       + public.match_student_staff_parents(p_student_id);
end $$;

comment on function public.recheck_student_family(uuid) is
  'Look again for one student''s family — siblings on the roll and parents on '
  'the staff. Both at once, because a person opening one student''s record '
  'wants the whole answer. See 0260.';

revoke all on function public.recheck_student_family(uuid) from public, anon;
grant execute on function public.recheck_student_family(uuid) to authenticated;

-- One kind at a time here, unlike the per-student version: the board shows one
-- kind at a time, its button says which, and a school with staff children
-- switched off should not wait for a scan that is going to write nothing.
create or replace function public.recheck_school_student_family(p_kind text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
  v_id     uuid;
  v_total  integer := 0;
begin
  if p_kind not in ('sibling', 'staff_child', 'both') then
    raise exception 'Unknown kind: %', p_kind;
  end if;

  v_school := public.current_school_id();

  if v_school is null then
    raise exception 'No school is selected.';
  end if;

  if not public.can_access('students', true) then
    raise exception 'You do not have permission to edit student records.';
  end if;

  for v_id in
    select id from public.students where school_id = v_school and status = 'active'
  loop
    if p_kind in ('sibling', 'both') then
      v_total := v_total + public.match_student_siblings(v_id);
    end if;
    if p_kind in ('staff_child', 'both') then
      v_total := v_total + public.match_student_staff_parents(v_id);
    end if;
  end loop;

  return v_total;
end $$;

comment on function public.recheck_school_student_family(text) is
  'Re-run one or both student matchers over the caller''s whole roll. The one '
  'entry point for a school that has just switched the setting on, or just '
  'finished a bulk upload. See 0260.';

revoke all on function public.recheck_school_student_family(text) from public, anon;
grant execute on function public.recheck_school_student_family(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. A confirmed sibling is a `student_siblings` row                          */
/* -------------------------------------------------------------------------- */
--
-- Both directions are handled by 0068's own mirror triggers, so this writes and
-- deletes one row and lets those keep the other in step.

create or replace function public.sync_student_family_link()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.kind = 'sibling' then
      delete from public.student_siblings
       where student_id = old.student_id and sibling_id = old.sibling_id;
    end if;
    return old;
  end if;

  if new.kind <> 'sibling' then return new; end if;

  if new.decision = 'confirmed' then
    insert into public.student_siblings (school_id, student_id, sibling_id, created_by)
    values (new.school_id, new.student_id, new.sibling_id, new.decided_by)
    on conflict (student_id, sibling_id) do nothing;
  else
    -- Answered "not related" after having been confirmed. The fact has to go
    -- with the answer, or the student record keeps showing a sibling the
    -- registrar has just said is not one.
    delete from public.student_siblings
     where student_id = new.student_id and sibling_id = new.sibling_id;
  end if;

  return new;
end $$;

drop trigger if exists trg_student_family_link_sync on public.student_family_links;
create trigger trg_student_family_link_sync
  after insert or update or delete on public.student_family_links
  for each row execute function public.sync_student_family_link();

/* -------------------------------------------------------------------------- */
/* 6. The flags                                                               */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_student_family_flags
with (security_invoker = true) as
select
  s.id                                                   as student_id,
  s.school_id                                            as school_id,
  -- Counted from `student_siblings` rather than from the decisions, because a
  -- link made by hand on the student record is as real as one confirmed here
  -- and the fee screens must not be able to tell them apart.
  (select count(*) from public.student_siblings k where k.student_id = s.id)
                                                         as sibling_count,
  count(*) filter (where l.kind = 'staff_child')          as staff_parent_count,
  count(*) filter (where l.kind = 'staff_child') > 0      as is_staff_child
from public.students s
left join public.student_family_links l
  on l.student_id = s.id and l.decision = 'confirmed'
group by s.id, s.school_id;

comment on view public.vw_student_family_flags is
  'Per student: how many siblings are on the roll and whether a parent works '
  'here — confirmed facts only, never the guesses. See 0260.';

grant select on public.vw_student_family_flags to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_teacher uuid;
  v_elder   uuid;
  v_younger uuid;
  v_other   uuid;
  v_rows    integer;
begin
  insert into public.schools (name, code) values ('zz-probe-0260', 'zzp0260')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  insert into public.staff
    (school_id, employee_no, first_name, last_name, phone, status, details)
  values (v_school, 'T-1', 'Priya', 'Nair', '9811110000', 'active',
          jsonb_build_object('spouse_name', 'Suresh Nair'))
    returning id into v_teacher;

  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, mother_name, phone, status)
  values (v_school, v_session, 'Elder', 'Nair', 'VIII',
          'Suresh Nair', 'Priya Nair', '9811110000', 'active')
    returning id into v_elder;

  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, mother_name, phone, status)
  values (v_school, v_session, 'Younger', 'Nair', 'III',
          'Suresh Nair', 'Priya Nair', '98111 10000', 'active')
    returning id into v_younger;

  -- Same surname, different family. Must not become anybody's sibling.
  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, phone, status)
  values (v_school, v_session, 'Unrelated', 'Nair', 'V',
          'Mohan Nair', '9700000002', 'active')
    returning id into v_other;

  /* ---- Switched off: nothing is claimed --------------------------------- */
  if public.match_student_siblings(v_younger) <> 0
     or public.match_student_staff_parents(v_younger) <> 0 then
    raise exception '0260: a family was matched with the settings switched off';
  end if;

  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb)
                   || '{"enable_siblings": true, "enable_staff_children": true}'::jsonb
   where school_id = v_school;

  /* ---- The sibling ------------------------------------------------------ */
  v_rows := public.match_student_siblings(v_younger);
  if v_rows <> 1 then
    raise exception '0260: the sibling matcher claimed % children, expected the elder alone', v_rows;
  end if;

  if not exists (
    select 1 from public.student_sibling_matches
     where student_id = v_younger and sibling_id = v_elder and confidence = 'strong'
       and 'mobile' = any (matched_on)) then
    raise exception '0260: the elder child was not matched strongly on the shared mobile';
  end if;

  if exists (select 1 from public.student_sibling_matches
              where student_id = v_younger and sibling_id = v_other) then
    raise exception '0260: an unrelated child with the same surname was matched';
  end if;

  /* ---- The staff parent ------------------------------------------------- */
  if public.match_student_staff_parents(v_younger) <> 1 then
    raise exception '0260: the mother on the staff list was not found';
  end if;

  if not exists (
    select 1 from public.student_staff_parents
     where student_id = v_younger and staff_id = v_teacher
       and relation = 'mother' and confidence = 'strong') then
    raise exception '0260: the teacher was not recognised as the mother, or not strongly';
  end if;

  /* ---- Confirming produces the fact, in both directions ----------------- */
  insert into public.student_family_links
    (school_id, student_id, kind, sibling_id, decision, matched_on)
  values (v_school, v_younger, 'sibling', v_elder, 'confirmed', array['mobile']);

  if not exists (select 1 from public.student_siblings
                  where student_id = v_younger and sibling_id = v_elder) then
    raise exception '0260: confirming a sibling did not write the student_siblings row';
  end if;

  if not exists (select 1 from public.student_siblings
                  where student_id = v_elder and sibling_id = v_younger) then
    raise exception '0260: the confirmed sibling link was one-way';
  end if;

  if (select sibling_count from public.vw_student_family_flags where student_id = v_younger) <> 1 then
    raise exception '0260: the confirmed sibling did not reach the flags view';
  end if;

  /* ---- And changing one's mind takes it away ---------------------------- */
  update public.student_family_links set decision = 'rejected'
   where student_id = v_younger and sibling_id = v_elder;

  if exists (select 1 from public.student_siblings
              where student_id = v_younger and sibling_id = v_elder) then
    raise exception '0260: a rejected sibling was left on the student record';
  end if;

  -- The upsert the board actually uses, against the real unique constraint.
  insert into public.student_family_links
    (school_id, student_id, kind, sibling_id, decision)
  values (v_school, v_younger, 'sibling', v_elder, 'confirmed')
  on conflict (student_id, kind, target_id) do update
    set decision = excluded.decision;

  if not exists (select 1 from public.student_siblings
                  where student_id = v_younger and sibling_id = v_elder) then
    raise exception '0260: answering the same pair again did not restore the link';
  end if;

  perform public.purge_school(v_school);
  raise notice '0260: student family matching and decisions verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

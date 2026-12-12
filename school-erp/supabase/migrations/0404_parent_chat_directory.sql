-- =============================================================================
-- 0404 — A family's contact list is four names, not a staff roll
--
-- ── What the parent portal was offering ────────────────────────────────────
-- "New conversation" in `/parent/chat` called `chat_directory()` (0300), which
-- is the STAFF picker: every reachable profile in the school, ordered by name,
-- 60 rows, under the headings "Staff / Students / Parents" with filter chips
-- for each. A clerk deciding who to message wants exactly that. A parent does
-- not, for three separate reasons:
--
--   1. It answers the wrong question. A family opens that dialog holding a
--      question about ONE child — "she has been off all week", "is the trip
--      payment in?" — and the screen hands them an alphabetical roll with no
--      way to tell which of eleven names teaches their daughter.
--   2. Every name is unlabelled. `chat_directory` returns `role`, and every
--      teacher in the school renders as the word "teacher". The one fact that
--      would let a parent choose — *what this person is to my child* — is the
--      one fact not on screen.
--   3. Offering "Students" and "Parents" chips to a family invites a use the
--      school has not agreed to. The create path would refuse most of it
--      (`chat_settings_allow_conversation`), but a chip that yields an empty
--      list still reads as a door that happens to be locked today.
--
-- ── What this returns instead ──────────────────────────────────────────────
-- The people who actually stand between a family and an answer, in the order a
-- parent escalates through them, each carrying the label that earns its place:
--
--   class_teacher    the class/assistant class teacher of each of the caller's
--                    children  →  "Class teacher · LKG A"
--   subject_teacher  whoever teaches that class's subjects  →  "English,
--                    Art & Craft · LKG A"
--   principal        designation matching principal/head  →  "Principal"
--   office           the front desk and the school office  →  "Receptionist"
--
-- Nobody else. Not the librarian, not the bus attendant, not another family.
-- A school that wants a wider list changes `chat_settings`, which still gates
-- every row here — see the reachability note below.
--
-- ── One row per person, not one per reason ─────────────────────────────────
-- Rekha Pillai is LKG A's class teacher AND teaches three of its subjects. She
-- must appear once: a picker that lists the same face four times is a worse
-- answer than the roll this replaces. So the buckets are ranked (1..4), every
-- claim on a person is aggregated into one `detail` string, and `distinct on
-- (profile_id)` keeps the strongest claim. Ranking and de-duplication happen
-- in SQL rather than in the client precisely because the client would have to
-- re-derive "which of these labels wins", and it would drift.
--
-- ── Children, plural, and years ────────────────────────────────────────────
-- Scoped by `my_children()` (0342), not by the portal's active-child switcher.
-- Chat is not child-scoped anywhere else and should not start being: a parent
-- of two wants both class teachers in one list, which is why the class name
-- rides in the label. `is_current_session` filters out the teachers of a year
-- the family has left — last year's class teacher is not who you ask about
-- this week, and `my_children()` returns every year a child has a row in.
--
-- ── Staff without a login are not contacts ─────────────────────────────────
-- `staff.profile_id` is null for most staff in most tenants — a staff RECORD is
-- an HR row, and only some of them have been given a door. A conversation is
-- between profiles, so a null `profile_id` cannot be messaged and is dropped
-- here rather than rendered as a name that fails on tap.
--
-- ── Reachability is still the school's decision ────────────────────────────
-- Every row is passed through `chat_roles_may_interact` (→
-- `chat_settings_allow_conversation`, 0297) exactly as `chat_directory` does.
-- This function narrows what a parent is SHOWN; it never widens what they may
-- reach. A school that has switched parent↔teacher chat off gets an empty
-- class-teacher bucket here, and the create path would have refused anyway.
--
-- `security definer` with the school read from `current_school_id()` and never
-- from an argument — a definer function taking a school id is a tenant hole,
-- the lesson 0287 is named after.
-- =============================================================================

create or replace function public.chat_parent_directory(
  p_query text default ''
)
returns table (
  id uuid,
  full_name text,
  role text,
  avatar_url text,
  last_seen_at timestamptz,
  group_key text,
  group_label text,
  detail text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_school  uuid := public.current_school_id();
  v_trimmed text := btrim(coalesce(p_query, ''));
begin
  if v_school is null or v_uid is null then
    return;
  end if;

  return query
  with children as (
    -- Only the years the family is actually living in. `my_children()` is
    -- already scoped to this caller and this school.
    select c.class_id, c.section_id, c.academic_session_id,
           c.class_name
             || case when coalesce(c.section, '') <> '' then ' ' || c.section else '' end
             as class_label
      from public.my_children() c
     where c.is_current_session
       and c.class_id is not null
  ),

  -- (1) The class teacher, and the assistant if the section names one. Both
  --     are "class teacher" to a parent; the distinction is a staffroom one.
  class_teachers as (
    select st.profile_id,
           1 as rank,
           'class_teacher'::text as group_key,
           'Class teacher · ' || ch.class_label as detail
      from children ch
      join public.sections sec on sec.id = ch.section_id
      join public.staff st
        on st.id in (sec.class_teacher_id, sec.assistant_class_teacher_id)
     where st.profile_id is not null
  ),

  -- (2) Whoever teaches the subjects of that class. A class-wide allocation
  --     has `section_id` null and applies to every section of the class; a
  --     section-specific one must match the child's own section, or a parent
  --     in LKG A is handed LKG B's teachers.
  subject_teachers as (
    select st.profile_id,
           2 as rank,
           'subject_teacher'::text as group_key,
           string_agg(distinct sub.name, ', ' order by sub.name)
             || ' · ' || ch.class_label as detail
      from children ch
      join public.class_subjects cs
        on cs.class_id = ch.class_id
       and (cs.section_id is null or cs.section_id = ch.section_id)
      join public.subjects sub on sub.id = cs.subject_id
      join public.staff st on st.id = cs.staff_id
     where st.profile_id is not null
     group by st.profile_id, ch.class_label
  ),

  -- (3) and (4) are school-wide, so they are matched on the staff record
  --     rather than on anything to do with the child.
  --
  --     Matched on the DESIGNATION text, not on a role or a department. Roles
  --     are login permissions (`admin`/`staff`/`teacher`) and say nothing
  --     about who sits at the front desk; departments are named differently in
  --     every tenant already seeded ("Administration", "Teaching", "Support
  --     Staff"). The designation is the one field a school fills in with the
  --     job title itself, and `ilike` covers "Vice Principal", "Head of
  --     School" and "Front Desk Executive" without a per-tenant lookup table.
  leadership as (
    select st.profile_id,
           3 as rank,
           'principal'::text as group_key,
           coalesce(nullif(btrim(st.designation), ''), 'Principal') as detail
      from public.staff st
     where st.school_id = v_school
       and coalesce(st.status, 'active') = 'active'
       and st.profile_id is not null
       and (st.designation ilike '%principal%' or st.designation ilike '%head of school%')
  ),

  office as (
    select st.profile_id,
           4 as rank,
           'office'::text as group_key,
           coalesce(nullif(btrim(st.designation), ''), 'School office') as detail
      from public.staff st
     where st.school_id = v_school
       and coalesce(st.status, 'active') = 'active'
       and st.profile_id is not null
       and (
            st.designation ilike '%reception%'
         or st.designation ilike '%front desk%'
         or st.designation ilike '%front office%'
         or st.designation ilike '%office manager%'
         or st.designation ilike '%office admin%'
         or st.designation ilike '%administrator%'
       )
  ),

  claims as (
    select * from class_teachers
    union all select * from subject_teachers
    union all select * from leadership
    union all select * from office
  ),

  -- One row per person: the strongest claim wins the bucket, and every claim
  -- the same person has AT THAT RANK is folded into one label. Without the
  -- `distinct on`, a class teacher who also teaches three subjects is four
  -- rows.
  merged as (
    select distinct on (c.profile_id)
           c.profile_id,
           c.rank,
           c.group_key,
           string_agg(c.detail, ' · ') over (partition by c.profile_id, c.rank) as detail
      from claims c
     order by c.profile_id, c.rank
  )

  select p.id,
         p.full_name,
         p.role,
         p.avatar_url,
         p.last_seen_at,
         m.group_key,
         case m.group_key
           when 'class_teacher'   then 'Class teacher'
           when 'subject_teacher' then 'Subject teachers'
           when 'principal'       then 'Principal'
           else                        'School office'
         end,
         m.detail
    from merged m
    join public.profiles p on p.id = m.profile_id
   where p.school_id = v_school
     and p.id <> v_uid
     and p.is_active = true
     -- An empty query is a browse; this list is short enough to read whole.
     and (v_trimmed = '' or p.full_name ilike '%' || v_trimmed || '%')
     -- Never show somebody the create path would then refuse.
     and public.chat_roles_may_interact(v_uid, p.id)
   order by m.rank, p.full_name;
end $$;

grant execute on function public.chat_parent_directory(text) to authenticated;

comment on function public.chat_parent_directory(text) is
  'Parent chat directory (0404): the caller''s children''s class teachers and subject teachers, the principal and the school office — one labelled row per person, gated by chat_settings like chat_directory.';

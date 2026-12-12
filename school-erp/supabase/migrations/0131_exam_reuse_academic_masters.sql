-- =============================================================================
-- 0131 — ONE TERM LIST, ONE SUBJECT LIST.
--
-- Corrects a design mistake in 0104. It read §2.3 of the handover document —
-- "Subjects are created once as an independent Examination Subject Master
-- (separate from the Academic Subject list)" — and built exactly that: a
-- parallel `exam_terms`, `exam_subjects` and `exam_subject_classes`.
--
-- The school does not want two of anything. Terms are created in Academic
-- Structure; subjects are created once and mapped to classes in Settings; and
-- the examination module should USE those, so a subject means the same thing on
-- a timetable, in an exam and on a report card.
--
-- Everything needed was already there and I did not look hard enough:
--
--   `terms`          (0015) — school, session, name, dates, order
--   `subjects`       (0015) — with `subject_type` including `co_scholastic`
--                             and `is_graded`, which IS scholastic vs not
--   `class_subjects` (0015) — class + optional section + subject, with
--                             `is_elective`, `max_marks` and `pass_marks`
--
-- So `exam_subject_maps` now points at a `class_subjects` row, which pins the
-- class, the section and the subject in one reference and carries the marks the
-- class is examined out of. The three duplicate tables are dropped.
--
-- ── Why this is safe to do now and would not have been in a month ─────────
-- `exam_subject_maps` has **no rows**. The duplicate masters hold only the
-- default term the trigger creates and one verification leftover. Nothing a
-- school typed is being moved, so this is a repointing rather than a migration
-- of data — which is precisely why it is worth doing today.
--
-- ── The one thing that genuinely did not exist ───────────────────────────
-- `class_subjects.is_elective` says a subject is optional for a class. Nothing
-- said WHICH CHILDREN take it, so an elective could not be marked or printed
-- correctly. `student_subjects` is that, and only that: a row means this child
-- takes this optional subject. A mandatory subject needs no row, because the
-- whole class takes it and enrolling forty children in it would be forty rows
-- to keep in step with every transfer and promotion.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The academic term learns the two things an examination needs            */
/* -------------------------------------------------------------------------- */

alter table public.terms
  add column if not exists weightage numeric(5, 2) not null default 100
    check (weightage >= 0 and weightage <= 100);

alter table public.terms
  add column if not exists is_active boolean not null default true;

comment on column public.terms.weightage is
  'What this term is worth when a final result combines several of them '
  '(§2.1). Added by 0131 rather than kept on a parallel exam_terms table: a '
  'school has one list of terms.';
comment on column public.terms.is_active is
  'Off keeps the term for history and takes it out of this year''s result.';

/* -------------------------------------------------------------------------- */
/* 2. Who takes an optional subject                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_subjects (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete cascade,
  class_subject_id uuid not null references public.class_subjects(id) on delete cascade,

  -- Scope columns, filled by trigger from the child, like every per-student row.
  class_id         uuid references public.classes(id) on delete set null,
  section_id       uuid references public.sections(id) on delete set null,

  /**
   * A child may change elective mid-year. Dates rather than a flag, for the
   * reason the transport assignment gives: a flag cannot answer "was this
   * child taking Sanskrit in September" once they have stopped.
   */
  starts_on        date not null default current_date,
  ends_on          date,

  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint student_subjects_dates_ordered
    check (ends_on is null or ends_on >= starts_on)
);

-- One live enrolment per child per class-subject. Ended ones are history.
create unique index if not exists uq_student_subjects_live
  on public.student_subjects (student_id, class_subject_id) where ends_on is null;

create index if not exists idx_student_subjects_subject
  on public.student_subjects (class_subject_id) where ends_on is null;
create index if not exists idx_student_subjects_scope
  on public.student_subjects (class_id, section_id);

create or replace function public.sync_student_subject_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select s.class_id, s.section_id into new.class_id, new.section_id
    from public.students s where s.id = new.student_id;
  return new;
end $$;

drop trigger if exists trg_student_subjects_scope on public.student_subjects;
create trigger trg_student_subjects_scope
  before insert or update of student_id on public.student_subjects
  for each row execute function public.sync_student_subject_scope();

drop trigger if exists trg_student_subjects_touch on public.student_subjects;
create trigger trg_student_subjects_touch before update on public.student_subjects
  for each row execute function public.touch_updated_at();

/**
 * Does this child take this class-subject?
 *
 * True for everything the class takes, and for an elective only when the child
 * is enrolled. This is the one question a marks grid and a report card ask, so
 * it lives in one place rather than in each of them.
 */
create or replace function public.student_takes_subject(
  p_student_id uuid, p_class_subject_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when not coalesce((select cs.is_elective from public.class_subjects cs
                        where cs.id = p_class_subject_id), false)
      then true
    else exists (
      select 1 from public.student_subjects ss
       where ss.student_id = p_student_id
         and ss.class_subject_id = p_class_subject_id
         and ss.ends_on is null)
  end
$$;

revoke all on function public.student_takes_subject(uuid, uuid) from public, anon;
grant execute on function public.student_takes_subject(uuid, uuid) to authenticated;

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('student_subjects', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'An elective enrolment follows the child, like every other per-student row.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('student_subjects', 'subjects');

/* -------------------------------------------------------------------------- */
/* 3. An assessment belongs to an ACADEMIC term                               */
/* -------------------------------------------------------------------------- */

drop trigger if exists trg_exams_fill_term on public.exams;

alter table public.exams drop constraint if exists exams_term_id_fkey;

/**
 * Repoint every exam from the duplicate term to the academic one of the same
 * session: same name if there is one, otherwise the session's first term, and
 * if the session has no terms at all, one is created from the name the
 * duplicate carried. Nothing is left pointing at a row that is about to go.
 */
do $$
declare
  e record;
  v_term uuid;
begin
  -- Guarded, so this file re-runs cleanly after it has already dropped the
  -- table it reads here. On a fresh replay 0104 has created `exam_terms` and
  -- the names come across; on a second run there is nothing left to read and
  -- every exam already points where it should.
  for e in
    execute case
      when to_regclass('public.exam_terms') is not null then
        'select x.id, x.school_id, x.academic_session_id, t.name as old_name
           from public.exams x
           left join public.exam_terms t on t.id = x.term_id'
      else
        'select x.id, x.school_id, x.academic_session_id, null::text as old_name
           from public.exams x
          where not exists (select 1 from public.terms t where t.id = x.term_id)'
    end
  loop
    select t.id into v_term
      from public.terms t
     where t.academic_session_id = e.academic_session_id
       and lower(btrim(t.name)) = lower(btrim(coalesce(e.old_name, '')))
     limit 1;

    if v_term is null then
      select t.id into v_term
        from public.terms t
       where t.academic_session_id = e.academic_session_id
       order by t.sort_order, t.name
       limit 1;
    end if;

    if v_term is null then
      insert into public.terms (school_id, academic_session_id, name)
      values (e.school_id, e.academic_session_id, coalesce(e.old_name, 'Full Year'))
      on conflict (academic_session_id, name) do update set name = excluded.name
      returning id into v_term;
    end if;

    update public.exams set term_id = v_term where id = e.id;
  end loop;
end $$;

alter table public.exams
  add constraint exams_term_id_fkey
  foreign key (term_id) references public.terms(id) on delete restrict;

/** The session's first term, created if the school has not made one yet. */
create or replace function public.exam_default_term(p_school_id uuid, p_session_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select t.id into v_id
    from public.terms t
   where t.academic_session_id = p_session_id
   order by t.sort_order, t.name
   limit 1;

  if v_id is not null then return v_id; end if;

  -- A school that does not think in terms still gets one, and it is a row in
  -- the SAME list Academic Structure shows, not a private one.
  insert into public.terms (school_id, academic_session_id, name)
  values (p_school_id, p_session_id, 'Full Year')
  on conflict (academic_session_id, name) do update set name = excluded.name
  returning id into v_id;

  return v_id;
end $$;

drop trigger if exists trg_exams_fill_term on public.exams;
create trigger trg_exams_fill_term before insert or update of term_id, academic_session_id
  on public.exams
  for each row execute function public.exams_fill_term();

/* Report card templates are scoped to an academic term too. */
alter table public.document_templates drop constraint if exists document_templates_term_id_fkey;
update public.document_templates set term_id = null
 where term_id is not null
   and not exists (select 1 from public.terms t where t.id = document_templates.term_id);
alter table public.document_templates
  add constraint document_templates_term_id_fkey
  foreign key (term_id) references public.terms(id) on delete set null;

/* -------------------------------------------------------------------------- */
/* 4. A mapped subject IS a class-subject                                     */
/*                                                                            */
/* The reports read the column that is about to go, and a view cannot be       */
/* replaced with a different column list. So they come down here and go back   */
/* up in §7 — every one of them, including the two whose own definition does   */
/* not change, because they are built on `vw_exam_mark_sheet` and fall with it.*/
/* -------------------------------------------------------------------------- */

drop view if exists public.vw_exam_term_result;
drop view if exists public.vw_exam_student_progress;
drop view if exists public.vw_exam_subject_performance;
drop view if exists public.vw_exam_grade_distribution;
drop view if exists public.vw_exam_entry_status;
drop view if exists public.vw_exam_activity_analysis;
drop view if exists public.vw_exam_mark_sheet;

alter table public.exam_subject_maps
  add column if not exists class_subject_id uuid
    references public.class_subjects(id) on delete cascade;

-- The table is empty (see the header), so there is nothing to carry across.
delete from public.exam_subject_maps where class_subject_id is null;

alter table public.exam_subject_maps alter column class_subject_id set not null;
alter table public.exam_subject_maps drop column if exists exam_subject_id;

drop index if exists public.idx_exam_subject_maps_subject;
create unique index if not exists uq_exam_subject_maps_class_subject
  on public.exam_subject_maps (exam_id, class_subject_id);

/** The class comes from the allocation, so it cannot describe a different one. */
create or replace function public.sync_exam_subject_map_class()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select cs.class_id into new.class_id
    from public.class_subjects cs where cs.id = new.class_subject_id;
  return new;
end $$;

drop trigger if exists trg_exam_subject_maps_class on public.exam_subject_maps;
create trigger trg_exam_subject_maps_class
  before insert or update of class_subject_id on public.exam_subject_maps
  for each row execute function public.sync_exam_subject_map_class();

/* The tie-break subject is an ordinary subject now. */
alter table public.exam_rank_configs drop constraint if exists exam_rank_configs_tie_break_subject_id_fkey;
update public.exam_rank_configs set tie_break_subject_id = null where tie_break_subject_id is not null;
alter table public.exam_rank_configs
  add constraint exam_rank_configs_tie_break_subject_id_fkey
  foreign key (tie_break_subject_id) references public.subjects(id) on delete set null;

/* -------------------------------------------------------------------------- */
/* 5. Everything that read the duplicates now reads the real thing            */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_results(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id       uuid,
  roll_no          int,
  student_name     text,
  subjects_counted int,
  subjects_failed  int,
  total            numeric,
  out_of           numeric,
  percent          numeric,
  grade            text,
  grace_marks      numeric,
  result_status    text,
  rank             int,
  rank_of          int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school   uuid;
  v_rank     public.exam_rank_configs;
  v_pf       public.exam_passfail_configs;
  v_enabled  boolean;
  v_scope    text;
  v_exclude  boolean;
  v_tie      uuid;
  v_mode     text;
  v_minsub   numeric;
  v_minagg   numeric;
  v_gmarks   numeric;
  v_gsubs    int;
  v_compart  int;
  v_pass     text;
  v_fail     text;
  v_comp     text;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled := coalesce(v_rank.enabled, true);
  v_scope   := coalesce(v_rank.scope, 'class');
  v_exclude := coalesce(v_rank.exclude_co_scholastic, true);
  v_tie     := v_rank.tie_break_subject_id;

  v_mode    := coalesce(v_pf.mode, 'each_subject');
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_gmarks  := coalesce(v_pf.grace_max_marks, 0);
  v_gsubs   := coalesce(v_pf.grace_max_subjects, 0);
  v_compart := coalesce(v_pf.compartment_max_subjects, 0);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');
  v_comp    := coalesce(v_pf.label_compartment, 'Compartment');

  return query
  with roll as (
    select s.id, s.roll_no,
           btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) as name
      from public.students s
     where s.class_id = p_class_id
       and s.status = 'active'
       and (p_section_id is null or s.section_id = p_section_id)
  ),
  /**
   * A subject line, from either mark lineage, with the subject resolved through
   * the ONE subject list (0131). `is_graded` is what has meant "counts towards
   * the percentage" since 0015, and `subject_type` is what says co-scholastic —
   * so neither needed inventing.
   */
  lines as (
    select
      em.student_id,
      em.max_marks,
      em.marks_obtained,
      em.is_absent,
      coalesce(em.pass_marks, round(em.max_marks * v_minsub / 100, 2)) as needs,
      coalesce(m.counts_to_total, sub.is_graded, true)                 as counts,
      coalesce(sub.subject_type, 'core')                               as subject_type,
      sub.id                                                           as subject_id
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.class_subjects cs
             on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    select * from lines
     where counts
       and not (v_exclude and subject_type = 'co_scholastic')
  ),
  shortfalls as (
    select c.*,
           case
             when c.is_absent or c.marks_obtained is null then c.needs
             when c.marks_obtained >= c.needs then 0
             else c.needs - c.marks_obtained
           end as shortfall
      from counted c
  ),
  graced as (
    select s.*,
           case
             when s.shortfall > 0
              and s.shortfall <= v_gmarks
              and row_number() over (
                    partition by s.student_id
                    order by case when s.shortfall > 0 and s.shortfall <= v_gmarks
                                  then s.shortfall else null end asc nulls last
                  ) <= v_gsubs
             then s.shortfall
             else 0
           end as grace
      from shortfalls s
  ),
  per_student as (
    select
      g.student_id,
      count(*)::int                                          as subjects_counted,
      count(*) filter (where g.shortfall - g.grace > 0)::int  as subjects_failed,
      sum(coalesce(g.marks_obtained, 0) + g.grace)            as total,
      sum(g.max_marks)                                        as out_of,
      sum(g.grace)                                            as grace_marks
      from graced g
     group by g.student_id
  ),
  tie as (
    select l.student_id, max(l.marks_obtained) as marks
      from lines l
     where v_tie is not null and l.subject_id = v_tie
     group by l.student_id
  ),
  summarised as (
    select
      r.id                                             as student_id,
      r.roll_no,
      r.name,
      coalesce(p.subjects_counted, 0)                  as subjects_counted,
      coalesce(p.subjects_failed, 0)                   as subjects_failed,
      round(coalesce(p.total, 0), 2)                   as total,
      round(coalesce(p.out_of, 0), 2)                  as out_of,
      case when coalesce(p.out_of, 0) > 0
           then round(p.total * 100 / p.out_of, 2) end as percent,
      round(coalesce(p.grace_marks, 0), 2)             as grace_marks,
      t.marks                                          as tie_marks
      from roll r
      left join per_student p on p.student_id = r.id
      left join tie t on t.student_id = r.id
  ),
  judged as (
    select
      s.*,
      public.grade_for(v_school, s.percent) as grade,
      case
        when s.subjects_counted = 0 then null
        when (v_mode in ('each_subject', 'both') and s.subjects_failed > 0)
          or (v_mode in ('aggregate', 'both') and coalesce(s.percent, 0) < v_minagg)
        then case
               when v_compart > 0
                and s.subjects_failed > 0
                and s.subjects_failed <= v_compart
                and coalesce(s.percent, 0) >= v_minagg
               then v_comp
               else v_fail
             end
        else v_pass
      end as result_status
      from summarised s
  ),
  ranked as (
    select
      j.*,
      case when v_enabled and v_scope in ('class', 'section') and j.percent is not null
           then rank() over (
                  order by j.percent desc nulls last, j.tie_marks desc nulls last, j.name asc)
      end::int as place,
      count(*) filter (where j.percent is not null) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.name,
    ranked.subjects_counted, ranked.subjects_failed,
    ranked.total, ranked.out_of, ranked.percent, ranked.grade,
    ranked.grace_marks, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.name;
end $$;

revoke all on function public.exam_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The term roll-ups, against the academic term                            */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_term_results(
  p_term_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id           uuid,
  roll_no              int,
  student_name         text,
  assessments_counted  int,
  assessments_in_term  int,
  weight_used          numeric,
  percent              numeric,
  grade                text,
  result_status        text,
  rank                 int,
  rank_of              int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_rank    public.exam_rank_configs;
  v_pf      public.exam_passfail_configs;
  v_enabled boolean;
  v_scope   text;
  v_minagg  numeric;
  v_pass    text;
  v_fail    text;
  v_total_w numeric;
  v_count   int;
begin
  select t.school_id into v_school from public.terms t where t.id = p_term_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);
  v_enabled := coalesce(v_rank.enabled, true);
  v_scope   := coalesce(v_rank.scope, 'class');
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  select coalesce(sum(e.weightage), 0), count(*)
    into v_total_w, v_count
    from public.exams e
   where e.term_id = p_term_id and e.weightage > 0;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with assessments as (
    select e.id, e.weightage from public.exams e
     where e.term_id = p_term_id and e.weightage > 0
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, a.weightage, r.percent
      from assessments a
      cross join lateral public.exam_results(a.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)      as roll_no,
      max(s.student_name) as student_name,
      count(*)::int       as counted,
      sum(s.weightage)    as weight,
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s group by s.student_id
  ),
  judged as (
    select p.*,
      round(p.weight * 100 / v_total_w, 2)  as weight_used,
      public.grade_for(v_school, p.percent) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select j.*,
      case when v_enabled and v_scope in ('class', 'section')
           then rank() over (order by j.percent desc nulls last, j.student_name asc)
      end::int              as place,
      count(*) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.student_name,
    ranked.counted, v_count, ranked.weight_used, ranked.percent,
    ranked.grade, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $$;

revoke all on function public.exam_term_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_term_results(uuid, uuid, uuid) to authenticated;

create or replace function public.exam_final_results(
  p_session_id uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id      uuid,
  roll_no         int,
  student_name    text,
  terms_counted   int,
  terms_in_year   int,
  weight_used     numeric,
  percent         numeric,
  grade           text,
  result_status   text,
  rank            int,
  rank_of         int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_rank    public.exam_rank_configs;
  v_pf      public.exam_passfail_configs;
  v_enabled boolean;
  v_minagg  numeric;
  v_pass    text;
  v_fail    text;
  v_total_w numeric;
  v_count   int;
begin
  select a.school_id into v_school
    from public.academic_sessions a where a.id = p_session_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);
  v_enabled := coalesce(v_rank.enabled, true);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  select coalesce(sum(t.weightage), 0), count(*)
    into v_total_w, v_count
    from public.terms t
   where t.academic_session_id = p_session_id and t.weightage > 0 and t.is_active;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with terms as (
    select t.id, t.weightage from public.terms t
     where t.academic_session_id = p_session_id and t.weightage > 0 and t.is_active
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, t.weightage, r.percent
      from terms t
      cross join lateral public.exam_term_results(t.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)      as roll_no,
      max(s.student_name) as student_name,
      count(*)::int       as counted,
      sum(s.weightage)    as weight,
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s group by s.student_id
  ),
  judged as (
    select p.*,
      round(p.weight * 100 / v_total_w, 2)  as weight_used,
      public.grade_for(v_school, p.percent) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select j.*,
      case when v_enabled
           then rank() over (order by j.percent desc nulls last, j.student_name asc)
      end::int              as place,
      count(*) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.student_name,
    ranked.counted, v_count, ranked.weight_used, ranked.percent,
    ranked.grade, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $$;

revoke all on function public.exam_final_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_final_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. The reports read the real masters                                       */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_mark_sheet
with (security_invoker = true) as
select
  em.school_id,
  em.exam_id,
  e.name                                    as exam_name,
  e.term_id,
  t.name                                    as term_name,
  em.student_id,
  st.admission_no,
  st.roll_no,
  btrim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')) as student_name,
  em.class_id,
  c.name                                    as class_name,
  em.section_id,
  sec.name                                  as section_name,
  coalesce(sub.name, 'Subject')             as subject_name,
  case when coalesce(sub.subject_type, 'core') = 'co_scholastic'
       then 'co_scholastic' else 'scholastic' end as subject_group,
  em.max_marks,
  em.marks_obtained,
  em.is_absent,
  em.pass_marks,
  case when em.is_absent or em.marks_obtained is null then null
       else round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2) end as percent,
  case when em.is_absent or em.marks_obtained is null then null
       else public.grade_for(em.school_id,
              round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2)) end as grade,
  em.source
  from public.exam_marks em
  join public.exams e            on e.id = em.exam_id
  left join public.terms t       on t.id = e.term_id
  join public.students st        on st.id = em.student_id
  left join public.classes c     on c.id = em.class_id
  left join public.sections sec  on sec.id = em.section_id
  left join public.exam_subject_maps m on m.id = em.subject_map_id
  left join public.class_subjects cs
         on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
  left join public.subjects sub  on sub.id = cs.subject_id;

create or replace view public.vw_exam_subject_performance
with (security_invoker = true) as
select
  ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
  ms.section_id, ms.section_name, ms.subject_name, ms.subject_group,
  count(*)::int                                             as students,
  count(*) filter (where ms.is_absent)::int                 as absent,
  round(avg(ms.marks_obtained) filter (where not ms.is_absent), 2) as average_marks,
  round(avg(ms.percent) filter (where not ms.is_absent), 2)        as average_percent,
  max(ms.marks_obtained) filter (where not ms.is_absent)           as highest,
  min(ms.marks_obtained) filter (where not ms.is_absent)           as lowest,
  count(*) filter (
    where ms.pass_marks is not null and ms.marks_obtained >= ms.pass_marks)::int as passed,
  count(*) filter (
    where ms.pass_marks is not null
      and (ms.is_absent or coalesce(ms.marks_obtained, -1) < ms.pass_marks))::int as failed
  from public.vw_exam_mark_sheet ms
 group by ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
          ms.section_id, ms.section_name, ms.subject_name, ms.subject_group;

create or replace view public.vw_exam_grade_distribution
with (security_invoker = true) as
select
  ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
  ms.section_id, ms.section_name, ms.subject_name,
  coalesce(ms.grade, 'Not graded') as grade,
  count(*)::int                    as students,
  round(count(*) * 100.0 / nullif(sum(count(*)) over (
    partition by ms.exam_id, ms.class_id, ms.section_id, ms.subject_name), 0), 2)
                                   as share_percent
  from public.vw_exam_mark_sheet ms
 group by ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
          ms.section_id, ms.section_name, ms.subject_name, ms.grade;

create or replace view public.vw_exam_activity_analysis
with (security_invoker = true) as
select
  am.school_id,
  am.exam_id,
  e.name                     as exam_name,
  am.class_id,
  c.name                     as class_name,
  am.section_id,
  sec.name                   as section_name,
  sub.name                   as subject_name,
  a.id                       as activity_id,
  a.name                     as activity_name,
  a.serial_no,
  a.max_marks                as activity_max,
  a.converts_to,
  a.calc_included,
  count(*)::int                                                     as entries,
  count(*) filter (where am.presence = 'absent')::int               as absent,
  count(*) filter (where am.presence = 'exempt')::int               as exempt,
  round(avg(am.marks_obtained) filter (where am.presence = 'present'), 2) as average_marks,
  max(am.marks_obtained) filter (where am.presence = 'present')     as highest,
  min(am.marks_obtained) filter (where am.presence = 'present')     as lowest,
  round(avg(am.marks_obtained * 100 / nullif(a.max_marks, 0))
          filter (where am.presence = 'present'), 2)                as average_percent
  from public.exam_activity_marks am
  join public.exam_activities a        on a.id = am.activity_id
  join public.exam_subject_maps m      on m.id = am.subject_map_id
  join public.class_subjects cs        on cs.id = m.class_subject_id
  join public.subjects sub             on sub.id = cs.subject_id
  join public.exams e                  on e.id = am.exam_id
  left join public.classes c           on c.id = am.class_id
  left join public.sections sec        on sec.id = am.section_id
 group by am.school_id, am.exam_id, e.name, am.class_id, c.name, am.section_id,
          sec.name, sub.name, a.id, a.name, a.serial_no, a.max_marks,
          a.converts_to, a.calc_included;

create or replace view public.vw_exam_entry_status
with (security_invoker = true) as
select
  m.school_id,
  m.exam_id,
  e.name                                    as exam_name,
  e.status                                  as exam_status,
  m.class_id,
  c.name                                    as class_name,
  b.section_id,
  sec.name                                  as section_name,
  sub.name                                  as subject_name,
  m.id                                      as subject_map_id,
  (select count(*) from public.exam_activities a
    where a.subject_map_id = m.id)::int     as activities,
  (select count(distinct am.student_id) from public.exam_activity_marks am
    where am.subject_map_id = m.id
      and (b.section_id is null or am.section_id = b.section_id))::int
                                            as students_with_marks,
  (select count(*) from public.students s
    where s.class_id = m.class_id and s.status = 'active'
      and (b.section_id is null or s.section_id = b.section_id)
      and public.student_takes_subject(s.id, m.class_subject_id))::int
                                            as roll,
  coalesce(b.status, 'draft')               as batch_status,
  b.submitted_at,
  b.reviewed_at,
  b.review_note
  from public.exam_subject_maps m
  join public.exams e            on e.id = m.exam_id
  join public.class_subjects cs  on cs.id = m.class_subject_id
  join public.subjects sub       on sub.id = cs.subject_id
  left join public.classes c     on c.id = m.class_id
  left join public.exam_mark_batches b on b.subject_map_id = m.id
  left join public.sections sec  on sec.id = b.section_id;

comment on view public.vw_exam_entry_status is
  '§7 Mark Entry Status. `roll` counts the children who actually TAKE the '
  'subject — an elective is not owed by the whole class (0131).';

create or replace view public.vw_exam_student_progress
with (security_invoker = true) as
select
  rl.school_id, rl.student_id, rl.admission_no, rl.student_name,
  rl.class_id, rl.class_name, rl.section_id, rl.exam_id, rl.exam_name,
  e.term_id, t.name as term_name, e.starts_on,
  rl.total, rl.out_of, rl.percent, rl.grade, rl.result_status, rl.rank, rl.rank_of,
  rl.percent - lag(rl.percent) over (
    partition by rl.student_id order by e.starts_on nulls last, rl.exam_name)
                             as change_from_previous
  from public.vw_exam_rank_list rl
  join public.exams e       on e.id = rl.exam_id
  left join public.terms t  on t.id = e.term_id;

create or replace view public.vw_exam_term_result
with (security_invoker = true) as
with scope as (
  select distinct e.term_id, em.school_id, em.class_id, em.section_id
    from public.exam_marks em
    join public.exams e on e.id = em.exam_id
   where em.class_id is not null and e.term_id is not null
)
select
  scope.school_id, scope.term_id, t.name as term_name,
  scope.class_id, c.name as class_name, scope.section_id, sec.name as section_name,
  r.student_id, r.roll_no, r.student_name,
  r.assessments_counted, r.assessments_in_term, r.weight_used,
  r.percent, r.grade, r.result_status, r.rank, r.rank_of
  from scope
  join public.terms t           on t.id = scope.term_id
  left join public.classes c    on c.id = scope.class_id
  left join public.sections sec on sec.id = scope.section_id
  cross join lateral public.exam_term_results(scope.term_id, scope.class_id, scope.section_id) r
  join public.students st on st.id = r.student_id;

do $$
declare v text;
begin
  foreach v in array array[
    'vw_exam_mark_sheet', 'vw_exam_subject_performance', 'vw_exam_grade_distribution',
    'vw_exam_activity_analysis', 'vw_exam_entry_status', 'vw_exam_student_progress',
    'vw_exam_term_result'
  ] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 8. The duplicates go                                                       */
/* -------------------------------------------------------------------------- */

drop table if exists public.exam_subject_classes;
drop table if exists public.exam_subjects;
drop table if exists public.exam_terms;
drop function if exists public.exam_default_term(uuid, uuid) cascade;

/* `exam_default_term` was dropped with its old body; put the new one back. */
create or replace function public.exam_default_term(p_school_id uuid, p_session_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select t.id into v_id from public.terms t
   where t.academic_session_id = p_session_id
   order by t.sort_order, t.name limit 1;
  if v_id is not null then return v_id; end if;

  insert into public.terms (school_id, academic_session_id, name)
  values (p_school_id, p_session_id, 'Full Year')
  on conflict (academic_session_id, name) do update set name = excluded.name
  returning id into v_id;
  return v_id;
end $$;

revoke all on function public.exam_default_term(uuid, uuid) from public, anon;
grant execute on function public.exam_default_term(uuid, uuid) to authenticated;

drop trigger if exists trg_exams_fill_term on public.exams;
create trigger trg_exams_fill_term before insert or update of term_id, academic_session_id
  on public.exams
  for each row execute function public.exams_fill_term();

delete from iam.scope_map where table_name in
  ('exam_subjects', 'exam_subject_classes', 'exam_terms');

/* -------------------------------------------------------------------------- */
/* 9. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_other   uuid;
  v_cs      uuid;
  v_cs_opt  uuid;
  v_subj    uuid;
  v_opt     uuid;
  v_term    uuid;
  v_exam    uuid;
  v_map     uuid;
begin
  ---------------------------------------------------------------------------
  -- The duplicates are gone, and nothing still points at them.
  ---------------------------------------------------------------------------
  if to_regclass('public.exam_subjects') is not null
     or to_regclass('public.exam_terms') is not null
     or to_regclass('public.exam_subject_classes') is not null then
    raise exception '0131: a duplicate master survived';
  end if;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'exam_subject_maps'
       and column_name = 'exam_subject_id'
  ) then
    raise exception '0131: exam_subject_maps still names its own subject list';
  end if;

  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session
    from public.academic_sessions a where a.school_id = v_school limit 1;
  select cs.id, cs.class_id, cs.subject_id into v_cs, v_class, v_subj
    from public.class_subjects cs where cs.school_id = v_school limit 1;
  select st.id into v_student
    from public.students st
   where st.school_id = v_school and st.class_id = v_class and st.status = 'active' limit 1;

  if v_cs is null or v_student is null then
    raise notice '0131: no class-subject or student to verify against; structure only';
    return;
  end if;

  -- Every exam now belongs to an ACADEMIC term.
  if exists (
    select 1 from public.exams e
     where not exists (select 1 from public.terms t where t.id = e.term_id)
  ) then
    raise exception '0131: an exam points at a term that is not in the academic list';
  end if;

  ---------------------------------------------------------------------------
  -- A subject is mapped by naming the class-subject, and the class follows.
  ---------------------------------------------------------------------------
  select t.id into v_term from public.terms t
   where t.academic_session_id = v_session order by t.sort_order limit 1;

  insert into public.exams (school_id, academic_session_id, term_id, name, status)
  values (v_school, v_session, v_term, '0131 verification exam', 'open')
  returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_exam, v_cs) returning id into v_map;

  if (select class_id from public.exam_subject_maps where id = v_map) is distinct from v_class then
    raise exception '0131: the mapping did not take its class from the allocation';
  end if;

  ---------------------------------------------------------------------------
  -- An elective is taken by the enrolled, a core subject by everyone.
  ---------------------------------------------------------------------------
  if not public.student_takes_subject(v_student, v_cs) then
    raise exception '0131: a child was said not to take a subject their class takes';
  end if;

  select cs.id into v_cs_opt from public.class_subjects cs
   where cs.class_id = v_class and cs.id <> v_cs limit 1;

  if v_cs_opt is not null then
    update public.class_subjects set is_elective = true where id = v_cs_opt;

    if public.student_takes_subject(v_student, v_cs_opt) then
      raise exception '0131: an unenrolled child was said to take an elective';
    end if;

    insert into public.student_subjects (school_id, student_id, class_subject_id)
    values (v_school, v_student, v_cs_opt) returning id into v_opt;

    if not public.student_takes_subject(v_student, v_cs_opt) then
      raise exception '0131: an enrolled child was said not to take their elective';
    end if;

    if (select class_id from public.student_subjects where id = v_opt) is distinct from v_class then
      raise exception '0131: an elective enrolment did not inherit the child''s class';
    end if;

    -- Leaving the elective is not deleting the record of having taken it.
    update public.student_subjects set ends_on = current_date where id = v_opt;
    if public.student_takes_subject(v_student, v_cs_opt) then
      raise exception '0131: a child who left an elective still takes it';
    end if;
    if not exists (select 1 from public.student_subjects where id = v_opt) then
      raise exception '0131: leaving an elective erased that it happened';
    end if;

    delete from public.student_subjects where id = v_opt;
    update public.class_subjects set is_elective = false where id = v_cs_opt;
  end if;

  delete from public.exams where id = v_exam;

  raise notice '0131: verified — one term list, one subject list, class follows the allocation, electives are enrolled';
end $$;

notify pgrst, 'reload schema';

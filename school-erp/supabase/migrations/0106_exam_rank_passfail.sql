-- =============================================================================
-- 0106 — THE RESULT: custom formulas, rank, and pass/fail.
--
-- EX-3a of docs/architecture/17-examination-module.md. 0105 answered "what did
-- this child get in this subject". This answers "what did this child get", and
-- "where do they come", and "did they pass" — §3.3's last method, §3.4 and §3.5.
--
-- ── Why there is one function and not three ───────────────────────────────
-- A report card says 78.4%, 3rd, PASS. So does the rank list, the pass/fail
-- summary, the progress report and the parent portal. If each computed its own
-- the school would eventually hand a family two documents that disagree, and no
-- amount of care in five places prevents that. `exam_results()` is the single
-- answer; everything else reads it.
--
-- ── Why a formula evaluator, and why it cannot inject ─────────────────────
-- 0105 shipped `custom` computing nothing, because "no safe evaluator" is a
-- better answer than a wrong one. This is that evaluator: a tokeniser, a
-- shunting-yard pass and an RPN walk over `+ - * / ( )`, numbers, and names
-- bound from a jsonb the caller supplies. There is no `execute` anywhere in it,
-- so a formula is data from beginning to end — it can be wrong, and it cannot
-- be dangerous.
--
-- ── Why grace marks are applied to the subjects closest to passing ────────
-- §3.5 asks for "max grace marks allowed, and how many subjects grace can be
-- applied to" and says nothing about which. Every school that has ever granted
-- grace has granted it where it changes the outcome: the child two marks short
-- in one subject, not the child forty short in another. Choosing the shortfalls
-- nearest the line is the only rule that matches what the policy is FOR.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A safe arithmetic evaluator                                             */
/* -------------------------------------------------------------------------- */

/**
 * Evaluate `p_formula` with the names in `p_vars` bound to numbers.
 *
 * Grammar: numbers, names, `+ - * /`, parentheses, and unary minus. Anything
 * else raises rather than being ignored — a formula with a stray `%` in it is a
 * mistake somebody should be told about, not silently rounded away.
 *
 * `immutable` because it is a pure function of its two arguments, which lets it
 * be called from a check at setup time as cheaply as from the recalculation.
 */
create or replace function public.exam_eval_formula(p_formula text, p_vars jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
declare
  v_tokens   text[];
  v_output   text[] := '{}';
  v_ops      text[] := '{}';
  v_stack    numeric[] := '{}';
  v_token    text;
  v_previous text := null;
  v_top      text;
  v_left     numeric;
  v_right    numeric;
  v_bound    jsonb;
  i          int;
begin
  if coalesce(btrim(p_formula), '') = '' then
    raise exception 'The formula is empty.';
  end if;

  select array_agg(m[1] order by ord)
    into v_tokens
    from regexp_matches(
           p_formula,
           '\d+\.?\d*|[A-Za-z_][A-Za-z0-9_]*|[-+*/()]|\S',
           'g') with ordinality as t(m, ord);

  ----------------------------------------------------------------------------
  -- Shunting-yard. `+ -` bind loosest, `* /` tighter, parentheses tighter yet.
  ----------------------------------------------------------------------------
  foreach v_token in array v_tokens loop
    if v_token ~ '^\d' then
      v_output := v_output || v_token;

    elsif v_token ~ '^[A-Za-z_]' then
      v_bound := p_vars -> v_token;
      if v_bound is null or jsonb_typeof(v_bound) <> 'number' then
        raise exception 'The formula refers to %, which is not one of this subject''s activities.', v_token;
      end if;
      v_output := v_output || (v_bound #>> '{}');

    elsif v_token = '(' then
      v_ops := v_ops || v_token;

    elsif v_token = ')' then
      loop
        if array_length(v_ops, 1) is null then
          raise exception 'The formula has a closing bracket with nothing to close.';
        end if;
        v_top := v_ops[array_length(v_ops, 1)];
        v_ops := v_ops[1:array_length(v_ops, 1) - 1];
        exit when v_top = '(';
        v_output := v_output || v_top;
      end loop;

    elsif v_token in ('+', '-', '*', '/') then
      -- A minus with nothing to its left is a sign, not a subtraction. Emitting
      -- a zero in front turns `-a1` into `0 a1 -`, which the walk below already
      -- knows how to do.
      if v_token = '-' and (v_previous is null or v_previous in ('(', '+', '-', '*', '/')) then
        -- Cast, or `text[] || 'unknown'` resolves to the array-literal
        -- operator and Postgres tries to parse "0" as an array.
        v_output := v_output || '0'::text;
      end if;

      while array_length(v_ops, 1) is not null loop
        v_top := v_ops[array_length(v_ops, 1)];
        exit when v_top = '(';
        exit when v_token in ('*', '/') and v_top in ('+', '-');
        v_ops := v_ops[1:array_length(v_ops, 1) - 1];
        v_output := v_output || v_top;
      end loop;
      v_ops := v_ops || v_token;

    else
      raise exception 'The formula contains %, which is not allowed. Use only numbers, activity names, + - * / and brackets.', v_token;
    end if;

    v_previous := v_token;
  end loop;

  while array_length(v_ops, 1) is not null loop
    v_top := v_ops[array_length(v_ops, 1)];
    v_ops := v_ops[1:array_length(v_ops, 1) - 1];
    if v_top = '(' then
      raise exception 'The formula has an opening bracket that is never closed.';
    end if;
    v_output := v_output || v_top;
  end loop;

  ----------------------------------------------------------------------------
  -- Walk the RPN.
  ----------------------------------------------------------------------------
  for i in 1 .. coalesce(array_length(v_output, 1), 0) loop
    v_token := v_output[i];
    if v_token in ('+', '-', '*', '/') then
      if coalesce(array_length(v_stack, 1), 0) < 2 then
        raise exception 'The formula is incomplete near %.', v_token;
      end if;
      v_right := v_stack[array_length(v_stack, 1)];
      v_left  := v_stack[array_length(v_stack, 1) - 1];
      v_stack := v_stack[1:array_length(v_stack, 1) - 2];

      v_stack := v_stack || case v_token
        when '+' then v_left + v_right
        when '-' then v_left - v_right
        when '*' then v_left * v_right
        when '/' then case when v_right = 0 then null else v_left / v_right end
      end;
    else
      v_stack := v_stack || v_token::numeric;
    end if;
  end loop;

  if coalesce(array_length(v_stack, 1), 0) <> 1 then
    raise exception 'The formula does not resolve to a single number.';
  end if;

  return v_stack[1];
end $$;

revoke all on function public.exam_eval_formula(text, jsonb) from public, anon;
grant execute on function public.exam_eval_formula(text, jsonb) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. A custom subject total needs to say what it is out of                   */
/* -------------------------------------------------------------------------- */

alter table public.exam_subject_maps
  add column if not exists custom_out_of numeric(6, 2)
    check (custom_out_of is null or custom_out_of > 0);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'exam_subject_maps_custom_needs_out_of'
  ) then
    alter table public.exam_subject_maps
      add constraint exam_subject_maps_custom_needs_out_of
      check (calc_method <> 'custom' or custom_out_of is not null);
  end if;
end $$;

comment on column public.exam_subject_maps.custom_out_of is
  'What a custom formula''s result is out of. Every other method derives its own denominator from the activities; a formula cannot, because only its author knows what it is expressing.';

/* -------------------------------------------------------------------------- */
/* 3. The recalculation learns the last method                                */
/* -------------------------------------------------------------------------- */

/**
 * Unchanged from 0105 except for the `custom` branch.
 *
 * Activities are bound as `a1`, `a2` … by serial number (the converted mark,
 * with absent scoring nought) and `m1`, `m2` … for what each is worth. Serial
 * numbers rather than names because a name can be edited and a serial number is
 * already unique per subject at the database level — a formula that stopped
 * meaning anything because somebody renamed "Written" to "Written Test" would
 * be a trap.
 *
 * A component that is exempt or not yet keyed makes a formula unanswerable, so
 * the roll-up is removed rather than guessed at — the same rule the other
 * methods follow when nothing has been keyed.
 */
create or replace function public.exam_recalc_subject(p_map_id uuid, p_student_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m            public.exam_subject_maps%rowtype;
  v_total      numeric := 0;
  v_out_of     numeric := 0;
  v_all_absent boolean := true;
  v_counted    int := 0;
  v_expected   int := 0;
  v_vars       jsonb := '{}'::jsonb;
begin
  select * into m from public.exam_subject_maps where id = p_map_id;
  if not found then
    delete from public.exam_marks
     where subject_map_id = p_map_id and student_id = p_student_id;
    return;
  end if;

  if m.calc_method = 'custom' then
    select
      count(*),
      count(*) filter (where am.id is not null and am.presence <> 'exempt'),
      coalesce(jsonb_object_agg('a' || a.serial_no,
        case when am.presence = 'absent' then 0
             else round(coalesce(am.marks_obtained, 0)
                        * coalesce(a.converts_to, a.max_marks) / a.max_marks, 4) end)
        filter (where am.id is not null), '{}'::jsonb)
      || coalesce(jsonb_object_agg('m' || a.serial_no, coalesce(a.converts_to, a.max_marks)), '{}'::jsonb),
      bool_and(am.presence = 'absent') filter (where am.id is not null)
      into v_expected, v_counted, v_vars, v_all_absent
      from public.exam_activities a
      left join public.exam_activity_marks am
        on am.activity_id = a.id and am.student_id = p_student_id
     where a.subject_map_id = p_map_id
       and a.calc_included;

    -- Every included component must be keyed and not excused, or the formula
    -- has a hole in it and there is nothing to state.
    if v_expected = 0 or v_counted <> v_expected then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    v_total  := public.exam_eval_formula(m.custom_formula, v_vars);
    v_out_of := m.custom_out_of;

    if v_total is null then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    -- A formula that lands outside what it says it is out of is a setup
    -- mistake, and it is held at the boundary rather than raised: refusing the
    -- write here would block a teacher's save on somebody else's error. The
    -- rule editor checks the formula at both ends when it is saved, which is
    -- where the person who can fix it is standing.
    v_total := least(greatest(v_total, 0), v_out_of);
  else
    with scored as (
      select
        a.id,
        coalesce(a.converts_to, a.max_marks)                                 as weight,
        case
          when am.presence = 'exempt' then null
          when am.presence = 'absent' then 0
          when am.marks_obtained is null then null
          else am.marks_obtained * coalesce(a.converts_to, a.max_marks) / a.max_marks
        end                                                                  as value,
        am.presence
        from public.exam_activities a
        left join public.exam_activity_marks am
          on am.activity_id = a.id and am.student_id = p_student_id
       where a.subject_map_id = p_map_id
         and a.calc_included
    ),
    ranked as (
      select *, row_number() over (order by value desc nulls last) as by_value,
                row_number() over (order by weight desc)           as by_weight
        from scored
    )
    select
      coalesce(sum(value) filter (
        where m.calc_method <> 'best_of' or by_value <= m.best_of_n), 0),
      coalesce(sum(weight) filter (
        where value is not null and (m.calc_method <> 'best_of' or by_weight <= m.best_of_n)), 0),
      bool_and(presence = 'absent') filter (where value is not null),
      count(*) filter (where value is not null)
      into v_total, v_out_of, v_all_absent, v_counted
      from ranked;

    if v_out_of is null or v_out_of <= 0 or v_counted = 0 then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    if m.calc_method = 'weighted_average' then
      v_total  := round(v_total * 100 / v_out_of, 2);
      v_out_of := 100;
    end if;
  end if;

  insert into public.exam_marks (
    school_id, exam_id, student_id, subject_map_id, class_subject_id,
    class_id, section_id, max_marks, pass_marks, marks_obtained, is_absent, source
  )
  select
    m.school_id, m.exam_id, p_student_id, m.id, null,
    s.class_id, s.section_id,
    round(v_out_of, 2), m.pass_marks,
    case when coalesce(v_all_absent, false) then null else round(v_total, 2) end,
    coalesce(v_all_absent, false),
    'computed'
    from public.students s where s.id = p_student_id
  on conflict (exam_id, student_id, subject_map_id) where subject_map_id is not null
  do update set
    max_marks      = excluded.max_marks,
    pass_marks     = excluded.pass_marks,
    marks_obtained = excluded.marks_obtained,
    is_absent      = excluded.is_absent,
    class_id       = excluded.class_id,
    section_id     = excluded.section_id,
    source         = 'computed';
end $$;

/**
 * ── A bug 0105's own verification could not see ────────────────────────────
 * 0105 pointed `trg_exam_subject_maps_recalc` at `exam_activities_recalc()`,
 * which reads `new.subject_map_id`. `exam_activities` has that column;
 * `exam_subject_maps` does not — its own `id` IS the map. So every save of a
 * calculation rule raised `record "new" has no field "subject_map_id"`, and the
 * migration passed anyway because its do-block changed marks and activities but
 * never a mapping's rule. Found here only because THIS migration's verification
 * sets a pass mark on a map.
 *
 * The lesson is 0027/0028's again: a verification loop that never takes the
 * path the trigger guards proves nothing about the trigger.
 */
create or replace function public.exam_subject_maps_recalc()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.exam_recalc_map(coalesce(new.id, old.id));
  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_subject_maps_recalc on public.exam_subject_maps;
create trigger trg_exam_subject_maps_recalc
  after update of calc_method, best_of_n, pass_marks, custom_formula, custom_out_of
  on public.exam_subject_maps
  for each row execute function public.exam_subject_maps_recalc();

/* -------------------------------------------------------------------------- */
/* 4. Rank configuration — §3.4                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_rank_configs (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,

  /**
   * How specific this rule is. All null is the school's rule; naming a class
   * narrows it to that class; naming an exam narrows it to that assessment.
   * `exam_rank_config()` below picks the most specific match, so a school sets
   * one rule and overrides the two classes that differ.
   */
  exam_id               uuid references public.exams(id) on delete cascade,
  class_id              uuid references public.classes(id) on delete cascade,

  /** §3.4's off switch — no ranking in early primary. */
  enabled               boolean not null default true,

  scope                 text not null default 'class'
                          check (scope in ('class', 'section', 'subject')),

  /** Co-scholastic subjects usually sit outside the rank. */
  exclude_co_scholastic boolean not null default true,

  /**
   * §3.4's tie-break sequence. Marks in a designated subject first, then name.
   * Two columns rather than an ordered list because those are the two rules a
   * school actually states, and a list nobody fills in is a worse answer than a
   * pair of fields that say what they do.
   */
  tie_break_subject_id  uuid references public.exam_subjects(id) on delete set null,

  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create unique index if not exists uq_exam_rank_configs_school
  on public.exam_rank_configs (school_id) where exam_id is null and class_id is null;
create unique index if not exists uq_exam_rank_configs_class
  on public.exam_rank_configs (school_id, class_id) where exam_id is null and class_id is not null;
create unique index if not exists uq_exam_rank_configs_exam
  on public.exam_rank_configs (exam_id) where exam_id is not null and class_id is null;
create unique index if not exists uq_exam_rank_configs_exam_class
  on public.exam_rank_configs (exam_id, class_id) where exam_id is not null and class_id is not null;

drop trigger if exists trg_exam_rank_configs_touch on public.exam_rank_configs;
create trigger trg_exam_rank_configs_touch before update on public.exam_rank_configs
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 5. Pass / fail configuration — §3.5                                        */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_passfail_configs (
  id                       uuid primary key default gen_random_uuid(),
  school_id                uuid not null references public.schools(id) on delete cascade,
  exam_id                  uuid references public.exams(id) on delete cascade,
  class_id                 uuid references public.classes(id) on delete cascade,

  /**
   * each_subject — pass every subject
   * aggregate    — reach the aggregate percentage, whatever the subjects did
   * both         — pass every subject AND reach the aggregate
   */
  mode                     text not null default 'each_subject'
                             check (mode in ('each_subject', 'aggregate', 'both')),

  min_subject_percent      numeric(5, 2) not null default 33
                             check (min_subject_percent >= 0 and min_subject_percent <= 100),
  min_aggregate_percent    numeric(5, 2) not null default 33
                             check (min_aggregate_percent >= 0 and min_aggregate_percent <= 100),

  /** §3.5's grace policy: how many marks, across how many subjects. */
  grace_max_marks          numeric(5, 2) not null default 0 check (grace_max_marks >= 0),
  grace_max_subjects       int not null default 0 check (grace_max_subjects >= 0),

  /**
   * How many subjects a child may still be failing and be given a compartment
   * rather than a fail. Zero means the school does not use compartments.
   */
  compartment_max_subjects int not null default 0 check (compartment_max_subjects >= 0),

  -- §3.5's "result status label configuration", printed as-is on the card.
  label_pass               text not null default 'Pass',
  label_fail               text not null default 'Fail',
  label_compartment        text not null default 'Compartment',

  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create unique index if not exists uq_exam_passfail_school
  on public.exam_passfail_configs (school_id) where exam_id is null and class_id is null;
create unique index if not exists uq_exam_passfail_class
  on public.exam_passfail_configs (school_id, class_id) where exam_id is null and class_id is not null;
create unique index if not exists uq_exam_passfail_exam
  on public.exam_passfail_configs (exam_id) where exam_id is not null and class_id is null;
create unique index if not exists uq_exam_passfail_exam_class
  on public.exam_passfail_configs (exam_id, class_id) where exam_id is not null and class_id is not null;

drop trigger if exists trg_exam_passfail_configs_touch on public.exam_passfail_configs;
create trigger trg_exam_passfail_configs_touch before update on public.exam_passfail_configs
  for each row execute function public.touch_updated_at();

/**
 * The most specific rule that applies, or nothing.
 *
 * Exam-and-class beats exam beats class beats school. Returning no row is a
 * legitimate answer and means "the defaults", which every caller below spells
 * out rather than assuming.
 */
create or replace function public.exam_rank_config(p_exam_id uuid, p_class_id uuid)
returns public.exam_rank_configs language sql stable security definer set search_path = '' as $$
  select c.* from public.exam_rank_configs c
   where (c.exam_id = p_exam_id or c.exam_id is null)
     and (c.class_id = p_class_id or c.class_id is null)
   order by (c.exam_id is not null) desc, (c.class_id is not null) desc
   limit 1
$$;

create or replace function public.exam_passfail_config(p_exam_id uuid, p_class_id uuid)
returns public.exam_passfail_configs language sql stable security definer set search_path = '' as $$
  select c.* from public.exam_passfail_configs c
   where (c.exam_id = p_exam_id or c.exam_id is null)
     and (c.class_id = p_class_id or c.class_id is null)
   order by (c.exam_id is not null) desc, (c.class_id is not null) desc
   limit 1
$$;

revoke all on function public.exam_rank_config(uuid, uuid) from public, anon;
revoke all on function public.exam_passfail_config(uuid, uuid) from public, anon;
grant execute on function public.exam_rank_config(uuid, uuid) to authenticated;
grant execute on function public.exam_passfail_config(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The result — one function every screen and report reads                 */
/* -------------------------------------------------------------------------- */

/**
 * Totals, grade, pass/fail and rank for one class-section in one assessment.
 *
 * ── Why grace is arithmetic and not a note ───────────────────────────────
 * A school that grants three grace marks means the child passed. The marks
 * themselves are NOT rewritten — `exam_marks` still records what was scored,
 * because that is what the teacher entered and what an appeal would be judged
 * on — but the result is computed as if the grace had been given, and how much
 * was given is returned so a report card can say so.
 *
 * ── Why absent is a fail and not a gap ───────────────────────────────────
 * A subject the child did not sit is a subject they did not pass. It still
 * counts in the denominator, for the same reason 0105 keeps absent components
 * in the subject denominator.
 *
 * ── Why ties share a place ───────────────────────────────────────────────
 * Two children on 91.5% are both second, and the next child is fourth. `rank()`
 * rather than `row_number()`, after the configured tie-break has had its say —
 * inventing an order between two identical results is the thing a parent asks
 * about and the school cannot defend.
 */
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

  -- Spelled out rather than assumed, so "no configuration" has one meaning
  -- everywhere instead of one per caller.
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
  -- Every subject line a child has, from either lineage (0105), carrying what
  -- it is worth, what passes it, and whether it belongs in the aggregate.
  lines as (
    select
      em.student_id,
      em.max_marks,
      em.marks_obtained,
      em.is_absent,
      coalesce(
        em.pass_marks,
        round(em.max_marks * v_minsub / 100, 2)
      )                                                    as needs,
      coalesce(m.counts_to_total, cs.id is not null)       as counts,
      coalesce(xs.subject_group, 'scholastic')             as subject_group,
      em.subject_map_id
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.exam_subjects xs    on xs.id = m.exam_subject_id
      left join public.class_subjects cs   on cs.id = em.class_subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    select * from lines
     where counts
       and not (v_exclude and subject_group = 'co_scholastic')
  ),
  -- How far each line is from passing. Absent is short by the whole pass mark:
  -- there is no mark to be close with.
  shortfalls as (
    select c.*,
           case
             when c.is_absent or c.marks_obtained is null then c.needs
             when c.marks_obtained >= c.needs then 0
             else c.needs - c.marks_obtained
           end as shortfall
      from counted c
  ),
  -- Grace goes to the shortfalls nearest the line, up to the policy's limits.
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
      count(*)::int                                              as subjects_counted,
      count(*) filter (where g.shortfall - g.grace > 0)::int      as subjects_failed,
      sum(coalesce(g.marks_obtained, 0) + g.grace)                as total,
      sum(g.max_marks)                                            as out_of,
      sum(g.grace)                                                as grace_marks
      from graced g
     group by g.student_id
  ),
  -- The tie-break subject's mark, when one is configured.
  tie as (
    select em.student_id, max(em.marks_obtained) as marks
      from public.exam_marks em
      join public.exam_subject_maps m on m.id = em.subject_map_id
     where em.exam_id = p_exam_id
       and v_tie is not null
       and m.exam_subject_id = v_tie
     group by em.student_id
  ),
  summarised as (
    select
      r.id                                                as student_id,
      r.roll_no,
      r.name,
      coalesce(p.subjects_counted, 0)                     as subjects_counted,
      coalesce(p.subjects_failed, 0)                      as subjects_failed,
      round(coalesce(p.total, 0), 2)                      as total,
      round(coalesce(p.out_of, 0), 2)                     as out_of,
      case when coalesce(p.out_of, 0) > 0
           then round(p.total * 100 / p.out_of, 2) end    as percent,
      round(coalesce(p.grace_marks, 0), 2)                as grace_marks,
      t.marks                                             as tie_marks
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
      /**
       * ── Why `nulls last` is not optional ────────────────────────────────
       * Postgres sorts NULLs FIRST under `desc`. Most of a class has no result
       * for most of an exam — marks arrive subject by subject — so without this
       * every unmarked child took the top places and the one child with 80%
       * came 18th. The CASE below hides their places, but it cannot undo the
       * ones they consumed.
       */
      case when v_enabled and v_scope in ('class', 'section') and j.percent is not null
           then rank() over (
                  order by j.percent desc nulls last, j.tie_marks desc nulls last, j.name asc)
      end::int as place,
      count(*) filter (where j.percent is not null) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id,
    ranked.roll_no,
    ranked.name,
    ranked.subjects_counted,
    ranked.subjects_failed,
    ranked.total,
    ranked.out_of,
    ranked.percent,
    ranked.grade,
    ranked.grace_marks,
    ranked.result_status,
    ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.name;
end $$;

revoke all on function public.exam_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Row-level security                                                      */
/*                                                                            */
/* Both config tables are school-wide policy, not per-student rows, so neither */
/* is narrowed by class or section — the plain tenant-and-permission shape.    */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('exam_rank_configs', 'exams');
select public.apply_tenant_rls('exam_passfail_configs', 'exams');

/* -------------------------------------------------------------------------- */
/* 8. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_ok numeric;
begin
  ---------------------------------------------------------------------------
  -- The evaluator: precedence, brackets, unary minus, bound names, and the
  -- four ways a formula can be wrong.
  ---------------------------------------------------------------------------
  if public.exam_eval_formula('2 + 3 * 4', '{}'::jsonb) <> 14 then
    raise exception '0106: the evaluator got precedence wrong';
  end if;
  if public.exam_eval_formula('(2 + 3) * 4', '{}'::jsonb) <> 20 then
    raise exception '0106: the evaluator got brackets wrong';
  end if;
  if public.exam_eval_formula('-a1 + 10', '{"a1": 4}'::jsonb) <> 6 then
    raise exception '0106: the evaluator got unary minus wrong';
  end if;
  if public.exam_eval_formula('a1 * 0.6 + a2 * 0.4', '{"a1": 80, "a2": 10}'::jsonb) <> 52 then
    raise exception '0106: the evaluator got a weighted formula wrong';
  end if;
  if public.exam_eval_formula('a1 / 0', '{"a1": 5}'::jsonb) is not null then
    raise exception '0106: dividing by zero did not come back as no answer';
  end if;

  begin
    v_ok := public.exam_eval_formula('a1 + b2', '{"a1": 1}'::jsonb);
    raise exception '0106: an unbound name was accepted';
  exception when others then
    if sqlerrm like '0106:%' then raise; end if;
  end;

  begin
    v_ok := public.exam_eval_formula('a1; drop table students', '{"a1": 1}'::jsonb);
    raise exception '0106: a formula with a semicolon in it was accepted';
  exception when others then
    if sqlerrm like '0106:%' then raise; end if;
  end;

  begin
    v_ok := public.exam_eval_formula('(a1 + 2', '{"a1": 1}'::jsonb);
    raise exception '0106: an unclosed bracket was accepted';
  exception when others then
    if sqlerrm like '0106:%' then raise; end if;
  end;

  raise notice '0106: evaluator verified — precedence, brackets, sign, binding, refusals';
end $$;

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_exam    uuid;
  v_subject uuid;
  v_map     uuid;
  v_written uuid;
  v_oral    uuid;
  v_mark    public.exam_marks%rowtype;
  v_result  record;
  v_blocked boolean := false;
begin
  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session from public.academic_sessions a where a.school_id = v_school limit 1;
  select c.id into v_class from public.classes c where c.school_id = v_school limit 1;
  select st.id into v_student
    from public.students st
   where st.school_id = v_school and st.class_id = v_class and st.status = 'active' limit 1;

  if v_student is null then
    raise notice '0106: no student to verify against; structure only';
    return;
  end if;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0106 verification exam', 'open') returning id into v_exam;

  insert into public.exam_subjects (school_id, name, code)
  values (v_school, '0106 verification subject', 'V0106') returning id into v_subject;

  ---------------------------------------------------------------------------
  -- A custom formula, and the denominator it must declare.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    insert into public.exam_subject_maps
      (school_id, exam_id, exam_subject_id, class_id, calc_method, custom_formula)
    values (v_school, v_exam, v_subject, v_class, 'custom', 'a1 + a2');
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0106: a custom method was accepted without saying what it is out of';
  end if;

  insert into public.exam_subject_maps
    (school_id, exam_id, exam_subject_id, class_id, calc_method, custom_formula, custom_out_of)
  values (v_school, v_exam, v_subject, v_class, 'custom', 'a1 * 0.6 + a2 * 0.4', 100)
  returning id into v_map;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Written', 1, 100) returning id into v_written;
  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 100) returning id into v_oral;

  -- One component keyed: a formula with a hole in it states nothing.
  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, max_marks, marks_obtained)
  values (v_school, v_written, v_student, 100, 80);

  if exists (select 1 from public.exam_marks
              where subject_map_id = v_map and student_id = v_student) then
    raise exception '0106: a custom total was stated with a component unkeyed';
  end if;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, max_marks, marks_obtained)
  values (v_school, v_oral, v_student, 100, 60);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if not found or v_mark.marks_obtained <> 72 then
    raise exception '0106: the custom formula produced % rather than 72',
      coalesce(v_mark.marks_obtained::text, 'nothing');
  end if;

  ---------------------------------------------------------------------------
  -- The result: totals, a grade, a place, and a pass.
  ---------------------------------------------------------------------------
  insert into public.exam_passfail_configs
    (school_id, exam_id, mode, min_subject_percent, min_aggregate_percent)
  values (v_school, v_exam, 'each_subject', 33, 33);

  select * into v_result from public.exam_results(v_exam, v_class, null)
   where student_id = v_student;

  if v_result.total <> 72 or v_result.out_of <> 100 or v_result.percent <> 72 then
    raise exception '0106: exam_results totalled % of %, which it called % percent',
      v_result.total, v_result.out_of, v_result.percent;
  end if;
  if v_result.result_status <> 'Pass' then
    raise exception '0106: a 72%% result came back as %', v_result.result_status;
  end if;
  if v_result.rank is null then
    raise exception '0106: no rank was given where ranking is on';
  end if;

  -- The rest of the class has no marks yet, which is the ordinary state while
  -- an assessment is being keyed. They must not take the places.
  if v_result.rank <> 1 then
    raise exception '0106: the only child with a result came %, behind children with none',
      v_result.rank;
  end if;
  if exists (
    select 1 from public.exam_results(v_exam, v_class, null) r
     where r.percent is null and r.rank is not null
  ) then
    raise exception '0106: a child with no result was given a place';
  end if;

  ---------------------------------------------------------------------------
  -- Grace turns a near miss into a pass, and says how much it gave.
  ---------------------------------------------------------------------------
  update public.exam_subject_maps set pass_marks = 75 where id = v_map;

  select * into v_result from public.exam_results(v_exam, v_class, null)
   where student_id = v_student;
  if v_result.result_status <> 'Fail' then
    raise exception '0106: 72 against a pass mark of 75 came back as %', v_result.result_status;
  end if;

  update public.exam_passfail_configs
     set grace_max_marks = 5, grace_max_subjects = 1
   where exam_id = v_exam;

  select * into v_result from public.exam_results(v_exam, v_class, null)
   where student_id = v_student;
  if v_result.result_status <> 'Pass' or v_result.grace_marks <> 3 then
    raise exception '0106: grace gave % mark(s) and a result of %',
      v_result.grace_marks, v_result.result_status;
  end if;

  ---------------------------------------------------------------------------
  -- Ranking off means no place at all, not a place of zero.
  ---------------------------------------------------------------------------
  insert into public.exam_rank_configs (school_id, exam_id, enabled)
  values (v_school, v_exam, false);

  select * into v_result from public.exam_results(v_exam, v_class, null)
   where student_id = v_student;
  if v_result.rank is not null then
    raise exception '0106: a rank was given for a class with ranking switched off';
  end if;

  delete from public.exams where id = v_exam;
  delete from public.exam_subjects where id = v_subject;
  delete from public.exam_passfail_configs where exam_id = v_exam;
  delete from public.exam_rank_configs where exam_id = v_exam;

  raise notice '0106: verified — custom formula, totals, grace, labels, rank on and off';
end $$;

notify pgrst, 'reload schema';

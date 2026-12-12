-- =============================================================================
-- 0505 — a number the register has not already used
--
-- ── Three faults, one subject ───────────────────────────────────────────────
-- An admission number and an employee id are the same kind of thing: a name a
-- school gives one person and then prints on everything. This migration fixes
-- what was wrong with how both are issued, and what "unique" meant for the
-- first of them.
--
-- 1. THE COUNTER DID NOT KNOW WHAT THE REGISTER HAD ISSUED.
--    `next_series_no` creates a school's counter at `start_number` the first
--    time it is asked, whatever numbers are already on the roll — so a school
--    that has been writing EMP0001 to EMP0014 into the box by hand is offered
--    EMP0001 the day it turns the register on, and every number it offers
--    after that collides too. 0093 built `series_highest_issued` for exactly
--    this question and only the settings screen ever asked it. The allocator
--    asks it now, once, when it creates a counter that did not exist, and so
--    does the preview — which is what makes turning automatic numbering on a
--    safe thing to do rather than a thing that has to be set up first.
--
-- 2. NOTHING TOOK AN ADMISSION NUMBER.
--    `confirm_admission` wrote the number it was handed and never advanced the
--    counter, so the confirmation dialog's "Automatic" offered the same number
--    to every child in turn — the second one to be confirmed collided. And a
--    student added straight from the student list had no way to be numbered at
--    all: the box was empty, and empty is what got saved.
--
--    Both now work the way every other number in this product works — a
--    `before insert` trigger takes it inside the same transaction as the row,
--    so a failed save rolls the counter back with it and two clerks saving at
--    once cannot be given one number.
--
-- 3. AN ADMISSION NUMBER WAS ONLY UNIQUE WITHIN ONE YEAR.
--    0004 scoped it to (school, session) because a promoted student keeps
--    their number while last year's row still exists. True, but it also let
--    two unrelated children hold ADM0007 in two different years — and the
--    number is the one thing a school uses to mean "this child" across the
--    whole of their time there. It is scoped to the SCHOOL now, with the
--    promotion chain exempted, which is the rule the session index was really
--    reaching for. Staff employee ids were already school-scoped; this is the
--    admission number catching up to them.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A new counter starts past what the register has already issued          */
/* -------------------------------------------------------------------------- */

-- 0241's allocator, with one changed line: the row inserted for a counter that
-- does not exist yet starts at the greater of the series' own start number and
-- one past the highest number of that exact shape already in the register.
--
-- Only on creation. An existing counter is never moved by this — it is the
-- record of what has been handed out, and second-guessing it every call would
-- make a school that deliberately runs two shapes in one book unable to.
--
-- `series_highest_issued` answers 0 for a prefix carrying a {token}, for a doc
-- type it has no source table for, and for a school that has issued none. All
-- three fall through to `start_number`, which is what they meant before.
create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid,
  p_session_id uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_key       text;
  v_token     text;
  v_next      int;
begin
  perform public.assert_tenant(p_school_id);

  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id, p_session_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    -- A school that has configured nothing. 0089's built-in shape, and its
    -- three-way scope translated into the four switches.
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  -- The counter key is unchanged, and deliberately: a series claimed BY a year
  -- is one series with one counter. The year decides which series answers, not
  -- how many counters it keeps — that is what `reset_period` is for, and two
  -- mechanisms doing the same thing is how a register ends up with two.
  v_key := public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                     v_by_ftype, v_by_fcat,
                                     p_template, p_class, v_fee_name, v_cat_name);

  insert into public.document_counters (school_id, series, next, session_token)
  values (p_school_id, v_key,
          greatest(v_start,
                   public.series_highest_issued(p_school_id, p_doc_type,
                                                v_prefix, v_suffix, v_pad) + 1),
          case when v_reset = 'yearly' then v_token else null end)
  on conflict (school_id, series) do nothing;

  -- Unchanged from 0089, down to the reading of an unstamped counter as
  -- current: turning the yearly restart on is a decision about next session,
  -- never an instruction to restart this afternoon.
  update public.document_counters c
     set next = case
                  when v_reset = 'yearly'
                       and c.session_token is not null
                       and c.session_token <> v_token
                  then v_start + 1
                  else c.next + 1
                end,
         session_token = case when v_reset = 'yearly' then v_token else null end
   where c.school_id = p_school_id and c.series = v_key
  returning c.next - 1 into v_next;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $$;

revoke all on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid) to authenticated;

-- And the preview says the same thing, for the same reason. A dialog that
-- offers ADM0002 and then saves ADM0078 is worse than one that offered
-- nothing: the clerk has already read the number back to the family.
--
-- The academic session joins the preview here, which 0241 gave to the
-- allocator and not to this. A school whose admission run is targeted at one
-- year was previewed off whichever run had no year on it — a different series
-- from the one the save would use.
create or replace function public.preview_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid,
  p_session_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_token     text;
  v_next      int;
  v_seen      text;
begin
  perform public.assert_tenant(p_school_id);

  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id, p_session_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  select c.next, c.session_token into v_next, v_seen
    from public.document_counters c
   where c.school_id = p_school_id
     and c.series = public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                              v_by_ftype, v_by_fcat,
                                              p_template, p_class, v_fee_name, v_cat_name);

  -- No counter yet: the same arithmetic the allocator is about to do when it
  -- creates one. A yearly series whose counter belongs to a past session is the
  -- same case — it is about to be restarted, and the restart lands wherever the
  -- register's high-water mark is.
  if v_next is null
     or (v_reset = 'yearly' and v_seen is not null and v_seen <> v_token) then
    v_next := greatest(v_start,
                       public.series_highest_issued(p_school_id, p_doc_type,
                                                    v_prefix, v_suffix, v_pad) + 1);
  end if;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $$;

revoke all on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  from public, anon;
grant execute on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  to authenticated;

-- 0094's eight-argument form, kept because the fee screens call it by those
-- names, delegating so there is one copy of the arithmetic.
--
-- It asserts the tenant itself rather than leaning on the overload it calls.
-- A delegation is invisible to a text scan, so a guard reading this file sees
-- a definer function taking a school id and no check — and the guard is right
-- to: the day somebody changes what this delegates to, the protection would
-- leave with it. See 0287.
create or replace function public.preview_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_tenant(p_school_id);

  return public.preview_series_no(p_school_id, p_doc_type, p_template, p_class,
                                  p_fee_type, p_fee_category,
                                  p_template_id, p_class_id, null::uuid);
end $$;

revoke all on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 1b. The counters that already exist, caught up once                        */
/* -------------------------------------------------------------------------- */

-- The change above only reaches a counter that has yet to be created, and the
-- two this migration is about exist already in several tenants — pointing at
-- numbers their register handed out long ago, because they were created by a
-- seed or a probe rather than by an admission.
--
-- Only the two plain counters, `admission||` and `employee||`: those are the
-- keys `series_counter_key` produces for a school with no named run and no
-- per-class book, which is every school in this database. A school that HAS a
-- per-class admission register has a counter per class, and there is no honest
-- way to tell from the key alone which class's numbers to compare against —
-- that one is left to the allocator, which knows.
do $$
declare
  r        record;
  v_prefix text;
  v_suffix text;
  v_pad    int;
  v_high   int;
begin
  for r in
    select c.school_id, c.series, c.next,
           split_part(c.series, '|', 1) as doc_type
      from public.document_counters c
     where c.series in ('admission||', 'employee||')
  loop
    select coalesce(s.prefix, d.prefix),
           coalesce(s.suffix, d.suffix),
           coalesce(s.padding, d.padding)
      into v_prefix, v_suffix, v_pad
      from public.number_series_defaults(r.doc_type) d
      left join public.number_series s
        on s.school_id = r.school_id and s.doc_type = r.doc_type and s.name is null;

    if v_prefix is null then
      continue;
    end if;

    v_high := public.series_highest_issued(r.school_id, r.doc_type,
                                           v_prefix, v_suffix, v_pad);

    if v_high + 1 > r.next then
      update public.document_counters
         set next = v_high + 1
       where school_id = r.school_id and series = r.series;
      raise notice '0505: % counter for school % moved from % to %',
        r.doc_type, r.school_id, r.next, v_high + 1;
    end if;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. A student saved with the box empty is given the register's next number  */
/* -------------------------------------------------------------------------- */

-- The same shape as `assign_employee_no`, `assign_refund_no` and
-- `assign_enquiry_numbers`: the number is taken inside the insert, so a save
-- that fails rolls the counter back with it and two clerks at two counters
-- cannot be handed one number.
--
-- ── Why it skips forward ────────────────────────────────────────────────────
-- A school types numbers by hand for a term and then turns the register on, or
-- an old row carries a number the counter has not reached. The loop takes the
-- next one and, if a child already holds it, takes another — burning the
-- collided numbers rather than refusing a save with an error the clerk cannot
-- act on. Section 1 makes this rare; it is here for the case section 1 cannot
-- see, which is a number typed in ahead of the counter.
--
-- Bounded, because an unbounded loop inside a trigger is how a save hangs. A
-- hundred collisions in a row is not a register, it is a misconfiguration, and
-- it says so.
create or replace function public.assign_admission_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_try      int := 0;
  v_class_id uuid := new.class_id;
begin
  if nullif(btrim(coalesce(new.admission_no, '')), '') is not null then
    return new;
  end if;

  -- `trg_students_scope_ids` fills `class_id` from `class_name`, and it sorts
  -- after this trigger, so the id is not there yet on an insert that carries
  -- only the name — which is every insert `confirm_admission` makes. A school
  -- keeping one admission register per class would be handed the school's
  -- number instead of the class's, silently.
  if v_class_id is null and nullif(btrim(coalesce(new.class_name, '')), '') is not null then
    select c.id into v_class_id
      from public.classes c
     where c.school_id = new.school_id and c.name = new.class_name
     limit 1;
  end if;

  loop
    v_try := v_try + 1;

    new.admission_no := public.next_series_no(
      new.school_id, 'admission',
      null, new.class_name, null, null,
      null, v_class_id, new.academic_session_id);

    exit when not exists (
      select 1 from public.students s
       where s.school_id = new.school_id
         and s.admission_no = new.admission_no
    );

    if v_try >= 100 then
      raise exception
        'The admission register has no free number: the last 100 it offered are '
        'all already on the roll. Set its next number under Settings → Numbering.';
    end if;
  end loop;

  return new;
end $$;

drop trigger if exists trg_students_admission_no on public.students;
create trigger trg_students_admission_no before insert on public.students
  for each row execute function public.assign_admission_no();

comment on function public.assign_admission_no() is
  'Fills a blank admission number from the school''s admission register, inside '
  'the insert. See 0505.';

/* -------------------------------------------------------------------------- */
/* 3. An employee id comes from the register whether or not a run is named    */
/* -------------------------------------------------------------------------- */

-- 0089 gated this on a configured `number_series` row, so that a school which
-- had never visited the numbering screen saw no change. That gate is what the
-- staff form could not show: it had no way to promise a number, because the
-- promise depended on a row nobody had made.
--
-- The gate goes. A school with no run of its own gets the built-in EMP shape,
-- which is the same shape 0015's max-scan produced and the same one section 1
-- now starts the counter from — so the school that has been typing EMP0014 by
-- hand carries on at EMP0015 rather than restarting at one.
create or replace function public.assign_employee_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_try int := 0;
begin
  if nullif(btrim(coalesce(new.employee_no, '')), '') is not null then
    return new;
  end if;

  loop
    v_try := v_try + 1;

    new.employee_no := public.next_series_no(
      new.school_id, 'employee', null, null, null, null, null, null, null);

    exit when not exists (
      select 1 from public.staff s
       where s.school_id = new.school_id
         and s.employee_no = new.employee_no
    );

    if v_try >= 100 then
      raise exception
        'The employee register has no free number: the last 100 it offered are '
        'all already in use. Set its next number under Settings → Numbering.';
    end if;
  end loop;

  return new;
end $$;

comment on function public.assign_employee_no() is
  'Fills a blank employee id from the school''s employee register, inside the '
  'insert. 0505 removed 0089''s "only if a run is configured" gate.';

/* -------------------------------------------------------------------------- */
/* 4. An admission number names one child, for the whole school               */
/* -------------------------------------------------------------------------- */

-- ── Why this is not an index ────────────────────────────────────────────────
-- The rule is "one admission number, one child" and a child is not one row: a
-- promotion writes a fresh `students` row each year carrying the same number
-- forward, with `promoted_from_id` pointing back at last year's. So the
-- constraint has to ask whether two rows holding one number are the same child,
-- and no partial unique index can ask that.
--
-- 0004's `(school_id, academic_session_id, admission_no)` index stays. It is
-- now a subset of this rule rather than the whole of it, and it is the cheap
-- path: within one year the index refuses a duplicate before this function is
-- reached.
create or replace function public.student_lineage_root(p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  with recursive up as (
    select s.id, s.promoted_from_id
      from public.students s
     where s.id = p_id
    union all
    select s.id, s.promoted_from_id
      from public.students s
      join up on s.id = up.promoted_from_id
  )
  select up.id from up where up.promoted_from_id is null limit 1;
$$;

comment on function public.student_lineage_root(uuid) is
  'The first year''s row for this child, walked back through promoted_from_id. '
  'Two rows are the same child when their roots match. See 0505.';

-- Not granted to anybody. It is a definer read of a row in any school, and the
-- only caller is the trigger below — which runs as this function's owner and
-- therefore needs no grant of its own. See 0287 for why that distinction is
-- worth making even for a function that returns one uuid.
revoke all on function public.student_lineage_root(uuid) from public, anon, authenticated;

create or replace function public.students_admission_no_is_one_child()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_no    text := nullif(btrim(coalesce(new.admission_no, '')), '');
  v_mine  uuid;
  v_other record;
begin
  if v_no is null then
    return new;
  end if;

  -- Nothing to re-check when the number did not move. An update that only
  -- changes a phone number must not pay for a lineage walk.
  if tg_op = 'UPDATE' and coalesce(old.admission_no, '') = coalesce(new.admission_no, '') then
    return new;
  end if;

  v_mine := case
              when new.promoted_from_id is null then new.id
              else coalesce(public.student_lineage_root(new.promoted_from_id), new.id)
            end;

  for v_other in
    select s.id, s.promoted_from_id, s.first_name, s.last_name, s.academic_session_id
      from public.students s
     where s.school_id = new.school_id
       and s.admission_no = v_no
       and s.id <> new.id
  loop
    -- Last year's row for this same child is the one case the school-wide rule
    -- has to allow, and it is the common one: every promotion hits this.
    continue when v_other.id = new.promoted_from_id;
    continue when coalesce(public.student_lineage_root(v_other.id), v_other.id) = v_mine;

    raise exception
      'Admission number "%" already belongs to % — one number names one child for '
      'as long as they are at the school, whichever year they are in.',
      v_no, btrim(coalesce(v_other.first_name, '') || ' ' || coalesce(v_other.last_name, ''));
  end loop;

  return new;
end $$;

drop trigger if exists trg_students_admission_no_one_child on public.students;
create trigger trg_students_admission_no_one_child
  before insert or update of admission_no on public.students
  for each row execute function public.students_admission_no_is_one_child();

-- The walk above reads `(school_id, admission_no)` on every insert. 0004 has an
-- index on `(school_id, academic_session_id, admission_no)`, whose leading
-- column is right but whose second is not the one being filtered on.
create index if not exists students_school_admission_no_idx
  on public.students (school_id, admission_no)
  where admission_no is not null and admission_no <> '';

comment on function public.students_admission_no_is_one_child() is
  'An admission number is unique across the school, not just within a year — '
  'the promotion chain excepted, since that is the same child. See 0505.';

/* -------------------------------------------------------------------------- */
/* 5. A per-class admission counter is a contradiction now                    */
/* -------------------------------------------------------------------------- */

-- 0094 let an admission series be counted PER CLASS — "Class V and Class VIII
-- count on their own". That was expressible while an admission number only had
-- to be unique within a year and a class: each class kept its own counter and
-- each started at 1.
--
-- Section 4 makes it a contradiction. Two counters both starting at 1 hand
-- ADM0001 to a child in Class V and to a child in Class VIII, and the trigger
-- above refuses the second one — so the switch offers a configuration the
-- database will not accept, and the school finds out at the counter with a
-- family in front of them.
--
-- The class TARGET is untouched and is the thing a school actually wants here:
-- a run of its own for Class 1, with its own start text, claiming that class.
-- Different runs have different prefixes, so their numbers cannot collide. It
-- is only the shared-counter-split-many-ways reading that had to go.
--
-- Counted per class is still right for an enquiry or a letter, whose numbers
-- name a document rather than a person, and those are left alone.
update public.number_series
   set by_class = false
 where doc_type = 'admission' and by_class;

alter table public.number_series
  drop constraint if exists number_series_admission_counts_once;
alter table public.number_series
  add constraint number_series_admission_counts_once
  check (doc_type <> 'admission' or not by_class);

comment on constraint number_series_admission_counts_once on public.number_series is
  'An admission number is unique across the school (0505), so it cannot be '
  'counted per class — two class counters both start at 1.';

/* -------------------------------------------------------------------------- */
/* 6. Confirming an admission can let the register decide the number          */
/* -------------------------------------------------------------------------- */

-- 0504's function, with the number made optional.
--
-- It used to refuse a blank and write whatever it was handed, which meant the
-- confirmation dialog's "Automatic" was showing a PREVIEW and saving it — the
-- counter never moved, so the next child was offered the same number and the
-- unique index refused them. The dialog's own copy promised the number was
-- "taken when the admission is confirmed". Now it is.

create or replace function public.confirm_admission(
  p_enquiry_id uuid,
  p_admission_no text,
  p_section text default null,
  p_session_id uuid default null,
  p_date_of_admission date default null,
  p_fee_category_id uuid default null,
  p_class_applied text default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school_id   uuid := public.current_school_id();
  e             public.admission_enquiries%rowtype;
  v_student_id  uuid;
  v_first       text;
  v_last        text;
  v_session     uuid;
  v_details     jsonb;
  v_section     text;
  v_category    uuid;
  v_class_id    uuid;
  v_class_name  text;
  v_moved       boolean;
  v_has_sections boolean;
  v_has_categories boolean;
  v_admitted_on date;
  v_head        uuid;
  v_admission_no text;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'Not permitted to confirm admissions';
  end if;

  select * into e
  from public.admission_enquiries
  where id = p_enquiry_id and school_id = v_school_id
  for update;

  if not found then
    raise exception 'Enquiry not found';
  end if;
  if e.student_id is not null then
    raise exception 'This enquiry has already been converted to a student';
  end if;
  if e.status <> 'confirmation' then
    raise exception 'Only records at the confirmation stage can be admitted';
  end if;
  -- A blank number is no longer a refusal. It is how the confirmation dialog
  -- says "Automatic": the register fills it in `assign_admission_no`, inside
  -- this same transaction, so the number cannot be handed to two children at
  -- once and a confirmation that fails takes its number back with it (0505).
  -- What the dialog previewed is a preview; what is returned below is the
  -- number this child actually has.

  v_session  := coalesce(p_session_id, e.academic_session_id);
  v_section  := nullif(btrim(coalesce(p_section, e.section, '')), '');
  v_category := coalesce(p_fee_category_id, e.fee_category_id);

  ---------------------------------------------------------------------------
  -- The class this child is joining, by id.
  --
  -- `class_applied` is a NAME, and everything downstream — sections, the
  -- price list, the pricing blob the bus fare is read from — is keyed by id.
  -- Resolved once here so the checks below and the rows written afterwards
  -- are talking about the same class.
  ---------------------------------------------------------------------------
  --
  -- `p_class_applied` (0504) is the confirmation dialog correcting the class
  -- on the way through. A parent writes "5th" on a form in January and the
  -- office seats the child in Grade 5; until now the only way to fix that was
  -- to admit the child into the wrong class and move them afterwards, from a
  -- different screen, after the fee category and the section had already been
  -- decided against the class they were not joining.
  --
  -- Null means what it has always meant — keep the record's own class — so
  -- every existing caller is unaffected.
  ---------------------------------------------------------------------------
  v_class_name := nullif(btrim(coalesce(p_class_applied, e.class_applied, '')), '');
  v_moved := p_class_applied is not null
             and lower(coalesce(v_class_name, '')) is distinct from lower(btrim(coalesce(e.class_applied, '')));

  if v_moved then
    -- A move resolves STRICTLY by name and refuses an unknown one. The
    -- record's own `class_id` is deliberately not consulted: it points at the
    -- class being moved away from, and falling back to it would silently admit
    -- the child into exactly the class the clerk was correcting.
    select c.id into v_class_id
      from public.classes c
     where c.school_id = v_school_id
       and lower(btrim(c.name)) = lower(v_class_name)
     limit 1;

    if v_class_id is null then
      raise exception 'There is no class called "%" in this school.', v_class_name
        using hint = 'Pick the class from the list on the confirmation dialog.';
    end if;
  else
    v_class_id := e.class_id;
    if v_class_id is null and v_class_name is not null then
      select c.id into v_class_id
        from public.classes c
       where c.school_id = v_school_id
         and lower(btrim(c.name)) = lower(v_class_name)
       limit 1;
    end if;
  end if;

  ---------------------------------------------------------------------------
  -- A seat in a named section, where the class has any.
  --
  -- A school that has not divided its classes has nothing to answer, and
  -- refusing it would make this rule an obstacle rather than a decision.
  ---------------------------------------------------------------------------
  v_has_sections := v_class_id is not null and exists (
    select 1 from public.sections s where s.class_id = v_class_id);

  if v_has_sections and v_section is null then
    raise exception
      'A section is needed before % can be admitted.', e.student_name
      using hint = 'Choose one on the confirmation dialog — it decides the roll this child joins.';
  end if;

  -- The section has to be one of THIS class's.
  --
  -- Never checked before, and it did not matter while the class could not
  -- change: the only section a caller could send was one the dialog had listed
  -- for the record's own class. A class that can be corrected on the way
  -- through opens the door — "A" carried over from Grade 5 onto a Grade 6 that
  -- runs "Alpha" and "Beta" would put the child on a roll that does not exist,
  -- which is the same silence 0499 closed for the fee category.
  if v_has_sections and v_section is not null and not exists (
    select 1 from public.sections s
     where s.class_id = v_class_id and lower(btrim(s.name)) = lower(v_section))
  then
    raise exception '% has no section called "%".', v_class_name, v_section
      using hint = 'Choose a section from the list for this class.';
  end if;

  ---------------------------------------------------------------------------
  -- A price list, where the school has any.
  --
  -- The whole reason this check exists: a student with no category is billed
  -- against the class-wide structure or, far more often, against nothing at
  -- all — and nothing at all is indistinguishable from "paid up" on every
  -- fee screen. See the note at the head of this file.
  ---------------------------------------------------------------------------
  v_has_categories := exists (
    select 1 from public.student_fee_categories f
     where f.school_id = v_school_id and f.archived_at is null);

  if v_has_categories and v_category is null then
    raise exception
      'A fee category is needed before % can be admitted.', e.student_name
      using hint = 'Without one this child is billed nothing, which reads as owing nothing on every fee screen.';
  end if;

  -- Another school's category is not this school's to allocate to. RLS does
  -- not see it: the row being written is ours, and the foreign key does not
  -- care whose category it points at. 0287's lesson, applied here.
  if v_category is not null and not exists (
    select 1 from public.student_fee_categories f
     where f.id = v_category and f.school_id = v_school_id)
  then
    raise exception 'That fee category does not belong to this school';
  end if;

  if e.transport_stop_id is not null and not exists (
    select 1
      from public.transport_stops s
      join public.transport_routes r on r.id = s.route_id
     where s.id = e.transport_stop_id and r.school_id = v_school_id)
  then
    raise exception 'That bus stop does not belong to this school';
  end if;

  -- Prefer the structured name captured on the application form; fall back to
  -- splitting the free-text enquiry name.
  v_first := nullif(trim(coalesce(e.details ->> 'first_name', '')), '');
  v_last  := nullif(trim(coalesce(e.details ->> 'last_name', '')), '');
  if v_first is null then
    v_first := split_part(trim(e.student_name), ' ', 1);
    v_last  := nullif(trim(substr(trim(e.student_name), length(split_part(trim(e.student_name), ' ', 1)) + 1)), '');
  end if;

  ---------------------------------------------------------------------------
  -- The two enquiry columns the student model has no column for (0251).
  ---------------------------------------------------------------------------
  v_details := coalesce(e.details, '{}'::jsonb);

  if coalesce(v_details ->> 'addr_line1', '') = '' and coalesce(trim(e.address), '') <> '' then
    v_details := jsonb_set(v_details, '{addr_line1}', to_jsonb(trim(e.address)), true);
  end if;

  if coalesce(v_details ->> 'prev_school_name', '') = ''
     and coalesce(trim(e.previous_school), '') <> '' then
    v_details := jsonb_set(v_details, '{prev_school_name}', to_jsonb(trim(e.previous_school)), true);
  end if;

  v_admitted_on := coalesce(p_date_of_admission, e.date_of_admission, current_date);

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name,
    gender, dob, email, phone, guardian_name, guardian_phone,
    father_name, mother_name, class_name, section, religion, blood_group,
    date_of_admission, status, details, custom_fields, fee_category_id
  ) values (
    v_school_id, v_session, nullif(btrim(coalesce(p_admission_no, '')), ''), v_first, v_last,
    coalesce(e.gender, e.details ->> 'gender'),
    coalesce(e.dob, nullif(e.details ->> 'dob', '')::date),
    e.email, e.phone,
    coalesce(e.parent_name, e.details ->> 'father_name'),
    coalesce(e.phone, e.details ->> 'father_mobile'),
    e.details ->> 'father_name', e.details ->> 'mother_name',
    v_class_name, coalesce(v_section, e.section),
    e.details ->> 'religion', e.details ->> 'blood_group',
    v_admitted_on,
    'active', v_details, e.custom_fields, v_category
  )
  returning id, admission_no into v_student_id, v_admission_no;

  update public.admission_enquiries
     set student_id        = v_student_id,
         outcome           = 'confirmed',
         -- The record agrees with the student it just became. Without this the
         -- enquiry would go on naming the class the clerk corrected away from,
         -- and every admission report reading `class_applied` would disagree
         -- with the roll.
         class_applied     = coalesce(v_class_name, class_applied),
         class_id          = coalesce(v_class_id, class_id),
         admission_no      = v_admission_no,
         section           = coalesce(v_section, section),
         fee_category_id   = v_category,
         academic_session_id = v_session,
         date_of_admission = v_admitted_on
   where id = p_enquiry_id;

  ---------------------------------------------------------------------------
  -- The documents the family already handed over — every row, pending ones
  -- included. See 0251 for why the pending ones matter most.
  ---------------------------------------------------------------------------
  insert into public.student_documents
    (school_id, student_id, document_id, name, status, file_url)
  select v_school_id, v_student_id, d.document_id, d.name, d.status, d.file_url
    from public.admission_enquiry_documents d
   where d.enquiry_id = p_enquiry_id
     and d.school_id  = v_school_id
  on conflict (student_id, name) do nothing;

  ---------------------------------------------------------------------------
  -- The optional heads the family opted into.
  --
  -- Skipped without complaint when the record names no year: the take-up row
  -- is session scoped and NOT NULL on it, and refusing the whole admission
  -- over an opt-in would be losing a child to keep a library fee. The heads
  -- stay on the enquiry either way, so nothing typed is thrown away.
  --
  -- Each head is checked to be this school's own and genuinely optional — an
  -- id arriving from the browser is not evidence of either, and `adhoc` heads
  -- are raised case by case rather than taken up for a year.
  ---------------------------------------------------------------------------
  if v_session is not null and coalesce(array_length(e.optional_fee_type_ids, 1), 0) > 0 then
    foreach v_head in array e.optional_fee_type_ids loop
      insert into public.student_optional_fees
        (school_id, academic_session_id, fee_type_id, student_id, starts_on)
      select v_school_id, v_session, t.id, v_student_id, v_admitted_on
        from public.fee_types t
       where t.id = v_head
         and t.school_id = v_school_id
         and t.archived_at is null
         and coalesce(t.nature, 'mandatory') = 'optional'
      on conflict do nothing;
    end loop;
  end if;

  ---------------------------------------------------------------------------
  -- The bus seat.
  --
  -- `starts_on` is the date of admission rather than today: a child admitted
  -- on the 1st and keyed in on the 9th rode from the 1st, and the fare is
  -- charged from the instalment that date falls in (0291).
  --
  -- `on conflict do nothing` guards the live-assignment index. A brand new
  -- student cannot already ride, so this can only fire if this function is
  -- re-run — in which case a duplicate must not turn into a failed admission.
  ---------------------------------------------------------------------------
  if e.transport_stop_id is not null then
    insert into public.transport_assignments
      (school_id, student_id, stop_id, direction, starts_on, created_by, notes)
    values
      (v_school_id, v_student_id, e.transport_stop_id,
       coalesce(e.transport_direction, 'both'), v_admitted_on, auth.uid(),
       'Booked at admission')
    on conflict do nothing;
  end if;

  return v_student_id;
exception
  when unique_violation then
    raise exception 'Admission number "%" is already in use',
      coalesce(nullif(btrim(coalesce(p_admission_no, '')), ''), v_admission_no);
end $function$;

comment on function public.confirm_admission(uuid, text, text, uuid, date, uuid, text) is
  'Converts a confirmed enquiry into a student in one transaction. p_class_applied (0504) '
  'corrects the class on the way through; null keeps the record''s own. An empty '
  'p_admission_no (0505) means "let the register decide".';

grant execute on function public.confirm_admission(uuid, text, text, uuid, date, uuid, text)
  to authenticated;

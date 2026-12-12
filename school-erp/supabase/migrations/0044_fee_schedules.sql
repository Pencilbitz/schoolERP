-- =============================================================================
-- 0044 — Fee categories, types, schedules and structures, as the screens work
--
-- Built against the reference ERP's own screens rather than from the prose
-- description, which is why several things here contradict a first reading of
-- it. The four steps, and what each one actually needs:
--
--   Categories   General, RTE, Day School, Day Boarding, New/Old Student. Each
--                carries a code and a colour, is MAPPED TO CLASSES, and holds
--                students — the cards show a headcount, and the second tab
--                allocates students into them.
--
--   Types        the heads. Each has a code, a label, a colour, a NATURE
--                (mandatory / optional / adhoc / new admission), two parent-
--                portal switches, a refundable-deposit flag, and its own class
--                map.
--
--   Schedules    an installment plan, mapped to classes. Each installment has
--                FOUR dates, not one: the pair a parent sees (due, then
--                overdue — which is when a fine bites) and the pair describing
--                the period the installment covers, which is what pro rata is
--                computed over.
--
--   Structures   class → category → the types that apply. Each type is toggled
--                on or off, points at a schedule, and takes an amount against
--                EACH SELECTED INSTALLMENT of it — the dialog picks specific
--                installments, not the whole plan.
--
-- That last point is the one that matters most. An earlier draft of this
-- migration made `amount` a yearly total and had the schedule divide it by a
-- share percentage. The screens do the opposite: they select which installments
-- apply and price each one. A school charging nothing in Q1 and everything in
-- Q2 states that directly, where a percentage split makes it arithmetic; and a
-- head mapped to two of a schedule's four installments has no yearly total to
-- divide in the first place. `share_percent` is gone.
--
-- Class maps are SESSION SCOPED. A head and a category outlive a year — nobody
-- wants to re-create "Tuition Fee" every April — but WHICH CLASSES they apply to
-- is a decision taken afresh each year, because `classes` are themselves session
-- rows and last year's are not this year's. The session is stored on the map
-- rather than reached through the class, so "what is configured for 2026-27" is
-- one indexed read; and it is held to the class's own session by a composite
-- foreign key, so the stored copy cannot drift from the truth. A denormalised
-- column that can disagree with its source is worse than the join it saved.
--
-- A category or head with no mapped classes in the selected session is not
-- offered in that session. Not "offered everywhere" — the screens write explicit
-- rows when Select All is ticked, and treating silence as universal is how a
-- category restricted to I–V quietly widens to the whole school on rollover.
--
-- Everything here is additive. `fee_structure_items.amount` still means what it
-- meant before 0044 — one charge on one `due_date` — and stays authoritative
-- for a row with no installment children, so nothing already priced changes.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 0. Targets for the composite keys below
--
-- Postgres will not point a foreign key at `(id, academic_session_id)` unless
-- something declares that pair unique, even though `id` alone already is. These
-- add nothing to the data model; they are what let a map row carry its session
-- and be *held* to the session of the row it references, instead of being
-- trusted to have copied it correctly.
-- -----------------------------------------------------------------------------
alter table public.classes
  drop constraint if exists classes_id_session_uniq;
alter table public.classes
  add constraint classes_id_session_uniq unique (id, academic_session_id);


-- -----------------------------------------------------------------------------
-- 1. Categories: identity, and who is in them
--
-- The cards are read at a glance, which is what the code and the colour are
-- for: six grey rows named "DAY SCHOOL FEE" and "DAY BOARDING FEE" are two
-- careful readings apart, and DS against BF in different colours is not.
-- -----------------------------------------------------------------------------
alter table public.student_fee_categories
  add column if not exists code   text,
  add column if not exists colour text not null default 'sky',
  -- RTE is a statutory category, not just another name. It is flagged rather
  -- than matched on the title so a school calling it "Right to Education" or
  -- "RTE Quota" still gets the treatment the law requires.
  add column if not exists is_rte boolean not null default false;

alter table public.student_fee_categories
  drop constraint if exists student_fee_categories_colour_check;
alter table public.student_fee_categories
  add constraint student_fee_categories_colour_check
    check (colour in ('sky', 'amber', 'lime', 'emerald', 'rose'));

create unique index if not exists idx_student_fee_categories_code
  on public.student_fee_categories (school_id, upper(code))
  where code is not null;

-- Which classes a category covers. A day-boarding category that exists for
-- classes I–V should not offer itself against Playgroup.
create table if not exists public.fee_category_classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  category_id         uuid not null references public.student_fee_categories(id) on delete cascade,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  created_at          timestamptz not null default now(),

  unique (category_id, class_id),

  -- Class and session together, so the stored session is the class's own.
  constraint fee_category_classes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.fee_category_classes is
  'Which classes a fee category covers, in one session. No rows for a session '
  'means the category is not offered in it — silence is not "everywhere".';

create index if not exists idx_fee_category_classes_session
  on public.fee_category_classes (school_id, academic_session_id);

-- The student's own category. One per student: the cards report a headcount and
-- the structure prices a class-and-category pair, both of which stop meaning
-- anything if a student can sit in two at once.
alter table public.students
  add column if not exists fee_category_id uuid
    references public.student_fee_categories(id) on delete set null;

comment on column public.students.fee_category_id is
  'The fee category this student is allocated to. Null means the school has not '
  'allocated them yet, which is not the same as General.';

create index if not exists idx_students_fee_category
  on public.students (school_id, fee_category_id)
  where fee_category_id is not null;


-- -----------------------------------------------------------------------------
-- 2. Types: what a head IS
--
-- `is_recurring` already existed and answers a different question. Recurring is
-- not optional: transport is both, an admission fee is neither, and an adhoc
-- charge is neither but gets raised anyway. Four answers do not fit in one
-- boolean, and squeezing them in is what bills a day scholar for the bus.
-- -----------------------------------------------------------------------------
alter table public.fee_types
  add column if not exists label  text,
  add column if not exists colour text not null default 'sky',
  add column if not exists nature text not null default 'mandatory',
  -- The two parent-portal switches are separate because they fail separately.
  -- Hiding a head and showing it as pay-at-office are different promises, and a
  -- single switch would make "we take this in cash only" indistinguishable from
  -- "this is none of the parent's business".
  add column if not exists show_in_parent_portal boolean not null default true,
  add column if not exists payable_online        boolean not null default true,
  -- A deposit returned at exit is not income. Flagged here so it can be kept
  -- out of collection totals rather than netted off by hand later.
  add column if not exists is_refundable_deposit boolean not null default false;

alter table public.fee_types
  drop constraint if exists fee_types_nature_check;
alter table public.fee_types
  add constraint fee_types_nature_check
    check (nature in ('mandatory', 'optional', 'adhoc', 'new_admission'));

alter table public.fee_types
  drop constraint if exists fee_types_colour_check;
alter table public.fee_types
  add constraint fee_types_colour_check
    check (colour in ('sky', 'amber', 'lime', 'emerald', 'rose', 'violet'));

comment on column public.fee_types.nature is
  'mandatory: mapped automatically to every student of a mapped class. '
  'optional: offered, and the family may decline it. '
  'adhoc: raised case by case and never from a structure. '
  'new_admission: charged once, in the year the student joins.';

create table if not exists public.fee_type_classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  fee_type_id         uuid not null references public.fee_types(id) on delete cascade,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  created_at          timestamptz not null default now(),

  unique (fee_type_id, class_id),

  constraint fee_type_classes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.fee_type_classes is
  'The classes a head applies to, in one session. A mandatory head is mapped to '
  'every student of these classes. No rows for a session means it is not '
  'charged in that session.';

create index if not exists idx_fee_type_classes_session
  on public.fee_type_classes (school_id, academic_session_id);


-- -----------------------------------------------------------------------------
-- 3. The plan
--
-- Session-scoped, because a due date only means something inside one: "15
-- April" belongs to 2026-27 or to 2027-28, never both, and a schedule outliving
-- its session would carry last year's dates into this year's structures.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_schedules (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  name                text not null,
  description         text,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),

  unique (school_id, academic_session_id, name)
);

comment on table public.fee_schedules is
  'A named installment plan for one session. The card''s start and end dates are '
  'derived from its installments rather than stored: two places to change one '
  'date is one place too many.';

create index if not exists idx_fee_schedules_session
  on public.fee_schedules (school_id, academic_session_id)
  where is_active;

alter table public.fee_schedules
  drop constraint if exists fee_schedules_id_session_uniq;
alter table public.fee_schedules
  add constraint fee_schedules_id_session_uniq unique (id, academic_session_id);

-- Two composite keys, not one. A schedule belongs to a session and so does a
-- class, and the interesting error is mapping a 2026-27 plan onto a 2025-26
-- class — which single-column keys to each parent would happily allow. Holding
-- one session column to both parents makes the two agree by construction.
create table if not exists public.fee_schedule_classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  schedule_id         uuid not null,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  created_at          timestamptz not null default now(),

  unique (schedule_id, class_id),

  constraint fee_schedule_classes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade,

  constraint fee_schedule_classes_schedule_fk
    foreign key (schedule_id, academic_session_id)
    references public.fee_schedules (id, academic_session_id) on delete cascade
);

comment on table public.fee_schedule_classes is
  'The classes a plan covers. Its session is held to both the plan''s and the '
  'class''s, so a plan can never be mapped across years.';

create index if not exists idx_fee_schedule_classes_session
  on public.fee_schedule_classes (school_id, academic_session_id);


-- -----------------------------------------------------------------------------
-- 4. The installments, and their four dates
--
--   due_start_date   the fee becomes due; a parent starts seeing it as payable
--   due_end_date     it becomes overdue; a configured fine starts applying
--   period_start/end what the installment COVERS — a term, a month, a quarter
--
-- The two pairs are genuinely different and conflating them is a real error:
-- an installment covering July–September can perfectly well be due in June, and
-- pro rata for a student joining in August has to be computed over the period
-- covered, never over the window in which the money was collectable.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_schedule_installments (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  schedule_id       uuid not null references public.fee_schedules(id) on delete cascade,
  seq               int  not null check (seq > 0),
  name              text not null,

  due_start_date    date not null,
  due_end_date      date not null,

  period_start_date date,
  period_end_date   date,

  created_at        timestamptz not null default now(),

  unique (schedule_id, seq),

  constraint fee_schedule_installments_due_order
    check (due_end_date >= due_start_date),
  constraint fee_schedule_installments_period_order
    check (
      period_start_date is null
      or period_end_date is null
      or period_end_date >= period_start_date
    )
);

comment on table public.fee_schedule_installments is
  'One installment of a schedule. The due pair is what a parent sees and what a '
  'fine keys off; the period pair is what the installment covers, and is what '
  'pro rata is computed over.';

create index if not exists idx_fee_schedule_installments_schedule
  on public.fee_schedule_installments (schedule_id, seq);


-- -----------------------------------------------------------------------------
-- 5. Structures: the toggle, the plan, and a price per installment
--
-- `is_active` is the Status switch on the fee-type table. Deleting the row
-- instead would lose the amounts along with it, so switching a head off for one
-- term and back on the next would mean retyping every figure.
-- -----------------------------------------------------------------------------
alter table public.fee_structure_items
  add column if not exists is_active boolean not null default true,
  -- `restrict`: a schedule a structure is priced against is not something to
  -- delete quietly. Losing it would leave the amounts with no dates to charge
  -- them on, which reads as working right up until a receipt is due.
  add column if not exists schedule_id uuid references public.fee_schedules(id) on delete restrict;

comment on column public.fee_structure_items.schedule_id is
  'The plan this head is billed on. Null keeps the pre-0044 behaviour: the row '
  'is one charge, on its own `due_date`, for its own `amount`.';

-- 0006's `unique (structure_id, fee_type_id, installment)` stopped constraining
-- anything the moment `installment` went null — Postgres treats nulls as
-- distinct, so the same head could be added to the same structure repeatedly.
-- With the plan now on the row rather than in a text field, one row per head is
-- the rule, and this is what makes it one.
create unique index if not exists idx_fee_structure_items_one_per_type
  on public.fee_structure_items (structure_id, fee_type_id)
  where installment is null;

create table if not exists public.fee_structure_item_installments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  item_id        uuid not null references public.fee_structure_items(id) on delete cascade,
  installment_id uuid not null references public.fee_schedule_installments(id) on delete restrict,
  amount         numeric(12, 2) not null default 0 check (amount >= 0),
  created_at     timestamptz not null default now(),

  unique (item_id, installment_id)
);

comment on table public.fee_structure_item_installments is
  'What one head costs in one installment. A head mapped to two of a schedule''s '
  'four installments has rows for those two and nothing for the others — which '
  'is a school charging in Q1 and Q3, stated rather than computed. When any of '
  'these rows exist they are the price; `fee_structure_items.amount` is the '
  'pre-0044 single charge and applies only when they do not.';

create index if not exists idx_fee_structure_item_installments_item
  on public.fee_structure_item_installments (item_id);


-- -----------------------------------------------------------------------------
-- 6. An installment priced under a structure must belong to that structure's
--    plan
--
-- Nothing in the foreign keys says so: `item_id` reaches a schedule through the
-- structure item and `installment_id` reaches one through its schedule, and
-- those two are free to disagree. Pricing Term 2 of the Transport plan under a
-- head billed on the Academic plan would be accepted, and would produce a bill
-- with a due date from a plan the head is not on.
-- -----------------------------------------------------------------------------
create or replace function public.check_fee_item_installment()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_item_schedule     uuid;
  v_install_schedule  uuid;
begin
  select i.schedule_id into v_item_schedule
    from public.fee_structure_items i where i.id = new.item_id;

  select s.schedule_id into v_install_schedule
    from public.fee_schedule_installments s where s.id = new.installment_id;

  if v_item_schedule is null then
    raise exception
      'Set the fee schedule on the structure item before pricing its installments.';
  end if;

  if v_item_schedule <> v_install_schedule then
    raise exception
      'Installment % belongs to schedule %, but this head is billed on schedule %.',
      new.installment_id, v_install_schedule, v_item_schedule;
  end if;

  return new;
end $$;

drop trigger if exists trg_fee_item_installment on public.fee_structure_item_installments;
create trigger trg_fee_item_installment
  before insert or update on public.fee_structure_item_installments
  for each row execute function public.check_fee_item_installment();


-- -----------------------------------------------------------------------------
-- 7. RLS. All of it is fee configuration, like the structures it serves.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_category_classes', 'fees.configuration',
   'Child of student_fee_categories.', true),
  ('fee_type_classes', 'fees.configuration',
   'Child of fee_types.', true),
  ('fee_schedules', 'fees.configuration',
   'School-level configuration.', true),
  ('fee_schedule_classes', 'fees.configuration',
   'Child of fee_schedules.', true),
  ('fee_schedule_installments', 'fees.configuration',
   'Child of fee_schedules.', true),
  ('fee_structure_item_installments', 'fees.configuration',
   'Child of fee_structure_items.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_category_classes',            'fees');
select public.apply_tenant_rls('fee_type_classes',                'fees');
select public.apply_tenant_rls('fee_schedules',                   'fees');
select public.apply_tenant_rls('fee_schedule_classes',            'fees');
select public.apply_tenant_rls('fee_schedule_installments',       'fees');
select public.apply_tenant_rls('fee_structure_item_installments', 'fees');

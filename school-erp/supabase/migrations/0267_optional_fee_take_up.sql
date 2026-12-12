-- =============================================================================
-- 0267 — Who took the optional head up.
--
-- ── The hole this fills ────────────────────────────────────────────────────
-- `fee_types.nature = 'optional'` has meant one thing to the billing engine
-- since it was written: charge this head only to a family who took it up. The
-- engine asks that question of exactly one table — `transport_assignments` —
-- because the bus was the only optional head anybody had built a screen for.
--
-- The consequence was silent and total. A school creating "Music Club" or
-- "Robotics Lab" as optional, mapping it to classes, and pricing it in a
-- structure got a head that billed NOBODY, ever, with no screen anywhere in the
-- product able to opt a single child in. It did not error and it did not warn:
-- the money simply never appeared, which on every fee report is indistinguish-
-- able from a school that has collected it all.
--
-- This is the general form of what 0120 built for transport: one row per child
-- per optional head, saying they are in it.
--
-- ── Why dates rather than a flag ───────────────────────────────────────────
-- Same reason `transport_assignments` carries them. A child joins the club in
-- July and leaves in December, and the school bills the terms they were in it
-- for. A flag cannot answer "was this child in the club in September" three
-- months later, and that is the question a fee dispute turns on. The billing
-- engine already overlaps these dates against each instalment's own period, so
-- a take-up recorded here is charged term by term without any further work.
--
-- ── Why it is session scoped and transport is not ──────────────────────────
-- A bus assignment ends when the child gets off the bus, and the date says so.
-- A club is taken up FOR A YEAR: the same child may be in it in 2026-27 and not
-- in 2027-28, and the school re-decides every April rather than closing a row.
-- Holding the session makes "who is in it this year" a query rather than a date
-- comparison against a session table, and stops last year's take-up quietly
-- billing this year's structure.
-- =============================================================================

create table if not exists public.student_optional_fees (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  /**
   * The head taken up. Cascaded, not restricted: a fee type cannot be deleted
   * at all (0126 refuses it), so the only way this fires is a school being
   * removed, and then the take-ups go with it.
   */
  fee_type_id         uuid not null references public.fee_types(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,

  /**
   * Denormalised for scoping, the same shape `transport_assignments` uses — a
   * class-by-class opt-in screen filters on it without joining the roll, and
   * the trigger below keeps it honest when a child is promoted.
   */
  class_id            uuid references public.classes(id) on delete set null,

  starts_on           date not null default current_date,
  /** Null means still in it. */
  ends_on             date,

  notes               text,
  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint student_optional_fees_dates_ordered
    check (ends_on is null or ends_on >= starts_on)
);

/**
 * One live take-up per child per head per year.
 *
 * Ended rows are history and may overlap each other freely — a child who left
 * the club in September and rejoined in January is two rows, and both are true.
 * It is only the open ones that must not collide, or the same term is billed
 * twice for the same head.
 */
create unique index if not exists uq_student_optional_fees_live
  on public.student_optional_fees (student_id, fee_type_id, academic_session_id)
  where ends_on is null;

create index if not exists idx_student_optional_fees_head
  on public.student_optional_fees (school_id, fee_type_id, academic_session_id);
create index if not exists idx_student_optional_fees_student
  on public.student_optional_fees (student_id);

/**
 * Keep `class_id` pointing at where the child actually sits.
 *
 * Written from the roll rather than trusted from the caller, for the same
 * reason 0120 does it: the opt-in screen works a class at a time, and a
 * denormalised column the application maintains is one a promotion silently
 * falsifies in April.
 */
create or replace function public.sync_student_optional_fee_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select s.class_id into new.class_id
    from public.students s where s.id = new.student_id;
  return new;
end $$;

drop trigger if exists trg_student_optional_fees_scope on public.student_optional_fees;
create trigger trg_student_optional_fees_scope
  before insert or update of student_id on public.student_optional_fees
  for each row execute function public.sync_student_optional_fee_scope();

drop trigger if exists trg_student_optional_fees_touch on public.student_optional_fees;
create trigger trg_student_optional_fees_touch before update on public.student_optional_fees
  for each row execute function public.touch_updated_at();

/**
 * Read and write with the fees page.
 *
 * Not `students`: this says what a family is charged, not who the child is, and
 * the people who decide it are the ones who build the price lists. A class
 * teacher who may open a student record has no business adding a head to their
 * bill.
 *
 * Deletable, unlike every fee master 0126 froze. A take-up is not evidence that
 * money moved — it is a statement about an offer, and a clerk who ticked the
 * wrong child before anything was billed should be able to untick them. Once a
 * receipt exists the row is ended by date instead, which is what the screen
 * does; the delete is for the correction made the same afternoon.
 */
select public.apply_tenant_rls('student_optional_fees', 'fees');

comment on table public.student_optional_fees is
  'Which students took up an optional fee head, for one session. The missing half of fee_types.nature = ''optional'' outside transport — see 0267.';

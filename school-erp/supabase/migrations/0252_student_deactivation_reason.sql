-- =============================================================================
-- 0252 — WHY A STUDENT IS INACTIVE.
--
-- ── The gap this fills ─────────────────────────────────────────────────────
-- `students.status` has been active/inactive since 0002 and the toggle on the
-- student record flips it in one click. Afterwards nobody can answer the three
-- questions a school is always asked about a child who has gone: what kind of
-- leaving was it, why, and from what date. The row said "inactive" and nothing
-- else, so the answer lived in somebody's memory or in a WhatsApp message.
--
-- ── Why this is not `student_exits` ────────────────────────────────────────
-- 0069 already models leaving properly: a request, an approval, a transfer
-- certificate with a number, and the dues that were outstanding when it was
-- handed over. That is the RIGHT record for a child who is formally leaving,
-- and it stays the right record — nothing here replaces it.
--
-- But it is a workflow with an approver, and most status flips are not that. A
-- child who stopped attending in March, a duplicate admission, a family that
-- moved away without asking for a certificate: a clerk marks them inactive in
-- one action, and requiring an approval round-trip to do it would mean the
-- toggle stops being used and the roll stops being true.
--
-- So: two paths, one status. `student_exits` is the certificate. These columns
-- are the note that says why the switch was thrown, on every path — including
-- the exit one, which fills them in when it issues.
--
-- ── Why on `students` and not a table of its own ───────────────────────────
-- The reason has to be able to disagree with the status exactly never. A
-- separate table can be missing a row, or hold a stale one after a child is
-- made active again, and every reader would have to know which. Held on the
-- row that carries the status, they move together or not at all — and the
-- trigger below sees to the "not at all" case.
-- =============================================================================

alter table public.students
  -- One of the values the application's exit-type catalogue offers. Text and
  -- unconstrained on purpose: the catalogue is a product decision that will
  -- grow, and a check constraint would make every addition a migration.
  add column if not exists inactive_type   text,
  add column if not exists inactive_reason text,

  -- The date the child actually stopped attending, which is rarely the date
  -- somebody got round to entering it — the same distinction 0069 draws for
  -- `leaving_date`, and for the same reason.
  add column if not exists inactive_from   date,

  -- When the switch was thrown, and by whom. Distinct from `inactive_from`:
  -- one is about the child, the other is about the clerk.
  add column if not exists deactivated_at  timestamptz,
  add column if not exists deactivated_by  uuid references public.profiles(id) on delete set null;

comment on column public.students.inactive_type is
  'Kind of leaving (transferred, relocated, long_absence, …) — set only while status = inactive.';
comment on column public.students.inactive_reason is
  'Free text the clerk typed when marking the student inactive.';
comment on column public.students.inactive_from is
  'The date the student actually stopped attending, not the date this was recorded.';

/**
 * Coming back clears the note.
 *
 * A student made active again with last year's leaving reason still on the row
 * is worse than one with no reason at all: every report that reads the column
 * would count them as gone. The application clears it too, but the application
 * is one of several ways a row is updated — the promotion run and the bulk
 * upload both write `status` directly — so the rule belongs here.
 *
 * Only fires on the transition INTO active, so an ordinary edit to an inactive
 * student does not quietly wipe the reason somebody typed.
 */
create or replace function public.clear_student_deactivation()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'active' and coalesce(old.status, '') <> 'active' then
    new.inactive_type   := null;
    new.inactive_reason := null;
    new.inactive_from   := null;
    new.deactivated_at  := null;
    new.deactivated_by  := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_students_clear_deactivation on public.students;
create trigger trg_students_clear_deactivation
  before update of status on public.students
  for each row execute function public.clear_student_deactivation();

-- Reporting reads this by kind and by date ("who did we lose this year, and
-- why"), and only ever for the inactive rows — so the index carries only them.
create index if not exists students_inactive_type_idx
  on public.students (school_id, inactive_type, inactive_from)
  where status = 'inactive';

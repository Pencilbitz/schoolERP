-- =============================================================================
-- 0047 — Concessions: what kind, where it applies, and who signed it off
--
-- `fee_concessions` was a name, a percent-or-amount and a value. The screens
-- need three things it cannot express:
--
--   KIND        Staff, Sibling, General, Smart Pay. Not decoration — a staff
--               concession may only reach a staff member's child and a sibling
--               concession only a family with two enrolled, so the kind is what
--               a rule can be written against. "General" is the one with no
--               eligibility test, which is why it cannot be the default for the
--               others: they would all silently become unconditional.
--
--   WHERE       A concession does not apply to a student, it applies to certain
--               heads in certain instalments for certain classes. "50% off" is
--               meaningless until it says 50% off WHAT — and a school running
--               "free tuition, full transport" cannot say that with one flat
--               percentage.
--
--   APPROVAL    Money given away needs a second signature. An assignment starts
--               pending and is worth nothing until somebody with the grant
--               approves it, so a clerk cannot discount a bill alone.
--
-- Targeting is session scoped for the same reason the fee class maps are: a
-- concession outlives a year but the classes it covers do not, because
-- `classes` are themselves session rows. Held to the class's own session by a
-- composite key rather than trusted to have copied it.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. What kind of concession this is
-- -----------------------------------------------------------------------------
alter table public.fee_concessions
  add column if not exists kind text not null default 'general',
  -- The screens read "Fixed Amount / Fixed Percentage" per fee type per
  -- instalment. `concession_type` already carries that and is untouched.
  add column if not exists applies_to text not null default 'fee_type',
  add column if not exists code text;

alter table public.fee_concessions
  drop constraint if exists fee_concessions_kind_check;
alter table public.fee_concessions
  add constraint fee_concessions_kind_check
    check (kind in ('general', 'staff', 'sibling', 'smart_pay'));

alter table public.fee_concessions
  drop constraint if exists fee_concessions_applies_to_check;
alter table public.fee_concessions
  add constraint fee_concessions_applies_to_check
    check (applies_to in ('fee_type'));

comment on column public.fee_concessions.kind is
  'general: no eligibility test. staff: only a staff member''s child. '
  'sibling: only where a sibling is enrolled. smart_pay: an early-payment '
  'discount. The kind is what an automatic rule can be written against.';

comment on column public.fee_concessions.applies_to is
  'What the concession is measured against. Only fee_type today; the column '
  'exists so adding "whole bill" later is a value rather than a migration to '
  'every row that reads this.';


-- -----------------------------------------------------------------------------
-- 2. Where it applies
--
-- One row per class + head + instalment the concession reaches. A null
-- instalment means every instalment of that head — which is the common case,
-- and writing thirteen rows to say "all of them" would make the difference
-- between "all" and "these four, which happen to be all of them right now"
-- impossible to see.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_concession_targets (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  concession_id       uuid not null references public.fee_concessions(id) on delete cascade,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  fee_type_id         uuid not null references public.fee_types(id) on delete cascade,
  -- Null means every instalment of this head, now and as more are added.
  installment_id      uuid references public.fee_schedule_installments(id) on delete cascade,
  created_at          timestamptz not null default now(),

  -- Nulls are distinct in Postgres, so this does not stop one "all instalments"
  -- row sitting beside specific ones. The partial index below is what does.
  unique (concession_id, class_id, fee_type_id, installment_id),

  constraint fee_concession_targets_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.fee_concession_targets is
  'Which heads, in which instalments, for which classes a concession reaches. '
  'A null installment_id means every instalment of that head.';

-- "All instalments" and "these three instalments" are contradictory answers to
-- the same question, and a bill computed from both would double-count.
create unique index if not exists idx_fee_concession_targets_all
  on public.fee_concession_targets (concession_id, class_id, fee_type_id)
  where installment_id is null;

create index if not exists idx_fee_concession_targets_session
  on public.fee_concession_targets (school_id, academic_session_id);

create or replace function public.check_concession_target()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Reject a specific instalment where an "all instalments" row already exists,
  -- and the reverse. The unique indexes cannot see across the two shapes.
  if new.installment_id is null then
    if exists (
      select 1 from public.fee_concession_targets t
       where t.concession_id = new.concession_id
         and t.class_id = new.class_id
         and t.fee_type_id = new.fee_type_id
         and t.installment_id is not null
         and t.id <> new.id
    ) then
      raise exception
        'This head already has specific instalments for that class. Remove them before applying the concession to all of them.';
    end if;
  else
    if exists (
      select 1 from public.fee_concession_targets t
       where t.concession_id = new.concession_id
         and t.class_id = new.class_id
         and t.fee_type_id = new.fee_type_id
         and t.installment_id is null
         and t.id <> new.id
    ) then
      raise exception
        'This head is already covered for every instalment of that class.';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_concession_target on public.fee_concession_targets;
create trigger trg_concession_target
  before insert or update on public.fee_concession_targets
  for each row execute function public.check_concession_target();


-- -----------------------------------------------------------------------------
-- 3. Who signed it off
--
-- An assignment is a request until somebody approves it. Default 'pending'
-- rather than 'approved' on purpose: rows written before today were granted
-- under a system with no approval step, and calling them approved would claim
-- a signature nobody gave. They are backfilled explicitly below, as legacy.
-- -----------------------------------------------------------------------------
alter table public.student_fee_concessions
  add column if not exists status text not null default 'pending',
  add column if not exists requested_by uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references public.profiles(id) on delete set null,
  add column if not exists decided_note text;

alter table public.student_fee_concessions
  drop constraint if exists student_fee_concessions_status_check;
alter table public.student_fee_concessions
  add constraint student_fee_concessions_status_check
    check (status in ('pending', 'approved', 'rejected'));

comment on column public.student_fee_concessions.status is
  'pending until somebody with the grant approves it. A pending concession '
  'discounts nothing — money given away needs a second signature.';

-- Existing rows predate the workflow. Marked approved with no approver, which
-- is honest: they were granted, and nobody signed for them.
update public.student_fee_concessions
   set status = 'approved'
 where status = 'pending' and approved_at is null and requested_by is null;


-- -----------------------------------------------------------------------------
-- 4. RLS. Concession configuration, like the concessions themselves.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_concession_targets', 'fees.configuration',
   'Child of fee_concessions.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_concession_targets', 'fees');

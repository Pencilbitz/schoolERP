-- =============================================================================
-- 0069 — LEAVING, AND THE CERTIFICATE THAT SAYS SO.
--
-- ── What a transfer certificate is ─────────────────────────────────────────
-- The document a child cannot enrol anywhere else without. It states who they
-- were, which class they reached, when they left, and — crucially — that the
-- school has no outstanding claim on the family. The next school files it.
--
-- ── Why leaving is a process and not a column ──────────────────────────────
-- `students.status` has been active/inactive since 0002, and nothing has ever
-- moved it deliberately. Flipping it directly would lose every question a
-- school is asked afterwards: who decided, on what date the child actually
-- left, what reason was given, which TC number was issued, and whether the
-- fees were settled or waived at the time.
--
-- So leaving is a row. The status change is its consequence, not its record.
--
-- ── The rule this exists to make possible ──────────────────────────────────
-- A TC is the school's last leverage over an unpaid balance, and issuing one to
-- a family that still owes money is the single most expensive clerical mistake
-- in a school office. `dues_at_issue` records what was outstanding at the
-- moment of issue, and `dues_waived_reason` records who decided to issue it
-- anyway. Neither is optional when there are dues — the check below sees to it.
--
-- Deliberately NOT a hard block. A school forgiving the last ₹200 of a family
-- that has moved city is an ordinary Tuesday, and a product that refuses would
-- send the clerk to a Word document where nothing at all is recorded.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The kind. A TC is a STUDENT document, not a fee one — it is reachable by
-- whoever may design admission forms and letters, and `is_fee_document` is
-- deliberately left alone so the fee grant does not reach it.
-- -----------------------------------------------------------------------------
alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'transfer_certificate'));

create table if not exists public.student_exits (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  class_id            uuid references public.classes(id) on delete set null,

  -- The date the child actually stops attending, which is rarely the date
  -- somebody got round to entering it.
  leaving_date        date not null,
  reason              text not null check (length(btrim(reason)) >= 3),
  destination         text,

  /**
   * requested — raised, and nothing has happened to the student yet
   * approved  — agreed; the TC may be issued
   * rejected  — refused, with a note
   * issued    — the certificate has a number and the student is inactive
   *
   * `issued` is separate from `approved` because agreeing that a child may
   * leave and handing over the paper are different days, and the number must
   * not be burnt on the first.
   */
  status              text not null default 'requested'
                        check (status in ('requested', 'approved', 'rejected', 'issued')),

  tc_no               text,
  issued_on           date,

  -- What the family still owed when the certificate was handed over, and who
  -- decided to hand it over anyway. See the header.
  dues_at_issue       numeric(12, 2),
  dues_waived_reason  text,

  requested_by        uuid references public.profiles(id) on delete set null,
  requested_at        timestamptz not null default now(),
  decided_by          uuid references public.profiles(id) on delete set null,
  decided_at          timestamptz,
  decision_note       text,
  issued_by           uuid references public.profiles(id) on delete set null,

  created_at          timestamptz not null default now(),

  -- Issuing with dues and no explanation is the mistake this table exists to
  -- prevent. Stated in the database rather than the form, because the form is
  -- one of several ways a row arrives.
  constraint student_exits_dues_explained
    check (
      status <> 'issued'
      or coalesce(dues_at_issue, 0) <= 0
      or length(btrim(coalesce(dues_waived_reason, ''))) >= 10
    ),

  -- A number belongs only to an issued certificate.
  constraint student_exits_issued_numbered
    check (status <> 'issued' or (tc_no is not null and issued_on is not null))
);

/**
 * One OPEN exit per student.
 *
 * A child can leave twice — they may return and leave again — so this cannot be
 * a plain unique on student_id. What must never happen is two live exit
 * processes at once, each with its own approver, racing to issue a number.
 */
create unique index if not exists student_exits_open_uq
  on public.student_exits (student_id)
  where status in ('requested', 'approved');

create unique index if not exists student_exits_tc_uq
  on public.student_exits (school_id, tc_no)
  where tc_no is not null;

create index if not exists idx_student_exits_school
  on public.student_exits (school_id, status, requested_at desc);

select public.apply_tenant_rls('student_exits', 'students');

-- -----------------------------------------------------------------------------
-- The number.
--
-- Its own prefix and its own place in the run, for the same reason a refund
-- voucher has one: a TC number and a receipt number appearing in the same
-- register would be two documents saying entirely different things under
-- confusable names.
-- -----------------------------------------------------------------------------
create or replace function public.next_tc_no(p_school_id uuid)
returns text language sql security definer set search_path = '' as $$
  select 'TC' || public.next_admission_number(p_school_id, 'admission')
$$;

revoke all on function public.next_tc_no(uuid) from public, anon;
grant execute on function public.next_tc_no(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Issuing takes the student off the roll.
--
-- A trigger rather than a second statement in the action: the status change and
-- the certificate are one fact, and an action that wrote the row and then
-- failed to update the student would leave a school holding a signed TC for a
-- child their own system still says is enrolled.
-- -----------------------------------------------------------------------------
create or replace function public.apply_student_exit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'issued' and coalesce(old.status, '') <> 'issued' then
    update public.students
       set status = 'inactive', updated_at = now()
     where id = new.student_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_student_exit_apply on public.student_exits;
create trigger trg_student_exit_apply
  after insert or update of status on public.student_exits
  for each row execute function public.apply_student_exit();

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only. Behaviour is proven by
-- scripts/ci/student-exit.mjs, inside a transaction that rolls back.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.student_exits') is null then
    raise exception '0069: student_exits was not created';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'student_exits_dues_explained'
  ) then
    raise exception '0069: a TC could be issued over unpaid dues with no explanation';
  end if;

  if to_regclass('public.student_exits_open_uq') is null then
    raise exception '0069: a student could have two live exit processes at once';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_student_exit_apply') then
    raise exception '0069: issuing a TC would leave the student on the roll';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'document_templates_kind_check'
       and pg_get_constraintdef(oid) like '%transfer_certificate%'
  ) then
    raise exception '0069: a transfer certificate cannot be designed';
  end if;

  -- The fee grant must NOT reach a student document.
  if (select public.is_fee_document('transfer_certificate')) then
    raise exception '0069: a transfer certificate is being treated as a fee document';
  end if;
end $$;

notify pgrst, 'reload schema';

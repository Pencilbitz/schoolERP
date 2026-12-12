-- =============================================================================
-- 0216 — LIBRARY MANAGEMENT: Notifications (increment L11 of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- No RPCs, no views — the whole increment is one table plus a dispatch
-- route. Every candidate query and every send happens in
-- `src/app/api/library/notifications-dispatch/route.ts`, the same shape
-- `/api/attendance/report-dispatch` and `/api/communication/dispatch` already
-- use: a scheduler outside the app calls a signed HTTP route, because sending
-- an SMS/email/WhatsApp message means calling out through `lib/messaging`,
-- and Postgres cannot (pg_cron was considered and rejected for exactly that
-- reason, matching those two routes' own header comments). `notifyUsers`/
-- `notify_users` — the in-app bell — is deliberately NOT used here: it reads
-- `current_school_id()` from the caller's own session, and a signed
-- dispatch call has no session, only the service role. Neither existing
-- dispatch route touches it either, for the same reason. This increment is
-- SMS + WhatsApp + email only.
--
-- `library_notification_log` exists for exactly one purpose: so a sweep that
-- runs every few minutes doesn't re-notify a member for a loan/reservation it
-- already told them about. One category can only ever log once per
-- loan/reservation — the two partial unique indexes below are what makes a
-- second, concurrent sweep run safe rather than merely unlikely to overlap.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists public.library_notification_log (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  category       text not null check (category in (
                    'due_reminder', 'overdue', 'reservation_ready', 'fine_due'
                  )),
  loan_id        uuid references public.library_loans(id) on delete cascade,
  reservation_id uuid references public.library_reservations(id) on delete cascade,
  member_id      uuid not null references public.library_members(id) on delete cascade,
  sent_at        timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  -- Exactly one of the two targets is set, matching which four categories
  -- read from library_loans (due_reminder/overdue/fine_due) versus
  -- library_reservations (reservation_ready).
  constraint library_notification_log_one_target check (
    (loan_id is not null and reservation_id is null) or
    (loan_id is null and reservation_id is not null)
  )
);

comment on table public.library_notification_log is
  'One row per notification actually sent (at least one channel reported ''sent''). '
  'Written only by the dispatch route — the two partial unique indexes below are the '
  'real duplicate-send guard, not the route''s own in-memory bookkeeping.';

create unique index if not exists idx_library_notification_log_loan
  on public.library_notification_log (category, loan_id) where loan_id is not null;
create unique index if not exists idx_library_notification_log_reservation
  on public.library_notification_log (category, reservation_id) where reservation_id is not null;
create index if not exists idx_library_notification_log_school
  on public.library_notification_log (school_id, category);

select public.apply_tenant_rls('library_notification_log', 'library');

drop trigger if exists trg_library_notification_log_no_delete on public.library_notification_log;
create trigger trg_library_notification_log_no_delete before delete on public.library_notification_log
  for each row execute function public.refuse_library_delete(
    'A notification log row is never deleted — it is what stops the next sweep from sending the same notice twice.');

/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_library uuid;
  v_mtype   uuid;
  v_bt      uuid;
  v_cat     uuid;
  v_lang    uuid;
  v_book    uuid;
  v_copy    uuid;
  v_student uuid;
  v_member  uuid;
  v_loan    uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0216', 'zzp0216') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_membership_types
    (school_id, name, max_books, loan_period_days, max_renewals, renewal_allowed, reservation_allowed, overdue_restriction)
    values (v_school, 'Student', 3, 14, 1, true, true, true) returning id into v_mtype;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;
  insert into public.library_issue_rules (school_id) values (v_school);
  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  insert into public.library_book_copies (school_id, book_id, library_id) values (v_school, v_book, v_library) returning id into v_copy;
  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Fay', 'F-0216') returning id into v_student;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_student, v_mtype) returning id into v_member;
  v_loan := public.library_issue_book(v_school, v_copy, v_member, null);

  -- Neither target set is refused.
  begin
    insert into public.library_notification_log (school_id, category, member_id) values (v_school, 'overdue', v_member);
    raise exception '0216: a log row with neither loan_id nor reservation_id was not refused';
  exception when check_violation then null;
  end;

  -- Both targets set is refused.
  begin
    insert into public.library_notification_log (school_id, category, loan_id, reservation_id, member_id)
    values (v_school, 'overdue', v_loan, gen_random_uuid(), v_member);
    raise exception '0216: a log row with both targets set was not refused';
  exception when others then
    if sqlerrm not like '%library_notification_log_one_target%' then raise; end if;
  end;

  -- One category can only ever log once per loan.
  insert into public.library_notification_log (school_id, category, loan_id, member_id) values (v_school, 'overdue', v_loan, v_member);
  begin
    insert into public.library_notification_log (school_id, category, loan_id, member_id) values (v_school, 'overdue', v_loan, v_member);
    raise exception '0216: a second overdue notice for the same loan was not refused';
  exception when unique_violation then null;
  end;

  -- A different category on the same loan is fine — these are independent findings.
  insert into public.library_notification_log (school_id, category, loan_id, member_id) values (v_school, 'due_reminder', v_loan, v_member);
  if (select count(*) from public.library_notification_log where loan_id = v_loan) <> 2 then
    raise exception '0216: expected two log rows (due_reminder + overdue) for the one loan';
  end if;

  -- Never deleted.
  begin
    delete from public.library_notification_log where loan_id = v_loan;
    raise exception '0216: a notification log row was deleted';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

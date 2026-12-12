-- =============================================================================
-- 0211 — LIBRARY MANAGEMENT: ledger, dashboard, Phase-1 reports (increment L6
-- of the Library delivery plan, docs/architecture/20-library-module.md).
--
-- Two pieces, both read-only:
--
--   1. `vw_library_transactions` — the same denormalisation `vw_library_loans`/
--      `vw_library_reservations` already do for `library_transactions`, so book
--      and member names exist in exactly one place for the Transactions screen
--      and every report below to read.
--
--   2. `library_dashboard()` — one `jsonb` aggregate, the same shape as
--      `inventory_dashboard()`/`fees_dashboard()` (0092): SECURITY INVOKER
--      (RLS narrows it exactly as it narrows the module's own list screens —
--      library has no scoping narrower than the tenant, so no bypass is
--      needed), one round trip, gap-free date buckets so a quiet day is a gap
--      in the line rather than a skipped one.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Transactions view                                                       */
/* -------------------------------------------------------------------------- */
create or replace view public.vw_library_transactions as
select
  t.id, t.school_id, t.transaction_no, t.transaction_type,
  t.member_id, t.copy_id, t.book_id, t.loan_id, t.reservation_id,
  t.amount, t.notes, t.performed_by, t.occurred_at,
  b.title as book_title, b.book_code,
  c.accession_number, c.barcode,
  m.member_type,
  coalesce(
    s.first_name || coalesce(' ' || nullif(s.last_name, ''), ''),
    st.first_name || coalesce(' ' || nullif(st.last_name, ''), '')
  ) as member_name,
  coalesce(s.admission_no, st.employee_no) as member_identifier,
  pr.full_name as performed_by_name
from public.library_transactions t
left join public.library_books b on b.id = t.book_id
left join public.library_book_copies c on c.id = t.copy_id
left join public.library_members m on m.id = t.member_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id
left join public.profiles pr on pr.id = t.performed_by;

grant select on public.vw_library_transactions to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Dashboard                                                               */
/* -------------------------------------------------------------------------- */
create or replace function public.library_dashboard()
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  txns as (
    select tr.transaction_type, tr.amount, tr.book_id, tr.member_id,
           (tr.occurred_at at time zone sc.tz)::date as occurred_date
    from public.library_transactions tr, scope sc
    where tr.school_id = sc.school_id
  ),
  today as (
    select ((now() at time zone sc.tz)::date) as d from scope sc
  ),
  days as (
    select g.d::date as day
    from scope sc, today t,
         generate_series(t.d - interval '13 days', t.d, interval '1 day') as g(d)
  )
  select jsonb_build_object(
    'books', (
      select count(*) from public.library_books b, scope sc
      where b.school_id = sc.school_id and b.archived_at is null
    ),
    'copies', (
      select count(*) from public.library_book_copies c, scope sc
      where c.school_id = sc.school_id
    ),
    'available_copies', (
      select count(*) from public.library_book_copies c, scope sc
      where c.school_id = sc.school_id and c.status = 'available'
    ),
    'members', (
      select count(*) from public.library_members m, scope sc
      where m.school_id = sc.school_id
    ),
    'active_members', (
      select count(*) from public.library_members m, scope sc
      where m.school_id = sc.school_id and m.status = 'active'
    ),
    'issued_today', (
      select count(*) from txns, today
      where txns.transaction_type = 'issue' and txns.occurred_date = today.d
    ),
    'returned_today', (
      select count(*) from txns, today
      where txns.transaction_type = 'return' and txns.occurred_date = today.d
    ),
    'currently_overdue', (
      select count(*) from public.library_loans l, scope sc
      where l.school_id = sc.school_id and l.status = 'issued' and l.due_date < current_date
    ),
    'fines_collected_month', (
      select coalesce(sum(txns.amount), 0) from txns, today
      where txns.transaction_type = 'fine_payment'
        and txns.occurred_date >= date_trunc('month', today.d)::date
    ),
    'fines_outstanding', (
      select coalesce(sum(vl.fine_outstanding), 0) from public.vw_library_loans vl, scope sc
      where vl.school_id = sc.school_id
    ),

    'by_day', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', to_char(dd.day, 'DD Mon'), 'value', coalesce(cnt.n, 0))
                  order by dd.day), '[]'::jsonb)
      from days dd
      left join (
        select occurred_date, count(*) as n from txns
        where transaction_type in ('issue', 'return')
        group by occurred_date
      ) cnt on cnt.occurred_date = dd.day
    ),

    'top_books', (
      select coalesce(jsonb_agg(jsonb_build_object('name', title, 'hint', book_code, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select b.title, b.book_code, count(*) as total
        from txns tx
        join public.library_books b on b.id = tx.book_id
        where tx.transaction_type = 'issue'
          and tx.occurred_date >= ((select d from today) - interval '29 days')::date
        group by b.id, b.title, b.book_code
        order by total desc
        limit 8
      ) q
    ),

    'by_membership_type', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select mt.name, count(*) as total
        from public.library_members m
        join public.library_membership_types mt on mt.id = m.membership_type_id
        cross join scope sc
        where m.school_id = sc.school_id
        group by mt.name
      ) q
    )
  )
$$;

grant execute on function public.library_dashboard() to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_library  uuid;
  v_mtype    uuid;
  v_bt       uuid;
  v_cat      uuid;
  v_lang     uuid;
  v_book     uuid;
  v_copy1    uuid;
  v_student  uuid;
  v_member   uuid;
  v_loan_id  uuid;
  v_stats    jsonb;
begin
  insert into public.schools (name, code) values ('zz-probe-0211', 'zzp0211') returning id into v_school;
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
  insert into public.library_fine_settings (school_id, fine_type, grace_period_days, fine_per_day, maximum_fine)
    values (v_school, 'per_day', 0, 5, 100);

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  insert into public.library_book_copies (school_id, book_id, library_id) values (v_school, v_book, v_library) returning id into v_copy1;

  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Dara', 'D-0211') returning id into v_student;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_student, v_mtype) returning id into v_member;

  -- Issue and return one copy overdue, so there is a fine, a transaction and
  -- a circulation day to see in the aggregate.
  v_loan_id := public.library_issue_book(v_school, v_copy1, v_member, null);
  update public.library_loans set due_date = current_date - 5 where id = v_loan_id;
  perform public.library_return_book(v_school, v_copy1, 'good', null);
  perform public.library_collect_fine(v_school, v_loan_id, 10, null);

  if (select count(*) from public.vw_library_transactions where school_id = v_school) < 3 then
    raise exception '0211: expected at least 3 transaction rows (issue, return, fine_payment) in the view';
  end if;
  if (select performed_by_name from public.vw_library_transactions
       where school_id = v_school and transaction_type = 'issue' limit 1) is not null then
    raise exception '0211: performed_by was null in the probe, performed_by_name should be null too';
  end if;

  -- Run as the probe school by faking current_school_id via a direct call is
  -- not available outside a request context, so the function is exercised
  -- through a superuser-equivalent path here: call it and check the shape
  -- rather than tenant-scoped values, which `current_school_id()` cannot
  -- resolve inside this anonymous block (no JWT claims are set).
  v_stats := public.library_dashboard();
  if v_stats is null or not (v_stats ? 'books') then
    raise exception '0211: library_dashboard() did not return the expected shape, got %', v_stats;
  end if;
  if not (v_stats ? 'by_day') or not (v_stats ? 'top_books') or not (v_stats ? 'by_membership_type') then
    raise exception '0211: library_dashboard() is missing one of by_day/top_books/by_membership_type';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

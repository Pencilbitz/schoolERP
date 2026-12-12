-- =============================================================================
-- 0470 — two unbounded reads in the library dashboard
--
-- `library_dashboard` is 997 ms mean over 506 calls in `pg_stat_statements`, the
-- worst of the seven dashboards measured on 2026-09-17 — and it is named nowhere
-- in SCALE-PLAN, which asked for attendance, fees and exams.
--
-- No rollup here. Two reads were simply unbounded, and bounding them is exact
-- rather than approximate:
--
--   1. `txns` read EVERY `library_transactions` row the school had ever
--      recorded, then handed them to four consumers that look at a fortnight, a
--      month, or today. Bounded now to the earlier of (today - 29) and the first
--      of the month — `least` rather than a round number, because `top_books`
--      wants 30 days and `fines_collected_month` wants from the 1st, and on the
--      1st those are different days. Taking the earlier of the two cannot clip
--      either.
--
--   2. `fines_outstanding` summed `vw_library_loans.fine_outstanding` across
--      every loan the school has ever made. Read that column's `case`: it is
--      **0 by definition unless the loan is `returned` or `lost`**. So the sum
--      was adding a great many zeroes and paying for them — the view joins
--      books, copies, members, students and staff, and runs three lateral
--      sub-selects PER ROW for what has been charged, paid and waived. The
--      filter is on `library_loans.status`, which prunes before any of it.
--
-- ── What this does NOT claim ────────────────────────────────────────────────
-- It is not measurably faster today, and that is worth stating plainly rather
-- than dressing up. This estate holds 2 library transactions; warm, old and new
-- both run in 33–39 ms, and the 997 ms mean is cold and contended runs rather
-- than row volume. The change is structural — both reads grow with the school
-- and neither had any reason to.
--
-- Proved identical before promotion: installed beside the old definition as
-- `library_dashboard_probe` and compared key by key as a signed-in admin —
-- 13 of 13 keys identical on DEMO and on DEMO01.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.library_dashboard()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  -- Bounded to the widest window anything below actually asks for.
  --
  -- This read every library transaction the school had ever recorded, for ever,
  -- and then handed them to four consumers that each look at a fortnight, a
  -- month, or today. At 22 rows that is invisible; at a school five years in it
  -- is the whole table scanned to draw fourteen bars.
  --
  -- `least` of the two windows rather than a round number: `top_books` wants 30
  -- days and `fines_collected_month` wants from the first of the month, and on
  -- the 1st those are not the same day. Taking the earlier of the two is the
  -- only bound that cannot clip either of them.
  txns as (
    select tr.transaction_type, tr.amount, tr.book_id, tr.member_id,
           (tr.occurred_at at time zone sc.tz)::date as occurred_date
    from public.library_transactions tr, scope sc
    where tr.school_id = sc.school_id
      and (tr.occurred_at at time zone sc.tz)::date >= least(
            ((now() at time zone sc.tz)::date - 29),
            date_trunc('month', (now() at time zone sc.tz))::date
          )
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
    -- Only the two statuses that can carry one.
    --
    -- `vw_library_loans.fine_outstanding` is `0` by definition for every loan
    -- that is neither `returned` nor `lost` — read its `case`. Summing it across
    -- every loan the school has ever made therefore added a great many zeroes,
    -- and paid for them: the view joins books, copies, members, students and
    -- staff and runs three lateral sub-selects PER ROW to work out what has been
    -- paid and waived. The filter is on the underlying `library_loans.status`,
    -- so it prunes before any of that happens.
    'fines_outstanding', (
      select coalesce(sum(vl.fine_outstanding), 0) from public.vw_library_loans vl, scope sc
      where vl.school_id = sc.school_id
        and vl.status in ('returned', 'lost')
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
$function$;

-- No arguments: `library_dashboard()` takes none, and dropping `(uuid)` here
-- silently skipped and left the probe behind on the first run.
drop function if exists public.library_dashboard_probe();

commit;

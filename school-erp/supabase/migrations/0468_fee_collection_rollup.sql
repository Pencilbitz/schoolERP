-- =============================================================================
-- 0468 — the fee dashboard stops re-reading every receipt in the year
--
-- The third of Session N's rollups, after attendance (0460) and exams (0466).
--
-- ── What it reads today ─────────────────────────────────────────────────────
-- `fees_dashboard` has a `live` CTE over every non-cancelled `fee_receipts` row
-- for the session, feeding eight clauses — collected, receipts, fines, today,
-- today_receipts, by_month, by_mode, by_class — and two more scans of the same
-- table for the cancelled ones. `fee_receipts` grows with students × payments
-- per year, which at the plan's target is the largest money table in the
-- product.
--
-- ── The grain ───────────────────────────────────────────────────────────────
-- `(school, session, date, class, mode, cancelled)`. Every clause the CTE feeds
-- is a sum or a count over some subset of those columns:
--
--     collected / receipts / fines    sums over everything not cancelled
--     by_month                        the date, truncated to its month
--     by_mode                         the mode
--     by_class                        the class
--     cancelled / cancelled_amount    the cancelled flag
--
-- DATE and not month, because `today` and `today_receipts` are day-grained and
-- because a month bucket cannot be corrected without recomputing the month.
--
-- ── The date is the school's, not the server's ──────────────────────────────
-- `ym` and `is_today` are computed as `(created_at at time zone <school tz>)`,
-- so the rollup stores that same local date. A receipt keyed at 00:30 IST
-- belongs to the day the clerk thinks it does; storing UTC would move a chunk of
-- every evening's collection into the next day for every school east of
-- Greenwich, which is all of them here.
--
-- ── `created_at`, deliberately, even though `paid_on` exists ────────────────
-- 0277 gave receipts a `paid_on` — the date the money was actually taken — and
-- this dashboard does not use it: it groups by `created_at`, "when it was
-- keyed". That is arguably the wrong measure, and it is NOT changed here. A
-- rollup's only job is to agree with the query it replaces; changing the
-- definition while changing the mechanism would leave nobody able to say which
-- of the two moved the numbers.
-- =============================================================================

begin;

create table if not exists public.fee_collection_rollup (
  school_id           uuid not null references public.schools (id) on delete cascade,
  academic_session_id uuid,
  /** The school's own local date, from `created_at at time zone <school tz>`. */
  receipt_date        date not null,
  class_id            uuid,
  payment_mode        text,
  /** `deleted_at is not null` — cancelled receipts are kept for the audit trail. */
  is_cancelled        boolean not null,
  receipts            integer not null,
  sum_amount          numeric not null,
  sum_fine            numeric not null,
  refreshed_at        timestamptz not null default now()
);

comment on table public.fee_collection_rollup is
  'Derived daily fee collection counters for `fees_dashboard`. Never the system
   of record — `public.fee_receipts` is. Refreshed by pg_cron; see 0468.';

create unique index if not exists fee_collection_rollup_key
  on public.fee_collection_rollup
     (school_id, academic_session_id, receipt_date, class_id, payment_mode, is_cancelled)
  nulls not distinct;

create index if not exists fee_collection_rollup_recent
  on public.fee_collection_rollup (school_id, receipt_date desc);

insert into iam.scope_map (table_name, resource_path, school_col, note, generated)
values (
  'fee_collection_rollup',
  'admission.fees',
  'school_id',
  'Derived daily collection counters. Same resource as the receipts they summarise.',
  true
)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('fee_collection_rollup', 'fees');

grant all on table public.fee_collection_rollup to postgres, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The refresh — per school, invoker, and it reads that school's clock
-- ---------------------------------------------------------------------------

create or replace function public.refresh_fee_rollup(p_school uuid, p_days integer default 400)
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_rows integer;
  v_tz   text;
  v_from date;
begin
  select coalesce(x.timezone, 'Asia/Kolkata') into v_tz
  from public.school_settings x where x.school_id = p_school;
  v_tz := coalesce(v_tz, 'Asia/Kolkata');

  -- A whole year by default: `by_month` draws twelve buckets, and a receipt
  -- cancelled in March changes March's figures months later.
  v_from := (now() at time zone v_tz)::date - p_days;

  insert into public.fee_collection_rollup as r
    (school_id, academic_session_id, receipt_date, class_id, payment_mode,
     is_cancelled, receipts, sum_amount, sum_fine, refreshed_at)
  select f.school_id,
         f.academic_session_id,
         (f.created_at at time zone v_tz)::date,
         f.class_id,
         f.payment_mode,
         f.deleted_at is not null,
         count(*),
         coalesce(sum(f.amount), 0),
         coalesce(sum(f.fine_amount), 0),
         now()
  from public.fee_receipts f
  where f.school_id = p_school
    and (f.created_at at time zone v_tz)::date > v_from
  group by f.school_id, f.academic_session_id, (f.created_at at time zone v_tz)::date,
           f.class_id, f.payment_mode, (f.deleted_at is not null)
  on conflict (school_id, academic_session_id, receipt_date, class_id, payment_mode, is_cancelled)
  do update set receipts     = excluded.receipts,
                sum_amount   = excluded.sum_amount,
                sum_fine     = excluded.sum_fine,
                refreshed_at = excluded.refreshed_at;

  get diagnostics v_rows = row_count;

  -- A receipt cancelled since the last run moves from one bucket to another, so
  -- the bucket it left must lose its row rather than keep the old figure.
  delete from public.fee_collection_rollup d
  where d.school_id = p_school
    and d.receipt_date > v_from
    and not exists (
      select 1 from public.fee_receipts f
      where f.school_id = d.school_id
        and (f.created_at at time zone v_tz)::date = d.receipt_date
        and f.academic_session_id is not distinct from d.academic_session_id
        and f.class_id is not distinct from d.class_id
        and f.payment_mode is not distinct from d.payment_mode
        and (f.deleted_at is not null) = d.is_cancelled
    );

  return v_rows;
end $$;

create or replace function public.refresh_fee_rollups(p_days integer default 400)
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_school record;
  v_total  integer := 0;
begin
  for v_school in select s.id from public.schools s where coalesce(s.is_active, true) loop
    begin
      v_total := v_total + public.refresh_fee_rollup(v_school.id, p_days);
    exception when others then
      raise warning 'fee rollup failed for school % : %', v_school.id, sqlerrm;
    end;
  end loop;
  return v_total;
end $$;

revoke all on function public.refresh_fee_rollup(uuid, integer) from public, anon, authenticated;
revoke all on function public.refresh_fee_rollups(integer) from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where command like '%refresh_fee_rollups%';
select cron.schedule('fee-collection-rollup', '40 19 * * *', $$select public.refresh_fee_rollups(400)$$);

commit;

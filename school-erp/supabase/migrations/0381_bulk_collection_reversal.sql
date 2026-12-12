-- =============================================================================
-- 0381 — A bulk collection can be taken back.
--
-- 0288 taught `bulk_upload_runs` about fee collection, so a school can see that
-- forty receipts worth ₹2.4 lakh were written from `camp-sheet.xlsx` on Tuesday
-- by the front desk. What it could not do is act on that: the run row holds six
-- counts and a file, and nothing at all that says WHICH receipts it wrote.
--
-- That gap is the whole of the problem this file exists for. A bulk collection
-- is the one act at the counter that can be wrong forty times in one click — a
-- sheet filled in against the wrong term, a column of amounts pasted one row
-- out, a file uploaded twice because the first attempt appeared to hang. Every
-- one of those is discovered AFTER the receipts exist, and the only remedy
-- today is to open forty students in turn and cancel forty receipts by hand,
-- from memory of which forty they were.
--
-- Two changes:
--
--   1. `fee_receipts.bulk_run_id` — the link back to the upload that wrote it.
--   2. The `bulk_upload_runs` policies are moved onto `bulk_run_module(form)`,
--      which is where 0257 meant them to be and where this database never put
--      them. See the second block for why that is a live bug and not tidying.
--
-- ── Why a column on the receipt and not an array on the run ────────────────
-- Because every question is asked from the receipt's side. "Was this receipt
-- part of an upload, and which one" is what somebody looking at a struck
-- receipt in the daybook needs; "is this run still standing" is one aggregate
-- over the same column. An id array on the run answers the second and makes the
-- first a scan of every run this school has ever done. It is also a foreign key
-- this way, so a receipt cannot name a run that does not exist.
--
-- ── Why nothing is back-filled ─────────────────────────────────────────────
-- It cannot be. A receipt written before today carries no trace of the file it
-- came from — that is the gap — and the honest consequence is that runs already
-- in the history show "not linked" and cannot be reversed as a batch. Guessing
-- at the link from `created_at` and `created_by` would put forty receipts into
-- a reversal on the strength of them having been written in the same minute,
-- which is exactly the kind of inference nobody should be able to act on with
-- one button. Those receipts are still cancellable one at a time, as they
-- always were.
--
-- ── Why `on delete set null` and not cascade ────────────────────────────────
-- The receipt outlives its paperwork. `guard_receipt_delete` refuses to remove
-- a receipt at all, and a cascade here would be a promise pointing the wrong
-- way — deleting an upload's history row must never be able to reach the money.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1 — Which upload wrote this receipt                                        */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists bulk_run_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'fee_receipts_bulk_run_id_fkey'
       and conrelid = 'public.fee_receipts'::regclass
  ) then
    alter table public.fee_receipts
      add constraint fee_receipts_bulk_run_id_fkey
      foreign key (bulk_run_id) references public.bulk_upload_runs(id) on delete set null;
  end if;
end $$;

comment on column public.fee_receipts.bulk_run_id is
  'The bulk_upload_runs row whose upload wrote this receipt, when one did — 0381. '
  'Null on every receipt taken at the counter, which is nearly all of them, and '
  'null on every bulk receipt written before 0381 because the link did not exist '
  'to record. Set once, at the moment the run is archived, and never moved: it '
  'says where a receipt came from, so a reversal of that upload can find its own '
  'work rather than inferring it from a timestamp.';

/*
 * Partial, on the reasoning `idx_fee_receipts_wallet_no` gives for the same
 * shape: the column is null on the overwhelming majority of rows and the only
 * query is "the receipts of THIS run", so indexing the nulls would be most of
 * the table for no reader. Not `where deleted_at is null` as well — a reversal
 * has to be able to count what it already struck, which is precisely the rows
 * that predicate would hide.
 */
create index if not exists idx_fee_receipts_bulk_run
  on public.fee_receipts (bulk_run_id)
  where bulk_run_id is not null;

/* -------------------------------------------------------------------------- */
/* 2 — The grant a run is actually read under                                 */
/*                                                                            */
/* 0257 replaced 0256's hard-coded `students`/`staff` split with a call to     */
/* `bulk_run_module(form)`, and every migration since — 0288, 0290, 0293 —     */
/* has widened that function in the belief the policies call it. On this       */
/* database they do not: 0257's number is one of the reused ones, and the file */
/* that landed under it was `scheduled_student_deactivation`. The function     */
/* exists and is correct; the policies still carry 0256's CASE.                */
/*                                                                            */
/* The live consequence is not theoretical. Under 0256's CASE every form that  */
/* is not `student` is read under `staff`, so a bursar holding `fees` and not   */
/* `staff` sees an EMPTY fee collection history — and, worse, their own upload  */
/* cannot write its history row at all, which is swallowed by design and looks */
/* like a collection that simply was not recorded. The same is true of the      */
/* transport office and its two forms.                                        */
/*                                                                            */
/* This matters more from today, because the history is no longer a log: it is */
/* the screen a reversal is started from. A run somebody cannot see is forty   */
/* receipts they cannot take back.                                            */
/* -------------------------------------------------------------------------- */

drop policy if exists bulk_upload_runs_select on public.bulk_upload_runs;
create policy bulk_upload_runs_select on public.bulk_upload_runs for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(public.bulk_run_module(form), false))
  );

drop policy if exists bulk_upload_runs_insert on public.bulk_upload_runs;
create policy bulk_upload_runs_insert on public.bulk_upload_runs for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_access(public.bulk_run_module(form), true))
  );

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_qual text;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'fee_receipts'
       and column_name = 'bulk_run_id'
  ) then
    raise exception '0381: fee_receipts is missing bulk_run_id';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'fee_receipts_bulk_run_id_fkey'
       and conrelid = 'public.fee_receipts'::regclass
  ) then
    raise exception '0381: bulk_run_id is not a foreign key to bulk_upload_runs';
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'idx_fee_receipts_bulk_run'
  ) then
    raise exception '0381: idx_fee_receipts_bulk_run was not created';
  end if;

  -- The policy must reach the mapping function, not a literal. This is the
  -- whole point of the second block, and a silent revert of it would put the
  -- fee history back out of a bursar's reach with nothing on screen to say so.
  select pg_get_expr(polqual, polrelid) into v_qual
    from pg_policy
   where polname = 'bulk_upload_runs_select'
     and polrelid = 'public.bulk_upload_runs'::regclass;

  if v_qual is null or v_qual not like '%bulk_run_module%' then
    raise exception '0381: bulk_upload_runs_select still does not use bulk_run_module';
  end if;

  if public.bulk_run_module('fee_collection') <> 'fees' then
    raise exception '0381: a fee collection run must be read under the fees grant';
  end if;
end $$;

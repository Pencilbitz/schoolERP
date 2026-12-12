-- =============================================================================
-- 0293 — The upload history learns about transport service assignment.
--
-- 0256 built `bulk_upload_runs`; 0257 made the grant a run is read under a
-- function of its `form`; 0288 added fee collection and 0290 transport fee
-- pricing. Putting children on buses in bulk is the next form, and it needs
-- the same widening for the same reasons — plus one thing none of the earlier
-- forms needed, which is the second half of this file.
--
-- ── Why a bus assignment upload is worth archiving ─────────────────────────
-- An assignment decides two things at once: which bus a child gets on at 7am,
-- and what their family is billed for the year. One file does that for six
-- hundred children in a single click. When a parent rings in November to say
-- their child was never on Route 4, the question is not "which stop are they
-- on now" — the screen answers that — it is "who put them there, on what day,
-- and what did the sheet actually say". Without this, the only trace is a
-- `created_at` on a row nobody can tie back to a file.
--
--   1. `form` accepts 'transport_assignment'.
--   2. `bulk_run_module` maps it to `transport`, so the existing select and
--      insert policies gate it on the transport grant untouched.
--   3. A new `details` column keeps the per-row outcome.
--
-- The bucket's coarse gate already learned `transport` in 0290, so the
-- archived workbook needs no further policy work here.
--
-- ── Why `details`, when six count columns already exist ────────────────────
-- The counts answer "how did Tuesday's upload go". They cannot answer "was
-- Meera in it, and what happened to her row" — and that is the question every
-- support call about a bus is actually asking. A pricing run could get away
-- with counts because its subject is a grid the school can go and look at; an
-- assignment run's subject is six hundred individual decisions, most of which
-- leave no visible trace once the next term's fare is charged.
--
-- Nullable jsonb, written by one module and read by one screen, so no existing
-- importer changes and no policy moves: the column rides under the row's own
-- RLS, which 0257 already decides per form. It holds a capped array — the
-- history is a record, not a second copy of the file, and the file itself is
-- in the bucket for anyone who needs every row.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.bulk_upload_runs
  drop constraint if exists bulk_upload_runs_form_check;

alter table public.bulk_upload_runs
  add constraint bulk_upload_runs_form_check
  check (form in (
    'student', 'staff', 'health', 'immunization',
    'fee_collection', 'transport_fee_pricing', 'transport_assignment'
  ));

alter table public.bulk_upload_runs
  add column if not exists details jsonb;

comment on column public.bulk_upload_runs.details is
  'Optional per-row outcome of the run, capped by the importer that writes it. '
  'Written by features/transport/assign-bulk-history so a history line can be '
  'opened into the rows it moved — "was this child in Tuesday''s upload" is the '
  'question counts cannot answer. Null for every importer that keeps counts only.';

/* -------------------------------------------------------------------------- */
/* The grant a run is read under                                              */
/*                                                                            */
/* Rewritten rather than extended in three policies, on 0257's own reasoning:  */
/* one mapping is one place to add the next form to.                          */
/* -------------------------------------------------------------------------- */

create or replace function public.bulk_run_module(p_form text)
returns text language sql immutable set search_path = '' as $$
  select case p_form
           when 'student' then 'students'
           when 'staff' then 'staff'
           when 'fee_collection' then 'fees'
           when 'transport_fee_pricing' then 'transport'
           when 'transport_assignment' then 'transport'
           else 'health'
         end
$$;

comment on function public.bulk_run_module(text) is
  'Which module grant a bulk_upload_runs row is read and written under. Health '
  'checkups and immunizations answer `health`, never `students` — see 0257. A '
  'fee collection run answers `fees`, because it says what a school took — 0288. '
  'A transport pricing run answers `transport`, NOT `fees`: the transport office '
  'sets bus fares and has no business reading the counter''s takings — 0290. A '
  'transport assignment run answers `transport` on the same reasoning — 0293.';

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if public.bulk_run_module('transport_assignment') <> 'transport' then
    raise exception '0293: an assignment run must be read under the transport grant';
  end if;
  if public.bulk_run_module('transport_fee_pricing') <> 'transport' then
    raise exception '0293: a transport pricing run must still answer transport';
  end if;
  if public.bulk_run_module('fee_collection') <> 'fees' then
    raise exception '0293: a fee collection run must still be read under the fees grant';
  end if;
  if public.bulk_run_module('immunization') <> 'health' then
    raise exception '0293: an immunization run must still be read under the health grant';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'bulk_upload_runs'
       and column_name = 'details'
  ) then
    raise exception '0293: bulk_upload_runs is missing details';
  end if;

  -- The constraint must actually admit the new form, or every insert from the
  -- importer fails at write time with a check violation nobody can read. The
  -- probe dies on the school FK, so it never leaves a row behind — a probe
  -- school here could not be removed by a plain delete.
  begin
    insert into public.bulk_upload_runs
      (school_id, form, mode, file_name, total_rows)
    values
      ('00000000-0000-0000-0000-000000000000', 'transport_assignment', 'add', 'probe', 0);
    raise exception '0293: the probe insert should have failed on the school FK';
  exception
    when foreign_key_violation then
      null; -- the form passed its check and died on the school, which is right
    when check_violation then
      raise exception '0293: transport_assignment is still refused by the form check';
  end;
end $$;

-- =============================================================================
-- 0233 — the application fee becomes a thing with a name.
--
-- ── What it was ────────────────────────────────────────────────────────────
-- `application_fees` (0006) was one row per class holding one number:
--
--     (session, class) -> amount
--
-- That shape can express "Grade 1 pays 500" and nothing else. It cannot say
-- WHAT the 500 is for, it cannot charge the same fee to eleven classes without
-- eleven rows that have to be edited eleven times when the price changes, and
-- it cannot say WHEN the money is due — so the collect dialog offered a number
-- with no name at whatever moment somebody happened to open it.
--
-- ── What it becomes ────────────────────────────────────────────────────────
-- A named fee, with the classes it applies to hanging off it:
--
--     application_fees          -> name, amount, the stage it is collected at
--     application_fee_classes   -> which classes it applies to
--
-- ── Why the class list is its own table ────────────────────────────────────
-- The same reasoning as `term_classes` (0225) and `fee_type_classes` (0044):
-- "which fees does Grade 6 owe" is a join, and an array column answers it by
-- unnesting every fee in the session. The junction is the shape the question
-- is asked in.
--
-- Both foreign keys are composite — (fee_id, academic_session_id) and
-- (class_id, academic_session_id) — so a 2026-2027 class cannot be mapped to a
-- 2025-2026 fee. Single-column keys would allow it and nothing would object
-- until a receipt came out against a class the fee never covered.
--
-- ── An empty class list means EVERY class ──────────────────────────────────
-- Same convention as `term_classes` and `admission_documents`: no rows is the
-- common answer, not an unset one. Writing thirteen rows to say "all of them"
-- makes "did they choose all, or has a new class appeared since?" unanswerable.
--
-- ── The existing rows are not thrown away ──────────────────────────────────
-- Live schools have per-class amounts configured. They are grouped by amount
-- within their session — schools set one price for the whole school far more
-- often than not — and each group becomes one named fee carrying its classes.
-- Nobody retypes anything, and a school that genuinely charges three different
-- prices ends up with three fees rather than one wrong one.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The new columns                                                         */
/* -------------------------------------------------------------------------- */

alter table public.application_fees add column if not exists name text;
alter table public.application_fees add column if not exists collect_at_stage text;
alter table public.application_fees add column if not exists created_at timestamptz not null default now();

comment on column public.application_fees.name is
  'What the school calls this fee — "Application form fee", "Prospectus" (0233).';
comment on column public.application_fees.collect_at_stage is
  'The pipeline stage at which this is due. Null means "whenever" — no stage is flagged for it (0233).';

/* -------------------------------------------------------------------------- */
/* 2. The class list                                                          */
/* -------------------------------------------------------------------------- */

-- The target half of the composite foreign key below.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'application_fees_id_session_uniq') then
    alter table public.application_fees
      add constraint application_fees_id_session_uniq unique (id, academic_session_id);
  end if;
end $$;

create table if not exists public.application_fee_classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  application_fee_id  uuid not null,
  class_id            uuid not null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  created_at          timestamptz not null default now(),

  unique (application_fee_id, class_id),

  constraint application_fee_classes_fee_fk
    foreign key (application_fee_id, academic_session_id)
    references public.application_fees (id, academic_session_id) on delete cascade,

  constraint application_fee_classes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.application_fee_classes is
  'Which classes an application fee applies to. No rows means every class in its session (0233).';

create index if not exists idx_application_fee_classes_fee
  on public.application_fee_classes(application_fee_id);
create index if not exists idx_application_fee_classes_class
  on public.application_fee_classes(class_id);

select public.apply_tenant_rls('application_fee_classes', 'admission_fees');

/* -------------------------------------------------------------------------- */
/* 3. Carry the existing rows across                                          */
/*                                                                            */
/* Guarded on `class_id` still existing, so a re-run after the column is       */
/* dropped does nothing rather than failing.                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_group   record;
  v_keep    uuid;
  v_count   int := 0;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'application_fees' and column_name = 'class_id'
  ) then
    raise notice '0233: class_id already gone, nothing to carry across';
    return;
  end if;

  for v_group in
    select school_id, academic_session_id, amount, array_agg(id order by id) as ids,
           array_agg(class_id order by id) as class_ids
      from public.application_fees
     where class_id is not null
     group by school_id, academic_session_id, amount
  loop
    -- The lowest id survives and becomes the named fee; the rest are folded
    -- into its class list and deleted.
    v_keep := v_group.ids[1];

    update public.application_fees
       set name = coalesce(name, 'Application fee'),
           collect_at_stage = coalesce(collect_at_stage, 'application')
     where id = v_keep;

    insert into public.application_fee_classes
      (school_id, application_fee_id, class_id, academic_session_id)
    select v_group.school_id, v_keep, unnest(v_group.class_ids), v_group.academic_session_id
    on conflict (application_fee_id, class_id) do nothing;

    delete from public.application_fees
     where id = any(v_group.ids) and id <> v_keep;

    v_count := v_count + 1;
  end loop;

  raise notice '0233: carried % existing amount group(s) across', v_count;
end $$;

/* -------------------------------------------------------------------------- */
/* 4. Lock the new shape down                                                 */
/* -------------------------------------------------------------------------- */

-- Anything left unnamed is a row the loop above did not reach (there were no
-- rows at all, or a null amount group). Name it rather than fail the not-null.
update public.application_fees set name = 'Application fee' where name is null or btrim(name) = '';

alter table public.application_fees alter column name set not null;

-- The stage must be one the pipeline actually runs. `admission_stages()` (0077)
-- is the single place that says what those are, so this reads it rather than
-- repeating the list — a stage added there must not need a second edit here.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'application_fees_stage_check') then
    alter table public.application_fees
      add constraint application_fees_stage_check
      check (collect_at_stage is null or collect_at_stage = any (public.admission_stages()));
  end if;
end $$;

-- One name per session, case-insensitively: "Prospectus" beside "prospectus" is
-- the same line on a receipt to everyone except a byte comparison.
create unique index if not exists application_fees_session_name_uniq
  on public.application_fees (academic_session_id, lower(name));

-- The old shape's constraint and column go last, so everything above could
-- still read them.
alter table public.application_fees drop constraint if exists application_fees_academic_session_id_class_id_key;
alter table public.application_fees drop column if exists class_id;

/* -------------------------------------------------------------------------- */
/* 5. Its own number series                                                    */
/*                                                                            */
/* An application fee receipt used to take the next number from the general    */
/* fee receipt book, so the admission counter and the fees counter interleaved */
/* in one run and neither register reconciled on its own. A school reading the */
/* receipt book sees 41, 42, 45 and has to go and find out where 43 and 44     */
/* went — they went to admissions.                                             */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode', 'library_transaction',
    'library_stock_verification',
    'application_fee'
  ));

create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',                   'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',               'APP',            '', 4, 1, 'school',         'never'),
      ('admission',                 'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',                   'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',                   'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',                    'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never'),
      -- Session in the prefix and a yearly reset, because an admission season
      -- is the unit a school counts application forms in: "we took 340 forms
      -- this year" is a question the number itself should answer.
      ('application_fee',           'APF-{session}-', '', 4, 1, 'school',         'yearly')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

/* -------------------------------------------------------------------------- */
/* 6. Route admission receipts onto it                                        */
/*                                                                            */
/* `enquiry_id is not null` is the test rather than `fee_for = 'Application    */
/* Fee'`: the label is a free-text column that a future screen may well write  */
/* differently, whereas the enquiry link is what MAKES it an admission         */
/* receipt. A receipt cannot point at an enquiry and be anything else.         */
/* -------------------------------------------------------------------------- */

create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    if new.enquiry_id is not null then
      new.receipt_no := public.next_series_no(new.school_id, 'application_fee', null, null);
    else
      new.receipt_no := public.next_fee_receipt_no(new.school_id, new.class_id);
    end if;
  end if;
  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* 7. Prove it                                                                 */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_other   uuid;
  v_class   uuid;
  v_fee     uuid;
  v_crossed boolean := false;
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'application_fees' and column_name = 'class_id'
  ) then
    raise exception '0233: application_fees.class_id survived';
  end if;

  if public.number_series_defaults('application_fee') is null then
    raise exception '0233: application_fee has no default series shape';
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0233: no school to prove against, skipping';
    return;
  end if;

  select id into v_session from public.academic_sessions
   where school_id = v_school order by start_date desc nulls last limit 1;
  select id into v_class from public.classes where academic_session_id = v_session limit 1;
  if v_session is null or v_class is null then
    raise notice '0233: no session with classes to prove against, skipping';
    return;
  end if;

  insert into public.application_fees (school_id, academic_session_id, name, amount, collect_at_stage)
  values (v_school, v_session, '__probe__', 1, 'application')
  returning id into v_fee;

  -- A class from another session must not be mappable onto this fee.
  select id into v_other from public.academic_sessions
   where school_id = v_school and id <> v_session limit 1;

  if v_other is not null then
    begin
      insert into public.application_fee_classes
        (school_id, application_fee_id, class_id, academic_session_id)
      values (v_school, v_fee, v_class, v_other);
      v_crossed := true;
    exception when foreign_key_violation then
      null;  -- what should happen
    end;

    if v_crossed then
      raise exception '0233: a class was mapped to a fee in another session';
    end if;
  end if;

  -- And a stage the pipeline does not run must be refused.
  begin
    update public.application_fees set collect_at_stage = 'not_a_stage' where id = v_fee;
    raise exception '0233: an unknown stage was accepted';
  exception when check_violation then
    null;  -- what should happen
  end;

  delete from public.application_fees where id = v_fee;
  raise notice '0233: named fee, class mapping, stage check and own series verified';
end $$;

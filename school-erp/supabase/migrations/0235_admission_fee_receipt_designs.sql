-- =============================================================================
-- 0235 — the admission counter gets a receipt it designed itself.
--
-- ── What is missing ────────────────────────────────────────────────────────
-- 0233 gave the application fee its own number series — `APF-{session}-0001`,
-- restarting each year, so the admission counter no longer interleaves with the
-- fees counter. What it could not give it was a piece of paper. The series
-- entry says `templateKinds: []`, which is the honest record of the gap: a
-- number exists, and nothing is designed to print it.
--
-- What the admission office hands over today is the general fee receipt, which
-- is designed for a STUDENT — an admission number, a class the child is
-- actually in, a fee head from the annual structure. An applicant has none of
-- those. They have an enquiry number, a class they have applied FOR, and a
-- named application fee from 0233. Printing one on the other's stationery is
-- how a school ends up with a receipt whose top half is blank.
--
-- ── So: a design kind of its own ───────────────────────────────────────────
-- `admission_receipt` joins the eleven kinds `document_templates` already
-- carries. That buys the CKEditor designer, the page size, the version history
-- and the class mapping without writing any of them again — the same argument
-- 0132 made for putting fee receipts here rather than in a table of their own.
--
-- ── And a second axis: which FEE the design is for ─────────────────────────
-- A school charges more than one thing at the admission counter — the form
-- fee, the prospectus, the registration — and 0233 made each of those a named
-- row rather than one anonymous number. A school that prints its prospectus
-- receipt on different stationery from its form receipt needs to say so, and
-- the only shape that says it is a mapping.
--
-- `document_template_application_fees` is that mapping, on exactly the terms
-- `document_template_heads` (0132) uses for fee heads and
-- `document_template_classes` (0007) uses for classes:
--
--     no rows  ->  this design serves EVERY application fee
--     rows     ->  it serves those, and the others fall to another design
--
-- The convention is worth repeating rather than inverting: writing a row per
-- fee to mean "all of them" makes "did they choose all, or has a fee been added
-- since?" a question nobody can answer from the data.
--
-- ── Why NOT `document_template_heads` ──────────────────────────────────────
-- It is keyed on `fee_types`, the annual fee structure a STUDENT is billed
-- from. An application fee is not one of those and must not become one: it is
-- taken before any student exists, it lives in `application_fees`, and 0233
-- gave it its own class mapping and its own collection stage. Reusing the head
-- table would have meant a foreign key pointing at the wrong table and a
-- receipt design that could be mapped to "Tuition".
--
-- ── Who may touch it ───────────────────────────────────────────────────────
-- `admission_fees`, the grant that already governs Settings → Application
-- Fees, or `admission_forms`, which governs the designer. Deliberately NOT
-- `fees`: the fees clerk owns the annual structure and the counter receipt, and
-- the admission office owns what happens before a child is a student. That is
-- also why `is_fee_document` is left alone — an admission receipt is not a fee
-- document, and adding it there would hand it to the wrong desk.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The new kind                                                            */
/* -------------------------------------------------------------------------- */

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'transfer_certificate', 'id_card', 'report_card',
                  'staff_letter', 'staff_id_card',
                  'admission_receipt'));

/* -------------------------------------------------------------------------- */
/* 2. Which application fees a design serves                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.document_template_application_fees (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  template_id        uuid not null references public.document_templates(id) on delete cascade,
  application_fee_id uuid not null references public.application_fees(id) on delete cascade,
  created_at         timestamptz not null default now(),

  unique (template_id, application_fee_id)
);

comment on table public.document_template_application_fees is
  'Which named application fees an admission receipt design is issued for. No '
  'rows means the design serves every fee — the same "unmapped is universal" '
  'rule document_template_classes uses for classes (0235).';

create index if not exists idx_template_appfees_template
  on public.document_template_application_fees (template_id);

create index if not exists idx_template_appfees_fee
  on public.document_template_application_fees (application_fee_id);

do $$
declare
  v_read text := 'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_fees'', false))
         or (select public.can_access(''admission_forms'', false))
       )';
  v_write text := 'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_fees'', true))
         or (select public.can_access(''admission_forms'', true))
       )';
begin
  execute 'alter table public.document_template_application_fees enable row level security';

  execute 'drop policy if exists tpl_appfees_read on public.document_template_application_fees';
  execute format(
    'create policy tpl_appfees_read on public.document_template_application_fees
       for select using (%s)', v_read);

  execute 'drop policy if exists tpl_appfees_write on public.document_template_application_fees';
  execute format(
    'create policy tpl_appfees_write on public.document_template_application_fees
       for all using (%s) with check (%s)', v_write, v_write);
end $$;

/* -------------------------------------------------------------------------- */
/* 3. What a class actually owes at the admission counter                     */
/* -------------------------------------------------------------------------- */

/**
 * The fee lines for one class, in one session.
 *
 * Two screens need exactly this list and would otherwise each assemble it: the
 * mapping dialog, which shows what a class is charged beside the checkbox that
 * maps a design to it, and the receipt itself, whose fee table is these rows
 * with a total under them. Two copies of a join over `application_fee_classes`
 * — including its "no rows means every class" rule — is two chances to draw a
 * receipt that disagrees with the screen that configured it.
 *
 * `p_class_id` null answers for the whole session, which is what the gallery
 * wants when no class has been picked yet.
 */
create or replace function public.admission_fee_lines(
  p_school_id  uuid,
  p_session_id uuid,
  p_class_id   uuid default null
)
returns table (
  id               uuid,
  name             text,
  amount           numeric,
  collect_at_stage text
)
language sql stable security invoker set search_path = '' as $$
  select f.id,
         coalesce(nullif(btrim(f.name), ''), 'Application fee') as name,
         f.amount,
         f.collect_at_stage
    from public.application_fees f
   where f.school_id = p_school_id
     and f.academic_session_id = p_session_id
     -- No class rows at all means the fee applies to every class — 0233's
     -- convention, applied here rather than restated by each caller.
     and (
       p_class_id is null
       or not exists (
         select 1 from public.application_fee_classes m where m.application_fee_id = f.id
       )
       or exists (
         select 1 from public.application_fee_classes m
          where m.application_fee_id = f.id and m.class_id = p_class_id
       )
     )
   order by f.amount desc, f.name
$$;

comment on function public.admission_fee_lines(uuid, uuid, uuid) is
  'The named application fees a class owes in a session, with an unmapped fee '
  'counting for every class. Drives both the receipt''s fee table and the '
  'mapping dialog''s per-class amounts (0235).';

revoke all on function public.admission_fee_lines(uuid, uuid, uuid) from public, anon;
grant execute on function public.admission_fee_lines(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_a       uuid;
  v_b       uuid;
  v_fee_all uuid;
  v_fee_b   uuid;
  v_tpl     uuid;
  v_rows    int;
begin
  insert into public.schools (name, code) values ('zz-probe-0235', 'zzp0235')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active, admission_enabled)
    values (v_school, '2026-27', true, true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Nursery') returning id into v_a;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Grade 9') returning id into v_b;

  -- ── The new kind is accepted ────────────────────────────────────────────
  insert into public.document_templates (school_id, kind, name, html)
    values (v_school, 'admission_receipt', 'Counter receipt', '<p>{{receipt_no}}</p>')
    returning id into v_tpl;

  -- ── An unmapped fee counts for every class; a mapped one does not ───────
  insert into public.application_fees (school_id, academic_session_id, name, amount)
    values (v_school, v_session, 'Form fee', 500) returning id into v_fee_all;
  insert into public.application_fees (school_id, academic_session_id, name, amount)
    values (v_school, v_session, 'Senior prospectus', 250) returning id into v_fee_b;
  insert into public.application_fee_classes (school_id, academic_session_id, application_fee_id, class_id)
    values (v_school, v_session, v_fee_b, v_b);

  select count(*) into v_rows from public.admission_fee_lines(v_school, v_session, v_a);
  if v_rows <> 1 then
    raise exception '0235: Nursery should owe only the unmapped fee, got % lines', v_rows;
  end if;

  select count(*) into v_rows from public.admission_fee_lines(v_school, v_session, v_b);
  if v_rows <> 2 then
    raise exception '0235: Grade 9 should owe both fees, got % lines', v_rows;
  end if;

  select count(*) into v_rows from public.admission_fee_lines(v_school, v_session, null);
  if v_rows <> 2 then
    raise exception '0235: the whole session should list both fees, got %', v_rows;
  end if;

  -- ── A design maps to a fee, and the mapping survives the fee ────────────
  insert into public.document_template_application_fees
    (school_id, template_id, application_fee_id)
    values (v_school, v_tpl, v_fee_b);

  delete from public.application_fees where id = v_fee_b;
  select count(*) into v_rows from public.document_template_application_fees
   where template_id = v_tpl;
  if v_rows <> 0 then
    raise exception '0235: deleting a fee left its design mapping behind';
  end if;

  raise notice '0235: admission receipt designs, their fee mapping and the fee lines verified.';
  -- `purge_school` rather than a plain delete: since 0126 a school carries a
  -- fee ledger no delete may touch, and 0128 made this the one supported way
  -- past it.
  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

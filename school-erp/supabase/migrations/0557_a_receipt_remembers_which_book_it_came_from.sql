-- =============================================================================
-- 0557 — A RECEIPT REMEMBERS WHICH BOOK IT CAME FROM.
--
-- 0132 taught the numbering trigger to RESOLVE a receipt design — by class, by
-- fee head, or by both — and then threw the answer away, keeping only the
-- number it produced. So the register could say a receipt is RCP0031 and could
-- not say which book RCP0031 was torn out of.
--
-- That was tolerable while a design's mapping was freely editable. It stops
-- being tolerable the moment the mapping is allowed to HARDEN: a school may not
-- change how a book is addressed once money has been taken on it, because the
-- receipts already issued were issued under the old answer and the register
-- would silently re-describe its own history. To enforce that, the question
-- "has anything been issued from this design?" has to be answerable, and today
-- it is not answerable at all.
--
-- ── Why the resolver cannot be asked after the fact ───────────────────────
-- It is tempting to skip the column and re-run `receipt_template_for` over the
-- existing receipts whenever the question comes up. That is circular: the
-- resolver reads the CURRENT mapping, so a design that was just re-mapped
-- would report the receipts that now resolve to it rather than the ones that
-- actually came off it — and the check meant to stop a re-map would be
-- computed FROM the re-map. The answer has to be recorded when it is true.
--
-- ── What the backfill can and cannot claim ────────────────────────────────
-- Receipts issued before this migration have no recorded answer and there is
-- no way to recover the real one — the mapping they were issued under is not
-- written down anywhere. They are backfilled with the resolver's answer TODAY,
-- which is a reconstruction, not a record. It is right for the overwhelmingly
-- common case (a school whose mapping has not changed since it collected) and
-- it is the conservative direction for the rule it feeds: it can only ever make
-- the lock fire where it might not have needed to, never let a re-map through
-- on a book that has taken money.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The column                                                              */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists template_id uuid references public.document_templates(id);

comment on column public.fee_receipts.template_id is
  'The receipt design this receipt was issued from, recorded by assign_receipt_no '
  'at insert. Null on receipts predating 0557 that no design resolves for. Read '
  'to decide whether a design''s mapping may still be re-addressed — see '
  'templateHasIssued.';

/*
  The index BEFORE the backfill, deliberately.

  A large UPDATE leaves deferred trigger events queued on the table, and
  CREATE INDEX then fails with 55006 ("cannot CREATE INDEX ... because it has
  pending trigger events") until the transaction ends. The fee allocation
  tables have already cost this once; the order is the whole fix.
*/
create index if not exists idx_fee_receipts_template
  on public.fee_receipts (template_id)
  where template_id is not null;


/* -------------------------------------------------------------------------- */
/* 2. The trigger records what it already worked out                          */
/* -------------------------------------------------------------------------- */

create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    new.receipt_no := public.next_fee_receipt_no(
      new.school_id, new.class_id, new.primary_fee_type_id);
  end if;

  /*
    Resolved separately from the number rather than returned alongside it.

    `next_fee_receipt_no` answers "which series", and a receipt can take its
    number from the school's default series while being issued from a design
    that names no series of its own — so the two answers are not the same
    answer and folding them together would record the wrong design for exactly
    the schools that have not split their numbering.

    Only when null, so a caller that already knows which design it printed
    from — a reprint written against the original — keeps its own answer.
  */
  if new.template_id is null then
    new.template_id := public.receipt_template_for(
      new.school_id, new.class_id, new.primary_fee_type_id);
  end if;

  return new;
end $$;


/* -------------------------------------------------------------------------- */
/* 3. The reconstruction                                                      */
/* -------------------------------------------------------------------------- */

update public.fee_receipts r
   set template_id = public.receipt_template_for(
         r.school_id, r.class_id, r.primary_fee_type_id)
 where r.template_id is null;


/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_sess   uuid;
  v_class  uuid;
  v_tpt    uuid;
  v_main   uuid;
  v_bus    uuid;
  v_got    uuid;
  v_rcpt   uuid;
  v_stu    uuid;
begin
  insert into public.schools (name, code) values ('ZZ 0557 probe', 'ZZ0557')
  returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0557', '2020-04-01', '2021-03-31') returning id into v_sess;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'X') returning id into v_class;
  insert into public.fee_types (school_id, name) values (v_school, 'Transport')
  returning id into v_tpt;

  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'A Main book', '<p>x</p>', true) returning id into v_main;
  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'B Bus book', '<p>x</p>', true) returning id into v_bus;
  insert into public.document_template_heads (school_id, template_id, fee_type_id)
  values (v_school, v_bus, v_tpt);

  -- `fee_receipts_target_check` wants a student or an enquiry on every row: a
  -- receipt is money taken FROM somebody, and the register has no line for a
  -- payment with no payer.
  insert into public.students (school_id, first_name, academic_session_id, class_id)
  values (v_school, 'Probe', v_sess, v_class) returning id into v_stu;

  -- A transport receipt records the transport book.
  insert into public.fee_receipts (school_id, student_id, class_id, primary_fee_type_id, amount)
  values (v_school, v_stu, v_class, v_tpt, 100)
  returning id, template_id into v_rcpt, v_got;

  if v_got is distinct from v_bus then
    raise exception '0557: a transport receipt did not record the transport book (got %)', v_got;
  end if;

  -- A receipt with no single head records the school-wide book, not the
  -- transport one — the same rule 0132 states for which design PRINTS it.
  insert into public.fee_receipts (school_id, student_id, class_id, primary_fee_type_id, amount)
  values (v_school, v_stu, v_class, null, 100)
  returning template_id into v_got;

  if v_got is distinct from v_main then
    raise exception '0557: a mixed receipt did not record the school-wide book (got %)', v_got;
  end if;

  -- And the recorded answer does NOT move when the mapping does. This is the
  -- whole point of the column: re-addressing the bus book must not rewrite the
  -- history of what was issued from it.
  delete from public.document_template_heads where template_id = v_bus;
  insert into public.document_template_classes (school_id, template_id, class_id)
  values (v_school, v_bus, v_class);

  select template_id into v_got from public.fee_receipts where id = v_rcpt;
  if v_got is distinct from v_bus then
    raise exception '0557: a re-mapped design rewrote the receipts already issued from it';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

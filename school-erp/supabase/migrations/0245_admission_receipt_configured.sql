-- =============================================================================
-- 0245 — the admission counter's receipt is the one the school designed.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- 0235 gave the admission counter a design kind of its own, a class mapping, a
-- fee mapping and a repeating row; 0237 pointed it at the application-fee
-- series and at the `admission_fees` grant. Everything a school needs to design
-- its counter receipt has existed since then.
--
-- Nothing printed it. The admission workspace rendered a hard-coded slip built
-- out of React, and `receiptMergeValues` — written for exactly this — was dead
-- code. A school could design a receipt, map it to every class and every fee,
-- press Print, and be handed a layout it had never seen, with nothing anywhere
-- saying why. That is the same failure `renderFeeReceipt` was fixed for on the
-- fees side, one module later.
--
-- ── Two things this adds ───────────────────────────────────────────────────
--
--   1. `fee_receipts.application_fee_id` — WHICH named fee was collected.
--
--      0233 made the application fee a named row rather than one anonymous
--      number, and 0235 let a design be mapped per fee. Neither is worth
--      anything if the receipt cannot say which fee it settled: the print path
--      could not choose between two designs, and the counter could not tell a
--      parent whether the ₹500 was the form or the prospectus. Nullable,
--      because every receipt written before today has no answer and inventing
--      one would be a guess recorded as a fact.
--
--   2. `admission_receipt_template_for(school, class, fee)` — which design.
--
--      `fee_document_template_for` (0062) already ranks by class for any kind,
--      but it knows nothing about the fee axis 0235 added, so a school with a
--      prospectus design and a form design would get whichever sorted first by
--      name. This is `receipt_template_for` (0132) with the second axis pointed
--      at `document_template_application_fees` instead of
--      `document_template_heads`, and the same weighting for the same reason:
--      naming the FEE is the more specific claim, because a school that prints
--      its prospectus receipt on different stationery means it for every class.
--
-- ── Why this one returns null loudly ───────────────────────────────────────
-- The fee receipt has a built-in layout to fall back on, and 0132 argued hard
-- for keeping it: a school taking its first payment has somebody at the counter
-- waiting for paper. The admission receipt is the opposite case and the
-- application enforces it. An applicant's receipt carries an enquiry number and
-- a class applied FOR; there is no correct generic layout, the money is taken
-- days apart from any enrolment, and a school that has not designed one has not
-- yet decided what it hands over. So null here means the collection is refused
-- rather than printed on a guess — see `collectApplicationFee`.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Which named application fee a receipt settled                           */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists application_fee_id uuid
    references public.application_fees(id) on delete set null;

comment on column public.fee_receipts.application_fee_id is
  'The named application fee (0233) this receipt settled. Null on every student '
  'fee receipt, and on admission receipts written before 0245 — those predate '
  'the counter being able to say which fee it took. Set null rather than '
  'cascaded when the fee is deleted: the money was received and the paper was '
  'issued, and neither stops being true because the master row was tidied away.';

create index if not exists idx_fee_receipts_application_fee
  on public.fee_receipts (application_fee_id)
  where application_fee_id is not null;

/* -------------------------------------------------------------------------- */
/* 2. Which design prints it                                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.admission_receipt_template_for(
  p_school_id      uuid,
  p_class_id       uuid,
  p_application_fee uuid default null
)
returns uuid language sql stable security definer set search_path = '' as $$
  select ranked.id
    from (
      select t.id,
             t.name,
             -- The fee is weighted above the class: "this is the prospectus
             -- receipt" is a claim about the paper, and holds whichever class
             -- the applicant is applying for.
             (case when has_class and p_class_id is not null
                        and exists (select 1 from public.document_template_classes m
                                     where m.template_id = t.id and m.class_id = p_class_id)
                   then 1 else 0 end)
           + (case when has_fee and p_application_fee is not null
                        and exists (select 1 from public.document_template_application_fees f
                                     where f.template_id = t.id
                                       and f.application_fee_id = p_application_fee)
                   then 2 else 0 end) as specificity,
             -- A design that names classes and does not name THIS one is out,
             -- and the same for fees. "Mapped elsewhere" is never a fallback —
             -- the mapping dialog's own words are "leave everything unticked to
             -- make this design available everywhere".
             (not has_class
               or (p_class_id is not null
                   and exists (select 1 from public.document_template_classes m
                                where m.template_id = t.id and m.class_id = p_class_id)))
             and
             (not has_fee
               or (p_application_fee is not null
                   and exists (select 1 from public.document_template_application_fees f
                                where f.template_id = t.id
                                  and f.application_fee_id = p_application_fee)))
             as eligible
        from public.document_templates t
        cross join lateral (
          select exists (select 1 from public.document_template_classes m
                          where m.template_id = t.id) as has_class,
                 exists (select 1 from public.document_template_application_fees f
                          where f.template_id = t.id) as has_fee
        ) maps
       where t.school_id = p_school_id
         and t.kind = 'admission_receipt'
         and t.is_active
         -- A design with no layout would pass the "is it configured" gate and
         -- then print an empty page, which is worse than refusing to collect.
         and length(btrim(t.html)) > 0
    ) ranked
   where ranked.eligible
   order by ranked.specificity desc, ranked.name
   limit 1
$$;

comment on function public.admission_receipt_template_for(uuid, uuid, uuid) is
  'Which admission fee receipt design applies to a class and a named '
  'application fee. fee+class (3) beats fee alone (2) beats class alone (1) '
  'beats an unmapped design (0); name breaks a tie. A design mapped to other '
  'classes or other fees is excluded, never a fallback. Null means the school '
  'has not designed one, and the application refuses to collect rather than '
  'printing a guess (0245).';

revoke all on function public.admission_receipt_template_for(uuid, uuid, uuid) from public, anon;
grant execute on function public.admission_receipt_template_for(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Backfill, but only where there is nothing to guess                      */
/* -------------------------------------------------------------------------- */

/*
 * Every admission receipt written before today names no fee, and a tab that
 * counts those as "paid nothing against this fee" contradicts itself on screen:
 * the summary says ₹0 outstanding while the collect dialog offers the whole
 * amount again.
 *
 * Where the applicant's class owes exactly ONE application fee, the receipt can
 * only have been for that fee. That is not a guess — there was no other thing
 * to pay — so it is filled in. Where the class owes two or more, it is left
 * null: a school charging a form fee and a prospectus has receipts that could
 * be either, and recording a coin-flip as a fact is worse than an honest gap.
 * Those show as unattributed, count toward the collected total, and the office
 * can reconcile them by eye.
 *
 * `array_agg(...)[1]` rather than `min()`: `min(uuid)` only exists from
 * PostgreSQL 14, and this file should not carry a version floor it does not
 * need.
 */
update public.fee_receipts r
   set application_fee_id = m.fee_id
  from (
    select r2.id                as receipt_id,
           (array_agg(f.id))[1] as fee_id,
           count(*)             as fee_count
      from public.fee_receipts r2
      join public.admission_enquiries e
        on e.id = r2.enquiry_id
      join public.classes c
        on c.academic_session_id = e.academic_session_id
       and c.name = e.class_applied
      join public.application_fees f
        on f.school_id = r2.school_id
       and f.academic_session_id = e.academic_session_id
       -- 0233's convention again: a fee mapped to no class is charged to all.
       and (
         not exists (select 1 from public.application_fee_classes am
                      where am.application_fee_id = f.id)
         or exists (select 1 from public.application_fee_classes am
                     where am.application_fee_id = f.id and am.class_id = c.id)
       )
     where r2.enquiry_id is not null
       and r2.application_fee_id is null
     group by r2.id
  ) m
 where r.id = m.receipt_id
   and m.fee_count = 1;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_nursery uuid;
  v_grade9  uuid;
  v_form    uuid;
  v_prosp   uuid;
  v_generic uuid;
  v_byclass uuid;
  v_byfee   uuid;
  v_got     uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0245', 'zzp0245')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active, admission_enabled)
    values (v_school, '2026-27', true, true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Nursery') returning id into v_nursery;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Grade 9') returning id into v_grade9;

  insert into public.application_fees (school_id, academic_session_id, name, amount)
    values (v_school, v_session, 'Form fee', 500) returning id into v_form;
  insert into public.application_fees (school_id, academic_session_id, name, amount)
    values (v_school, v_session, 'Prospectus', 250) returning id into v_prosp;

  -- ── Nothing designed: the gate is shut ──────────────────────────────────
  if public.admission_receipt_template_for(v_school, v_nursery, v_form) is not null then
    raise exception '0245: a school with no design was handed one';
  end if;

  -- ── An unmapped design serves everything ────────────────────────────────
  insert into public.document_templates (school_id, kind, name, html)
    values (v_school, 'admission_receipt', 'A generic', '<p>{{receipt_no}}</p>')
    returning id into v_generic;

  v_got := public.admission_receipt_template_for(v_school, v_nursery, v_form);
  if v_got is distinct from v_generic then
    raise exception '0245: the unmapped design did not serve an unmapped question';
  end if;

  -- ── An empty layout is not a design ─────────────────────────────────────
  update public.document_templates set html = '   ' where id = v_generic;
  if public.admission_receipt_template_for(v_school, v_nursery, v_form) is not null then
    raise exception '0245: a design with no layout passed the gate';
  end if;
  update public.document_templates set html = '<p>{{receipt_no}}</p>' where id = v_generic;

  -- ── Switched off is not a design either ─────────────────────────────────
  update public.document_templates set is_active = false where id = v_generic;
  if public.admission_receipt_template_for(v_school, v_nursery, v_form) is not null then
    raise exception '0245: a switched-off design was still offered';
  end if;
  update public.document_templates set is_active = true where id = v_generic;

  -- ── Class beats unmapped ────────────────────────────────────────────────
  insert into public.document_templates (school_id, kind, name, html)
    values (v_school, 'admission_receipt', 'B by class', '<p>{{receipt_no}}</p>')
    returning id into v_byclass;
  insert into public.document_template_classes (school_id, template_id, class_id)
    values (v_school, v_byclass, v_grade9);

  v_got := public.admission_receipt_template_for(v_school, v_grade9, v_form);
  if v_got is distinct from v_byclass then
    raise exception '0245: the class-mapped design lost to the unmapped one';
  end if;

  -- ...and is excluded, not preferred, for a class it does not name.
  v_got := public.admission_receipt_template_for(v_school, v_nursery, v_form);
  if v_got is distinct from v_generic then
    raise exception '0245: a design mapped to another class was used as a fallback';
  end if;

  -- ── Fee beats class ─────────────────────────────────────────────────────
  insert into public.document_templates (school_id, kind, name, html)
    values (v_school, 'admission_receipt', 'C by fee', '<p>{{receipt_no}}</p>')
    returning id into v_byfee;
  insert into public.document_template_application_fees
    (school_id, template_id, application_fee_id)
    values (v_school, v_byfee, v_prosp);

  v_got := public.admission_receipt_template_for(v_school, v_grade9, v_prosp);
  if v_got is distinct from v_byfee then
    raise exception '0245: naming the fee did not outrank naming the class';
  end if;

  -- ...and the fee-mapped design is out for the fee it does not name.
  v_got := public.admission_receipt_template_for(v_school, v_grade9, v_form);
  if v_got is distinct from v_byclass then
    raise exception '0245: a design mapped to another fee was used as a fallback';
  end if;

  -- ── The receipt can say which fee it settled ────────────────────────────
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_receipts'
       and column_name = 'application_fee_id'
  ) then
    raise exception '0245: fee_receipts cannot name the application fee it took';
  end if;

  raise notice '0245: the admission receipt design resolves by class and by fee.';
  -- `purge_school` rather than a plain delete: since 0126 a school carries a
  -- fee ledger no delete may touch, and 0128 made this the one supported way
  -- past it.
  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

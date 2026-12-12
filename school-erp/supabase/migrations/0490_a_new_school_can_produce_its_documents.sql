-- =============================================================================
-- 0490 — a new school can produce the documents it is asked for
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `seed_school_starter_templates()` gives a new school every design in
-- `template_library` marked `is_starter`. Nine document kinds live in that
-- library and only three were marked: a fee receipt, a report card, and the
-- transfer certificate 0485 added.
--
-- The other six were present, complete, and unreachable. A school provisioned
-- today could not raise a fee challan, issue either fee certificate, receipt an
-- application fee, print an identity card, or write a letter — and the refusal
-- is the same sentence every time, pointing at a screen the school has no
-- reason to think is empty:
--
--     No fee challan has been designed for this class yet.
--     Design one under Settings → Fees.
--
-- Measured 2026-09-19 by pressing the buttons on a real fee card: Challan and
-- Paid fee certificate both refused on a tenant minutes old.
--
-- ── Why one per kind, and which one ────────────────────────────────────────
-- A starter is the design a school gets before it has opinions, so it should be
-- the most ordinary member of its family, on the page size most of these
-- schools print on:
--
--   fee_challan            Three Copies (A4)      school, bank and parent copy
--   fee_due_certificate    Instalment Table (A4)  the one that itemises
--   fee_paid_certificate   Income Tax Claim (A4)  what the certificate is for
--   admission_receipt      Counter Receipt        the only one there is
--   id_card                Portrait, Minimal      the least opinionated
--   letter                 Write Your Own         a letterhead, not a letter
--
-- `letter` gets the blank letterhead rather than the bonafide or character
-- certificate on purpose: the three are alternatives a school chooses between,
-- and picking one for them would put words in its mouth. The letterhead is the
-- thing all three are built on.
--
-- The US Letter variants stay unmarked: this product's schools are in India.
--
-- ── `id_card` has a row called "dummy" ─────────────────────────────────────
-- 30,751 bytes, no design, not marked here — see `demo-document-templates`. It
-- is left alone rather than tidied away, because deleting somebody else's row
-- is not this migration's business.
-- =============================================================================

update public.template_library
   set is_starter = true, updated_at = now()
 where is_active
   and not is_starter
   and (kind, name) in (
     ('fee_challan',          'Fee Challan — Three Copies (A4)'),
     ('fee_due_certificate',  'Fee Due Certificate — Instalment Table (A4)'),
     ('fee_paid_certificate', 'Paid Fee Certificate — Income Tax Claim (A4)'),
     ('admission_receipt',    'Counter Receipt — Classic'),
     ('id_card',              'Identity Card — Portrait, Minimal'),
     ('letter',               'School Letterhead — Write Your Own')
   );


/* -------------------------------------------------------------------------- */
/* Give them to the schools that were provisioned without them                */
/* -------------------------------------------------------------------------- */

do $$
declare r record; v_added integer; v_total integer := 0;
begin
  for r in select id, code from public.schools loop
    v_added := public.seed_school_starter_templates(r.id);
    v_total := v_total + coalesce(v_added, 0);
  end loop;
  raise notice '0490: % starter design(s) added across existing schools', v_total;
end $$;


/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_missing text[];
  v_empty   text[];
begin
  insert into public.schools (name, code) values ('zz-probe-0490', 'ZZ0490')
  returning id into v_school;

  /*
   * Every kind the library can serve, a school must now have.
   *
   * Read from the library rather than listed, so a kind added later without a
   * starter fails here instead of at a counter.
   */
  select array_agg(distinct l.kind order by l.kind) into v_missing
    from public.template_library l
   where l.is_active
     and not exists (
       select 1 from public.document_templates d
        where d.school_id = v_school and d.kind = l.kind);

  if v_missing is not null then
    raise exception '0490: a new school still cannot produce: %', v_missing;
  end if;

  /*
   * And present is not the same as printable. A row with empty `html` satisfies
   * every picker and is refused by every print path — which is worse than
   * having none, because the school is told it has one.
   */
  select array_agg(d.kind order by d.kind) into v_empty
    from public.document_templates d
   where d.school_id = v_school and coalesce(length(d.html), 0) < 500;

  if v_empty is not null then
    raise exception '0490: seeded with too little HTML to print: %', v_empty;
  end if;

  perform public.purge_school(v_school);

  raise notice '0490 ok — a new school can raise a challan, certify a fee, receipt an application, print a card and write a letter';
end $$;

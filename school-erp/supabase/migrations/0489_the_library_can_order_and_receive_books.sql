-- =============================================================================
-- 0489 — the library can order books, receive them, and charge a fine
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `next_series_no` gets a document's number from `number_series` when a school
-- has configured one, and from the built-in `number_series_defaults` when it
-- has not. A doc type in neither raises:
--
--     Unknown numbering series: library_purchase_request
--
-- Four library doc types were in neither, so four flows refused at their very
-- first step, in every school, for every role:
--
--     library_purchase_request   raising a request to buy books
--     library_purchase_order     turning that into an order
--     library_purchase_grn       receiving the books against it
--
-- Measured 2026-09-18: `createLibraryPurchaseRequest` is refused before it
-- writes anything, so the procurement chain cannot start. Only one school in
-- this database has ANY `number_series` row (DEMO has two), which is why no
-- configured series was masking it anywhere.
--
-- ── Why defaults and not a seed ────────────────────────────────────────────
-- `number_series_defaults` is the shape a school gets before it configures
-- anything, and it is a function rather than a table precisely so a new doc
-- type needs no per-school backfill. Adding rows here fixes every existing
-- tenant and every future one at once, and a school that later configures its
-- own prefix still overrides it — `next_series_no` reads `number_series` first
-- and only falls through to this when there is no row.
--
-- ── The prefixes ───────────────────────────────────────────────────────────
-- `LIB-PR-`, `LIB-PO-`, `LIB-GRN-`, following the `LIB-TXN-` and `LIB-SV-`
-- already in the list, five digits each.
--
-- The names are the ones the functions actually ask for, which is not a detail:
-- the first version of this migration guessed `library_grn`, the RPC asks for
-- `library_purchase_grn`, and the goods-receipt step went on failing with the
-- same message while the migration reported success. The check below is an
-- AUDIT rather than a list precisely so that cannot happen again.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.number_series_defaults(p_doc_type text)
 RETURNS TABLE(prefix text, suffix text, padding integer, start_number integer, scope text, reset_period text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',                   'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',               'APP',            '', 4, 1, 'school',         'never'),
      ('admission',                 'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',                   'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',                   'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',                    'RF',             '', 4, 1, 'school',         'never'),
      ('cancellation',              'CAN',            '', 4, 1, 'school',         'never'),
      ('reconciliation',            'RECO',           '', 4, 1, 'school',         'never'),
      -- New in 0283. `WAL` rather than `W` or `WD`: it is read aloud over a
      -- telephone by a parent asking what happened to their advance.
      ('wallet_deposit',            'WAL',            '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- The two 0282 restored. DO NOT DROP THESE when widening this list.
      ('fee_paid_certificate',      'PFC',            '', 4, 1, 'school',         'never'),
      ('fee_due_certificate',       'FDC',            '', 4, 1, 'school',         'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never'),
      -- New in 0489. The library's procurement chain and its fines asked for
      -- numbers that this list did not know, so `next_series_no` raised
      -- "Unknown numbering series" and the whole chain refused at its first
      -- step, in every school. Prefixes follow the LIB- family already here.
      ('library_purchase_request',  'LIB-PR-',        '', 5, 1, 'school',         'never'),
      ('library_purchase_order',    'LIB-PO-',        '', 5, 1, 'school',         'never'),
      ('library_purchase_grn',      'LIB-GRN-',       '', 5, 1, 'school',         'never'),
      ('application_fee',           'APF-{session}-', '', 4, 1, 'school',         'yearly')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$function$;


/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing text[];
  v_prefix  text;
  v_school  uuid;
  v_no      text;
begin
  /*
   * Every doc type ANY function asks for must have a default.
   *
   * Read out of the function bodies rather than listed here, so a doc type
   * added by a later migration and forgotten here fails on the day it is
   * added. Listing them by hand is what let `library_purchase_grn` sit
   * missing while a list of guesses passed.
   */
  select array_agg(distinct a.doc_type) into v_missing
    from (
      select (regexp_matches(p.prosrc, 'next_series_no\s*\(\s*[^,]+,\s*''([a-z_]+)''', 'g'))[1] as doc_type
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public'
    ) a
   where (select d.prefix from public.number_series_defaults(a.doc_type) d) is null;

  if v_missing is not null then
    raise exception
      '0489: % doc type(s) are asked for by a function and unknown to the numbering defaults: %',
      cardinality(v_missing), v_missing;
  end if;

  -- The ones that were already there must not have moved.
  select d.prefix into v_prefix from public.number_series_defaults('receipt') d;
  if v_prefix is distinct from 'RCP' then
    raise exception '0489: the receipt prefix changed to % — this migration should add, not edit', v_prefix;
  end if;

  -- And a number must actually come out, on a school with nothing configured.
  insert into public.schools (name, code) values ('zz-probe-0489', 'ZZ0489')
  returning id into v_school;

  /* The two-argument overload; the long one takes template/class/fee ids this
     document has none of. */
  v_no := public.next_series_no(v_school, 'library_purchase_request');
  if v_no is null or v_no not like 'LIB-PR-%' then
    raise exception '0489: next_series_no answered % for a library purchase request', coalesce(v_no, '(null)');
  end if;

  v_no := public.next_series_no(v_school, 'library_purchase_grn');
  if v_no is null or v_no not like 'LIB-GRN-%' then
    raise exception '0489: next_series_no answered % for a goods receipt', coalesce(v_no, '(null)');
  end if;

  perform public.purge_school(v_school);

  raise notice '0489 ok — the library procurement chain and its fines can be numbered';
end $$;

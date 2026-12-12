-- =============================================================================
-- 0236 — the two fee certificates get their default shape back.
--
-- 0233 rebuilt `number_series_defaults()` to add the admission counter's own
-- receipt book, and in retyping the list it dropped two rows that 0093 had put
-- there: `fee_paid_certificate` and `fee_due_certificate`.
--
-- The CHECK constraint in the same migration still admits both, so nothing
-- refused a saved series and no screen looked wrong. What broke is one step
-- further in: `next_series_no` raises `Unknown numbering series: %` for a
-- doc_type the defaults table cannot answer for, so a school with no series row
-- of its own — which is every school that has not opened the numbering screen —
-- could not issue a paid or due fee certificate at all. The failure is at the
-- moment a parent is standing at the counter asking for the statement they need
-- for a tax return, and it says nothing a school could act on.
--
-- ── Why this is a new migration and not an edit to 0233 ────────────────────
-- 0233 has run. A file that has already been applied is a record of what
-- happened, and editing it fixes nobody's database — least of all the one this
-- was found on.
--
-- The whole list is restated rather than patched, because `number_series_defaults`
-- is a VALUES table inside one function body: there is no way to add two rows
-- to it except to write the function again, and a version that says "and also
-- these two" somewhere else would be a second place to look the next time
-- somebody retypes it.
--
-- The values are 0093's, unchanged: PFC0001 and FDC0001, four digits, counted
-- for the school, never restarting.
-- =============================================================================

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
      -- The two 0233 lost. 0093's values exactly — a school mid-register must
      -- not find its certificates suddenly numbered differently.
      ('fee_paid_certificate',      'PFC',            '', 4, 1, 'school',         'never'),
      ('fee_due_certificate',       'FDC',            '', 4, 1, 'school',         'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never'),
      ('application_fee',           'APF-{session}-', '', 4, 1, 'school',         'yearly')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

comment on function public.number_series_defaults(text) is
  'The built-in shape of every numbered document, for a school that has not '
  'configured its own. Must answer for every doc_type the CHECK on '
  'number_series admits — a type the CHECK allows and this does not is a '
  'document that cannot be issued at all. See 0236.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Not "the two rows are back" but the RULE that was broken: every doc_type    */
/* the constraint admits has a default. Written this way so the next person to */
/* retype the list is caught by their own migration rather than by a parent at */
/* the counter.                                                               */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_missing text[];
begin
  select array_agg(t.doc_type order by t.doc_type) into v_missing
    from (
      -- Every value the CHECK on number_series.doc_type admits, read out of the
      -- constraint itself rather than listed here a third time. The definition
      -- renders as ARRAY['enquiry'::text, ...], so the quoted literals are
      -- pulled out one by one rather than the brackets being parsed.
      select (regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''::text', 'g'))[1]
               as doc_type
        from pg_constraint c
       where c.conrelid = 'public.number_series'::regclass
         and c.conname = 'number_series_doc_type_check'
    ) t
   where not exists (select 1 from public.number_series_defaults(t.doc_type));

  if v_missing is not null then
    raise exception '0236: these numbered documents have no default shape: %',
      array_to_string(v_missing, ', ');
  end if;

  raise notice '0236: every numbered document has a default shape again';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0282 — the two fee certificates get their default shape back. Again.
--
-- 0236 restored `fee_paid_certificate` and `fee_due_certificate` to
-- `number_series_defaults()` after 0233 lost them while retyping the list. 0276
-- retyped the list again to add the cancellation series, and lost the same two
-- rows a second time; 0279 copied 0276's list to add `reconciliation` and
-- carried the omission forward. So the live function has been unable to answer
-- for either certificate since 0276.
--
-- The symptom is exactly what 0236 described, because it is the same fault:
-- `next_series_no` raises `Unknown numbering series: %` for a doc_type the
-- defaults table cannot answer for, so a school with no series row of its own —
-- which is every school that has not opened the numbering screen — cannot issue
-- a paid or due fee certificate at all. `issue_fee_certificate_no` takes the
-- number and writes the register row in one transaction, so the refusal costs
-- nothing except the certificate; it just cannot ever be produced.
--
-- Found from the application side: /fees/certificates issues a class at a time
-- now, and a run of five students came back five identical refusals.
--
-- ── Why the same fix twice rather than a different one ─────────────────────
-- The list is a VALUES table inside one function body, so there is no way to
-- add a row to it except to write the function out again — and each rewrite is
-- a fresh chance to drop something. What actually prevents the third occurrence
-- is not this list but the check at the bottom, which 0236 wrote and which this
-- restates: every doc_type the CHECK on `number_series` admits must have a
-- default. Run inside the migration that changes the list, it fails the author
-- rather than the counter.
--
-- The values are 0093's, unchanged: PFC0001 and FDC0001, four digits, counted
-- for the school, never restarting. A school mid-register must not find its
-- certificates suddenly numbered differently.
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
      ('cancellation',              'CAN',            '', 4, 1, 'school',         'never'),
      ('reconciliation',            'RECO',           '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- The two, restored. See the header: this is the third time they have
      -- had to be written down and the second time they have gone missing.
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

revoke all on function public.number_series_defaults(text) from public, anon;
grant execute on function public.number_series_defaults(text) to authenticated;

comment on function public.number_series_defaults(text) is
  'The built-in shape of every numbered document, for a school that has not '
  'configured its own. Must answer for every doc_type the CHECK on '
  'number_series admits — a type the CHECK allows and this does not is a '
  'document that cannot be issued at all. Rewriting this list has now lost the '
  'fee certificates twice; run the check from 0236/0282 in any migration that '
  'touches it.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* 0236's check, restated: not "the two rows are back" but the rule that was   */
/* broken — every doc_type the constraint admits has a default. It works; it   */
/* was simply never run again, because the two migrations that retyped the     */
/* list did not carry it.                                                      */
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
    raise exception '0282: these numbered documents have no default shape: %',
      array_to_string(v_missing, ', ');
  end if;

  raise notice '0282: every numbered document has a default shape again';
end $$;

notify pgrst, 'reload schema';

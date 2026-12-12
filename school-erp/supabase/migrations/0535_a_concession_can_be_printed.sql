/*
 * 0535 — a concession can be printed.
 *
 * ── What was missing ────────────────────────────────────────────────────────
 * The fee module's whole printable vocabulary was seventeen tokens under
 * `Fee-Receipt-Details`, and not one of them said what a family was ALLOWED.
 * A school that gives a staff ward 50% off could design a bank challan, a fee
 * due certificate and a paid fee certificate, and none of the three could state
 * the discount — so the concession existed in the arithmetic, in the fee card
 * and in the approval trail, and vanished at the moment the family was handed a
 * piece of paper.
 *
 * What a parent then holds is a slip for ₹6,000 against a price list that says
 * ₹12,000, with nothing on it to explain the difference. Every one of those is
 * a phone call to the office, and the office has no document to point at.
 *
 * ── The six words ───────────────────────────────────────────────────────────
 * A group of their own rather than more `Fee-Receipt-Details` rows: the panel
 * folds by category, and a designer laying out a discount block is looking for
 * one heading, not for six entries scattered through a list of seventeen.
 *
 *   total_gross         what was charged before the concession
 *   total_concession    what the concession took off
 *   total_net           what is left — gross minus concession
 *   concession_percent  the same reduction as a percentage
 *   concession_names    the school's own names for the schemes that counted
 *   concession_count    how many of them there were
 *
 * ── The scope each one carries ──────────────────────────────────────────────
 * Deliberately NOT the same on every document, and the print paths say so:
 *
 *   · On a CHALLAN the three figures describe the slip — summed from the lines
 *     being demanded, so `total_gross - total_concession` is the amount stamped
 *     on it. The year's concession beside one instalment's demand would be two
 *     numbers that do not subtract.
 *   · On both CERTIFICATES they describe the YEAR, which is the scope
 *     `total_charged` already carries on the same document.
 *
 * ── What is NOT here, and why ───────────────────────────────────────────────
 * The fee RECEIPT. Nothing on a `fee_receipts` row records a concession — the
 * figure lives on the fee card, which is computed live from today's prices,
 * approvals and rules. Answering these tokens on a receipt would mean loading a
 * card per receipt (a bulk stack is two hundred of them, printed while a clerk
 * waits) and would mean a reprint in March stating a concession the April
 * original did not. A receipt acknowledges money that arrived; the challan that
 * demanded it is the document that explains the price.
 *
 * ── Per-line tokens are not in this table ───────────────────────────────────
 * `{{line_gross}}` and `{{line_concession}}` are the repeating row's, and the
 * row vocabulary is the engine's rather than the school's — `LINE_FIELDS_BY_KIND`
 * in `features/templates/merge.ts`. They are listed there, per document kind,
 * for the reason that file gives: a row token offered on a document that cannot
 * fill it is discovered by a parent rather than by the designer.
 */

create or replace function public.seed_fee_concession_tokens(p_school_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Fee-Concession', 'Before Concession',  'total_gross',        'total_gross',        320),
    (p_school_id, 'Fee-Concession', 'Concession Given',   'total_concession',   'total_concession',   321),
    (p_school_id, 'Fee-Concession', 'After Concession',   'total_net',          'total_net',          322),
    (p_school_id, 'Fee-Concession', 'Concession %',       'concession_percent', 'concession_percent', 323),
    (p_school_id, 'Fee-Concession', 'Concession Name(s)', 'concession_names',   'concession_names',   324),
    (p_school_id, 'Fee-Concession', 'How Many Concessions', 'concession_count', 'concession_count',   325)
  on conflict (school_id, token) do nothing;
$$;

/*
  Folded into the one entry point, the pattern 0364 set.

  `seed_template_merge_fields` holds 0363's list verbatim and is left alone on
  purpose: re-stating three hundred rows to append six is how a transcription
  error gets into the vocabulary every school reads.
*/
create or replace function public.on_school_created_tokens()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.seed_template_merge_fields(new.id);
  perform public.seed_template_merge_fields_extra(new.id);
  perform public.seed_fee_concession_tokens(new.id);
  perform public.seed_signatory_tokens(new.id);
  return new;
end $$;

/* Everybody who already exists. */
do $$
declare
  v_school uuid;
  v_before int;
begin
  select count(*) into v_before from public.template_merge_fields;

  for v_school in select id from public.schools loop
    perform public.seed_fee_concession_tokens(v_school);
  end loop;

  raise notice 'Merge fields: % -> %. Vocabulary sizes now: %',
    v_before,
    (select count(*) from public.template_merge_fields),
    (select string_agg(distinct n::text, ', ')
       from (select count(*) n from public.template_merge_fields group by school_id) x);
end $$;

/*
  The one thing this migration can check about itself: every school now holds
  all six, and no school holds a partial set.
*/
do $$
declare
  v_short int;
begin
  select count(*) into v_short
  from public.schools s
  where (
    select count(*) from public.template_merge_fields m
    where m.school_id = s.id
      and m.token in ('total_gross', 'total_concession', 'total_net',
                      'concession_percent', 'concession_names', 'concession_count')
  ) <> 6;

  if v_short > 0 then
    raise exception 'Fee concession tokens: % school(s) did not get all six.', v_short;
  end if;

  raise notice 'Fee concession tokens: every school holds all six.';
end $$;

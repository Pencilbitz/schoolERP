/*
 * 0536 — the fine, and where the family stands.
 *
 * ── What was missing ────────────────────────────────────────────────────────
 * 0535 gave the fee documents a concession. They still could not say the two
 * things a family asks about most often at the window: what the lateness cost,
 * and what is left to pay.
 *
 * Both figures exist — `card.lateFee`, `card.overdueAmount`, and the balance
 * summed from the open lines — and every fee document loads the card that holds
 * them. Nothing printed them, so a reminder letter had to be written by hand and
 * a "no dues" certificate could state a total and not a balance.
 *
 *   total_fine       the penalty
 *   total_overdue    the amount that ran late, which is why there is one
 *   overdue_count    on how many instalments
 *   total_balance    what is still open across the whole bill
 *   total_charged    the year's bill, tax included    — see below
 *   total_paid       received against it              — see below
 *
 * Plus `{{line_fine}}` on the repeating row, which lives in
 * `LINE_FIELDS_BY_KIND` rather than in this table for the reason 0535 gives.
 *
 * ── Why `total_charged` and `total_paid` are here at all ────────────────────
 * They are not new. Both have printed on the two fee certificates since those
 * were written — and neither was ever a row in `template_merge_fields`, so
 * neither has ever appeared in the designer's keyword panel. A token that works
 * and cannot be found is a token nobody uses: the only way to learn about them
 * was to read `certificate-print.ts`.
 *
 * Registering them costs nothing (`on conflict do nothing`, and the print paths
 * already answer them), and 0536 also answers them on the CHALLAN, so a design
 * carrying `{{total_paid}}` is now true on all three fee documents rather than
 * on two of them.
 *
 * ── `total_balance` is NOT `total_due` ──────────────────────────────────────
 * `total_due` — which stays exactly as it is, unregistered, so no certificate
 * already in use changes what it prints — is the demand less the receipts.
 * `total_balance` is summed from the card's open lines, so it also nets off
 * what the school WAIVED. On a family with a write-off the two disagree, and
 * the balance is the one the student's own fee card shows.
 *
 * `total_due` overstating a written-off balance is a fault worth fixing on its
 * own terms, with the school told what changes on its documents. It is not
 * fixed quietly here.
 *
 * ── A fine means two different things, and both are right ───────────────────
 * On a CERTIFICATE `total_fine` is the live figure: computed from today's date,
 * larger tomorrow. That suits a document that is dated and describes a moment.
 *
 * On a CHALLAN it is the FROZEN penalty carried forward from a closed year, and
 * nothing else. A challan deliberately demands no growing fine — a slip printed
 * on Monday and paid on Friday would collect the wrong figure and leave the line
 * open — so printing the live one would put a number on a bank slip that the
 * slip's own total does not contain, and the bank collects the total.
 *
 * The same scope rule 0535 set for the concession tokens, and for the same
 * reason: each document is true of itself.
 */

create or replace function public.seed_fee_balance_tokens(p_school_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Fee-Fine',    'Late Fee',              'total_fine',     'total_fine',     330),
    (p_school_id, 'Fee-Fine',    'Overdue Amount',        'total_overdue',  'total_overdue',  331),
    (p_school_id, 'Fee-Fine',    'Overdue Instalments',   'overdue_count',  'overdue_count',  332),
    (p_school_id, 'Fee-Balance', 'Charged (Year)',        'total_charged',  'total_charged',  340),
    (p_school_id, 'Fee-Balance', 'Received',              'total_paid',     'total_paid',     341),
    (p_school_id, 'Fee-Balance', 'Balance Still Open',    'total_balance',  'total_balance',  342)
  on conflict (school_id, token) do nothing;
$$;

/* Folded into the one entry point, the pattern 0364 set and 0535 followed. */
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
  perform public.seed_fee_balance_tokens(new.id);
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
    perform public.seed_fee_balance_tokens(v_school);
  end loop;

  raise notice 'Merge fields: % -> %. Vocabulary sizes now: %',
    v_before,
    (select count(*) from public.template_merge_fields),
    (select string_agg(distinct n::text, ', ')
       from (select count(*) n from public.template_merge_fields group by school_id) x);
end $$;

do $$
declare
  v_short int;
begin
  select count(*) into v_short
  from public.schools s
  where (
    select count(*) from public.template_merge_fields m
    where m.school_id = s.id
      and m.token in ('total_fine', 'total_overdue', 'overdue_count',
                      'total_charged', 'total_paid', 'total_balance')
  ) <> 6;

  if v_short > 0 then
    raise exception 'Fee fine/balance tokens: % school(s) did not get all six.', v_short;
  end if;

  raise notice 'Fee fine/balance tokens: every school holds all six.';
end $$;

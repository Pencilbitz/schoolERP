/*
 * 0537 — a balance is what the fee card shows.
 *
 * ── The label 0536 got wrong ────────────────────────────────────────────────
 * 0536 registered `total_balance` as "Balance Still Open", which described the
 * arithmetic it shipped with: the sum of the card's open instalments. That is a
 * real figure and it is not the balance.
 *
 * This module already settled the vocabulary, on `DuesRow.openLines`:
 *
 *     "What is this family's balance" is `outstanding`.
 *     "What can be settled at the counter" is `openLines`.
 *     Both are true and they answer different questions.
 *
 * A family who paid ₹15,000 towards nothing in particular and has a ₹1,200
 * charge still open is ₹13,800 IN CREDIT and ₹1,200 COLLECTABLE, at the same
 * time. A token called Balance has to be the first of those — it is the figure
 * on the student's own fee card, and a certificate that disagreed with the
 * office screen would be settled in the office's favour by whoever has the
 * paper.
 *
 * So `total_balance` is now `payable - received - waived`, floored, and only
 * the label moves here. The second figure needs no token: it is what a due
 * certificate's line table adds up to and what its `{{total_amount}}` already
 * prints.
 *
 * ── The fault fixed alongside it, in code ───────────────────────────────────
 * `{{total_due}}` — which has printed on both fee certificates since they were
 * written, and is not a row in this table — was `payable - received`, with no
 * `- waived`. It counted money the school had agreed not to collect as still
 * owing. A family with a ₹1,500 waiver approved against an ₹18,750 bill and
 * ₹6,500 paid was handed a certificate demanding ₹12,250 while holding a letter
 * forgiving ₹1,500 of it; the office screen said ₹10,750, having subtracted the
 * waiver since 2026-09-19. The certificate never caught up.
 *
 * It now resolves through the same `openBalance` as `total_balance`, so the two
 * are one figure under two names and cannot drift again. Nothing is renamed and
 * no design has to change: a certificate already carrying `{{total_due}}` simply
 * starts printing the number the fee card has been showing all along.
 *
 * ── What changes on paper ───────────────────────────────────────────────────
 * Only for a student with an APPROVED waiver, and only downwards. Every other
 * family's certificate prints exactly what it printed yesterday.
 */

update public.template_merge_fields
   set label = 'Balance'
 where token = 'total_balance'
   and label = 'Balance Still Open';

/* And the same wording for a school created from here on. */
create or replace function public.seed_fee_balance_tokens(p_school_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Fee-Fine',    'Late Fee',            'total_fine',    'total_fine',    330),
    (p_school_id, 'Fee-Fine',    'Overdue Amount',      'total_overdue', 'total_overdue', 331),
    (p_school_id, 'Fee-Fine',    'Overdue Instalments', 'overdue_count', 'overdue_count', 332),
    (p_school_id, 'Fee-Balance', 'Charged (Year)',      'total_charged', 'total_charged', 340),
    (p_school_id, 'Fee-Balance', 'Received',            'total_paid',    'total_paid',    341),
    (p_school_id, 'Fee-Balance', 'Balance',             'total_balance', 'total_balance', 342)
  on conflict (school_id, token) do nothing;
$$;

do $$
declare v_wrong int;
begin
  select count(*) into v_wrong
    from public.template_merge_fields
   where token = 'total_balance' and label <> 'Balance';

  if v_wrong > 0 then
    raise exception 'total_balance still labelled otherwise in % school(s).', v_wrong;
  end if;

  raise notice 'total_balance reads "Balance" in every school.';
end $$;

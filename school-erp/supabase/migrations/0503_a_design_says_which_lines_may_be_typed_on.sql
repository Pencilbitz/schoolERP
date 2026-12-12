-- =============================================================================
-- 0503 — a design says which of its lines may be typed on
--
-- ── What the preview did, and why it was not enough ─────────────────────────
-- Since 0083 the rule has been: any `{{token}}` the record cannot answer
-- becomes a box on the preview for somebody to type into. One rule, applied to
-- every blank on every document, decided by nothing except whether a column
-- happened to be empty.
--
-- That is right for the lines it was written for — conduct on a transfer
-- certificate, the purpose a bonafide is issued for — and wrong in two
-- directions everywhere else:
--
--   * A blank that should STAY blank still grew a box. An admission form with
--     a Mother's occupation nobody recorded invited a clerk to invent one at
--     the counter, onto a document the family keeps. The school had no way to
--     say "print this empty".
--
--   * A line the record HAS answered could never be amended for one printing.
--     A category recorded as General that the family has since produced a
--     certificate for is corrected on the record — correctly — but the form
--     being handed over this minute cannot say so, and the clerk reaches for a
--     pen.
--
-- ── The rule ────────────────────────────────────────────────────────────────
-- The design decides, per field, one of three things:
--
--   never    print what the record says and nothing else. No box, even blank.
--   blank    a box only where the record has nothing. The rule since 0083.
--   always   a box even where the record HAS a value, pre-filled with it, so
--            it can be amended for this printing only.
--
-- ── Why the column is sparse ────────────────────────────────────────────────
-- `blank` is not stored. An absent entry means it, so every design in the
-- estate — none of which has ever been asked this question — keeps exactly the
-- behaviour it has today, and a school's answer is only ever recorded where it
-- differs from the one the product already gave.
--
-- ── What this does NOT do ───────────────────────────────────────────────────
-- It does not let a printed document write to a record. An `always` answer is
-- filed against the document, in `admission_form_answers` and its siblings,
-- exactly as a `blank` answer has been since 0255. The register, the receipt
-- and the child's file go on saying what the record says — which is the whole
-- reason amending one piece of paper is a safe thing to allow.
-- =============================================================================

alter table public.document_templates
  add column if not exists fill_rules jsonb not null default '{}'::jsonb;

comment on column public.document_templates.fill_rules is
  'Merge token -> ''never'' | ''always''. Absent means ''blank'': a box only '
  'where the record has nothing, which is the behaviour every design had '
  'before 0503. See the migration for why the map is sparse.';

/*
 * The shape, enforced in the database.
 *
 * An object, whose every value is one of the two words that are not the
 * default and whose every key is a token the merge engine could match
 * (`[a-z][a-z0-9_]*`, the pattern `renderTemplate` substitutes on). Enforced
 * here rather than only in the action because this column decides whether a
 * clerk may overwrite what the record says on a printed document — a junk
 * value arriving through any other door must not be able to make that decision
 * quietly.
 *
 * ── Why a function and not the expression inline ───────────────────────────
 * A CHECK may not contain a subquery — `cannot use subquery in check
 * constraint`, 0A000 — and walking a jsonb object's entries is a subquery
 * however it is spelt. An IMMUTABLE function is the sanctioned way round it:
 * the planner can fold it, and the constraint still runs on every write.
 *
 * `not valid` is deliberately NOT used: the column is new and every row holds
 * the default, so there is nothing to grandfather.
 */
create or replace function public.fill_rules_valid(p_rules jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $$
  select jsonb_typeof(p_rules) = 'object'
     and not exists (
       select 1
       from jsonb_each_text(p_rules) as entry(token, rule)
       where rule not in ('never', 'always')
          or token !~ '^[a-z][a-z0-9_]*$'
     );
$$;

alter table public.document_templates
  drop constraint if exists document_templates_fill_rules_shape;

alter table public.document_templates
  add constraint document_templates_fill_rules_shape
  check (public.fill_rules_valid(fill_rules));

do $$
declare v_id uuid;
begin
  /*
   * Self-verification, on a row that is thrown away.
   *
   * A check constraint that accepts everything is the failure this block
   * exists to catch, and it cannot be caught by reading the SQL — `not exists`
   * over an empty `jsonb_each_text` is true, so a malformed map that does not
   * parse the way it looks would pass silently for every design in the estate.
   */
  select id into v_id from public.document_templates limit 1;
  if v_id is null then
    raise notice '0503: no designs to verify against — constraint unexercised.';
    return;
  end if;

  begin
    update public.document_templates set fill_rules = '{"conduct":"sometimes"}'::jsonb where id = v_id;
    raise exception '0503: the shape constraint accepted an unknown rule.';
  exception when check_violation then
    raise notice '0503: an unknown rule is refused.';
  end;

  begin
    update public.document_templates set fill_rules = '["conduct"]'::jsonb where id = v_id;
    raise exception '0503: the shape constraint accepted a non-object.';
  exception when check_violation then
    raise notice '0503: a non-object is refused.';
  end;

  update public.document_templates set fill_rules = '{"conduct":"always"}'::jsonb where id = v_id;
  raise notice '0503: a real rule is accepted.';
  update public.document_templates set fill_rules = '{}'::jsonb where id = v_id;
end $$;

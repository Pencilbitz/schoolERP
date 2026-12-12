/* ==========================================================================
   0270 — Tax on fees: a school-wide rule, and the heads that escape it
   ==========================================================================

   ── What was missing ────────────────────────────────────────────────────
   `fee_settings.tax` has existed since 0006 and nothing has ever written a
   usable shape into it or read it back. The settings hub carried a "Tax
   Settings" tile pointing at nothing, and the Global tab listed "Tax on fee
   heads" under what this product does not do, with the reason: it changes
   dues arithmetic per head.

   That reason is the design. A single school-wide percentage applied to
   everything is not how a school is taxed. Tuition is exempt almost
   everywhere; transport, hostel and the uniform shop are not. So the rate
   lives in two places and this migration builds the second one.

   ── The two places ──────────────────────────────────────────────────────
   `fee_settings.tax` — the school's rule, as jsonb:

     { enabled, label, percent, basis, split, registration, apply_to_fines }

   Left as jsonb rather than promoted to columns because it is one row per
   school read on every fee screen, it is already fetched alongside `options`
   for the collection rules, and `tax-policy.ts` parses it defensively the way
   `collection-rules.ts` parses its neighbour — a half-written row must still
   produce a usable rule rather than stop the counter.

   `fee_types.tax_mode` / `tax_percent` — what THIS head does about it. Three
   answers, and the default is the one every existing head is already in:

     default  follow the school's rate
     exempt   charge nothing, whatever the school's rate is
     custom   this head's own rate, named on the head

   ── Why `exempt` is not just `tax_percent = 0` ──────────────────────────
   Because they are different statements and only one of them survives the
   school changing its mind. A head marked exempt stays exempt when the school
   moves from 5% to 12%; a head sitting at a custom 0% is a head somebody has
   to remember to leave alone. An auditor asking "why is tuition untaxed"
   should find the answer on the head, not infer it from a zero.

   ── Why nothing changes today ───────────────────────────────────────────
   `enabled` defaults false and every head defaults to `default`, so a school
   that never opens the screen bills exactly what it billed yesterday. Turning
   it on under the `exclusive` basis raises what families owe, which is why the
   screen says so in those words before it is saved.
   ========================================================================== */

/* -------------------------------------------------------------------------- */
/* 1. What a head does about tax                                              */
/* -------------------------------------------------------------------------- */
alter table public.fee_types
  add column if not exists tax_mode text not null default 'default',
  add column if not exists tax_percent numeric(5, 2);

alter table public.fee_types
  drop constraint if exists fee_types_tax_mode_is_known;

alter table public.fee_types
  add constraint fee_types_tax_mode_is_known
  check (tax_mode in ('default', 'exempt', 'custom'));

alter table public.fee_types
  drop constraint if exists fee_types_tax_percent_is_a_percentage;

alter table public.fee_types
  add constraint fee_types_tax_percent_is_a_percentage
  check (tax_percent is null or (tax_percent >= 0 and tax_percent <= 100));

/*
 * A head that says "my own rate" and does not name one decides nothing, and
 * would resolve silently to the school's rate — which is the opposite of what
 * was asked for, and invisible until a bill is wrong.
 */
alter table public.fee_types
  drop constraint if exists fee_types_custom_tax_names_a_rate;

alter table public.fee_types
  add constraint fee_types_custom_tax_names_a_rate
  check (tax_mode <> 'custom' or tax_percent is not null);

comment on column public.fee_types.tax_mode is
  'What this head does about the school''s tax rule (0270). ''default'' follows '
  'fee_settings.tax.percent, ''exempt'' charges nothing whatever the school''s '
  'rate is, ''custom'' uses this head''s own tax_percent. Exempt is a statement '
  'that survives the school changing its rate; a custom 0% is not.';

comment on column public.fee_types.tax_percent is
  'This head''s own rate, when tax_mode is ''custom'' (0270). Null otherwise, '
  'and required when custom — a head asking for its own rate must name one.';

/* -------------------------------------------------------------------------- */
/* 2. The school's rule                                                       */
/* -------------------------------------------------------------------------- */
comment on column public.fee_settings.tax is
  'The school''s fee tax rule (0270), parsed by src/features/fees/tax-policy.ts: '
  '{ enabled, label, percent, basis, split, registration, apply_to_fines }. '
  'basis is ''exclusive'' (the priced amount is before tax, so tax is added to '
  'what a family owes) or ''inclusive'' (the priced amount already contains it, '
  'so the tax is disclosed on the document and the payable is unchanged). split '
  'is ''single'' or ''cgst_sgst'', which prints the rate as two equal halves. '
  'Read defensively: a partial or hand-edited object must still yield a usable '
  'rule rather than stop the counter.';

/* -------------------------------------------------------------------------- */
/* 3. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_ok boolean;
begin
  select count(*) = 2 into v_ok
  from information_schema.columns
  where table_schema = 'public'
    and table_name = 'fee_types'
    and column_name in ('tax_mode', 'tax_percent');

  if not v_ok then
    raise exception '0270: fee_types did not gain both tax columns';
  end if;

  -- The three constraints are the whole guarantee: without them a head could
  -- carry an unknown mode, a rate of 400%, or ask for its own rate and name
  -- none. Checked by name rather than by behaviour so a re-run that found the
  -- columns already present still proves they arrived with their rules.
  select count(*) = 3 into v_ok
  from pg_constraint
  where conrelid = 'public.fee_types'::regclass
    and conname in (
      'fee_types_tax_mode_is_known',
      'fee_types_tax_percent_is_a_percentage',
      'fee_types_custom_tax_names_a_rate'
    );

  if not v_ok then
    raise exception '0270: fee_types is missing one of the three tax constraints';
  end if;
end $$;

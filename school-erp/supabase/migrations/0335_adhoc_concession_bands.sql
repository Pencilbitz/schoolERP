-- 0335_adhoc_concession_bands.sql
--
-- Its own approvers, at its own amounts, for the discount raised at a counter.
--
-- ── What 0334 left shared ──────────────────────────────────────────────────
-- 0334 gave the counter's one-off discount its own on/off switch, and then sent
-- it through the SAME amount bands as a catalogue concession — so a school that
-- had said "up to ₹1,000 the office decides, above that the principal" was
-- applying that scale to two quite different acts. Assigning "Staff ward 50%"
-- to a child is applying a policy somebody wrote down last year. Giving ₹2,000
-- off at a window is deciding the policy and applying it in the same breath, by
-- the person taking the money, with a parent watching. A school will reasonably
-- want a lower ceiling and a different name on the second.
--
-- So `fee_adhoc_concession` becomes a band action of its own: the settings tab
-- grows a second editor, and `raiseAdhocConcession` resolves its chain from it.
--
-- ── Why ONLY the bands table widens ────────────────────────────────────────
-- `fee_approval_steps` keeps the `fee_concession` key, deliberately, and this
-- is the load-bearing decision in this migration.
--
-- `guard_banded_approval` is attached to `student_fee_concessions` with the
-- action as a TRIGGER ARGUMENT — one trigger, one key, `fee_concession`. It
-- refuses an approval while any step under that key is unsigned. Had the adhoc
-- steps been written under a second key, that trigger would have counted zero
-- open steps and waved every one of them through with the chain unsigned: a
-- hole exactly where the money is. `loadChains` reads steps by the same key, so
-- keeping it also means the approval queue renders the signatures with no
-- change at all.
--
-- The two keys therefore answer two different questions. The BAND key asks
-- "who signs for this much, for this kind of act" — and the two kinds differ.
-- The STEP key asks "which guard counts this signature" — and there is one
-- guard, on one table, for both.

alter table public.fee_approval_bands
  drop constraint if exists fee_approval_bands_action_key_check;

alter table public.fee_approval_bands
  add constraint fee_approval_bands_action_key_check
  check (action_key = any (array[
    'fee_waiver',
    'fee_concession',
    'fee_adhoc_concession',
    'fee_refund',
    'fee_receipt_cancel'
  ]));

comment on column public.fee_approval_bands.action_key is
  'Which act these bands govern. `fee_adhoc_concession` is the counter''s one-off discount (0335); its signatures are still recorded against `fee_concession` in fee_approval_steps, because that is the key the guard on student_fee_concessions counts.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_one    uuid;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0335: no school to verify against, skipping';
    return;
  end if;

  select id into v_one from public.profiles limit 1;
  if v_one is null then
    raise notice '0335: no profile to verify against, skipping';
    return;
  end if;

  -- The new key is accepted...
  insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
  values (v_school, 'fee_adhoc_concession', 1000, array[v_one]);

  -- ...and resolves through the same matcher as every other action.
  if public.fee_approval_chain(v_school, 'fee_adhoc_concession', 999) <> array[v_one] then
    raise exception '0335: the adhoc band did not resolve';
  end if;

  -- ...and is a DIFFERENT scale from the catalogue concession's, which is the
  -- entire point of the migration.
  if public.fee_approval_chain(v_school, 'fee_concession', 999) is not null then
    raise exception '0335: the adhoc band leaked into the catalogue concession scale';
  end if;

  delete from public.fee_approval_bands
   where school_id = v_school and action_key = 'fee_adhoc_concession';

  -- A key nobody declared is still refused.
  begin
    insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
    values (v_school, 'fee_not_a_thing', 100, array[v_one]);
    raise exception '0335: the check constraint accepted an unknown action key';
  exception
    when check_violation then null;
  end;
end $$;

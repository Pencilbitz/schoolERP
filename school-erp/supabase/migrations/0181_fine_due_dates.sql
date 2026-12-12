-- =============================================================================
-- 0181 — WHICH DATE A FINE COUNTS FROM, HEAD BY HEAD.
--
-- ── What the engine has assumed since 0055 ─────────────────────────────────
-- A late fee counts from `fee_schedule_installments.due_end_date`, plus the
-- rule's grace days. One date, shared by every head billed on that plan.
--
-- That is right for tuition and wrong for almost everything beside it. The
-- sentences schools say:
--
--   "Tuition is due on the 10th. Transport we don't chase until month end —
--    the bus operator invoices us on the 28th."
--   "The hostel instalment is due in June but nobody is fined before the
--    session actually starts on the 1st of July."
--   "Book fee is due with instalment 1, but the fine only runs from the day we
--    hand the books over."
--
-- None of them are expressible. A school wanting any of them either fines
-- transport from a date it does not mean, or writes off the difference at the
-- counter every month — which is the same as not having the feature.
--
-- ── What this is NOT ───────────────────────────────────────────────────────
-- It does not move the due date. `due_end_date` is what the family was told,
-- what the challan printed and what "overdue" means on every screen, and one
-- setting quietly restating it would make the fee card disagree with paper the
-- parent is holding. This moves ONLY the day the penalty starts counting.
--
-- ── Why a table and not another key in `fee_settings.options` ──────────────
-- The rest of the fine settings are four scalars and live happily in jsonb.
-- This is per head — it joins, it is filtered by head in every query that
-- computes a figure, and a head that is retired should take its rule with it.
-- A jsonb map keyed on uuid can do none of those and cannot be constrained.
--
-- ── No row means the instalment's own date ─────────────────────────────────
-- Same convention as `fee_fine_heads` and for the same reason: the common case
-- is the one that needs no configuration, and a school that has never opened
-- this screen behaves exactly as it did before the screen existed.
-- =============================================================================

create table if not exists public.fee_fine_due_dates (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  fee_type_id  uuid not null references public.fee_types(id) on delete cascade,

  /**
   * How the fine's start date is derived from the instalment's due date.
   *
   *   offset        due date + `offset_days`. "Transport is chased a fortnight
   *                 later than tuition" — the commonest of the three, because
   *                 it follows the plan when the plan changes.
   *   day_of_month  the `day_of_month` of the month the instalment falls due
   *                 in. "Whatever the plan says, transport is fined from the
   *                 28th." Clamped to the length of that month, so 31 means
   *                 the 28th in February rather than rolling into March.
   *   fixed         one calendar date for the whole year. "Nothing on this head
   *                 is fined before the session starts."
   *
   * There is no `installment` mode: that is the absence of a row.
   */
  mode         text not null check (mode in ('offset', 'day_of_month', 'fixed')),

  /** Days after the instalment's due date. May be negative — see the check. */
  offset_days  int,
  day_of_month int check (day_of_month is null or (day_of_month between 1 and 31)),
  fixed_date   date,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- One rule per head. Two would be two answers to "when does this start".
  unique (school_id, fee_type_id),

  -- Each mode carries its own field and only its own. A row with a mode of
  -- `fixed` and a null date would compute nothing and look configured.
  constraint fee_fine_due_dates_shape check (
    case mode
      when 'offset'       then offset_days is not null and day_of_month is null and fixed_date is null
      when 'day_of_month' then day_of_month is not null and offset_days is null and fixed_date is null
      when 'fixed'        then fixed_date   is not null and offset_days is null and day_of_month is null
    end
  ),

  -- A year either way. Beyond that it is a typo, not a policy: a fine starting
  -- four hundred days after the due date is a fine nobody will ever be charged.
  constraint fee_fine_due_dates_offset_sane
    check (offset_days is null or offset_days between -365 and 365)
);

comment on table public.fee_fine_due_dates is
  'Which date the late fee counts from, per fee head. NO ROW means the '
  'instalment''s own due date, which is what every school did before this '
  'existed. It never moves the due date itself — only the day the penalty '
  'starts, so the fee card cannot disagree with the challan the parent holds.';

comment on column public.fee_fine_due_dates.offset_days is
  'Days after the instalment''s due date. Negative is allowed and means the '
  'penalty starts BEFORE it — which a school with a "pay by the 5th or it is '
  'late" rule on a bill dated the 10th genuinely means.';

-- What every fee-card and dues query asks: this school's overrides, all of them.
create index if not exists idx_fee_fine_due_dates_school
  on public.fee_fine_due_dates (school_id);


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_fine_due_dates', 'fees',
   'Which date a late fee counts from, per fee head. No row means the instalment''s own.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_fine_due_dates', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_type   uuid;
  v_other  uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0181 probe', 'ZZ0181') returning id into v_school;

  insert into public.fee_types (school_id, name)
  values (v_school, '0181 transport') returning id into v_type;

  insert into public.fee_types (school_id, name)
  values (v_school, '0181 hostel') returning id into v_other;

  /* -- Each mode carries its own field, and only its own ------------------ */
  insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, offset_days)
  values (v_school, v_type, 'offset', 14);

  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, fixed_date)
    values (v_school, v_other, 'offset', '2020-07-01');
    raise exception '0181: an offset rule was accepted with no offset';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, offset_days, fixed_date)
    values (v_school, v_other, 'offset', 14, '2020-07-01');
    raise exception '0181: an offset rule was accepted carrying a date as well';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, day_of_month)
    values (v_school, v_other, 'day_of_month', 45);
    raise exception '0181: a 45th of the month was accepted';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, offset_days)
    values (v_school, v_other, 'offset', 4000);
    raise exception '0181: an offset of eleven years was accepted';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, offset_days)
    values (v_school, v_other, 'whenever', 1);
    raise exception '0181: an unknown mode was accepted';
  exception when check_violation then null;
  end;

  -- A negative offset is a real policy, not a mistake.
  insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, offset_days)
  values (v_school, v_other, 'offset', -5);

  /* -- One rule per head --------------------------------------------------- */
  begin
    insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, fixed_date)
    values (v_school, v_type, 'fixed', '2020-07-01');
    raise exception '0181: one head was given two answers to when its fine starts';
  exception when unique_violation then null;
  end;

  -- Replacing the rule is how the settings screen saves it.
  delete from public.fee_fine_due_dates where fee_type_id = v_type;
  insert into public.fee_fine_due_dates (school_id, fee_type_id, mode, fixed_date)
  values (v_school, v_type, 'fixed', '2020-07-01');

  if (select mode from public.fee_fine_due_dates where fee_type_id = v_type) <> 'fixed' then
    raise exception '0181: the rule did not survive being replaced';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

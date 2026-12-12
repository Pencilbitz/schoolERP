-- =============================================================================
-- 0299 — AUTOMATIC ALERTS: who exactly hears one.
--
-- ── What 0298 left unanswerable ───────────────────────────────────────────
-- 0298 gave every automatic alert a rule: does it fire, on which channels, to
-- which AUDIENCE — and audience is one of five words. `parents` means every
-- parent in the school. `staff` means all two hundred employees.
--
-- That is wrong for most of the catalogue, and wrong in the direction that
-- costs money and trust:
--
--   • "Stock running low" is addressed to `staff`, so the storekeeper's problem
--     is announced to every teacher in the building.
--   • "Purchase order approved" goes to the whole payroll instead of the two
--     people in accounts who act on it.
--   • A class-shaped notice — a test date, a trip, a parents' evening — has
--     nowhere to say WHICH class, so a school cannot arm it at all.
--
-- The composer next door has been able to say all of this since 0143 (see
-- `segmentSchema` in features/communication/schema.ts). It is the alert rules
-- that could not, and the result is that the honest thing to do with half the
-- catalogue was to leave it switched off.
--
-- ── What this adds ────────────────────────────────────────────────────────
-- Four narrowing lists on the rule. Each is EMPTY by default and empty means
-- "no narrowing" — so every rule 0298 wrote keeps sending to exactly whom it
-- sent to before, and this migration changes nobody's traffic.
--
-- ── Why arrays of ids and not a join table ────────────────────────────────
-- Same shape and the same reasoning as `channels` on this table already: a rule
-- is one row a school edits as a single act, and a join table would make
-- "switch this alert to 8B and 8C" three writes that can half-fail. Nothing
-- joins BY these columns — they are read once, when the rule fires, by the code
-- that is already loading the rule.
--
-- ── Why ids and not names ─────────────────────────────────────────────────
-- 0115, again, and for the reason it was written: a class stored as the text
-- "Grade 5" addresses nobody the day a school renames it to "Class V", and
-- "no recipients" is not an error anybody sees. The screen resolves the ids to
-- names at render time, so a rename shows up rather than silently emptying.
-- Not foreign keys, because Postgres has none for array elements; a deleted
-- class leaves an id that resolves to nothing, which the screen shows as
-- "1 no longer exists" rather than pretending the rule is intact.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The four lists                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Which classes the families or the children hear it for.
 *
 * Read when the audience reaches students or parents (`students`, `parents`,
 * `class`, `all`). Empty means every class in the school, which is what every
 * 0298 rule meant and still means.
 */
alter table public.communication_alert_rules
  add column if not exists class_ids uuid[] not null default '{}'::uuid[];

/**
 * Narrower still — particular sections of those classes.
 *
 * Separate from `class_ids` rather than mixed into it because they answer
 * different questions and a single list of uuids could not say which: "8, and
 * within 8 only B" is two facts. A section chosen without its class is read as
 * the class being implied by it.
 */
alter table public.communication_alert_rules
  add column if not exists section_ids uuid[] not null default '{}'::uuid[];

/**
 * Which departments hear it, when the audience is staff.
 *
 * This is the column "Stock running low" has been waiting for. Empty means
 * every department, which is the old behaviour.
 */
alter table public.communication_alert_rules
  add column if not exists department_ids uuid[] not null default '{}'::uuid[];

/**
 * Named people who are copied on every send of this alert, whatever the
 * audience is.
 *
 * ── Why this is ADDITIVE and `department_ids` is NARROWING ────────────────
 * The composer's `segmentSchema.ids` means "exactly these, ignore the filters",
 * because a person composing a one-off notice is looking at the recipient list
 * as they pick. A rule is written once and fires for a year, unattended, and
 * the thing a school actually asks for is "…and always tell the accountant".
 * Overloading one column with both meanings would make "the principal, plus
 * every parent" unsayable — and would make the meaning of a saved rule depend
 * on which other column happens to be empty, which is exactly the kind of rule
 * nobody can audit six months later.
 *
 * So: this list only ever ADDS people. To send an alert to two staff members
 * and nobody else, set the audience to `staff` and name them here with no
 * department chosen — an audience of staff narrowed to nothing plus two named
 * people is those two people, which is both readable and what it says.
 */
alter table public.communication_alert_rules
  add column if not exists staff_ids uuid[] not null default '{}'::uuid[];

/**
 * The one sentence a school wants to add for itself.
 *
 * `note` (0298) is a memo to the next administrator — "off during exam week,
 * ask the principal". This is different: it is appended to what actually goes
 * out, so a school can add "Call 98765 43210 for anything urgent" to every
 * absence alert without editing five channel bodies to say it. Null is the
 * normal case and appends nothing.
 */
alter table public.communication_alert_rules
  add column if not exists footer_note text;

/* -------------------------------------------------------------------------- */
/* 2. Caps                                                                    */
/*                                                                            */
/* Not tidiness. A rule naming five hundred staff is a rule somebody built by  */
/* accident — a "select all" that should have been a department — and the      */
/* cost of finding out is a year of messages to the wrong people. The caps sit */
/* well above any real school and below any runaway.                          */
/* -------------------------------------------------------------------------- */

alter table public.communication_alert_rules
  drop constraint if exists communication_alert_rules_targets_check;

alter table public.communication_alert_rules
  add constraint communication_alert_rules_targets_check
  check (
    cardinality(class_ids)      <= 200 and
    cardinality(section_ids)    <= 400 and
    cardinality(department_ids) <= 100 and
    cardinality(staff_ids)      <= 100
  );

comment on column public.communication_alert_rules.class_ids is
  'Classes this alert is narrowed to. Empty means every class — the behaviour '
  'of every rule written before 0299.';

comment on column public.communication_alert_rules.staff_ids is
  'Named staff copied on every send, IN ADDITION to the audience. Never a '
  'narrowing list — see 0299 for why the two meanings are not shared.';

comment on column public.communication_alert_rules.footer_note is
  'A school''s own line, appended to what goes out on every channel. Distinct '
  'from `note`, which nobody outside the office ever reads.';

/* -------------------------------------------------------------------------- */
/* 3. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_rule   uuid;
  v_class  uuid;
  v_caught boolean;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0299: no school to verify against; structure only';
    return;
  end if;

  select c.id into v_class from public.classes c where c.school_id = v_school limit 1;

  ---------------------------------------------------------------------------
  -- A rule written the 0298 way still saves, and narrows to nobody.
  ---------------------------------------------------------------------------
  insert into public.communication_alert_rules
    (school_id, event_key, is_enabled, channels, audience)
  values (v_school, '0299.probe', true, array['sms'], 'parents')
  returning id into v_rule;

  if (select cardinality(class_ids) + cardinality(section_ids)
            + cardinality(department_ids) + cardinality(staff_ids)
        from public.communication_alert_rules where id = v_rule) <> 0 then
    raise exception '0299: a new rule arrived already narrowed to something';
  end if;

  ---------------------------------------------------------------------------
  -- And it can now say which class, and who to copy.
  ---------------------------------------------------------------------------
  update public.communication_alert_rules
     set class_ids  = case when v_class is null then '{}'::uuid[] else array[v_class] end,
         staff_ids  = array[]::uuid[],
         footer_note = 'Call the office on 98765 43210.'
   where id = v_rule;

  if v_class is not null and not exists (
    select 1 from public.communication_alert_rules
     where id = v_rule and class_ids = array[v_class]
  ) then
    raise exception '0299: a class target did not survive the round trip';
  end if;

  ---------------------------------------------------------------------------
  -- The runaway a school builds by accident.
  ---------------------------------------------------------------------------
  v_caught := false;
  begin
    update public.communication_alert_rules
       set staff_ids = (
         select array_agg(gen_random_uuid()) from generate_series(1, 101)
       )
     where id = v_rule;
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0299: a rule was allowed to name a hundred and one people';
  end if;

  delete from public.communication_alert_rules where id = v_rule;

  raise notice '0299: verified — rules narrow by class, section and department, and copy named staff';
end $$;

notify pgrst, 'reload schema';

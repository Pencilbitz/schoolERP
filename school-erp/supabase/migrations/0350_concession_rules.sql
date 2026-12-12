-- 0350_concession_rules.sql
--
-- The count cap moves out of General and becomes one of four rules about what
-- one STUDENT may be given.
--
-- ── What was wrong with where it was ───────────────────────────────────────
-- `options.general.max_concessions` answered "how many concessions may one
-- student hold", and it sat on the General tab between the signatory's name and
-- the width a challan pads an admission number to. It was the only rule in the
-- module asked from the student's side, and it was filed with the stationery.
--
-- It was also, alone, not a limit on anything that matters. Two concessions of
-- 60% and 50% are inside a cap of two and add to more than the fee. A school
-- that says "at most two" almost always also means "and never more than 60%
-- off", and there was nowhere to say the second half.
--
-- So the cap moves into `options.concession_rules` beside the three rules that
-- complete it — what happens AT the cap, the ceiling on the year, and the
-- ceiling on one line — and the four are one tab, because a school decides them
-- as one policy. `parseConcessionRules` in `concession-rules.ts` reads the bag;
-- this migration is only the move.
--
-- ── Why the old key is left where it is ────────────────────────────────────
-- Not deleted. `saveGeneralSettings` replaces the whole `general` sub-bag from
-- the form, and the form no longer carries the field, so the key disappears by
-- itself the next time anybody saves that tab. Deleting it here would mean that
-- between this migration and the deploy of the build that reads the new bag, a
-- school's cap exists nowhere — and an uncapped school is the one wrong answer
-- this move must not produce. `parseConcessionRules` keeps a fallback to the old
-- key for the same reason, and this migration is what makes that fallback dead
-- code rather than load-bearing.
--
-- ── Why every school gets a row written, even at zero ──────────────────────
-- `max_concessions: 0` means "no cap", and copying it across writes
-- `max_count: 0` — which looks like a no-op and is not. It makes
-- `concession_rules` EXIST, which is what pins the parser's legacy fallback off.
-- A school left with no bag would fall back on every read, for ever, to a key
-- the next General save deletes.
--
-- Nothing in this migration changes what any family owes. Three of the four
-- rules are created at "no rule", and the fourth arrives carrying the figure the
-- school already had.

/* -------------------------------------------------------------------------- */
/* Move the cap                                                               */
/* -------------------------------------------------------------------------- */

update public.fee_settings
   set options = jsonb_set(
         coalesce(options, '{}'::jsonb),
         '{concession_rules}',
         coalesce(options -> 'concession_rules', '{}'::jsonb)
           || jsonb_build_object(
                'max_count',
                -- Guarded rather than cast blind: `options` is a bag anything
                -- may have written, and one row carrying "two" instead of 2
                -- would abort the migration for every school.
                case
                  when options -> 'general' ->> 'max_concessions' ~ '^[0-9]+$'
                    then least(20, (options -> 'general' ->> 'max_concessions')::int)
                  else 0
                end
              ),
         true
       ),
       updated_at = now()
 where options -> 'concession_rules' ->> 'max_count' is null;

comment on column public.fee_settings.options is
  'Fee module settings, by tab: collection, approvals, wallet, general, global, '
  'and concession_rules (0350 — how many concessions one student may hold, what '
  'happens at that number, and the ceilings on the total given away). Read '
  'through the parsers in src/features/fees, never indexed into directly: every '
  'one of them tolerates a missing or malformed bag and falls back to how the '
  'module behaved before the setting existed.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_before jsonb;
  v_count  int;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0350: no school to verify against, skipping';
    return;
  end if;

  -- Every school that has a settings row at all now has the bag.
  if exists (
    select 1 from public.fee_settings
     where options -> 'concession_rules' ->> 'max_count' is null
  ) then
    raise exception '0350: a fee_settings row was left without a concession_rules bag';
  end if;

  /*
   * The move itself, on a row built for the purpose.
   *
   * A school with no `fee_settings` row is the state most are in until somebody
   * opens a settings screen, so this has to create one — and it must put it back
   * exactly as it found it, including the absence of the row entirely.
   */
  select options into v_before from public.fee_settings where school_id = v_school;

  insert into public.fee_settings (school_id, options)
  values (v_school, jsonb_build_object('general', jsonb_build_object('max_concessions', 3)))
  on conflict (school_id) do update
    set options = jsonb_build_object('general', jsonb_build_object('max_concessions', 3));

  update public.fee_settings
     set options = jsonb_set(
           options,
           '{concession_rules}',
           coalesce(options -> 'concession_rules', '{}'::jsonb)
             || jsonb_build_object(
                  'max_count',
                  case
                    when options -> 'general' ->> 'max_concessions' ~ '^[0-9]+$'
                      then least(20, (options -> 'general' ->> 'max_concessions')::int)
                    else 0
                  end
                ),
           true
         )
   where school_id = v_school;

  select (options -> 'concession_rules' ->> 'max_count')::int
    into v_count
    from public.fee_settings
   where school_id = v_school;

  if v_count is distinct from 3 then
    raise exception '0350: the cap did not move (got %)', v_count;
  end if;

  -- A bag this build cannot read must not abort the move.
  update public.fee_settings
     set options = jsonb_build_object('general', jsonb_build_object('max_concessions', 'two'))
   where school_id = v_school;

  update public.fee_settings
     set options = jsonb_set(
           options,
           '{concession_rules}',
           jsonb_build_object(
             'max_count',
             case
               when options -> 'general' ->> 'max_concessions' ~ '^[0-9]+$'
                 then least(20, (options -> 'general' ->> 'max_concessions')::int)
               else 0
             end
           ),
           true
         )
   where school_id = v_school;

  select (options -> 'concession_rules' ->> 'max_count')::int
    into v_count
    from public.fee_settings
   where school_id = v_school;

  if v_count is distinct from 0 then
    raise exception '0350: a non-numeric cap should have read as no cap, got %', v_count;
  end if;

  if v_before is null then
    delete from public.fee_settings where school_id = v_school;
  else
    update public.fee_settings set options = v_before where school_id = v_school;
  end if;
end $$;

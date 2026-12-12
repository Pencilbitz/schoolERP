-- =============================================================================
-- 0272 — HOW MUCH IS BEING GIVEN UP DECIDES WHO HAS TO SIGN FOR IT.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- 0129 gave a school the ability to write off money it had already demanded,
-- and the Approvals tab (fee_settings.options.approvals) gave it one switch per
-- act: a write-off waits for a second signature, or it does not. That is the
-- whole vocabulary, and it is too small for the sentence every school actually
-- says out loud:
--
--   "The clerk can knock a hundred rupees off a late fee without asking me.
--    Anything up to ten thousand, the accountant signs. Above that it comes to
--    me. Above fifty thousand it goes to the trust."
--
-- One switch can express neither half of that. Turned on, a ₹50 write-off sits
-- in a queue behind the principal's day. Turned off, so does nothing — a clerk
-- may forgive a family's entire year at the counter. Every school therefore
-- picks the setting that is wrong less often and works around it.
--
-- ── One table says both things ─────────────────────────────────────────────
-- A band is a ceiling and a list of people. Money at or below the ceiling, and
-- above the band beneath it, needs exactly those people's signatures, in the
-- order they are listed. A band with an EMPTY list needs nobody: it is written
-- off the moment it is raised. That is how "without approve" and "with approve"
-- stop being two features — the first is just the bottom band with no name on
-- it, which is the shape a school describes when it says "up to a hundred, the
-- clerk decides".
--
-- ── Why the ceiling is the ordering, and there is no position column ───────
-- The first draft carried `position int` beside `upper_amount`, and the two
-- could disagree: band 2 with a ceiling of ₹500 sitting above band 1 with a
-- ceiling of ₹10,000 is a configuration with no meaning, and every reader would
-- have had to decide which column to believe. The ceiling IS the order. Sorting
-- by it cannot contradict itself, and the band that applies is the smallest
-- ceiling that still covers the amount.
--
-- ── Why this is not `approval_routes` (0087) ───────────────────────────────
-- 0087 answers "who is expected to approve this act", full stop. It has no
-- amount and no sequence, and it should not grow either: a student leaving does
-- not cost a number, and adding a nullable `upper_amount` to a table about
-- exits would make every reader of it ask whether their act was banded.
--
-- What the two share is the principle 0087 wrote down and this keeps: BEING
-- NAMED DOES NOT CONFER THE RIGHT. The approve grant on `fees` is still checked
-- by the same code as before. A band naming somebody without it names somebody
-- who will be refused, which the settings screen says at the moment of choosing.
--
-- ── Why the chain is rows and not an array cursor ──────────────────────────
-- A sequential chain could have been `approval_ids uuid[]` plus a `step int` on
-- the request itself. Then a refusal at step two would have nowhere to record
-- WHO refused and WHY, the register could not show a half-signed request, and
-- the second approver could not see what the first one wrote. A signature is a
-- fact about a person and a moment; it gets a row.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No percentage bands for concessions. A concession scheme is either a fixed
-- sum or a percentage (0006), and a percentage has no rupee value until it
-- meets a particular child's bill — which is not known when the scheme is
-- assigned and changes when the structure does. Banding on a number that moves
-- would mean the same request needing a different signature on Tuesday. So a
-- fixed-amount scheme is banded on its value, and a percentage scheme takes the
-- TOP band: the school's highest authority signs for the open-ended one, which
-- is the safe direction to be wrong in. `assignConcession` implements this and
-- says so on screen.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- The bands.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_approval_bands (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  /*
   * Which act is banded. A checked list, not free text, for 0087's reason: a
   * typo is a band that silently governs nothing, and that reads on screen
   * exactly like a school that has not configured one.
   */
  action_key   text not null check (action_key in ('fee_waiver', 'fee_concession')),

  /*
   * The top of this band, inclusive. NULL is the open-ended top band — "above
   * fifty thousand, the trust" — and there can be at most one per act.
   *
   * The bottom is not stored. It is the next ceiling down, which means the
   * bands cannot leave a gap or overlap however they are edited: two rows with
   * ceilings 10,000 and 50,000 describe 0–10,000 and 10,001–50,000 and there is
   * no third interpretation. A stored `lower_amount` would have been a second
   * copy of the same fact, free to drift from it.
   */
  upper_amount numeric(12, 2) check (upper_amount is null or upper_amount > 0),

  /*
   * Who signs, in order. Empty means nobody has to: an amount in this band
   * takes effect the moment it is raised.
   *
   * Ordered, and the order is the chain — `approver_ids[1]` signs first. An
   * array rather than child rows because it is a short list edited as one thing
   * on one screen, and because the STEPS below are where the sequence acquires
   * state. This is the recipe; those are the signatures.
   */
  approver_ids uuid[] not null default '{}',

  updated_at   timestamptz not null default now(),
  created_at   timestamptz not null default now(),

  constraint fee_approval_bands_chain_length check (coalesce(array_length(approver_ids, 1), 0) <= 6)
);

comment on table public.fee_approval_bands is
  'How much a school may give up before somebody has to sign, and who. A band '
  'is a ceiling and an ORDERED list of approvers; an empty list means the act '
  'takes effect as it is raised. No bands at all means the module behaves as it '
  'did before 0272 — the on/off switch on the Approvals tab decides.';

comment on column public.fee_approval_bands.upper_amount is
  'Inclusive top of the band. NULL is the open-ended top band; at most one per '
  'act. The bottom is the next ceiling down and is never stored.';

comment on column public.fee_approval_bands.approver_ids is
  'Ordered. Every one of them signs, first to last. Empty means no approval is '
  'needed in this band. Being named does not confer the approve grant.';

-- One open-ended top band per act, and no two bands sharing a ceiling. Two
-- indexes rather than one constraint, for 0129's reason: nulls are distinct in
-- Postgres, so a single unique on a nullable column would leave the null case —
-- the one that decides where everything above the last ceiling goes — entirely
-- unconstrained.
create unique index if not exists idx_fee_band_open_top
  on public.fee_approval_bands (school_id, action_key)
  where upper_amount is null;

create unique index if not exists idx_fee_band_ceiling
  on public.fee_approval_bands (school_id, action_key, upper_amount)
  where upper_amount is not null;

comment on index public.idx_fee_band_open_top is
  'The open-ended band is the one that catches everything above the last '
  'ceiling. Two of them would make "who signs for a large write-off" ambiguous.';

drop trigger if exists trg_fee_approval_bands_touch on public.fee_approval_bands;
create trigger trg_fee_approval_bands_touch before update on public.fee_approval_bands
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- The band that applies to one amount.
--
-- Returns NULL when this school has no bands for the act — which is NOT the
-- same as '{}'. Empty is "banded, and this band needs nobody"; null is "not
-- banded at all", and the caller falls back to the on/off switch that every
-- school ran on before this migration. Collapsing the two would silently
-- auto-approve every write-off in every school that has never opened the
-- screen.
-- -----------------------------------------------------------------------------
create or replace function public.fee_approval_chain(
  p_school uuid, p_action text, p_amount numeric
) returns uuid[] language sql stable set search_path = '' as $$
  select b.approver_ids
    from public.fee_approval_bands b
   where b.school_id = p_school
     and b.action_key = p_action
     -- `nulls last` in the ORDER BY is what makes the open-ended band the
     -- fallback rather than the first match: every finite ceiling that still
     -- covers the amount is preferred to it.
     and (b.upper_amount is null or p_amount <= b.upper_amount)
   order by b.upper_amount asc nulls last
   limit 1
$$;

comment on function public.fee_approval_chain(uuid, text, numeric) is
  'The ordered approvers for the band an amount falls in. NULL when the school '
  'has no bands for that act — distinct from an empty array, which means the '
  'band needs nobody.';

revoke all on function public.fee_approval_chain(uuid, text, numeric) from public, anon;
grant execute on function public.fee_approval_chain(uuid, text, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- The signatures.
--
-- One row per person the chain expects, written when the request is raised, so
-- the register can show a half-signed request and say who it is waiting on
-- rather than only "pending".
-- -----------------------------------------------------------------------------
create table if not exists public.fee_approval_steps (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  action_key  text not null check (action_key in ('fee_waiver', 'fee_concession')),

  /*
   * The request being signed — a `fee_waivers.id` or a
   * `student_fee_concessions.id`, depending on `action_key`.
   *
   * No foreign key, deliberately, and this is the one place in the schema where
   * that is the right answer: the column points at one of two tables. The
   * alternatives were two nullable FK columns with a check that exactly one is
   * set — which doubles every query and every index — or two near-identical
   * tables, which doubles the guard below and lets the two drift. Nothing
   * cascades in from here anyway, because neither request table may be deleted
   * (0126, 0129), so the dangling row an FK protects against cannot arise.
   */
  request_id  uuid not null,

  /** 1-based. The order the chain was configured in when the request was raised. */
  step        int not null check (step >= 1),

  /*
   * Who has to sign this step, as the band named them AT THE TIME THE REQUEST
   * WAS RAISED.
   *
   * Copied rather than re-read from the band, so that editing the bands does
   * not silently re-address requests already in flight. A school that raises
   * the accountant's ceiling on Tuesday has not thereby approved Monday's
   * queue, and an approver should never open a screen to find a decision they
   * were never asked to make has become theirs.
   */
  approver_id uuid not null references public.profiles(id) on delete restrict,

  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),

  decided_by  uuid references public.profiles(id) on delete set null,
  decided_at  timestamptz,
  /** What this signatory said. Required on a refusal, by the guard below. */
  remark      text,

  created_at  timestamptz not null default now(),

  unique (action_key, request_id, step)
);

comment on table public.fee_approval_steps is
  'One expected signature on one banded request, in order. Written when the '
  'request is raised, from the band as it stood then — editing the bands does '
  'not re-address a request already in flight.';

comment on column public.fee_approval_steps.request_id is
  'A fee_waivers.id or a student_fee_concessions.id, per action_key. '
  'Deliberately no FK: it points at one of two tables, and neither may be '
  'deleted, so the dangling row an FK guards against cannot arise.';

-- What every screen asks: the steps of one request, in order.
create index if not exists idx_fee_step_request
  on public.fee_approval_steps (action_key, request_id, step);

-- What an approver asks: "what is waiting on ME?" — across the school, and only
-- the ones actually reachable.
create index if not exists idx_fee_step_waiting
  on public.fee_approval_steps (school_id, approver_id)
  where status = 'pending';


-- -----------------------------------------------------------------------------
-- A signature is stamped, in order, by the person it was asked of.
-- -----------------------------------------------------------------------------
create or replace function public.guard_fee_approval_step()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_unsigned int;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  -- A decided step is final, for 0129's reason: re-deciding one would move
  -- money with no record that it had been decided otherwise once.
  if old.status <> 'pending' then
    raise exception 'That signature has already been given.'
      using errcode = 'check_violation';
  end if;

  -- Out of turn. Step three cannot sign while step two is still waiting —
  -- otherwise the chain is a set of people, and a school that asked for an
  -- escalation got a committee.
  select count(*) into v_unsigned
    from public.fee_approval_steps s
   where s.action_key = new.action_key
     and s.request_id = new.request_id
     and s.step < new.step
     and s.status <> 'approved';

  if v_unsigned > 0 then
    raise exception 'This is not the next signature — % earlier one(s) on this request are still open.', v_unsigned
      using errcode = 'check_violation',
            hint = 'The chain is signed in order. See Settings -> Fee Collection -> Approvals.';
  end if;

  -- The person the school named, or an administrator. The admin hatch is the
  -- same one `approval_candidates` (0087) already grants, and it is what stops
  -- a chain deadlocking when a named approver leaves mid-year.
  new.decided_by := coalesce(new.decided_by, auth.uid());

  if new.decided_by is distinct from new.approver_id
     and not public.is_school_admin() then
    raise exception 'This step is not yours to sign.'
      using errcode = 'check_violation',
            hint = 'The band names who signs each step. Settings -> Fee Collection -> Approvals.';
  end if;

  -- A refusal that says nothing is the one a family will ask about. Same rule
  -- 0129 applies to the decision on the request itself.
  if new.status = 'rejected' and coalesce(btrim(new.remark), '') = '' then
    raise exception 'A refusal needs a reason.'
      using errcode = 'check_violation';
  end if;

  new.decided_at := now();
  return new;
end $$;

drop trigger if exists trg_fee_approval_step on public.fee_approval_steps;
create trigger trg_fee_approval_step before update on public.fee_approval_steps
  for each row execute function public.guard_fee_approval_step();


-- -----------------------------------------------------------------------------
-- A banded request is not approved until every signature is on it.
--
-- The trigger is on the REQUEST tables rather than only in the server action,
-- for the reason the whole module is written under: a rule that lives in one
-- code path is a rule the next code path does not have. This one is short
-- because the steps carry the state — it asks one question and refuses.
--
-- A request with NO steps is unbanded, and passes untouched. That is every
-- school that has not configured bands, and every request raised before this
-- migration.
-- -----------------------------------------------------------------------------
create or replace function public.guard_banded_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_action  text := tg_argv[0];
  v_open    int;
begin
  if new.status is distinct from old.status and new.status = 'approved' then
    select count(*) into v_open
      from public.fee_approval_steps s
     where s.action_key = v_action
       and s.request_id = new.id
       and s.status <> 'approved';

    if v_open > 0 then
      raise exception 'This still needs % more signature(s) before it can be approved.', v_open
        using errcode = 'check_violation',
              hint = 'The amount decides who signs. Settings -> Fee Collection -> Approvals.';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_waiver_banded on public.fee_waivers;
create trigger trg_waiver_banded before update on public.fee_waivers
  for each row execute function public.guard_banded_approval('fee_waiver');

drop trigger if exists trg_concession_banded on public.student_fee_concessions;
create trigger trg_concession_banded before update on public.student_fee_concessions
  for each row execute function public.guard_banded_approval('fee_concession');


-- -----------------------------------------------------------------------------
-- RLS. Both read and written under `fees`, like every other table in the module.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_approval_bands', 'fees',
   'How much may be given up before somebody signs, and who signs it.', true),
  ('fee_approval_steps', 'fees',
   'The signatures collected on one banded write-off or concession.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_approval_bands', 'fees');
select public.apply_tenant_rls('fee_approval_steps', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
--
-- Exercised rather than read back from the catalogue: every rule below is one
-- that a do-block checking `information_schema` would pass while the trigger sat
-- there doing nothing.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_type    uuid;
  v_waiver  uuid;
  v_one     uuid;
  v_two     uuid;
  v_chain   uuid[];
begin
  insert into public.schools (name, code)
  values ('ZZ 0272 probe', 'ZZ0272') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0272', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0272 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0272', 'active') returning id into v_student;

  insert into public.fee_types (school_id, name)
  values (v_school, '0272 tuition') returning id into v_type;

  /*
   * Two real people, borrowed rather than invented — 0087's probe does the
   * same, and for the same reason: `approver_id` is a foreign key to profiles,
   * profiles are rows in auth.users, and a migration has no business creating
   * one. On a database with fewer than two the chain assertions are skipped
   * with a notice, because a probe that quietly proves nothing is worse than
   * one that says it could not run.
   */
  select id into v_one from public.profiles order by created_at limit 1;
  select id into v_two from public.profiles
   where id is distinct from v_one order by created_at limit 1;

  if v_one is null or v_two is null then
    raise notice
      '0272: fewer than two profiles exist, so the band and chain assertions were skipped';
    perform public.purge_school(v_school);
    return;
  end if;

  /* ---- No bands at all is not an empty chain -------------------------- */
  if public.fee_approval_chain(v_school, 'fee_waiver', 500) is not null then
    raise exception '0272: an unbanded school returned a chain rather than null';
  end if;

  /* ---- The bands ------------------------------------------------------ */
  insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
  values (v_school, 'fee_waiver', 1000, '{}'),                       -- nobody signs
         (v_school, 'fee_waiver', 10000, array[v_one]),              -- one signature
         (v_school, 'fee_waiver', null, array[v_one, v_two]);        -- the chain

  -- Two open-ended bands would make the top of the scale ambiguous.
  begin
    insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
    values (v_school, 'fee_waiver', null, '{}');
    raise exception '0272: a second open-ended band was accepted';
  exception when unique_violation then null;
  end;

  -- And nor may two bands share a ceiling.
  begin
    insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
    values (v_school, 'fee_waiver', 1000, '{}');
    raise exception '0272: two bands were accepted with the same ceiling';
  exception when unique_violation then null;
  end;

  /* ---- The right band applies, boundary included ---------------------- */
  if public.fee_approval_chain(v_school, 'fee_waiver', 999) <> '{}'::uuid[] then
    raise exception '0272: a small write-off did not land in the no-signature band';
  end if;
  -- The ceiling is INCLUSIVE: exactly 1000 is still the clerk's.
  if public.fee_approval_chain(v_school, 'fee_waiver', 1000) <> '{}'::uuid[] then
    raise exception '0272: the band ceiling was treated as exclusive';
  end if;
  if public.fee_approval_chain(v_school, 'fee_waiver', 1001) <> array[v_one] then
    raise exception '0272: a mid write-off did not land in the accountant band';
  end if;

  v_chain := public.fee_approval_chain(v_school, 'fee_waiver', 999999);
  if v_chain <> array[v_one, v_two] then
    raise exception '0272: a large write-off did not land in the open-ended band';
  end if;

  -- A band on one act says nothing about the other.
  if public.fee_approval_chain(v_school, 'fee_concession', 999999) is not null then
    raise exception '0272: a waiver band leaked into concessions';
  end if;

  /* ---- The chain, signed in order ------------------------------------- */
  insert into public.fee_waivers
    (school_id, student_id, academic_session_id, fee_type_id, amount, reason)
  values (v_school, v_student, v_session, v_type, 25000, 'father died in November')
  returning id into v_waiver;

  insert into public.fee_approval_steps (school_id, action_key, request_id, step, approver_id)
  values (v_school, 'fee_waiver', v_waiver, 1, v_one),
         (v_school, 'fee_waiver', v_waiver, 2, v_two);

  -- Half-signed is not signed.
  begin
    update public.fee_waivers
       set status = 'approved', decision_remark = 'agreed'
     where id = v_waiver;
    raise exception '0272: a write-off was approved with no signatures on it';
  exception when check_violation then null;
  end;

  -- And step two cannot go first.
  begin
    update public.fee_approval_steps
       set status = 'approved', decided_by = v_two
     where action_key = 'fee_waiver' and request_id = v_waiver and step = 2;
    raise exception '0272: the chain was signed out of order';
  exception when check_violation then null;
  end;

  -- Nor may somebody sign a step that is not theirs. (auth.uid() is null in a
  -- migration, so `decided_by` is passed explicitly; `is_school_admin()` is
  -- false here for the same reason, which is what makes this reach the guard.)
  begin
    update public.fee_approval_steps
       set status = 'approved', decided_by = v_two
     where action_key = 'fee_waiver' and request_id = v_waiver and step = 1;
    raise exception '0272: somebody signed a step that was not theirs';
  exception when check_violation then null;
  end;

  update public.fee_approval_steps
     set status = 'approved', decided_by = v_one
   where action_key = 'fee_waiver' and request_id = v_waiver and step = 1;

  if (select decided_at from public.fee_approval_steps
       where action_key = 'fee_waiver' and request_id = v_waiver and step = 1) is null then
    raise exception '0272: a signature was not stamped with a time';
  end if;

  -- Still one short.
  begin
    update public.fee_waivers
       set status = 'approved', decision_remark = 'agreed'
     where id = v_waiver;
    raise exception '0272: a write-off was approved one signature short';
  exception when check_violation then null;
  end;

  -- A refusal has to say why.
  begin
    update public.fee_approval_steps
       set status = 'rejected', decided_by = v_two
     where action_key = 'fee_waiver' and request_id = v_waiver and step = 2;
    raise exception '0272: a step was refused with no reason';
  exception when check_violation then null;
  end;

  update public.fee_approval_steps
     set status = 'approved', decided_by = v_two
   where action_key = 'fee_waiver' and request_id = v_waiver and step = 2;

  -- A given signature is final.
  begin
    update public.fee_approval_steps
       set status = 'rejected', decided_by = v_two, remark = 'changed my mind'
     where action_key = 'fee_waiver' and request_id = v_waiver and step = 2;
    raise exception '0272: a signature was withdrawn by re-deciding it';
  exception when check_violation then null;
  end;

  -- Fully signed, so the request may now be approved.
  update public.fee_waivers
     set status = 'approved', decision_remark = 'agreed by the trustees'
   where id = v_waiver;

  if (select status from public.fee_waivers where id = v_waiver) <> 'approved' then
    raise exception '0272: a fully signed write-off was not approved';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

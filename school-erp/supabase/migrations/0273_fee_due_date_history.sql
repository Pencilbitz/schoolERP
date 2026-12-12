-- =============================================================================
-- 0273 — A DUE DATE THAT MOVES AFTER COLLECTION HAS STARTED LEAVES A TRAIL.
--
-- ── The act this is about ──────────────────────────────────────────────────
-- A school publishes a schedule in April, families start paying against it, and
-- in the middle of the quarter somebody extends Q2 by a fortnight. That is a
-- normal, legitimate thing for a school to do — a strike, a flood, a board
-- exam, a management decision to give one more week before the fine bites. The
-- product has always allowed it: `saveFeeSchedule` updates
-- `fee_schedule_installments` in place and the new date is simply the date.
--
-- What it did not do was remember. `due_end_date` is the date a fine keys off,
-- the date the challan printed, and the date every screen means by "overdue".
-- Moving it changes what a family owes RETROSPECTIVELY — a fine that had
-- already accrued stops having accrued — and the old value was gone the instant
-- Save was pressed. Three weeks later the questions are "who extended this",
-- "what was it before", and "was that after we had already taken money against
-- it", and nothing in the database could answer any of them.
--
-- ── Why not just the audit log ─────────────────────────────────────────────
-- 0011's `audit_logs` records mutations with a before/after diff, and a due
-- date change is a mutation, so on paper it belongs there. Two things stop it
-- being enough:
--
--   The audit log is read on the audit page, by whoever holds the audit grant.
--   The person who needs this is the bursar standing at the schedule screen
--   with a parent's question, and they are not going to be sent to a different
--   page under a different permission to find out that Q2 used to be the 15th.
--
--   The audit log records the row, not the CONTEXT that makes the change
--   interesting. "Was money already collected against this instalment when the
--   date moved" is not a column on `fee_schedule_installments` and no diff of
--   that table can produce it — but it is the whole difference between a
--   correction made before anybody was billed and one made after.
--
-- So this is a domain trail, sitting beside the general one rather than instead
-- of it: `saveFeeSchedule` still writes its audit row, and this adds the record
-- the fee module itself can show and explain.
--
-- ── Only the due pair ──────────────────────────────────────────────────────
-- The period pair (`period_start_date` / `period_end_date`) is deliberately not
-- tracked. It is what the instalment COVERS, it is read by pro rata and by
-- nothing a family is shown, and moving it does not change what anyone owes
-- today. Recording it here would fill the register a bursar reads with rows
-- that answer a question nobody asked them.
--
-- ── Append-only, and written by one function ───────────────────────────────
-- Same principle as `audit_logs`: no INSERT policy exists, so the only way a
-- row appears is `record_fee_due_date_change()`, which is SECURITY DEFINER and
-- stamps the actor from `auth.uid()`. A caller cannot claim somebody else moved
-- the date, cannot backdate the change, and cannot invent the collected figure
-- — the function reads that off the ledger itself. UPDATE and DELETE are
-- refused by a trigger, with the same `app.purge_tenant` hatch 0126 uses so a
-- whole school can still be removed.
-- =============================================================================


/* ---- The trail ------------------------------------------------------------ */

create table if not exists public.fee_due_date_changes (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null references public.schools(id) on delete cascade,
  schedule_id            uuid not null references public.fee_schedules(id) on delete cascade,

  /**
   * The line whose dates moved.
   *
   * `on delete set null` rather than cascade, and the name and position are
   * denormalised beside it. An instalment can be removed from a plan — 0044
   * only refuses that once a structure prices it — and the history of a line
   * that has since been deleted is not less interesting than the history of one
   * that survives. It is usually more.
   */
  installment_id         uuid references public.fee_schedule_installments(id) on delete set null,
  installment_name       text not null,
  installment_seq        int,

  previous_due_start_date date not null,
  previous_due_end_date   date not null,
  due_start_date          date not null,
  due_end_date            date not null,

  /**
   * What had already been received against this instalment at the moment the
   * date moved, across every head priced on it.
   *
   * Stored rather than derived on read, and this is the one denormalisation in
   * the table that earns its place: the figure that matters is the one AT THE
   * TIME OF THE CHANGE. Recomputing it when the register is opened would show
   * today's collection against a change made in June and quietly answer a
   * different question — "was this changed after collection started" would read
   * as yes for every row, forever, once the first receipt landed.
   */
  collected_amount       numeric(12, 2) not null default 0 check (collected_amount >= 0),
  collected_receipts     int not null default 0 check (collected_receipts >= 0),

  /** Why. Optional — a date corrected the same morning it was typed needs no essay. */
  reason                 text,

  /** Denormalised so the trail still reads after the person leaves the school. */
  changed_by             uuid references public.profiles(id) on delete set null,
  changed_by_name        text,
  changed_by_role        text,
  changed_at             timestamptz not null default now(),

  -- A save that re-wrote the same two dates is not a change and gets no row.
  constraint fee_due_date_changes_moved
    check (previous_due_start_date <> due_start_date
           or previous_due_end_date <> due_end_date),

  constraint fee_due_date_changes_order
    check (due_end_date >= due_start_date)
);

comment on table public.fee_due_date_changes is
  'Every move of an instalment''s due pair: what it was, what it became, who '
  'moved it, and how much had already been collected against it at that moment. '
  'Append-only — written only by record_fee_due_date_change(). See 0273.';

comment on column public.fee_due_date_changes.collected_amount is
  'Collection against this instalment AS AT the change, not as at now. The '
  'difference is what makes "changed after collection started" answerable.';

-- The register on the schedule screen: one plan, newest first.
create index if not exists idx_fee_due_date_changes_schedule
  on public.fee_due_date_changes (school_id, schedule_id, changed_at desc);

-- "What has happened to this line", for a single instalment's history.
create index if not exists idx_fee_due_date_changes_installment
  on public.fee_due_date_changes (installment_id, changed_at desc);


/* ---- Append-only ---------------------------------------------------------- */

/**
 * Refuses edits and deletions.
 *
 * The UPDATE trigger below is COLUMN SCOPED and deliberately omits
 * `installment_id`: that column is written by the foreign key's own `set null`
 * when an instalment is dropped from a plan, which is a system operation and
 * not somebody rewriting history. A blanket `before update` trigger would
 * refuse it and make the instalment undeletable — turning a guard on this table
 * into a bug on a different screen.
 */
create or replace function public.refuse_due_date_history_edit()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE'
     and coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
    return old;
  end if;

  raise exception
    'The due-date history is a record of what was decided and cannot be %.',
    case tg_op when 'DELETE' then 'deleted' else 'edited' end
    using errcode = 'check_violation';
end $$;

comment on function public.refuse_due_date_history_edit() is
  'Holds fee_due_date_changes append-only. Bypassed by app.purge_tenant on '
  'DELETE alone, for removing a whole school.';

drop trigger if exists trg_fee_due_date_changes_no_delete on public.fee_due_date_changes;
create trigger trg_fee_due_date_changes_no_delete
  before delete on public.fee_due_date_changes
  for each row execute function public.refuse_due_date_history_edit();

drop trigger if exists trg_fee_due_date_changes_no_edit on public.fee_due_date_changes;
create trigger trg_fee_due_date_changes_no_edit
  before update of
    school_id, schedule_id, installment_name, installment_seq,
    previous_due_start_date, previous_due_end_date, due_start_date, due_end_date,
    collected_amount, collected_receipts, reason,
    changed_by, changed_by_name, changed_by_role, changed_at
  on public.fee_due_date_changes
  for each row execute function public.refuse_due_date_history_edit();


/* ---- The recorder --------------------------------------------------------- */

/**
 * Record one move.
 *
 * Called AFTER the instalment has been updated, and given only the pair that
 * was there before. Everything else — the new dates, the plan, the school, the
 * line's name and position, the collected figure, the actor — is read here, so
 * none of it can be misreported by the caller. `log_audit()` (0011) is the same
 * bargain and for the same reason.
 *
 * Returns null rather than raising when the dates did not actually move, so the
 * caller can hand it every instalment on the screen and let it decide which
 * ones are worth a row.
 */
create or replace function public.record_fee_due_date_change(
  p_installment          uuid,
  p_previous_due_start   date,
  p_previous_due_end     date,
  p_reason               text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_line      public.fee_schedule_installments%rowtype;
  v_actor     public.profiles%rowtype;
  v_amount    numeric(12, 2);
  v_receipts  int;
  v_id        uuid;
begin
  if p_installment is null or p_previous_due_start is null or p_previous_due_end is null then
    return null;
  end if;

  select * into v_line
    from public.fee_schedule_installments
   where id = p_installment;

  if v_line.id is null then
    return null;
  end if;

  -- The caller's school, not the row's. A definer function that trusted the row
  -- would happily write a neighbour tenant's history on request.
  if v_line.school_id is distinct from public.current_school_id() then
    return null;
  end if;

  -- Writing the trail needs the same grant as making the change it describes.
  if not public.can_access('fees', true) then
    return null;
  end if;

  -- Nothing moved.
  if v_line.due_start_date = p_previous_due_start
     and v_line.due_end_date = p_previous_due_end then
    return null;
  end if;

  /**
   * What has been received against this line.
   *
   * Read through the LIVE receipts rather than off the allocations alone: a
   * cancelled receipt keeps its allocation rows (0053), and counting those
   * would report money the school has given back as collection that the date
   * change came after.
   */
  select coalesce(sum(a.amount), 0), count(distinct a.receipt_id)
    into v_amount, v_receipts
    from public.fee_receipt_allocations a
    join public.fee_receipts r on r.id = a.receipt_id
   where a.installment_id = p_installment
     and r.deleted_at is null;

  select * into v_actor from public.profiles where id = auth.uid();

  insert into public.fee_due_date_changes (
    school_id, schedule_id, installment_id, installment_name, installment_seq,
    previous_due_start_date, previous_due_end_date, due_start_date, due_end_date,
    collected_amount, collected_receipts, reason,
    changed_by, changed_by_name, changed_by_role
  )
  values (
    v_line.school_id, v_line.schedule_id, v_line.id, v_line.name, v_line.seq,
    p_previous_due_start, p_previous_due_end, v_line.due_start_date, v_line.due_end_date,
    coalesce(v_amount, 0), coalesce(v_receipts, 0), nullif(btrim(p_reason), ''),
    v_actor.id, v_actor.full_name, v_actor.role
  )
  returning id into v_id;

  return v_id;
end $$;

comment on function public.record_fee_due_date_change(uuid, date, date, text) is
  'Records a move of an instalment''s due pair. Call after the update, passing '
  'only the previous pair — the new dates, the collected figure and the actor '
  'are read here so none of them can be misreported. Null when nothing moved.';

revoke all on function public.record_fee_due_date_change(uuid, date, date, text)
  from public, anon;
grant execute on function public.record_fee_due_date_change(uuid, date, date, text)
  to authenticated;


/* ---- Reading it ----------------------------------------------------------- */

/**
 * Read with the fees page, written by nobody.
 *
 * There is intentionally no insert, update or delete policy. The recorder above
 * is SECURITY DEFINER and is the only writer; a client with the fees grant can
 * see the trail and cannot forge an entry in it.
 */
alter table public.fee_due_date_changes enable row level security;

drop policy if exists fee_due_date_changes_select on public.fee_due_date_changes;
create policy fee_due_date_changes_select on public.fee_due_date_changes
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('fees', false))
  );


-- =============================================================================
-- Verification.
--
-- What is checked: that a no-op move is refused, that history survives the
-- instalment being dropped from the plan, that a recorded change can be neither
-- edited nor deleted, and that a school carrying the trail can still be purged.
--
-- What is NOT checked, and cannot be here: `record_fee_due_date_change()` reads
-- `auth.uid()` and `current_school_id()`, neither of which exists in a
-- migration — there is no signed-in user. Its session-dependent half is
-- exercised by the application path, not from psql. The constraints below are
-- what protect the row whichever way it arrives.
-- =============================================================================
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_schedule uuid;
  v_line     uuid;
  v_change   uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0273 due date probe', 'ZZ0273')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0273', '2026-04-01', '2027-03-31')
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0273 class')
  returning id into v_class;

  insert into public.fee_schedules (school_id, academic_session_id, name)
  values (v_school, v_session, '0273 quarterly')
  returning id into v_schedule;

  insert into public.fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date)
  values (v_school, v_schedule, 1, 'Q1', '2026-04-01', '2026-04-15')
  returning id into v_line;

  -- A row that claims a change while both dates stayed put.
  begin
    insert into public.fee_due_date_changes (
      school_id, schedule_id, installment_id, installment_name,
      previous_due_start_date, previous_due_end_date, due_start_date, due_end_date)
    values (v_school, v_schedule, v_line, 'Q1',
            '2026-04-01', '2026-04-15', '2026-04-01', '2026-04-15');
    raise exception '0273: a change that changed nothing was recorded';
  exception when check_violation then null;
  end;

  -- The real thing: the overdue date moved out by a fortnight.
  insert into public.fee_due_date_changes (
    school_id, schedule_id, installment_id, installment_name, installment_seq,
    previous_due_start_date, previous_due_end_date, due_start_date, due_end_date,
    collected_amount, collected_receipts, reason)
  values (v_school, v_schedule, v_line, 'Q1', 1,
          '2026-04-01', '2026-04-15', '2026-04-01', '2026-04-30',
          12500, 7, 'Extended after the flood')
  returning id into v_change;

  -- Neither edited…
  begin
    update public.fee_due_date_changes
       set previous_due_end_date = '2026-04-30'
     where id = v_change;
    raise exception '0273: recorded history was rewritten';
  exception when check_violation then null;
  end;

  -- …nor deleted.
  begin
    delete from public.fee_due_date_changes where id = v_change;
    raise exception '0273: recorded history was deleted';
  exception when check_violation then null;
  end;

  -- The line is dropped from the plan. The history of it is not.
  delete from public.fee_schedule_installments where id = v_line;

  if not exists (
    select 1 from public.fee_due_date_changes
     where id = v_change and installment_id is null and installment_name = 'Q1'
  ) then
    raise exception '0273: history did not survive its instalment being removed';
  end if;

  perform public.purge_school(v_school);

  if exists (select 1 from public.fee_due_date_changes where school_id = v_school) then
    raise exception '0273: the trail outlived the school it belonged to';
  end if;
end $$;

notify pgrst, 'reload schema';

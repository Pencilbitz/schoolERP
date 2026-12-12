-- =============================================================================
-- 0088 — Staff documents, and the way out of a job.
--
-- A school issues as much paper to its staff as to its children: an experience
-- certificate, a salary certificate, a relieving letter, an identity card for
-- the gate. None of it had anywhere to live. 0084 built the register that
-- holds a document for either kind of person — `issued_documents` already
-- carries `staff_id` — so what is missing is the designs to print from, and the
-- act of leaving that a relieving letter comes out of.
--
-- ── Why staff designs are their own kinds ──────────────────────────────────
-- The alternative is to let staff letters share `kind = 'letter'` with the
-- children's. Then the picker for a teacher's experience certificate offers
-- "Bonafide Certificate", the picker for a child offers "Salary Certificate",
-- and every school's list is twice as long as it should be with half of it
-- inapplicable. Two kinds, two lists, no filtering rule for anybody to get
-- wrong.
--
-- ── Why leaving a job is its own table and not a status change ─────────────
-- `staff.status = 'inactive'` is where this ends, and it is not what happens.
-- Somebody resigns on a date, works a notice, is relieved on another date, and
-- the school wants to know on which of those days each thing happened and who
-- agreed to it — the same shape as a child leaving, and for the same reason:
-- the record of the decision outlives the person's row.
--
-- A member of staff stays ACTIVE until they are relieved, exactly as a child
-- stays on the roll until the certificate is issued. Resignation accepted is
-- not gone: they are teaching on Monday, they are on the timetable, and they
-- are paid.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Designs a school can print for its staff                                */
/* -------------------------------------------------------------------------- */

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'transfer_certificate', 'id_card', 'report_card',
                  'staff_letter', 'staff_id_card'));

/* -------------------------------------------------------------------------- */
/* 2. Leaving a job                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.staff_exits (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  staff_id           uuid not null references public.staff(id) on delete cascade,

  -- The day they stop working, which is rarely the day somebody enters it.
  last_working_day   date not null,
  reason             text not null check (length(btrim(reason)) >= 3),
  -- Where they are going, when they say. Never required: plenty do not.
  destination        text,

  /*
   * requested — raised, and nothing has happened to the person yet
   * approved  — agreed; they may be relieved on the day
   * rejected  — refused, with a note
   * relieved  — the last day has passed, and the staff row is now inactive
   *
   * `relieved` is separate from `approved` for the same reason a transfer
   * certificate is separate from approving an exit: agreeing that somebody may
   * go and taking them off the staff are different days, and the second is the
   * one that removes them from the timetable.
   */
  status             text not null default 'requested'
                       check (status in ('requested', 'approved', 'rejected', 'relieved')),

  relieved_on        date,
  -- What was typed on the relieving letter, keyed by the template token it
  -- answers — conduct, the reason as the school wishes to word it publicly.
  certificate_fields jsonb not null default '{}'::jsonb,

  requested_by       uuid references public.profiles(id) on delete set null,
  requested_at       timestamptz not null default now(),
  decided_by         uuid references public.profiles(id) on delete set null,
  decided_at         timestamptz,
  decision_note      text,
  relieved_by        uuid references public.profiles(id) on delete set null,

  created_at         timestamptz not null default now(),

  constraint staff_exits_relieved_dated
    check (status <> 'relieved' or relieved_on is not null)
);

comment on table public.staff_exits is
  'One member of staff leaving, from the resignation to the day they are '
  'relieved. The staff row stays active until then — they are teaching on '
  'Monday. See 0088.';

-- One open exit per person, mirroring `student_exits_open_uq`: two resignations
-- in flight for the same teacher is a data-entry error, not a state.
create unique index if not exists staff_exits_open_uq
  on public.staff_exits(staff_id)
  where status in ('requested', 'approved');

create index if not exists idx_staff_exits_school
  on public.staff_exits(school_id, requested_at desc);

select public.apply_tenant_rls('staff_exits', 'staff');

/* -------------------------------------------------------------------------- */
/* 3. Being relieved is what makes somebody inactive                          */
/* -------------------------------------------------------------------------- */

/*
 * Done in the database rather than in the action that writes the row, because
 * "inactive" is what every other screen reads — the directory, the timetable,
 * the payroll export — and a staff member marked relieved on one screen while
 * still active on the rest is the defect this exists to prevent. One write, two
 * facts, no window in between.
 */
create or replace function public.apply_staff_relief()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'relieved' and old.status is distinct from 'relieved' then
    update public.staff
       set status = 'inactive'
     where id = new.staff_id;
  end if;

  -- Reversing a relief puts them back. Rare, and it happens: a resignation
  -- withdrawn the same week should not leave somebody off the timetable
  -- because the only path back was a second row nobody knows to create.
  if old.status = 'relieved' and new.status is distinct from 'relieved' then
    update public.staff
       set status = 'active'
     where id = new.staff_id;
  end if;

  return new;
end $$;

drop trigger if exists trg_staff_relief on public.staff_exits;
create trigger trg_staff_relief
  after update of status on public.staff_exits
  for each row execute function public.apply_staff_relief();

/* -------------------------------------------------------------------------- */
/* 4. Who approves a resignation                                              */
/* -------------------------------------------------------------------------- */

alter table public.approval_routes
  drop constraint if exists approval_routes_action_key_check;
alter table public.approval_routes
  add constraint approval_routes_action_key_check
  check (action_key in ('student_exit', 'staff_exit'));

create or replace function public.guard_staff_decider()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_route uuid[];
begin
  v_route := public.approval_route(new.school_id, 'staff_exit');

  if tg_op = 'UPDATE'
     and new.status is distinct from old.status
     and new.status in ('approved', 'rejected')
     and coalesce(array_length(v_route, 1), 0) > 0
     and coalesce(new.decided_by = any (v_route), false) = false then
    raise exception 'This school routes staff exits to a named approver, and this decision is not theirs.'
      using hint = 'Settings -> Approvals names who approves what.';
  end if;

  -- Relieving somebody who was never agreed to is the hole this closes: the
  -- staff row goes inactive on that write, and a status jumped straight from
  -- requested would take a teacher off the timetable with nobody's name on it.
  if tg_op = 'UPDATE'
     and new.status = 'relieved'
     and old.status <> 'approved' then
    raise exception 'A resignation has to be approved before somebody can be relieved.';
  end if;

  return new;
end $$;

drop trigger if exists trg_staff_decider on public.staff_exits;
create trigger trg_staff_decider
  before update on public.staff_exits
  for each row execute function public.guard_staff_decider();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_exit   uuid;
  v_head   uuid;
  v_clerk  uuid;
  v_status text;
begin
  insert into public.schools (name, code) values ('zz-probe-0088', 'zzp0088')
    returning id into v_school;
  insert into public.staff (school_id, first_name, status)
  values (v_school, 'Probe Teacher', 'active') returning id into v_staff;

  select id into v_head from public.profiles order by created_at limit 1;
  select id into v_clerk from public.profiles
   where id is distinct from v_head order by created_at limit 1;

  /* ---- A design exists for staff, and the old kinds survive ------------- */
  insert into public.document_templates (school_id, kind, name, html)
  values (v_school, 'staff_letter', 'Experience Certificate', '<p>{{staff_name}}</p>');
  insert into public.document_templates (school_id, kind, name, html)
  values (v_school, 'staff_id_card', 'Staff Card', '<p>{{staff_name}}</p>');
  insert into public.document_templates (school_id, kind, name, html)
  values (v_school, 'letter', 'Bonafide', '<p>{{student_name}}</p>');

  /* ---- Resigning does not take anybody off the staff -------------------- */
  insert into public.staff_exits (school_id, staff_id, last_working_day, reason)
  values (v_school, v_staff, current_date + 30, 'Moving to another school')
    returning id into v_exit;

  if (select status from public.staff where id = v_staff) <> 'active' then
    raise exception '0088: raising a resignation took somebody off the staff';
  end if;

  -- Two in flight for one person is a mistake, not a state.
  begin
    insert into public.staff_exits (school_id, staff_id, last_working_day, reason)
    values (v_school, v_staff, current_date + 60, 'Second resignation');
    raise exception '0088: two open resignations were allowed for one person';
  exception when others then
    if sqlerrm like '0088:%' then raise; end if;
  end;

  /* ---- Relieving needs an approval first -------------------------------- */
  begin
    update public.staff_exits
       set status = 'relieved', relieved_on = current_date where id = v_exit;
    raise exception '0088: somebody was relieved without the resignation being approved';
  exception when others then
    if sqlerrm like '0088:%' then raise; end if;
  end;

  update public.staff_exits set status = 'approved', decided_by = v_head where id = v_exit;

  if (select status from public.staff where id = v_staff) <> 'active' then
    raise exception '0088: approving a resignation took somebody off the staff early';
  end if;

  /* ---- Being relieved is what makes them inactive ----------------------- */
  update public.staff_exits
     set status = 'relieved', relieved_on = current_date, relieved_by = v_head
   where id = v_exit;

  select status into v_status from public.staff where id = v_staff;
  if v_status <> 'inactive' then
    raise exception '0088: a relieved member of staff is still %', v_status;
  end if;

  -- And reversing it puts them back on the staff.
  update public.staff_exits set status = 'approved' where id = v_exit;
  if (select status from public.staff where id = v_staff) <> 'active' then
    raise exception '0088: reversing a relief left somebody inactive';
  end if;

  /* ---- Routing, where there are two people to route between ------------- */
  if v_head is null or v_clerk is null then
    raise notice
      '0088: fewer than two profiles exist, so the routing assertion was skipped';
  else
    insert into public.approval_routes (school_id, action_key, approver_ids)
    values (v_school, 'staff_exit', array[v_head])
    on conflict (school_id, action_key) do update set approver_ids = excluded.approver_ids;

    update public.staff_exits set status = 'requested', decided_by = null where id = v_exit;

    begin
      update public.staff_exits
         set status = 'approved', decided_by = v_clerk where id = v_exit;
      raise exception '0088: somebody who is not the named approver approved a resignation';
    exception when others then
      if sqlerrm like '0088:%' then raise; end if;
    end;
  end if;

  delete from public.schools where id = v_school;
  raise notice '0088: staff documents and exits verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

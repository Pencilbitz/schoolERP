-- =============================================================================
-- 0261 — the staff exit guard is about the transition, not the resting state.
--
-- 0088 put two rules in `guard_staff_decider`, a BEFORE UPDATE trigger on
-- `staff_exits`. The first is written correctly:
--
--     new.status is distinct from old.status and new.status in (...)
--
-- The second is not:
--
--     new.status = 'relieved' and old.status <> 'approved'
--
-- It reads as "you may not jump straight to relieved", and on a row that is
-- moving it is exactly that. On a row that is ALREADY relieved it is something
-- else entirely: `new.status` is 'relieved' because nothing changed it, and
-- `old.status` is 'relieved', which is not 'approved' — so the trigger raises
-- "A resignation has to be approved before somebody can be relieved" at an
-- update that never touched the status at all.
--
-- The effect is that a relieved exit row is frozen. Every column on it —
-- `certificate_fields`, `relieved_on`, a corrected `destination` — is unwritable
-- for the rest of the school's life, and the error message names a rule the
-- caller did not break, so the failure reads as a bug in whatever was saving.
--
-- Nothing noticed for three modules because nothing had yet tried to write to a
-- relieved exit. The exit letters do: what a clerk types on a relieving letter
-- is kept on the row so the experience certificate issued ten minutes later
-- opens with the same answer, and that write was refused, silently, on the one
-- status where those letters are actually issued.
--
-- ── Why the fix is one clause and not a rewrite ────────────────────────────
-- Because the rule itself is right. Relieving somebody who was never agreed to
-- is the hole 0088 closed, and it stays closed: what changes is that the guard
-- now only inspects a status that is MOVING, exactly as the routing rule three
-- lines above it already does. Same shape, same trigger, one condition.
-- =============================================================================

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
  --
  -- `is distinct from` is what makes it a rule about the MOVE. Without it the
  -- clause also fires on every update to a row that is already relieved, where
  -- the status is not going anywhere and there is nothing to guard. See the
  -- header.
  if tg_op = 'UPDATE'
     and new.status is distinct from old.status
     and new.status = 'relieved'
     and old.status <> 'approved' then
    raise exception 'A resignation has to be approved before somebody can be relieved.';
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_exit   uuid;
  v_head   uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0261', 'zzp0261')
    returning id into v_school;
  insert into public.staff (school_id, first_name, status)
  values (v_school, 'Probe Teacher', 'active') returning id into v_staff;

  select id into v_head from public.profiles order by created_at limit 1;

  insert into public.staff_exits (school_id, staff_id, last_working_day, reason)
  values (v_school, v_staff, current_date + 30, 'Moving to another school')
    returning id into v_exit;

  /* ---- The rule 0088 wrote it for still holds --------------------------- */
  begin
    update public.staff_exits
       set status = 'relieved', relieved_on = current_date where id = v_exit;
    raise exception '0261: somebody was relieved without the resignation being approved';
  exception when others then
    if sqlerrm like '0261:%' then raise; end if;
  end;

  update public.staff_exits set status = 'approved', decided_by = v_head where id = v_exit;
  update public.staff_exits
     set status = 'relieved', relieved_on = current_date, relieved_by = v_head
   where id = v_exit;

  if (select status from public.staff where id = v_staff) <> 'inactive' then
    raise exception '0261: relieving somebody no longer takes them off the staff';
  end if;

  /* ---- And a relieved row is writable again ----------------------------- */
  update public.staff_exits
     set certificate_fields = '{"conduct": "Excellent"}'::jsonb
   where id = v_exit;

  if (select certificate_fields ->> 'conduct' from public.staff_exits where id = v_exit)
     is distinct from 'Excellent' then
    raise exception '0261: a relieved exit row still refuses what a letter typed on it';
  end if;

  -- A column that is not the status, on a relieved row, for the same reason.
  update public.staff_exits set destination = 'Another school' where id = v_exit;

  perform public.purge_school(v_school);
  raise notice '0261: the staff exit guard now judges the move, probe school removed';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0087 — Who approves what.
--
-- A school has several acts that need somebody's agreement — a child leaving, a
-- concession written off, a refund paid out — and until now each of them asked
-- the same weak question: does this person hold the approve grant? In a school
-- with four office staff that means four people who may let a child go, and no
-- answer at all to "who was supposed to look at this one?".
--
-- ── One table, not a column per module ─────────────────────────────────────
-- The first shape of this was `student_settings.exit_approvers`. It worked and
-- it was wrong: the next flow to need routing would have added a second column
-- somewhere else, with its own guard and its own settings screen, and a school
-- would configure "who approves" in three places that could disagree. Routing
-- is one idea, so it is one table keyed by the act being routed.
--
-- ── Named people, not another role ─────────────────────────────────────────
-- Roles already say what somebody MAY do. This says who is EXPECTED to: the
-- head, or the head and the vice-head while she is away. A school naming its
-- approver is naming a person, and a role called "Approver" with one member is
-- that same fact written twice.
--
-- ── No row means what it has always meant ──────────────────────────────────
-- Not "nobody may approve" — anyone holding the approve grant, which is how
-- every school has run until now. A migration that turned silence into a locked
-- register would stop every school that has not read this note.
--
-- ── Being named does not confer the right ──────────────────────────────────
-- The grant is still checked, by the same code as before. Naming somebody
-- without it names somebody who cannot approve, which the settings screen says
-- at the moment of choosing rather than leaving a request waiting on a person
-- the system will refuse.
-- =============================================================================

create table if not exists public.approval_routes (
  school_id   uuid not null references public.schools(id) on delete cascade,

  /*
   * The act being routed. Deliberately a small, checked list rather than free
   * text: a typo in a key is a route that silently applies to nothing, which
   * reads exactly like a school that has not configured one.
   *
   * Only `student_exit` is enforced today. The others are absent rather than
   * present-and-ignored — a stored route that nothing reads is not a feature,
   * it is a promise the school believes has been kept.
   */
  action_key  text not null check (action_key in ('student_exit')),

  approver_ids uuid[] not null default '{}',
  updated_at  timestamptz not null default now(),

  primary key (school_id, action_key)
);

comment on table public.approval_routes is
  'Who this school expects to approve a given act. No row, or an empty list, '
  'means anyone holding the approve grant on the relevant page — how every '
  'school ran before 0087. Being named does not grant the right.';

drop trigger if exists trg_approval_routes_touch on public.approval_routes;
create trigger trg_approval_routes_touch before update on public.approval_routes
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('approval_routes', 'settings');

/*
 * Readable by anyone who can see the register the route governs, not only by
 * whoever may configure it: the exit screen has to be able to say "waiting for
 * Meera Nair" to a clerk who will never open Settings. `apply_tenant_rls` binds
 * writes to the settings grant above; this widens SELECT and nothing else.
 */
drop policy if exists approval_routes_select on public.approval_routes;
create policy approval_routes_select on public.approval_routes
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('students', false))
  );

/* -------------------------------------------------------------------------- */
/* The people a school may name                                               */
/* -------------------------------------------------------------------------- */

/*
 * Definer, because working out who holds a grant means reading the role matrix
 * across the tenant, and a clerk opening a settings screen has no business
 * reading that wholesale. It answers with names and nothing else, and only for
 * a caller who may already read the page in question.
 */
create or replace function public.approval_candidates(p_school_id uuid, p_page_key text)
returns table (id uuid, full_name text, email text, is_admin boolean)
language sql stable security definer set search_path = '' as $$
  select p.id,
         p.full_name,
         p.email,
         p.role = 'admin' as is_admin
    from public.profiles p
    left join public.role_permissions rp
      on rp.role_id = p.role_id and rp.page_key = p_page_key
   where p.school_id = p_school_id
     and p.is_active
     and p.role in ('admin', 'staff', 'teacher')
     -- An admin bypasses the matrix, exactly as `is_school_admin()` does
     -- everywhere else, so they are candidates without a row to prove it.
     and (p.role = 'admin' or coalesce(rp.can_approve, false))
     and p_school_id = public.current_school_id()
     and public.can_access(p_page_key, false)
   order by p.role = 'admin' desc, p.full_name, p.email
$$;

comment on function public.approval_candidates(uuid, text) is
  'People holding the approve grant on one page, for an approver picker. '
  'Names only, and only for a caller who may already read that page.';

revoke all on function public.approval_candidates(uuid, text) from public, anon;
grant execute on function public.approval_candidates(uuid, text) to authenticated;

/** The people a school routes one act to. Empty array when it routes nobody. */
create or replace function public.approval_route(p_school_id uuid, p_action text)
returns uuid[] language sql stable set search_path = '' as $$
  select coalesce(
    (select r.approver_ids
       from public.approval_routes r
      where r.school_id = p_school_id and r.action_key = p_action),
    '{}'::uuid[])
$$;

revoke all on function public.approval_route(uuid, text) from public, anon;
grant execute on function public.approval_route(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* A decision has to come from the person the school named                    */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exit_decider()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_route    uuid[];
  v_required boolean;
begin
  v_route := public.approval_route(new.school_id, 'student_exit');

  select coalesce(s.exit_approval_required, true) into v_required
    from public.student_settings s
   where s.school_id = new.school_id;

  /* ---- A decision recorded on an existing request ----------------------- */
  --
  -- `coalesce(... , false)` rather than `not (x = any(y))`: a decision with NO
  -- decider recorded gives NULL there, NULL is not true, and the guard would
  -- wave it through. A decision nobody is named on is exactly what this rule
  -- exists to refuse.
  if tg_op = 'UPDATE'
     and new.status is distinct from old.status
     and new.status in ('approved', 'rejected')
     and coalesce(array_length(v_route, 1), 0) > 0
     and coalesce(new.decided_by = any (v_route), false) = false then
    raise exception 'This school routes exits to a named approver, and this decision is not theirs.'
      using hint = 'Settings -> Approvals names who approves what.';
  end if;

  /* ---- A request that arrives already approved -------------------------- */
  -- Only legitimate where the school has switched approval off. Without this an
  -- insert could hand itself the approval the rule above exists to route — the
  -- same hole, entered through the other door.
  if tg_op = 'INSERT'
     and new.status = 'approved'
     and coalesce(v_required, true) then
    raise exception 'An exit cannot be created already approved at this school.'
      using hint = 'Raise it, then approve it — or switch approval off under Settings -> Students.';
  end if;

  return new;
end $$;

drop trigger if exists trg_exit_decider on public.student_exits;
create trigger trg_exit_decider
  before insert or update on public.student_exits
  for each row execute function public.guard_exit_decider();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_student uuid;
  v_head    uuid;
  v_clerk   uuid;
  v_exit    uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0087', 'zzp0087')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.students
    (school_id, academic_session_id, first_name, admission_no)
  values (v_school, v_session, 'Probe Child', 'ZZ0087') returning id into v_student;

  insert into public.student_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  /*
   * Two real people, borrowed rather than invented.
   *
   * `decided_by` is a foreign key to profiles, and profiles are rows in
   * auth.users — which a migration has no business creating. So the probe
   * borrows whatever profiles the database already has, and on a database with
   * fewer than two it skips those assertions with a notice rather than faking
   * them: a probe that quietly proves nothing is worse than one that says it
   * could not run.
   */
  select id into v_head from public.profiles order by created_at limit 1;
  select id into v_clerk from public.profiles
   where id is distinct from v_head order by created_at limit 1;

  /* ---- Nothing routed: any decision stands, as it always has ------------ */
  insert into public.student_exits (school_id, student_id, leaving_date, reason)
  values (v_school, v_student, current_date, 'Probe') returning id into v_exit;

  update public.student_exits
     set status = 'approved', decided_by = v_clerk, decided_at = now()
   where id = v_exit;

  if (select status from public.student_exits where id = v_exit) <> 'approved' then
    raise exception '0087: an unrouted school could not approve its own exit';
  end if;

  delete from public.student_exits where id = v_exit;

  if v_head is null or v_clerk is null then
    raise notice
      '0087: fewer than two profiles exist, so the routing assertions were skipped';
  else
    /* ---- Routed: the clerk is refused, the head is not ------------------ */
    insert into public.approval_routes (school_id, action_key, approver_ids)
    values (v_school, 'student_exit', array[v_head])
    on conflict (school_id, action_key) do update set approver_ids = excluded.approver_ids;

    insert into public.student_exits (school_id, student_id, leaving_date, reason)
    values (v_school, v_student, current_date, 'Probe') returning id into v_exit;

    begin
      update public.student_exits
         set status = 'approved', decided_by = v_clerk, decided_at = now()
       where id = v_exit;
      raise exception '0087: somebody who is not the named approver approved an exit';
    exception when others then
      if sqlerrm like '0087:%' then raise; end if;
    end;

    -- And a decision with nobody's name on it is refused too, which is the case
    -- a `not (x = any(y))` test would have let through as NULL.
    begin
      update public.student_exits
         set status = 'approved', decided_by = null, decided_at = now()
       where id = v_exit;
      raise exception '0087: an exit was approved with no decider recorded';
    exception when others then
      if sqlerrm like '0087:%' then raise; end if;
    end;

    update public.student_exits
       set status = 'approved', decided_by = v_head, decided_at = now()
     where id = v_exit;

    if (select status from public.student_exits where id = v_exit) <> 'approved' then
      raise exception '0087: the named approver could not approve';
    end if;

    delete from public.student_exits where id = v_exit;
    delete from public.approval_routes where school_id = v_school;
  end if;

  /* ---- Self-approval only where approval is switched off --------------- */
  begin
    insert into public.student_exits
      (school_id, student_id, leaving_date, reason, status, decided_by)
    values (v_school, v_student, current_date, 'Probe', 'approved', v_clerk);
    raise exception '0087: an exit was created already approved while approval was required';
  exception when others then
    if sqlerrm like '0087:%' then raise; end if;
  end;

  update public.student_settings
     set exit_approval_required = false where school_id = v_school;

  insert into public.student_exits
    (school_id, student_id, leaving_date, reason, status, decided_by)
  values (v_school, v_student, current_date, 'Probe', 'approved', v_clerk)
    returning id into v_exit;

  if (select status from public.student_exits where id = v_exit) <> 'approved' then
    raise exception '0087: a school with approval switched off could not self-approve';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0087: approval routing verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

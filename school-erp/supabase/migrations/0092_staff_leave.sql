-- =============================================================================
-- 0092 — STAFF LEAVE: a reporting head per employee, and the apply/approve flow.
--
-- Two things were missing for "staff apply for leave, their reporting head
-- approves it":
--   * no column recorded who a staff member reports to
--   * no table held a leave request at all — /staff/leave was a static mock
--
-- Approval is scoped to the applicant's reporting head, not to whoever holds
-- the admin `leave_management` grant — a teacher approving their own team's
-- leave should not need the HR page permission. That is exactly the shape
-- `device_tokens` already uses (a bespoke `profile_id = auth.uid()` policy
-- instead of the generated page-permission one from `apply_tenant_rls`), so
-- `leave_requests` gets the same treatment: bespoke RLS keyed off
-- `iam.current_staff_id()`, with the `leave_management` page grant kept only
-- as HR's oversight override.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Reporting head
-- -----------------------------------------------------------------------------
alter table public.staff
  add column if not exists reporting_head_id uuid references public.staff(id) on delete set null;

alter table public.staff
  drop constraint if exists staff_reporting_head_not_self;
alter table public.staff
  add constraint staff_reporting_head_not_self check (reporting_head_id is null or reporting_head_id <> id);

comment on column public.staff.reporting_head_id is
  'Who this employee''s leave requests go to. Null means unassigned — the '
  'employee can still apply, but nobody is scoped to decide it until HR sets one.';

create index if not exists idx_staff_reporting_head
  on public.staff (school_id, reporting_head_id) where reporting_head_id is not null;


-- -----------------------------------------------------------------------------
-- 2. Backfill staff.profile_id for logins created since 0022
--
-- 0022 linked staff to their login by matching email at that moment. Every
-- login minted since then (through `activateStaffAccounts`) never set the
-- column at all: the synthesised sign-in address
-- (`{username}@{code}.staff.local`) never matches `staff.email`, so the
-- one-time email match in 0022 could not have caught it either. Without this,
-- `iam.current_staff_id()` — and therefore this migration's own RLS — cannot
-- find a just-activated employee's own row. Matched on the same username the
-- activation flow used to build both sides of the login.
-- -----------------------------------------------------------------------------
do $$
declare
  v_linked int;
begin
  update public.staff s
     set profile_id = p.id
    from public.profiles p
   where s.profile_id is null
     and s.login_enabled
     and s.username is not null and s.username <> ''
     and p.school_id = s.school_id
     and lower(split_part(p.email, '@', 1)) = lower(s.username)
     and split_part(p.email, '@', 2) like '%.staff.local';

  get diagnostics v_linked = row_count;
  raise notice '0092 backfill: staff.profile_id linked % additional login(s)', v_linked;
end $$;


-- -----------------------------------------------------------------------------
-- 3. leave_requests
-- -----------------------------------------------------------------------------
create table if not exists public.leave_requests (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  staff_id           uuid not null references public.staff(id) on delete cascade,
  -- Snapshot of the applicant's reporting head at the moment they applied, so a
  -- later reassignment does not retroactively move who a pending request is
  -- waiting on.
  reporting_head_id  uuid references public.staff(id) on delete set null,
  leave_type         text not null check (leave_type in (
                        'Casual Leave', 'Sick Leave', 'Earned Leave',
                        'Maternity/Paternity', 'Comp Off', 'Other')),
  start_date         date not null,
  end_date           date not null,
  days               integer not null check (days > 0),
  reason             text,
  status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by         uuid references public.staff(id) on delete set null,
  decided_at         timestamptz,
  decision_note      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (end_date >= start_date)
);

drop trigger if exists trg_leave_requests_touch on public.leave_requests;
create trigger trg_leave_requests_touch before update on public.leave_requests
  for each row execute function public.touch_updated_at();

create index if not exists idx_leave_requests_school
  on public.leave_requests (school_id, created_at desc);
create index if not exists idx_leave_requests_staff
  on public.leave_requests (school_id, staff_id, created_at desc);
create index if not exists idx_leave_requests_head_pending
  on public.leave_requests (school_id, reporting_head_id, status);


-- -----------------------------------------------------------------------------
-- 4. RLS — bespoke, not the generated `apply_tenant_rls` shape
--
--   select: your own requests, requests waiting on you as reporting head, or
--           anyone holding the `leave_management` view grant (HR oversight).
--   insert: only for yourself, and only while you hold at least the
--           `leave_management` view grant — the same bar the nav link renders
--           behind, so applying is not a back door around a school that has
--           deliberately not turned this module on for a role.
--   update: cancel your own pending request; decide one waiting on you as
--           reporting head; or the `leave_management` edit/approve grant, for
--           HR to override or correct a decision.
--   delete: none. A withdrawn request is cancelled, not removed.
--
-- Uses `can_do()` (0014) rather than `can_access()` so the HR override tracks
-- the same `edit` / `approve` grants the app checks with `canEdit()` /
-- `canApprove()`, instead of collapsing them back into one edit bit.
-- -----------------------------------------------------------------------------
alter table public.leave_requests enable row level security;
alter table public.leave_requests force row level security;

drop policy if exists leave_requests_select on public.leave_requests;
create policy leave_requests_select on public.leave_requests for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or reporting_head_id = (select iam.current_staff_id())
      or (select public.can_do('leave_management', 'view'))
    )
  );

drop policy if exists leave_requests_insert on public.leave_requests;
create policy leave_requests_insert on public.leave_requests for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and staff_id = (select iam.current_staff_id())
    and (select public.can_do('leave_management', 'view'))
  );

-- `using` gates which pending row a caller may touch at all; `with check` gates
-- what it may become. They deliberately differ: cancelling moves a row's own
-- `staff_id = me` arm OFF pending and deciding moves the `reporting_head_id =
-- me` arm off it too, so a `with check` copied from `using` would block the
-- very transition the policy exists to allow.
drop policy if exists leave_requests_update on public.leave_requests;
create policy leave_requests_update on public.leave_requests for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (staff_id = (select iam.current_staff_id()) and status = 'pending')
      or (reporting_head_id = (select iam.current_staff_id()) and status = 'pending')
      or (select public.can_do('leave_management', 'edit'))
      or (select public.can_do('leave_management', 'approve'))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (staff_id = (select iam.current_staff_id()) and status = 'cancelled')
      or (reporting_head_id = (select iam.current_staff_id()) and status in ('approved', 'rejected'))
      or (select public.can_do('leave_management', 'edit'))
      or (select public.can_do('leave_management', 'approve'))
    )
  );

notify pgrst, 'reload schema';

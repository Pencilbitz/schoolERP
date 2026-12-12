-- =============================================================================
-- 0624 — THE SCHOOL CHOOSES WHAT THE FAMILY IS TOLD.
--
-- Two decisions a teacher filing an incident has always been making silently,
-- turned into two boxes on the form:
--
--   * `notify_parents`      — send the alert (SMS/email/push) to the families.
--   * `visible_to_parents`  — let the family READ the incident in the portal.
--
-- They are separate because they are separate acts. An alert is a sentence
-- pushed at a phone once, written by `alert-catalogue.ts` and deliberately
-- detail-free ("please speak to the class teacher"). Portal visibility is the
-- record itself, standing on a page the family can re-open next month. A school
-- may well want one without the other: a note to come in and talk, with nothing
-- written down; or a record a parent can look up, with no 9pm text message.
--
-- ── Why the alert was unconditional before, and what changes ──────────────
-- `createIncident` fired `discipline.incident_logged` for every incident, with
-- the school's only control being the alert RULE — on or off for the whole
-- school. That is the wrong altitude: a lunch-queue shove and an assault are
-- both "an incident", and a school that turns the rule off to avoid texting
-- about the first loses the alert for the second. The box moves the decision to
-- the occurrence, where it belongs. The column DEFAULTS to true, so a school
-- that changes nothing keeps the behaviour it has today.
--
-- ── Why visibility defaults to FALSE, and the backfill with it ────────────
-- `description` is written by a teacher for a reviewer. It names other
-- children, it speculates, and it is the school's working note — the 50
-- incidents already in this database were all written on that understanding.
-- Defaulting them visible would publish, retroactively, 50 documents nobody
-- wrote for a parent. So the column is false by default and the FORM is what
-- offers it, ticked, for incidents written from now on with a reader in mind.
--
-- Also here: `parent_conduct`, the portal page key the new /parent/conduct page
-- answers to. ON by default for every Parent role, like `parent_messages`
-- (0568) — the page shows nothing at all until a school ticks an incident, so
-- the grant being on costs a family nothing and saves a school a step.
--
-- Deliberately NOT here: a parent SELECT arm on `discipline_incidents`. The
-- table is gated on the `discipline` page key by `apply_tenant_rls` (0176), and
-- widening that policy with a guardian clause would put a family inside the
-- register a teacher writes in. The portal reads through an elevated loader
-- that discharges the ownership check above the read instead — the same
-- contract `fees/parent-certificate-data.ts` states and for the same reason.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The two flags                                                           */
/* -------------------------------------------------------------------------- */

alter table public.discipline_incidents
  add column if not exists notify_parents     boolean not null default true,
  add column if not exists visible_to_parents boolean not null default false;

comment on column public.discipline_incidents.notify_parents is
  'Ticked on the report form: send `discipline.incident_logged` to the families '
  'of the children involved. Read once, by createIncident, at the moment of '
  'filing — a later change does not re-send and must not be expected to.';

comment on column public.discipline_incidents.visible_to_parents is
  'Ticked on the report form, and flippable afterwards by anyone holding '
  '`discipline` edit: this incident appears on /parent/conduct for the families '
  'of the children involved. False on every row filed before 0624, because '
  'their descriptions were written for a reviewer and not for a parent.';

-- The portal read: one family, newest first, visible rows only. Partial, so it
-- indexes what a parent asks for and not the register a school works in.
create index if not exists idx_discipline_incidents_parent_visible
  on public.discipline_incidents(school_id, occurred_at desc)
  where visible_to_parents;

/* -------------------------------------------------------------------------- */
/* 2. `parent_conduct` — the portal page key                                  */
--
-- The function is REPLACED rather than amended: it is what the trigger on
-- `schools` calls, so a school created tomorrow has to get the new row too.
-- `create or replace` preserves the revoke 0316 put on it — a `drop`+`create`
-- would reset the ACL to Supabase's defaults and hand `anon` execute on a
-- definer writer (the trap recorded in 0545).
/* -------------------------------------------------------------------------- */

create or replace function public.ensure_parent_role_unchecked(p_school_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    array['parent_helpdesk',   't', 't', 'f'],
    -- 0568. Read-only: a delivery record is history, and history is not edited.
    array['parent_messages',   't', 'f', 'f'],
    -- 0624. Read-only for the same reason, one step stronger: a conduct record
    -- is the school's account of what happened, and a family disputing it does
    -- so by talking to the school, not by editing the page.
    array['parent_conduct',    't', 'f', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, code, description, is_system, scope)
    values (p_school_id, 'Parent', 'parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

-- And the Parent roles that already exist — every school on this system was
-- created before this migration, so without this the page would ship invisible
-- in every tenant. `do nothing`, so a school that has already made up its mind
-- keeps its decision.
insert into public.role_permissions
  (school_id, role_id, page_key, can_view, can_edit, can_print)
select r.school_id, r.id, 'parent_conduct', true, false, false
from public.roles r
where r.scope = 'parent'
on conflict (role_id, page_key) do nothing;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* This block runs as the OWNER, for whom `auth.uid()` is null and every       */
/* policy is bypassed — so it can prove the DDL and the grants and nothing     */
/* about what a parent sees. The reading half is `ci:parent` (G11).            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid     oid;
  v_parents int;
  v_missing int;
  v_exposed int;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'discipline_incidents'
       and column_name = 'visible_to_parents'
  ) then
    raise exception '0624: discipline_incidents.visible_to_parents was not added';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'discipline_incidents'
       and column_name = 'notify_parents'
  ) then
    raise exception '0624: discipline_incidents.notify_parents was not added';
  end if;

  -- The backfill premise, asserted rather than assumed: nothing written before
  -- today may have become readable by a family as a side effect of this file.
  select count(*) into v_exposed
    from public.discipline_incidents
   where visible_to_parents and created_at < now() - interval '1 minute';
  if v_exposed > 0 then
    raise exception '0624: % pre-existing incident(s) became parent-visible', v_exposed;
  end if;

  v_oid := to_regprocedure('public.ensure_parent_role_unchecked(uuid)');
  if v_oid is null then
    raise exception '0624: ensure_parent_role_unchecked(uuid) is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0624: replacing ensure_parent_role_unchecked restored anon execute';
  end if;

  select count(*) into v_parents from public.roles where scope = 'parent';
  select count(*) into v_missing
    from public.roles r
   where r.scope = 'parent'
     and not exists (
           select 1 from public.role_permissions rp
            where rp.role_id = r.id and rp.page_key = 'parent_conduct');
  if v_missing > 0 then
    raise exception '0624: % of % Parent roles cannot open the conduct page',
      v_missing, v_parents;
  end if;

  raise notice '0624 ok — % Parent roles may read the incidents their school shares', v_parents;
end $$;

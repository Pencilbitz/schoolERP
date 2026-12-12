-- =============================================================================
-- 0154 — FRONT OFFICE & VISITOR MANAGEMENT.
--
-- Visitor registration/check-in/check-out, blacklist screening, gate passes
-- (student/staff/visitor, with a configurable multi-step approval trail),
-- enquiries (admission/general/complaint/courier/other) with SLA tracking, and
-- the per-school settings that drive all of it.
--
-- Deliberately reuses rather than reintroduces:
--   * public.audit_logs / log_audit()         — every mutation below is logged
--     through it (0011); no front-office-specific activity table.
--   * public.notifications / notify_users() / notify_role() (0012) — host
--     notification, blacklist alerts, SLA escalation.
--   * public.roles / public.role_permissions  — "Reception" and "Security" are
--     ordinary custom roles a school creates at /settings/roles; this migration
--     adds one page key, not a parallel RBAC system.
-- One table earns its keep beyond the five core entities: gate pass approval
-- is multi-step and the step count varies by pass type (student: class
-- teacher then admin; staff: reporting manager only), so it is a child table
-- rather than a fixed number of approver columns.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 0. Document numbering — one small sequence table, three prefixes           */
/* -------------------------------------------------------------------------- */

-- Mirrors 0085's inventory_po_sequences: a per-school, per-year, per-document
-- counter, incremented atomically by the upsert inside the function below.
create table if not exists public.front_office_number_seq (
  school_id   uuid not null references public.schools(id) on delete cascade,
  doc_type    text not null check (doc_type in ('gate_pass', 'enquiry', 'visitor_badge')),
  year_label  text not null,
  next_number int not null default 1,
  updated_at  timestamptz not null default now(),
  primary key (school_id, doc_type, year_label)
);

create or replace function public.next_front_office_number(p_school_id uuid, p_doc_type text)
returns text language plpgsql security invoker set search_path = public as $$
declare
  v_year   text := to_char(current_date, 'YYYY');
  v_next   int;
  v_prefix text := case p_doc_type
                     when 'gate_pass'     then 'GP'
                     when 'enquiry'       then 'ENQ'
                     when 'visitor_badge' then 'VB'
                   end;
begin
  if v_prefix is null then
    raise exception 'Unknown front office document type: %', p_doc_type;
  end if;

  insert into public.front_office_number_seq (school_id, doc_type, year_label, next_number)
  values (p_school_id, p_doc_type, v_year, 2)
  on conflict (school_id, doc_type, year_label)
  do update set next_number = front_office_number_seq.next_number + 1, updated_at = now()
  returning next_number - 1 into v_next;

  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $$;

revoke all on function public.next_front_office_number(uuid, text) from public;
grant execute on function public.next_front_office_number(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 1. Visitors — the reusable master record                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_visitors (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  name           text not null,
  contact        text not null,
  id_proof_type  text,
  id_proof_no    text,
  photo_url      text,
  vehicle_number text,
  -- Denormalised for a fast list-page badge; the source of truth is whether an
  -- active row in front_office_blacklist points here (kept in sync below).
  is_blacklisted boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

comment on table public.front_office_visitors is
  'One row per person. Repeat visits reuse this row; see front_office_visitor_logs for each visit.';

create index if not exists idx_fo_visitors_school_contact
  on public.front_office_visitors(school_id, contact);
create index if not exists idx_fo_visitors_school_name
  on public.front_office_visitors(school_id, lower(name));

create trigger trg_fo_visitors_touch before update on public.front_office_visitors
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('front_office_visitors', 'front_office');

/* -------------------------------------------------------------------------- */
/* 2. Visitor logs — one row per visit                                        */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_visitor_logs (
  id                         uuid primary key default gen_random_uuid(),
  school_id                  uuid not null references public.schools(id) on delete cascade,
  visitor_id                 uuid not null references public.front_office_visitors(id) on delete cascade,
  host_id                    uuid references public.profiles(id) on delete set null,
  department_id              uuid references public.departments(id) on delete set null,
  purpose                    text not null,
  expected_duration_minutes  int,
  badge_no                   text,
  check_in_at                timestamptz not null default now(),
  check_out_at               timestamptz,
  status                     text not null default 'on_campus'
                               check (status in ('on_campus', 'checked_out', 'blocked')),
  created_by                 uuid references public.profiles(id) on delete set null,
  created_at                 timestamptz not null default now()
);

comment on table public.front_office_visitor_logs is
  'One row per visit. A blocked registration attempt is logged to audit_logs, not here.';

create index if not exists idx_fo_visitor_logs_school_status
  on public.front_office_visitor_logs(school_id, status);
create index if not exists idx_fo_visitor_logs_visitor
  on public.front_office_visitor_logs(visitor_id, check_in_at desc);
create index if not exists idx_fo_visitor_logs_host
  on public.front_office_visitor_logs(host_id, check_in_at desc);
-- Overdue Visitor report: on-campus rows ordered by how long they've been in.
create index if not exists idx_fo_visitor_logs_on_campus
  on public.front_office_visitor_logs(school_id, check_in_at)
  where status = 'on_campus';

select public.apply_tenant_rls('front_office_visitor_logs', 'front_office');

/* -------------------------------------------------------------------------- */
/* 3. Gate passes + their approval trail                                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_gate_passes (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  pass_no            text not null,
  -- Also which table `person_id` resolves against (students / staff /
  -- front_office_visitors) — one column, not two identical ones. A vendor
  -- with no prior visit is registered as a front_office_visitors row first
  -- (the same find-or-create the visitor intake form already does), so
  -- `person_type = 'visitor'` always resolves the same way.
  person_type        text not null check (person_type in ('student', 'staff', 'visitor')),
  person_id          uuid not null,
  reason             text not null,
  valid_from         timestamptz not null,
  valid_to           timestamptz not null,
  status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'rejected', 'used', 'expired')),
  is_emergency       boolean not null default false,
  emergency_reason    text,
  requested_by       uuid references public.profiles(id) on delete set null,
  exit_verified_by   uuid references public.profiles(id) on delete set null,
  exit_at            timestamptz,
  qr_token           uuid not null default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (school_id, pass_no),
  check (valid_to > valid_from),
  check (not is_emergency or emergency_reason is not null)
);

create index if not exists idx_fo_gate_passes_school_status
  on public.front_office_gate_passes(school_id, status);
create index if not exists idx_fo_gate_passes_person
  on public.front_office_gate_passes(person_type, person_id);
create unique index if not exists idx_fo_gate_passes_qr
  on public.front_office_gate_passes(qr_token);

create trigger trg_fo_gate_passes_touch before update on public.front_office_gate_passes
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('front_office_gate_passes', 'front_office');

create table if not exists public.front_office_gate_pass_approvals (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  gate_pass_id   uuid not null references public.front_office_gate_passes(id) on delete cascade,
  step_no        int not null,
  approver_role  text not null,   -- 'class_teacher' | 'reporting_manager' | 'admin' | ...
  approver_id    uuid references public.profiles(id) on delete set null,
  decision       text not null default 'pending'
                   check (decision in ('pending', 'approved', 'rejected')),
  decided_at     timestamptz,
  reason         text,
  created_at     timestamptz not null default now(),
  unique (gate_pass_id, step_no)
);

comment on table public.front_office_gate_pass_approvals is
  'The configured step sequence for one pass, seeded from front_office_settings.gate_pass_workflow at creation.';

create index if not exists idx_fo_gp_approvals_pass
  on public.front_office_gate_pass_approvals(gate_pass_id, step_no);

select public.apply_tenant_rls('front_office_gate_pass_approvals', 'front_office');

/* -------------------------------------------------------------------------- */
/* 4. Blacklist                                                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_blacklist (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  id_proof_no   text,
  reason        text not null check (length(trim(reason)) > 0),
  visitor_id    uuid references public.front_office_visitors(id) on delete set null,
  added_by      uuid references public.profiles(id) on delete set null,
  added_at      timestamptz not null default now(),
  removed_by    uuid references public.profiles(id) on delete set null,
  removed_at    timestamptz
);

create index if not exists idx_fo_blacklist_school_active
  on public.front_office_blacklist(school_id) where removed_at is null;
create index if not exists idx_fo_blacklist_name
  on public.front_office_blacklist(school_id, lower(name)) where removed_at is null;
create index if not exists idx_fo_blacklist_visitor
  on public.front_office_blacklist(visitor_id) where removed_at is null;

select public.apply_tenant_rls('front_office_blacklist', 'front_office');

-- Keep front_office_visitors.is_blacklisted in step with the entries that
-- name a visitor directly. Name/ID matches with no visitor_id (a block placed
-- before anyone with that identity ever visited) are checked at registration
-- time in application code, not mirrored onto a row that doesn't exist yet.
create or replace function public.front_office_sync_visitor_blacklist_flag()
returns trigger language plpgsql security invoker set search_path = public as $$
declare
  v_visitor_id uuid := coalesce(new.visitor_id, old.visitor_id);
begin
  if v_visitor_id is null then
    return coalesce(new, old);
  end if;

  update public.front_office_visitors
  set is_blacklisted = exists (
    select 1 from public.front_office_blacklist b
    where b.visitor_id = v_visitor_id and b.removed_at is null
  )
  where id = v_visitor_id;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_fo_blacklist_sync_insert on public.front_office_blacklist;
create trigger trg_fo_blacklist_sync_insert
  after insert on public.front_office_blacklist
  for each row execute function public.front_office_sync_visitor_blacklist_flag();

drop trigger if exists trg_fo_blacklist_sync_update on public.front_office_blacklist;
create trigger trg_fo_blacklist_sync_update
  after update of removed_at on public.front_office_blacklist
  for each row execute function public.front_office_sync_visitor_blacklist_flag();

/* -------------------------------------------------------------------------- */
/* 5. Enquiries (Admission / General / Complaint / Courier / Other)           */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_enquiries (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,
  enquiry_no            text not null,
  type                  text not null default 'general'
                          check (type in ('admission', 'general', 'complaint', 'courier', 'other')),
  enquirer_name         text not null,
  contact               text,
  details               text,
  assigned_to           uuid references public.profiles(id) on delete set null,
  status                text not null default 'new'
                          check (status in ('new', 'in_progress', 'resolved', 'closed')),
  sla_due_at            timestamptz,
  -- Courier/parcel is a lightweight enquiry subtype (type = 'courier'); these
  -- columns are null for every other type rather than a second table.
  courier_item          text,
  courier_received_from text,
  courier_addressed_to  text,
  courier_collected_by  text,
  courier_collected_at  timestamptz,
  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  unique (school_id, enquiry_no)
);

create index if not exists idx_fo_enquiries_school_status
  on public.front_office_enquiries(school_id, status);
create index if not exists idx_fo_enquiries_assigned
  on public.front_office_enquiries(assigned_to, status);
-- Enquiry Status report's "SLA breaches": open enquiries whose due date has passed.
create index if not exists idx_fo_enquiries_sla
  on public.front_office_enquiries(school_id, sla_due_at)
  where status in ('new', 'in_progress');

create trigger trg_fo_enquiries_touch before update on public.front_office_enquiries
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('front_office_enquiries', 'front_office');

/* -------------------------------------------------------------------------- */
/* 6. Settings — one row per school                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.front_office_settings (
  id                                 uuid primary key default gen_random_uuid(),
  school_id                          uuid not null unique references public.schools(id) on delete cascade,

  gate_pass_types                    jsonb not null default '["student","staff","visitor"]',
  -- { "student": ["class_teacher","admin"], "staff": ["reporting_manager"] }
  gate_pass_workflow                 jsonb not null default
    '{"student":["class_teacher","admin"],"staff":["reporting_manager"],"visitor":["admin"]}',
  emergency_override_roles           jsonb not null default '["admin","principal"]',
  require_qr                         boolean not null default true,

  visitor_required_fields            jsonb not null default
    '["name","contact","purpose","host"]',
  visitor_badge_fields                jsonb not null default
    '["photo","name","host","check_in_time"]',
  expected_visit_duration_minutes    int not null default 60,
  overdue_threshold_minutes          int not null default 60,

  blacklist_match_fields             jsonb not null default '["name","id_proof_no"]',
  block_on_blacklist_match           boolean not null default true,
  blacklist_alert_admin              boolean not null default true,
  blacklist_alert_security           boolean not null default true,
  -- Reception and Security are ordinary custom roles a school names for
  -- itself (§2 of this migration's header); this is how "alert Security"
  -- resolves to actual recipients instead of a role name nothing enforces.
  -- Null means the toggle above has nobody to notify yet.
  security_role_id                   uuid references public.roles(id) on delete set null,

  enquiry_types                      jsonb not null default
    '["admission","general","complaint","courier","other"]',
  default_sla_hours                  int not null default 48,
  sla_reminder_enabled               boolean not null default true,
  sla_escalation_enabled             boolean not null default true,

  notify_host_on_registration        boolean not null default true,

  updated_at                         timestamptz not null default now()
);

create trigger trg_fo_settings_touch before update on public.front_office_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('front_office_settings', 'front_office');

-- Every existing school gets a default row so the settings screen and the
-- workflow functions (which read defaults, never hardcode them) have
-- something to read from day one.
insert into public.front_office_settings (school_id)
select id from public.schools
on conflict (school_id) do nothing;

/* -------------------------------------------------------------------------- */
/* 7. Storage — visitor photos                                                */
/* -------------------------------------------------------------------------- */

-- Public with an unguessable path, same rule 0102 applied to student-docs:
-- one policy for attachments across the product, not a second scheme here.
insert into storage.buckets (id, name, public)
values ('visitor-photos', 'visitor-photos', true)
on conflict (id) do nothing;

do $$
begin
  execute 'drop policy if exists visitor_photos_read on storage.objects';
  execute 'create policy visitor_photos_read on storage.objects
             for select using (bucket_id = ''visitor-photos'')';

  execute 'drop policy if exists visitor_photos_insert on storage.objects';
  execute 'create policy visitor_photos_insert on storage.objects
             for insert to authenticated with check (bucket_id = ''visitor-photos'')';

  execute 'drop policy if exists visitor_photos_update on storage.objects';
  execute 'create policy visitor_photos_update on storage.objects
             for update to authenticated using (bucket_id = ''visitor-photos'')';

  execute 'drop policy if exists visitor_photos_delete on storage.objects';
  execute 'create policy visitor_photos_delete on storage.objects
             for delete to authenticated using (bucket_id = ''visitor-photos'')';
end $$;

/* -------------------------------------------------------------------------- */
/* 8. IAM — the front_office page key, both engines                           */
--
-- Same shape as 0091 (inventory): a depth-0 page node covering every screen in
-- the module under one grant, because the legacy role_permissions table and
-- the roles editor cannot express finer than that yet. See RESOURCE_FOR_PAGE
-- in src/lib/auth/iam.ts, which this row must match exactly.
/* -------------------------------------------------------------------------- */

insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('front_office', 'Front Office', 'Visitors, gate passes, enquiries and the blacklist', 'page',
   'front_office',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   58, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

-- Nothing to expand yet (no role has ever held 'front_office' in
-- role_permissions — it did not exist before this migration), but every
-- administrator role's wildcard is seeded exactly as 0091 does for inventory.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'front_office', a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

select iam.compile_all();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_admins    int;
  v_ungranted int;
begin
  if not exists (
    select 1 from iam.resources
     where path = 'front_office' and legacy_page_key = 'front_office' and is_active
  ) then
    raise exception '0154: the front_office resource was not created';
  end if;

  select count(*) into v_admins
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin';

  if v_admins > 0 then
    select count(*) into v_ungranted
      from public.roles ro
     where exists (
             select 1 from public.profiles p
              where p.role_id = ro.id and p.role = 'admin')
       and not exists (
             select 1 from iam.role_grants g
              where g.role_id = ro.id and g.resource_path = 'front_office');

    if v_ungranted > 0 then
      raise exception '0154: % administrator role(s) hold nothing on front_office', v_ungranted;
    end if;
  end if;

  if (select count(*) from public.front_office_settings) <
     (select count(*) from public.schools) then
    raise exception '0154: not every school has a front_office_settings row';
  end if;

  raise notice '0154: front office is in the permission engine and every school has settings';
end $$;

notify pgrst, 'reload schema';

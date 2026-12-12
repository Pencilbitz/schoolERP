-- =============================================================================
-- 0017 — IAM SPINE, PART 1: the schema, the vocabulary, the resource tree.
--
-- Phase I-1 of docs/architecture/iam/18-data-model-and-delivery.md.
--
-- This migration adds NO behaviour. Nothing reads `iam.*` yet; `can_access()`
-- and `can_do()` remain the only gates and are untouched. What it establishes
-- is the vocabulary every later migration speaks:
--
--   * one schema (`iam`) for identity infrastructure, separate from business
--     data in `public`, so it can be granted, audited and reasoned about as a
--     unit — and so a `search_path` mistake is loud rather than silent;
--   * 12 actions, closed set (ADR-I1);
--   * 10 scopes, ordered by breadth so "narrowest wins" is a comparison
--     rather than a case statement (ADR-I2);
--   * one resource tree — every permissible thing (menu, page, section, field,
--     button, report, widget, API route) is a dotted path in ONE table, so
--     `iam.employees.*` grants a subtree and `deny iam.employees.fields.salary`
--     carves exactly one hole out of it.
--
-- `iam.resources` is a VENDOR catalogue, not tenant data: the same tree for
-- every school, seeded here, read by all, written by none. Grants against it
-- are per-tenant; the vocabulary is not.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create schema if not exists iam;

grant usage on schema iam to authenticated, anon, service_role;

alter default privileges in schema iam
  grant select on tables to authenticated;
alter default privileges in schema iam
  grant execute on functions to authenticated;

comment on schema iam is
  'Identity and access infrastructure. A table belongs here if the permission '
  'engine reads it to make a decision, or if it exists only to record who did '
  'what. Things a school *has* (students, staff, fees) stay in public.';

-- -----------------------------------------------------------------------------
-- Shared helpers.
--
-- These duplicate `public.current_school_id()` rather than calling it, on
-- purpose: every function in this schema is `set search_path = ''` with fully
-- qualified names, and mixing that with functions that carry
-- `set search_path = public` produces behaviour that depends on which one you
-- entered through. One convention, applied without exception.
-- -----------------------------------------------------------------------------

create or replace function iam.current_school_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select school_id from public.profiles where id = (select auth.uid())
$$;

create or replace function iam.current_role_text()
returns text language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = (select auth.uid())
$$;

-- Retained for I-1 only. `iam.can()` (0019) short-circuits on this exactly as
-- `can_access()` does today, which is what makes the cutover bit-identical.
-- I-2 replaces it with School Admin and Super Admin roles holding real `*`
-- grants, and this function is dropped. Two authorities is a defect; it is
-- kept for one phase so that the phase changes nothing observable.
create or replace function iam.is_admin_bypass()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select role from public.profiles where id = (select auth.uid()))
      in ('admin', 'super_admin'),
    false)
$$;

create or replace function iam.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- Used by append-only tables (audit, in I11). Named here because it is shared.
create or replace function iam.deny_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception '%.% is append-only (attempted %)',
    tg_table_schema, tg_table_name, tg_op
    using errcode = '55000';
end $$;

grant execute on function iam.current_school_id()  to authenticated;
grant execute on function iam.current_role_text()  to authenticated;
grant execute on function iam.is_admin_bypass()    to authenticated;

-- -----------------------------------------------------------------------------
-- The 12 actions.
--
-- A closed set, held as rows rather than a check constraint so the permission
-- matrix UI has something to render and `role_grants.action` has something to
-- reference. Adding a thirteenth requires an ADR, not an insert: every verb
-- added here multiplies the width of every matrix screen in the product.
--
-- "Download" is `export`. "Publish" is `configure`. "Run" is `invoke`.
-- "Assign" is `edit` on the assignment resource.
-- -----------------------------------------------------------------------------
create table if not exists iam.actions (
  action      text primary key,
  label       text not null,
  description text not null,
  sort_order  smallint not null
);

insert into iam.actions (action, label, description, sort_order) values
  ('view',      'View',      'Open and read',                                10),
  ('create',    'Create',    'Add a new record',                             20),
  ('edit',      'Edit',      'Change an existing record',                    30),
  ('delete',    'Delete',    'Remove a record',                              40),
  ('approve',   'Approve',   'Sign off — never implied by edit',             50),
  ('reject',    'Reject',    'Refuse a submission — paired with approve',    60),
  ('export',    'Export',    'Take data out as a file',                      70),
  ('import',    'Import',    'Bring data in from a file',                    80),
  ('print',     'Print',     'Generate a printable document',                90),
  ('share',     'Share',     'Give another person access to one record',    100),
  ('configure', 'Configure', 'Change how the feature itself behaves',       110),
  ('invoke',    'Invoke',    'Trigger a job, run a report, call an action', 120)
on conflict (action) do update set
  label = excluded.label,
  description = excluded.description,
  sort_order = excluded.sort_order;

-- -----------------------------------------------------------------------------
-- The 10 scopes.
--
-- `breadth` exists so that "narrowest wins on ties" (ADR-I3) is `order by
-- breadth desc limit 1` instead of a case statement repeated in four places.
-- 0 is the widest.
--
-- `none` is never granted directly — it is what a `deny` resolves to.
-- -----------------------------------------------------------------------------
create table if not exists iam.scopes (
  scope       text primary key,
  label       text not null,
  description text not null,
  breadth     smallint not null unique,
  needs_binding boolean not null default false
);

insert into iam.scopes (scope, label, description, breadth, needs_binding) values
  ('all',        'All records',      'Every record in the tenant',                  0, false),
  ('trust',      'Trust',            'Every school in the trust',                  10, true),
  ('school',     'School',           'This school',                                20, false),
  ('campus',     'Campus',           'Named campuses',                             30, true),
  ('branch',     'Branch',           'Named branches',                             40, true),
  ('department', 'Department',       'Named departments and their children',       50, true),
  ('class',      'Class',            'Named classes and sections',                 60, true),
  ('assigned',   'Assigned to me',   'Records this user is assigned to',           70, false),
  ('own',        'Own records',      'Records this user owns or is the subject of',80, false),
  ('none',       'None',             'Nothing — the result of an explicit deny',   90, false)
on conflict (scope) do update set
  label = excluded.label,
  description = excluded.description,
  breadth = excluded.breadth,
  needs_binding = excluded.needs_binding;

-- -----------------------------------------------------------------------------
-- The resource tree.
--
-- One table for menus, pages, sections, fields, buttons, reports, widgets and
-- API routes, addressed by dotted path. The alternative — the brief's literal
-- reading, eight parallel permission tables — cannot be queried together,
-- cannot be rendered as one matrix, and cannot express "everything under
-- students except the Aadhaar column".
--
-- `legacy_page_key` is the bridge to `role_permissions.page_key`. Migration
-- 0018 expands every existing grant against these nodes, which is what makes
-- the cutover behaviour-preserving.
-- -----------------------------------------------------------------------------
create table if not exists iam.resources (
  path            text primary key,
  label           text not null,
  description     text,
  kind            text not null
                    check (kind in ('root','module','page','section','field',
                                    'action','report','widget','nav','api')),
  module_code     text,                       -- 'M1' … 'M17' for the IAM slice
  legacy_page_key text,                       -- maps to role_permissions.page_key
  allowed_actions text[] not null default '{view}',
  sort_order      integer not null default 0,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),

  -- Derived, so they cannot disagree with `path`.
  parent_path text generated always as (
    case
      when strpos(reverse(path), '.') = 0 then null
      else left(path, length(path) - strpos(reverse(path), '.'))
    end
  ) stored,

  depth smallint generated always as (
    (length(path) - length(replace(path, '.', '')))::smallint
  ) stored
);

comment on table iam.resources is
  'Vendor catalogue of every permissible thing, as a dotted path. Global, not '
  'per-tenant: the vocabulary is the same for every school, the grants are not.';

comment on column iam.resources.legacy_page_key is
  'The pre-IAM role_permissions.page_key this node replaces. Null for nodes '
  'that had no equivalent. Read by migration 0018 and by the shadow-mode '
  'comparison in src/lib/auth/iam.ts.';

create index if not exists idx_resources_parent   on iam.resources (parent_path);
create index if not exists idx_resources_legacy   on iam.resources (legacy_page_key)
  where legacy_page_key is not null;
create index if not exists idx_resources_depth    on iam.resources (depth);
-- Prefix matching (`path like 'students.%'`) is how subtree inheritance is
-- resolved. text_pattern_ops makes that an index scan rather than a seq scan.
create index if not exists idx_resources_prefix   on iam.resources (path text_pattern_ops);

-- One legacy page maps to exactly one node, or the 0018 expansion would
-- duplicate grants.
create unique index if not exists uq_resources_legacy
  on iam.resources (legacy_page_key) where legacy_page_key is not null;

-- -----------------------------------------------------------------------------
-- Seed.
--
-- Two roots' worth: the IAM slice (M1–M17, this phase's subject) and the
-- business modules that already exist and whose grants 0018 migrates.
--
-- `allowed_actions` is derived from `kind` rather than listed per row — a field
-- node has no meaningful `approve`, and a matrix that renders twelve checkboxes
-- on every node is the unusable thing this tree exists to avoid.
-- -----------------------------------------------------------------------------
with seed(path, label, kind, module_code, legacy_page_key, sort_order) as (values
  -- ===== IAM root =========================================================
  ('iam',                       'Identity & Access',        'root',   null,  null, 900),

  ('iam.employees',             'Employees',                'module', 'M1',  'staff', 910),
  ('iam.employees.list',        'Employee directory',       'page',   'M1',  null, 911),
  ('iam.employees.detail',      'Employee record',          'page',   'M1',  null, 912),
  ('iam.employees.lifecycle',   'Joining, confirmation, exit','page', 'M1',  null, 913),
  ('iam.employees.import',      'Bulk import',              'page',   'M1',  null, 914),
  ('iam.employees.fields',      'Sensitive fields',         'section','M1',  null, 915),
  ('iam.employees.fields.salary',        'Salary and grade','field',  'M1',  null, 916),
  ('iam.employees.fields.identity',      'Identity numbers','field',  'M1',  null, 917),
  ('iam.employees.fields.bank',          'Bank details',    'field',  'M1',  null, 918),
  ('iam.employees.fields.medical',       'Medical details', 'field',  'M1',  null, 919),
  ('iam.employees.fields.contact',       'Personal contact','field',  'M1',  null, 920),
  ('iam.employees.actions',     'Employee actions',         'section','M1',  null, 921),
  ('iam.employees.actions.terminate',    'Terminate',       'action', 'M1',  null, 922),
  ('iam.employees.actions.rehire',       'Rehire',          'action', 'M1',  null, 923),
  ('iam.employees.actions.confirm',      'Confirm probation','action','M1',  null, 924),
  ('iam.employees.actions.transfer',     'Transfer',        'action', 'M1',  null, 925),

  ('iam.users',                 'User accounts',            'module', 'M2',  'accounts', 930),
  ('iam.users.list',            'User list',                'page',   'M2',  null, 931),
  ('iam.users.detail',          'User detail',              'page',   'M2',  null, 932),
  ('iam.users.invite',          'Invitations',              'page',   'M2',  null, 933),
  ('iam.users.lifecycle',       'Activate, suspend, archive','page',  'M2',  null, 934),
  ('iam.users.merge',           'Merge duplicates',         'action', 'M2',  null, 935),
  ('iam.users.impersonate',     'Impersonate',              'action', 'M2',  null, 936),
  ('iam.users.fields',          'Sensitive fields',         'section','M2',  null, 937),
  ('iam.users.fields.email',    'Email address',            'field',  'M2',  null, 938),
  ('iam.users.fields.phone',    'Phone number',             'field',  'M2',  null, 939),

  ('iam.roles',                 'Roles',                    'module', 'M3',  'roles', 940),
  ('iam.roles.list',            'Role list',                'page',   'M3',  null, 941),
  ('iam.roles.detail',          'Role detail',              'page',   'M3',  null, 942),
  ('iam.roles.assign',          'Assign roles to users',    'page',   'M3',  null, 943),
  ('iam.roles.delegate',        'Delegate a role',          'action', 'M3',  null, 944),
  ('iam.roles.template',        'Role templates',           'page',   'M3',  null, 945),

  ('iam.permissions',           'Permissions',              'module', 'M4',  null, 950),
  ('iam.permissions.matrix',    'Permission matrix',        'page',   'M4',  null, 951),
  ('iam.permissions.grant',     'Grant a permission',       'action', 'M4',  null, 952),
  ('iam.permissions.revoke',    'Revoke a permission',      'action', 'M4',  null, 953),
  ('iam.permissions.scope',     'Set scope',                'action', 'M4',  null, 954),
  ('iam.permissions.simulate',  'Simulate a user',          'page',   'M4',  null, 955),
  ('iam.permissions.sod',       'Separation of duties',     'page',   'M4',  null, 956),

  ('iam.org',                   'Organisation',             'module', 'M5',  'departments', 960),
  ('iam.org.tree',              'Org chart',                'page',   'M5',  null, 961),
  ('iam.org.unit',              'Org unit',                 'page',   'M5',  null, 962),
  ('iam.org.move',              'Move a unit',              'action', 'M5',  null, 963),
  ('iam.org.merge',             'Merge units',              'action', 'M5',  null, 964),
  ('iam.org.head',              'Assign a head',            'action', 'M11', null, 965),
  ('iam.org.settings',          'Department settings',      'page',   'M11', null, 966),
  ('iam.org.designation',       'Designations',             'page',   'M11', null, 967),
  ('iam.org.grade',             'Grades',                   'page',   'M11', null, 968),

  ('iam.auth',                  'Authentication',           'module', 'M6',  null, 970),
  ('iam.auth.policy',           'Sign-in policy',           'page',   'M6',  null, 971),
  ('iam.auth.password_policy',  'Password policy',          'page',   'M6',  null, 972),
  ('iam.auth.mfa',              'Multi-factor',             'page',   'M6',  null, 973),
  ('iam.auth.oauth',            'Google sign-in',           'page',   'M6',  null, 974),
  ('iam.auth.reset',            'Reset a password',         'action', 'M6',  null, 975),

  ('iam.sessions',              'Sessions',                 'module', 'M7',  null, 980),
  ('iam.sessions.list',         'Active sessions',          'page',   'M7',  null, 981),
  ('iam.sessions.terminate',    'Terminate a session',      'action', 'M7',  null, 982),
  ('iam.sessions.devices',      'Trusted devices',          'page',   'M7',  null, 983),
  ('iam.sessions.impersonation','Impersonation log',        'page',   'M7',  null, 984),

  ('iam.security',              'Security',                 'module', 'M8',  null, 990),
  ('iam.security.settings',     'Security settings',        'page',   'M8',  null, 991),
  ('iam.security.ip_rules',     'IP rules',                 'page',   'M8',  null, 992),
  ('iam.security.rate_limits',  'Rate limits',              'page',   'M8',  null, 993),
  ('iam.security.blocks',       'Blocks',                   'page',   'M8',  null, 994),
  ('iam.security.alerts',       'Security alerts',          'page',   'M8',  null, 995),
  ('iam.security.rollback',     'Roll back a change',       'action', 'M8',  null, 996),
  ('iam.security.break_glass',  'Emergency access',         'action', 'M8',  null, 997),

  ('iam.documents',             'Employee documents',       'module', 'M9',  null, 1000),
  ('iam.documents.list',        'Document list',            'page',   'M9',  null, 1001),
  ('iam.documents.upload',      'Upload',                   'action', 'M9',  null, 1002),
  ('iam.documents.verify',      'Verify',                   'action', 'M9',  null, 1003),
  ('iam.documents.download',    'Download',                 'action', 'M9',  null, 1004),
  ('iam.documents.types',       'Document types',           'page',   'M9',  null, 1005),
  ('iam.documents.bulk',        'Bulk operations',          'page',   'M9',  null, 1006),

  ('iam.approvals',             'Approvals',                'module', 'M10', null, 1010),
  ('iam.approvals.rules',       'Approval rules',           'page',   'M10', null, 1011),
  ('iam.approvals.requests',    'Approval requests',        'page',   'M10', null, 1012),
  ('iam.approvals.delegate',    'Delegate approval',        'action', 'M10', null, 1013),
  ('iam.approvals.matrix',      'Approval matrix',          'page',   'M10', null, 1014),

  ('iam.shifts',                'Shifts',                   'module', 'M12', null, 1020),
  ('iam.shifts.patterns',       'Shift patterns',           'page',   'M12', null, 1021),
  ('iam.shifts.assignments',    'Shift assignments',        'page',   'M12', null, 1022),
  ('iam.shifts.roster',         'Roster',                   'page',   'M12', null, 1023),
  ('iam.shifts.rotation',       'Rotation cycles',          'page',   'M12', null, 1024),
  ('iam.shifts.holidays',       'Holiday calendars',        'page',   'M12', null, 1025),

  ('iam.devices',               'Biometric devices',        'module', 'M13', null, 1030),
  ('iam.devices.registry',      'Device registry',          'page',   'M13', null, 1031),
  ('iam.devices.enrolment',     'Enrolment',                'page',   'M13', null, 1032),
  ('iam.devices.credentials',   'Credential mapping',       'page',   'M13', null, 1033),
  ('iam.devices.consent',       'Biometric consent',        'page',   'M13', null, 1034),
  ('iam.devices.sync',          'Sync logs',                'page',   'M13', null, 1035),

  ('iam.notifications',         'Notifications',            'module', 'M14', null, 1040),
  ('iam.notifications.policy',  'Notification policy',      'page',   'M14', null, 1041),
  ('iam.notifications.templates','Templates',               'page',   'M14', null, 1042),
  ('iam.notifications.suppressions','Suppressions',         'page',   'M14', null, 1043),

  ('iam.audit',                 'Audit trail',              'module', 'M15', 'audit_logs', 1050),
  ('iam.audit.read',            'Read the trail',           'page',   'M15', null, 1051),
  ('iam.audit.read_access',     'Read the access log',      'page',   'M15', null, 1052),
  ('iam.audit.verify',          'Verify integrity',         'action', 'M15', null, 1053),
  ('iam.audit.export',          'Export the trail',         'action', 'M15', null, 1054),
  ('iam.audit.configure',       'Audit settings',           'page',   'M15', null, 1055),
  ('iam.audit.hold',            'Legal holds',              'page',   'M15', null, 1056),
  ('iam.audit.revert',          'Revert a change',          'action', 'M15', null, 1057),

  ('iam.reports',               'Reports',                  'module', 'M16', null, 1060),
  ('iam.reports.read',          'Report catalogue',         'page',   'M16', null, 1061),
  ('iam.reports.workforce',     'Workforce reports',        'report', 'M16', null, 1062),
  ('iam.reports.organisation',  'Organisation reports',     'report', 'M16', null, 1063),
  ('iam.reports.access_review', 'Access review',            'report', 'M16', null, 1064),
  ('iam.reports.security',      'Security reports',         'report', 'M16', null, 1065),
  ('iam.reports.compliance',    'Compliance reports',       'report', 'M16', null, 1066),
  ('iam.reports.statutory',     'Statutory returns',        'report', 'M16', null, 1067),
  ('iam.reports.configuration', 'Configuration reports',    'report', 'M16', null, 1068),
  ('iam.reports.schedule',      'Scheduled reports',        'page',   'M16', null, 1069),
  ('iam.reports.configure',     'Report settings',          'page',   'M16', null, 1070),

  ('iam.dashboard',             'Dashboard',                'module', 'M17', null, 1080),
  ('iam.dashboard.view',        'View the dashboard',       'page',   'M17', null, 1081),
  ('iam.dashboard.configure',   'Dashboard policy',         'page',   'M17', null, 1082),
  ('iam.dashboard.publish_layout','Publish a layout',       'action', 'M17', null, 1083),

  -- ===== Existing business modules ========================================
  -- These carry the legacy page keys that 0018 migrates. Their subtrees are
  -- deliberately shallow: this phase does not model another module's internals.
  ('dashboard',                 'Dashboard',                'page',   null, 'dashboard', 10),

  ('admission',                 'Admissions',               'module', null,  null, 20),
  ('admission.enquiries',       'Enquiries & pipeline',     'page',   null, 'admissions', 21),
  ('admission.fees',            'Application fees',         'page',   null, 'admission_fees', 22),
  ('admission.forms',           'Forms & templates',        'page',   null, 'admission_forms', 23),

  ('students',                  'Students',                 'module', null,  null, 30),
  ('students.list',             'Student list',             'page',   null, 'students', 31),
  ('students.letters',          'Student letters',          'page',   null, 'student_letters', 32),

  ('academics',                 'Academics',                'module', null,  null, 40),
  ('academics.sessions',        'Sessions & classes',       'page',   null, 'academics', 41),
  ('academics.subjects',        'Subjects',                 'page',   null, 'subjects', 42),
  ('academics.timetable',       'Timetable & calendar',     'page',   null, 'timetable', 43),
  ('academics.attendance',      'Attendance',               'page',   null, 'attendance', 44),
  ('academics.promotion',       'Promotion',                'page',   null, 'promotion', 45),

  ('fees',                      'Fees',                     'module', null,  null, 50),
  ('fees.configuration',        'Fee configuration',        'page',   null, 'fees', 51),

  ('communication',             'Communication',            'module', null,  null, 60),
  ('communication.notices',     'Notices & campaigns',      'page',   null, 'communication', 61),

  ('settings',                  'Settings',                 'module', null,  null, 70),
  ('settings.school',           'School settings',          'page',   null, 'settings', 71),
  ('settings.integrations',     'Integrations',             'page',   null, 'integrations', 72),
  ('settings.subscription',     'Subscription & usage',     'page',   null, 'subscription', 73)
)
insert into iam.resources (path, label, kind, module_code, legacy_page_key, sort_order, allowed_actions)
select
  s.path, s.label, s.kind, s.module_code, s.legacy_page_key, s.sort_order,
  case s.kind
    when 'field'   then array['view','edit','export']
    when 'action'  then array['invoke','approve','reject']
    when 'section' then array['view','edit','export']
    when 'report'  then array['view','export','print','invoke','configure','share']
    when 'widget'  then array['view','configure']
    when 'nav'     then array['view']
    when 'api'     then array['view','create','edit','delete','invoke']
    else array['view','create','edit','delete','approve','reject',
               'export','import','print','share','configure','invoke']
  end
from seed s
on conflict (path) do update set
  label           = excluded.label,
  kind            = excluded.kind,
  module_code     = excluded.module_code,
  legacy_page_key = excluded.legacy_page_key,
  sort_order      = excluded.sort_order,
  allowed_actions = excluded.allowed_actions;

-- -----------------------------------------------------------------------------
-- Integrity: every non-root node's parent must exist, or subtree inheritance
-- silently stops working for that branch. Checked here rather than by an FK
-- because the seed inserts in one statement and an FK would force ordering.
-- -----------------------------------------------------------------------------
do $$
declare v_orphans text;
begin
  select string_agg(path, ', ' order by path) into v_orphans
  from iam.resources r
  where r.parent_path is not null
    and not exists (select 1 from iam.resources p where p.path = r.parent_path);

  if v_orphans is not null then
    raise exception 'Resource tree has orphan nodes (parent missing): %', v_orphans;
  end if;
end $$;

-- Every action named in allowed_actions must be one of the 12.
do $$
declare v_bad text;
begin
  select string_agg(distinct a, ', ') into v_bad
  from iam.resources r, unnest(r.allowed_actions) a
  where not exists (select 1 from iam.actions x where x.action = a);

  if v_bad is not null then
    raise exception 'Unknown actions in resource tree: %', v_bad;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- RLS.
--
-- The catalogue is world-readable to signed-in users — hiding the vocabulary
-- hides nothing, since the grants are what matter, and the permission matrix
-- has to render nodes the viewer does not hold. Writes are service-role only:
-- this is vendor data, shipped by migration, never edited by a tenant.
-- -----------------------------------------------------------------------------
alter table iam.resources enable row level security;
alter table iam.actions   enable row level security;
alter table iam.scopes    enable row level security;

drop policy if exists resources_read on iam.resources;
create policy resources_read on iam.resources
  for select to authenticated using (is_active);

drop policy if exists actions_read on iam.actions;
create policy actions_read on iam.actions
  for select to authenticated using (true);

drop policy if exists scopes_read on iam.scopes;
create policy scopes_read on iam.scopes
  for select to authenticated using (true);

grant select on iam.resources, iam.actions, iam.scopes to authenticated;

-- -----------------------------------------------------------------------------
-- Path helpers. Used by the compile step in 0019 and by the matrix UI.
-- -----------------------------------------------------------------------------

-- Does a grant on `p_granted` cover `p_target`? Exact match, or ancestor.
--   covers('students', 'students.list')      → true
--   covers('students.list', 'students')      → false
--   covers('student', 'students.list')       → false  (not a path boundary)
create or replace function iam.path_covers(p_granted text, p_target text)
returns boolean language sql immutable parallel safe set search_path = '' as $$
  select p_target = p_granted or p_target like p_granted || '.%'
$$;

-- Every ancestor of a path, widest first, including the path itself.
--   ancestors('iam.employees.fields.salary')
--     → {iam, iam.employees, iam.employees.fields, iam.employees.fields.salary}
create or replace function iam.path_ancestors(p_path text)
returns text[] language sql immutable parallel safe set search_path = '' as $$
  select array_agg(acc order by length(acc))
  from (
    select string_agg(part, '.') over (order by ord rows between unbounded preceding and current row) as acc
    from unnest(string_to_array(p_path, '.')) with ordinality as t(part, ord)
  ) s
$$;

grant execute on function iam.path_covers(text, text)  to authenticated;
grant execute on function iam.path_ancestors(text)     to authenticated;

notify pgrst, 'reload schema';

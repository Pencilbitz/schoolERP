-- =============================================================================
-- 0154 — HEALTH & MEDICAL PAGE RESOURCE.
--
-- The module is intentionally a separate permission from the general student
-- list: medical information is confidential and should be grantable to a nurse,
-- principal, or administrator without granting access to every student workflow.
-- =============================================================================

insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('students.health', 'Health & Medical',
   'Confidential student health records, checkups, and incident follow-up',
   'page', 'health',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   34, true)
on conflict (path) do update
  set label = excluded.label,
      description = excluded.description,
      legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      is_active = true;

-- Administrators retain their existing full-access behaviour in the new IAM
-- engine. Other roles receive no implicit medical access; a school can grant
-- this resource explicitly to its nurse or principal role.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  roles.school_id, roles.id, 'students.health', actions.action,
  'allow', 'school', 'system',
  'School Admin wildcard for confidential health records'
from public.roles
join public.profiles on profiles.role_id = roles.id and profiles.role = 'admin'
cross join iam.actions
on conflict (role_id, resource_path, action) do nothing;

 do $$
begin
  if not exists (
    select 1 from iam.resources
     where path = 'students.health'
       and legacy_page_key = 'health'
       and is_active
  ) then
    raise exception '0154: health resource was not registered';
  end if;
end $$;

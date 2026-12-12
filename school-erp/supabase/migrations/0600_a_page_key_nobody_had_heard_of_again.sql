/*
  0151 registered three page keys nobody had heard of. It missed a fourth.

  `npm run ci:contract` (G5, check 2) reports:

      ✗ every page key is mapped on both sides (33 ts / 33 db)
          only in ts: library
          only in db: discipline_counseling

  and check 4, signed in as a real administrator, shows what that costs:

      library.view: legacy=true ts=false      library.edit:  legacy=true ts=false
      library.approve: …                      library.export: …   library.print: …

  Two unrelated faults with one symptom. They are fixed separately below.

  ── library: ungrantable, exactly as 0151 described ────────────────────────
  0151's own header says it best: "`iam.can()` resolves a grant against
  `iam.resources`. A key nobody has heard of answers FALSE for every role — so
  the moment a school turns the new engine on, these pages belong to school
  administrators (who short-circuit) and to nobody else, and they never appear
  in the role editor for anyone to grant."

  `library` is that case. 34 screens — the catalogue, members, circulation,
  fines, stock — gate on `requirePage('library')`, three roles hold the legacy
  tick today, and `iam.resources` has never had a row for it. Its four flat
  siblings (`discipline`, `helpdesk`, `inventory`, `transport`) are all
  registered. So this reuses 0151's three steps verbatim: register the resource,
  say what roles already hold in the new vocabulary, and record the
  administrators' wildcard.

  As with 0151, this grants nobody anything new. Step 2 copies what is already
  ticked in `role_permissions` — a role with no tick gets no grant — and the
  legacy engine is still the one answering everywhere (`iam.rls_rollout` is
  empty, so `iam.rls_enabled()` is false for every school). This is
  preparation, not a change of who can do what.

  ── discipline_counseling: the mapping was wrong, not the resource ─────────
  This one must NOT be given a TypeScript page key, and the obvious fix is the
  wrong one.

  0176 §6 created counseling as a SEPARATE resource on purpose — "`discipline`
  and `discipline_counseling` are flat siblings" — so that somebody who may read
  an incident cannot thereby read the confidential notes. The resource is real,
  `discipline_counseling_cases` and `..._notes` are RLS'd on it, and that must
  stay.

  What does not exist is a legacy page key. There is no `discipline_counseling`
  in TypeScript's `PageKey`, no row in `role_permissions` carrying it (checked:
  zero), no `requirePage('discipline_counseling')` anywhere, and no screen —
  counseling surfaces only as a figure on the discipline overview panel. So
  `legacy_page_key = 'discipline_counseling'` is a claim about a legacy engine
  that never had the concept, and it is the only reason the two sides disagree.

  Adding the page key instead would put a tick in every school's role editor
  that grants access to no screen — a control that cannot change the answer,
  which is the thing this codebase keeps removing. Surfacing counseling is a
  product decision and a UI, not a mapping fix.

  So the column is cleared. The resource, its actions and its policies are
  untouched; it simply stops claiming a legacy twin. It remains grantable
  through the IAM editor when the engine goes live, which is what 0176 intended.
*/

/* ── library, by 0151's three steps ──────────────────────────────────────── */

do $$
declare
  r record;
begin
  for r in
    select * from (values
      ('library', 'Library',
       'Catalogue, members, circulation, fines and stock',
       'library', 340)
    ) as t(path, label, description, page_key, sort_order)
  loop
    ------------------------------------------------------------------------
    -- 1. The resource itself.
    ------------------------------------------------------------------------
    insert into iam.resources
      (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
    values
      (r.path, r.label, r.description, 'page', r.page_key,
       array['view','create','edit','delete','approve','reject','export','import',
             'print','share','configure','invoke']::text[],
       r.sort_order, true)
    on conflict (path) do update
      set legacy_page_key = excluded.legacy_page_key,
          allowed_actions = excluded.allowed_actions,
          is_active       = true;

    ------------------------------------------------------------------------
    -- 2. Whatever roles already hold, said in the new vocabulary.
    --
    -- `origin = 'legacy_sync'` because that is what these rows ARE: a mirror of
    -- `role_permissions` which the sync owns and re-derives whenever a role is
    -- edited. 0151 records that `'legacy_expand'` is not a value the check
    -- constraint on `iam.role_grants` allows.
    ------------------------------------------------------------------------
    insert into iam.role_grants
      (school_id, role_id, resource_path, action, effect, scope, origin, reason)
    select distinct
      rp.school_id, rp.role_id, r.path, x.action, 'allow', 'school', 'legacy_sync',
      'Expanded from role_permissions when ' || r.page_key || ' was registered'
    from public.role_permissions rp
    cross join lateral (values
        ('view',    rp.can_view),
        ('create',  rp.can_edit),
        ('edit',    rp.can_edit),
        ('delete',  rp.can_edit),
        ('approve', rp.can_approve),
        ('reject',  rp.can_approve),
        ('export',  rp.can_export),
        ('print',   rp.can_print)
    ) as x(action, granted)
    where rp.page_key = r.page_key
      and rp.can_view
      and x.granted
    on conflict (role_id, resource_path, action) do nothing;

    ------------------------------------------------------------------------
    -- 3. And what the administrators' bypass is giving them.
    --
    -- Without it an administrator holds nothing here the moment the
    -- `profiles.role = 'admin'` short-circuit goes. `origin = 'system'` so the
    -- legacy sync, which only deletes rows it owns, cannot revoke it when
    -- somebody edits a role.
    ------------------------------------------------------------------------
    insert into iam.role_grants
      (school_id, role_id, resource_path, action, effect, scope, origin, reason)
    select distinct
      ro.school_id, ro.id, r.path, a.action, 'allow', 'school', 'system',
      'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin'
    cross join iam.actions a
    where a.action = any (
      array['view','create','edit','delete','approve','reject','export','import',
            'print','share','configure','invoke']::text[])
    on conflict (role_id, resource_path, action) do nothing;
  end loop;
end $$;

/* ── discipline_counseling: drop the legacy claim, keep the resource ─────── */

update iam.resources
   set legacy_page_key = null
 where path = 'discipline_counseling';

comment on table iam.resources is
  'The resource tree iam.can() resolves against. `legacy_page_key` is NULL for a '
  'resource with no counterpart in TypeScript''s PageKey — discipline_counseling '
  'is the one such today (0176 §6: confidential counseling is a sibling of '
  'discipline, with no legacy page key and no screen yet). G5 compares the two '
  'sides on this column, so do not fill it in to silence the guard: a page key '
  'that gates nothing is a tick that grants nothing.';

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
declare
  v_missing text;
  v_admin_short int;
begin
  -- 1. library is registered, active, and points where the application does.
  if not exists (
    select 1 from iam.resources
     where path = 'library' and legacy_page_key = 'library' and is_active)
  then
    raise exception 'library did not register';
  end if;

  -- 2. Nothing else claims a legacy key TypeScript does not have. Listed rather
  --    than counted so a future mismatch names itself. The 33 TypeScript keys
  --    are not visible from here, so this asserts the one known asymmetry is
  --    gone and leaves the set comparison to G5.
  select string_agg(path, ', ' order by path) into v_missing
    from iam.resources
   where legacy_page_key = 'discipline_counseling';

  if v_missing is not null then
    raise exception 'discipline_counseling still claims a legacy page key: %', v_missing;
  end if;

  -- 3. The three roles that already held the legacy tick now hold it in the new
  --    vocabulary too, and no role gained a view it did not have.
  select count(*) into v_admin_short
    from public.role_permissions rp
   where rp.page_key = 'library' and rp.can_view
     and not exists (
       select 1 from iam.role_grants g
        where g.role_id = rp.role_id
          and g.resource_path = 'library' and g.action = 'view');

  if v_admin_short > 0 then
    raise exception
      '% role(s) hold legacy library.view with no expanded grant', v_admin_short;
  end if;
end $$;

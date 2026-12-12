-- =============================================================================
-- 0152 — TWO RESOURCES AT THE WRONG ADDRESS.
--
-- 0151 registered the three page keys G5 had been failing on, and put two of
-- them in the wrong place: `leave_management` at `iam.employees.leave` and
-- `communication_chat` at `communication.chat`. Sensible-looking paths, and both
-- wrong, because TypeScript had already declared where they go —
-- `RESOURCE_FOR_PAGE` in `src/lib/auth/iam.ts` says `iam.leave` and
-- `communication_chat`, with a comment on the second saying in as many words
-- that it is waiting for a migration to insert the matching resource.
--
-- ── Why a near-miss here is worse than the gap it replaced ────────────────
-- Before 0151 the resources did not exist, and `iam.can()` answered false for
-- everybody — visibly wrong, and exactly what G5 reported. After 0151 they
-- existed at addresses nothing looks up: TypeScript resolves `communication_chat`
-- to `communication_chat`, finds no node, and answers false, while the database
-- holds a perfectly good grant at `communication.chat` that nothing will ever
-- ask for. A gap announces itself. A near-miss looks like a working feature.
--
-- ── Why TypeScript is the one that decides ───────────────────────────────
-- `RESOURCE_FOR_PAGE` is the map every screen goes through, and it is checked
-- against this table by G5 on every build. Where the two disagree, the one that
-- is already wired into the product wins, and the migration moves.
-- =============================================================================

do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- wrong path (0151), the path TypeScript actually resolves, its key, sort
      ('iam.employees.leave', 'iam.leave',          'leave_management',   926),
      ('communication.chat',  'communication_chat', 'communication_chat',  62)
    ) as t(wrong_path, right_path, page_key, sort_order)
  loop
    if not exists (select 1 from iam.resources where path = r.wrong_path) then
      -- Already corrected, or 0151 never ran here. Either way there is nothing
      -- to move, and re-running must not fail.
      continue;
    end if;

    ------------------------------------------------------------------------
    -- The same resource, at the address the product looks it up by.
    --
    -- `uq_resources_legacy` makes a page key unique across resources — one key,
    -- one node, which is the constraint that stops `iam.can()` ever having two
    -- answers for one page. It also means the key has to be RELEASED before it
    -- can be claimed, so the old row is stripped of it first rather than the
    -- new row being inserted alongside.
    ------------------------------------------------------------------------
    update iam.resources set legacy_page_key = null where path = r.wrong_path;

    insert into iam.resources
      (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
    select r.right_path, label, description, kind, r.page_key,
           allowed_actions, r.sort_order, true
      from iam.resources where path = r.wrong_path
    on conflict (path) do update
      set legacy_page_key = excluded.legacy_page_key,
          allowed_actions = excluded.allowed_actions,
          is_active       = true;

    ------------------------------------------------------------------------
    -- The grants move with it. Re-deriving them from `role_permissions` would
    -- work today and would quietly drop anything granted directly in the new
    -- engine since 0151 — few rows, but "few" is not "none" and the difference
    -- is somebody's access.
    ------------------------------------------------------------------------
    insert into iam.role_grants
      (school_id, role_id, resource_path, action, effect, scope, origin, reason)
    select school_id, role_id, r.right_path, action, effect, scope, origin, reason
      from iam.role_grants where resource_path = r.wrong_path
    on conflict (role_id, resource_path, action) do nothing;

    delete from iam.role_grants where resource_path = r.wrong_path;

    ------------------------------------------------------------------------
    -- And the wrong address goes, so no later reader can find two answers.
    ------------------------------------------------------------------------
    delete from iam.resources where path = r.wrong_path;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  r record;
  v_dupes text;
begin
  ---------------------------------------------------------------------------
  -- The three keys sit at the three addresses TypeScript resolves. Spelled out
  -- rather than derived, because the whole failure being fixed here was a path
  -- that looked reasonable and was not the one the product uses.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      ('student_leave',      'students.leave'),
      ('leave_management',   'iam.leave'),
      ('communication_chat', 'communication_chat')
    ) as t(page_key, path)
  loop
    if not exists (
      select 1 from iam.resources
       where path = r.path and legacy_page_key = r.page_key and is_active
    ) then
      raise exception
        '0152: page key % is not registered at %, which is where the product looks',
        r.page_key, r.path;
    end if;
  end loop;

  -- The old addresses are gone, not merely shadowed.
  if exists (
    select 1 from iam.resources
     where path in ('iam.employees.leave', 'communication.chat')
  ) then
    raise exception '0152: a resource is still registered at its 0151 address';
  end if;

  -- And no key has two homes. `uq_resources_legacy` already forbids it; asked
  -- again here because this migration deliberately moves keys between rows, and
  -- a constraint dropped by some later migration should fail THIS check rather
  -- than surface as a page that answers differently on two requests.
  select string_agg(d.legacy_page_key, ', ') into v_dupes
    from (select legacy_page_key from iam.resources
           where legacy_page_key is not null and is_active
           group by legacy_page_key having count(*) > 1) d;
  if v_dupes is not null then
    raise exception '0152: more than one resource claims the page key(s): %', v_dupes;
  end if;

  -- No grant left pointing at an address that no longer exists.
  if exists (
    select 1 from iam.role_grants g
     left join iam.resources res on res.path = g.resource_path
     where res.path is null
  ) then
    raise exception '0152: a role grant points at a resource that does not exist';
  end if;

  raise notice '0152: verified - three keys at the paths TypeScript resolves, old addresses gone';
end $$;

notify pgrst, 'reload schema';

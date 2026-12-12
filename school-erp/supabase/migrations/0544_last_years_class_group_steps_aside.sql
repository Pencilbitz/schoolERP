-- =============================================================================
-- 0544 — last year's class group steps aside
--
-- ── The duplicate nobody would be able to tell apart ───────────────────────
-- A class chat group is pinned to a SECTION (`conversations.sync_section_id`),
-- a section belongs to a class, and `classes.academic_session_id` means a
-- section belongs to exactly one academic year. `sync_section_chat_group`
-- names the group `<class> - <section>` and nothing else.
--
-- So when a school opens a new year, `copySessionStructure()` inserts a fresh
-- section per class, `trg_sync_section_chat_group` fires on each insert, and
-- the school gets a SECOND group called "Grade 1 - A". Both live, both in
-- everyone's sidebar, identical in the list, one of them belonging to a class
-- that no longer meets. There is no way to tell them apart and no way to put
-- the old one away: `conversations.archived_at` has existed since 0116 and is
-- written by NOTHING — no migration, no server action — and `listConversations`
-- never read it either, so even setting it by hand would have changed nothing.
--
-- Latent rather than live when this was written: every tenant has sections in
-- exactly one year (DEMO, DEMO01, GREEN, TEST, ZZT1, ZZT2, DEV — all 1), so no
-- duplicate names exist yet. DEMO's 2027-28 session has one class and no
-- sections, which makes adding a section to it the one-step reproduction. This
-- is fixed before a school meets it rather than after.
--
-- ── The state is DERIVED, never remembered ─────────────────────────────────
-- The rule is one sentence: **a class group is archived exactly when its
-- section's academic year is not the school's active year.** It is computed
-- from `academic_sessions.is_active` every time rather than stored as a
-- decision somebody has to remember to make, which is the same reasoning 0509
-- gives for stamping a message's year from a trigger instead of asking fifteen
-- writers to do it.
--
-- It is enforced in the two places the answer can change:
--
--   * `sync_section_chat_group` stamps it when it CREATES a group, so building
--     next year's structure in January does not put a second live "Grade 1 - A"
--     in anybody's sidebar for the three months before that year starts; and
--   * a trigger on `academic_sessions.is_active` reconciles the whole school
--     when the year turns, which is the moment the answer flips for every
--     group at once.
--
-- ── Why the turn of the year, and not the making of the section ────────────
-- Because a school builds next year's classes months early. Archiving last
-- year's group the moment the new section appeared would close the group a
-- class is still using, in January, for a year that ends in April. The section
-- existing and the year being current are two different facts, and only the
-- second one should move a group out of the sidebar.
--
-- ── A school with no active year is left alone ─────────────────────────────
-- `reconcile_class_chat_groups` returns early when no session is active. The
-- rule needs an active year to mean anything — with none there is nothing to
-- disambiguate against — and a tenant mid-setup should not find every class
-- group archived because it has not ticked a year yet. GREEN is exactly this
-- shape today: one session, `is_active = false`, one class group. It stays
-- visible, and the day GREEN activates a year the trigger settles it.
--
-- ── Reversible, because activating a year is ───────────────────────────────
-- The reconciler sets `archived_at` and clears it, so switching the active year
-- back restores last year's groups rather than stranding them. Any single
-- `archived_at` this migration set can be undone by the same rule that set it.
--
-- ── What the sidebar does with it ──────────────────────────────────────────
-- `listConversations` now folds `archived_at` into the `archived` flag the UI
-- has understood since 0116, so an archived class group leaves the "All" list
-- and appears under the sidebar's existing "Archived" filter — the history is
-- still there, it is just not in the way. A second field, `archivedBySchool`,
-- keeps the two kinds of archive apart so the per-user Archive/Unarchive item
-- does not offer to undo something it cannot. No new screen, no new filter.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The reconciler — the rule, in one place                                 */
/* -------------------------------------------------------------------------- */

create or replace function public.reconcile_class_chat_groups(p_school uuid)
returns int
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_active  uuid;
  v_changed int;
begin
  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = p_school
     and a.is_active
   limit 1;

  -- No active year: the rule has nothing to measure against. See the header.
  if v_active is null then
    return 0;
  end if;

  with target as (
    select c.id,
           (k.academic_session_id is distinct from v_active) as should_archive
      from public.conversations c
      join public.sections s on s.id = c.sync_section_id
      join public.classes  k on k.id = s.class_id
     where c.school_id = p_school
       and c.group_kind = 'class'
  ),
  moved as (
    update public.conversations c
       set archived_at = case when t.should_archive then now() else null end
      from target t
     where c.id = t.id
       -- Only the ones actually on the wrong side of the rule, so a re-run
       -- does not restamp every archived group with a fresh timestamp.
       and t.should_archive <> (c.archived_at is not null)
    returning c.id
  )
  select count(*) into v_changed from moved;

  return v_changed;
end
$function$;

comment on function public.reconcile_class_chat_groups(uuid) is
  'Archives a school''s class chat groups whose academic year is not the '
  'active one, and un-archives those whose year is. Derived state — called '
  'from the academic_sessions.is_active trigger and by sync_section_chat_group '
  'when it creates a group. Returns rows changed. See 0544.';

/*
 * Trigger-only, and therefore revoked from every signed-in role rather than
 * guarded with `assert_tenant`.
 *
 * The first draft of this migration granted it to `authenticated`, and
 * `ci:sharding` refused it on sight — correctly. It is `security definer`, it
 * takes a school id, it uses that id without checking it, and it WRITES. An
 * authenticated user could have called it with a neighbour's school id and
 * archived or un-archived that school's class groups. That is the same defect
 * 0541 fixed in `sync_guardians_from_students` and 0287 is named after, written
 * fresh, in the migration that was cleaning up after it.
 *
 * `assert_tenant` is deliberately NOT the remedy here. Its only caller is
 * §2's trigger, which fires while a school administrator activates a year —
 * and a definer function called from inside another definer function is
 * authorised by that function's owner, not by the grants below, so removing the
 * grant costs the trigger nothing. Adding `assert_tenant` on top would cost it
 * something: a `super_admin` has `school_id` null, `assert_tenant` has no
 * super-admin exemption, and the year would fail to turn for whoever it did
 * apply to. A door nobody can open needs no lock inside it.
 *
 * Verified after applying, the way the guard's own notes require:
 *
 *     select has_function_privilege('authenticated', oid, 'EXECUTE')
 *       or   has_function_privilege('anon', oid, 'EXECUTE')
 *       from pg_proc where proname = 'reconcile_class_chat_groups';   -- false
 */
revoke all on function public.reconcile_class_chat_groups(uuid) from public, anon, authenticated;


/* -------------------------------------------------------------------------- */
/* 2. The year turning reconciles the school                                  */
/*                                                                            */
/* AFTER, not BEFORE: `trg_single_active_session` (0002) is a BEFORE trigger   */
/* that clears `is_active` on the school's other sessions, and this has to run */
/* once that has settled or it would read the old active year.                 */
/* -------------------------------------------------------------------------- */

create or replace function public.trg_reconcile_class_chat_groups_fn()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.reconcile_class_chat_groups(new.school_id);
  return null;
end
$function$;

drop trigger if exists trg_reconcile_class_chat_groups on public.academic_sessions;
create trigger trg_reconcile_class_chat_groups
  after insert or update of is_active on public.academic_sessions
  for each row when (new.is_active)
  execute function public.trg_reconcile_class_chat_groups_fn();


/* -------------------------------------------------------------------------- */
/* 3. A group is born on the right side of the rule                           */
/*                                                                            */
/* Reproduced from the live definition (0155) with two changes and no others:  */
/* the header select reads the section's academic year, and the INSERT stamps  */
/* `archived_at`. The membership sync below it is untouched.                   */
/*                                                                            */
/* Only the INSERT stamps it. The subsequent syncs run on every student and    */
/* staff edit, and recomputing the archive state on each would be work done    */
/* thousands of times to answer a question that changes once a year — §2 owns  */
/* the transition.                                                            */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_section_chat_group(p_section_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_section     record;
  v_name        text;
  v_conv_id     uuid;
  v_active      uuid;
  v_archived_at timestamptz;
begin
  select s.school_id, s.class_teacher_id, s.name as section_name,
         c.name as class_name, c.academic_session_id
    into v_section
    from public.sections s
    join public.classes c on c.id = s.class_id
   where s.id = p_section_id;

  if not found then
    return; -- section gone (hard-deleted, or a bad id) — nothing to sync
  end if;

  v_name := v_section.class_name || ' - ' || v_section.section_name;

  select id into v_conv_id
    from public.conversations
   where sync_section_id = p_section_id and group_kind = 'class';

  if v_conv_id is null then
    -- Born archived if this section's year is not the one the school is
    -- standing in. A school building next year's classes early does not get a
    -- second live "Grade 1 - A" in the sidebar months before that year starts.
    select a.id into v_active
      from public.academic_sessions a
     where a.school_id = v_section.school_id and a.is_active
     limit 1;

    v_archived_at := case
      when v_active is not null
       and v_section.academic_session_id is distinct from v_active then now()
      else null
    end;

    insert into public.conversations (school_id, kind, name, group_kind, sync_section_id, send_policy, archived_at)
    values (v_section.school_id, 'group', v_name, 'class', p_section_id, 'admins_only', v_archived_at)
    returning id into v_conv_id;
  else
    update public.conversations set name = v_name where id = v_conv_id and name is distinct from v_name;
  end if;

  -- Drop synced members no longer eligible (teacher reassigned, student left
  -- the section, login disabled/deactivated, ...).
  with removed as (
    delete from public.conversation_participants cp
     where cp.conversation_id = v_conv_id
       and cp.is_synced = true
       and cp.profile_id not in (
         select st.profile_id from public.staff st
          where st.id = v_section.class_teacher_id and st.profile_id is not null and st.status = 'active'
         union
         select s.profile_id from public.students s
          where s.section_id = p_section_id and s.profile_id is not null and s.status = 'active'
       )
    returning cp.profile_id
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_out', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from removed;

  -- Add/refresh the current target set. `distinct on` collapses the
  -- pathological case of one profile matching both branches (a staff
  -- account's profile also linked to a student row in this same section) to
  -- a single row before the insert — `ON CONFLICT DO UPDATE` errors outright
  -- ("command cannot affect row a second time") if the same conflict target
  -- appears twice in one statement, and admin beats member when it happens.
  with upserted as (
    insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
    select v_conv_id, x.profile_id, x.role, true
      from (
        select distinct on (profile_id) profile_id, role
          from (
            select st.profile_id, 'admin' as role
              from public.staff st
             where st.id = v_section.class_teacher_id and st.profile_id is not null and st.status = 'active'
            union all
            select s.profile_id, 'member' as role
              from public.students s
             where s.section_id = p_section_id and s.profile_id is not null and s.status = 'active'
          ) candidates
         order by profile_id, (role = 'admin') desc
      ) x
    on conflict (conversation_id, profile_id) do update set role = excluded.role, is_synced = true
    returning profile_id, (xmax = 0) as inserted
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_in', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from upserted
   where inserted;
end $$;


/* -------------------------------------------------------------------------- */
/* 4. Settle every school once                                                */
/*                                                                            */
/* Expected to change nothing today, and that IS the check: no tenant has      */
/* sections in two years, so no class group is on the wrong side of the rule   */
/* yet. A non-zero count here would mean a stale group already existed.        */
/* -------------------------------------------------------------------------- */

do $$
declare
  s       record;
  v_n     int;
  v_total int := 0;
begin
  for s in select id, code from public.schools loop
    v_n := public.reconcile_class_chat_groups(s.id);
    if v_n > 0 then
      raise notice '0544: %: % class group(s) moved', s.code, v_n;
    end if;
    v_total := v_total + v_n;
  end loop;
  raise notice '0544: backfill settled % class group(s) across every school.', v_total;
end $$;


/* -------------------------------------------------------------------------- */
/* 5. Self-verification                                                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_bad text;
begin
  if to_regprocedure('public.reconcile_class_chat_groups(uuid)') is null then
    raise exception '0544: the reconciler is missing';
  end if;

  -- It takes a school id and does not check it, so no signed-in role may call
  -- it. See the comment above the revoke.
  if has_function_privilege('anon', to_regprocedure('public.reconcile_class_chat_groups(uuid)'), 'EXECUTE')
     or has_function_privilege('authenticated', to_regprocedure('public.reconcile_class_chat_groups(uuid)'), 'EXECUTE') then
    raise exception '0544: reconcile_class_chat_groups must not be callable by anon or authenticated';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_reconcile_class_chat_groups'
       and tgrelid = 'public.academic_sessions'::regclass
  ) then
    raise exception '0544: the academic_sessions trigger was not created';
  end if;

  if (select prosrc from pg_proc
       where oid = to_regprocedure('public.sync_section_chat_group(uuid)')) not like '%archived_at%' then
    raise exception '0544: sync_section_chat_group does not stamp archived_at';
  end if;

  /* ---- the rule holds for every class group that exists ------------------ */
  select string_agg(c.name || ' (' || c.id::text || ')', ', ') into v_bad
    from public.conversations c
    join public.sections s on s.id = c.sync_section_id
    join public.classes  k on k.id = s.class_id
   where c.group_kind = 'class'
     and exists (select 1 from public.academic_sessions a
                  where a.school_id = c.school_id and a.is_active)
     and (c.archived_at is not null) <> (
       k.academic_session_id is distinct from
         (select a.id from public.academic_sessions a
           where a.school_id = c.school_id and a.is_active limit 1)
     );
  if v_bad is not null then
    raise exception '0544: these class groups do not match the rule: %', v_bad;
  end if;

  /*
   * ---- what this block deliberately does NOT do --------------------------
   *
   * The interesting case is a section invented in a NON-active year, and no
   * tenant has one — which is why the check above can only confirm that every
   * group that exists today is on the right side of the rule.
   *
   * Proving the new case needs a second year, a class in it and a section
   * under that, and a migration is the wrong place to conjure them: it would
   * leave probe rows in a real tenant, and unwinding them means deleting a
   * `sections` row whose cascade reaches `conversations` and
   * `chat_activity_log` — a cleanup that fails for its own reasons and leaves
   * the tenant worse than it found it. The same warning `purge_school` carries.
   *
   * So it is proven OUTSIDE, in a transaction that is rolled back. DEMO needs
   * no invented rows for it: its active year is 2026-27, it already holds a
   * non-active 2027-28 with a `UKG` class in it, and its active year already
   * has a live "UKG - A" — so one section is the whole rollover.
   *
   *     begin;
   *       insert into sections (school_id, class_id, name, sort_order)
   *         values ('<DEMO>', '<2027-28 UKG class>', 'A', 900);
   *       select c.name, a.name, a.is_active, c.archived_at is not null
   *         from conversations c
   *         join sections s on s.id = c.sync_section_id
   *         join classes  k on k.id = s.class_id
   *         join academic_sessions a on a.id = k.academic_session_id
   *        where c.group_kind = 'class' and c.name like 'UKG%';
   *     rollback;
   *
   * Run on 2026-09-29, and the two rows are the point of this migration:
   *
   *     UKG - A | 2026 -2027  | is_active t | archived f
   *     UKG - A | 2027 - 2028 | is_active f | archived t
   *
   * Same name, and only one of them in the sidebar.
   */
  raise notice '0544: the rule holds, and the year turning is wired to enforce it.';
end $$;

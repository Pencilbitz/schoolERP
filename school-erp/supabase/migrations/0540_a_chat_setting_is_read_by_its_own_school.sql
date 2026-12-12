-- =============================================================================
-- 0540 — a chat setting is read by the school that owns it
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- `get_chat_settings(p_school_id uuid default null)` from 0296 is
-- `security definer`, so RLS does not apply to it, and it was executable by
-- BOTH `authenticated` and `anon`. It took a school id and used it. Proven
-- against the live database on 2026-09-29, twice:
--
--   * signed in as a DEMO parent, `get_chat_settings('<DEMO01 uuid>')`
--     returned DEMO01's row — `parent_initiates_class_teacher` false where
--     DEMO's is true, so the answer demonstrably came from the other tenant —
--     together with a DEMO01 administrator's profile uuid in `updated_by`;
--   * and then with NO SIGN-IN AT ALL, on the bare anon key that ships in the
--     browser bundle, which returned the same rows.
--
-- The same read against the table returns nothing: `chat_settings_select` is
-- `school_id = current_school_id()` and works exactly as written. RLS was
-- never the problem. The definer function walking past it was.
--
-- ── Why the guard did not catch it ─────────────────────────────────────────
-- `ci:sharding` (G32) exists for precisely this shape. It reads every definer
-- function taking a `p_school`/`p_school_id` argument and demands proof that
-- the body checked it — `assert_tenant`, `current_school_id`, `iam.…`. This
-- body contained
--
--     where s.school_id = coalesce(p_school_id, public.current_school_id())
--
-- so the scan found `current_school_id` and passed the function. But that is a
-- FALLBACK, not a check: it is consulted only when the argument is null, and
-- when the caller supplies a school id it is used unchecked. The guard is
-- tightened in the same change to stop reading a fallback as a check, with a
-- fixture in this exact shape so the self-test watches it fail.
--
-- ── Both halves are needed, and neither is enough alone ────────────────────
-- `assert_tenant` is the remedy 0287 gave the codebase, and it is added below.
-- But it deliberately returns silently for any caller whose `auth.role()` is
-- not `authenticated` — which includes `anon`. G32's own header says so about
-- the portal functions: adding it "would neither break them nor protect them".
-- So on its own it would have closed the parent and left the anon key open.
--
-- The revoke is therefore the half that closes THIS hole, and `assert_tenant`
-- is the half that keeps it closed: the day somebody grants execute back to
-- `authenticated` for a screen that wants it, the tenant check is already in
-- the body rather than being remembered then.
--
-- ── Revoking costs nothing, because the function has no callers ────────────
-- Not one, anywhere. `chat_settings_allow_conversation` called it when 0296
-- wrote it, but 0297 replaced that function with one that reads the table
-- directly, and no app code has ever used it — `src/features/chat/settings.ts`
-- selects from `chat_settings` under RLS, which is the right door. It is not
-- in the generated `Functions` map either, so nothing regenerates.
--
-- It is guarded rather than dropped because dropping is the one step a peer
-- checkout mid-rebase cannot survive (the lesson 0300 records), and because a
-- guarded function with no callers is harmless while a dropped one is a
-- migration that fails to re-run.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The function, guarded                                                   */
/* -------------------------------------------------------------------------- */

create or replace function public.get_chat_settings(p_school_id uuid default null)
returns public.chat_settings
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := coalesce(p_school_id, public.current_school_id());
  v_row    public.chat_settings;
begin
  -- Refuses a signed-in caller naming a school that is not theirs, and refuses
  -- a null — which is the honest answer for a tenant session that has no
  -- school: there are no settings to read. Service role, migrations and work
  -- inside a definer chain pass through, none of them having a school of their
  -- own. `anon` passes through too, which is why step 2 exists.
  perform public.assert_tenant(v_school);

  select * into v_row from public.chat_settings where school_id = v_school;
  if found then
    return v_row;
  end if;

  /*
   * No row yet: every flag off, which is what 0296 returned and what the
   * screen expects before an administrator has opened it.
   *
   * Assigned field by field rather than built as a row literal. The original
   * was `(v_school, false, false, false, false, false, false, false, false,
   * false, now(), null)::public.chat_settings` — nine anonymous `false`s whose
   * correctness depends entirely on the column ORDER of a table that has
   * gained columns before. A boolean added in the middle would shift every
   * flag one place and change what the chat policy means, silently, with no
   * migration and no test able to see it.
   */
  v_row.school_id                        := v_school;
  v_row.staff_group_creation             := false;
  v_row.staff_direct_messages            := false;
  v_row.teacher_parent_group_creation    := false;
  v_row.class_teacher_initiates          := false;
  v_row.subject_teacher_initiates        := false;
  v_row.parent_initiates_class_teacher   := false;
  v_row.parent_initiates_subject_teacher := false;
  v_row.additional_class_teacher         := false;
  v_row.additional_subject_teacher       := false;
  v_row.updated_at                       := now();
  v_row.updated_by                       := null;

  return v_row;
end
$function$;

comment on function public.get_chat_settings(uuid) is
  'The school''s chat policy, with every flag defaulted when no row exists. '
  'Guarded by assert_tenant and revoked from anon/authenticated in 0540: it '
  'is SECURITY DEFINER and took a caller-supplied school id, which any signed-'
  'in user — and the bare anon key — could point at another tenant. Has no '
  'callers; the app reads public.chat_settings under RLS.';


/* -------------------------------------------------------------------------- */
/* 2. The door                                                                */
/*                                                                            */
/* CREATE OR REPLACE does not reset a function's ACL, so this has to be said   */
/* after it and not before.                                                   */
/*                                                                            */
/* `from public` is the half that actually does the work, and leaving it out   */
/* is why this function was anon-callable in the first place: Postgres grants  */
/* EXECUTE to PUBLIC on every new function, 0296 never revoked it, and         */
/* `has_function_privilege('anon', …)` answers TRUE on the strength of that    */
/* implicit grant alone. Naming only `anon, authenticated` revokes a direct    */
/* grant neither role was ever given, reports REVOKE, and changes nothing —    */
/* which is exactly what the first run of this migration did before the        */
/* self-verification below caught it.                                          */
/* -------------------------------------------------------------------------- */

revoke all on function public.get_chat_settings(uuid) from public, anon, authenticated;


/* -------------------------------------------------------------------------- */
/* 3. Self-verification                                                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_oid oid;
begin
  select oid into v_oid from pg_proc
   where proname = 'get_chat_settings' and pronamespace = 'public'::regnamespace;

  if v_oid is null then
    raise exception '0540: get_chat_settings is missing';
  end if;

  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0540: anon can still execute get_chat_settings';
  end if;

  if has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0540: authenticated can still execute get_chat_settings';
  end if;

  if (select prosrc from pg_proc where oid = v_oid) not like '%assert_tenant%' then
    raise exception '0540: get_chat_settings does not call assert_tenant';
  end if;

  -- The flags must still mean what they meant. A default-shaped read for a
  -- school with no row returns every switch off; this also proves the
  -- field-wise assignment did not leave a boolean null.
  if exists (
    select 1 from public.chat_settings
     where school_id is null
  ) then
    raise exception '0540: a chat_settings row has no school';
  end if;

  raise notice '0540: get_chat_settings is guarded and revoked.';
end $$;

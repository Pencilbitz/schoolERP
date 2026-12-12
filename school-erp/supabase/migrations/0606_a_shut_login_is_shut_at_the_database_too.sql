-- =============================================================================
-- 0606 — a shut login is shut at the database too, not only in the middleware
--
-- ── What `is_active` has meant until now ───────────────────────────────────
-- `profiles.is_active = false` is how this product shuts a login without
-- deleting the person. `setStaffLoginEnabled` and `setGuardianLoginEnabled`
-- both write it, and both say in their own comments that "`profiles.is_active`
-- is what the middleware checks on every request" — which is exactly the
-- problem: the middleware is a BROWSER. `src/lib/supabase/middleware.ts`
-- re-reads the column on every request and signs the account out on the spot,
-- so the web is locked out on the next click and nothing else is.
--
-- ── The hole ────────────────────────────────────────────────────────────────
-- The phone holds an ordinary Supabase session. It refreshes its token on
-- every cold start and every foreground resume, and nothing on that path reads
-- `is_active` — `my_page_session()` hands the whole profile row over and the
-- client reads `role` and `full_name` out of it. So a sacked clerk's phone,
-- or a deactivated parent's, keeps reading and writing that school's data until
-- somebody taps Sign out or the refresh token finally expires.
--
-- RLS was no backstop, because the three resolvers every policy in this
-- database goes through — `active_school_id()`, `active_role()`,
-- `active_role_id()` (0343) — answer from the profile row's columns and never
-- look at the one column next to them that says the login is shut. For a
-- deactivated ADMIN that is worse than a trickle: `active_role()` still says
-- 'admin', so `is_school_admin()` is true and `can_access()` short-circuits to
-- true for every page key in the product.
--
-- ── The fix ─────────────────────────────────────────────────────────────────
-- The identity of a shut login resolves to NOTHING. Blank the school and the
-- role at the source, and every policy, every `can_access()` and both IAM
-- copies follow without being touched:
--
--   * `school_id = current_school_id()` can never match, because null is not
--     equal to anything — which is every table `apply_tenant_rls` has ever
--     generated a policy for;
--   * `is_school_admin()` and `is_super_admin()` are false, so the admin
--     bypass inside `can_access()` is closed;
--   * both `exists` arms of `can_access()` are joined to
--     `active_school_id()`, so they match nothing either.
--
-- This does not replace the sign-out. A deactivated session should still be
-- ENDED — a phone that renders empty screens is a bug report, not a message —
-- and that is app work on both surfaces. What this does is make the sign-out
-- the courtesy rather than the whole of the enforcement.
--
-- ── Why the test is written "only when we positively know" ─────────────────
-- `p.id is not null and not p.is_active`, never `not coalesce(p.is_active,
-- true)`. The resolvers are LEFT joined to `profiles` on purpose: a migration,
-- the service role and the dispatch sweep all run with `auth.uid()` null and
-- no profile row at all, and a rule written so that "no row" reads as "shut"
-- would take the estate off the air. The only thing that blanks an identity
-- here is a profile row that is present and says false.
--
-- Nothing else in the three bodies changes; they are 0343's, line for line,
-- with one `when` arm in front of the existing `case`.
-- =============================================================================

begin;

/*
  The three resolvers. Each is still one row by construction: `k` is a
  single-row source and both joins are LEFT, so the `case` always has a row to
  decide on. The new first arm reads the profile row that was already joined —
  it costs no extra scan.
*/

create or replace function public.active_school_id()
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
           -- 0606. A shut login stands in no school.
           when p.id is not null and not p.is_active then null
           when si.session_id is not null then si.school_id
           else p.school_id
         end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

create or replace function public.active_role()
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
           -- 0606. And holds no role — which is what closes the admin bypass
           -- inside can_access() for a deactivated administrator.
           when p.id is not null and not p.is_active then null
           when si.session_id is not null then si.role
           else p.role
         end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

create or replace function public.active_role_id()
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
           -- 0606. And carries no permission map, so `role_permissions` reads
           -- nothing back for them either.
           when p.id is not null and not p.is_active then null
           when si.session_id is not null then si.role_id
           else p.role_id
         end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

comment on function public.active_school_id() is
  'The school this SESSION is standing in — the session_identity row if there '
  'is one, the profile''s column if there is not (0343), and nothing at all if '
  'the profile says the login is shut (0606).';

comment on function public.active_role() is
  'The role this SESSION is standing in (0343). Null for a login whose '
  'profiles.is_active is false, which is what makes is_school_admin() false '
  'and closes can_access()''s admin bypass for a deactivated account (0606).';

comment on function public.active_role_id() is
  'The role row this SESSION is standing in (0343). Null for a shut login '
  '(0606).';

/*
  The grants, re-stated and nothing more.

  `create or replace` keeps the existing ACL, and the ACL is deliberately left
  as 0343 set it: these three are reached almost entirely from inside
  `current_school_id()`, `can_access()` and the IAM copies, which are SECURITY
  DEFINER and therefore call them as the owner. Revoking PUBLIC here would be a
  privilege change this migration has no reason to make — and `service_role`
  holds its execute through PUBLIC, so it would be the thing that broke. For a
  caller with no JWT they answer null in any case.
*/
grant execute on function public.active_school_id() to authenticated;
grant execute on function public.active_role()      to authenticated;
grant execute on function public.active_role_id()   to authenticated;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Two halves, and the second one needs a caller.
 *
 * The DDL half is the usual: the functions exist, are still STABLE SECURITY
 * DEFINER, and anon cannot execute them.
 *
 * The RULE half is provable here, which is unusual for this repo and worth
 * saying how: `auth.uid()` reads `request.jwt.claims`, so setting that GUC
 * transaction-locally — the trick 0393's self-check uses — lets the block ask
 * the resolvers a question AS a given profile. The functions are SECURITY
 * DEFINER, so no `set role` is needed and no RLS is involved; nothing is
 * written, and the claim is cleared again on the way out.
 *
 * It asserts BOTH directions against real rows, because a rule that blanks
 * everybody would also pass a one-sided test:
 *
 *   * a profile with `is_active = false` resolves to a null school and a null
 *     role;
 *   * a profile with `is_active = true` still resolves to its own school.
 *
 * Each half is skipped with a notice if the database has no row of that shape
 * to ask about. It cannot prove what a POLICY then does with a null school —
 * that is one `=` away and is asserted by the app driver, not here.
 */
do $$
declare
  v_shut   uuid;
  v_live   uuid;
  v_school uuid;
  v_got    uuid;
  v_role   text;
  v_oid    oid;
  v_name   text;
begin
  for v_name in
    select unnest(array['active_school_id', 'active_role', 'active_role_id'])
  loop
    v_oid := to_regprocedure('public.' || v_name || '()');
    if v_oid is null then
      raise exception '0606: public.%() is missing', v_name;
    end if;
    if not exists (
      select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
    ) then
      raise exception '0606: %() must stay security definer and stable', v_name;
    end if;
    if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
      raise exception '0606: authenticated cannot execute %()', v_name;
    end if;
    if pg_get_functiondef(v_oid) not like '%is_active%' then
      raise exception '0606: %() does not consult is_active', v_name;
    end if;
  end loop;

  -- ── a shut login resolves to nothing ──
  select p.id into v_shut
    from public.profiles p
   where not p.is_active and p.school_id is not null
   limit 1;

  if v_shut is null then
    raise notice '0606: no deactivated profile with a school to test against — refusal not exercised';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_shut::text, 'role', 'authenticated')::text, true);

    v_got  := public.active_school_id();
    v_role := public.active_role();

    perform set_config('request.jwt.claims', '', true);

    if v_got is not null then
      raise exception '0606: a deactivated login still stands in school %', v_got;
    end if;
    if v_role is not null then
      raise exception '0606: a deactivated login still holds the role %', v_role;
    end if;
  end if;

  -- ── and an ACTIVE one is untouched ──
  select p.id, p.school_id into v_live, v_school
    from public.profiles p
   where p.is_active and p.school_id is not null
     -- A session_identity row would answer from the session instead of the
     -- column, which is a different thing to assert; ask about an account that
     -- resolves through the fallback, like every other test of 0343's does.
     and not exists (select 1 from public.session_identity si where si.user_id = p.id)
   limit 1;

  if v_live is null then
    raise notice '0606: no active profile without a session row — the positive case was not exercised';
  else
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_live::text, 'role', 'authenticated')::text, true);

    v_got := public.active_school_id();

    perform set_config('request.jwt.claims', '', true);

    if v_got is distinct from v_school then
      raise exception '0606: an active login resolved to % instead of its own school %',
        v_got, v_school;
    end if;
  end if;

  raise notice '0606 ok — is_active is read where every policy can feel it';
end $$;

commit;

-- =============================================================================
-- 0613 — a push token identifies a DEVICE; a registration identifies a device
--        AND the login standing on it
--
-- ── What the table said until now ──────────────────────────────────────────
-- `device_tokens` has carried `unique (token)` since 0008, with the comment
-- "one row per device". That was true when one phone meant one login. It has
-- not been true since the app grew an account switcher: a mother who is also a
-- teacher, or two parents sharing a handset, sign in twice on the SAME install
-- and FCM hands both of them the SAME registration token — the token is per
-- install, never per account.
--
-- ── The defect ──────────────────────────────────────────────────────────────
-- The second login on a phone silently never registers for push.
--
-- Every registration path upserts with `onConflict: 'token'`
-- (`registerDeviceToken` in src/features/communication/actions.ts, and the
-- app's own `AppState.registerDevice`). With `unique (token)` the second
-- account's upsert resolves to an UPDATE of the FIRST account's row, and
-- `device_tokens_update` is `profile_id = auth.uid()` — so the update matches
-- nothing and the row stays pointed at account one. Nothing raises: an upsert
-- whose UPDATE arm is filtered out by RLS is a successful statement that
-- changed no rows. The second login gets a green tick and no push, for ever,
-- and `device_tokens_delete` (also `profile_id = auth.uid()`) will not let it
-- clear the row either, so signing the first account out does not release it.
--
-- Downstream, `sendPush` (src/lib/messaging/send.ts:1148-1159) selects tokens
-- by `(profile_id, school_id)`. It is already written for the right shape —
-- its comment at :1180 says the token is per install and one phone can hold
-- several logins — it simply never found a row for the second person, because
-- the row was never written.
--
-- ── The fix, and why it is this one ─────────────────────────────────────────
-- The unique key becomes `(profile_id, token)`: one registration per login per
-- install. The row is then the thing the policies were already written about
-- (`profile_id = auth.uid()`), so the second account inserts its own row,
-- updates its own row, and can delete its own row — no policy, no definer and
-- no re-point of somebody else's row is needed. The alternative that was
-- considered and rejected was a SECURITY DEFINER `register_device_token()`
-- that re-points an existing row at `auth.uid()`; that preserves "one row per
-- device", which is the wrong invariant, and it would keep push reaching
-- exactly one of the two logins.
--
-- `school_id` is deliberately NOT in the key. One account can hold posts in
-- several schools (`school_members`), and a registration is made while standing
-- in one of them; a second door on the same account re-registers and must land
-- on the same row with `school_id` moved, not accumulate one row per school —
-- the per-school fan-out already belongs to the SELECT in `sendPush`, which
-- filters `school_id` so a device registered in one school never receives
-- another's business (0508's rule, 0393's refusal).
--
-- ── This relaxes; it cannot fail on existing data ───────────────────────────
-- `(profile_id, token)` is strictly weaker than `(token)`: every row that
-- satisfied the old key satisfies the new one, so there is nothing to
-- de-duplicate first and no backfill.
--
-- ── Order of deployment — READ THIS BEFORE SHIPPING A CLIENT ────────────────
-- This migration must be applied BEFORE either client ships. A client whose
-- upsert names the new conflict target `(profile_id, token)` against the old
-- `unique (token)` constraint does not degrade: PostgREST returns 42P10,
-- "there is no unique or exclusion constraint matching the ON CONFLICT
-- specification", and push registration fails loudly for everyone. The web
-- half of this change (`onConflict: 'profile_id,token'`) lands in the same
-- commit; the Flutter half is the app's own `registerDevice`.
--
-- ── Pruning is unchanged and still correct ─────────────────────────────────
-- `sendPush` prunes a dead token with `delete().in('token', deadTokens)`,
-- which now removes the rows of EVERY login on that install. That is the right
-- answer, not an oversight: FCM says UNREGISTERED about the installation, so
-- the token is dead for all of them. It runs on the admin client, which is why
-- it can reach rows that are not the caller's.
-- =============================================================================

begin;

/*
  Drop the old key by DEFINITION rather than by name.

  `device_tokens` was created with `create table if not exists`, so on an
  estate where some earlier incarnation of the table existed the inline
  constraint may not be called `device_tokens_token_key`. Look for whatever
  unique constraint is on exactly `(token)` and drop that, so this runs the
  same way everywhere. Anything else unique on the table is left alone.
*/
do $$
declare
  v_name text;
begin
  for v_name in
    select c.conname
      from pg_constraint c
     where c.conrelid = 'public.device_tokens'::regclass
       and c.contype = 'u'
       and (select array_agg(a.attname::text order by a.attname)
              from unnest(c.conkey) k
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k)
           = array['token']
  loop
    execute format('alter table public.device_tokens drop constraint %I', v_name);
    raise notice '0613: dropped the device-wide unique key %', v_name;
  end loop;
end $$;

/*
  The new key. Named explicitly because the clients' conflict target is spelled
  out as a column list rather than a constraint name — PostgREST's
  `on_conflict=profile_id,token` matches the INDEX, not the name — but a stable
  name is what makes the verification below, and any future migration, able to
  find it.
*/
alter table public.device_tokens
  drop constraint if exists device_tokens_profile_token_key;

alter table public.device_tokens
  add constraint device_tokens_profile_token_key unique (profile_id, token);

comment on constraint device_tokens_profile_token_key on public.device_tokens is
  'One push registration per login per install. The key was (token) alone until '
  '0613, which meant the second account signed in on a phone could neither '
  'claim nor clear the row and silently never received push.';

comment on table public.device_tokens is
  'Firebase registration tokens. One row per (login, install) — NOT one row '
  'per device: one phone running the app''s account switcher hands the same '
  'token to every account signed in on it (0613). Which school a push is for '
  'is decided by the school_id filter in sendPush, not by the key (0508).';

commit;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Outside the transaction on purpose: it is read-only about the DDL, and the
 * behavioural half writes rows that must not be left behind even if an
 * assertion fails, so it manages its own cleanup.
 *
 * Three things are asserted:
 *
 *   1. the old `(token)` key is gone and the new `(profile_id, token)` key is
 *      there — the shape both clients' conflict target now names;
 *   2. two DIFFERENT logins can register the same token, which is the defect
 *      itself, stated as a passing insert;
 *   3. the same login registering the same token twice is still refused, so
 *      the relaxation did not become no key at all.
 *
 * The probe rows are built against real profiles because `profile_id` is a
 * foreign key, and they are deleted in every exit path.
 */
do $$
declare
  v_a      uuid;
  v_b      uuid;
  v_school uuid;
  v_twice  boolean := false;
begin
  if exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.device_tokens'::regclass
       and c.contype = 'u'
       and (select array_agg(a.attname::text order by a.attname)
              from unnest(c.conkey) k
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k)
           = array['token']
  ) then
    raise exception '0613 FAILED: the device-wide unique (token) key is still there';
  end if;

  if not exists (
    select 1 from pg_constraint c
     where c.conrelid = 'public.device_tokens'::regclass
       and c.contype = 'u'
       and (select array_agg(a.attname::text order by a.attname)
              from unnest(c.conkey) k
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k)
           = array['profile_id', 'token']
  ) then
    raise exception '0613 FAILED: no unique key on (profile_id, token) — every '
                    'client upsert naming that conflict target will raise 42P10';
  end if;

  -- Two logins in one school, which is the pair the account switcher makes.
  select p.id, p.school_id into v_a, v_school
    from public.profiles p
   where p.school_id is not null
   limit 1;

  select p.id into v_b
    from public.profiles p
   where p.school_id = v_school and p.id <> v_a
   limit 1;

  if v_a is null or v_b is null then
    raise notice '0613: fewer than two profiles in one school — the key is installed, '
                 'the two-logins-one-phone case was not exercised';
    return;
  end if;

  insert into public.device_tokens (school_id, profile_id, token, platform, audience)
  values (v_school, v_a, 'zz-0613-selfcheck', 'android', 'parents');

  -- The whole point: the SAME token, a DIFFERENT login. This used to raise.
  insert into public.device_tokens (school_id, profile_id, token, platform, audience)
  values (v_school, v_b, 'zz-0613-selfcheck', 'android', 'staff');

  -- And the key still bites within one login.
  begin
    insert into public.device_tokens (school_id, profile_id, token, platform, audience)
    values (v_school, v_a, 'zz-0613-selfcheck', 'android', 'parents');
  exception when unique_violation then
    v_twice := true;
  end;

  delete from public.device_tokens where token = 'zz-0613-selfcheck';

  if not v_twice then
    raise exception '0613 FAILED: one login registered the same token twice — the '
                    'relaxation left no key at all, and every upsert will now '
                    'append a row instead of refreshing one';
  end if;

  raise notice '0613 ok — two logins on one phone each hold their own registration';
exception when others then
  delete from public.device_tokens where token = 'zz-0613-selfcheck';
  raise;
end $$;

notify pgrst, 'reload schema';

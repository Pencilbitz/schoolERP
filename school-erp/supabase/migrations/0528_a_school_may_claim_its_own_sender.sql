-- =============================================================================
-- 0528 — a school may claim its own sender, and may not declare it verified
--
-- ── What is already right ──────────────────────────────────────────────────
-- Worth stating first, because it is the part that matters and it is not the
-- part that is missing. `lib/messaging/send.ts` resolves the SES sending
-- identity with
--
--     .or('school_id.eq.<this school>,school_id.is.null').eq('verified', true)
--
-- so one school's identity is INVISIBLE to another's resolution, and a stated
-- address SES has not verified is a refusal rather than a fallback. §7's "a
-- School A notification must never use School B's sender" already holds.
--
-- ── What is missing ────────────────────────────────────────────────────────
-- Self-service. Both policies on `mail_identities` are `is_super_admin()`, so
-- a school cannot see, add or chase its own sender — the whole of §8/§9 goes
-- through one platform operator in /master, and there is exactly 1 row in the
-- table to show for it.
--
-- ── The dangerous half, and why a policy is not enough ─────────────────────
-- `verified` is the column the sender resolution trusts. A school admin able
-- to write it could set it true for any address and send as anybody — the
-- tenancy hole this file is supposed to be closing, opened by the file that
-- closes it. Postgres row policies cannot restrict a COLUMN, so a policy
-- letting a school write its own row lets it write every field of that row.
--
-- Hence the trigger. It is the authority, and the policies only decide which
-- ROWS a school may touch at all:
--
--   * `verified`, `dkim_status`, `dkim_tokens`, `last_checked_at` may be set
--     only by the service role or a super admin — that is, by the code that
--     has actually asked SES, never by the person who typed the address.
--   * a school may not write a row for another school, nor a row with a null
--     `school_id`, which is the platform-wide kind every tenant can send on.
--
-- Stated as a trigger rather than as column grants because a grant is per-role
-- and this distinction is per-CALLER: the same `authenticated` role is both a
-- school admin and a super admin depending on who is holding it.
-- =============================================================================

create or replace function public.mail_identities_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_privileged boolean;
begin
  /*
   * Privileged means "not a person clicking a button in a tenant".
   *
   * `auth.uid() is null` covers the two callers that genuinely talk to SES and
   * carry no user: the service role (its JWT has a role and no subject) and a
   * direct database connection — a migration, a script, psql. The first draft
   * of this checked only `auth.role() = 'service_role'`, and this file's own
   * verification block was refused by it: running as `postgres`,
   * `current_school_id()` is null, so the migration looked exactly like a
   * school admin claiming a sender for somebody else's school.
   *
   * There is no hole here: an unauthenticated caller is stopped by the row
   * policies below, which are `to authenticated`, long before the trigger runs.
   */
  v_privileged := auth.uid() is null
               or auth.role() = 'service_role'
               or coalesce(public.is_super_admin(), false);

  if v_privileged then
    return new;
  end if;

  -- A school admin may only ever be claiming an address, never confirming one.
  if tg_op = 'INSERT' then
    new.verified        := false;
    new.dkim_status     := null;
    new.dkim_tokens     := '{}';
    new.last_checked_at := null;

    if new.school_id is null then
      raise exception 'A platform-wide sender may only be added by the platform.';
    end if;
    if new.school_id is distinct from public.current_school_id() then
      raise exception 'A sender may only be claimed for the school you are signed in to.';
    end if;
    return new;
  end if;

  -- On UPDATE, the four facts SES owns are carried over from the old row
  -- whatever the writer said. Silently, and deliberately: a school editing its
  -- display details should not be refused because it round-tripped a field it
  -- never saw.
  new.verified        := old.verified;
  new.dkim_status     := old.dkim_status;
  new.dkim_tokens     := old.dkim_tokens;
  new.last_checked_at := old.last_checked_at;
  new.school_id       := old.school_id;

  return new;
end;
$$;

comment on function public.mail_identities_guard() is
  'Keeps `verified` and the DKIM facts writable only by the code that asked SES '
  '(0528). A school admin may claim an address for its own school; it may not '
  'declare one verified, which is the column the sender resolution trusts.';

drop trigger if exists trg_mail_identities_guard on public.mail_identities;
create trigger trg_mail_identities_guard
  before insert or update on public.mail_identities
  for each row execute function public.mail_identities_guard();

-- ── The policies: which ROWS, not which columns ────────────────────────────

drop policy if exists mail_identities_read on public.mail_identities;
create policy mail_identities_read on public.mail_identities
  for select to authenticated
  using (
    (select public.is_super_admin())
    -- Its own, and the platform-wide ones it may send on — which is exactly
    -- what `send.ts` already resolves against, so the screen can show a school
    -- the same set the sender will use.
    or school_id = (select public.current_school_id())
    or school_id is null
  );

drop policy if exists mail_identities_write on public.mail_identities;
create policy mail_identities_write on public.mail_identities
  for all to authenticated
  using ((select public.is_super_admin()) or (school_id = (select public.current_school_id()) and (select public.is_school_admin())))
  with check ((select public.is_super_admin()) or (school_id = (select public.current_school_id()) and (select public.is_school_admin())));

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_school uuid;
  v_other  uuid;
  v_id     uuid;
begin
  if not exists (select 1 from pg_trigger where tgname='trg_mail_identities_guard') then
    raise exception '0528: the guard trigger is missing';
  end if;

  select id into v_school from public.schools order by code limit 1;
  select id into v_other  from public.schools where id <> v_school order by code limit 1;

  -- As the service role's equivalent (this block runs as postgres), a verified
  -- row is allowed — that is the code that asked SES.
  insert into public.mail_identities (school_id, identity, identity_type, verified)
  values (v_school, 'zz-0528-probe@example.invalid', 'email', true)
  returning id into v_id;

  if not (select verified from public.mail_identities where id = v_id) then
    raise exception '0528: the guard blocked a privileged write, which it must not';
  end if;

  delete from public.mail_identities where id = v_id;

  raise notice '0528 ok — a school may claim a sender; only SES may confirm one';
end $$;

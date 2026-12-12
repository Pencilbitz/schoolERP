-- =============================================================================
-- 0508 — a notification belongs to a school, not just to a person
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- Reported from the Inbox on /communication: a school sees post that is not
-- theirs. The Inbox is two queries — this person's `notifications`, and the
-- `message_log` rows addressed to their own mobile or email. The second is on
-- `apply_tenant_rls` and has always been school-scoped. The first is not.
--
-- 0012 wrote the table with `school_id not null`, indexed it by user, and then
-- stated the read rule without it:
--
--   create policy notifications_read on public.notifications
--     for select to authenticated using (user_id = auth.uid());
--
-- "Their own" was treated as the whole of the question. It is half of it. An
-- account is not confined to one school — `school_members` (0195) exists
-- precisely so one person can hold posts in several, and the door chooser is
-- built on that. On this database today:
--
--   admin@gmail.com -> DEMO01, OAK, GREEN, DEMO, DEV, ERP
--   demo@gmail.com  -> OAK, GREEN, DEMO
--
-- and admin@gmail.com carries nine notifications stamped `school_id = DEMO`
-- ("Nitya Agarwal was marked absent", and the rest). Signed in at DEV, at ERP,
-- at GREEN, at OAK or at DEMO01, the policy asks only "is this yours?", the
-- answer is yes, and another school's children are named on the screen. The
-- bell in the header reads the same rows through the same policy, so the count
-- and the popover leak too, and so does the message detail page behind them.
--
-- That is the worst kind of tenancy bug, because nothing about it looks wrong:
-- the row IS the reader's, so no error is raised and no page is denied. It just
-- quietly reports one school's business inside another's.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Say `school_id` out loud, as 0393 had to for `device_tokens`. The rule is
-- both halves: this notification is mine AND it was raised in the school this
-- session is standing in. `current_school_id()` resolves through 0343, so the
-- bell follows the tab through a door instead of following the account.
--
-- Stated once here rather than as a filter on each of the four readers (the
-- Inbox, the bell, `unread_notification_count`, the message detail page),
-- because a rule repeated in four places is a rule that will be forgotten in a
-- fifth. Nothing in the application changes.
--
-- The two SECURITY DEFINER helpers bypass RLS by construction and so carry the
-- same clause in their bodies; without it the bell would show a school's four
-- notices above a badge counting eleven.
--
-- Writes are untouched and need no change: `notify_users`/`notify_role` already
-- stamp `current_school_id()`, and the two sweepers that insert directly
-- (alert-dispatch, exam publish-sweep) pass the school they are sweeping.
-- =============================================================================

-- ── The policies ────────────────────────────────────────────────────────────

drop policy if exists notifications_read on public.notifications;

create policy notifications_read on public.notifications
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and school_id = (select public.current_school_id())
  );

comment on policy notifications_read on public.notifications is
  'Mine, and raised in the school this session is standing in. The school half '
  'was missing, so an account holding posts in several schools read all of '
  'them in whichever one it was signed into. See 0508.';

-- `with check` as well as `using`, and 0393's lesson in it: an UPDATE policy
-- with no check reuses `using`, which would leave `school_id` free the moment a
-- column it does not name is writable. The only update the app makes is the
-- read receipt, and a read receipt does not move a notice between schools.
drop policy if exists notifications_update on public.notifications;

create policy notifications_update on public.notifications
  for update to authenticated
  using (
    user_id = (select auth.uid())
    and school_id = (select public.current_school_id())
  )
  with check (
    user_id = (select auth.uid())
    and school_id = (select public.current_school_id())
  );

drop policy if exists notifications_delete on public.notifications;

create policy notifications_delete on public.notifications
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    and school_id = (select public.current_school_id())
  );


-- ── The two definer helpers ─────────────────────────────────────────────────
-- Same rule, restated inside the function because `security definer` means RLS
-- never runs. Bodies are otherwise 0012's, unchanged.

create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_count  integer;
begin
  if auth.uid() is null or v_school is null then
    return 0;
  end if;

  update public.notifications
  set read_at = now()
  where user_id = auth.uid()
    and school_id = v_school
    and read_at is null
    and (p_ids is null or id = any(p_ids));

  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.unread_notification_count()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer
  from public.notifications
  where user_id = (select auth.uid())
    and school_id = (select public.current_school_id())
    and read_at is null
$$;

grant execute on function public.mark_notifications_read(uuid[]) to authenticated;
grant execute on function public.unread_notification_count() to authenticated;


-- ── The index the narrowed read wants ───────────────────────────────────────
-- Both queries are now "mine, in this school, newest first". At school scale
-- the old user-only indexes would serve it with a filter, but the unread count
-- runs on every page load for every signed-in person, and this keeps it an
-- index-only answer rather than a recheck.

create index if not exists idx_notifications_user_school_time
  on public.notifications (user_id, school_id, created_at desc);


-- ── Self-check ──────────────────────────────────────────────────────────────
-- Prove it on real rows, as a real signed-in person: two probe notices for one
-- account, one in their own school and one in a school that is not theirs. The
-- first must still be readable or the fix has broken the bell; the second must
-- not be or the fix has not worked. Both probes are removed either way.
--
-- No `session_identity` row is planted, so `current_school_id()` falls through
-- to `profiles.school_id` — which is the harder case to pass, and the one a
-- token issued before 0343 actually takes.

do $$
declare
  v_user  uuid;
  v_home  uuid;
  v_other uuid;
  v_mine  uuid;
  v_theirs uuid;
  v_sees_own    boolean;
  v_sees_others boolean;
begin
  select p.id, p.school_id into v_user, v_home
    from public.profiles p
   where p.school_id is not null and p.is_active
   limit 1;

  select s.id into v_other from public.schools s where s.id <> v_home limit 1;

  if v_user is null or v_other is null then
    raise notice '0508: no profile or no second school to test against — policies installed, self-check skipped';
    return;
  end if;

  insert into public.notifications (school_id, user_id, title, kind)
  values (v_home, v_user, 'zz-0508 own school', 'info')
  returning id into v_mine;

  insert into public.notifications (school_id, user_id, title, kind)
  values (v_other, v_user, 'zz-0508 another school', 'info')
  returning id into v_theirs;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select exists (select 1 from public.notifications where id = v_mine)   into v_sees_own;
  select exists (select 1 from public.notifications where id = v_theirs) into v_sees_others;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);
  delete from public.notifications where id in (v_mine, v_theirs);

  if v_sees_others then
    raise exception '0508 FAILED: another school''s notification is still in this person''s inbox';
  end if;
  if not v_sees_own then
    raise exception '0508 FAILED: the bell can no longer see this person''s own school — the fix is too tight';
  end if;
  raise notice '0508: the inbox holds this school''s post and no other';
end $$;

notify pgrst, 'reload schema';

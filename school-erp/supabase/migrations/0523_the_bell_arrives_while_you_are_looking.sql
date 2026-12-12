-- =============================================================================
-- 0523 — the bell arrives while you are looking
--
-- ── What is missing ────────────────────────────────────────────────────────
-- `notifications` has been written since 0012 and read on page load ever
-- since: the badge counts what was there when the layout rendered, and a
-- message that lands a second later is invisible until the reader navigates.
-- Asked for, and fair: a message should pop up when it arrives.
--
-- Realtime cannot deliver a table it is not publishing, and the publication
-- carries only the chat tables:
--
--     conversation_participants, conversations, message_reactions, messages
--
-- So a subscription on `notifications` would report SUBSCRIBED and then sit
-- silent for ever — the same shape of failure as the anon-join race that
-- `features/chat/realtime.ts` documents, and just as quiet.
--
-- ── Why this is safe to publish ────────────────────────────────────────────
-- Realtime applies RLS to every row before it sends it, and `notifications`
-- has been `user_id = auth.uid() AND school_id = current_school_id()` since
-- 0508 — one person's own post, in the school this session is standing in.
-- Publishing the table lets a subscriber be TOLD about rows it could already
-- have selected a moment later; it grants nothing new. The 0508 clause is what
-- makes that true, which is why this file comes after it and not before.
--
-- `replica identity full` so an UPDATE carries the whole row: the bell marks
-- items read, and a payload with only the changed columns cannot tell a
-- listener WHICH item to strike through.
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime'
       and schemaname = 'public'
       and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

alter table public.notifications replica identity full;

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname='supabase_realtime' and schemaname='public' and tablename='notifications'
  ) then
    raise exception '0523: notifications is still not published to realtime';
  end if;

  -- The rule that makes publishing it safe. If this policy were ever dropped,
  -- publishing the table would start broadcasting one school's post into
  -- another's tab, so the guard is stated here as well as in 0508.
  if not exists (
    select 1 from pg_policies
     where schemaname='public' and tablename='notifications' and policyname='notifications_read'
  ) then
    raise exception '0523: notifications_read is missing — do NOT publish this table without it';
  end if;

  if (select relreplident from pg_class where oid='public.notifications'::regclass) <> 'f' then
    raise exception '0523: replica identity is not full, so an update carries a partial row';
  end if;

  raise notice '0523 ok — a notification reaches the tab that is already open';
end $$;

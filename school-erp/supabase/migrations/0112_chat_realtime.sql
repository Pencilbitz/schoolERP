-- =============================================================================
-- 0112 — Re-assert Realtime publication membership for chat.
--
-- 0111 added `conversations`/`messages` to `supabase_realtime` guarded by
-- "if the publication exists" — reasonable so the migration replays cleanly
-- on a project where Realtime was never turned on, but it means the add
-- silently no-ops if the publication did not exist yet at the moment 0111
-- ran. Idempotent either way: re-running this changes nothing on a project
-- where it already worked.
-- =============================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
    ) then
      execute 'alter publication supabase_realtime add table public.conversations';
    end if;
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';

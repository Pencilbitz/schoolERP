-- Repair chat_reports databases created before the conversation snapshot
-- columns were added to the moderation schema.
alter table if exists public.chat_reports
  add column if not exists conversation_name text;

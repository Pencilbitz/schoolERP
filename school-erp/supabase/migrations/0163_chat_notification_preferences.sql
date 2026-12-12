alter table if exists public.conversation_state
  add column if not exists notification_preference text not null default 'all';

alter table public.conversation_state
  drop constraint if exists conversation_state_notification_preference_check;

alter table public.conversation_state
  add constraint conversation_state_notification_preference_check
  check (notification_preference in ('all', 'mentions', 'muted'));

update public.conversation_state
set notification_preference = 'muted'
where muted = true and notification_preference = 'all';
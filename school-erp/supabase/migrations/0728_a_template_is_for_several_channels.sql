-- 0728 — a message template can be for several channels and audiences.
--
-- A template named one channel and one audience, so the same words for email
-- and the notice board were two templates to keep in step. `channels` and
-- `audiences` hold the full choice.
--
-- The single `channel` and `audience` stay, because the phone app and older
-- builds read and write them. The trigger keeps each pair in step: the single
-- value is always the first of the list, and changing only the single value
-- replaces the list.
--
-- A trigger function needs no grant.

begin;

alter table public.communication_templates
  add column if not exists channels text[] not null default '{}',
  add column if not exists audiences text[] not null default '{}';

update public.communication_templates
   set channels  = case when cardinality(channels)  = 0 then array[channel]  else channels  end,
       audiences = case when cardinality(audiences) = 0 then array[audience] else audiences end
 where cardinality(channels) = 0 or cardinality(audiences) = 0;

alter table public.communication_templates
  drop constraint if exists communication_templates_channels_check,
  drop constraint if exists communication_templates_audiences_check;

alter table public.communication_templates
  add constraint communication_templates_channels_check check (
    cardinality(channels) > 0
    and channels <@ array['push', 'sms', 'email', 'notice', 'whatsapp']
  ),
  -- The whole school already includes everybody, so it stands alone.
  add constraint communication_templates_audiences_check check (
    cardinality(audiences) > 0
    and audiences <@ array['all', 'students', 'staff', 'parents', 'class']
    and (not 'all' = any (audiences) or cardinality(audiences) = 1)
  );

create or replace function public.communication_template_lists()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if cardinality(new.channels) = 0 then new.channels := array[new.channel]; end if;
    if cardinality(new.audiences) = 0 then new.audiences := array[new.audience]; end if;
  else
    if new.channels is not distinct from old.channels
       and new.channel is distinct from old.channel then
      new.channels := array[new.channel];
    end if;
    if new.audiences is not distinct from old.audiences
       and new.audience is distinct from old.audience then
      new.audiences := array[new.audience];
    end if;
  end if;

  -- An emptied list is left for the check above to refuse.
  new.channel := coalesce(new.channels[1], new.channel);
  new.audience := coalesce(new.audiences[1], new.audience);

  -- One set of words per alert per channel (0298). Its index sees only the
  -- first channel of each template.
  if new.event_key is not null and exists (
    select 1 from public.communication_templates t
     where t.school_id = new.school_id
       and t.event_key = new.event_key
       and t.id <> new.id
       and t.channels && new.channels
  ) then
    raise exception 'Another template already holds the words for this alert on one of these channels.'
      using errcode = 'unique_violation', constraint = 'idx_communication_templates_event';
  end if;

  return new;
end $$;

drop trigger if exists trg_communication_template_lists on public.communication_templates;
create trigger trg_communication_template_lists
  before insert or update on public.communication_templates
  for each row execute function public.communication_template_lists();

comment on column public.communication_templates.channels is
  'Every channel these words are for. `channel` is the first of them (0728).';
comment on column public.communication_templates.audiences is
  'Everyone these words are for; ''all'' stands alone. `audience` is the first (0728).';

commit;

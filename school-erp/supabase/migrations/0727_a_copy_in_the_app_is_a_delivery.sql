-- 0727 — a copy in the app is a delivery.
--
-- Every campaign writes a notification for each recipient who can sign in. The
-- counts never included it: at a school with no email or phone notifications
-- set up, a message its recipient had already opened read "0 of 1, 1 failed".
--
-- The app now counts it when the campaign is sent. This does the same for the
-- rollup the queue runs after each batch (0481), which would otherwise put the
-- old number back, and corrects the campaigns already recorded the old way.
--
-- Counted in people, as `campaign-outcome.ts` does. Anything that was sent to
-- them reached them. Where an email was written to them and failed, they were
-- not reached, copy or no copy: email was what the school chose. Where nothing
-- but a phone notification was tried, the copy in the app is the delivery.

begin;

create index if not exists idx_notifications_campaign
  on public.notifications (entity_id)
  where entity_type = 'communications';

-- `create or replace` keeps the grants from 0481 and 0718.
create or replace function public.refresh_campaign_delivery(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_touched integer;
begin
  if p_ids is null or array_length(p_ids, 1) is null then
    return 0;
  end if;

  with queued as (
    select
      o.entity_id,
      -- A recipient with no login has one row, so the row stands for them.
      coalesce(o.recipient_profile_id::text, o.id::text) as person,
      bool_or(o.status = 'sent')                   as was_sent,
      bool_or(o.status in ('pending', 'sending'))  as is_waiting,
      bool_or(o.channel <> 'push')                 as was_written_to
      from public.message_outbox o
     where o.entity_type = 'communications'
       and o.entity_id = any(p_ids)
       and o.status <> 'cancelled'
     group by 1, 2
  ),
  copies as (
    select distinct n.entity_id, n.user_id::text as person
      from public.notifications n
     where n.entity_type = 'communications'
       and n.entity_id = any(p_ids)
  ),
  people as (
    select
      coalesce(q.entity_id, c.entity_id) as entity_id,
      coalesce(q.was_sent, false)
        or (c.person is not null and not coalesce(q.was_written_to, false)) as reached,
      coalesce(q.is_waiting, false) as is_waiting
      from queued q
      full join copies c on c.entity_id = q.entity_id and c.person = q.person
  ),
  counted as (
    select
      entity_id,
      count(*) filter (where reached)                        as delivered,
      count(*) filter (where not reached and not is_waiting) as refused
      from people
     group by entity_id
  )
  update public.communications c
     set delivered_count = counted.delivered,
         failed_count = c.unreachable_count + counted.refused
    from counted
   where c.id = counted.entity_id
     and (c.delivered_count <> counted.delivered
          or c.failed_count <> c.unreachable_count + counted.refused);

  get diagnostics v_touched = row_count;
  return v_touched;
end;
$$;

comment on function public.refresh_campaign_delivery(uuid[]) is
  'Recomputes communications.delivered_count/failed_count for the given '
  'campaigns, in people: from message_outbox, and from the copies in '
  'notifications. Idempotent. Called by the drain, never by a screen. '
  'See 0481 and 0727.';

-- ── The campaigns already recorded ───────────────────────────────────────────
-- Only those that queued nothing, which the old sentence marks. It also holds
-- the one number not kept anywhere else: how many people were addressed.

with old as (
  select c.id,
         substring(c.error from '^Nobody could be reached: \d+ of (\d+) have no usable address\.$')::integer
           as recipients
    from public.communications c
   where c.status = 'sent'
     and c.delivered_count = 0
     and c.error ~ '^Nobody could be reached: \d+ of \d+ have no usable address\.$'
     and not exists (
       select 1 from public.message_outbox o
        where o.entity_type = 'communications' and o.entity_id = c.id
     )
),
recounted as (
  select old.id,
         old.recipients,
         count(distinct n.user_id)::integer as copies,
         greatest(old.recipients - count(distinct n.user_id), 0)::integer as missed
    from old
    left join public.notifications n
      on n.entity_type = 'communications' and n.entity_id = old.id
   group by old.id, old.recipients
)
update public.communications c
   set delivered_count = r.copies,
       unreachable_count = r.missed,
       failed_count = r.missed,
       error = concat_ws(
         ' ',
         case when r.copies > 0 then 'Delivered in the app only.' else 'Nobody could be reached.' end,
         'Nothing went out by email or phone notification.',
         case when r.missed > 0 then
           format('%s of %s could not be reached: no app login, and no email was sent to them.',
                  r.missed, r.recipients)
         end
       )
  from recounted r
 where r.id = c.id;

do $$
begin
  if has_function_privilege('authenticated', 'public.refresh_campaign_delivery(uuid[])', 'execute')
     or has_function_privilege('anon', 'public.refresh_campaign_delivery(uuid[])', 'execute') then
    raise exception '0727: a signed-in user can call the rollup';
  end if;
end $$;

commit;

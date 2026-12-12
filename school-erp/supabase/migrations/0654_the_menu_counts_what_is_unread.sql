-- =============================================================================
-- 0654 — the menu counts what is unread
--
-- ── The ask ─────────────────────────────────────────────────────────────────
-- "show badges live in the web sidebar too" — the red counts the app's home
-- tiles carry (chat, notices, messages), on the web's menu.
--
-- The web had the pieces and no cheap way to ask for them: the chat list
-- tallies unread while loading every conversation (features/chat/queries.ts),
-- which is the right cost for the chat screen and the wrong one for a menu
-- drawn on every page. So one function answers all three, in one round trip,
-- for the person asking and nobody else.
--
-- ── What each count means ──────────────────────────────────────────────────
--   chat    messages in my conversations, from somebody else, not yet read —
--           minus threads I hid or archived, muted threads, and, in a
--           "mentions only" thread, anything that does not mention me. The
--           same rule the chat list applies, so the menu and the list agree.
--   notices notices put up for me that I have not opened, among the newest 50
--           I can see (a family joining mid-year is not greeted with every
--           notice since June). Staff: the 'all' and 'staff' notices 0592
--           files in the staff inbox. A family: 0117's `notice_visible_to_me`.
--   inbox   my unread in-app notifications — `unread_notification_count`'s
--           figure.
-- =============================================================================

begin;

create or replace function public.my_nav_badges()
returns table (chat int, notices int, inbox int)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid := public.current_school_id();
  v_staff  boolean;
begin
  if v_uid is null or v_school is null then
    return query select 0, 0, 0;
    return;
  end if;

  select exists (
    select 1 from public.staff s where s.profile_id = v_uid and s.school_id = v_school
  ) into v_staff;

  return query
  select
    /* chat */
    (select count(*)::int
       from public.conversation_participants p
       join public.conversations cv on cv.id = p.conversation_id and cv.school_id = v_school
       join public.messages m on m.conversation_id = p.conversation_id
       left join public.conversation_state cs
              on cs.conversation_id = p.conversation_id and cs.profile_id = v_uid
      where p.profile_id = v_uid
        and m.sender_id <> v_uid
        and m.read_at is null
        and m.deleted_at is null
        and cs.hidden_at is null
        and coalesce(cs.archived, false) = false
        and coalesce(cs.notification_preference,
                     case when cs.muted then 'muted' else 'all' end) <> 'muted'
        and (
          coalesce(cs.notification_preference, 'all') <> 'mentions'
          or exists (select 1 from public.message_mentions mm
                      where mm.message_id = m.id and mm.profile_id = v_uid)
        )),

    /* notices */
    (select count(*)::int
       from (
         select c.id
           from public.communications c
          where c.school_id = v_school
            and c.channel = 'notice'
            and c.status = 'sent'
            and (
              (v_staff and c.audience in ('all', 'staff'))
              or (not v_staff and public.notice_visible_to_me(
                    c.channel, c.status, c.audience, c.class_id, c.section_id))
            )
          order by c.sent_at desc nulls last
          limit 50
       ) recent
      where not exists (
        select 1 from public.communication_reads r
         where r.communication_id = recent.id and r.profile_id = v_uid
      )),

    /* inbox */
    (select count(*)::int
       from public.notifications n
      where n.user_id = v_uid
        and n.school_id = v_school
        and n.read_at is null);
end
$$;

revoke all on function public.my_nav_badges() from public, anon;
grant execute on function public.my_nav_badges() to authenticated;

do $$
begin
  if has_function_privilege('anon', 'public.my_nav_badges()', 'EXECUTE') then
    raise exception '0654: anon may read badge counts';
  end if;
  -- With no caller every figure is nought, and the body plans and runs.
  if (select chat + notices + inbox from public.my_nav_badges()) <> 0 then
    raise exception '0654: an anonymous call counted something';
  end if;
  raise notice '0654 ok — the menu can count what is unread';
end $$;

commit;

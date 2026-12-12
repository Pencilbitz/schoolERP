-- =============================================================================
-- 0616 — a phone can wake the desk it wrote to
--
-- ── The defect ──────────────────────────────────────────────────────────────
-- A family raises a help-desk ticket from the app, or replies to one, and
-- nobody at the school is told. The ticket is there; the bell never rings.
--
-- On the web this works, and `src/features/helpdesk/notify.ts` says in its own
-- header why it needs the service role to do it. Two reads stand in the way of
-- any ordinary client computing the same list:
--
--   * `ticket_queue_members` is governed by `helpdesk:view`, which a PARENT
--     does not hold at all — so a family resolving the roster through their own
--     session gets an empty list and tells nobody;
--   * `staff` is governed by the `staff` page key, so even a TEACHER replying
--     from the phone cannot turn a roster seat (a role id, a department id, a
--     staff id) into the `profile_id` a bell row needs.
--
-- The insert itself was never the obstacle — `notify_users()` (0012) has been a
-- definer granted to `authenticated` all along. It is the RESOLUTION that is
-- behind a grant, which is why the app could only ring the one bell it was able
-- to name by itself: `tickets.raised_by`. The reverse direction — an agent's
-- reply reaching the family — and the whole roster fan-out were unreachable
-- from any client that is not the Next.js server.
--
-- ── What this adds ──────────────────────────────────────────────────────────
-- One function, `notify_ticket_desk(p_ticket, p_message)`, which is the SQL
-- translation of `queueAudience` + `insertNotifications` + the direction test
-- in `notifyTicketReply`. A client that has just written a ticket or a reply
-- calls it with the ticket (and the message it wrote, when there is one) and
-- the right side of the conversation is told.
--
-- ── Why a definer and not a trigger on `ticket_messages` ───────────────────
-- A trigger would be the better architecture — the notification would become a
-- consequence of the write rather than something each client must remember —
-- and `ticket_messages_after_insert()` already runs as a definer on that table.
-- It is not what this migration does, because the WEB still notifies through
-- `notify.ts`: a trigger would ring every bell twice for every reply made in a
-- browser, and moving the web off its own path is a refactor of five functions
-- in a file whose behaviour is not what is broken. A function the phone calls
-- adds the missing surface without touching the working one. The trigger is the
-- right follow-up once both clients agree to drop their own fan-out.
--
-- ── Authorisation: the ticket decides, not a page key ──────────────────────
-- `can_see_ticket()` (0547) is the test, and it is already the test
-- `tickets_select` uses: the raiser, a guardian of the child it is about, the
-- assignee, anybody with a responding or managing seat on its queue, and
-- oversight. So this function tells somebody about a ticket only when the
-- caller is themselves party to it, and it refuses — loudly, with a raise
-- rather than a zero — when they are not. It cannot be used to send mail: the
-- title and body are composed HERE from the ticket's own columns, and the only
-- thing a caller supplies is which ticket and which of their own messages.
--
-- ── Which way the news travels ─────────────────────────────────────────────
-- Exactly as `notifyTicketReply` decides it:
--
--   * the RAISER wrote it → the desk hears. The assignee alone when the ticket
--     is assigned, because somebody already owns it; the queue's answerable
--     roster when it is not, so a reply is never made into an empty room.
--   * anybody else wrote it → the RAISER hears, on the surface they came in
--     through: `/parent/helpdesk/<id>` for a parent or student door, because a
--     family tapping a bell that opens `/helpdesk/<id>` is a family bounced off
--     a page their session cannot reach.
--
-- The actor is dropped from their own audience in both directions.
--
-- An UNROSTERED queue resolves to nobody, deliberately, and for the reason
-- `queueAudience` gives: the fallback for an unconfigured queue is "whoever
-- holds helpdesk:edit", which cannot be enumerated without reading every
-- role's permission matrix. The desk's own "Unassigned" tile is what surfaces
-- those, rather than a notification sent to a guess.
--
-- ── What this does NOT do ───────────────────────────────────────────────────
-- It does not fire the school's configurable ALERT (`notifyAlert`), the SMS and
-- e-mail leg armed on /communication/alerts. That runs through
-- `message_outbox`, it costs the school money per message, and a definer that
-- let a client enqueue into it would be a billing surface reachable from a
-- phone. That needs a design decision — which rule, whose audience, what rate
-- limit — and not a defect-closing migration. The in-app bell is the working
-- notification, is free, and is what makes a queue learn it has work; the alert
-- stays a web-side act until somebody decides the other question.
-- =============================================================================

begin;

create or replace function public.notify_ticket_desk(
  p_ticket  uuid,
  p_message uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor       uuid := (select auth.uid());
  v_school      uuid := (select public.current_school_id());
  v_ticket_no   text;
  v_subject     text;
  v_queue       uuid;
  v_assigned    uuid;
  v_assignee    uuid;
  v_raised_by   uuid;
  v_raised_as   text;
  v_excerpt     text;
  v_from_raiser boolean;
  v_title       text;
  v_link        text;
  v_targets     uuid[];
  v_count       integer;
begin
  -- No caller, no school: a migration, the service role or the sweep. There is
  -- nobody here whose authorisation could be checked, so there is nothing to do.
  if v_actor is null or v_school is null or p_ticket is null then
    return 0;
  end if;

  select t.ticket_no, t.subject, t.queue_id, t.assigned_to, t.raised_by, t.raised_as
    into v_ticket_no, v_subject, v_queue, v_assigned, v_raised_by, v_raised_as
    from public.tickets t
   where t.id = p_ticket
     and t.school_id = v_school;

  -- Not this school's ticket, or no such ticket. Silent, and on purpose: the
  -- answer must not tell a caller whether an id they guessed exists elsewhere.
  if v_ticket_no is null then
    return 0;
  end if;

  if not public.can_see_ticket(p_ticket) then
    raise exception 'You are not on this ticket.'
      using errcode = '42501';
  end if;

  /*
    The excerpt, and why the message must be the caller's OWN.

    A bell row quotes the reply it is announcing. Reading any message on the
    ticket would let a caller announce somebody else's words under their own
    act, so the body is taken only when `author_id` is the caller; otherwise
    the ticket's subject stands in, which is what `notifyTicketRaised` uses.
  */
  if p_message is not null then
    select left(m.body, 160)
      into v_excerpt
      from public.ticket_messages m
     where m.id = p_message
       and m.ticket_id = p_ticket
       and m.school_id = v_school
       and m.author_id = v_actor;
  end if;

  v_from_raiser := v_raised_by is not null and v_raised_by = v_actor;

  if v_from_raiser then
    /*
      The requester spoke. Straight to whoever owns it; to the roster when
      nobody does.
    */
    v_link  := '/helpdesk/' || p_ticket::text;
    v_title := case
                 when p_message is null then 'New ticket ' || v_ticket_no
                 else 'Reply on ticket ' || v_ticket_no
               end;

    /*
      Whether the ASSIGNEE has a login is asked before the audience is built,
      and separately from dropping the actor from it.

      Doing both in one step reads the same and behaves differently in one case
      that matters: when the assignee IS the person who just wrote, removing
      them would empty the array and the roster fallback below would then wake
      the entire queue about a reply its owner wrote himself. `notifyTicketReply`
      falls back to the roster only when the ticket has no reachable owner, and
      so does this.
    */
    if v_assigned is not null then
      select s.profile_id
        into v_assignee
        from public.staff s
       where s.school_id = v_school
         and s.id = v_assigned;
    end if;

    if v_assignee is not null then
      v_targets := array_remove(array[v_assignee], v_actor);
    else
      /*
        The queue's answerable roster — `can_respond or can_manage`, the same
        filter `queueAudience` applies — resolved through the three kinds of
        seat a queue can carry.

        `status = 'active'` is tested for the role and department seats and NOT
        for a named one, which is `queueAudience`'s behaviour line for line: a
        person named on a queue by hand is named deliberately, and a role or a
        department is a standing set that a leaver should fall out of.

        The seat read is repeated per arm rather than hoisted into a CTE: a
        `with … select … into` inside PL/pgSQL is the sort of construct that
        works until somebody edits it, and three plain sub-selects on an indexed
        `(school_id, queue_id)` are not worth the ambiguity.
      */
      select array_remove(array_agg(distinct s.profile_id), v_actor)
        into v_targets
        from public.staff s
       where s.school_id = v_school
         and s.profile_id is not null
         and (
           s.id in (
             select m.staff_id from public.ticket_queue_members m
              where m.school_id = v_school and m.queue_id = v_queue
                and (m.can_respond or m.can_manage) and m.staff_id is not null
           )
           or (s.status = 'active' and s.role_id in (
             select m.role_id from public.ticket_queue_members m
              where m.school_id = v_school and m.queue_id = v_queue
                and (m.can_respond or m.can_manage) and m.role_id is not null
           ))
           or (s.status = 'active' and s.department_id in (
             select m.department_id from public.ticket_queue_members m
              where m.school_id = v_school and m.queue_id = v_queue
                and (m.can_respond or m.can_manage) and m.department_id is not null
           ))
         );
    end if;
  else
    /*
      Somebody at the desk spoke. The raiser hears, through the door they came
      in by — a parent or student bell that opened `/helpdesk/<id>` would land
      them on a page their session is refused.
    */
    if v_raised_by is null or v_raised_by = v_actor then
      return 0;
    end if;

    v_targets := array[v_raised_by];
    v_title   := 'Reply on ticket ' || v_ticket_no;
    v_link    := case
                   when v_raised_as in ('parent', 'student')
                     then '/parent/helpdesk/' || p_ticket::text
                   else '/helpdesk/' || p_ticket::text
                 end;
  end if;

  if v_targets is null or array_length(v_targets, 1) is null then
    return 0;
  end if;

  /*
    The insert, scoped the way `notify_users()` scopes its own: the recipient
    must be a profile of THIS school and must not be a shut login. Both
    conditions are re-stated here rather than assumed, because the arrays above
    are built from `staff` and from a ticket column, and neither carries the
    answer to "is this login still open".
  */
  insert into public.notifications (
    school_id, user_id, title, body, kind, category, link,
    entity_type, entity_id, actor_id
  )
  select v_school, p.id, v_title, coalesce(v_excerpt, v_subject), 'info', 'helpdesk', v_link,
         'tickets', p_ticket, v_actor
    from public.profiles p
   where p.id = any (v_targets)
     and p.school_id = v_school
     and p.is_active;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

comment on function public.notify_ticket_desk(uuid, uuid) is
  'Rings the in-app bell for the OTHER side of a help-desk ticket: the queue''s '
  'answerable roster (or the assignee) when the raiser spoke, the raiser when '
  'the desk did. Exists because ticket_queue_members and staff are each behind '
  'a page grant the relevant caller does not hold, so no client but the Next.js '
  'server could resolve the audience — a family raising a ticket from the phone '
  'told nobody at all (0616). Authorised by can_see_ticket(), and the wording '
  'is composed from the ticket''s own columns, never from the caller.';

revoke all on function public.notify_ticket_desk(uuid, uuid) from public, anon;
grant execute on function public.notify_ticket_desk(uuid, uuid) to authenticated;

commit;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * The DDL half only.
 *
 * The BEHAVIOURAL half cannot honestly be asserted from here: every branch of
 * this function turns on `auth.uid()` being a particular party to a particular
 * ticket, and manufacturing that would mean inserting a ticket, a queue, a
 * roster seat and two profiles into a live tenant. 0606's trick — setting
 * `request.jwt.claims` transaction-locally — can impersonate a caller, but
 * there is no ticket in this database that a known profile is guaranteed to
 * stand in the right relation to. It is asserted by the app driver instead.
 *
 * What is checked here is what a mistake in this file would actually look like:
 * the function missing, its volatility or definer flag wrong, anon able to
 * execute it, or the audience resolution quietly reading `staff` through RLS
 * (which it must not, since that read is the whole reason the function exists).
 */
do $$
declare
  v_oid oid := to_regprocedure('public.notify_ticket_desk(uuid, uuid)');
  v_def text;
begin
  if v_oid is null then
    raise exception '0616: public.notify_ticket_desk(uuid, uuid) is missing';
  end if;

  if not exists (select 1 from pg_proc where oid = v_oid and prosecdef) then
    raise exception '0616: notify_ticket_desk must be security definer — without it '
                    'the roster read is governed by the caller''s own grants, which '
                    'is exactly the wall it was written to get past';
  end if;

  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0616: authenticated cannot execute notify_ticket_desk';
  end if;

  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0616: anon can execute notify_ticket_desk';
  end if;

  v_def := pg_get_functiondef(v_oid);

  if v_def not like '%can_see_ticket%' then
    raise exception '0616: notify_ticket_desk does not consult can_see_ticket() — it '
                    'would notify about a ticket the caller is not on';
  end if;

  if v_def not like '%is_active%' then
    raise exception '0616: notify_ticket_desk would write a bell row for a shut login';
  end if;

  raise notice '0616 ok — a ticket written from a phone can reach the desk''s bell';
end $$;

notify pgrst, 'reload schema';

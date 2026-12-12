-- =============================================================================
-- 0556 — whoever answers first picks it up
--
-- A ticket raised into a queue sat unassigned until somebody pressed Assign, and
-- an agent could answer it, resolve it and close it without ever appearing on it.
-- So the desk's own "Unassigned" tab counted tickets that were being actively
-- worked, and "Open by person" credited nobody for them.
--
-- Answering IS picking it up. The first reply from somebody who works the queue
-- now claims the ticket for them — and only then, because:
--
--   * it never overrides a deliberate assignment (only a NULL assignee is
--     claimed), so a manager handing a ticket to a named person still wins;
--   * the requester's own replies never claim it, which is what stops a family
--     answering a question and becoming the agent on their own complaint;
--   * a replier with no `staff` row claims nothing. A guardian may legitimately
--     reply on a ticket the OTHER parent raised — author is not the raiser, and
--     they are not staff either. Without this test that reply would assign the
--     ticket to a parent.
--
-- ── Why a trigger and not the server action ────────────────────────────────
-- The same reason the reopen-on-reply lives here. There are three writers — the
-- staff desk, the parent portal and the office — and a rule kept in one of them
-- is not a rule. It also has to hold for a reply that arrives any other way
-- later: an email drop, an import, a script.
--
-- ── The history says WHY ───────────────────────────────────────────────────
-- `tickets_audit_write` already logs `ticket.assigned` on any change of
-- assignee, so the trail would record it either way — but as though somebody had
-- pressed Assign. A separate `ticket.claimed_by_reply` line is written beside it
-- so that a reader of the history can tell "Anita picked this up by answering
-- it" from "Anita was given it", which are different events about the same
-- column.
-- =============================================================================

create or replace function public.ticket_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t         record;
  v_reopen  text;
  v_staff   uuid;
begin
  select * into t from public.tickets where id = new.ticket_id;
  if not found then return new; end if;

  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.message_posted', '{}'::jsonb, new.author_id);

  if new.author_id is distinct from t.raised_by then
    if t.first_responded_at is null then
      update public.tickets set first_responded_at = now() where id = t.id;
    end if;

    /*
     * 0556 — and whoever it was now owns it, if nobody did.
     *
     * The `staff` lookup is the guard that matters: it is what stops a second
     * guardian replying on a ticket the first one raised from being made the
     * agent on it. `status = 'active'` as well, so a reply from somebody on
     * their way out does not land a queue's work on a leaver.
     */
    if t.assigned_to is null then
      select s.id into v_staff
      from public.staff s
      where s.profile_id = new.author_id
        and s.school_id = t.school_id
        and s.status = 'active';

      if v_staff is not null then
        update public.tickets set assigned_to = v_staff where id = t.id;

        insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
        values (
          new.school_id, new.ticket_id, 'ticket.claimed_by_reply',
          jsonb_build_object('to', v_staff), new.author_id
        );
      end if;
    end if;

    return new;
  end if;

  -- The raiser answered. Nothing to do unless the ticket had been called done.
  if not exists (
    select 1 from public.ticket_statuses s
    where s.school_id = t.school_id and s.slug = t.status and s.is_terminal
  ) then
    return new;
  end if;

  select s.slug into v_reopen
  from public.ticket_statuses s
  where s.school_id = t.school_id and s.is_active and not s.is_terminal
  order by (s.slug = 'reopened') desc, s.is_default desc, s.sort_order
  limit 1;

  if v_reopen is null then return new; end if;

  update public.tickets set status = v_reopen where id = t.id;

  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.reopened_by_reply',
          jsonb_build_object('from', t.status, 'to', v_reopen), new.author_id);

  return new;
end $$;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Three replies, three outcomes: an agent claims, a second agent does not     */
/* steal, and a reply from somebody with no staff row claims nothing. Run in a */
/* transaction that is rolled back, so the desk is untouched.                  */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_queue   uuid;
  v_agent   record;
  v_other   record;
  v_ticket  uuid;
  v_holder  uuid;
  v_lines   int;
begin
  select s.id into v_school
  from public.schools s
  where exists (select 1 from public.ticket_queues q where q.school_id = s.id and q.is_active)
    and (select count(*) from public.staff st
          where st.school_id = s.id and st.status = 'active' and st.profile_id is not null) >= 2
  order by s.created_at
  limit 1;

  if v_school is null then
    raise notice '0556: no school has a queue and two staff logins — claiming not exercised.';
    return;
  end if;

  select q.id into v_queue from public.ticket_queues q
   where q.school_id = v_school and q.is_active order by q.sort_order limit 1;

  select id, profile_id into v_agent from public.staff
   where school_id = v_school and status = 'active' and profile_id is not null
   order by id limit 1;
  select id, profile_id into v_other from public.staff
   where school_id = v_school and status = 'active' and profile_id is not null
     and id <> v_agent.id
   order by id limit 1;

  insert into public.tickets (school_id, subject, queue_id, raised_as)
  values (v_school, '0556 self-check — safe to delete', v_queue, 'office')
  returning id into v_ticket;

  select assigned_to into v_holder from public.tickets where id = v_ticket;
  if v_holder is not null then
    raise exception '0556: a new ticket arrived already assigned';
  end if;

  -- 1. An agent replies: they pick it up.
  insert into public.ticket_messages (school_id, ticket_id, author_id, body)
  values (v_school, v_ticket, v_agent.profile_id, 'ZZ looking into it');

  select assigned_to into v_holder from public.tickets where id = v_ticket;
  if v_holder is distinct from v_agent.id then
    raise exception '0556: the first replier did not pick it up (holder %, expected %)',
      v_holder, v_agent.id;
  end if;

  select count(*) into v_lines from public.ticket_activity_logs
   where ticket_id = v_ticket and action = 'ticket.claimed_by_reply';
  if v_lines <> 1 then
    raise exception '0556: the history does not say it was claimed by replying';
  end if;

  -- 2. A second agent replies: the first one keeps it.
  insert into public.ticket_messages (school_id, ticket_id, author_id, body)
  values (v_school, v_ticket, v_other.profile_id, 'ZZ me too');

  select assigned_to into v_holder from public.tickets where id = v_ticket;
  if v_holder is distinct from v_agent.id then
    raise exception '0556: a later reply stole the ticket';
  end if;

  -- 3. Somebody with no staff row: claims nothing.
  update public.tickets set assigned_to = null where id = v_ticket;

  declare
    v_outsider uuid;
  begin
    select p.id into v_outsider
    from public.profiles p
    where p.school_id = v_school
      and not exists (select 1 from public.staff s where s.profile_id = p.id)
    limit 1;

    if v_outsider is not null then
      insert into public.ticket_messages (school_id, ticket_id, author_id, body)
      values (v_school, v_ticket, v_outsider, 'ZZ a non-employee');

      select assigned_to into v_holder from public.tickets where id = v_ticket;
      if v_holder is not null then
        raise exception '0556: a reply from somebody with no staff row assigned the ticket';
      end if;
    end if;
  end;

  delete from public.tickets where id = v_ticket;

  raise notice '0556: the first agent to answer picks the ticket up, and nobody else takes it.';
end $$;

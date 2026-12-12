-- =============================================================================
-- 0552 — a ticket can be read back as it is written
--
-- 0547's `tickets_select` policy was `can_see_ticket(id)`, and that made
-- `insert … returning` impossible. Every server action in the module does
-- exactly that — `.insert(…).select('id, ticket_no').single()` — so no staff
-- member and no parent could raise a ticket at all. The plain INSERT was
-- accepted; adding RETURNING turned it into "new row violates row-level
-- security policy for table tickets", which reads like an authorisation problem
-- and is not one.
--
-- ── Why ─────────────────────────────────────────────────────────────────────
-- RETURNING is a READ, so the SELECT policy is applied to the row just written.
-- `can_see_ticket()` is `stable`, so it runs on the statement's snapshot — and
-- that snapshot predates the row it is being asked about. It found nothing,
-- returned NULL, and NULL is not TRUE, so the policy refused.
--
-- The same reasoning has a second, quieter consequence on UPDATE.
-- `tickets_update`'s `with check` called `can_respond_ticket(id)`, which read
-- the row's OLD `queue_id` from its snapshot. The whole point of repeating the
-- test in `with check` was to stop an agent moving a ticket into a queue they
-- have no seat on — and it could not, because it was still looking at the queue
-- the ticket was leaving. `moveTicket`'s own comment claimed the opposite.
--
-- ── The fix: the policies read COLUMNS, the pages read FUNCTIONS ────────────
-- A policy on `tickets` may not ask a question that requires reading `tickets`.
-- So the three arms are expressed against the row in front of the policy —
-- `raised_by`, `student_id`, `assigned_to`, `queue_id` — and the only functions
-- left in them are ones that read OTHER tables: the queue roster, the caller's
-- guardianship, the caller's grants.
--
-- `can_see_ticket()` and friends stay, unchanged in meaning and now defined in
-- terms of the same helper the policies use, so the two cannot drift. They are
-- what the PAGES call — by then the row exists, and asking one question about a
-- ticket id is much better than a page re-deriving a four-armed rule.
--
-- ── And a comment in 0547 that overclaimed ─────────────────────────────────
-- `force row level security` was described there as making the policies apply
-- "not even to the table owner". It does not, here: these tables are owned by
-- `postgres`, which carries BYPASSRLS, and a BYPASSRLS role is exempt from FORCE.
-- The flag is kept — it would start meaning something if ownership ever changed
-- — but it is not load-bearing, and the trail tables' real guarantee is that
-- they have no insert policy and one definer writer.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. One question about a QUEUE, asked the same way everywhere
--
-- Factored out of `can_respond_ticket` / `can_manage_ticket` so that the
-- policies (which may only look at a queue id) and the helpers (which are handed
-- a ticket id) resolve through identical logic. Three arms, in this order:
-- a named seat on the roster; the fallback for an unrostered queue; oversight.
-- -----------------------------------------------------------------------------
create or replace function public.ticket_queue_access(p_queue_id uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.ticket_roster_grant(p_queue_id, p_action)
    or (public.ticket_queue_unrostered(p_queue_id) and (select public.can_do('helpdesk', 'edit')))
    or (select public.can_do('helpdesk', 'approve'));
$$;

revoke all on function public.ticket_queue_access(uuid, text) from public, anon;
grant execute on function public.ticket_queue_access(uuid, text) to authenticated;

-- `can_manage_ticket_queue` becomes the one-word case of it, so the raise form
-- and the policies cannot answer differently.
create or replace function public.can_manage_ticket_queue(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.ticket_queue_access(p_queue_id, 'manage')
    and exists (
      select 1 from public.ticket_queues q
      where q.id = p_queue_id and q.school_id = (select public.current_school_id())
    );
$$;


-- -----------------------------------------------------------------------------
-- 2. The helpers, re-expressed — same meaning, one source of truth
-- -----------------------------------------------------------------------------
create or replace function public.can_see_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    t.raised_by = (select auth.uid())
    or (
      t.student_id is not null
      and t.student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_do('parent_helpdesk', 'view'))
    )
    or t.assigned_to = (select iam.current_staff_id())
    or public.ticket_queue_access(t.queue_id, 'respond')
    or public.ticket_queue_access(t.queue_id, 'manage')
  from public.tickets t
  where t.id = p_ticket_id
    and t.school_id = (select public.current_school_id());
$$;

create or replace function public.can_respond_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    t.assigned_to = (select iam.current_staff_id())
    or public.ticket_queue_access(t.queue_id, 'respond')
    or public.ticket_queue_access(t.queue_id, 'manage')
  from public.tickets t
  where t.id = p_ticket_id
    and t.school_id = (select public.current_school_id());
$$;

create or replace function public.can_manage_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.ticket_queue_access(t.queue_id, 'manage')
  from public.tickets t
  where t.id = p_ticket_id
    and t.school_id = (select public.current_school_id());
$$;


-- -----------------------------------------------------------------------------
-- 3. The policies, on columns
-- -----------------------------------------------------------------------------

/*
 * SELECT.
 *
 * Every arm reads a column of the row in front of it, so the policy holds for a
 * row that has only just been written — which is what RETURNING needs.
 *
 * `raised_by = auth.uid()` is unconditional and first: whoever wrote a ticket can
 * always read it back, whichever door they came through, and that is also the arm
 * that makes `insert … returning` work for a parent who holds no staff grant.
 */
drop policy if exists tickets_select on public.tickets;
create policy tickets_select on public.tickets for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      raised_by = (select auth.uid())
      or (
        student_id is not null
        and student_id = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.can_do('parent_helpdesk', 'view'))
      )
      or assigned_to = (select iam.current_staff_id())
      or (select public.ticket_queue_access(tickets.queue_id, 'respond'))
      or (select public.ticket_queue_access(tickets.queue_id, 'manage'))
    )
  );

/*
 * UPDATE.
 *
 * `using` gates which row may be touched — read off the row as it stands. `with
 * check` gates what it may BECOME, and now genuinely does: because it tests
 * `queue_id` on the new row rather than asking a function that would have read
 * the old one, an agent cannot move a ticket into a queue they have no seat on
 * and thereby take it out of their own sight.
 *
 * A parent is admitted by neither, deliberately. Their reply is what reopens a
 * finished ticket, and `ticket_messages_after_insert()` does that as its definer.
 */
drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      assigned_to = (select iam.current_staff_id())
      or (select public.ticket_queue_access(tickets.queue_id, 'respond'))
      or (select public.ticket_queue_access(tickets.queue_id, 'manage'))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      assigned_to = (select iam.current_staff_id())
      or (select public.ticket_queue_access(tickets.queue_id, 'respond'))
      or (select public.ticket_queue_access(tickets.queue_id, 'manage'))
    )
  );

/*
 * The other five tables are NOT affected by any of this, and it is worth saying
 * why rather than leaving the asymmetry looking like an oversight: their
 * policies call `can_see_ticket(ticket_id)` / `can_respond_ticket(ticket_id)`,
 * which read `tickets` — a DIFFERENT table from the one being written, whose row
 * already exists by the time a message, a note or a file is attached to it. The
 * snapshot problem only arises when a policy has to ask about the very row the
 * statement is creating.
 */


-- -----------------------------------------------------------------------------
-- 4. Self-verification — the exact call the application makes
--
-- Not "does the policy exist". The bug this migration fixes was invisible to
-- every check of that kind: the policy existed, its predicate evaluated TRUE
-- against a synthetic row, and the insert still failed. So this performs the real
-- `insert … returning` as a real parent, inside a transaction it rolls back.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_parent  uuid;
  v_queue   uuid;
  v_child   uuid;
  v_ticket  record;
  v_seen    int;
begin
  -- Any school with a parent login and a family-open queue. Nothing is seeded
  -- for this; if no tenant qualifies the block says so and passes, because a
  -- fresh database has no families in it yet.
  select s.id into v_school
  from public.schools s
  where exists (
          select 1 from public.profiles p
          where p.school_id = s.id and p.role = 'parent' and p.is_active)
    and exists (
          select 1 from public.ticket_queues q
          where q.school_id = s.id and q.is_active and q.open_to_parents)
  order by s.created_at
  limit 1;

  if v_school is null then
    raise notice '0552: no tenant has both a parent login and a family-open queue — insert-returning not exercised.';
    return;
  end if;

  select p.id into v_parent
  from public.profiles p
  where p.school_id = v_school and p.role = 'parent' and p.is_active
  order by p.id
  limit 1;

  select q.id into v_queue
  from public.ticket_queues q
  where q.school_id = v_school and q.is_active and q.open_to_parents
  order by q.sort_order
  limit 1;

  -- Act as that parent, exactly as PostgREST would.
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_parent, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select (iam.guardian_student_ids())[1] into v_child;

  insert into public.tickets
    (school_id, subject, description, queue_id, raised_by, raised_as, student_id)
  values
    (v_school, '0552 self-check — safe to delete',
     'Written and read back by migration 0552''s verification block.',
     v_queue, v_parent, 'parent', v_child)
  returning id, ticket_no, status into v_ticket;

  if v_ticket.id is null then
    raise exception '0552: insert … returning gave back no row';
  end if;
  if v_ticket.ticket_no is null then
    raise exception '0552: the number trigger did not run';
  end if;

  -- And the row is readable afterwards, through the same policy.
  select count(*) into v_seen from public.tickets where id = v_ticket.id;
  if v_seen <> 1 then
    raise exception '0552: the parent cannot read back the ticket they just raised';
  end if;

  -- A plain UPDATE must still be refused for them.
  update public.tickets set subject = 'hijacked' where id = v_ticket.id;
  if found then
    raise exception '0552: tickets_update admitted a parent';
  end if;

  execute 'reset role';
  perform set_config('request.jwt.claims', null, true);

  -- Undo it. The trail rows cascade with the ticket.
  delete from public.tickets where id = v_ticket.id;

  raise notice '0552: a parent raised %, read it back, and could not edit it.', v_ticket.ticket_no;
exception
  when others then
    -- The role has to come back whatever happens, or the rest of the migration
    -- runs as `authenticated` and every subsequent statement is refused for a
    -- reason that has nothing to do with itself.
    begin execute 'reset role'; exception when others then null; end;
    raise;
end $$;

-- =============================================================================
-- 0555 — a permission question answers yes or no, never "don't know"
--
-- The five help-desk access functions could return NULL. `can_respond_ticket`
-- on an UNASSIGNED ticket evaluated
--
--     t.assigned_to = iam.current_staff_id()   -- null = uuid  →  NULL
--     or ticket_queue_access(…, 'respond')     -- false
--     or ticket_queue_access(…, 'manage')      -- false
--
-- and `NULL or false or false` is NULL, not false. The same shape is in
-- `can_see_ticket` and `ticket_is_mine`, and all five return NULL for a ticket
-- id that matches no row at all, because a `select … from tickets where id = x`
-- with no match makes the function itself return null.
--
-- ── Why this was not a hole, and is still worth fixing ─────────────────────
-- RLS treats NULL as a refusal: `using (… and (select can_respond_ticket(id)))`
-- admits only TRUE, so every policy already behaved correctly, and the
-- application reads these through `Boolean(data)`, which is also correct.
-- Nothing was leaking.
--
-- But a security predicate whose third answer is "unknown" is a loaded gun
-- pointed at the next caller. `not can_respond_ticket(x)` is NULL, not true — so
-- the obvious way to write "people who may NOT respond" silently matches
-- nobody. A guard written that way would look like it was working.
--
-- Found by a test that asserted `=== false` and got null. That is the version of
-- this bug worth having: it failed loudly in a check rather than quietly in a
-- policy somebody writes next year.
-- =============================================================================

create or replace function public.ticket_is_mine(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      coalesce(t.raised_by = (select auth.uid()), false)
      or coalesce(
           t.student_id is not null
           and t.student_id = any ((select iam.guardian_student_ids())::uuid[])
           and (select public.can_do('parent_helpdesk', 'view')),
           false)
    from public.tickets t
    where t.id = p_ticket_id
      and t.school_id = (select public.current_school_id())
  ), false);
$$;

create or replace function public.can_see_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      coalesce(t.raised_by = (select auth.uid()), false)
      or coalesce(
           t.student_id is not null
           and t.student_id = any ((select iam.guardian_student_ids())::uuid[])
           and (select public.can_do('parent_helpdesk', 'view')),
           false)
      or coalesce(t.assigned_to = (select iam.current_staff_id()), false)
      or public.ticket_queue_access(t.queue_id, 'respond')
      or public.ticket_queue_access(t.queue_id, 'manage')
    from public.tickets t
    where t.id = p_ticket_id
      and t.school_id = (select public.current_school_id())
  ), false);
$$;

create or replace function public.can_respond_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      coalesce(t.assigned_to = (select iam.current_staff_id()), false)
      or public.ticket_queue_access(t.queue_id, 'respond')
      or public.ticket_queue_access(t.queue_id, 'manage')
    from public.tickets t
    where t.id = p_ticket_id
      and t.school_id = (select public.current_school_id())
  ), false);
$$;

create or replace function public.can_manage_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select public.ticket_queue_access(t.queue_id, 'manage')
    from public.tickets t
    where t.id = p_ticket_id
      and t.school_id = (select public.current_school_id())
  ), false);
$$;

create or replace function public.can_raise_ticket_in_queue(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select
      q.is_active
      and (
        (
          q.open_to_staff
          and (select public.can_do('helpdesk', 'edit'))
          and (
            public.ticket_queue_unrostered(q.id)
            or public.ticket_roster_grant(q.id, 'create')
            or public.ticket_roster_grant(q.id, 'respond')
            or public.ticket_roster_grant(q.id, 'manage')
          )
        )
        or (
          q.open_to_parents
          and (select public.can_do('parent_helpdesk', 'edit'))
          and public.ticket_queue_admits_my_children(q.id)
        )
      )
    from public.ticket_queues q
    where q.id = p_queue_id
      and q.school_id = (select public.current_school_id())
  ), false);
$$;

create or replace function public.can_manage_ticket_queue(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select public.ticket_queue_access(q.id, 'manage')
    from public.ticket_queues q
    where q.id = p_queue_id
      and q.school_id = (select public.current_school_id())
  ), false);
$$;

-- The class helpers have the same no-row shape: a student id that matches
-- nothing made `ticket_queue_admits_student` return null, which in the insert
-- policy reads as a refusal — right answer, wrong reason, and the reason is what
-- the next person will rely on.
create or replace function public.ticket_queue_admits_student(
  p_queue_id   uuid,
  p_student_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select public.ticket_queue_admits_class(p_queue_id, s.class_name)
    from public.students s
    join public.ticket_queues q on q.id = p_queue_id and q.school_id = s.school_id
    where s.id = p_student_id
  ), false);
$$;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Asked with ids that match nothing, which is the case that produced NULL.    */
/* `is not true` would pass for null; `is false` is the assertion that does    */
/* not.                                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_nothing uuid := '00000000-0000-0000-0000-000000000000';
  f         text;
  v_answer  boolean;
begin
  foreach f in array array[
    'ticket_is_mine', 'can_see_ticket', 'can_respond_ticket',
    'can_manage_ticket', 'can_raise_ticket_in_queue', 'can_manage_ticket_queue'
  ] loop
    execute format('select public.%I($1)', f) into v_answer using v_nothing;
    if v_answer is null then
      raise exception '0555: %(uuid) still answers NULL for a row that does not exist', f;
    end if;
    if v_answer then
      raise exception '0555: %(uuid) said YES about a row that does not exist', f;
    end if;
  end loop;

  select public.ticket_queue_admits_student(v_nothing, v_nothing) into v_answer;
  if v_answer is null then
    raise exception '0555: ticket_queue_admits_student still answers NULL';
  end if;

  /*
   * And the case that started it: a real, UNASSIGNED ticket asked by a caller
   * with no staff row. `t.assigned_to = iam.current_staff_id()` is the null
   * comparison, and it must now fold to false rather than poison the whole OR.
   */
  declare
    v_ticket uuid;
  begin
    select id into v_ticket from public.tickets where assigned_to is null limit 1;
    if v_ticket is not null then
      select public.can_respond_ticket(v_ticket) into v_answer;
      if v_answer is null then
        raise exception '0555: an unassigned ticket still answers NULL to can_respond_ticket';
      end if;
    end if;
  end;

  raise notice '0555: every help-desk permission question answers true or false.';
end $$;

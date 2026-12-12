-- =============================================================================
-- 0553 — a queue can name its departments, and the classes it serves
--
-- Two things a school asked for while setting the desk up, and they are the same
-- shape: a queue was allowed ONE department and no notion of which classes it
-- was for.
--
-- ── Departments: many, and they are the roster ─────────────────────────────
-- `ticket_queues.department_id` is dropped rather than turned into a list, because
-- a list of departments on the queue would be a SECOND place saying which
-- departments work a queue — `ticket_queue_members` already says it, with the
-- three grants attached. In a school those are the same fact: the department that
-- answers transport tickets IS the transport department. So the creation form's
-- department picker writes roster seats, and the column goes.
--
-- What the column was FOR still has to work: `tickets.department_id` is
-- denormalised so the dashboard can cut by department without a join. It now
-- resolves from the roster when a queue names exactly one department, and stays
-- null when it names several — which is honest. A queue owned by three
-- departments has no single owner until somebody is assigned, and inventing one
-- would put every unassigned ticket under whichever department sorted first.
--
-- ── Classes: by NAME, not by id ────────────────────────────────────────────
-- `classes` is year-scoped — one row per class per academic session — so the
-- "Grade 10" a queue was pinned to in 2026-27 is a different row in 2027-28, and
-- a queue scoped by id would quietly serve nobody the moment the year turned.
-- The subject-teacher mapping learned this the same way: a rollover copies by
-- class NAME.
--
-- So `ticket_queue_classes.class_name` is text, matched against
-- `students.class_name`, and a queue scoped to "Grade 10" keeps meaning Grade 10
-- for as long as the school uses that name.
--
-- ── Empty means everybody ──────────────────────────────────────────────────
-- The same convention the roster already uses. A queue with no class rows serves
-- every class, which is what all seven seeded queues do, so nothing changes for a
-- school that never opens this screen. Naming one class NARROWS the queue.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The classes a queue serves
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_queue_classes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  queue_id   uuid not null,
  -- Free text, matched against `students.class_name`, which is also free text.
  -- Deliberately NOT a foreign key to `classes` — see the header.
  class_name text not null,
  created_at timestamptz not null default now(),
  constraint ticket_queue_classes_name_sane
    check (btrim(class_name) <> '' and length(class_name) <= 80),
  foreign key (queue_id, school_id)
    references public.ticket_queues (id, school_id) on delete cascade
);

-- Case-insensitive, because "Grade 10" and "grade 10" are one class to everybody
-- except a string comparison.
create unique index if not exists ticket_queue_classes_per_queue
  on public.ticket_queue_classes (queue_id, lower(class_name));
create index if not exists ticket_queue_classes_school_queue
  on public.ticket_queue_classes (school_id, queue_id);

comment on table public.ticket_queue_classes is
  'Which classes a queue serves, BY NAME — `classes` is year-scoped, so an id '
  'would stop matching the moment the year turned. Empty for a queue means '
  'every class, which is the convention ticket_queue_members already uses.';


-- -----------------------------------------------------------------------------
-- 2. Does this queue serve that class?
-- -----------------------------------------------------------------------------
/**
 * Does this queue serve that class?
 *
 * ── Scoped by the QUEUE, not by the session ────────────────────────────────
 * The first draft added `and c.school_id = current_school_id()` to both halves,
 * which reads like defence and is the opposite. `current_school_id()` is null for
 * any caller without a tenant session — a migration, a cron job, the service role
 * — and a null school matched no class rows, so the "this queue names no classes"
 * arm came back TRUE and the function admitted EVERY class. It fails OPEN, on the
 * one function whose whole job is to narrow. 0553's own verification block caught
 * it on first application.
 *
 * The queue id is the key and needs no help: `ticket_queue_classes` rows belong to
 * exactly one queue, and a caller from another school cannot get a foreign queue
 * id past `tickets_insert`'s own `school_id = current_school_id()` test. So the
 * session is not consulted here at all, and the answer is the same for everybody
 * who is entitled to ask.
 */
create or replace function public.ticket_queue_admits_class(
  p_queue_id   uuid,
  p_class_name text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    not exists (
      select 1 from public.ticket_queue_classes c where c.queue_id = p_queue_id
    )
    or exists (
      select 1 from public.ticket_queue_classes c
      where c.queue_id = p_queue_id
        and lower(btrim(c.class_name)) = lower(btrim(coalesce(p_class_name, '')))
    );
$$;

/**
 * The same question about a named child.
 *
 * A student with no class on their record is admitted by an UNSCOPED queue and
 * refused by a scoped one, which is the conservative reading: the school said
 * "these classes only", and a child the school cannot place is not one of them.
 *
 * The student is pinned to the QUEUE's school rather than to the session's, for
 * the reason above — and that join is what stops a student id from one tenant
 * being tested against another tenant's queue.
 */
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
  select public.ticket_queue_admits_class(p_queue_id, s.class_name)
  from public.students s
  join public.ticket_queues q on q.id = p_queue_id and q.school_id = s.school_id
  where s.id = p_student_id;
$$;

/**
 * Is the queue offered to this FAMILY at all?
 *
 * True when any of the caller's children is in a class the queue serves. The
 * per-child test is still made at insert time — a parent of a Grade 2 and a
 * Grade 10 sees a Grade-10-only queue, and may only raise in it about the elder.
 *
 * This one IS session-bound, through `iam.guardian_student_ids()`, and that is
 * correct: it is a question about the caller. A sessionless caller has no
 * children, so the second arm is false — and the first arm (an unscoped queue)
 * is the same answer it gives everybody.
 */
create or replace function public.ticket_queue_admits_my_children(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    not exists (
      select 1 from public.ticket_queue_classes c where c.queue_id = p_queue_id
    )
    or exists (
      select 1
      from public.students s
      join public.ticket_queue_classes c
        on c.queue_id = p_queue_id
       and lower(btrim(c.class_name)) = lower(btrim(coalesce(s.class_name, '')))
      where s.id = any ((select iam.guardian_student_ids())::uuid[])
    );
$$;

revoke all on function public.ticket_queue_admits_class(uuid, text)   from public, anon;
revoke all on function public.ticket_queue_admits_student(uuid, uuid) from public, anon;
revoke all on function public.ticket_queue_admits_my_children(uuid)   from public, anon;

grant execute on function public.ticket_queue_admits_class(uuid, text)   to authenticated;
grant execute on function public.ticket_queue_admits_student(uuid, uuid) to authenticated;
grant execute on function public.ticket_queue_admits_my_children(uuid)   to authenticated;


-- -----------------------------------------------------------------------------
-- 3. The family door now respects the class scope
-- -----------------------------------------------------------------------------
create or replace function public.can_raise_ticket_in_queue(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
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
        -- 0553: and at least one of this login's children is in a class the
        -- queue serves. Unscoped queues are unaffected.
        and public.ticket_queue_admits_my_children(q.id)
      )
    )
  from public.ticket_queues q
  where q.id = p_queue_id
    and q.school_id = (select public.current_school_id());
$$;

-- A family's queue PICKER is the select policy, so the same filter belongs there
-- — otherwise a scoped queue is offered and then refuses the submission.
drop policy if exists ticket_queues_select on public.ticket_queues;
create policy ticket_queues_select on public.ticket_queues for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('helpdesk', 'view'))
      or (
        is_active
        and open_to_parents
        and (select public.can_do('parent_helpdesk', 'view'))
        and (select public.ticket_queue_admits_my_children(ticket_queues.id))
      )
    )
  );

/*
 * And the insert tests the CHILD, not just the family.
 *
 * `can_raise_ticket_in_queue` answers "is this queue offered to me", which is
 * true for a parent with one qualifying child. This is the narrower question the
 * row itself has to satisfy: a parent of a Grade 2 and a Grade 10 may raise in a
 * Grade-10-only queue about the elder, and not about the younger.
 */
drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and raised_by = (select auth.uid())
    and (select public.can_raise_ticket_in_queue(queue_id))
    and (
      student_id is null
      or student_id = any ((select iam.guardian_student_ids())::uuid[])
      or (select public.can_do('helpdesk', 'edit'))
    )
    and (
      student_id is null
      or (select public.ticket_queue_admits_student(tickets.queue_id, tickets.student_id))
    )
  );


-- -----------------------------------------------------------------------------
-- 4. The owning department is read off the roster now
-- -----------------------------------------------------------------------------
create or replace function public.tickets_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sla         record;
  v_status      text;
  v_departments uuid[];
begin
  if tg_op = 'INSERT' then
    select s.slug into v_status
    from public.ticket_statuses s
    where s.school_id = new.school_id and s.slug = new.status and s.is_active;

    if v_status is null then
      select s.slug into v_status
      from public.ticket_statuses s
      where s.school_id = new.school_id and s.is_active
      order by s.is_default desc, s.sort_order, s.name
      limit 1;
      new.status := coalesce(v_status, new.status);
    end if;
  end if;

  -- The department that owns it: the assignee's, or — while nobody has picked it
  -- up — the queue's, when its roster names exactly ONE department. Several
  -- departments leave it null rather than picking whichever sorted first, which
  -- would file every unassigned ticket under an arbitrary one of them.
  new.department_id := null;
  if new.assigned_to is not null then
    select s.department_id into new.department_id
    from public.staff s where s.id = new.assigned_to;
  end if;
  if new.department_id is null then
    /*
     * Collected into an array and then counted, rather than a `having count(*) = 1`
     * on a bare select.
     *
     * That was the first version and it is not valid SQL: `having` with no `group
     * by` makes the whole query one aggregate group, so selecting a plain column
     * beside it is rejected — "column m.department_id must appear in the GROUP BY
     * clause". PL/pgSQL does not parse a statement until it first RUNS, so the
     * function was created without complaint and every ticket insert would have
     * failed at the point of use. Re-running the previous migration, whose
     * self-check raises a ticket, is what surfaced it.
     */
    select coalesce(array_agg(distinct m.department_id), '{}'::uuid[])
    into v_departments
    from public.ticket_queue_members m
    where m.queue_id = new.queue_id
      and m.school_id = new.school_id
      and m.department_id is not null;

    if array_length(v_departments, 1) = 1 then
      new.department_id := v_departments[1];
    end if;
  end if;

  if tg_op = 'INSERT'
     or new.queue_id is distinct from old.queue_id
     or new.priority is distinct from old.priority
  then
    select p.response_minutes, p.resolution_minutes into v_sla
    from public.ticket_sla_policies p
    where p.queue_id = new.queue_id and p.priority = new.priority;

    if found then
      new.response_due_at   := now() + make_interval(mins => v_sla.response_minutes);
      new.resolution_due_at := now() + make_interval(mins => v_sla.resolution_minutes);
    else
      new.response_due_at   := null;
      new.resolution_due_at := null;
    end if;
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if exists (
      select 1 from public.ticket_statuses s
      where s.school_id = new.school_id and s.slug = new.status and s.is_terminal
    ) then
      if new.resolved_at is null then new.resolved_at := now(); end if;
      new.closed_at := now();
      new.progress  := 100;
    elsif exists (
      select 1 from public.ticket_statuses s
      where s.school_id = new.school_id and s.slug = old.status and s.is_terminal
    ) then
      new.resolved_at    := null;
      new.closed_at      := null;
      new.reopened_count := coalesce(old.reopened_count, 0) + 1;
      if coalesce(new.progress, 0) >= 100 then new.progress := 50; end if;
    end if;
  end if;

  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.progress := greatest(
      coalesce(new.progress, 0),
      coalesce((
        select s.progress_floor from public.ticket_statuses s
        where s.school_id = new.school_id and s.slug = new.status
      ), 0)
    );
  end if;

  return new;
end $$;

/*
 * Carry anything the single column was holding into the roster before it goes,
 * so a school that had already named an owning department keeps it.
 *
 * Wrapped in a column-exists test because this file is re-runnable: on a second
 * application the column is already gone and a bare `select q.department_id`
 * fails to PARSE, which no `if exists` around the statement can prevent — the
 * planner reads the whole block before any of it runs. `execute` defers the
 * parse to the moment it is known to be safe.
 */
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ticket_queues'
      and column_name = 'department_id'
  ) then
    execute $q$
      insert into public.ticket_queue_members
        (school_id, queue_id, department_id, can_create, can_respond, can_manage)
      select q.school_id, q.id, q.department_id, true, true, false
      from public.ticket_queues q
      where q.department_id is not null
      on conflict do nothing
    $q$;
  end if;
end $$;

alter table public.ticket_queues drop column if exists department_id;


-- -----------------------------------------------------------------------------
-- 5. RLS on the new table
--
-- Readable by the staff desk, and by a family — their queue picker resolves
-- through `ticket_queue_admits_my_children`, which is a definer function and so
-- does not need this; but the portal renders the scope as a line of copy ("for
-- Grade 9 and Grade 10 only"), and a family should be able to read why a queue
-- they were told about is not on their list.
-- -----------------------------------------------------------------------------
alter table public.ticket_queue_classes enable row level security;

drop policy if exists ticket_queue_classes_select on public.ticket_queue_classes;
create policy ticket_queue_classes_select on public.ticket_queue_classes for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('helpdesk', 'view'))
      or (select public.can_do('parent_helpdesk', 'view'))
    )
  );

drop policy if exists ticket_queue_classes_write on public.ticket_queue_classes;
create policy ticket_queue_classes_write on public.ticket_queue_classes for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_queue  uuid;
  v_class  text;
  v_other  text;
  v_admits boolean;
begin
  if to_regclass('public.ticket_queue_classes') is null then
    raise exception '0553: ticket_queue_classes is missing';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ticket_queues'
      and column_name = 'department_id'
  ) then
    raise exception '0553: ticket_queues.department_id was not dropped';
  end if;

  -- Every school still has a queue a family can reach: the backfill added no
  -- class rows, so every queue is still unscoped.
  if exists (
    select 1 from public.schools s
    where not exists (
      select 1 from public.ticket_queues q
      where q.school_id = s.id and q.is_active and q.open_to_parents)
  ) then
    raise exception '0553: a school lost its family-open queues';
  end if;

  -- The scoping actually scopes. Done against a real queue and two real class
  -- names in a rolled-back sub-block, because "the function exists" would have
  -- passed for a function that always answered true.
  /*
   * A school that has BOTH a queue and classed students.
   *
   * The first draft took the oldest queue in the database and then looked for
   * students in whatever school owned it — which was a school with no roll, so
   * the block printed "not exercised" and passed without testing the thing it
   * exists to test. A check that can silently skip itself is not a check.
   */
  select s.id into v_school
  from public.schools s
  where exists (select 1 from public.ticket_queues q where q.school_id = s.id and q.is_active)
    and exists (select 1 from public.students st
                 where st.school_id = s.id and st.class_name is not null)
  order by (select count(*) from public.students st
             where st.school_id = s.id and st.class_name is not null) desc
  limit 1;

  if v_school is null then
    raise notice '0553: no school has both a queue and a classed student — narrowing not exercised.';
    return;
  end if;

  select q.id into v_queue
  from public.ticket_queues q
  where q.school_id = v_school and q.is_active
  order by q.sort_order
  limit 1;

  select s.class_name into v_class
  from public.students s
  where s.school_id = v_school and s.class_name is not null
  group by s.class_name
  order by count(*) desc
  limit 1;

  v_other := v_class || ' ZZ-not-a-class';

  -- Unscoped: everything is admitted.
  if not public.ticket_queue_admits_class(v_queue, v_other) then
    raise exception '0553: an unscoped queue refused a class';
  end if;

  insert into public.ticket_queue_classes (school_id, queue_id, class_name)
  values (v_school, v_queue, v_class);

  select public.ticket_queue_admits_class(v_queue, v_class) into v_admits;
  if not v_admits then
    raise exception '0553: a scoped queue refused the class it names';
  end if;

  select public.ticket_queue_admits_class(v_queue, v_other) into v_admits;
  if v_admits then
    raise exception '0553: a scoped queue admitted a class it does not name';
  end if;

  -- Case and whitespace are not a second class.
  select public.ticket_queue_admits_class(v_queue, '  ' || upper(v_class) || ' ') into v_admits;
  if not v_admits then
    raise exception '0553: class matching is case- or space-sensitive';
  end if;

  delete from public.ticket_queue_classes where queue_id = v_queue and class_name = v_class;

  /*
   * And a ticket is still insertable.
   *
   * This is the check the first version of this migration did not have, and its
   * absence is why an invalid `having` clause in `tickets_before_write()` reached
   * the database: PL/pgSQL defers parsing until first execution, so nothing
   * complains until somebody raises a ticket. Asserting the FUNCTION exists would
   * have passed. Raising a ticket is the only thing that would not.
   */
  declare
    v_ticket   record;
    v_dept     uuid;
    v_seat     uuid;
  begin
    select d.id into v_dept from public.departments d where d.school_id = v_school limit 1;

    -- With no department seats: the column must come back null, not fail.
    insert into public.tickets (school_id, subject, queue_id, raised_as)
    values (v_school, '0553 self-check — safe to delete', v_queue, 'office')
    returning id, department_id into v_ticket;
    delete from public.tickets where id = v_ticket.id;

    if v_dept is not null then
      -- With exactly ONE, it is denormalised onto the ticket.
      insert into public.ticket_queue_members
        (school_id, queue_id, department_id, can_create, can_respond, can_manage)
      values (v_school, v_queue, v_dept, true, true, false)
      returning id into v_seat;

      insert into public.tickets (school_id, subject, queue_id, raised_as)
      values (v_school, '0553 self-check two — safe to delete', v_queue, 'office')
      returning id, department_id into v_ticket;

      if v_ticket.department_id is distinct from v_dept then
        raise exception '0553: a queue with one department did not stamp it (% vs %)',
          v_ticket.department_id, v_dept;
      end if;

      delete from public.tickets where id = v_ticket.id;
      delete from public.ticket_queue_members where id = v_seat;
    end if;
  end;

  raise notice '0553: queues scope by class name (checked against %), departments moved to the roster, and a ticket still inserts.', v_class;
end $$;

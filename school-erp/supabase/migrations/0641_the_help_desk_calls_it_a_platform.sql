-- =============================================================================
-- 0641 — THE HELP DESK CALLS IT A PLATFORM.
--
-- House rule (docs/sales/README.md): SchoolRadar is a platform, never
-- "software". The help desk every school is given on day one (0547) broke it
-- twice in the IT queue, the one place staff report trouble with us:
--
--   ticket_queues.description  'Logins, devices, the biometric reader and
--                               this software.'
--                            → 'Logins, devices, the biometric reader and
--                               this platform.'
--   ticket_categories.name     'Software problem' → 'App or website problem'
--
-- Two halves, as in 0547:
--   1. `ensure_ticket_defaults_unchecked` is redefined with the new wording, so
--      a school created from now on is seeded with it. The body is 0547's,
--      copied verbatim apart from those two strings.
--   2. Existing schools are updated ONLY where the row still holds the
--      untouched default. A queue description or category name a school has
--      rewritten is the school's, and is left alone. A category rename that
--      would collide with one the school already made (names are unique per
--      queue, case-folded) is skipped rather than failing the migration.
--
-- Tickets point at categories by id, so every existing ticket in the renamed
-- category shows the new name with no further change. Touch triggers (0547)
-- move `updated_at`.
--
-- The demo seed (scripts/seed-running-school/60-communication.mjs, ticket t23)
-- looks the category up by name and is renamed in the same commit.
-- =============================================================================

begin;

create or replace function public.ensure_ticket_defaults_unchecked(p_school uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_school is null then return; end if;

  -- ── Statuses ──
  -- All-or-nothing rather than row-by-row `on conflict`: the one-default-per-
  -- school index means a school that already picked its own default cannot
  -- accept a second one, and a half-seeded list is worse than either end.
  if not exists (select 1 from public.ticket_statuses where school_id = p_school) then
    insert into public.ticket_statuses
      (school_id, slug, name, color, is_default, is_terminal, progress_floor, sort_order)
    values
      (p_school, 'new',          'New',                  '#2563eb', true,  false,   0, 10),
      (p_school, 'acknowledged', 'Acknowledged',         '#0891b2', false, false,  10, 20),
      (p_school, 'in_progress',  'In Progress',          '#f59e0b', false, false,  30, 30),
      (p_school, 'waiting',      'Waiting on Requester', '#8b5cf6', false, false,  40, 40),
      (p_school, 'resolved',     'Resolved',             '#16a34a', false, true,  100, 50),
      (p_school, 'closed',       'Closed',               '#475569', false, true,  100, 60),
      (p_school, 'reopened',     'Reopened',             '#dc2626', false, false,  30, 70);
  end if;

  -- ── Queues, their categories and their service targets ──
  if not exists (select 1 from public.ticket_queues where school_id = p_school) then
    insert into public.ticket_queues
      (school_id, code, name, description, default_priority, open_to_staff, open_to_parents, sort_order)
    values
      (p_school, 'academics',  'Academics & Teaching',
       'Homework, syllabus, marks and a teacher''s attention.',        'medium', true, true,  10),
      (p_school, 'fees',       'Fees & Accounts',
       'Challans, receipts, refunds and concessions.',                 'medium', true, true,  20),
      (p_school, 'transport',  'Transport',
       'Bus timing, route, stop and conduct on board.',                'high',   true, true,  30),
      (p_school, 'facilities', 'Facilities & Maintenance',
       'Rooms, furniture, water, power and repairs.',                  'medium', true, false, 40),
      (p_school, 'it_support', 'IT & Systems',
       'Logins, devices, the biometric reader and this platform.',     'medium', true, false, 50),
      (p_school, 'hr',         'Staff & HR',
       'Payroll queries, leave records and service matters.',          'medium', true, false, 60),
      (p_school, 'general',    'General',
       'Anything with no better home. The desk routes it onward.',     'low',    true, true,  70);

    insert into public.ticket_categories (school_id, queue_id, name, sort_order)
    select p_school, q.id, c.name, c.sort_order
    from public.ticket_queues q
    join (values
      ('academics',  'Homework & assignments', 10),
      ('academics',  'Syllabus & books',       20),
      ('academics',  'Marks & report card',    30),
      ('academics',  'Teacher availability',   40),
      ('fees',       'Challan or receipt',     10),
      ('fees',       'Online payment failed',  20),
      ('fees',       'Concession or waiver',   30),
      ('fees',       'Refund',                 40),
      ('transport',  'Bus timing',             10),
      ('transport',  'Route or stop change',   20),
      ('transport',  'Driver or attendant',    30),
      ('transport',  'Safety concern',         40),
      ('facilities', 'Classroom',              10),
      ('facilities', 'Washroom & water',       20),
      ('facilities', 'Electrical',             30),
      ('facilities', 'Furniture',              40),
      ('it_support', 'Login or password',      10),
      ('it_support', 'Device or printer',      20),
      ('it_support', 'Biometric device',       30),
      ('it_support', 'App or website problem', 40),
      ('hr',         'Payroll query',          10),
      ('hr',         'Leave record',           20),
      ('hr',         'Service certificate',    30),
      ('general',    'Suggestion',             10),
      ('general',    'Complaint',              20),
      ('general',    'Information request',    30)
    ) as c(queue_code, name, sort_order) on c.queue_code = q.code
    where q.school_id = p_school;

    /*
     * The opening promise, in minutes. Four rows per queue, so every ticket
     * raised on day one has a due date and the management dashboard has an
     * "overdue" figure that means something.
     *
     * Chosen to be defensible rather than ambitious: a school that cannot meet
     * them edits them on one screen, and a school that never looks at them at
     * least has a board whose red is real.
     */
    insert into public.ticket_sla_policies
      (school_id, queue_id, priority, response_minutes, resolution_minutes)
    select p_school, q.id, s.priority, s.response_minutes, s.resolution_minutes
    from public.ticket_queues q
    cross join (values
      ('low',    1440,  10080),   -- a working day to answer, a week to finish
      ('medium',  480,   4320),   -- same day, three days
      ('high',    240,   1440),   -- four hours, one day
      ('urgent',   60,    480)    -- an hour, the same working day
    ) as s(priority, response_minutes, resolution_minutes)
    where q.school_id = p_school;
  end if;
end $$;

revoke all on function public.ensure_ticket_defaults_unchecked(uuid) from public, anon, authenticated;

-- ── Existing schools: untouched defaults only ──
update public.ticket_queues
   set description = 'Logins, devices, the biometric reader and this platform.'
 where code = 'it_support'
   and description = 'Logins, devices, the biometric reader and this software.';

update public.ticket_categories c
   set name = 'App or website problem'
  from public.ticket_queues q
 where q.id = c.queue_id
   and q.school_id = c.school_id
   and q.code = 'it_support'
   and c.name = 'Software problem'
   and not exists (
     select 1 from public.ticket_categories o
      where o.queue_id = c.queue_id
        and lower(o.name) = lower('App or website problem')
   );

-- ── Self-check ──
do $$
declare
  v_oid  regprocedure;
  v_def  text;
begin
  v_oid := to_regprocedure('public.ensure_ticket_defaults_unchecked(uuid)');
  if v_oid is null then
    raise exception '0641: ensure_ticket_defaults_unchecked(uuid) is missing';
  end if;

  v_def := pg_get_functiondef(v_oid);
  if position('this platform.' in v_def) = 0
     or position('App or website problem' in v_def) = 0 then
    raise exception '0641: the seeding function does not carry the new wording';
  end if;
  if position('oftware' in v_def) > 0 then
    raise exception '0641: the seeding function still says "software"';
  end if;

  if has_function_privilege('anon', v_oid, 'execute')
     or has_function_privilege('authenticated', v_oid, 'execute') then
    raise exception '0641: the seeding function is reachable from PostgREST';
  end if;
  if not has_function_privilege('service_role', v_oid, 'execute') then
    raise exception '0641: service_role lost execute on the seeding function';
  end if;

  if exists (select 1 from public.ticket_queues
              where code = 'it_support'
                and description = 'Logins, devices, the biometric reader and this software.') then
    raise exception '0641: an IT queue still holds the old default description';
  end if;
end $$;

commit;

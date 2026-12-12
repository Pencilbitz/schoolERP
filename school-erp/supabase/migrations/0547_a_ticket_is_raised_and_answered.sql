-- =============================================================================
-- 0547 — a ticket is raised, and somebody answers it
--
-- The help desk. A school already has four places a complaint can land — the
-- gate register, a chat thread, a phone call somebody wrote on a pad, and the
-- office door — and none of them can answer "what is still open, who has it,
-- and how long has it been sitting there". This is that one place.
--
-- ── Three audiences, one table ─────────────────────────────────────────────
-- A staff member raises "the projector in Lab 2 is dead". A parent raises "the
-- bus was forty minutes late again". Management reads both, assigns both, and
-- is measured on both. They are the same record with a different door, so
-- there is one `tickets` table and the door is a column (`raised_as`) rather
-- than three tables that would each need their own dashboard.
--
-- ── What is configured rather than coded ───────────────────────────────────
-- A QUEUE is where a ticket waits (Transport, Fees, IT Support…). A queue
-- decides which of the two doors it accepts — `open_to_staff` /
-- `open_to_parents` — and names, by role, department or person, who may raise,
-- respond and manage inside it (`ticket_queue_members`). An empty roster means
-- "whoever holds the module grant", the same convention the leave approval
-- levels use: a school that configures nothing still has a working desk.
--
-- A STATUS is a row too (`ticket_statuses`), not a word in TypeScript. Schools
-- disagree about the middle of the lifecycle — "Waiting on Vendor", "With
-- Accounts", "Parent Informed" — and the only two facts the code needs are
-- carried on the row: `is_default` (what a ticket is raised in) and
-- `is_terminal` (finished here; pinned to 100%, out of the open counts, and
-- leaving it is a reopen). Nothing in the application compares a status
-- against a literal.
--
-- ── Why the RLS here is bespoke and not apply_tenant_rls() ─────────────────
-- Two reasons, and the second is the one that matters.
--
-- A ticket is a record with an owner, so `apply_tenant_rls`'s "hold the module
-- grant" is both too wide (every holder sees every ticket, including the one a
-- teacher raised about their own payslip) and too narrow (a transport clerk
-- named on the Transport queue holds no `helpdesk` grant at all and must still
-- be able to answer).
--
-- And a PARENT holds no staff page grant whatsoever. `can_do('helpdesk', …)`
-- can only ever answer false for them, so a policy resting on it alone would
-- silently lock every family out of the module built for them — 0093's lesson,
-- restated. The portal has its own vocabulary (`parent_helpdesk`, 0133), and
-- the parent arms of these policies check that instead.
--
-- ── The numbering is a trigger, not an RPC ─────────────────────────────────
-- Every other counter in this schema is a `security definer` function taking a
-- school id, and every one of them is a hole: `next_admission_number` is still
-- callable by `anon` for any tenant (see the audit trail in 0543/0545). There
-- is no reason for a ticket number to be reachable from outside at all — the
-- only caller is the insert itself — so the sequence is drawn by a BEFORE
-- INSERT trigger reading `new.school_id`, which the insert policy has already
-- pinned to the caller's own school. A trigger function takes no arguments and
-- PostgREST does not expose it, so there is no door to revoke.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Queues — where a ticket waits
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_queues (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  code             text not null,
  name             text not null,
  description      text,
  default_priority text not null default 'medium'
                     check (default_priority in ('low', 'medium', 'high', 'urgent')),
  -- Which doors this queue accepts. A roster narrows WHICH staff; these decide
  -- whether the other audience can see the queue in its picker at all. IT
  -- Support is staff-only; Transport is both.
  open_to_staff    boolean not null default true,
  open_to_parents  boolean not null default false,
  -- The department a ticket lands on when nobody is assigned yet, so the
  -- management dashboard's department cut is not empty for an unassigned queue.
  department_id    uuid references public.departments(id) on delete set null,
  sort_order       integer not null default 100,
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ticket_queues_code_format check (code ~ '^[a-z][a-z0-9_]*$'),
  constraint ticket_queues_name_sane   check (btrim(name) <> '' and length(name) <= 80)
);

create unique index if not exists ticket_queues_code_per_school
  on public.ticket_queues (school_id, code);
-- The target of every composite (…_id, school_id) foreign key below: a category
-- cannot belong to another school's queue even if somebody posts its id.
create unique index if not exists ticket_queues_id_school
  on public.ticket_queues (id, school_id);
create index if not exists ticket_queues_school_order
  on public.ticket_queues (school_id, sort_order);

drop trigger if exists trg_ticket_queues_touch on public.ticket_queues;
create trigger trg_ticket_queues_touch before update on public.ticket_queues
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 2. Categories — what the ticket is about, within one queue
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_categories (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  queue_id   uuid not null,
  name       text not null,
  sort_order integer not null default 100,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ticket_categories_name_sane check (btrim(name) <> '' and length(name) <= 80),
  foreign key (queue_id, school_id)
    references public.ticket_queues (id, school_id) on delete cascade
);

create unique index if not exists ticket_categories_name_per_queue
  on public.ticket_categories (queue_id, lower(name));
create unique index if not exists ticket_categories_id_school
  on public.ticket_categories (id, school_id);
create index if not exists ticket_categories_queue_order
  on public.ticket_categories (queue_id, sort_order);

drop trigger if exists trg_ticket_categories_touch on public.ticket_categories;
create trigger trg_ticket_categories_touch before update on public.ticket_categories
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 3. The roster — who may raise, answer and manage inside one queue
--
-- One row names exactly one grantee: a role, a department, or a person. Three
-- partial unique indexes rather than one over three nullable columns, because
-- Postgres treats two nulls as distinct and a plain unique would let the same
-- role be granted twice.
--
-- An EMPTY roster is meaningful: `can_raise_ticket_in_queue()` and friends read
-- it as "whoever holds the module grant". A school that never opens this screen
-- still has a working desk, and a school that names one person has narrowed it
-- deliberately.
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_queue_members (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  queue_id      uuid not null,
  role_id       uuid references public.roles(id) on delete cascade,
  department_id uuid references public.departments(id) on delete cascade,
  staff_id      uuid references public.staff(id) on delete cascade,
  can_create    boolean not null default true,
  can_respond   boolean not null default true,
  can_manage    boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint ticket_queue_members_one_grantee check (
    (role_id is not null)::int
    + (department_id is not null)::int
    + (staff_id is not null)::int = 1
  ),
  foreign key (queue_id, school_id)
    references public.ticket_queues (id, school_id) on delete cascade
);

create unique index if not exists ticket_queue_members_role
  on public.ticket_queue_members (queue_id, role_id) where role_id is not null;
create unique index if not exists ticket_queue_members_department
  on public.ticket_queue_members (queue_id, department_id) where department_id is not null;
create unique index if not exists ticket_queue_members_staff
  on public.ticket_queue_members (queue_id, staff_id) where staff_id is not null;
create index if not exists ticket_queue_members_school_queue
  on public.ticket_queue_members (school_id, queue_id);

drop trigger if exists trg_ticket_queue_members_touch on public.ticket_queue_members;
create trigger trg_ticket_queue_members_touch before update on public.ticket_queue_members
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 4. Service targets — how long a queue has, per priority
--
-- A queue/priority pair with no row leaves both due dates null, and every
-- "overdue" count skips a ticket with no target. Silence means "we have not
-- promised anything here", which is a truthful answer and better than a made-up
-- default that turns the whole dashboard red on the day the module is switched on.
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_sla_policies (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  queue_id           uuid not null,
  priority           text not null check (priority in ('low', 'medium', 'high', 'urgent')),
  response_minutes   integer not null check (response_minutes between 5 and 100000),
  resolution_minutes integer not null check (resolution_minutes between 5 and 500000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint ticket_sla_resolution_after_response
    check (resolution_minutes >= response_minutes),
  foreign key (queue_id, school_id)
    references public.ticket_queues (id, school_id) on delete cascade
);

create unique index if not exists ticket_sla_policies_queue_priority
  on public.ticket_sla_policies (queue_id, priority);

drop trigger if exists trg_ticket_sla_policies_touch on public.ticket_sla_policies;
create trigger trg_ticket_sla_policies_touch before update on public.ticket_sla_policies
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 5. Statuses — configured, not coded
--
-- `progress_floor` is the least this status can mean, so the bar can never read
-- 10% on a finished ticket or 100% on one nobody has picked up. Between the ends
-- the agent's own number wins, which is the point of having the field.
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_statuses (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  slug           text not null,
  name           text not null,
  -- A hex colour the school picks. The chip is TINTED from it rather than
  -- filled: a list column of saturated badges is harder to read than the names
  -- themselves, which are the point.
  color          text check (color ~ '^#[0-9a-fA-F]{6}$'),
  is_default     boolean not null default false,
  is_terminal    boolean not null default false,
  progress_floor integer not null default 0 check (progress_floor between 0 and 100),
  sort_order     integer not null default 100,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint ticket_statuses_slug_format check (slug ~ '^[a-z][a-z0-9_]*$'),
  constraint ticket_statuses_name_sane   check (btrim(name) <> '' and length(name) <= 60)
);

create unique index if not exists ticket_statuses_slug_per_school
  on public.ticket_statuses (school_id, slug);
create unique index if not exists ticket_statuses_name_per_school
  on public.ticket_statuses (school_id, lower(name));
-- Exactly one status a ticket can be raised in. Without this a school with two
-- defaults gets whichever row the planner returned first, which changes between
-- reads.
create unique index if not exists ticket_statuses_one_default_per_school
  on public.ticket_statuses (school_id) where is_default;
create index if not exists ticket_statuses_school_order
  on public.ticket_statuses (school_id, sort_order);

drop trigger if exists trg_ticket_statuses_touch on public.ticket_statuses;
create trigger trg_ticket_statuses_touch before update on public.ticket_statuses
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 6. The counter
--
-- Deny-all, like `front_office_number_seq` and `discipline_number_seq`: nothing
-- but the trigger below touches it, and RLS with no policy is how that is said.
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_number_seq (
  school_id   uuid not null references public.schools(id) on delete cascade,
  year_label  text not null,
  next_number integer not null default 1,
  updated_at  timestamptz not null default now(),
  primary key (school_id, year_label)
);

alter table public.ticket_number_seq enable row level security;


-- -----------------------------------------------------------------------------
-- 7. tickets
-- -----------------------------------------------------------------------------
create table if not exists public.tickets (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  ticket_no           text not null,

  subject             text not null,
  description         text,

  queue_id            uuid not null,
  category_id         uuid,

  priority            text not null default 'medium'
                        check (priority in ('low', 'medium', 'high', 'urgent')),
  -- A `ticket_statuses.slug`. Deliberately NOT a foreign key: a ticket's
  -- history has to survive a status being renamed out from under it, and a
  -- school deleting "Waiting on Vendor" must not cascade-delete the eleven
  -- tickets that once sat in it. The application falls back to a tidied-up
  -- slug for a status that is no longer configured.
  status              text not null default 'new',
  progress            integer not null default 0 check (progress between 0 and 100),

  -- ── Who raised it ────────────────────────────────────────────────────────
  -- `raised_by` is a profile, which every door has: a staff login, a parent
  -- login and a student login are all rows in `profiles`. `raised_as` records
  -- WHICH door, because that is what decides whether internal notes are
  -- hidden from them and which portal path a notification should point at.
  raised_by           uuid references public.profiles(id) on delete set null,
  raised_as           text not null default 'staff'
                        check (raised_as in ('staff', 'parent', 'student', 'office')),

  -- ── Who or what it is about ──────────────────────────────────────────────
  -- A parent's ticket is nearly always about a child, and the desk needs the
  -- class and section without asking. A staff ticket about a person names the
  -- staff row. `office` is the clerk logging a phoned-in complaint against no
  -- login at all, which is what the free-text contact trio is for.
  student_id          uuid references public.students(id) on delete set null,
  guardian_id         uuid references public.guardians(id) on delete set null,
  staff_id            uuid references public.staff(id) on delete set null,
  contact_name        text,
  contact_phone       text,
  contact_email       text,

  -- ── Who is on it ─────────────────────────────────────────────────────────
  -- Staff, not profile: a school assigns work to an employee record, the same
  -- way `sections.class_teacher_id` does, and half the staff in a tenant have
  -- no login at all. The notification path resolves `staff.profile_id`.
  assigned_to         uuid references public.staff(id) on delete set null,
  -- Denormalised from whoever presently owns it — the assignee's department,
  -- or the queue's when nobody does. A column read rather than a join, so the
  -- management dashboard's department cut is one GROUP BY.
  department_id       uuid references public.departments(id) on delete set null,

  -- The year the ticket was raised in, stamped at insert. A help desk is not
  -- year-scoped the way a mark sheet is — an open ticket stays open across a
  -- session boundary — but a report over "last year's complaints" needs the
  -- stamp, and 0546's lesson is that adding it afterwards is the expensive way.
  academic_session_id uuid references public.academic_sessions(id) on delete set null,

  first_responded_at  timestamptz,
  resolved_at         timestamptz,
  closed_at           timestamptz,
  response_due_at     timestamptz,
  resolution_due_at   timestamptz,
  reopened_count      integer not null default 0 check (reopened_count >= 0),

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint tickets_subject_sane check (btrim(subject) <> '' and length(subject) <= 200),
  foreign key (queue_id, school_id)
    references public.ticket_queues (id, school_id) on delete restrict,
  foreign key (category_id, school_id)
    references public.ticket_categories (id, school_id) on delete set null
);

create unique index if not exists tickets_no_per_school
  on public.tickets (school_id, ticket_no);
create unique index if not exists tickets_id_school
  on public.tickets (id, school_id);
create index if not exists tickets_school_created
  on public.tickets (school_id, created_at desc);
create index if not exists tickets_school_status
  on public.tickets (school_id, status);
create index if not exists tickets_queue
  on public.tickets (school_id, queue_id, status);
create index if not exists tickets_assigned
  on public.tickets (school_id, assigned_to) where assigned_to is not null;
create index if not exists tickets_raised_by
  on public.tickets (school_id, raised_by) where raised_by is not null;
create index if not exists tickets_student
  on public.tickets (school_id, student_id) where student_id is not null;
create index if not exists tickets_department
  on public.tickets (school_id, department_id) where department_id is not null;
-- The overdue sweep: open tickets with a target that has passed.
create index if not exists tickets_resolution_due
  on public.tickets (school_id, resolution_due_at) where resolution_due_at is not null;

drop trigger if exists trg_tickets_touch on public.tickets;
create trigger trg_tickets_touch before update on public.tickets
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 8. The conversation, the notes, the files, the trail
--
-- `ticket_messages` is what the person who raised it can read. `ticket_
-- internal_notes` is what they cannot — the split is the whole reason there are
-- two tables rather than one with a boolean, because a boolean is one forgotten
-- filter away from showing a family what a teacher said about them.
-- -----------------------------------------------------------------------------
create table if not exists public.ticket_messages (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  ticket_id  uuid not null,
  author_id  uuid references public.profiles(id) on delete set null,
  body       text not null,
  created_at timestamptz not null default now(),
  constraint ticket_messages_body_sane check (btrim(body) <> '' and length(body) <= 10000),
  foreign key (ticket_id, school_id)
    references public.tickets (id, school_id) on delete cascade
);
create index if not exists ticket_messages_ticket
  on public.ticket_messages (ticket_id, created_at);

create table if not exists public.ticket_internal_notes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  ticket_id  uuid not null,
  author_id  uuid references public.profiles(id) on delete set null,
  body       text not null,
  created_at timestamptz not null default now(),
  constraint ticket_notes_body_sane check (btrim(body) <> '' and length(body) <= 10000),
  foreign key (ticket_id, school_id)
    references public.tickets (id, school_id) on delete cascade
);
create index if not exists ticket_internal_notes_ticket
  on public.ticket_internal_notes (ticket_id, created_at);

create table if not exists public.ticket_attachments (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  ticket_id    uuid not null,
  -- Set when the file came with an internal note, so it inherits the note's
  -- invisibility. Null means it belongs to the ticket and everyone who can see
  -- the ticket can see it.
  note_id      uuid references public.ticket_internal_notes(id) on delete cascade,
  label        text not null,
  storage_path text not null,
  mime_type    text,
  size_bytes   bigint check (size_bytes is null or size_bytes >= 0),
  uploaded_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint ticket_attachments_label_sane check (btrim(label) <> '' and length(label) <= 240),
  foreign key (ticket_id, school_id)
    references public.tickets (id, school_id) on delete cascade
);
create index if not exists ticket_attachments_ticket
  on public.ticket_attachments (ticket_id, created_at desc);

-- The status trail. Written ONLY by the trigger below — there is no write
-- policy — so a status change cannot be recorded as something it was not.
create table if not exists public.ticket_status_history (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  ticket_id   uuid not null,
  from_status text,
  to_status   text not null,
  changed_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (ticket_id, school_id)
    references public.tickets (id, school_id) on delete cascade
);
create index if not exists ticket_status_history_ticket
  on public.ticket_status_history (ticket_id, created_at);

-- Everything else that happened, including the events with no column on
-- `tickets` to trigger from (a reply, a note, a file).
create table if not exists public.ticket_activity_logs (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  ticket_id  uuid not null,
  action     text not null,
  changes    jsonb not null default '{}'::jsonb,
  actor_id   uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (ticket_id, school_id)
    references public.tickets (id, school_id) on delete cascade
);
create index if not exists ticket_activity_logs_ticket
  on public.ticket_activity_logs (ticket_id, created_at desc);


-- =============================================================================
-- 9. Who may do what to one ticket
--
-- Four questions, asked by the RLS policies below and by the pages, which is
-- the point: the screen decides what to render from the same functions that
-- decide what the database will accept. A dropdown that opens and then refuses
-- every change is the failure mode these exist to prevent.
--
-- ── The three grants, and what each one means here ─────────────────────────
--   view     — open the desk, and see the tickets that are MINE: raised by me,
--              assigned to me, or sitting in a queue I am named on.
--   edit     — raise one, reply, assign, move it, change its status.
--   approve  — oversight. See EVERY ticket in the school, and configure the
--              queues, statuses and service targets.
--
-- The split between `view` and `approve` is load-bearing. A class teacher needs
-- `view` + `edit` to raise a ticket about a broken projector; giving them that
-- must not hand them every HR complaint and every fee dispute in the building.
-- So the module grant alone is never a licence to read somebody else's ticket —
-- that is `approve`, or a named seat on the queue's roster.
--
-- ── None of these takes a school id ────────────────────────────────────────
-- They derive it from `current_school_id()`. A `p_school uuid` argument on a
-- `security definer` function is the shape that has leaked across this schema
-- five times (0287, 0540, 0543, 0545), because PostgREST publishes every public
-- function and the school id is not a secret.
-- =============================================================================

-- The caller's roster seats in one queue. Split out because four functions ask
-- it and the three-arm grantee test (person / role / department) is long enough
-- to be worth writing once.
create or replace function public.ticket_roster_grant(p_queue_id uuid, p_action text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.ticket_queue_members m
    where m.queue_id  = p_queue_id
      and m.school_id = (select public.current_school_id())
      and (
        m.staff_id = (select iam.current_staff_id())
        -- Both role paths, the same two `can_access()` itself consults: the
        -- profile's own role, and any role held through school_member_roles.
        or m.role_id = (select public.active_role_id())
        or m.role_id in (
          select mr.role_id
          from public.school_members sm
          join public.school_member_roles mr on mr.member_id = sm.id
          where sm.user_id   = (select auth.uid())
            and sm.school_id = (select public.current_school_id())
            and sm.is_active
        )
        or (
          m.department_id is not null
          and m.department_id = (
            select s.department_id from public.staff s
            where s.id = (select iam.current_staff_id())
          )
        )
      )
      and case p_action
            when 'create'  then m.can_create
            when 'respond' then m.can_respond
            when 'manage'  then m.can_manage
            else false
          end
  );
$$;

-- Has this queue been configured at all? An unconfigured queue falls back to
-- "whoever holds the module grant", which is what makes a school that never
-- opens the roster screen still have a working desk.
create or replace function public.ticket_queue_unrostered(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.ticket_queue_members m
    where m.queue_id = p_queue_id
      and m.school_id = (select public.current_school_id())
  );
$$;

/**
 * Is this ticket the caller's OWN — raised by them, or about their child?
 *
 * The guardian arm is not redundant. A ticket raised by a father is one a
 * mother must be able to follow: both logins are guardians of the same child,
 * and `iam.guardian_student_ids()` is what says so.
 */
create or replace function public.ticket_is_mine(p_ticket_id uuid)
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
  from public.tickets t
  where t.id = p_ticket_id
    and t.school_id = (select public.current_school_id());
$$;

create or replace function public.can_see_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    -- Whoever wrote it can always read it, whichever door they came through.
    t.raised_by = (select auth.uid())
    or (
      t.student_id is not null
      and t.student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_do('parent_helpdesk', 'view'))
    )
    or t.assigned_to = (select iam.current_staff_id())
    or public.ticket_roster_grant(t.queue_id, 'respond')
    or public.ticket_roster_grant(t.queue_id, 'manage')
    or (public.ticket_queue_unrostered(t.queue_id) and (select public.can_do('helpdesk', 'edit')))
    -- Oversight. NOT `view` — see the header.
    or (select public.can_do('helpdesk', 'approve'))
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
    or public.ticket_roster_grant(t.queue_id, 'respond')
    or public.ticket_roster_grant(t.queue_id, 'manage')
    or (public.ticket_queue_unrostered(t.queue_id) and (select public.can_do('helpdesk', 'edit')))
    or (select public.can_do('helpdesk', 'approve'))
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
  select
    public.ticket_roster_grant(t.queue_id, 'manage')
    or (public.ticket_queue_unrostered(t.queue_id) and (select public.can_do('helpdesk', 'edit')))
    or (select public.can_do('helpdesk', 'approve'))
  from public.tickets t
  where t.id = p_ticket_id
    and t.school_id = (select public.current_school_id());
$$;

/**
 * May the caller raise a ticket in this queue?
 *
 * Both doors, because there are two kinds of caller and a queue decides which
 * it accepts. A parent holds no `helpdesk` grant and never will — theirs is the
 * portal's own `parent_helpdesk`, which the school ticks on the same roles
 * screen (0133).
 */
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
      )
    )
  from public.ticket_queues q
  where q.id = p_queue_id
    and q.school_id = (select public.current_school_id());
$$;

/**
 * May the caller hand out work in this queue?
 *
 * `can_manage_ticket` asks the same question about an existing TICKET. This asks
 * it about the queue, which is what the "raise a ticket" form needs before the
 * ticket exists: a transport clerk with a manage seat on Transport should be
 * offered the assignee field, and a teacher raising a facilities request should
 * not be.
 *
 * Same three arms, in the same order, so the two answers cannot drift.
 */
create or replace function public.can_manage_ticket_queue(p_queue_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.ticket_roster_grant(q.id, 'manage')
    or (public.ticket_queue_unrostered(q.id) and (select public.can_do('helpdesk', 'edit')))
    or (select public.can_do('helpdesk', 'approve'))
  from public.ticket_queues q
  where q.id = p_queue_id
    and q.school_id = (select public.current_school_id());
$$;

/*
 * The grants, and why each name in the revoke is there.
 *
 * `pg_default_acl` for schema `public` hands EXECUTE to `anon`, `authenticated`
 * AND `service_role` the moment a function is created, and each of those is a
 * grant of its own — not a grant through PUBLIC. So `revoke … from public`
 * alone reports REVOKE and leaves `anon` holding execute, which is exactly the
 * shape 0540 shipped twice and which this file's own verification block below
 * caught on its first application. Every role is named, and the privilege is
 * then re-granted to the one that needs it.
 *
 * ── Two are internal ──────────────────────────────────────────────────────
 * `ticket_roster_grant` and `ticket_queue_unrostered` are called only from
 * inside the four below, which are `security definer` and therefore authorised
 * by their owner rather than by these grants. No screen calls them, so they get
 * no door.
 *
 * ── Four are the shared vocabulary ────────────────────────────────────────
 * The pages call them to decide what to RENDER and the policies call them to
 * decide what to ACCEPT. That is the point of their existing: a status dropdown
 * that opens and then refuses every change is the failure this arrangement
 * prevents, and it can only be prevented if both sides ask the same question.
 */
revoke all on function public.ticket_roster_grant(uuid, text)     from public, anon, authenticated;
revoke all on function public.ticket_queue_unrostered(uuid)       from public, anon, authenticated;
revoke all on function public.ticket_is_mine(uuid)                from public, anon;
revoke all on function public.can_see_ticket(uuid)                from public, anon;
revoke all on function public.can_respond_ticket(uuid)            from public, anon;
revoke all on function public.can_manage_ticket(uuid)             from public, anon;
revoke all on function public.can_raise_ticket_in_queue(uuid)     from public, anon;
revoke all on function public.can_manage_ticket_queue(uuid)        from public, anon;

grant execute on function public.ticket_is_mine(uuid)             to authenticated;
grant execute on function public.can_see_ticket(uuid)             to authenticated;
grant execute on function public.can_respond_ticket(uuid)         to authenticated;
grant execute on function public.can_manage_ticket(uuid)          to authenticated;
grant execute on function public.can_raise_ticket_in_queue(uuid)  to authenticated;
grant execute on function public.can_manage_ticket_queue(uuid)     to authenticated;


-- =============================================================================
-- 10. The triggers
--
-- Everything the desk guarantees about itself is written here rather than in a
-- server action, because there are three writers — the staff screens, the
-- parent portal and the office — and a promise kept in one of them is not a
-- promise. The number, the service targets, the department, the status trail
-- and the reopen-on-reply are all facts about a ticket, not about the screen
-- that touched it.
-- =============================================================================

-- ── The number ────────────────────────────────────────────────────────────
-- TKT2026-0001, drawn per school per year. `new.school_id` rather than an
-- argument: the insert policy has already pinned it to the caller's own school,
-- so there is nothing for a caller to supply and nothing to revoke.
create or replace function public.tickets_assign_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_year text := to_char((now() at time zone 'Asia/Kolkata'), 'YYYY');
  v_next integer;
begin
  -- A restore or an import may carry its own number; it is unique per school
  -- either way.
  if new.ticket_no is not null and btrim(new.ticket_no) <> '' then
    return new;
  end if;

  insert into public.ticket_number_seq (school_id, year_label, next_number)
  values (new.school_id, v_year, 2)
  on conflict (school_id, year_label)
  do update set next_number = public.ticket_number_seq.next_number + 1,
                updated_at  = now()
  returning next_number - 1 into v_next;

  new.ticket_no := 'TKT' || v_year || '-' || lpad(v_next::text, 4, '0');
  return new;
end $$;

drop trigger if exists trg_tickets_assign_number on public.tickets;
create trigger trg_tickets_assign_number before insert on public.tickets
  for each row execute function public.tickets_assign_number();

-- ── The year stamp ────────────────────────────────────────────────────────
-- 0546's helper, reused verbatim. A help desk is not year-scoped the way a mark
-- sheet is, but a report over "last session's complaints" needs the column
-- filled at insert rather than inferred from a date later.
drop trigger if exists trg_tickets_stamp_session on public.tickets;
create trigger trg_tickets_stamp_session before insert on public.tickets
  for each row execute function public.stamp_academic_session();

/**
 * The derived columns: status, department, service targets.
 *
 * `status` is resolved against the configured list rather than trusted. The
 * column defaults to 'new' and the seed below gives every school a status with
 * that slug — but a school that renamed or deleted it would otherwise raise
 * tickets into a status that does not exist, and every badge and filter would
 * fall back to a tidied-up slug for the rest of the ticket's life.
 *
 * Due dates are set once at creation and RE-ANCHORED to now() whenever the
 * queue or the priority changes: an escalation resets the clock rather than
 * keeping a target that was set for a priority the ticket no longer has.
 */
create or replace function public.tickets_before_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sla    record;
  v_status text;
begin
  if tg_op = 'INSERT' then
    -- Is the requested status one this school actually has?
    select s.slug into v_status
    from public.ticket_statuses s
    where s.school_id = new.school_id and s.slug = new.status and s.is_active;

    if v_status is null then
      select s.slug into v_status
      from public.ticket_statuses s
      where s.school_id = new.school_id and s.is_active
      order by s.is_default desc, s.sort_order, s.name
      limit 1;
      -- Null only for a school with no statuses at all, which the seed below
      -- rules out. The column's own default stands in that case.
      new.status := coalesce(v_status, new.status);
    end if;
  end if;

  -- The department that owns it: the assignee's, or the queue's when nobody
  -- has picked it up. A column read rather than a join, so the management
  -- dashboard's department cut is one GROUP BY over an indexed column.
  if new.assigned_to is not null then
    select s.department_id into new.department_id
    from public.staff s where s.id = new.assigned_to;
  end if;
  if new.department_id is null then
    select q.department_id into new.department_id
    from public.ticket_queues q where q.id = new.queue_id;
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
      -- No promise made for this queue at this priority. Null rather than a
      -- guess: every overdue count skips a ticket with no target, and an
      -- invented default would turn the whole board red on day one.
      new.response_due_at   := null;
      new.resolution_due_at := null;
    end if;
  end if;

  -- The clock columns follow the status's own `is_terminal`, so a school that
  -- calls the end of the line "Signed Off" gets the same behaviour as one that
  -- calls it "Closed".
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if exists (
      select 1 from public.ticket_statuses s
      where s.school_id = new.school_id and s.slug = new.status and s.is_terminal
    ) then
      -- `resolved_at` is when the work was FIRST called done and is what the
      -- resolution target is measured against, so moving between two terminal
      -- statuses does not restamp it. `closed_at` is simply when it was last
      -- put to bed.
      if new.resolved_at is null then new.resolved_at := now(); end if;
      new.closed_at := now();
      new.progress  := 100;
    elsif exists (
      select 1 from public.ticket_statuses s
      where s.school_id = new.school_id and s.slug = old.status and s.is_terminal
    ) then
      -- Leaving a terminal status IS a reopen, whatever the destination is
      -- called. Nothing here compares against the word 'reopened'.
      new.resolved_at     := null;
      new.closed_at       := null;
      new.reopened_count  := coalesce(old.reopened_count, 0) + 1;
      if coalesce(new.progress, 0) >= 100 then new.progress := 50; end if;
    end if;
  end if;

  -- A status can impose a floor but never lower the agent's own number.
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

drop trigger if exists trg_tickets_before_write on public.tickets;
create trigger trg_tickets_before_write before insert or update on public.tickets
  for each row execute function public.tickets_before_write();

/**
 * The trail.
 *
 * Both `ticket_status_history` and `ticket_activity_logs` are written ONLY from
 * here — neither has an insert policy — so a status change cannot be recorded
 * as something it was not, and a timeline cannot be edited after the fact by
 * whoever is looking at it.
 */
create or replace function public.tickets_audit_write()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    insert into public.ticket_status_history (school_id, ticket_id, from_status, to_status, changed_by)
    values (new.school_id, new.id, null, new.status, coalesce(v_actor, new.raised_by));

    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (
      new.school_id, new.id, 'ticket.created',
      jsonb_build_object('priority', new.priority, 'queue_id', new.queue_id,
                         'raised_as', new.raised_as, 'status', new.status),
      coalesce(v_actor, new.raised_by)
    );
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.ticket_status_history (school_id, ticket_id, from_status, to_status, changed_by)
    values (new.school_id, new.id, old.status, new.status, v_actor);

    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (new.school_id, new.id, 'ticket.status_changed',
            jsonb_build_object('from', old.status, 'to', new.status), v_actor);
  end if;

  if new.progress is distinct from old.progress then
    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (new.school_id, new.id, 'ticket.progress_changed',
            jsonb_build_object('from', old.progress, 'to', new.progress), v_actor);
  end if;

  if new.assigned_to is distinct from old.assigned_to then
    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (new.school_id, new.id, 'ticket.assigned',
            jsonb_build_object('from', old.assigned_to, 'to', new.assigned_to), v_actor);
  end if;

  if new.queue_id is distinct from old.queue_id then
    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (new.school_id, new.id, 'ticket.queue_changed',
            jsonb_build_object('from', old.queue_id, 'to', new.queue_id), v_actor);
  end if;

  if new.priority is distinct from old.priority then
    insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
    values (new.school_id, new.id, 'ticket.priority_changed',
            jsonb_build_object('from', old.priority, 'to', new.priority), v_actor);
  end if;

  return new;
end $$;

drop trigger if exists trg_tickets_audit_write on public.tickets;
create trigger trg_tickets_audit_write after insert or update on public.tickets
  for each row execute function public.tickets_audit_write();

/**
 * A reply moves the ticket, and the database is what moves it.
 *
 * Two facts follow from a message, and both were app-layer code in the system
 * this is modelled on — which is one forgotten branch away from a ticket that
 * a family answered and nobody was told about:
 *
 *   * An AGENT's first reply stamps `first_responded_at`, which is what the
 *     response target is measured against.
 *   * The RAISER's reply to a finished ticket reopens it. They have no status
 *     control — that is deliberate, it is the desk's decision — so the reply
 *     has to carry the meaning instead. `reopened_count` and the cleared
 *     timestamps come from `tickets_before_write` above, which already knows
 *     what leaving a terminal status means.
 *
 * The update runs inside a definer function, which is the point: a parent holds
 * no grant that `tickets_update` would accept. This is the SYSTEM reopening the
 * ticket on their behalf, not the parent reopening it.
 */
create or replace function public.ticket_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  t         record;
  v_reopen  text;
begin
  select * into t from public.tickets where id = new.ticket_id;
  if not found then return new; end if;

  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.message_posted', '{}'::jsonb, new.author_id);

  if new.author_id is distinct from t.raised_by then
    if t.first_responded_at is null then
      update public.tickets set first_responded_at = now() where id = t.id;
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

  /*
   * Where it goes back to. 'reopened' is only a convention — a school can
   * rename or delete it — so this asks for that slug first, falls back to
   * whatever new tickets are raised in, and finally to any live status. Null
   * means the list has nothing open to move to, and the status is left alone
   * rather than invented.
   */
  select s.slug into v_reopen
  from public.ticket_statuses s
  where s.school_id = t.school_id and s.is_active and not s.is_terminal
  order by (s.slug = 'reopened') desc, s.is_default desc, s.sort_order
  limit 1;

  if v_reopen is null then return new; end if;

  update public.tickets set status = v_reopen where id = t.id;

  -- The status_changed row the trigger above writes has no actor — this runs
  -- as the definer — so the timeline gets an explicit line naming who did it.
  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.reopened_by_reply',
          jsonb_build_object('from', t.status, 'to', v_reopen), new.author_id);

  return new;
end $$;

drop trigger if exists trg_ticket_messages_after_insert on public.ticket_messages;
create trigger trg_ticket_messages_after_insert after insert on public.ticket_messages
  for each row execute function public.ticket_messages_after_insert();

-- The two events with no column on `tickets` to trigger from. Here rather than
-- in the actions so that the trail has exactly one writer.
create or replace function public.ticket_note_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.note_added', '{}'::jsonb, new.author_id);
  return new;
end $$;

drop trigger if exists trg_ticket_notes_after_insert on public.ticket_internal_notes;
create trigger trg_ticket_notes_after_insert after insert on public.ticket_internal_notes
  for each row execute function public.ticket_note_after_insert();

create or replace function public.ticket_attachment_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ticket_activity_logs (school_id, ticket_id, action, changes, actor_id)
  values (new.school_id, new.ticket_id, 'ticket.attachment_added',
          jsonb_build_object('label', new.label, 'internal', new.note_id is not null),
          new.uploaded_by);
  return new;
end $$;

drop trigger if exists trg_ticket_attachments_after_insert on public.ticket_attachments;
create trigger trg_ticket_attachments_after_insert after insert on public.ticket_attachments
  for each row execute function public.ticket_attachment_after_insert();


-- =============================================================================
-- 11. Row Level Security
--
-- Bespoke rather than `apply_tenant_rls()`, for the two reasons in this file's
-- header: a ticket has an owner, and a parent holds no staff page grant at all.
--
-- `force row level security` on the record tables, the same belt the leave tables
-- wear — but NOT load-bearing, and 0552 corrected the claim that used to be here.
-- These tables are owned by `postgres`, which carries BYPASSRLS, and a BYPASSRLS
-- role is exempt from FORCE. The flag would start meaning something if ownership
-- ever changed; the trail tables' real guarantee is that they have no insert
-- policy and exactly one definer writer.
--
-- ── And see 0552 before editing `tickets_select` or `tickets_update` ───────
-- Both were written here as `can_see_ticket(id)` / `can_respond_ticket(id)`, and
-- that made `insert … returning` impossible: RETURNING is a read, the helper is
-- `stable`, and its snapshot predates the row it is asked about. 0552 rewrote both
-- against the row's own COLUMNS. A policy on `tickets` may not ask a question that
-- requires reading `tickets`.
-- =============================================================================

-- ── Configuration: queues, categories, service targets, statuses ──────────
--
-- Readable by anybody who can open either door, because both need it: a staff
-- member picks a queue on `/helpdesk/new`, and a family picks one on
-- `/parent/helpdesk`. A queue that is not open to parents is not in a parent's
-- select list at all, which is a policy row rather than a filter the page has
-- to remember.
--
-- WRITABLE on `approve`, not `edit`. Renaming a status or retargeting an SLA
-- changes what every ticket in the school means; it is the desk manager's act,
-- and the same grant that grants oversight grants it.
alter table public.ticket_queues        enable row level security;
alter table public.ticket_categories    enable row level security;
alter table public.ticket_sla_policies  enable row level security;
alter table public.ticket_statuses      enable row level security;

drop policy if exists ticket_queues_select on public.ticket_queues;
create policy ticket_queues_select on public.ticket_queues for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('helpdesk', 'view'))
      or (is_active and open_to_parents and (select public.can_do('parent_helpdesk', 'view')))
    )
  );

drop policy if exists ticket_queues_write on public.ticket_queues;
create policy ticket_queues_write on public.ticket_queues for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

drop policy if exists ticket_categories_select on public.ticket_categories;
create policy ticket_categories_select on public.ticket_categories for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('helpdesk', 'view'))
      or (select public.can_do('parent_helpdesk', 'view'))
    )
  );

drop policy if exists ticket_categories_write on public.ticket_categories;
create policy ticket_categories_write on public.ticket_categories for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

-- The targets are the school's own promise to itself. A family has no use for
-- the minutes, only for the date the ticket page already shows them, so this one
-- is staff-only.
drop policy if exists ticket_sla_policies_select on public.ticket_sla_policies;
create policy ticket_sla_policies_select on public.ticket_sla_policies for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'view'))
  );

drop policy if exists ticket_sla_policies_write on public.ticket_sla_policies;
create policy ticket_sla_policies_write on public.ticket_sla_policies for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

-- Statuses are labels on a row a family is reading, so both doors see them.
drop policy if exists ticket_statuses_select on public.ticket_statuses;
create policy ticket_statuses_select on public.ticket_statuses for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('helpdesk', 'view'))
      or (select public.can_do('parent_helpdesk', 'view'))
    )
  );

drop policy if exists ticket_statuses_write on public.ticket_statuses;
create policy ticket_statuses_write on public.ticket_statuses for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

-- ── The roster ────────────────────────────────────────────────────────────
-- A staff member may read the seats to know whether they are on one; only the
-- desk manager may hand one out.
alter table public.ticket_queue_members enable row level security;

drop policy if exists ticket_queue_members_select on public.ticket_queue_members;
create policy ticket_queue_members_select on public.ticket_queue_members for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'view'))
  );

drop policy if exists ticket_queue_members_write on public.ticket_queue_members;
create policy ticket_queue_members_write on public.ticket_queue_members for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

-- ── The tickets themselves ────────────────────────────────────────────────
alter table public.tickets enable row level security;
alter table public.tickets force row level security;

drop policy if exists tickets_select on public.tickets;
create policy tickets_select on public.tickets for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_see_ticket(id))
  );

-- `raised_by = auth.uid()` is what keeps the record honest: a ticket cannot be
-- filed under somebody else's name. The office door is a clerk raising one on
-- the phone — still their own name, with the caller in the contact columns.
drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and raised_by = (select auth.uid())
    and (select public.can_raise_ticket_in_queue(queue_id))
    -- A parent may only raise a ticket about a child of their own. A staff
    -- ticket needs no student at all, and `student_id` is then null.
    and (
      student_id is null
      or student_id = any ((select iam.guardian_student_ids())::uuid[])
      or (select public.can_do('helpdesk', 'edit'))
    )
  );

/*
 * Only the desk updates a ticket. A family REPLIES — and the reply is what
 * reopens a finished ticket, through `ticket_messages_after_insert()`, which
 * runs as its definer precisely because a parent would be refused here.
 *
 * `with check` repeats the test rather than widening it, so an agent who may
 * respond cannot hand the ticket to a queue they have no seat on and thereby
 * lose sight of it.
 */
drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and ((select public.can_respond_ticket(id)) or (select public.can_manage_ticket(id)))
  )
  with check (
    school_id = (select public.current_school_id())
    and ((select public.can_respond_ticket(id)) or (select public.can_manage_ticket(id)))
  );

-- Deleting a ticket destroys its trail, so it asks for the manager's grant and
-- not merely the module's. A ticket raised in error is CLOSED, which is what
-- every status list has a terminal row for.
drop policy if exists tickets_delete on public.tickets;
create policy tickets_delete on public.tickets for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('helpdesk', 'approve'))
  );

-- ── The conversation ──────────────────────────────────────────────────────
alter table public.ticket_messages enable row level security;
alter table public.ticket_messages force row level security;

drop policy if exists ticket_messages_select on public.ticket_messages;
create policy ticket_messages_select on public.ticket_messages for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_see_ticket(ticket_id))
  );

drop policy if exists ticket_messages_insert on public.ticket_messages;
create policy ticket_messages_insert on public.ticket_messages for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and author_id = (select auth.uid())
    and (
      (select public.can_respond_ticket(ticket_id))
      -- The person who raised it may add to their own conversation without
      -- being an agent anywhere. This is the parent's only write.
      or (select public.ticket_is_mine(ticket_id))
    )
  );

-- No update, no delete. A conversation somebody has read is not one either side
-- gets to edit afterwards.

-- ── The internal notes ────────────────────────────────────────────────────
-- `can_see_ticket` is deliberately NOT in this policy. The whole reason notes
-- are a second table is that the raiser must not reach them, and the raiser
-- passes `can_see_ticket` by definition.
alter table public.ticket_internal_notes enable row level security;
alter table public.ticket_internal_notes force row level security;

drop policy if exists ticket_internal_notes_select on public.ticket_internal_notes;
create policy ticket_internal_notes_select on public.ticket_internal_notes for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and ((select public.can_respond_ticket(ticket_id)) or (select public.can_manage_ticket(ticket_id)))
  );

drop policy if exists ticket_internal_notes_insert on public.ticket_internal_notes;
create policy ticket_internal_notes_insert on public.ticket_internal_notes for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and author_id = (select auth.uid())
    and ((select public.can_respond_ticket(ticket_id)) or (select public.can_manage_ticket(ticket_id)))
  );

-- ── The files ─────────────────────────────────────────────────────────────
alter table public.ticket_attachments enable row level security;
alter table public.ticket_attachments force row level security;

drop policy if exists ticket_attachments_select on public.ticket_attachments;
create policy ticket_attachments_select on public.ticket_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_see_ticket(ticket_id))
    -- A file attached to an internal note inherits the note's invisibility.
    and (
      note_id is null
      or (select public.can_respond_ticket(ticket_id))
      or (select public.can_manage_ticket(ticket_id))
    )
  );

drop policy if exists ticket_attachments_insert on public.ticket_attachments;
create policy ticket_attachments_insert on public.ticket_attachments for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and uploaded_by = (select auth.uid())
    and (
      (select public.can_respond_ticket(ticket_id))
      or (select public.ticket_is_mine(ticket_id))
    )
    -- Only an agent can file something as internal.
    and (
      note_id is null
      or (select public.can_respond_ticket(ticket_id))
      or (select public.can_manage_ticket(ticket_id))
    )
  );

drop policy if exists ticket_attachments_delete on public.ticket_attachments;
create policy ticket_attachments_delete on public.ticket_attachments for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      uploaded_by = (select auth.uid())
      or (select public.can_manage_ticket(ticket_id))
    )
  );

-- ── The trail: readable, never writable ───────────────────────────────────
-- No insert policy on either. Both are filled by the triggers above, which run
-- as their definer; a caller has no way to add a line to a history, which is
-- what makes reading one worth anything.
alter table public.ticket_status_history enable row level security;
alter table public.ticket_status_history force row level security;

drop policy if exists ticket_status_history_select on public.ticket_status_history;
create policy ticket_status_history_select on public.ticket_status_history for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_see_ticket(ticket_id))
  );

alter table public.ticket_activity_logs enable row level security;
alter table public.ticket_activity_logs force row level security;

-- The raiser sees the milestones; only an agent sees the internal-note lines,
-- for the same reason the notes themselves are hidden.
drop policy if exists ticket_activity_logs_select on public.ticket_activity_logs;
create policy ticket_activity_logs_select on public.ticket_activity_logs for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_see_ticket(ticket_id))
    and (
      action <> 'ticket.note_added'
      or (select public.can_respond_ticket(ticket_id))
      or (select public.can_manage_ticket(ticket_id))
    )
  );


-- =============================================================================
-- 12. Defaults, for every school that exists and every school that will
--
-- A desk with no queues and no statuses is a module that renders an empty
-- select and refuses every submission, which reads as broken rather than as
-- unconfigured. So every school gets a working desk on day one and edits it
-- afterwards.
--
-- Both halves are here on purpose. Seeding only existing schools is the mistake
-- this schema has made before — per-school defaults that turned out empty for
-- every tenant, because the tenants were created AFTER the migration ran. A
-- trigger on `schools` is the half that keeps being true.
--
-- `_unchecked` and revoked, like `ensure_parent_role_unchecked`: it takes a
-- school id and writes into it, so it must not be reachable from PostgREST. Its
-- only callers are the trigger below and the backfill loop, both of which are
-- authorised by the function's owner rather than by these grants.
-- =============================================================================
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
       'Logins, devices, the biometric reader and this software.',     'medium', true, false, 50),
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
      ('it_support', 'Software problem',       40),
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

create or replace function public.on_school_created_helpdesk()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.ensure_ticket_defaults_unchecked(new.id);
  return new;
end $$;

drop trigger if exists trg_school_helpdesk_defaults on public.schools;
create trigger trg_school_helpdesk_defaults after insert on public.schools
  for each row execute function public.on_school_created_helpdesk();

-- And the schools that already exist.
do $$
declare
  s record;
begin
  for s in select id from public.schools loop
    perform public.ensure_ticket_defaults_unchecked(s.id);
  end loop;
end $$;


-- =============================================================================
-- 13. Comments — what a reader of `\d` needs to know
-- =============================================================================
comment on table public.tickets is
  'The help desk. One row per request, whichever door it came through — '
  '`raised_as` says which. Status is a ticket_statuses SLUG rather than a '
  'foreign key, so a school renaming or deleting a status cannot rewrite or '
  'cascade-delete history.';
comment on table public.ticket_queues is
  'Where a ticket waits. `open_to_staff` / `open_to_parents` decide which doors '
  'the queue accepts; ticket_queue_members narrows which staff, and an EMPTY '
  'roster means whoever holds the module grant.';
comment on table public.ticket_queue_members is
  'Who may raise, answer and manage inside one queue, named by role, department '
  'or person. Empty for a queue = everybody with helpdesk:edit.';
comment on table public.ticket_statuses is
  'The lifecycle, configured per school. Only two facts are read by code: '
  'is_default (what a ticket is raised in) and is_terminal (finished — pinned '
  'to 100%, out of the open counts, and leaving it is a reopen).';
comment on table public.ticket_internal_notes is
  'Agent-only. A SEPARATE TABLE rather than a flag on ticket_messages, because '
  'a flag is one forgotten filter away from showing a family what was said '
  'about them.';
comment on table public.ticket_status_history is
  'Written only by tickets_audit_write(). No insert policy exists — that is '
  'what makes it worth reading.';
comment on table public.ticket_activity_logs is
  'Written only by the triggers in 0547. No insert policy exists.';
comment on table public.ticket_number_seq is
  'Deny-all by design, like front_office_number_seq: nothing but '
  'tickets_assign_number() touches it.';


-- =============================================================================
-- 14. Self-verification
--
-- Asserted rather than assumed, and the privileges are read from
-- `has_function_privilege` rather than from the REVOKE lines above — a revoke
-- naming only the roles reports success and changes nothing, which is how 0540
-- shipped a hole twice.
-- =============================================================================
do $$
declare
  t         text;
  v_oid     oid;
  v_missing int;
  v_schools int;
begin
  -- Every table exists and has RLS on.
  foreach t in array array[
    'ticket_queues', 'ticket_categories', 'ticket_queue_members', 'ticket_sla_policies',
    'ticket_statuses', 'ticket_number_seq', 'tickets', 'ticket_messages',
    'ticket_internal_notes', 'ticket_attachments', 'ticket_status_history',
    'ticket_activity_logs'
  ] loop
    if to_regclass('public.' || t) is null then
      raise exception '0547: table public.% is missing', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '0547: RLS is not enabled on public.%', t;
    end if;
  end loop;

  -- The two trail tables must have NO insert policy. If one is ever added, the
  -- history stops being evidence.
  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename in ('ticket_status_history', 'ticket_activity_logs')
      and cmd in ('INSERT', 'ALL')
  ) then
    raise exception '0547: the trail tables have a write policy — they must be trigger-only';
  end if;

  -- The counter must have no policy at all.
  if exists (
    select 1 from pg_policies where schemaname = 'public' and tablename = 'ticket_number_seq'
  ) then
    raise exception '0547: ticket_number_seq must stay deny-all';
  end if;

  -- The seed is not a public function.
  v_oid := to_regprocedure('public.ensure_ticket_defaults_unchecked(uuid)');
  if v_oid is null then
    raise exception '0547: ensure_ticket_defaults_unchecked(uuid) is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0547: anon can execute ensure_ticket_defaults_unchecked';
  end if;
  if has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0547: authenticated can execute ensure_ticket_defaults_unchecked';
  end if;
  if not has_function_privilege('service_role', v_oid, 'EXECUTE') then
    raise exception '0547: service_role LOST execute on ensure_ticket_defaults_unchecked';
  end if;

  -- The two internal helpers are reachable by nobody. Their callers are
  -- definer functions, authorised by the owner rather than by a grant.
  foreach t in array array['ticket_roster_grant(uuid,text)', 'ticket_queue_unrostered(uuid)'] loop
    v_oid := to_regprocedure('public.' || t);
    if v_oid is null then
      raise exception '0547: public.% is missing', t;
    end if;
    if has_function_privilege('anon', v_oid, 'EXECUTE')
       or has_function_privilege('authenticated', v_oid, 'EXECUTE') then
      raise exception '0547: % is internal and must not be callable from PostgREST', t;
    end if;
  end loop;

  -- The four the pages and the policies share must be reachable by a signed-in
  -- caller, and by nobody else.
  foreach t in array array[
    'ticket_is_mine(uuid)', 'can_see_ticket(uuid)',
    'can_respond_ticket(uuid)', 'can_manage_ticket(uuid)', 'can_raise_ticket_in_queue(uuid)',
    'can_manage_ticket_queue(uuid)'
  ] loop
    v_oid := to_regprocedure('public.' || t);
    if v_oid is null then
      raise exception '0547: public.% is missing', t;
    end if;
    if has_function_privilege('anon', v_oid, 'EXECUTE') then
      raise exception '0547: anon can execute %', t;
    end if;
    if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
      raise exception '0547: authenticated cannot execute %, so every policy using it denies', t;
    end if;
  end loop;

  -- Every school has a working desk, and exactly one status to raise into.
  select count(*) into v_schools from public.schools;

  select count(*) into v_missing
  from public.schools s
  where not exists (select 1 from public.ticket_statuses x where x.school_id = s.id);
  if v_missing > 0 then
    raise exception '0547: % of % schools have no ticket statuses', v_missing, v_schools;
  end if;

  select count(*) into v_missing
  from public.schools s
  where (select count(*) from public.ticket_statuses x
          where x.school_id = s.id and x.is_default) <> 1;
  if v_missing > 0 then
    raise exception '0547: % schools do not have exactly one default status', v_missing;
  end if;

  select count(*) into v_missing
  from public.schools s
  where not exists (select 1 from public.ticket_queues q where q.school_id = s.id);
  if v_missing > 0 then
    raise exception '0547: % of % schools have no ticket queues', v_missing, v_schools;
  end if;

  select count(*) into v_missing
  from public.schools s
  where not exists (
    select 1 from public.ticket_queues q
    where q.school_id = s.id and q.is_active and q.open_to_parents
  );
  if v_missing > 0 then
    raise exception '0547: % schools have no queue a family can raise into', v_missing;
  end if;

  raise notice '0547: the help desk is open in % schools.', v_schools;
end $$;

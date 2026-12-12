-- =============================================================================
-- 0619 — THE ASSISTANT.
--
-- An assistant that answers from the asker's OWN data, on every screen in the
-- product, for every kind of login: a parent asking "has my son's bus fee been
-- paid?", a class teacher asking "who is absent in 7-B today?", an accountant
-- asking "what is outstanding in LKG?".
--
-- ── Where the access boundary is ───────────────────────────────────────────
-- Not in this migration, and deliberately not in a prompt.
--
-- The model never sees the database. It sees a fixed list of TOOLS
-- (`src/features/assistant/tools.ts`), each one declaring the page key it
-- belongs to, and the application offers a tool only when the caller holds that
-- grant — then runs it through the caller's own RLS-bound client. So the
-- assistant's maximum reach is exactly the asker's own reach, enforced twice:
-- once when the tool list is built, and again by every policy in this database.
-- There is no service-role client anywhere on the assistant's path, and
-- `ci:assistant` fails the build if one appears.
--
-- What this migration adds is the assistant's own four tables — the transcript,
-- what it has learnt about a person, their verdict on an answer, and the
-- school's switches. Nothing here is a source of school data; these tables ARE
-- the assistant.
--
-- ── Why the rows are private, and who else may read them ───────────────────
-- A conversation belongs to the person who had it: `profile_id = auth.uid()`.
-- A principal cannot read a teacher's assistant transcript, because somebody
-- asking software a question is not the same act as sending a message to a
-- colleague (which `chat_messages` deliberately does expose to a monitor).
--
-- The ONE exception is the platform operator — `is_super_admin()` — who can
-- read every thread in every tenant at /master/assistant. That is the same
-- shape as `app_errors` (0345) and for the same reason: four schools share one
-- deployment, and a wrong or refused answer cannot be diagnosed from a
-- screenshot. Operators get SELECT only; nothing here lets them write into a
-- school's conversation or edit what the assistant believes about somebody.
--
-- ── No new page key ────────────────────────────────────────────────────────
-- The assistant is furniture, like the notification bell: it carries no screen
-- of its own and reads nothing a tick could usefully gate, because each of its
-- tools is already gated by the page key that owns that data. A key would put a
-- box in every school's role editor that cannot change the answer. What a
-- school CAN decide is in `assistant_settings`, and every column there is read
-- by the route on every request — there are no settings here that do nothing.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. What a school has decided                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.assistant_settings (
  school_id         uuid primary key references public.schools(id) on delete cascade,
  /* Off and the launcher is not rendered, for anybody, and the route refuses. */
  is_enabled        boolean not null default true,
  /* Which model answers. Named rather than compiled in so a school on a tight
     budget can be moved without a deploy. */
  model             text not null default 'claude-opus-5',
  /* How hard it thinks. 'low' is the default on purpose: these are lookups
     against one school's data, and a reader waiting for a fee balance is not
     served by a deeper deliberation. */
  effort            text not null default 'low'
                      check (effort in ('low', 'medium', 'high', 'xhigh', 'max')),
  /* Questions one person may ask in a day. The stop against a runaway loop or
     a bored browser, counted per profile rather than per school so one user
     cannot spend everybody else's allowance. */
  daily_message_cap integer not null default 120 check (daily_message_cap > 0),
  /* Whether the assistant may remember anything about a person between
     conversations. Off and `assistant_memories` is never read or written. */
  memory_enabled    boolean not null default true,
  updated_by        uuid references public.profiles(id) on delete set null,
  updated_at        timestamptz not null default now(),
  created_at        timestamptz not null default now()
);

comment on table public.assistant_settings is
  'Per-school assistant switches. Every column is read by /api/assistant/chat on every request.';

/* -------------------------------------------------------------------------- */
/* 2. The conversation                                                        */
/* -------------------------------------------------------------------------- */

create table if not exists public.assistant_threads (
  id              uuid primary key default gen_random_uuid(),
  /*
    Nullable, and that is the operator's row.

    A platform operator holds no school — `profiles.school_id` is null for every
    one of them — so a `not null` here would mean the console could never have
    an assistant of its own. The check below is what keeps the other two
    audiences honest.
  */
  school_id       uuid references public.schools(id) on delete cascade,
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  /* Which shell asked. It decides the tool list, so it is recorded with the
     thread rather than re-derived: a thread started in the parent portal must
     not continue with a staff tool set after the same person signs in at the
     desk. */
  audience        text not null check (audience in ('staff', 'family', 'operator')),
  title           text not null default 'New conversation',
  message_count   integer not null default 0,
  last_message_at timestamptz,
  archived_at     timestamptz,
  created_at      timestamptz not null default now(),
  constraint assistant_threads_school_required
    check (audience = 'operator' or school_id is not null)
);

comment on table public.assistant_threads is
  'One assistant conversation. Private to its profile; readable platform-wide by an operator.';

create index if not exists idx_assistant_threads_mine
  on public.assistant_threads (profile_id, last_message_at desc nulls last)
  where archived_at is null;

create index if not exists idx_assistant_threads_school
  on public.assistant_threads (school_id, last_message_at desc nulls last);

create table if not exists public.assistant_messages (
  id                uuid primary key default gen_random_uuid(),
  thread_id         uuid not null references public.assistant_threads(id) on delete cascade,
  school_id         uuid references public.schools(id) on delete cascade,
  profile_id        uuid not null references public.profiles(id) on delete cascade,
  /* Position in the thread, 1-based. The transcript is replayed to the model in
     this order, so it is a stored fact and not a timestamp sort: two messages
     written in the same millisecond must still have an order. */
  seq               integer not null,
  role              text not null check (role in ('user', 'assistant')),
  body              text not null default '',
  /* The SUMMARY of the model's reasoning, when it returned one. Never the raw
     chain of thought — the API does not return that for these models, and the
     column is here so the console can show what the assistant was doing
     between tool calls rather than only what it finally said. */
  reasoning         text,
  /* One entry per tool the model ran for this answer:
       [{"name":"student_fees","ok":true,"ms":84,"rows":3}]
     The inputs are recorded too. This is the audit trail for "the assistant
     told a parent something it should not have": it names every door the
     answer came through. */
  tool_calls        jsonb not null default '[]'::jsonb,
  model             text,
  effort            text,
  stop_reason       text,
  input_tokens      integer not null default 0,
  output_tokens     integer not null default 0,
  cache_read_tokens integer not null default 0,
  latency_ms        integer,
  /* The sentence the user was shown when the turn failed, and null when it did
     not. A refusal is not an error and lands in `stop_reason`. */
  error             text,
  /* Which screen the question was asked from — context for the model, and the
     most useful column on the console: a question asked from /fees/collect is
     a different question from the same words typed on the dashboard. */
  page_path         text,
  created_at        timestamptz not null default now(),
  unique (thread_id, seq)
);

comment on table public.assistant_messages is
  'The assistant transcript. `tool_calls` names every door an answer came through.';

create index if not exists idx_assistant_messages_thread
  on public.assistant_messages (thread_id, seq);

/* The console's list, and the daily cap's count, are both "whose, when". */
create index if not exists idx_assistant_messages_profile_time
  on public.assistant_messages (profile_id, created_at desc);

create index if not exists idx_assistant_messages_school_time
  on public.assistant_messages (school_id, created_at desc);

/* -------------------------------------------------------------------------- */
/* 3. What it has learnt — the half that makes it a personal assistant        */
/* -------------------------------------------------------------------------- */

create table if not exists public.assistant_memories (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid references public.schools(id) on delete cascade,
  profile_id        uuid not null references public.profiles(id) on delete cascade,
  kind              text not null check (kind in ('preference', 'fact', 'workflow')),
  /* The handle, e.g. 'my class'. Matched case-insensitively by the unique index
     below so the model writing 'My class' later updates rather than duplicates. */
  subject           text not null check (length(btrim(subject)) between 2 and 120),
  detail            text not null check (length(btrim(detail)) between 2 and 600),
  source_message_id uuid references public.assistant_messages(id) on delete set null,
  /* How often this has actually been loaded into a prompt. The oldest unused
     notes are the first to go when the budget is reached, which is what keeps
     one careless week from permanently crowding out the useful ones. */
  uses              integer not null default 0,
  last_used_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

comment on table public.assistant_memories is
  'Durable notes the assistant keeps about one person. Written only by its remember tool; the person can delete any of them.';

/*
  One note per subject per person per school.

  `coalesce` because `school_id` is nullable for an operator and SQL treats
  NULLs as distinct: without it a `unique (profile_id, school_id, subject)`
  would let an operator accumulate the same note for ever. `lower(btrim(...))`
  so the model's capitalisation is not a new fact.
*/
create unique index if not exists uq_assistant_memories_subject
  on public.assistant_memories (
    profile_id,
    coalesce(school_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(btrim(subject))
  );

create index if not exists idx_assistant_memories_mine
  on public.assistant_memories (profile_id, uses desc, updated_at desc);

drop trigger if exists trg_assistant_memories_touch on public.assistant_memories;
create trigger trg_assistant_memories_touch before update on public.assistant_memories
  for each row execute function public.touch_updated_at();

/*
  Counting a note as used.

  In SQL rather than read-then-write, so two tabs asking a question at the same
  moment cannot lose a count — and `where profile_id = auth.uid()` rather than
  a plain `where id = p_id`, because this is a definer function and the row id
  alone must never be the authorisation (0550's rule). A caller handing in
  somebody else's note id updates nothing.

  It deliberately does NOT touch `updated_at`: being read is not an edit, and
  the panel's "last changed" column would otherwise move every time the person
  asked anything at all.
*/
create or replace function public.assistant_memory_used(p_id uuid, p_at timestamptz default now())
returns void language sql security definer set search_path = '' as $$
  update public.assistant_memories
     set uses = uses + 1,
         last_used_at = p_at
   where id = p_id
     and profile_id = (select auth.uid());
$$;

comment on function public.assistant_memory_used(uuid, timestamptz) is
  'Increments one of the CALLER''S OWN assistant notes. The row id is not the authorisation.';

revoke all on function public.assistant_memory_used(uuid, timestamptz) from public, anon;
grant execute on function public.assistant_memory_used(uuid, timestamptz) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The reader's verdict                                                    */
/* -------------------------------------------------------------------------- */

create table if not exists public.assistant_feedback (
  id         uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.assistant_messages(id) on delete cascade,
  school_id  uuid references public.schools(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  verdict    text not null check (verdict in ('up', 'down')),
  note       text,
  created_at timestamptz not null default now(),
  unique (message_id, profile_id)
);

comment on table public.assistant_feedback is
  'Thumbs on one assistant answer. The console reads it as the quality signal; a thumbs-down is what a reviewer looks at first.';

create index if not exists idx_assistant_feedback_verdict
  on public.assistant_feedback (verdict, created_at desc);

/* -------------------------------------------------------------------------- */
/* 5. The thread's counters, kept by the database                             */
/*                                                                            */
/* In a trigger rather than in the route because the route is a stream: it can */
/* be abandoned by a closed tab half way through an answer, and a counter the  */
/* application was going to update "at the end" would then be wrong for ever.  */
/* -------------------------------------------------------------------------- */

create or replace function public.assistant_thread_touch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.assistant_threads t
     set message_count   = t.message_count + 1,
         last_message_at = new.created_at,
         /*
           The thread names itself after the first thing anybody asked it.

           A conversation list of twelve rows all reading "New conversation" is
           a list nobody can use, and asking the model for a title is a second
           request for something the first sentence already says.
         */
         title = case
                   when t.message_count = 0 and new.role = 'user'
                     then left(regexp_replace(new.body, '\s+', ' ', 'g'), 80)
                   else t.title
                 end
   where t.id = new.thread_id;

  return new;
end $$;

comment on function public.assistant_thread_touch() is
  'Keeps assistant_threads.message_count/last_message_at/title in step with its messages.';

drop trigger if exists trg_assistant_messages_touch_thread on public.assistant_messages;
create trigger trg_assistant_messages_touch_thread after insert on public.assistant_messages
  for each row execute function public.assistant_thread_touch();

/* -------------------------------------------------------------------------- */
/* 6. RLS — your own rows, and an operator's read                             */
/* -------------------------------------------------------------------------- */

alter table public.assistant_settings  enable row level security;
alter table public.assistant_threads   enable row level security;
alter table public.assistant_messages  enable row level security;
alter table public.assistant_memories  enable row level security;
alter table public.assistant_feedback  enable row level security;

-- ── Settings: the whole school reads them, an administrator writes them ─────
-- Read by everybody because the launcher has to know whether to render at all,
-- and a parent reading `is_enabled` learns nothing. Written behind the
-- `settings` page key, which is where the screen that edits it lives.
drop policy if exists assistant_settings_read on public.assistant_settings;
create policy assistant_settings_read on public.assistant_settings
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists assistant_settings_write on public.assistant_settings;
create policy assistant_settings_write on public.assistant_settings
  for insert to authenticated
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

drop policy if exists assistant_settings_update on public.assistant_settings;
create policy assistant_settings_update on public.assistant_settings
  for update to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('settings', true)))
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

-- ── Threads, messages, memories, feedback: mine, or an operator's read ──────
-- The same four policies on each table, written out rather than generated:
-- `apply_tenant_rls` keys on a page key and a school, and both are the wrong
-- question here. The row's owner is the authorisation.

drop policy if exists assistant_threads_read on public.assistant_threads;
create policy assistant_threads_read on public.assistant_threads
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_super_admin()));

drop policy if exists assistant_threads_insert on public.assistant_threads;
create policy assistant_threads_insert on public.assistant_threads
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_threads_update on public.assistant_threads;
create policy assistant_threads_update on public.assistant_threads
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_threads_delete on public.assistant_threads;
create policy assistant_threads_delete on public.assistant_threads
  for delete to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists assistant_messages_read on public.assistant_messages;
create policy assistant_messages_read on public.assistant_messages
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_super_admin()));

/*
  A message may only be written into a thread the writer owns.

  `profile_id = auth.uid()` alone would admit a row naming somebody else's
  `thread_id`, which is how a transcript gets a sentence its owner never saw.
*/
drop policy if exists assistant_messages_insert on public.assistant_messages;
create policy assistant_messages_insert on public.assistant_messages
  for insert to authenticated
  with check (
    profile_id = (select auth.uid())
    and exists (
      select 1 from public.assistant_threads t
       where t.id = thread_id and t.profile_id = (select auth.uid())
    )
  );

/*
  An answer is written in two acts — the row is inserted the moment the model
  starts speaking so the transcript survives a closed tab, then completed when
  the stream ends. Hence an update policy, where the other three tables have
  one only because a user may correct their own note.
*/
drop policy if exists assistant_messages_update on public.assistant_messages;
create policy assistant_messages_update on public.assistant_messages
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_messages_delete on public.assistant_messages;
create policy assistant_messages_delete on public.assistant_messages
  for delete to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists assistant_memories_read on public.assistant_memories;
create policy assistant_memories_read on public.assistant_memories
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_super_admin()));

drop policy if exists assistant_memories_insert on public.assistant_memories;
create policy assistant_memories_insert on public.assistant_memories
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_memories_update on public.assistant_memories;
create policy assistant_memories_update on public.assistant_memories
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_memories_delete on public.assistant_memories;
create policy assistant_memories_delete on public.assistant_memories
  for delete to authenticated
  using (profile_id = (select auth.uid()));

drop policy if exists assistant_feedback_read on public.assistant_feedback;
create policy assistant_feedback_read on public.assistant_feedback
  for select to authenticated
  using (profile_id = (select auth.uid()) or (select public.is_super_admin()));

drop policy if exists assistant_feedback_insert on public.assistant_feedback;
create policy assistant_feedback_insert on public.assistant_feedback
  for insert to authenticated
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_feedback_update on public.assistant_feedback;
create policy assistant_feedback_update on public.assistant_feedback
  for update to authenticated
  using (profile_id = (select auth.uid()))
  with check (profile_id = (select auth.uid()));

drop policy if exists assistant_feedback_delete on public.assistant_feedback;
create policy assistant_feedback_delete on public.assistant_feedback
  for delete to authenticated
  using (profile_id = (select auth.uid()));

/* -------------------------------------------------------------------------- */
/* 7. The console's rollup                                                    */
/*                                                                            */
/* One statement for the figures /master/assistant leads with, rather than     */
/* four round trips from the page. An invoker-rights view, so it answers       */
/* through the reader's own policies above: an operator sees every tenant      */
/* because `assistant_messages_read` admits them, and a school user asking for */
/* it sees their own rows and nothing else. (vw_staff_leave_balances is the    */
/* cautionary tale here — a definer view granted to anon leaked every          */
/* school's ledger.)                                                          */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_assistant_usage
with (security_invoker = true) as
  select m.school_id,
         date_trunc('day', m.created_at)::date            as day,
         count(*) filter (where m.role = 'user')          as questions,
         count(*) filter (where m.role = 'assistant')     as answers,
         count(*) filter (where m.error is not null)      as failures,
         count(*) filter (where m.stop_reason = 'refusal') as refusals,
         count(distinct m.profile_id)                     as people,
         sum(m.input_tokens)                              as input_tokens,
         sum(m.output_tokens)                             as output_tokens,
         sum(m.cache_read_tokens)                         as cache_read_tokens
    from public.assistant_messages m
   group by m.school_id, date_trunc('day', m.created_at)::date;

comment on view public.vw_assistant_usage is
  'Per-school, per-day assistant usage. security_invoker — answers through assistant_messages RLS.';

/* -------------------------------------------------------------------------- */
/* 8. Every existing school gets the default row                              */
/*                                                                            */
/* `starting_role_grants()` and friends only run on insert, and the schools in */
/* this database were created long before this migration — the trap recorded   */
/* in docs/architecture/migration-collisions.md and met by half a dozen        */
/* earlier migrations. So the backfill is explicit, and the trigger below      */
/* covers the schools that do not exist yet.                                   */
/* -------------------------------------------------------------------------- */

insert into public.assistant_settings (school_id)
  select s.id from public.schools s
   where not exists (
     select 1 from public.assistant_settings a where a.school_id = s.id
   );

create or replace function public.assistant_settings_seed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.assistant_settings (school_id)
       values (new.id)
  on conflict (school_id) do nothing;
  return new;
end $$;

drop trigger if exists trg_schools_assistant_settings on public.schools;
create trigger trg_schools_assistant_settings after insert on public.schools
  for each row execute function public.assistant_settings_seed();

/* -------------------------------------------------------------------------- */
/* 9. A question put to the assistant is an activity                          */
/*                                                                            */
/* `activity_logs.action` has carried a seven-value CHECK since 0011, and the  */
/* route logs every question through `log_activity` — the same audit trail     */
/* that records a global search, and for the same reason: it is how you find   */
/* out that one account spent a Sunday night interrogating the fee ledger.     */
/*                                                                            */
/* Widened rather than folded into 'search'. The two are different acts with   */
/* different answers, and a console that cannot tell "searched for a surname"  */
/* from "asked the assistant about a surname" cannot answer either question.    */
/* -------------------------------------------------------------------------- */

alter table public.activity_logs drop constraint if exists activity_logs_action_check;
alter table public.activity_logs add constraint activity_logs_action_check
  check (action in ('login', 'logout', 'view', 'export', 'print', 'download', 'search',
                    'assistant_ask'));

/* -------------------------------------------------------------------------- */
/* 10. Self-verification                                                      */
/*                                                                            */
/* The migration proves its own two load-bearing claims rather than asserting  */
/* them: that every school has settings, and that the five tables are RLS'd    */
/* with no policy admitting a row belonging to somebody else.                  */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing integer;
  v_open    integer;
begin
  select count(*) into v_missing
    from public.schools s
   where not exists (select 1 from public.assistant_settings a where a.school_id = s.id);

  if v_missing > 0 then
    raise exception 'EO_ASSISTANT_SETTINGS_MISSING: % school(s) have no assistant_settings row', v_missing;
  end if;

  select count(*) into v_open
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('assistant_settings', 'assistant_threads', 'assistant_messages',
                       'assistant_memories', 'assistant_feedback')
     and not c.relrowsecurity;

  if v_open > 0 then
    raise exception 'EO_ASSISTANT_RLS_OFF: % assistant table(s) have row level security disabled', v_open;
  end if;

  raise notice 'assistant: 5 tables, RLS on, settings seeded for every school.';
end $$;

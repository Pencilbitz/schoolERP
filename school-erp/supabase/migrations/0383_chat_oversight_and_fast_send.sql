-- =============================================================================
-- 0383 — CHAT 2.0, part one: how far a monitor can see, and what a send waits
-- for before the sender is allowed to carry on typing.
--
-- Two unrelated-looking things land together because they are the same three
-- tables, and splitting them would mean two schema reloads on a live tenant.
--
-- ── Oversight ──────────────────────────────────────────────────────────────
-- 0156 gave a monitor exactly one reach: the Smart Group of one section or one
-- department. That answered "who is watching 8-B's group" and nothing else. A
-- school asking for supervision is almost never asking about the class
-- broadcast group — the conversations that need an adult in the room are the
-- ONE-TO-ONE ones, a teacher and a parent, a teacher and a child. Those were
-- invisible to every monitor in the product, and to the administrator too.
--
-- So oversight grows three ways here:
--
--   * `scope_kind = 'school'` — an assignment that covers every conversation
--     in the tenant, for the person whose job is the whole school.
--   * `include_direct` — a class/department monitor also sees the direct
--     chats of the people inside that scope (its students, their guardians,
--     its class teacher and assistant, anyone who teaches it — or, for a
--     department, its staff). Defaults on, because a monitor who cannot see
--     those is a monitor of a noticeboard.
--   * an administrator (`is_school_admin()`, so 'admin' and 'super_admin')
--     oversees every conversation in their own school without an assignment
--     existing at all. That is the "default super admin sees everything" rule,
--     and it is deliberately NOT stored as rows: rows can be deleted, and the
--     person who can delete them is the same person.
--
-- ── Interference ───────────────────────────────────────────────────────────
-- 0156's whole premise was that a monitor cannot write, and its own
-- self-verification block asserts `messages_insert` never mentions
-- `is_conversation_monitor`. That invariant is kept exactly: intervention does
-- not go through RLS at all. `chat_monitor_intervene()` is a security-definer
-- RPC that re-checks the caller the way `edit_message` and
-- `set_message_link_preview` already do, and stamps the row it writes with
-- `is_monitor_note` so that the people in the conversation can see an outsider
-- spoke, rather than finding an unexplained name among themselves.
--
-- Stepping in is a separate grant from watching (`can_intervene`, default
-- FALSE), because "you may read this to be sure nothing is wrong" and "you may
-- speak into someone else's conversation" are two different authorisations and
-- a school will not want to hand out the second by accident. An administrator
-- always holds it, same reasoning as above.
--
-- ── Send speed ─────────────────────────────────────────────────────────────
-- `messages.client_token` is the id the SENDER made up before the row existed.
-- It buys two things the browser could not have otherwise:
--
--   * the optimistic bubble can be reconciled exactly. Today the sender's own
--     Realtime echo routinely beats their own server action home (see
--     realtime-echo-beats-the-action), so a client that draws the message
--     immediately has no way to tell "the row I am waiting for" from "a new
--     row" and would show it twice.
--   * a retry is idempotent. The unique index means a double-tapped Send, or a
--     resend after a dropped connection, lands one message, not two.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. messages — the sender's own id for a row, and the outsider's mark.
-- -----------------------------------------------------------------------------
alter table public.messages add column if not exists client_token text;
alter table public.messages add column if not exists is_monitor_note boolean not null default false;

comment on column public.messages.client_token is
  'Chosen by the sending client before the insert. Lets that client match its optimistic bubble to the committed row (its own Realtime echo usually arrives first), and makes a retried send idempotent via idx_messages_client_token.';
comment on column public.messages.is_monitor_note is
  'Written by chat_monitor_intervene() — a message from someone who is watching this conversation but is not in it. Rendered distinctly, because an unexplained name in a private thread is worse than no supervision at all.';

-- Scoped to the conversation rather than global: the token is only ever
-- compared with the other messages in the thread it was sent to, and a
-- per-conversation index is the one the idempotency lookup can use.
create unique index if not exists idx_messages_client_token
  on public.messages (conversation_id, client_token)
  where client_token is not null;


-- -----------------------------------------------------------------------------
-- 2. chat_monitors — a school-wide scope, and the two new switches.
--
-- 0156 wrote its checks inline, so they carry generated names; dropping them
-- by a guessed name would work on one database and not another. Enumerate
-- instead, then re-add both, named, so the next migration to touch them can
-- address them directly.
-- -----------------------------------------------------------------------------
alter table public.chat_monitors
  add column if not exists include_direct boolean not null default true,
  add column if not exists can_intervene  boolean not null default false;

comment on column public.chat_monitors.include_direct is
  'Whether this assignment also covers the one-to-one chats of the people inside its scope, not only the scope''s own group conversation.';
comment on column public.chat_monitors.can_intervene is
  'Whether this monitor may also SEND into what they watch, through chat_monitor_intervene(). Default false — watching and speaking are separate permissions.';

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname from pg_constraint
     where conrelid = 'public.chat_monitors'::regclass and contype = 'c'
  loop
    execute format('alter table public.chat_monitors drop constraint %I', v_constraint.conname);
  end loop;
end $$;

alter table public.chat_monitors
  add constraint chat_monitors_scope_kind_check
    check (scope_kind in ('section', 'department', 'school')),
  add constraint chat_monitors_scope_target_check
    check (
      (scope_kind = 'section'    and section_id is not null and department_id is null)
      or (scope_kind = 'department' and department_id is not null and section_id is null)
      or (scope_kind = 'school'     and section_id is null and department_id is null)
    );

-- 0156's `unique (monitor_profile_id, scope_kind, section_id, department_id)`
-- cannot stop a duplicate school-wide row: both id columns are NULL there, and
-- Postgres treats NULLs as distinct in a unique constraint, so the same person
-- could be assigned the whole school any number of times.
create unique index if not exists idx_chat_monitors_school_scope
  on public.chat_monitors (school_id, monitor_profile_id)
  where scope_kind = 'school';


-- -----------------------------------------------------------------------------
-- 3. Who counts as "inside" a scope.
--
-- Both are security definer and read the roster tables directly, which is what
-- keeps them usable from inside an RLS policy without recursing back into one.
-- -----------------------------------------------------------------------------

-- A section's people: its children, their guardians, the class teacher and the
-- assistant who stands in for them, and anyone who teaches the section a
-- subject — whether the allocation names a teacher directly (class_subjects.
-- staff_id) or through 0148's co-teacher table.
create or replace function public.chat_profile_in_section(p_profile_id uuid, p_section_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_profile_id is not null and p_section_id is not null and (
    exists (
      select 1 from public.students s
       where s.section_id = p_section_id and s.profile_id = p_profile_id
    )
    or exists (
      select 1
        from public.guardian_students gs
        join public.students s on s.id = gs.student_id and s.section_id = p_section_id
        join public.guardians g on g.id = gs.guardian_id
       where g.profile_id = p_profile_id
    )
    or exists (
      select 1
        from public.sections sec
        join public.staff st
          on st.id in (sec.class_teacher_id, sec.assistant_class_teacher_id)
       where sec.id = p_section_id and st.profile_id = p_profile_id
    )
    or exists (
      select 1
        from public.sections sec
        join public.class_subjects cs
          on cs.class_id = sec.class_id
         and (cs.section_id is null or cs.section_id = sec.id)
        left join public.class_subject_teachers cst on cst.class_subject_id = cs.id
        join public.staff st on st.id in (cs.staff_id, cst.staff_id)
       where sec.id = p_section_id and st.profile_id = p_profile_id
    )
  )
$$;

create or replace function public.chat_profile_in_department(p_profile_id uuid, p_department_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_profile_id is not null and p_department_id is not null and exists (
    select 1 from public.staff st
     where st.department_id = p_department_id and st.profile_id = p_profile_id
  )
$$;

grant execute on function public.chat_profile_in_section(uuid, uuid) to authenticated;
grant execute on function public.chat_profile_in_department(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. chat_monitor_grants — every assignment of the CALLER's that reaches one
--    conversation, with what each of them allows.
--
--    Factored out rather than inlined twice: "may I read this" and "may I speak
--    here" have to agree about what a scope covers, and the way they stop
--    agreeing is by being written out separately and then edited separately.
--
--    A scoped monitor never reaches a custom group or a broadcast list — 0156's
--    rule, unchanged. Those have no section or department behind them, so there
--    is nothing for a section assignment to be an assignment OF. School-wide
--    assignments and administrators do reach them.
-- -----------------------------------------------------------------------------
create or replace function public.chat_monitor_grants(p_conversation_id uuid)
returns table (monitor_id uuid, scope_kind text, can_intervene boolean)
language sql stable security definer set search_path = public as $$
  select m.id, m.scope_kind, m.can_intervene
    from public.conversations c
    join public.chat_monitors m
      on m.school_id = c.school_id
     and m.is_active = true
     and m.monitor_profile_id = auth.uid()
   where c.id = p_conversation_id
     and (
       m.scope_kind = 'school'
       or (
         m.scope_kind = 'section'
         and (
           (c.kind = 'group' and c.group_kind = 'class' and c.sync_section_id = m.section_id)
           -- Either side being inside the scope is enough. A parent of this
           -- class writing to the accountant is still this class's business;
           -- requiring both ends would have covered almost nothing.
           or (
             m.include_direct and c.kind = 'dm'
             and exists (
               select 1 from public.conversation_participants cp
                where cp.conversation_id = c.id
                  and public.chat_profile_in_section(cp.profile_id, m.section_id)
             )
           )
         )
       )
       or (
         m.scope_kind = 'department'
         and (
           (c.kind = 'group' and c.group_kind = 'department' and c.sync_department_id = m.department_id)
           or (
             m.include_direct and c.kind = 'dm'
             and exists (
               select 1 from public.conversation_participants cp
                where cp.conversation_id = c.id
                  and public.chat_profile_in_department(cp.profile_id, m.department_id)
             )
           )
         )
       )
     )
$$;

grant execute on function public.chat_monitor_grants(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. is_conversation_monitor — 0156's function, widened. Every SELECT policy
--    that ORs it in (conversations, messages, conversation_participants,
--    message_attachments, storage.objects) picks this up without being
--    rewritten, which is the point of it having been a function.
--
--    The administrator branch is first and is two cheap calls; a school's own
--    staff and families fall through to their assignments.
-- -----------------------------------------------------------------------------
create or replace function public.is_conversation_monitor(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    (
      public.is_school_admin()
      and exists (
        select 1 from public.conversations c
         where c.id = p_conversation_id
           and c.school_id = (select public.current_school_id())
      )
    )
    or exists (select 1 from public.chat_monitor_grants(p_conversation_id))
$$;

grant execute on function public.is_conversation_monitor(uuid) to authenticated;

-- Reactions were left out of 0156 — a monitored thread rendered every message
-- with its reactions stripped, which reads as "nobody responded" rather than
-- "you aren't being shown this."
drop policy if exists message_reactions_select on public.message_reactions;
create policy message_reactions_select on public.message_reactions for select to authenticated
  using (
    public.is_conversation_participant(conversation_id)
    or public.is_conversation_monitor(conversation_id)
  );


-- -----------------------------------------------------------------------------
-- 6. Stepping in.
-- -----------------------------------------------------------------------------
create or replace function public.chat_monitor_can_intervene(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select
    (
      public.is_school_admin()
      and exists (
        select 1 from public.conversations c
         where c.id = p_conversation_id
           and c.school_id = (select public.current_school_id())
      )
    )
    or exists (select 1 from public.chat_monitor_grants(p_conversation_id) g where g.can_intervene)
$$;

grant execute on function public.chat_monitor_can_intervene(uuid) to authenticated;

/**
 * A monitor's message into a conversation they are not a member of.
 *
 * Definer, and therefore carrying the whole check itself: the caller must be
 * able to intervene HERE, and the conversation must be in the session's own
 * school. There is no `p_school` argument on purpose — a definer function that
 * accepts the school it should act in is a definer function that acts in any
 * school it is handed (0287, and every module since that re-introduced it).
 */
create or replace function public.chat_monitor_intervene(
  p_conversation_id uuid,
  p_body            text,
  p_client_token    text default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school   uuid;
  v_body     text := btrim(coalesce(p_body, ''));
  v_existing uuid;
  v_id       uuid;
begin
  select c.school_id into v_school from public.conversations c where c.id = p_conversation_id;

  if v_school is null or v_school <> (select public.current_school_id()) then
    raise exception 'That conversation is not in this school.';
  end if;

  -- Two different refusals, because they are two different problems and the
  -- person reading the toast can only act on one of them. "You cannot see
  -- this" is an assignment that is missing; "you cannot write here" is a
  -- switch an administrator has to turn on.
  if not public.is_conversation_monitor(p_conversation_id) then
    raise exception 'You are not a monitor of this conversation.';
  end if;

  if not public.chat_monitor_can_intervene(p_conversation_id) then
    raise exception 'You can watch this conversation, but you have not been given permission to write in it.';
  end if;

  if v_body = '' then
    raise exception 'Write something before sending it.';
  end if;

  -- Same idempotency the composer relies on for its own sends: a retry after a
  -- dropped connection returns the message that already landed.
  if p_client_token is not null then
    select m.id into v_existing
      from public.messages m
     where m.conversation_id = p_conversation_id and m.client_token = p_client_token;
    if v_existing is not null then
      return v_existing;
    end if;
  end if;

  insert into public.messages (school_id, conversation_id, sender_id, body, is_monitor_note, client_token)
  values (v_school, p_conversation_id, auth.uid(), v_body, true, p_client_token)
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.chat_monitor_intervene(uuid, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'messages' and column_name = 'client_token'
  ) then
    raise exception '0383: messages.client_token was not added';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'messages' and column_name = 'is_monitor_note'
  ) then
    raise exception '0383: messages.is_monitor_note was not added';
  end if;

  if not exists (select 1 from pg_indexes where indexname = 'idx_messages_client_token') then
    raise exception '0383: the client_token uniqueness index is missing — a retried send would double-post';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.chat_monitors'::regclass
       and conname = 'chat_monitors_scope_kind_check'
       and pg_get_constraintdef(oid) ilike '%school%'
  ) then
    raise exception '0383: chat_monitors still refuses a school-wide scope';
  end if;

  if not exists (select 1 from pg_proc where proname = 'chat_monitor_intervene') then
    raise exception '0383: chat_monitor_intervene was not created';
  end if;

  -- 0156's invariant, restated. Intervention deliberately does NOT widen RLS:
  -- if this ever fires, a monitor has been given a way to write that no longer
  -- passes through the definer function's own permission check.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert'
       and (with_check ilike '%is_conversation_monitor%' or qual ilike '%is_conversation_monitor%')
  ) then
    raise exception '0383: messages_insert must still never reference is_conversation_monitor';
  end if;

  -- And the read widening must still be in force — this migration rewrote the
  -- function those policies call, so a typo here would silently blind every
  -- monitor rather than erroring.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_select'
       and qual ilike '%is_conversation_monitor%'
  ) then
    raise exception '0383: messages_select no longer admits monitors';
  end if;
end $$;

notify pgrst, 'reload schema';

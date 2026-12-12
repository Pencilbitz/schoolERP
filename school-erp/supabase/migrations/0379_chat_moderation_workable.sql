-- =============================================================================
-- 0379 — CHAT MODERATION, MADE WORKABLE
--
-- 0157 built the plumbing: a block, a report, a keyword list and a queue to
-- read them in. What it did not build was a way to FINISH a report. A
-- moderator opening /settings/chat-reports today gets 140 characters of text,
-- no idea who wrote it, no idea what was said around it, and two buttons that
-- change a status and nothing else — the message they just judged abusive is
-- still sitting in the thread when they close the tab.
--
-- Five additions, each closing one of those:
--
--   1. A snapshot trigger on chat_reports. The human path (actions.ts
--      reportMessage) filled `message_preview` and forgot `conversation_name`;
--      the keyword path filled both. Neither ever recorded WHO WROTE THE
--      MESSAGE, which is the first thing a moderator needs and the one thing
--      the queue could not show. One BEFORE trigger fills all four for both
--      paths, so neither call site has to remember — and a DM, which used to
--      snapshot as the useless string "Direct message", now names both people.
--
--   2. chat_keyword_filters.whole_word. `ilike '%' || keyword || '%'` is a
--      substring match: the single filter live in this database right now is
--      the word "HI", which flags "this", "children" and "everything". A
--      school word-list is exactly the place that bites, because the words a
--      school wants to catch are short and sit inside innocent ones.
--
--   3. moderate_take_down_message(). delete_message_for_everyone (0122) is
--      sender-only by design — a moderator is not the sender, so there was NO
--      path from "this is abuse" to the message being gone. This one is gated
--      on the same communication_chat/edit grant that already gates resolving
--      a report, clears the body the same way 0122 does, and resolves every
--      open report on that message in the same statement.
--
--   4. moderation_message_context(). A moderator is almost never a
--      participant, so messages_select (0117/0156) hides the exchange the
--      flagged line sits in. Judging a sentence with no conversation around
--      it is guesswork; this returns the few messages either side of it,
--      gated on communication_chat/view.
--
--   5. chat_reports.taken_down_at, so the queue can say "the message is gone"
--      rather than leaving that fact only in the resolution note's prose.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The snapshot columns.
-- -----------------------------------------------------------------------------
alter table public.chat_reports
  add column if not exists sender_id     uuid references public.profiles(id) on delete set null,
  add column if not exists sender_name   text,
  add column if not exists taken_down_at timestamptz;

-- Backfill what the existing rows can still recover. `sender_name` is a
-- snapshot precisely because a profile can be deleted later; taking it from
-- the live join here is correct exactly once, now.
update public.chat_reports r
   set sender_id   = m.sender_id,
       sender_name = p.full_name
  from public.messages m
  left join public.profiles p on p.id = m.sender_id
 where m.id = r.message_id
   and r.sender_id is null;

create index if not exists idx_chat_reports_sender on public.chat_reports (school_id, sender_id)
  where sender_id is not null;


-- -----------------------------------------------------------------------------
-- 2. One snapshot, filled in one place.
--
-- Security definer because the two callers see different things: the keyword
-- trigger runs as the SENDER (who can read their own message but not
-- necessarily the other participants' profile rows), and the human reporter
-- is a participant of a conversation whose other member they are entitled to
-- see — but neither of them is guaranteed to be able to read `profiles` for
-- the full name a moderator will read six days later. `coalesce` on every
-- column means a caller that HAS passed a value keeps it.
-- -----------------------------------------------------------------------------
create or replace function public.chat_report_snapshot()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_msg   record;
  v_conv  record;
  v_names text;
begin
  -- Definer, so this lookup does NOT pass through `messages_select` — which
  -- makes the two cross-checks load-bearing rather than decorative. The insert
  -- policy pins `school_id` and `conversation_id` to somewhere the reporter
  -- actually is; without these, `message_id` would be free to point at a
  -- message somewhere they are not, and the body would be copied out to them.
  -- All three insert paths (this file's keyword trigger, 0157's, and
  -- reportMessage) already pass the message's own conversation.
  select m.body, m.sender_id, m.conversation_id
    into v_msg
    from public.messages m
   where m.id = new.message_id
     and m.school_id = new.school_id
     and m.conversation_id = new.conversation_id;

  if not found then
    return new;
  end if;

  new.sender_id       := coalesce(new.sender_id, v_msg.sender_id);
  -- 280 rather than 0157's 140. A queue row truncates for itself; the report
  -- panel shows the whole snapshot, and half a sentence is the difference
  -- between judging a message and guessing at one.
  new.message_preview := coalesce(new.message_preview, left(v_msg.body, 280));

  if new.sender_name is null then
    select p.full_name into new.sender_name from public.profiles p where p.id = v_msg.sender_id;
  end if;

  if new.conversation_name is null then
    select c.kind, c.name into v_conv from public.conversations c where c.id = new.conversation_id;

    if v_conv.name is not null and btrim(v_conv.name) <> '' then
      new.conversation_name := v_conv.name;
    elsif v_conv.kind = 'dm' then
      -- "Direct message" told the moderator nothing at all. Both names does.
      select string_agg(coalesce(p.full_name, 'Unknown'), ' ↔ ' order by p.full_name)
        into v_names
        from public.conversation_participants cp
        join public.profiles p on p.id = cp.profile_id
       where cp.conversation_id = new.conversation_id;
      new.conversation_name := coalesce(v_names, 'Direct message');
    else
      new.conversation_name := 'Group';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_chat_report_snapshot on public.chat_reports;
create trigger trg_chat_report_snapshot
  before insert on public.chat_reports
  for each row execute function public.chat_report_snapshot();


-- -----------------------------------------------------------------------------
-- 3. Whole-word matching.
-- -----------------------------------------------------------------------------
alter table public.chat_keyword_filters
  add column if not exists whole_word boolean not null default false;

-- `\m` and `\M` are Postgres's word-start and word-end assertions, and they
-- only assert against a WORD character — a keyword that begins or ends with
-- punctuation ("f***", ":-(") would match nothing at all if they were pasted
-- on unconditionally. So each end is anchored only when that end is a word
-- character, which leaves such a keyword behaving exactly as it does today.
--
-- The keyword is escaped before it becomes part of a pattern: a school typing
-- "c++" into a word list must not have the "+" read as a repetition operator,
-- and an unescaped "(" is not a bad match — it is a 42601 that aborts the
-- sender's INSERT with a regex syntax error they cannot act on.
create or replace function public.chat_keyword_hit(p_body text, p_keyword text, p_whole_word boolean)
returns boolean language sql stable set search_path = public as $$
  select case
    when p_body is null or p_keyword is null or btrim(p_keyword) = '' then false
    when not coalesce(p_whole_word, false) then p_body ilike '%' || p_keyword || '%'
    else p_body ~* (
      case when p_keyword ~ '^\w' then '\m' else '' end
      || regexp_replace(p_keyword, '([\\^$.|?*+()\[\]{}])', '\\\1', 'g')
      || case when p_keyword ~ '\w$' then '\M' else '' end
    )
  end
$$;

grant execute on function public.chat_keyword_hit(text, text, boolean) to authenticated;

-- 0157's two triggers, re-stated against the helper. The AFTER one also stops
-- writing the preview and the conversation name: section 2's trigger is the
-- one place those are decided now, and two places deciding the same column is
-- how they drift.
create or replace function public.check_blocked_keywords()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_blocked text;
begin
  if new.body is null or btrim(new.body) = '' then
    return new;
  end if;

  select keyword into v_blocked
    from public.chat_keyword_filters
   where school_id = new.school_id
     and action = 'block'
     and public.chat_keyword_hit(new.body, keyword, whole_word)
   limit 1;

  if v_blocked is not null then
    raise exception 'Your message could not be sent — it contains a blocked word (%).', v_blocked;
  end if;

  return new;
end $$;

create or replace function public.flag_keyword_matches()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_flagged text[];
begin
  if new.body is null then
    return new;
  end if;

  select array_agg(keyword) into v_flagged
    from public.chat_keyword_filters
   where school_id = new.school_id
     and action = 'flag'
     and public.chat_keyword_hit(new.body, keyword, whole_word);

  if v_flagged is not null and array_length(v_flagged, 1) > 0 then
    insert into public.chat_reports (school_id, message_id, conversation_id, reporter_id, reason)
    values (
      new.school_id, new.id, new.conversation_id, null,
      'Automatically flagged: matched "' || array_to_string(v_flagged, '", "') || '"'
    );
  end if;

  return new;
end $$;


-- -----------------------------------------------------------------------------
-- 4. Taking a message down.
--
-- Returns the storage paths rather than removing the objects itself — an RPC
-- cannot reach Storage, and the caller cannot read `message_attachments` for a
-- conversation they are not in, so handing them back is the only way the
-- server action can finish the job. Same best-effort follow-up shape as
-- deleteMessageForEveryone.
-- -----------------------------------------------------------------------------
create or replace function public.moderate_take_down_message(p_message_id uuid, p_note text default null)
returns text[] language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_msg    record;
  v_paths  text[];
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;

  if not public.can_do('communication_chat', 'edit') then
    raise exception 'You do not have permission to take a message down.'
      using hint = 'Ask an administrator for edit rights on Chat.';
  end if;

  select m.id, m.deleted_at into v_msg
    from public.messages m
   where m.id = p_message_id and m.school_id = v_school;

  if not found then
    raise exception 'That message could not be found.';
  end if;

  select coalesce(array_agg(a.storage_path), '{}')
    into v_paths
    from public.message_attachments a
   where a.message_id = p_message_id;

  if v_msg.deleted_at is null then
    delete from public.message_attachments where message_id = p_message_id;

    -- Identical to delete_message_for_everyone's write (0122): the row stays
    -- so the thread renders "This message was deleted" rather than silently
    -- losing a line out of the middle of a conversation people remember.
    update public.messages
       set body = null, deleted_at = now(), pinned_at = null, pinned_by = null
     where id = p_message_id;
  end if;

  update public.chat_reports
     set status          = 'resolved',
         resolved_by     = v_uid,
         resolved_at     = now(),
         resolution_note = coalesce(nullif(btrim(p_note), ''), 'Message taken down.'),
         taken_down_at   = now()
   where message_id = p_message_id
     and school_id = v_school
     and status = 'open';

  return v_paths;
end $$;

revoke all on function public.moderate_take_down_message(uuid, text) from public, anon;
grant execute on function public.moderate_take_down_message(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. The exchange around a flagged message.
-- -----------------------------------------------------------------------------
create or replace function public.moderation_message_context(p_message_id uuid, p_span int default 4)
returns table (
  id          uuid,
  body        text,
  created_at  timestamptz,
  sender_name text,
  is_target   boolean,
  is_deleted  boolean
)
language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_msg    record;
  v_span   int  := least(greatest(coalesce(p_span, 4), 1), 20);
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;

  -- Baseline only: somebody with no chat grant at all should not be able to
  -- probe whether a message id exists.
  if not public.can_do('communication_chat', 'view') then
    raise exception 'You do not have permission to read reported messages.';
  end if;

  select m.id, m.conversation_id, m.created_at
    into v_msg
    from public.messages m
   where m.id = p_message_id and m.school_id = v_school;

  if not found then
    return;
  end if;

  -- This function is definer precisely so it can step past `messages_select`,
  -- so the thing it steps past FOR had better be a report. Without this, the
  -- id of any message in the school is a key to the conversation around it —
  -- and because the rows below carry their own ids, each one is the next key.
  if not exists (
    select 1
      from public.chat_reports r
     where r.message_id = p_message_id
       and r.school_id = v_school
  ) then
    raise exception 'That message is not under moderation.';
  end if;

  -- The `view` grant is what ordinary chat USE requires — /chat, /chat/monitor
  -- and this screen all sit on the one `communication_chat` key — so it cannot
  -- also be what reads a stranger's private thread. Judging a report is an
  -- `edit` act, the same grant resolve and take-down already ask for.
  --
  -- Monitors and participants are named because `messages_select` (0156) ALREADY
  -- lets them read this conversation. They gain nothing here; leaving them out
  -- would only mean a monitor is refused the context of a thread they can open
  -- in full one screen away.
  if not (
    public.can_do('communication_chat', 'edit')
    or public.is_conversation_monitor(v_msg.conversation_id)
    or public.is_conversation_participant(v_msg.conversation_id)
  ) then
    raise exception 'You do not have permission to read the exchange around a reported message.'
      using hint = 'Ask an administrator for edit rights on Chat.';
  end if;

  return query
  with around as (
    (
      select m.id, m.body, m.created_at, m.sender_id, m.deleted_at
        from public.messages m
       where m.conversation_id = v_msg.conversation_id
         and m.school_id = v_school
         and m.created_at <= v_msg.created_at
         and m.id <> v_msg.id
       order by m.created_at desc
       limit v_span
    )
    union all
    (
      select m.id, m.body, m.created_at, m.sender_id, m.deleted_at
        from public.messages m
       where m.conversation_id = v_msg.conversation_id
         and m.school_id = v_school
         and m.created_at > v_msg.created_at
       order by m.created_at asc
       limit v_span
    )
    union all
    (
      select m.id, m.body, m.created_at, m.sender_id, m.deleted_at
        from public.messages m
       where m.id = v_msg.id
         and m.school_id = v_school
    )
  )
  select a.id,
         a.body,
         a.created_at,
         coalesce(p.full_name, 'Unknown'),
         a.id = p_message_id,
         a.deleted_at is not null
    from around a
    left join public.profiles p on p.id = a.sender_id
   order by a.created_at, a.id;
end $$;

revoke all on function public.moderation_message_context(uuid, int) from public, anon;
grant execute on function public.moderation_message_context(uuid, int) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. Self-verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_hit boolean;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'chat_reports' and column_name = 'sender_id') then
    raise exception '0379: chat_reports.sender_id was not added';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'chat_reports' and column_name = 'taken_down_at') then
    raise exception '0379: chat_reports.taken_down_at was not added';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'chat_keyword_filters' and column_name = 'whole_word') then
    raise exception '0379: chat_keyword_filters.whole_word was not added';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_chat_report_snapshot') then
    raise exception '0379: trg_chat_report_snapshot was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'moderate_take_down_message') then
    raise exception '0379: moderate_take_down_message was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'moderation_message_context') then
    raise exception '0379: moderation_message_context was not created';
  end if;

  -- The point of the whole word column, asserted rather than assumed: the
  -- live "HI" filter matching "this" is the bug this migration exists for.
  select public.chat_keyword_hit('is this yours', 'hi', false) into v_hit;
  if not v_hit then
    raise exception '0379: substring matching regressed';
  end if;
  select public.chat_keyword_hit('is this yours', 'hi', true) into v_hit;
  if v_hit then
    raise exception '0379: whole-word matching still matches inside a word';
  end if;
  select public.chat_keyword_hit('hi there', 'hi', true) into v_hit;
  if not v_hit then
    raise exception '0379: whole-word matching missed a standalone word';
  end if;
  -- A keyword carrying regex metacharacters must be a word, not a pattern.
  select public.chat_keyword_hit('grade c++ work', 'c++', true) into v_hit;
  if not v_hit then
    raise exception '0379: a keyword with metacharacters was not escaped';
  end if;
  select public.chat_keyword_hit('abc def', 'a.c', true) into v_hit;
  if v_hit then
    raise exception '0379: a dot in a keyword behaved as a wildcard';
  end if;
end $$;

notify pgrst, 'reload schema';

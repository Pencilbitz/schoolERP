-- =============================================================================
-- 0397 — THE TRIGGER THAT FIRED ON A COLUMN THAT WAS NEVER THERE.
--
--     ERROR:  record "new" has no field "updated_at"
--
-- 0111 created `conversation_state` with seven columns — none of them
-- `updated_at` — and then, thirty lines further down, attached the standard
-- stamp to it:
--
--     create trigger trg_conversation_state_touch before update
--       on public.conversation_state
--       for each row execute function public.touch_updated_at();
--
-- `touch_updated_at()` is plpgsql, and plpgsql does not resolve a field
-- reference until the trigger actually runs. So the pairing was accepted at
-- create time, has been wrong ever since, and says nothing at all until
-- somebody updates a row.
--
-- ── Why it surfaced only now ────────────────────────────────────────────────
-- Because until 0375 nothing ever reached the UPDATE. `mark_conversation_read`
-- still tested membership with `c.participant_a`, a column 0116 had dropped, so
-- it raised `column c.participant_a does not exist` and died BEFORE its upsert.
-- 0375 fixed that — correctly — and the call carried on to
--
--     insert into public.conversation_state (...) values (...)
--     on conflict (conversation_id, profile_id) do update set last_read_at = ...
--
-- which fires BEFORE UPDATE triggers like any other update. One latent bug was
-- standing in front of another, and fixing the first uncovered the second.
--
-- The shape of it matches what a user sees. Opening a conversation for the
-- FIRST time inserts, and an insert does not fire this trigger, so it works.
-- Every open after that conflicts, updates, and fails — along with muting,
-- archiving, deleting a conversation and changing its notification preference,
-- all of which upsert the same row from `setConversationState`.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Give the table the column the trigger has always been reaching for, rather
-- than dropping the trigger. 0111 plainly meant this row to carry a stamp —
-- it is the only record of when somebody muted or archived a conversation —
-- and every sibling table in the schema carries the same pair.
--
-- Existing rows take `now()`. That is a backfill, not a fact: nothing recorded
-- when they last changed, because nothing could. From this migration onward
-- the value is true.
-- =============================================================================

alter table public.conversation_state
  add column if not exists updated_at timestamptz not null default now();

comment on column public.conversation_state.updated_at is
  'Stamped by trg_conversation_state_touch. Added by 0397 — the trigger was '
  'attached in 0111 without it, so every UPDATE on this table raised '
  '"record \"new\" has no field \"updated_at\"" (see 0375 for why it stayed hidden).';

-- Re-asserted rather than assumed: the trigger is the whole reason the column
-- exists, and a future `create table` copied from 0111 must not lose it again.
drop trigger if exists trg_conversation_state_touch on public.conversation_state;
create trigger trg_conversation_state_touch before update on public.conversation_state
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- Self-verification — an UPDATE must now survive.
--
-- Proved against a real row rather than by reading the catalogue, because the
-- catalogue was already consistent with the bug: the trigger existed, the
-- function existed, and the pair was still broken.
-- -----------------------------------------------------------------------------
do $$
declare
  v_conversation uuid;
  v_profile      uuid;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'conversation_state'
       and column_name = 'updated_at'
  ) then
    raise exception '0397: conversation_state.updated_at was not added';
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_conversation_state_touch' and not tgisinternal
  ) then
    raise exception '0397: trg_conversation_state_touch is missing';
  end if;

  select conversation_id, profile_id into v_conversation, v_profile
    from public.conversation_state limit 1;

  if v_conversation is not null then
    -- A no-op write: same value in, same value out, and the trigger fires.
    update public.conversation_state
       set last_read_at = last_read_at
     where conversation_id = v_conversation and profile_id = v_profile;
  end if;
end $$;

notify pgrst, 'reload schema';

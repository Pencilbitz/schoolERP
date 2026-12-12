-- =============================================================================
-- 0653 — a notice can be edited or taken down on the day it went up
--
-- ── The ask ─────────────────────────────────────────────────────────────────
-- "show like insta and twitter … show send history for what they send, and
--  edit within the same day and delete within the same day"
--
-- A notice is a post, and a post's author can fix a typo or take it down —
-- but only while it is fresh. After the day it went up, families have read it
-- and acted on it, so it stays as it was.
--
-- ── The rule ──────────────────────────────────────────────────────────────
-- For a notice that is UP (`channel = 'notice'`, `status = 'sent'`):
--   * its author may change the title and body, on the school day it was put
--     up (Asia/Kolkata — the same clock the boards date notices by);
--   * its author may delete it on that same day;
--   * an administrator may still delete it at any time — 0306's override,
--     kept for the reason it was made: `created_by` is `on delete set null`,
--     and a notice from somebody who has left would otherwise be permanent.
-- Drafts and other campaigns are untouched by this migration.
--
-- ── "Edited" ──────────────────────────────────────────────────────────────
-- `communications.edited_at`, stamped by `edit_my_notice`, so the feed can say
-- "Edited" the way a post does. Null for anything never edited after it went up.
-- =============================================================================

begin;

alter table public.communications
  add column if not exists edited_at timestamptz;

comment on column public.communications.edited_at is
  'When a published notice was last edited by its author (0653). Null if never.';

/* -------------------------------------------------------------------------- */
/* 1. "Today", on the school's clock                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.notice_is_same_day(p_sent_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_sent_at is not null
     and (p_sent_at at time zone 'Asia/Kolkata')::date
       = (now() at time zone 'Asia/Kolkata')::date
$$;

grant execute on function public.notice_is_same_day(timestamptz) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Delete: a published notice only on its own day (admins excepted)        */
/* -------------------------------------------------------------------------- */

drop policy if exists communications_delete on public.communications;
create policy communications_delete on public.communications
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('communication', true))
    and (
      (select public.is_school_admin())
      or (
        created_by = (select auth.uid())
        and (
          -- Anything that is not a published notice: 0306's rule, unchanged.
          not (channel = 'notice' and status = 'sent')
          -- A published notice: the day it went up, and no later.
          or public.notice_is_same_day(sent_at)
        )
      )
    )
  );

/* -------------------------------------------------------------------------- */
/* 3. Edit: the author's own notice, on its own day                           */
/* -------------------------------------------------------------------------- */

/**
 * Change the words of a notice that is up. Title and body only — who it is
 * for and when it went up are facts about what was published, not wording.
 *
 * Security definer because a sent campaign is otherwise not editable at all,
 * and this is the one narrow way it is: the author, the same day, the words.
 */
create or replace function public.edit_my_notice(p_id uuid, p_title text, p_body text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   public.communications%rowtype;
  v_title text := btrim(coalesce(p_title, ''));
  v_body  text := btrim(coalesce(p_body, ''));
  v_now   timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  select * into v_row
    from public.communications c
   where c.id = p_id
     and c.school_id = public.current_school_id();

  if not found then
    raise exception 'That notice no longer exists.' using errcode = 'P0002';
  end if;
  if v_row.channel <> 'notice' or v_row.status <> 'sent' then
    raise exception 'Only a notice that is up can be edited here.' using errcode = '22023';
  end if;
  if v_row.created_by is distinct from auth.uid() then
    raise exception 'Only the person who put up this notice can edit it.' using errcode = '42501';
  end if;
  if not public.can_access('communication', true) then
    raise exception 'You do not have permission to edit notices.' using errcode = '42501';
  end if;
  if not public.notice_is_same_day(v_row.sent_at) then
    raise exception 'A notice can only be edited on the day it was put up.' using errcode = '42501';
  end if;
  if v_title = '' or v_body = '' then
    raise exception 'A notice needs a title and some text.' using errcode = '22023';
  end if;
  if length(v_title) > 200 then
    raise exception 'The title is too long (200 characters at most).' using errcode = '22023';
  end if;

  update public.communications
     set title = v_title,
         body = v_body,
         edited_at = v_now
   where id = p_id;

  return v_now;
end
$$;

revoke all on function public.edit_my_notice(uuid, text, text) from public, anon;
grant execute on function public.edit_my_notice(uuid, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not public.notice_is_same_day(now()) then
    raise exception '0653: now() is not today';
  end if;
  if public.notice_is_same_day(now() - interval '2 days') then
    raise exception '0653: two days ago counted as today';
  end if;
  if public.notice_is_same_day(null) then
    raise exception '0653: an unsent notice counted as today';
  end if;
  if has_function_privilege('anon', 'public.edit_my_notice(uuid, text, text)', 'EXECUTE') then
    raise exception '0653: anon may edit a notice';
  end if;
  if not exists (select 1 from pg_policies
                  where tablename = 'communications' and policyname = 'communications_delete'
                    and qual like '%notice_is_same_day%') then
    raise exception '0653: the delete policy does not carry the same-day rule';
  end if;
  raise notice '0653 ok — a notice is edited or taken down only on the day it went up';
end $$;

commit;

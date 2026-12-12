-- =============================================================================
-- 0651 — a notice is liked, and says how many have seen it
--
-- ── The ask ─────────────────────────────────────────────────────────────────
-- "notice board: only in app and web, no email or SMS … show in notice and
--  send in app and web as push … see detail like a feed post, with likes and
--  views"
--
-- The board already reaches nobody through a gateway (0117, and the composer
-- refuses to tick notice beside SMS/email/WhatsApp). What it lacked was the
-- feed half: a reader could not react to a post, and nobody but the office
-- could see that anybody else had read it.
--
-- ── Views are the read receipts, not a second counter ─────────────────────
-- `communication_reads` already holds one row per person per notice, written
-- the first time they open it. That IS "views", counted as people rather than
-- page loads, so this migration adds no view table — only a way for a READER
-- to see the count, which RLS on `communication_reads` (own rows only) stops
-- them doing today.
--
-- ── Likes are a row, like reads ─────────────────────────────────────────────
-- Same shape as `communication_reads`: one row per (notice, person), so a like
-- is idempotent, an unlike is a delete, and "who liked it" stays answerable.
--
-- ── Who may like or see the counts ─────────────────────────────────────────
-- Exactly who may read the notice: `notice_open_to_me` below. A parent or
-- student through 0117's `notice_visible_to_me`; staff for notices addressed
-- to 'all' or 'staff' (0592's rule for the staff inbox); and the office
-- through its `communication` grant.
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. Whether the caller may read this notice                                 */
/* -------------------------------------------------------------------------- */

create or replace function public.notice_open_to_me(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.communications c
     where c.id = p_id
       and c.school_id = (select public.current_school_id())
       and c.channel = 'notice'
       and c.status = 'sent'
       and (
         -- A family: 0117/0319's own predicate, unchanged.
         public.notice_visible_to_me(c.channel, c.status, c.audience, c.class_id, c.section_id)
         -- A member of staff: what 0592 files in the staff inbox.
         or (
           c.audience in ('all', 'staff')
           and exists (
             select 1 from public.staff s
              where s.profile_id = (select auth.uid())
                and s.school_id = c.school_id
           )
         )
         -- The office that put it up.
         or public.can_access('communication', false)
       )
  )
$$;

revoke all on function public.notice_open_to_me(uuid) from public, anon;
grant execute on function public.notice_open_to_me(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Likes                                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.communication_likes (
  communication_id uuid not null references public.communications(id) on delete cascade,
  profile_id       uuid not null references public.profiles(id) on delete cascade,
  school_id        uuid not null references public.schools(id) on delete cascade,
  liked_at         timestamptz not null default now(),
  primary key (communication_id, profile_id)
);

create index if not exists idx_communication_likes_school
  on public.communication_likes (school_id, communication_id);

alter table public.communication_likes enable row level security;

-- Your own likes, or everybody's if you run Communication. Writes go through
-- `toggle_notice_like`, which checks the notice is one you can read; the
-- direct policies are the same "only your own row" rule as 0117's reads.
drop policy if exists communication_likes_select on public.communication_likes;
create policy communication_likes_select on public.communication_likes
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (profile_id = (select auth.uid()) or (select public.can_access('communication', false)))
  );

drop policy if exists communication_likes_insert on public.communication_likes;
create policy communication_likes_insert on public.communication_likes
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and profile_id = (select auth.uid())
    and (select public.notice_open_to_me(communication_id))
  );

drop policy if exists communication_likes_delete on public.communication_likes;
create policy communication_likes_delete on public.communication_likes
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and profile_id = (select auth.uid())
  );

/* -------------------------------------------------------------------------- */
/* 3. Like / unlike                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Flip the caller's like on a notice and answer with where it now stands.
 * One round trip for the web and the phone alike, and no race between a read
 * of "do I like it" and the write that follows.
 */
create or replace function public.toggle_notice_like(p_id uuid)
returns table (liked boolean, like_count int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid := public.current_school_id();
  v_liked  boolean;
begin
  if v_uid is null or v_school is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;
  if not public.notice_open_to_me(p_id) then
    raise exception 'Notice not found' using errcode = '42501';
  end if;

  delete from public.communication_likes l
   where l.communication_id = p_id and l.profile_id = v_uid;

  if found then
    v_liked := false;
  else
    insert into public.communication_likes (communication_id, profile_id, school_id)
    values (p_id, v_uid, v_school)
    on conflict do nothing;
    v_liked := true;
  end if;

  return query
  select v_liked,
         (select count(*) from public.communication_likes l
           where l.communication_id = p_id)::int;
end
$$;

revoke all on function public.toggle_notice_like(uuid) from public, anon;
grant execute on function public.toggle_notice_like(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The counts a reader sees under a post                                   */
/* -------------------------------------------------------------------------- */

/**
 * Views, likes and "did I like it" for a page of notices.
 *
 * Notices the caller may not read are silently left out rather than raising,
 * so a board can ask for every id it is showing without first proving each.
 */
create or replace function public.notice_engagement(p_ids uuid[])
returns table (communication_id uuid, view_count int, like_count int, liked_by_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id,
         (select count(*) from public.communication_reads r
           where r.communication_id = c.id)::int,
         (select count(*) from public.communication_likes l
           where l.communication_id = c.id)::int,
         exists (select 1 from public.communication_likes l
                  where l.communication_id = c.id and l.profile_id = (select auth.uid()))
    from public.communications c
   where c.id = any (coalesce(p_ids, '{}'::uuid[]))
     and public.notice_open_to_me(c.id)
   limit 500
$$;

revoke all on function public.notice_engagement(uuid[]) from public, anon;
grant execute on function public.notice_engagement(uuid[]) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
begin
  if to_regclass('public.communication_likes') is null then
    raise exception '0651: communication_likes was not created';
  end if;
  if has_function_privilege('anon', 'public.toggle_notice_like(uuid)', 'EXECUTE') then
    raise exception '0651: anon may toggle a like';
  end if;
  if has_function_privilege('anon', 'public.notice_engagement(uuid[])', 'EXECUTE') then
    raise exception '0651: anon may read engagement';
  end if;
  -- An empty page plans and runs.
  perform count(*) from public.notice_engagement(array[]::uuid[]);
  raise notice '0651 ok — notices can be liked, and readers see views and likes';
end $$;

commit;

-- =============================================================================
-- 0608 — a notice hands over the file it carries
--
-- ── The dead end ────────────────────────────────────────────────────────────
-- The composer's paperclip is not gated on the channel: a campaign saved as
-- `channel = 'notice'` can carry up to five files, and they are stored on
-- `communications.attachments` as `[{path,name,size,type}]` (0150).
--
-- `portal_notice_board` (0450, 0451) returns `id, title, body, audience,
-- sent_at` and nothing else. So the Annual Day circular a school posted as a
-- PDF is on nobody's board: the read path drops the column before any screen
-- could render it, which is why neither the portal nor the phone shows an
-- attachment on a live notice.
--
-- ── Why the paths are safe to hand back ─────────────────────────────────────
-- A path is not a file. `communication-attachments` is a PRIVATE bucket and
-- 0150's select policy is `(storage.foldername(objects.name))[1] =
-- current_school_id()::text` — so the bytes still need a session standing in
-- that school, and a parent of that school already satisfies it. Nothing here
-- widens who may read an object; it tells the board that an object exists.
--
-- Returned verbatim as the stored jsonb rather than as a path array, so a
-- screen can draw the file NAME and size the office typed instead of a uuid,
-- and so the shape matches what every other reader of that column already
-- parses.
--
-- ── Why this is a drop and not a replace ────────────────────────────────────
-- A changed RETURNS TABLE is a changed signature as far as `create or replace`
-- is concerned, and it refuses. A drop resets the ACL to Supabase's defaults,
-- which hand `anon` EXECUTE on a definer read (0545) — and this function takes
-- its school as an ARGUMENT, so an anon-reachable copy of it would be every
-- school's notice board readable by the anon key. The revoke and the grant are
-- therefore re-stated below and asserted at the bottom. The argument list is
-- unchanged, so the one caller still compiles.
--
-- ── What this does NOT do ───────────────────────────────────────────────────
-- Draw anything. `cachedNoticeBoard` → `NoticeItem` on the web, and the
-- phone's own `Portal.notices()` select, both have to carry the field and both
-- are outside this file. This is the half that cannot be written anywhere else.
-- =============================================================================

begin;

drop function if exists public.portal_notice_board(uuid, uuid, uuid, integer);

create function public.portal_notice_board(
  p_school  uuid,
  p_class   uuid default null,
  p_section uuid default null,
  p_limit   integer default 50
) returns table (
  id          uuid,
  title       text,
  body        text,
  audience    text,
  sent_at     timestamptz,
  -- 0608. `[{"path":"<school>/<uuid>.pdf","name":"Fee circular.pdf","size":
  -- 12345,"type":"application/pdf"}]`, exactly as 0150 stores it. '[]' for a
  -- notice with no files, never null — the column is `not null default '[]'`
  -- and a reader should not have to tell the two apart.
  attachments jsonb
)
language sql
stable
security definer
set search_path to ''
as $$
  with reader as (
    -- The class this reader is in: the one given, or the one their section
    -- belongs to. Resolved once here rather than once per candidate row.
    select coalesce(
             p_class,
             (select s.class_id from public.sections s where s.id = p_section)
           ) as class_id
  )
  select c.id, c.title, c.body, c.audience, c.sent_at,
         coalesce(c.attachments, '[]'::jsonb)
    from public.communications c
   cross join reader r
   where c.school_id = p_school
     -- A draft is not a notice yet, and a push campaign is not a board item.
     -- Verbatim from `notice_visible_to_me`.
     and c.channel = 'notice'
     and c.status  = 'sent'
     and case c.audience
           when 'all'      then true
           when 'students' then true
           when 'parents'  then true
           -- Staff notices are for staff. Neither a pupil nor a parent is one.
           when 'staff'    then false
           when 'class'    then c.class_id = r.class_id
                                and (c.section_id is null or c.section_id = p_section)
           else false
         end
   order by c.sent_at desc nulls last
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

comment on function public.portal_notice_board(uuid, uuid, uuid, integer) is
  'The portal notice board for one class, with no reference to any viewer. '
  'Shareable per (school, class, section) — which is what makes it cacheable. '
  'The class may be given, or worked out from the section (0451). Carries the '
  'campaign''s attachment manifest, which the board dropped until 0608.';

/*
  The service role and nobody else — 0450's reasoning, unchanged and now load
  bearing twice over, because the drop above handed the default ACL back.

  It is SECURITY DEFINER and takes its school from the caller, so an
  `authenticated` grant would let any signed-in parent read any school's board
  by passing a different uuid: the `p_school` hole 0287 closed on the fee RPCs.
  The only caller is `features/communication/portal-notices-cache.ts`, which
  takes its ids from a session it has already verified.
*/
revoke all on function public.portal_notice_board(uuid, uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.portal_notice_board(uuid, uuid, uuid, integer)
  to service_role;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * This block runs as the OWNER, so it proves the DDL and the ACL and makes no
 * claim about who may call what: the function has no authorisation rule of its
 * own — it is revoked from everybody who could be signed in, which is the
 * whole of its defence, and THAT is checkable here and is checked.
 */
do $$
declare
  v_oid oid;
begin
  v_oid := to_regprocedure('public.portal_notice_board(uuid, uuid, uuid, integer)');
  if v_oid is null then
    raise exception '0608: portal_notice_board did not survive the drop';
  end if;

  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0608: portal_notice_board must stay security definer and stable';
  end if;

  -- The specific danger of a drop+create: the ACL comes back as Supabase's
  -- default, which is EXECUTE to PUBLIC — and this function takes its school
  -- as an argument.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0608: dropping portal_notice_board restored anon execute';
  end if;
  if has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0608: portal_notice_board is executable by any signed-in caller';
  end if;
  if not has_function_privilege('service_role', v_oid, 'EXECUTE') then
    raise exception '0608: service_role cannot execute portal_notice_board';
  end if;

  -- And that the widening the drop was for actually happened.
  if pg_get_functiondef(v_oid) not like '%attachments%' then
    raise exception '0608: portal_notice_board does not return attachments';
  end if;

  -- A board read still answers. Any school id will do: what is being asserted
  -- is that the body plans and runs, not that this tenant has notices.
  perform count(*) from public.portal_notice_board(
    coalesce((select s.id from public.schools s limit 1), gen_random_uuid()),
    null, null, 1);

  raise notice '0608 ok — the board carries the campaign''s attachment manifest';
end $$;

commit;

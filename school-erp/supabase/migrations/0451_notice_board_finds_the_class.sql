-- 0451 — the notice board can work out the class from the section.
--
-- ── The round trip this removes ───────────────────────────────────────────
-- 0450 takes the class and the section. A PARENT session carries both
-- (`PortalChild`), but a STUDENT session carries only `section_id` — so the
-- student portal would have had to look the class up first, on every request,
-- exactly as `(student)/my/calendar/page.tsx` still does.
--
-- That is one indexed row, and it is also one more sequential round trip on the
-- critical path of a page this session exists to make cheaper. A section belongs
-- to exactly one class, so the answer is already in the database and there is no
-- reason to fetch it into Node and hand it straight back.
--
-- ── Why `coalesce` and not "always resolve it" ────────────────────────────
-- Because the parent portal already has the class and passing it keeps the
-- cache key explicit. Resolving unconditionally would also mean a parent whose
-- child has a class but no section — which happens, and is a real state — got
-- a null where they had a value.

begin;

create or replace function public.portal_notice_board(
  p_school  uuid,
  p_class   uuid default null,
  p_section uuid default null,
  p_limit   integer default 50
) returns table (
  id       uuid,
  title    text,
  body     text,
  audience text,
  sent_at  timestamptz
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
  select c.id, c.title, c.body, c.audience, c.sent_at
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
  'The class may be given, or worked out from the section (0451).';

revoke all on function public.portal_notice_board(uuid, uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.portal_notice_board(uuid, uuid, uuid, integer)
  to service_role;

commit;

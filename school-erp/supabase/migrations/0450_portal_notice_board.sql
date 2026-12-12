-- 0450 — the notice board as a question about a CLASS, not about a family.
--
-- ── Why this function exists at all ────────────────────────────────────────
-- SCALE-PLAN SESSION Q, continued. The portal's notice board is read on every
-- visit by every family, through `createClient()` under the viewer's own JWT,
-- and `notice_visible_to_me` (0117) decides what comes back. That makes it an
-- RLS read, and an RLS read is the one thing that may never be cached: the
-- first family's rows would be served to everybody else inside the window.
--
-- But look at what the rule actually depends on:
--
--     when 'all'      then true
--     when 'students' then true
--     when 'parents'  then true
--     when 'staff'    then false
--     when 'class'    then s.class_id = p_class_id
--                          and (p_section_id is null or s.section_id = p_section_id)
--
-- The only thing about the VIEWER that reaches that expression is their child's
-- class and section. Two parents whose children sit in the same room see an
-- identical board — byte for byte. So the board is shareable per
-- (school, class, section), and the personal half of the page is the read
-- receipts, which stay per-request and are one cheap indexed query.
--
-- ── Why the rule is not re-implemented in TypeScript ──────────────────────
-- Because it is a security boundary, and a copy of a security boundary is a
-- second place for it to be wrong. The cached reader calls this; this applies
-- the same predicate the policy applies, in the same language, in the same
-- file-sized distance from it. When somebody adds an audience — 'teachers', a
-- house, a bus route — they will change `notice_visible_to_me` and this, and
-- both are SQL sitting next to each other.
--
-- ── Why it takes the class instead of finding it ──────────────────────────
-- Because the caller is a cache. `unstable_cache` keys on the arguments, so the
-- class and section have to BE arguments for two classes to get two entries.
-- The caller resolving them from a verified session — and the cached function
-- being unexported — is what stops anybody asking for a class that is not
-- theirs. That is the shape Next documents for authenticated caching, and G30
-- enforces it.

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
  select c.id, c.title, c.body, c.audience, c.sent_at
    from public.communications c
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
           when 'class'    then c.class_id = p_class
                                and (c.section_id is null or c.section_id = p_section)
           else false
         end
   order by c.sent_at desc nulls last
   limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

comment on function public.portal_notice_board(uuid, uuid, uuid, integer) is
  'The portal notice board for one class, with no reference to any viewer. '
  'Shareable per (school, class, section) — which is what makes it cacheable.';

-- ---------------------------------------------------------------------------
-- Who may call it
-- ---------------------------------------------------------------------------
--
-- The service role and nobody else. It is SECURITY DEFINER and takes its school
-- from the caller, so an `authenticated` grant would let any signed-in parent
-- read any school's board by passing a different uuid — the `p_school` hole
-- 0287 closed on the fee RPCs and that every module since has had to be checked
-- for. The only caller is `features/communication/portal-notices-cache.ts`,
-- which takes its ids from a session it has already verified.
--
-- Families keep reading the board through RLS exactly as before; what changed
-- is that ONE reader — a cache with no viewer — asks a different way.
revoke all on function public.portal_notice_board(uuid, uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.portal_notice_board(uuid, uuid, uuid, integer)
  to service_role;

commit;

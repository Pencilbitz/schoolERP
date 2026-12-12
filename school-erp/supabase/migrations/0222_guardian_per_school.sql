-- =============================================================================
-- 0222 — a parent may have children at more than one school.
--
-- ── The wall ───────────────────────────────────────────────────────────────
-- 0133 wrote:
--
--     create unique index idx_guardians_profile
--       on public.guardians (profile_id) where profile_id is not null;
--
-- Unqualified by school. That was right for the model it was written in — a
-- profile carried ONE school_id, so a guardian row for the same person at a
-- second school could not have been reached anyway. It is wrong for the model
-- 0195 and 0197 built: a person now holds a membership per school, and "mother
-- at Greenwood, mother at Oakridge" is the case parent memberships exist for.
--
-- With the index as it stood, the SECOND school to give that mother a portal
-- login got a 23505 on an index whose name means nothing to anybody reading the
-- error, and the only way past it was a second account with a second password —
-- exactly the outcome memberships were added to stop.
--
-- ── The shape it becomes ───────────────────────────────────────────────────
-- One guardian row per (school, person). Still unique, still partial — the
-- normal state is `profile_id is null`, because most guardian records never get
-- a login and NULLs must not collide with each other.
--
-- ── Why no reader has to change ────────────────────────────────────────────
-- `getParentPortalSession` asks `guardians.profile_id = auth.uid()` through the
-- user's own client and takes `maybeSingle()`. RLS on `guardians` is scoped to
-- `current_school_id()`, so that query was always reading one school's rows —
-- it just happened to be guaranteed one row by an index that meant something
-- stronger than the query needed. It is still guaranteed one row, now by an
-- index that means exactly what the query means.
-- =============================================================================

drop index if exists public.idx_guardians_profile;

create unique index if not exists idx_guardians_profile
  on public.guardians (school_id, profile_id) where profile_id is not null;

comment on index public.idx_guardians_profile is
  'One guardian row per person PER SCHOOL (0222). A parent with children at two '
  'schools holds two rows and one login — see 0197.';

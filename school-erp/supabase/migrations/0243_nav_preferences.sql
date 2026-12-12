-- =============================================================================
-- 0243 — the menu follows the person, not the browser.
--
-- Three people use this product in three different postures. The office
-- administrator lives in one module all morning and wants its pages one click
-- away — the side rail. The principal walks between screens and wants the
-- content full width with the menu out of the way until asked — the dock. The
-- front-desk clerk uses six of eighteen modules and wants them as big tiles
-- under headings rather than as a column of glyphs to aim at — the grid.
--
-- Until now the menu had one shape, and the only thing anybody could change
-- about it was whether it was collapsed (`erp_sidebar`).
--
-- ── Why a column rather than a cookie ──────────────────────────────────────
-- The dashboard's widget arrangement is a cookie, and `lib/dashboard-layout.ts`
-- argues the case well: a view preference is worth nothing to anybody but the
-- person who set it, and it is not worth a round trip. That argument does not
-- reach this one.
--
--   * This is the menu on EVERY screen in the product, not one dashboard's
--     furniture. Choosing what is in it and what order it comes in is an
--     afternoon's work, not a shrug.
--   * A school office is shared machines. The same registrar uses the front
--     desk computer in the morning and their own laptop after lunch, and a
--     preference held per browser is lost on every move — which is exactly the
--     "why did my menu change?" ticket a preference exists to prevent.
--
-- And it is free to read. `getSession()` already selects the whole `profiles`
-- row once per request and hands it to the dashboard layout as
-- `session.profile`. A column on that row is read from a row already in hand:
-- no second query, no second await, and the first paint is correct because the
-- value arrived with the session rather than after it.
--
-- ── Why jsonb and not four columns ────────────────────────────────────────
-- Nothing joins on this, nothing aggregates it, nothing filters by it, and no
-- report will ever group schools by menu shape. It is one opaque blob read by
-- one module (`lib/navigation-prefs.ts`) and written by one action. Four
-- columns — mode, hidden[], order[], groups — would be four migrations the next
-- time the editor learns a trick, for a value the database never looks inside.
--
-- ── This grants nothing, and that is enforced in code ─────────────────────
-- `profiles_update` (0001) already lets a person write their own row, so this
-- column is user-controlled input by design. `resolveNav()` therefore only ever
-- reorders, hides and regroups a list it is handed — the list the layout has
-- already filtered through `canView`. An href written in here that the caller
-- has no grant for names nothing: it is not in the list to be reordered, so it
-- does not appear. The column can make a menu odd. It cannot make it wrong.
-- =============================================================================

alter table public.profiles
  add column if not exists nav_prefs jsonb;

-- The shape is validated properly in `parseNavPrefs()`, field by field, because
-- a preference row that has gone strange should hand somebody the default menu
-- rather than fail their next write. This constraint only rules out the one
-- case that is not a preference at all — a bare array, string or number where
-- an object belongs — so the parser is never handed something it has to guess
-- the intent of.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'profiles_nav_prefs_is_object'
  ) then
    alter table public.profiles
      add constraint profiles_nav_prefs_is_object
      check (nav_prefs is null or jsonb_typeof(nav_prefs) = 'object');
  end if;
end $$;

comment on column public.profiles.nav_prefs is
  'Per-person menu preference: { mode, hidden[], order[], groups{} }. Read by '
  'lib/navigation-prefs.ts. Null means the shipped arrangement. User-writable '
  'by design — it can only reorder/hide/regroup a list already filtered by '
  'canView, so it grants nothing.';

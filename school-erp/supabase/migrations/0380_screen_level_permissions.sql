/*
 * Screen-level permissions — every destination in the menu, controllable.
 *
 * ── The gap ───────────────────────────────────────────────────────────────
 * A grant is one row per MODULE. `fees` opens eighteen screens: the counter,
 * the reports, the structures, the receipt designer, the gateway. A school that
 * wants a clerk to take money at the counter and never to re-price a class had
 * one option, which was to withhold `fees` entirely — and then the clerk cannot
 * take money either. The reference ERP the customer came from has a switch per
 * screen, and that is the request this answers.
 *
 * ── Why a DENY-list and not a grant-list ──────────────────────────────────
 * The obvious shape is a row per (role, screen) meaning "may open". It is the
 * wrong one here for two reasons.
 *
 * Every existing role would need its rows backfilled on the day this ships, for
 * every screen its modules already open — roughly 450 screens against however
 * many roles a tenant has — and any screen the backfill missed, or any screen
 * added by a later release, would silently go dark for everybody. A deny-list
 * is empty on day one and therefore changes nothing: this migration cannot take
 * access away from anybody, which is the only safe way to put a new gate in
 * front of every route in the application.
 *
 * And it keeps ONE meaning per layer. The module grant still decides whether
 * this role may reach the module and its data; a denial subtracts one screen
 * from what that grant opened. Nothing here can grant what the module did not.
 *
 * ── What this does NOT do ─────────────────────────────────────────────────
 * It gates the ROUTE, not the rows. `can_access()` and the 1,361 RLS policies
 * still answer on the module's page key, so a role denied `/fees/structures`
 * cannot open that screen and its data is still readable by anything else the
 * `fees` grant opens. This is navigation control — which is exactly what the
 * screens being enumerated are — and the module grant remains the data
 * boundary. Say so on screen; do not let it be mistaken for row security.
 *
 * ── Where it is enforced ──────────────────────────────────────────────────
 * In the middleware, off `my_session_gate()` — the one call it already makes on
 * every request (0377). The reduction below happens in SQL so that the answer
 * the middleware matches against is already resolved across every role the
 * caller holds; see the comment on the `denied_screens` key.
 */

create table if not exists public.role_screen_denials (
  school_id  uuid not null references public.schools(id) on delete cascade,
  role_id    uuid not null references public.roles(id) on delete cascade,
  /*
   * The module grant this denial subtracts from.
   *
   * Carried rather than derived because the reduction below has to ask "does
   * this role hold the grant this screen belongs to" — a role that does not
   * hold `fees` at all must not be counted as one that has denied a fee screen,
   * or a user holding two roles would lose a screen the other role opens.
   */
  page_key   text not null,
  /*
   * The destination, exactly as the menu declares it in `MODULE_SECTIONS` /
   * `PRIMARY_NAV`, with any query string stripped. A denial covers the path and
   * everything under it: denying `/fees/structures` also refuses
   * `/fees/structures/<class>/<category>`, because a screen and its detail view
   * are one destination to the person being refused.
   */
  href       text not null,
  created_at timestamptz not null default now(),
  primary key (role_id, href)
);

comment on table public.role_screen_denials is
  'One screen subtracted from what a role''s module grant opened. Absent = allowed. See 0380 — a deny-list so that shipping it takes nothing away from anybody.';

create index if not exists idx_role_screen_denials_school
  on public.role_screen_denials (school_id, page_key);

/*
 * Administered by whoever administers roles, and by nobody else. `roles` is the
 * page key the roles editor itself runs on, so the screen that sets these is
 * the screen that may set these.
 */
select public.apply_tenant_rls('role_screen_denials', 'roles');

/*
 * The middleware's gate, now also answering "may this browser open this path".
 *
 * ── Why the reduction is here and not in TypeScript ───────────────────────
 * Because the answer depends on rows the middleware cannot see. Since 0195 a
 * membership may carry several roles and `can_access()` honours all of them, so
 * grants are OR-ed: an Accountant who also teaches does not lose fee editing to
 * the Teacher row that says false. A screen denial has to follow the same rule
 * or it would be a back door — deny the screen on one role and it vanishes for
 * everybody holding that role in combination with any other.
 *
 * So a screen is denied only when EVERY role the caller holds that grants the
 * screen's module also denies the screen. Written as: there is no held role
 * which grants the page and has no denial for this href.
 *
 * The middleware then does prefix matching on the short list this returns. That
 * half is pure string work with no rows behind it, so it is testable without a
 * database and is checked by `npm run ci:screens`.
 *
 * Composition rule of 0376 and 0377 still holds: this CALLS
 * `my_session_context()` and `my_active_roles()` rather than restating them.
 */
create or replace function public.my_session_gate()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object(
    -- Exactly the three columns the middleware selected: it routes on `role`,
    -- decides /setup on `school_id`, and signs out on `is_active`.
    'profile', (
      select jsonb_build_object('role', p.role, 'school_id', p.school_id, 'is_active', p.is_active)
        from public.profiles p
       where p.id = (select auth.uid())
    ),
    -- Where this BROWSER is standing (0343). `is_pinned` false is what triggers
    -- the adoption write, which the middleware still fires and does not await.
    'context', (select to_jsonb(c) from public.my_session_context() c),
    -- The screens this caller may NOT open, already reduced across every role
    -- they hold. Empty for every tenant until somebody unticks one, which is
    -- what makes 0380 a no-op on the day it ships.
    -- `can_do`/`can_access` both short-circuit true for a school admin, and this
    -- reduction has to agree with them or it contradicts the thing it gates. It
    -- would also be unrecoverable: an admin carries no `role_permissions` rows,
    -- so `not exists (...)` below matches EVERY denial in the school — including
    -- the one on /settings/roles, which is the screen you would go to to undo it.
    'denied_screens', case when (select public.is_school_admin()) then '[]'::jsonb else coalesce(
      (
        select jsonb_agg(distinct d.href)
          from public.role_screen_denials d
         where d.school_id = (select public.current_school_id())
           and not exists (
             select 1
               from public.my_active_roles() r
               join public.role_permissions rp
                 on rp.role_id = r.role_id
                and rp.page_key = d.page_key
                and rp.can_view
              where not exists (
                select 1
                  from public.role_screen_denials x
                 where x.role_id = r.role_id
                   and x.href = d.href
              )
           )
      ),
      '[]'::jsonb
    ) end
  )
  where (select auth.uid()) is not null
$function$;

comment on function public.my_session_gate() is
  'The middleware gate in one call: the profile columns it routes on, session identity, and the screens this caller may not open. Composes my_session_context() and my_active_roles(). See 0377 for why query count on this path matters, and 0380 for the deny-list.';

revoke all on function public.my_session_gate() from public;
grant execute on function public.my_session_gate() to authenticated;

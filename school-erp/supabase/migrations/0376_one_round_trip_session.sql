/*
 * The session a page needs, in ONE round trip.
 *
 * ── The cost this exists to remove ─────────────────────────────────────────
 * `getSession()` asked the database four times in sequence, and every page in
 * the application waits for it:
 *
 *   WAVE 1  auth.getClaims()                                     (local, free)
 *   WAVE 2  profiles + schools embed  ||  my_session_context()
 *   WAVE 3  my_active_roles()                 <- needs WAVE 2's school
 *   WAVE 4  role_permissions  ||  iam_my_permissions()   <- needs WAVE 3's ids
 *
 * Each wave is a network round trip to PostgREST. Measured from a laptop beside
 * the Mumbai database that is 374ms; measured inside `pg_stat_statements` the
 * six queries themselves cost 1.7ms, 2.1ms, 4.8ms, 2.9ms and 2.8ms. So ~98% of
 * the wait was distance, not work — and it was being paid 500+ times a minute
 * on the only code path every single screen shares.
 *
 * Composing the same four helpers inside one `stable` function collapses the
 * four waves to one. Nothing about WHAT is asked changes: this calls
 * `my_session_context()`, `my_active_roles()` and `iam_my_permissions()`
 * verbatim, so their rules stay in one place and cannot drift from this copy.
 *
 * ── Why it is safe to be `security definer` ────────────────────────────────
 * ADR-0287's hole was definer functions that took a `p_school` argument and
 * answered about whichever school they were handed. This takes NO arguments.
 * Every branch keys off `auth.uid()` and `active_school_id()`, so the only
 * session it can describe is the caller's own — there is nothing to tamper
 * with. It is definer only because the helpers it composes already are.
 *
 * ── One deliberate correction ──────────────────────────────────────────────
 * `role_permissions_select` admits a row when `role_id = current_role_id()`,
 * or when the caller holds the `roles` grant. A user holding SEVERAL roles who
 * cannot administer roles therefore saw the grants of ONE of them — while
 * `can_access()` in the database honours all of them. The application already
 * intended the union (it selected `.in('role_id', roleIds)` and OR-ed the rows
 * together); RLS quietly trimmed the list first. Reading the table from inside
 * a definer function delivers the union the caller already holds, which is
 * what the database itself enforces. The scope is still narrowed to the active
 * school and to roles this user actually has.
 */

create or replace function public.my_page_session()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with ctx as (
    select school_id, role, role_id, is_pinned
      from public.my_session_context()
  ),
  held as (
    select role_id, role_name from public.my_active_roles()
  ),
  -- The profile's own pointer counts as a held role: `getSession` has always
  -- seeded `roleIds` with it, and a membership that carries no extra roles
  -- would otherwise resolve to no grants at all.
  role_ids as (
    select distinct rid
      from (
        select (select role_id from ctx) as rid
        union all
        select role_id from held
      ) q
     where rid is not null
  ),
  -- Grants UNION across roles; they never cancel. `bool_or` is the same OR
  -- that `can_access()` applies, so an Accountant who also teaches cannot
  -- LOSE fee editing to a Teacher row that says false.
  grants as (
    select rp.page_key,
           bool_or(rp.can_view)    as view,
           bool_or(rp.can_edit)    as edit,
           bool_or(rp.can_approve) as approve,
           bool_or(rp.can_export)  as export,
           bool_or(rp.can_print)   as print
      from public.role_permissions rp
     where rp.role_id in (select rid from role_ids)
       and rp.school_id = (select school_id from ctx)
     group by rp.page_key
  ),
  -- The year picker's list, carried here rather than fetched as a fifth wave.
  -- Same columns and same order as `getAcademicYear` asked for on its own.
  years as (
    select s.id, s.name, s.is_active, s.start_date, s.end_date
      from public.academic_sessions s
     where s.school_id = (select school_id from ctx)
     order by s.start_date desc nulls last
  )
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = (select auth.uid())),
    -- The ACTIVE school, not the profile's. They differ for exactly the case
    -- session identity exists to support — one account standing in two schools
    -- at once — and resolving it here costs nothing, where the extra round trip
    -- it used to cost was paid on every page that diverged.
    'school',  (select to_jsonb(s) from public.schools s where s.id = (select school_id from ctx)),
    'context', (select to_jsonb(c) from ctx c),
    'role_names', coalesce(
      (select jsonb_agg(distinct h.role_name) from held h where h.role_name is not null),
      '[]'::jsonb),
    'role_ids', coalesce((select jsonb_agg(rid) from role_ids), '[]'::jsonb),
    'grants', coalesce((select jsonb_object_agg(g.page_key, to_jsonb(g) - 'page_key') from grants g), '{}'::jsonb),
    'iam', public.iam_my_permissions(),
    'years', coalesce((select jsonb_agg(to_jsonb(y)) from years y), '[]'::jsonb)
  )
  -- No session, no answer. `getSession` reads `null` here as "signed out" and
  -- `requireSession` sends that to /login, which is the existing contract.
  where (select auth.uid()) is not null
$function$;

comment on function public.my_page_session() is
  'Everything getSession() needs, in one round trip: profile, active school, session identity, held roles, unioned page grants, compiled IAM permissions and the academic year list. Composes my_session_context(), my_active_roles() and iam_my_permissions() so their rules stay in one place.';

revoke all on function public.my_page_session() from public;
grant execute on function public.my_page_session() to authenticated;

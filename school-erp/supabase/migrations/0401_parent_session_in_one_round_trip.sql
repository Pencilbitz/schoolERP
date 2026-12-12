/*
 * The parent portal's session, in ONE round trip.
 *
 * ── The cost this exists to remove ─────────────────────────────────────────
 * 0376 collapsed the STAFF session's four sequential waves into `my_page_session()`.
 * The portal was never brought along, and it asks the database three times in
 * sequence before a family's page renders a single thing:
 *
 *   WAVE 1  auth.getClaims()                                     (local, free)
 *   WAVE 2  profiles
 *   WAVE 3  guardians || my_children() || role_permissions   <- needs WAVE 2's role_id
 *
 * Each wave is a network round trip to PostgREST, and every screen in the
 * portal waits for all of them. The queries themselves are trivial — the wait
 * is distance, exactly as it was for staff.
 *
 * Measured 2026-09-16 on a production build: a parent page cost 44 database
 * calls against a platform ceiling of ~220 PostgREST calls a second, and this
 * resolver is on the path of every one of them. Parents are also the larger
 * half of a school's traffic, so the portal pays this more often than the
 * dashboard pays 0376's.
 *
 * Composing the same four reads inside one `stable` function collapses three
 * waves to one. Nothing about WHAT is asked changes: `my_children()` is called
 * verbatim, so its rules — and the promotion/year semantics 0320 gave it — stay
 * in one place and cannot drift from a copy kept here.
 *
 * ── Why it is safe to be `security definer` ────────────────────────────────
 * ADR-0287's hole was definer functions that took a `p_school` argument and
 * answered about whichever school they were handed. This takes NO arguments.
 * Every branch keys off `auth.uid()` and `current_school_id()`, so the only
 * session it can describe is the caller's own — there is nothing to tamper
 * with. It is definer only because `my_children()` already is, and because
 * `role_permissions_select` admits only `current_role_id()`'s rows to a caller
 * without the `roles` grant — which a parent never holds.
 *
 * ── It answers for admins too, on purpose ──────────────────────────────────
 * `getParentPortalSession()` admits an admin previewing the portal as well as a
 * family. That branch turns on `profile.role`, which this returns untouched, so
 * the decision stays in the application where the preview's empty states live.
 * The children list is simply empty for an admin, because
 * `iam.guardian_student_ids()` is.
 */

create or replace function public.my_parent_session()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  with me as (
    select p.school_id, p.is_active, p.role, p.role_id, p.full_name
      from public.profiles p
     where p.id = (select auth.uid())
  ),
  guardian as (
    select g.id, g.full_name, g.phone, g.email
      from public.guardians g
     where g.profile_id = (select auth.uid())
       and g.is_active
     limit 1
  ),
  children as (
    select * from public.my_children()
  ),
  /*
   * The family's own grants.
   *
   * Read from inside the definer rather than through RLS for the same reason
   * 0376 gives: a login holding more than one role saw the grants of ONE of
   * them, while `can_access()` in the database honours all. A portal login
   * holds one role today, so this is the union of one — written as a union so
   * that it stays correct if that ever stops being true.
   */
  grants as (
    select rp.page_key,
           bool_or(rp.can_view)  as can_view,
           bool_or(rp.can_edit)  as can_edit,
           bool_or(rp.can_print) as can_print
      from public.role_permissions rp
     where rp.role_id = (select role_id from me)
     group by rp.page_key
  )
  select jsonb_build_object(
    'profile', (select to_jsonb(me.*) from me),
    'guardian', (select to_jsonb(guardian.*) from guardian),
    'children', coalesce((select jsonb_agg(to_jsonb(children.*)) from children), '[]'::jsonb),
    'grants', coalesce((select jsonb_agg(to_jsonb(grants.*)) from grants), '[]'::jsonb)
  );
$function$;

comment on function public.my_parent_session() is
  'Everything getParentPortalSession() needs — profile, guardian, children and '
  'grants — in one round trip, so the portal stops paying three sequential '
  'waves on every page. Takes no arguments and keys off auth.uid(), so it is '
  'not ADR-0287''s p_school hole. Read through @/lib/auth/parent-session.';

grant execute on function public.my_parent_session() to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* The function must be callable and must return the four keys the resolver    */
/* destructures. Called with no JWT it describes nobody, which is the correct  */
/* answer and still proves the shape.                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  result jsonb;
begin
  select public.my_parent_session() into result;

  if result is null then
    raise exception 'my_parent_session() returned NULL rather than an object';
  end if;

  if not (result ? 'profile' and result ? 'guardian'
          and result ? 'children' and result ? 'grants') then
    raise exception 'my_parent_session() is missing a key: %', result;
  end if;

  if jsonb_typeof(result -> 'children') <> 'array'
     or jsonb_typeof(result -> 'grants') <> 'array' then
    raise exception 'children and grants must be arrays, got % and %',
      jsonb_typeof(result -> 'children'), jsonb_typeof(result -> 'grants');
  end if;
end $$;

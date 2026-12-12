/*
 * The middleware's gate, in one question instead of two.
 *
 * ── Why this is the hottest path in the application ────────────────────────
 * `middleware.ts` matches every request that is not a static asset, so it runs
 * on the document, on the RSC payload behind every `<Link>`, and on every
 * prefetch the router fires while somebody hovers the sidebar. Counted in
 * `pg_stat_statements` on 2026-09-12: `my_session_context()` had 29,953 calls
 * against 9,815 for the profile read inside `getSession()` — about three
 * middleware passes for every page actually rendered.
 *
 * The two reads it makes were already issued together, so this buys no round
 * trip — and a round trip is the only thing worth real money here. What it buys
 * is half the QUERIES and half the PostgREST connections on the path that runs
 * most often, which is worth having on an instance with this little headroom:
 * `shared_buffers` is 224MB, `work_mem` 2.1MB, `max_parallel_workers` 2, the
 * pooler allows 60 connections, and 1,361 RLS policies mean every statement
 * costs CPU per row.
 *
 * Modest by design. The large win is 0376's, which removes four SEQUENTIAL
 * waves; this removes a second query from a wave that stays one wave either
 * way. Do not mistake it for a licence to serialise parallel work — composing
 * the dashboard's eight concurrent aggregates the same way measured WORSE
 * (351ms parallel against 507ms composed) and was reverted. See
 * docs/architecture/14-performance.md §14.15.
 *
 * Same composition rule as 0376: this CALLS `my_session_context()` rather than
 * restating it, and takes no arguments, so it can only ever describe the
 * caller's own session.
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
    'context', (select to_jsonb(c) from public.my_session_context() c)
  )
  where (select auth.uid()) is not null
$function$;

comment on function public.my_session_gate() is
  'The middleware gate in one call: the profile columns it routes on, plus session identity. Composes my_session_context(). See 0377 — the middleware runs ~3x per rendered page, so query count on this path matters more than anything else.';

revoke all on function public.my_session_gate() from public;
grant execute on function public.my_session_gate() to authenticated;

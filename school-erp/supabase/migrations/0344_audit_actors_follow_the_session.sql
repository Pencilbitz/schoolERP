-- =============================================================================
-- 0344 — the actor on an audit row, and one permission check, follow the session.
--
-- 0343 moved the active identity into `session_identity` and re-sourced every
-- function RLS goes through. These are the stragglers it did not reach: six
-- functions still opened the profile row directly with
--
--     select * into v_actor from public.profiles where id = auth.uid();
--
-- Two of the six only ever read `v_actor.id` and `v_actor.full_name`
-- (`log_activity`, `log_chat_activity`). Those are properties of the ACCOUNT and
-- are right either way, so they are left alone.
--
-- The other four read something that is a property of the SESSION:
--
--   log_audit                        `v_actor.role` -> the audit row's actor_role
--   record_fee_due_date_change       same
--   apply_fee_category_reallocation  same
--   save_chat_settings               `v_role in ('admin','super_admin')` — a CHECK
--
-- The last one is the one that matters. It is an authorisation decision taken on
-- the account's role, so with one login open twice it answers about the wrong
-- browser in both directions: the parent-portal session inherits the admin's
-- yes, and the admin's session is refused because the other tab is a parent.
-- The other three are quieter and still wrong — an action taken as an
-- administrator recorded against whatever role the other machine last opened,
-- which is a bad thing for the one table a school uses to prove who did what.
--
-- ── Why this migration patches rather than restates ────────────────────────
-- `apply_fee_category_reallocation` is ~350 lines and `log_audit` not much
-- shorter. Pasting them whole to change one line each is how a body silently
-- reverts to an older revision — the diff would be unreadable and the mistake
-- invisible. So each definition is read from the catalogue and the one line is
-- replaced in place, which cannot drift from whatever is actually installed.
--
-- Every replacement is asserted. A body that no longer contains the expected
-- line raises rather than passing quietly, because the failure mode this is
-- avoiding is exactly "the patch matched nothing and nobody noticed".
-- =============================================================================

do $migration$
declare
  v_fn      text;
  v_src     text;
  v_patched text;
  v_needle  constant text := 'select * into v_actor from public.profiles where id = auth.uid();';
  /*
    Appended, not substituted for the select: the row is still wanted for `id`
    and `full_name`. Only the field that belongs to the session is overwritten.
  */
  v_fix     constant text := v_needle || E'\n  -- 0343: the role is the SESSION''s, not the account''s.'
                             || E'\n  v_actor.role := public.active_role();';
begin
  foreach v_fn in array array[
    'log_audit',
    'record_fee_due_date_change',
    'apply_fee_category_reallocation'
  ] loop
    /*
      `log_audit` is overloaded — a 9-argument convenience wrapper in front of
      the 10-argument body. Only the one declaring `v_actor` carries the line,
      and the wrapper is left untouched by the same test.
    */
    for v_src in
      select pg_get_functiondef(p.oid)
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = v_fn
    loop
      if position(v_needle in v_src) = 0 then
        continue;
      end if;

      v_patched := replace(v_src, v_needle, v_fix);

      if v_patched = v_src then
        raise exception '0344: % matched the actor read but the patch changed nothing', v_fn;
      end if;

      execute v_patched;
      raise notice '0344: patched %', v_fn;
    end loop;

    if not exists (
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = v_fn
         and pg_get_functiondef(p.oid) like '%v_actor.role := public.active_role();%'
    ) then
      raise exception '0344: % was not patched — its actor read has changed shape', v_fn;
    end if;
  end loop;
end $migration$;

/* -------------------------------------------------------------------------- */
/* The permission check.                                                      */
/*                                                                            */
/* Whole-line substitution rather than an override afterwards: `v_role` exists */
/* for this test alone, so there is nothing else on the row to preserve.       */
/* -------------------------------------------------------------------------- */

do $migration$
declare
  v_src    text;
  v_needle constant text := 'select role into v_role from public.profiles where id = auth.uid();';
  v_fix    constant text := '-- 0343: the role of THIS session, not of the account.'
                            || E'\n  v_role := public.active_role();';
begin
  select pg_get_functiondef(p.oid) into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_chat_settings';

  if v_src is null then
    raise exception '0344: save_chat_settings is missing';
  end if;

  if position(v_needle in v_src) = 0 then
    raise exception '0344: save_chat_settings no longer reads the role the expected way';
  end if;

  execute replace(v_src, v_needle, v_fix);
  raise notice '0344: patched save_chat_settings';
end $migration$;

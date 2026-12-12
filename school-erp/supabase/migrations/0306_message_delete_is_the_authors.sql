-- =============================================================================
-- 0306 — A CAMPAIGN IS DELETED BY THE PERSON WHO WROTE IT, OR BY AN ADMIN.
--
-- ── What was wrong ────────────────────────────────────────────────────────
-- `apply_tenant_rls('communications', 'communication')` gives DELETE to anyone
-- holding `communication.edit`. That is the right rule for a table of records
-- the school owns collectively, and the wrong one here: a campaign is something
-- a NAMED colleague wrote and sent under their own name, and the list is
-- already narrowed by author for everybody except admins and approvers (see
-- the page's `seesEveryone`). So a clerk could not see a colleague's campaign,
-- and could delete it by id.
--
-- ── Why the DB and not just the button ────────────────────────────────────
-- The screens stop offering Delete on somebody else's message in the same
-- change. A hidden button is a suggestion; this is the rule. `deleteCommunication`
-- checks it a third time so the refusal arrives as a sentence rather than as
-- "0 rows deleted", which every PostgREST delete reports as success.
--
-- ── Why an admin keeps the override ───────────────────────────────────────
-- `created_by` is `on delete set null`. A campaign written by somebody who has
-- since left the school has no author at all, and a rule with no exception
-- would make those rows permanent.
-- =============================================================================

drop policy if exists communications_delete on public.communications;
create policy communications_delete on public.communications
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('communication', true))
    and (
      created_by = (select auth.uid())
      or (select public.is_school_admin())
    )
  );

comment on column public.communications.created_by is
  'Who wrote it. Since 0306 this is also who may delete it — with an admin '
  'override, because the column is `on delete set null` and an authorless '
  'campaign would otherwise be undeletable.';

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* Structural only. The rule is an RLS policy, and RLS does not apply to the   */
/* migration runner — a `set role` probe here would need a real JWT with a     */
/* school claim, which this connection has no way to mint. What CAN be checked */
/* is that the policy exists, that it is the one written above, and that no    */
/* broader delete policy was left behind beside it.                           */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_count int;
  v_using text;
begin
  select count(*) into v_count
    from pg_policies
   where schemaname = 'public' and tablename = 'communications' and cmd = 'DELETE';

  if v_count <> 1 then
    raise exception '0306: expected exactly one delete policy on communications, found %', v_count;
  end if;

  select qual into v_using
    from pg_policies
   where schemaname = 'public' and tablename = 'communications' and cmd = 'DELETE';

  if v_using not like '%created_by%' or v_using not like '%is_school_admin%' then
    raise exception '0306: the delete policy does not test authorship: %', v_using;
  end if;

  raise notice '0306: verified — only the author or an admin may delete a campaign';
end $$;

notify pgrst, 'reload schema';

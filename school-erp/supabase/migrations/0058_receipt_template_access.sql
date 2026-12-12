-- =============================================================================
-- 0058 — A FEE RECEIPT TEMPLATE ANSWERS TO `fees`, NOT `admission_forms`.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- 0007 created one table for three kinds of document and locked all of it
-- behind one permission:
--
--     select public.apply_tenant_rls('document_templates', 'admission_forms');
--
-- That was right when the table held admission forms. It grew `kind = 'letter'`
-- and then `kind = 'receipt'`, and the policy never moved. The consequence for
-- a bursar — the Accountant role in this project's own seed, which grants
-- `fees` and has no `admission_forms` row at all — is that
-- `/settings/fee-receipt-templates` is not merely read-only. It is EMPTY: the
-- select policy filters every row away, so the gallery shows "No fee receipt
-- templates" to somebody looking at a school with several, the Add Template
-- wizard writes a row the author cannot then see, and every save is refused by
-- the database rather than by anything that could explain itself.
--
-- Invisible to an admin, who holds every page. Total for everybody else.
--
-- ── The rule ───────────────────────────────────────────────────────────────
--     admission forms and letters -> admission_forms   (unchanged)
--     receipts                    -> admission_forms OR fees
--
-- `admission_forms` keeps working on receipts because that is the grant
-- schools have already handed the people who design documents today; taking it
-- away to tidy the model would revoke access from whoever holds it now. This
-- migration only ever ADDS a way in.
--
-- The application-side gate in src/features/templates/actions.ts (PAGE_FOR_KIND)
-- was wrong in exactly the same way and is fixed alongside this. Both halves
-- are needed: the app gate produces the readable refusal, the policy below is
-- what actually decides.
--
-- ── Note for later migrations ──────────────────────────────────────────────
-- These four policies per table are hand-written and DO NOT come from
-- `apply_tenant_rls`, which takes a single page key and cannot express an OR.
-- Calling `apply_tenant_rls` on any of these three tables again will silently
-- revert this migration and empty the receipt gallery for fees-only staff.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Which kind a template is, readable from a policy on its child tables.
--
-- `security definer` so the lookup does not itself depend on being allowed to
-- read the parent — a policy that needs a row to decide whether you may see a
-- row is how recursion and half-visible mappings start. Scoped to the caller's
-- own school so it cannot be used to ask what exists in anybody else's.
-- -----------------------------------------------------------------------------
create or replace function public.document_template_kind(p_template_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select t.kind
    from public.document_templates t
   where t.id = p_template_id
     and t.school_id = (select public.current_school_id())
$$;

revoke all on function public.document_template_kind(uuid) from public, anon;
grant execute on function public.document_template_kind(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- document_templates
-- -----------------------------------------------------------------------------
drop policy if exists document_templates_select on public.document_templates;
create policy document_templates_select on public.document_templates
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', false))
      or (kind = 'receipt' and (select public.can_access('fees', false)))
    )
  );

drop policy if exists document_templates_insert on public.document_templates;
create policy document_templates_insert on public.document_templates
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (kind = 'receipt' and (select public.can_access('fees', true)))
    )
  );

-- USING decides which rows may be changed; WITH CHECK decides what they may
-- become. Both name the kind, so `fees` alone cannot relabel an admission form
-- as a receipt to reach it, nor turn a receipt into an admission form.
drop policy if exists document_templates_update on public.document_templates;
create policy document_templates_update on public.document_templates
  for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (kind = 'receipt' and (select public.can_access('fees', true)))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (kind = 'receipt' and (select public.can_access('fees', true)))
    )
  );

drop policy if exists document_templates_delete on public.document_templates;
create policy document_templates_delete on public.document_templates
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (kind = 'receipt' and (select public.can_access('fees', true)))
    )
  );

-- -----------------------------------------------------------------------------
-- document_template_classes — the mapping the ⋮ menu's "Modify Mapping" writes.
--
-- Read is granted on the same terms as the parent it points at. Write asks for
-- edit, as before.
-- -----------------------------------------------------------------------------
drop policy if exists document_template_classes_select on public.document_template_classes;
create policy document_template_classes_select on public.document_template_classes
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', false))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', false))
      )
    )
  );

drop policy if exists document_template_classes_insert on public.document_template_classes;
create policy document_template_classes_insert on public.document_template_classes
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

drop policy if exists document_template_classes_update on public.document_template_classes;
create policy document_template_classes_update on public.document_template_classes
  for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

-- The mapping dialog replaces the whole set: delete every row, insert the ticked
-- ones. Without this the delete silently removes nothing and the insert then
-- collides on the primary key, so a bursar's first mapping change fails with a
-- duplicate-key error naming a table they have never heard of.
drop policy if exists document_template_classes_delete on public.document_template_classes;
create policy document_template_classes_delete on public.document_template_classes
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

-- -----------------------------------------------------------------------------
-- document_template_versions — every save snapshots the previous design here.
--
-- If this one is missed, the gallery and the designer work for a bursar right
-- up to the moment they press Save, which writes the snapshot first.
-- -----------------------------------------------------------------------------
drop policy if exists document_template_versions_select on public.document_template_versions;
create policy document_template_versions_select on public.document_template_versions
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', false))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', false))
      )
    )
  );

drop policy if exists document_template_versions_insert on public.document_template_versions;
create policy document_template_versions_insert on public.document_template_versions
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

drop policy if exists document_template_versions_update on public.document_template_versions;
create policy document_template_versions_update on public.document_template_versions
  for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

drop policy if exists document_template_versions_delete on public.document_template_versions;
create policy document_template_versions_delete on public.document_template_versions
  for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('admission_forms', true))
      or (
        public.document_template_kind(template_id) = 'receipt'
        and (select public.can_access('fees', true))
      )
    )
  );

-- -----------------------------------------------------------------------------
-- Self-verification.
--
-- Deliberately narrow. A do-block runs as the migration OWNER, for whom RLS is
-- not enforced at all, so it CANNOT tell you whether a bursar can now see a
-- receipt template — see docs and the 0027–0029 episode. What it can prove is
-- that the twelve policies exist and that each one's expression mentions
-- `fees`, which is what a later `apply_tenant_rls` call would quietly undo.
--
-- Whether the bursar can actually read and write is proven from OUTSIDE, over
-- HTTP, signed in as accounts@demo.school. That is the only test that has the
-- request role in the path.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_count   int;
begin
  select string_agg(t.tbl || '.' || c.cmd, ', ')
    into v_missing
    from (values
            ('document_templates'),
            ('document_template_classes'),
            ('document_template_versions')
         ) as t(tbl),
         (values ('select'), ('insert'), ('update'), ('delete')) as c(cmd)
   where not exists (
     select 1
       from pg_policies p
      where p.schemaname = 'public'
        and p.tablename  = t.tbl
        and p.policyname = t.tbl || '_' || c.cmd
        and coalesce(p.qual, '') || coalesce(p.with_check, '') like '%fees%'
   );

  if v_missing is not null then
    raise exception '0058: policies missing or not fees-aware: %', v_missing;
  end if;

  select count(*) into v_count
    from pg_policies
   where schemaname = 'public'
     and tablename in ('document_templates', 'document_template_classes',
                       'document_template_versions');

  if v_count <> 12 then
    raise exception '0058: expected 12 policies across the three tables, found %', v_count;
  end if;
end $$;

notify pgrst, 'reload schema';

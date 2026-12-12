-- =============================================================================
-- 0242 — template variables are a school-setup screen, not an admission one.
--
-- `template_merge_fields` holds the placeholders EVERY design in this ERP can
-- print: the school's name and address, the academic session, a student's
-- class, a receipt's amount, a staff member's employee code. Eleven galleries
-- read them — letters, receipts, challans, transfer certificates, staff
-- letters, report cards, ID cards, admission forms.
--
-- Since 0007 the table has been protected by `admission_forms`, because the
-- admission form designer was the first screen to need it. That has three
-- consequences a school actually hits:
--
--   * The person who sets a school up — School setup, numbering, custom fields,
--     form fields — cannot see the variable list, so "what can I print on our
--     letterhead" is a question they must ask somebody with an admissions
--     grant.
--   * A fees clerk designing a receipt, or a head of department designing an
--     experience certificate, is offered tokens they cannot look up.
--   * And the page moved into School Setup on the settings hub, where every
--     other cross-module screen lives — a card that opens a screen the server
--     then refuses is worse than a card in the wrong group.
--
-- ── What this changes, and what it does not ────────────────────────────────
-- The four policies are rebuilt against `settings`, which is the grant that
-- already governs the other school-wide configuration tables — custom field
-- definitions (0003), their placements (0034), field groups (0039). Nothing
-- about the ROWS changes: same table, same tenant scoping, same data.
--
-- This is a widening, and worth naming as one. Anybody who can configure this
-- school can now read and edit the variable list. That is the same trust
-- already placed in them by Custom Fields, which decides what the forms ASK,
-- and by Document Numbering, which decides what every register COUNTS — both
-- larger powers than renaming a token. Nobody LOSES access: a role holding
-- admission_forms in this product also holds settings.
-- =============================================================================

-- The IAM scope map is what `apply_tenant_rls` actually reads for a generated
-- table — the page key handed to it is only used for the legacy shape. Moving
-- the row is therefore the real change; rebuilding the policies afterwards is
-- what makes it take effect. `settings.school` is the resource the other
-- school-wide configuration tables already sit under.
update iam.scope_map
   set resource_path = 'settings.school'
 where table_name = 'template_merge_fields';

select public.apply_tenant_rls('template_merge_fields', 'settings');

comment on table public.template_merge_fields is
  'The {{token}} palette every design may print from, and what each token '
  'resolves to at print time. School-wide configuration, governed by the '
  'settings grant since 0242 — it was admission_forms only because the '
  'admission designer happened to need it first.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
--
-- Asserts the RULE rather than the four policy bodies: every policy on this
-- table now names `settings` and none still names `admission_forms`. Written
-- against the rendered policy text because that is the thing a reader of the
-- database would check, and because `apply_tenant_rls` produces two shapes
-- depending on whether the table is in `iam.scope_map`.
do $$
declare
  v_stale int;
  v_total int;
begin
  select count(*) into v_total
    from pg_policy where polrelid = 'public.template_merge_fields'::regclass;

  if v_total <> 4 then
    raise exception '0242: expected four policies on template_merge_fields, found %', v_total;
  end if;

  select count(*) into v_stale
    from pg_policy p
   where p.polrelid = 'public.template_merge_fields'::regclass
     and (coalesce(pg_get_expr(p.polqual, p.polrelid), '')
          || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) like '%admission_forms%';

  if v_stale > 0 then
    raise exception '0242: % policies still gate the variable list on admission_forms', v_stale;
  end if;

  select count(*) into v_stale
    from pg_policy p
   where p.polrelid = 'public.template_merge_fields'::regclass
     and (coalesce(pg_get_expr(p.polqual, p.polrelid), '')
          || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) not like '%settings%';

  if v_stale > 0 then
    raise exception '0242: % policies do not name the settings grant', v_stale;
  end if;

  raise notice '0242: the variable list is governed by school setup';
end $$;

notify pgrst, 'reload schema';

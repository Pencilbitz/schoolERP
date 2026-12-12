-- =============================================================================
-- 0149 — THE THREE TABLES THAT NEVER LEARNED THE NEW ENGINE.
--
-- G6 has been failing on `document_templates`, `document_template_classes` and
-- `document_template_versions` since 0132: "carry a scope decision but answer to
-- the legacy engine alone".
--
-- ── Why 0132 wrote them by hand, and was right to ─────────────────────────
-- `apply_tenant_rls(table, page_key)` takes ONE page key. These three need two,
-- chosen per row: an admission form answers to `admission_forms`, a fee receipt
-- design answers to `fees`, and which one a row is depends on its `kind`. The
-- generator cannot say that, so 0132 wrote the policies itself — correctly, and
-- with `is_fee_document()` as the single copy of which kinds the fee module
-- owns.
--
-- ── What it left out ──────────────────────────────────────────────────────
-- Every policy the generator writes has two arms and a switch:
--
--     (not rls_enabled() and can_access(page, …))          -- legacy engine
--  or (rls_enabled()     and iam.can(resource, …) and …)   -- new engine
--
-- `iam.rls_enabled()` is a per-school rollout flag, false until a row says
-- otherwise. 0132's policies have no switch at all — they ask `can_access()`
-- and nothing else. So the day a school flips that flag, every other table in
-- the product starts answering to `iam.can()` and these three carry on asking
-- the old engine. Nothing breaks loudly. A role granted through
-- `iam.role_grants` and not through `role_permissions` is simply refused its
-- report card designs, on a screen that shows an empty list.
--
-- That is the exact divergence G5 and G6 exist to prevent, and it is why the
-- answer here is to give the hand-written policies the switch rather than to
-- mark the tables exempt. An exemption would have made the guard quiet and the
-- product wrong.
--
-- ── What is NOT changed ───────────────────────────────────────────────────
-- Who may see what. Both arms carry the same two-page-key rule, and neither is
-- narrowed: `iam_scope_ungenerated()` reports all three as `narrowable = false`
-- — they hold no class, section, branch, department or owner column — so there
-- is no scope predicate to add and none is invented.
-- =============================================================================

do $$
declare
  v_table     text;
  v_cmd       text;
  v_name      text;
  v_kind_expr text;
  v_forms     text;
  v_fees      text;
  v_expr      text;
  v_legacy_action text;
  v_new_action    text;
begin
  ---------------------------------------------------------------------------
  -- The resource paths are looked up, not spelled out. A path typed here that
  -- does not exist would make `iam.can()` answer false for everybody the
  -- moment a school enabled the new engine — the same silent refusal this
  -- migration exists to remove.
  ---------------------------------------------------------------------------
  select r.path into v_forms from iam.resources r where r.legacy_page_key = 'admission_forms';
  select r.path into v_fees  from iam.resources r where r.legacy_page_key = 'fees';

  if v_forms is null or v_fees is null then
    raise exception
      '0149: no iam.resources row for admission_forms (%) or fees (%)', v_forms, v_fees;
  end if;

  foreach v_table in array array[
    'document_templates', 'document_template_classes', 'document_template_versions'
  ] loop
    -- The parent names its own `kind`; the children have to look theirs up.
    -- Unchanged from 0132, which is the point: this migration adds an arm, it
    -- does not restate who may read a receipt design.
    v_kind_expr := case
      when v_table = 'document_templates' then 'kind'
      else 'public.document_template_kind(template_id)'
    end;

    foreach v_cmd in array array['select', 'insert', 'update', 'delete'] loop
      v_name := v_table || '_' || v_cmd;

      -- Read asks for view; everything else asks for edit. `iam.can()` names
      -- the act rather than a boolean, so the two vocabularies are mapped here
      -- once instead of at four call sites.
      v_legacy_action := case when v_cmd = 'select' then 'false' else 'true' end;
      v_new_action    := case v_cmd
                           when 'select' then 'view'
                           when 'insert' then 'create'
                           when 'update' then 'edit'
                           else 'delete'
                         end;

      v_expr := format(
        'school_id = (select public.current_school_id())
         and (
           (
             not (select iam.rls_enabled())
             and (
               (select public.can_access(''admission_forms'', %s))
               or (public.is_fee_document(%s) and (select public.can_access(''fees'', %s)))
             )
           )
           or (
             (select iam.rls_enabled())
             and (
               (select iam.can(%L, %L))
               or (public.is_fee_document(%s) and (select iam.can(%L, %L)))
             )
           )
         )',
        v_legacy_action, v_kind_expr, v_legacy_action,
        v_forms, v_new_action, v_kind_expr, v_fees, v_new_action);

      execute format('drop policy if exists %I on public.%I', v_name, v_table);

      if v_cmd = 'select' then
        execute format('create policy %I on public.%I for select to authenticated using (%s)',
                       v_name, v_table, v_expr);
      elsif v_cmd = 'insert' then
        execute format('create policy %I on public.%I for insert to authenticated with check (%s)',
                       v_name, v_table, v_expr);
      elsif v_cmd = 'update' then
        execute format(
          'create policy %I on public.%I for update to authenticated using (%s) with check (%s)',
          v_name, v_table, v_expr, v_expr);
      else
        execute format('create policy %I on public.%I for delete to authenticated using (%s)',
                       v_name, v_table, v_expr);
      end if;
    end loop;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_left int;
  v_table text;
begin
  ---------------------------------------------------------------------------
  -- The guard's own question, asked here so the migration cannot claim to have
  -- fixed something G6 would still report.
  ---------------------------------------------------------------------------
  select count(*) into v_left from public.iam_scope_ungenerated();
  if v_left <> 0 then
    raise exception
      '0149: % table(s) still answer to the legacy engine alone', v_left;
  end if;

  ---------------------------------------------------------------------------
  -- Both arms present on every one of the twelve policies, and the fee rule
  -- still carried on both. A policy that gained the switch but dropped the
  -- second page key would pass the count above while locking the fee module
  -- out of its own receipt designs.
  ---------------------------------------------------------------------------
  foreach v_table in array array[
    'document_templates', 'document_template_classes', 'document_template_versions'
  ] loop
    if (select count(*) from pg_policies p
         where p.schemaname = 'public' and p.tablename = v_table
           and coalesce(p.qual, p.with_check) like '%rls_enabled%'
           and coalesce(p.qual, p.with_check) like '%is_fee_document%'
           and coalesce(p.qual, p.with_check) like '%iam.can%') <> 4 then
      raise exception
        '0149: % does not carry four dual-engine policies that still know about fees', v_table;
    end if;
  end loop;

  raise notice '0149: verified - twelve policies, both engines, fee rule intact on both arms';
end $$;

notify pgrst, 'reload schema';

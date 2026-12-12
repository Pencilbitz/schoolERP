-- =============================================================================
-- 0061 — PAID FEE AND FEE DUE CERTIFICATES.
--
-- Two more documents a school prints from fee data, on the same machinery as
-- the receipt: a `document_templates` row, a class mapping, a version history,
-- a designer, and the repeating `{{line_…}}` row that 0059's siblings added.
--
--   Paid Fee Certificate — what a family paid this session, receipt by receipt.
--     Asked for every year around January, because it is what a parent files
--     with an income tax return. Today a school answers it by photocopying a
--     receipt book.
--
--   Fee Due Certificate — what is still outstanding, head by head. Handed over
--     at the counter, attached to a reminder, and asked for by the school
--     itself when a transfer certificate is being considered.
--
-- ── Why the permission list is a function ──────────────────────────────────
-- 0058 taught the policies on `document_templates` and its two child tables
-- that `kind = 'receipt'` is reachable by `fees` as well as by
-- `admission_forms`. Two more fee documents means that condition appears in
-- twelve places, and a thirteenth kind (a bank challan) would have to find all
-- twelve again. `is_fee_document` is the one place the list lives.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The kinds themselves.
--
-- `drop constraint` then `add`, because a check constraint cannot be widened in
-- place. Named explicitly rather than left to Postgres's generated name, which
-- 0007 did leave to it — hence the lookup below rather than a bare drop.
-- -----------------------------------------------------------------------------
do $$
declare
  v_name text;
begin
  select con.conname into v_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
   where nsp.nspname = 'public'
     and rel.relname = 'document_templates'
     and con.contype = 'c'
     and pg_get_constraintdef(con.oid) ilike '%kind%'
   limit 1;

  if v_name is not null then
    execute format('alter table public.document_templates drop constraint %I', v_name);
  end if;
end $$;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt', 'fee_paid_certificate', 'fee_due_certificate'));

-- -----------------------------------------------------------------------------
-- Which kinds the fee module owns.
--
-- `immutable` so it can be used in a policy without costing a call per row.
-- -----------------------------------------------------------------------------
create or replace function public.is_fee_document(p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind in ('receipt', 'fee_paid_certificate', 'fee_due_certificate')
$$;

revoke all on function public.is_fee_document(text) from public, anon;
grant execute on function public.is_fee_document(text) to authenticated;

-- -----------------------------------------------------------------------------
-- The twelve policies, restated against the function.
--
-- Identical to 0058 in every other respect: `admission_forms` still reaches
-- everything, a fee document is additionally reachable by `fees`, and the kind
-- is checked on BOTH sides of the UPDATE policy so `fees` alone cannot relabel
-- an admission form into something it may edit.
-- -----------------------------------------------------------------------------
do $$
declare
  v_table  text;
  v_child  boolean;
  v_kind   text;
  v_read   text;
  v_write  text;
begin
  foreach v_table in array array[
    'document_templates', 'document_template_classes', 'document_template_versions'
  ] loop
    v_child := v_table <> 'document_templates';
    v_kind  := case when v_child
                    then 'public.document_template_kind(template_id)'
                    else 'kind' end;

    v_read := format(
      'school_id = (select public.current_school_id())
       and ((select public.can_access(''admission_forms'', false))
            or (public.is_fee_document(%s) and (select public.can_access(''fees'', false))))',
      v_kind);

    v_write := format(
      'school_id = (select public.current_school_id())
       and ((select public.can_access(''admission_forms'', true))
            or (public.is_fee_document(%s) and (select public.can_access(''fees'', true))))',
      v_kind);

    execute format('drop policy if exists %I on public.%I', v_table || '_select', v_table);
    execute format('create policy %I on public.%I for select to authenticated using (%s)',
                   v_table || '_select', v_table, v_read);

    execute format('drop policy if exists %I on public.%I', v_table || '_insert', v_table);
    execute format('create policy %I on public.%I for insert to authenticated with check (%s)',
                   v_table || '_insert', v_table, v_write);

    execute format('drop policy if exists %I on public.%I', v_table || '_update', v_table);
    execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)',
                   v_table || '_update', v_table, v_write, v_write);

    execute format('drop policy if exists %I on public.%I', v_table || '_delete', v_table);
    execute format('create policy %I on public.%I for delete to authenticated using (%s)',
                   v_table || '_delete', v_table, v_write);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only.
--
-- `supabase db push` swallows the message a failing do-block raises and reports
-- a statement number, so a behavioural assertion here fails illegibly. What is
-- proven is that the twelve policies exist and mention the function; that a
-- bursar can actually read and write a certificate is proven from outside, over
-- HTTP, as accounts@demo.school.
-- -----------------------------------------------------------------------------
do $$
declare
  v_bad int;
begin
  if to_regprocedure('public.is_fee_document(text)') is null then
    raise exception '0061: is_fee_document was not created';
  end if;

  select count(*) into v_bad
    from (values
            ('document_templates'), ('document_template_classes'),
            ('document_template_versions')
         ) as t(tbl),
         (values ('select'), ('insert'), ('update'), ('delete')) as c(cmd)
   where not exists (
     select 1 from pg_policies p
      where p.schemaname = 'public'
        and p.tablename  = t.tbl
        and p.policyname = t.tbl || '_' || c.cmd
        and coalesce(p.qual, '') || coalesce(p.with_check, '') like '%is_fee_document%'
   );

  if v_bad > 0 then
    raise exception '0061: % policies are not fee-document aware', v_bad;
  end if;

  -- The widened constraint must actually accept the new kinds.
  if not exists (
    select 1 from pg_constraint
     where conname = 'document_templates_kind_check'
       and pg_get_constraintdef(oid) like '%fee_paid_certificate%'
       and pg_get_constraintdef(oid) like '%fee_due_certificate%'
  ) then
    raise exception '0061: the kind constraint does not admit the certificate kinds';
  end if;
end $$;

notify pgrst, 'reload schema';

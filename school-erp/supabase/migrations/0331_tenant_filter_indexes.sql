-- 0331_tenant_filter_indexes.sql
--
-- An index on the column every RLS policy filters by.
--
-- `apply_tenant_rls()` is the one door a tenant table goes through: it enables
-- row level security and writes the four policies. Every one of those policies
-- leads with `school_id = (select public.current_school_id())`, so school_id is
-- the first predicate of every read of every tenant table in the product.
--
-- It has never created an index on that column. 349 tables have been registered
-- through it; on 96 of them school_id appears in no index at all, so the
-- tenant filter -- the most-run predicate in the schema -- has only a sequential
-- scan available. It costs nothing today because this database is small; it is
-- the kind of thing that is discovered in production, on `attendance` and
-- `exam_marks`, at the point where they are the biggest tables a school owns.
--
-- Two parts, and the first is the one that matters: the function now creates
-- the index itself, so the gap cannot reopen on the next table anybody adds.
-- The backfill below is a one-off catching up the 96 that predate it.
--
-- The guard is "school_id is not already the LEADING column of some index", not
-- "no index mentions school_id". A table carrying (school_id, class_id) is
-- already served for this predicate; adding school_id alone beside it would be
-- dead weight on every insert.
--
-- ── Before running this on a database with real data ────────────────────────
-- These are plain CREATE INDEX statements inside a transaction, which is right
-- for a small database and wrong for a large one: each takes a lock that holds
-- writes off the table for the duration. Against a live tenant, run the backfill
-- as separate CREATE INDEX CONCURRENTLY statements OUTSIDE any transaction --
-- and note that `concurrently` cannot run inside one, so the begin/commit here
-- has to go with it. Deferred triggers will also refuse an index build on the
-- fee allocation tables; those need their triggers settled first.

begin;

-- ── 1. The door creates the index from now on ──────────────────────────────

CREATE OR REPLACE FUNCTION public.apply_tenant_rls(p_table text, p_page_key text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_resource text;
  v_scoped   boolean;
  v_self     text;
  v_self_or  text := '';
begin
  select m.resource_path, true, m.self_select_expr
    into v_resource, v_scoped, v_self
    from iam.scope_map m
   where m.table_name = p_table and m.generated;

  execute format('alter table public.%I enable row level security', p_table);

  -- Every policy this function writes leads with
  -- `school_id = (select public.current_school_id())`, which makes school_id
  -- the first predicate of every read of every tenant table. Registering a
  -- table for RLS without indexing that column is what left 96 of 349 tables
  -- sequential-scanning their own tenant filter until 0331.
  --
  -- Only when school_id is not already the LEADING column of some index: a
  -- table that has (school_id, <something>) is already served, and a second
  -- index on school_id alone would be dead weight on every write.
  if not exists (
    select 1
      from pg_catalog.pg_index i
      join pg_catalog.pg_attribute a
        on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
     where i.indrelid = format('public.%I', p_table)::regclass
       and a.attname  = 'school_id'
  ) then
    execute format(
      'create index if not exists %I on public.%I (school_id)',
      'idx_' || p_table || '_school_id', p_table);
  end if;

  if not coalesce(v_scoped, false) then
    ------------------------------------------------------------------------
    -- Legacy shape, byte-for-byte what 0001 produced. Still reached on a
    -- fresh deploy, where 0002-0015 call this before iam.scope_map exists.
    ------------------------------------------------------------------------
    execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, false)))',
      p_table || '_select', p_table, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_insert', p_table);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (school_id = (select public.current_school_id())
                     and (select public.can_access(%L, true)))',
      p_table || '_insert', p_table, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_update', p_table);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, true)))
         with check (school_id = (select public.current_school_id())
                     and (select public.can_access(%L, true)))',
      p_table || '_update', p_table, p_page_key, p_page_key);

    execute format('drop policy if exists %I on public.%I', p_table || '_delete', p_table);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (school_id = (select public.current_school_id())
                and (select public.can_access(%L, true)))',
      p_table || '_delete', p_table, p_page_key);

    return;
  end if;

  -- Ahead of both engines: if you cannot read the row that defines your own
  -- permissions, you cannot be authorised for anything.
  if v_self is not null then
    v_self_or := '(' || v_self || ') or ';
  end if;

  ------------------------------------------------------------------------
  -- Dual-path shape. The flag decides which engine answers.
  ------------------------------------------------------------------------
  execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated
       using (school_id = (select public.current_school_id())
              and (
                %s
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, false)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''view''))
                    and %s)))',
    p_table || '_select', p_table, v_self_or, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'view'));

  execute format('drop policy if exists %I on public.%I', p_table || '_insert', p_table);
  execute format(
    'create policy %I on public.%I for insert to authenticated
       with check (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''create''))
                    and %s)))',
    p_table || '_insert', p_table, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'create'));

  execute format('drop policy if exists %I on public.%I', p_table || '_update', p_table);
  execute format(
    'create policy %I on public.%I for update to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''edit''))
                    and %s)))
       with check (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''edit''))
                    and %s)))',
    p_table || '_update', p_table,
    p_page_key, v_resource, iam.scope_predicate(p_table, v_resource, 'edit'),
    p_page_key, v_resource, iam.scope_predicate(p_table, v_resource, 'edit'));

  execute format('drop policy if exists %I on public.%I', p_table || '_delete', p_table);
  execute format(
    'create policy %I on public.%I for delete to authenticated
       using (school_id = (select public.current_school_id())
              and (
                (not (select iam.rls_enabled())
                 and (select public.can_access(%L, true)))
                or ((select iam.rls_enabled())
                    and (select iam.can(%L, ''delete''))
                    and %s)))',
    p_table || '_delete', p_table, p_page_key, v_resource,
    iam.scope_predicate(p_table, v_resource, 'delete'));
end $function$
;

comment on function public.apply_tenant_rls(text, text) is
  'Enables RLS, writes the four tenant policies, and ensures school_id -- the '
  'column those policies filter by -- is indexed. See 0331.';

-- ── 2. Backfill: the 96 tables registered before the function did that ──

create index if not exists idx_admission_enquiry_documents_school_id on public.admission_enquiry_documents (school_id);
create index if not exists idx_admission_enquiry_history_school_id on public.admission_enquiry_history (school_id);
create index if not exists idx_admission_enquiry_siblings_school_id on public.admission_enquiry_siblings (school_id);
create index if not exists idx_admission_enquiry_staff_parents_school_id on public.admission_enquiry_staff_parents (school_id);
create index if not exists idx_admission_form_answers_school_id on public.admission_form_answers (school_id);
create index if not exists idx_admission_portal_sessions_school_id on public.admission_portal_sessions (school_id);
create index if not exists idx_application_fee_classes_school_id on public.application_fee_classes (school_id);
create index if not exists idx_application_fees_school_id on public.application_fees (school_id);
create index if not exists idx_biometric_device_connections_school_id on public.biometric_device_connections (school_id);
create index if not exists idx_class_subject_teachers_school_id on public.class_subject_teachers (school_id);
create index if not exists idx_class_subjects_school_id on public.class_subjects (school_id);
create index if not exists idx_communication_approval_events_school_id on public.communication_approval_events (school_id);
create index if not exists idx_designations_school_id on public.designations (school_id);
create index if not exists idx_discipline_counseling_access_logs_school_id on public.discipline_counseling_access_logs (school_id);
create index if not exists idx_discipline_incident_actions_school_id on public.discipline_incident_actions (school_id);
create index if not exists idx_discipline_incident_students_school_id on public.discipline_incident_students (school_id);
create index if not exists idx_document_batches_school_id on public.document_batches (school_id);
create index if not exists idx_document_template_application_fees_school_id on public.document_template_application_fees (school_id);
create index if not exists idx_document_template_classes_school_id on public.document_template_classes (school_id);
create index if not exists idx_document_template_heads_school_id on public.document_template_heads (school_id);
create index if not exists idx_document_template_versions_school_id on public.document_template_versions (school_id);
create index if not exists idx_exam_activities_school_id on public.exam_activities (school_id);
create index if not exists idx_exam_activity_marks_school_id on public.exam_activity_marks (school_id);
create index if not exists idx_exam_mark_batches_school_id on public.exam_mark_batches (school_id);
create index if not exists idx_exam_marks_school_id on public.exam_marks (school_id);
create index if not exists idx_exam_notifications_school_id on public.exam_notifications (school_id);
create index if not exists idx_exam_publications_school_id on public.exam_publications (school_id);
create index if not exists idx_exam_remarks_school_id on public.exam_remarks (school_id);
create index if not exists idx_exam_subject_maps_school_id on public.exam_subject_maps (school_id);
create index if not exists idx_fee_bounce_charges_school_id on public.fee_bounce_charges (school_id);
create index if not exists idx_fee_fine_slabs_school_id on public.fee_fine_slabs (school_id);
create index if not exists idx_fee_schedule_installments_school_id on public.fee_schedule_installments (school_id);
create index if not exists idx_fee_structure_item_installments_school_id on public.fee_structure_item_installments (school_id);
create index if not exists idx_fee_structure_items_school_id on public.fee_structure_items (school_id);
create index if not exists idx_front_office_gate_pass_approvals_school_id on public.front_office_gate_pass_approvals (school_id);
create index if not exists idx_guardian_students_school_id on public.guardian_students (school_id);
create index if not exists idx_holiday_classes_school_id on public.holiday_classes (school_id);
create index if not exists idx_holiday_departments_school_id on public.holiday_departments (school_id);
create index if not exists idx_incident_follow_ups_school_id on public.incident_follow_ups (school_id);
create index if not exists idx_inventory_adjustment_items_school_id on public.inventory_adjustment_items (school_id);
create index if not exists idx_inventory_issue_items_school_id on public.inventory_issue_items (school_id);
create index if not exists idx_inventory_item_stores_school_id on public.inventory_item_stores (school_id);
create index if not exists idx_inventory_item_tags_school_id on public.inventory_item_tags (school_id);
create index if not exists idx_inventory_kit_items_school_id on public.inventory_kit_items (school_id);
create index if not exists idx_inventory_purchase_request_items_school_id on public.inventory_purchase_request_items (school_id);
create index if not exists idx_inventory_recipe_ingredients_school_id on public.inventory_recipe_ingredients (school_id);
create index if not exists idx_inventory_return_items_school_id on public.inventory_return_items (school_id);
create index if not exists idx_inventory_sales_order_items_school_id on public.inventory_sales_order_items (school_id);
create index if not exists idx_inventory_store_categories_school_id on public.inventory_store_categories (school_id);
create index if not exists idx_inventory_supplier_attachments_school_id on public.inventory_supplier_attachments (school_id);
create index if not exists idx_inventory_supplier_items_school_id on public.inventory_supplier_items (school_id);
create index if not exists idx_inventory_transfer_items_school_id on public.inventory_transfer_items (school_id);
create index if not exists idx_inventory_users_school_id on public.inventory_users (school_id);
create index if not exists idx_leave_policy_approvers_school_id on public.leave_policy_approvers (school_id);
create index if not exists idx_library_book_authors_school_id on public.library_book_authors (school_id);
create index if not exists idx_library_book_subjects_school_id on public.library_book_subjects (school_id);
create index if not exists idx_library_purchase_grn_items_school_id on public.library_purchase_grn_items (school_id);
create index if not exists idx_library_purchase_order_items_school_id on public.library_purchase_order_items (school_id);
create index if not exists idx_library_purchase_request_items_school_id on public.library_purchase_request_items (school_id);
create index if not exists idx_library_reservations_school_id on public.library_reservations (school_id);
create index if not exists idx_library_stock_verification_discrepancies_school_id on public.library_stock_verification_discrepancies (school_id);
create index if not exists idx_library_stock_verification_scans_school_id on public.library_stock_verification_scans (school_id);
create index if not exists idx_message_attachments_school_id on public.message_attachments (school_id);
create index if not exists idx_notifications_school_id on public.notifications (school_id);
create index if not exists idx_nurse_visit_medicines_school_id on public.nurse_visit_medicines (school_id);
create index if not exists idx_parent_form_answers_school_id on public.parent_form_answers (school_id);
create index if not exists idx_parent_form_questions_school_id on public.parent_form_questions (school_id);
create index if not exists idx_parent_form_recipients_school_id on public.parent_form_recipients (school_id);
create index if not exists idx_parent_form_responses_school_id on public.parent_form_responses (school_id);
create index if not exists idx_permission_group_items_school_id on public.permission_group_items (school_id);
create index if not exists idx_procurement_approvers_school_id on public.procurement_approvers (school_id);
create index if not exists idx_role_permissions_school_id on public.role_permissions (school_id);
create index if not exists idx_staff_group_members_school_id on public.staff_group_members (school_id);
create index if not exists idx_staff_remark_tags_school_id on public.staff_remark_tags (school_id);
create index if not exists idx_staff_remarks_school_id on public.staff_remarks (school_id);
create index if not exists idx_student_external_siblings_school_id on public.student_external_siblings (school_id);
create index if not exists idx_student_fee_category_change_lines_school_id on public.student_fee_category_change_lines (school_id);
create index if not exists idx_student_fee_category_change_moves_school_id on public.student_fee_category_change_moves (school_id);
create index if not exists idx_student_fee_category_change_refunds_school_id on public.student_fee_category_change_refunds (school_id);
create index if not exists idx_student_sibling_matches_school_id on public.student_sibling_matches (school_id);
create index if not exists idx_student_siblings_school_id on public.student_siblings (school_id);
create index if not exists idx_student_staff_parents_school_id on public.student_staff_parents (school_id);
create index if not exists idx_student_subjects_school_id on public.student_subjects (school_id);
create index if not exists idx_subject_group_subjects_school_id on public.subject_group_subjects (school_id);
create index if not exists idx_term_classes_school_id on public.term_classes (school_id);
create index if not exists idx_terms_school_id on public.terms (school_id);
create index if not exists idx_timetable_entries_school_id on public.timetable_entries (school_id);
create index if not exists idx_transport_assignments_school_id on public.transport_assignments (school_id);
create index if not exists idx_transport_attendance_school_id on public.transport_attendance (school_id);
create index if not exists idx_transport_compliance_document_versions_school_id on public.transport_compliance_document_versions (school_id);
create index if not exists idx_transport_fuel_logs_school_id on public.transport_fuel_logs (school_id);
create index if not exists idx_transport_missed_pickup_alerts_school_id on public.transport_missed_pickup_alerts (school_id);
create index if not exists idx_transport_service_assignments_school_id on public.transport_service_assignments (school_id);
create index if not exists idx_transport_service_logs_school_id on public.transport_service_logs (school_id);
create index if not exists idx_transport_service_stops_school_id on public.transport_service_stops (school_id);
create index if not exists idx_transport_stops_school_id on public.transport_stops (school_id);

commit;

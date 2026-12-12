-- One permissive policy per table, command and role.
--
-- Supabase's advisor flagged 58 tables (lint 0006, multiple_permissive_policies)
-- where a role had two or more permissive policies for the same command, most
-- often a FOR ALL "write" policy beside a FOR SELECT "read" one. Postgres ORs
-- permissive policies together, so each table's policies are rebuilt as one
-- per command, whose USING (and WITH CHECK) is the OR of the old policies that
-- applied to that command, for the same roles. Who can read or write which
-- rows does not change: generated from the live definitions on 2026-12-11 and
-- checked by counting, per table, the rows each login and a signed-out visitor
-- could see before and after inside a rolled-back transaction, with no
-- difference. Restrictive policies are untouched.
--
-- Old names in comments (e.g. `foo_write`) now refer to the
-- `foo_insert` / `foo_update` / `foo_delete` policies that carry the same rule.
--
-- The inventory purchase tables also lose "Users can access their school ...":
-- FOR ALL on `school_id = auth.jwt() ->> 'school_id'`. No token carries that
-- claim (there is no access-token hook and no app_metadata.school_id), so they
-- admitted nobody; the per-command can_access('inventory', ...) policies beside
-- them are what grant access, and stay.
set local lock_timeout = '5s';
set local search_path = "$user", public, extensions;

-- iam.role_assignments: role_assignments_select, role_assignments_write
drop policy role_assignments_select on iam.role_assignments;
drop policy role_assignments_write on iam.role_assignments;
create policy role_assignments_select on iam.role_assignments for select to authenticated
  using ((((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ((profile_id = ( SELECT auth.uid() AS uid)) OR ( SELECT can_access('roles'::text, false) AS can_access)))) OR (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access))));
create policy role_assignments_insert on iam.role_assignments for insert to authenticated
  with check (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));
create policy role_assignments_update on iam.role_assignments for update to authenticated
  using (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));
create policy role_assignments_delete on iam.role_assignments for delete to authenticated
  using (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));

-- iam.role_grants: role_grants_select, role_grants_write
drop policy role_grants_select on iam.role_grants;
drop policy role_grants_write on iam.role_grants;
create policy role_grants_select on iam.role_grants for select to authenticated
  using ((((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ((role_id = ( SELECT current_role_id() AS current_role_id)) OR ( SELECT can_access('roles'::text, false) AS can_access)))) OR (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access))));
create policy role_grants_insert on iam.role_grants for insert to authenticated
  with check (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));
create policy role_grants_update on iam.role_grants for update to authenticated
  using (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));
create policy role_grants_delete on iam.role_grants for delete to authenticated
  using (((school_id = ( SELECT iam.current_school_id() AS current_school_id)) AND ( SELECT can_access('roles'::text, true) AS can_access)));

-- public.billing_accounts: billing_accounts_read_own, billing_accounts_super
drop policy billing_accounts_read_own on public.billing_accounts;
drop policy billing_accounts_super on public.billing_accounts;
create policy billing_accounts_select on public.billing_accounts for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy billing_accounts_insert on public.billing_accounts for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_accounts_update on public.billing_accounts for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_accounts_delete on public.billing_accounts for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.billing_credit_notes: billing_credit_notes_read_own, billing_credit_notes_super
drop policy billing_credit_notes_read_own on public.billing_credit_notes;
drop policy billing_credit_notes_super on public.billing_credit_notes;
create policy billing_credit_notes_select on public.billing_credit_notes for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy billing_credit_notes_insert on public.billing_credit_notes for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_credit_notes_update on public.billing_credit_notes for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_credit_notes_delete on public.billing_credit_notes for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.billing_dunning_attempts: billing_dunning_attempts_super, billing_dunning_read_own
drop policy billing_dunning_attempts_super on public.billing_dunning_attempts;
drop policy billing_dunning_read_own on public.billing_dunning_attempts;
create policy billing_dunning_attempts_select on public.billing_dunning_attempts for select to authenticated
  using ((( SELECT is_super_admin() AS is_super_admin)) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))));
create policy billing_dunning_attempts_insert on public.billing_dunning_attempts for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_dunning_attempts_update on public.billing_dunning_attempts for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_dunning_attempts_delete on public.billing_dunning_attempts for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.billing_invoice_lines: billing_invoice_lines_read_own, billing_invoice_lines_super
drop policy billing_invoice_lines_read_own on public.billing_invoice_lines;
drop policy billing_invoice_lines_super on public.billing_invoice_lines;
create policy billing_invoice_lines_select on public.billing_invoice_lines for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR (EXISTS ( SELECT 1
   FROM billing_invoices i
  WHERE ((i.id = billing_invoice_lines.invoice_id) AND (i.school_id = ( SELECT current_school_id() AS current_school_id)) AND (i.status <> ALL (ARRAY['draft'::text, 'pending_approval'::text, 'rejected'::text]))))))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy billing_invoice_lines_insert on public.billing_invoice_lines for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_invoice_lines_update on public.billing_invoice_lines for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_invoice_lines_delete on public.billing_invoice_lines for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.billing_invoices: billing_invoices_read_own, billing_invoices_super
drop policy billing_invoices_read_own on public.billing_invoices;
drop policy billing_invoices_super on public.billing_invoices;
create policy billing_invoices_select on public.billing_invoices for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND (status <> ALL (ARRAY['draft'::text, 'pending_approval'::text, 'rejected'::text]))))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy billing_invoices_insert on public.billing_invoices for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_invoices_update on public.billing_invoices for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_invoices_delete on public.billing_invoices for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.billing_payments: billing_payments_read_own, billing_payments_super
drop policy billing_payments_read_own on public.billing_payments;
drop policy billing_payments_super on public.billing_payments;
create policy billing_payments_select on public.billing_payments for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy billing_payments_insert on public.billing_payments for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy billing_payments_update on public.billing_payments for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy billing_payments_delete on public.billing_payments for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.class_subject_teachers: class_subject_teachers_delete, class_subject_teachers_insert, class_subject_teachers_select, class_subject_teachers_select_exams, class_subject_teachers_update
drop policy class_subject_teachers_delete on public.class_subject_teachers;
drop policy class_subject_teachers_insert on public.class_subject_teachers;
drop policy class_subject_teachers_select on public.class_subject_teachers;
drop policy class_subject_teachers_select_exams on public.class_subject_teachers;
drop policy class_subject_teachers_update on public.class_subject_teachers;
create policy class_subject_teachers_select on public.class_subject_teachers for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))))));
create policy class_subject_teachers_insert on public.class_subject_teachers for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));
create policy class_subject_teachers_update on public.class_subject_teachers for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));
create policy class_subject_teachers_delete on public.class_subject_teachers for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));

-- public.class_subjects: class_subjects_delete, class_subjects_insert, class_subjects_select, class_subjects_select_exams, class_subjects_update
drop policy class_subjects_delete on public.class_subjects;
drop policy class_subjects_insert on public.class_subjects;
drop policy class_subjects_select on public.class_subjects;
drop policy class_subjects_select_exams on public.class_subjects;
drop policy class_subjects_update on public.class_subjects;
create policy class_subjects_select on public.class_subjects for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))))));
create policy class_subjects_insert on public.class_subjects for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));
create policy class_subjects_update on public.class_subjects for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));
create policy class_subjects_delete on public.class_subjects for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = 'own'::text) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));

-- public.classes: classes_delete, classes_insert, classes_select, classes_select_exams, classes_update
drop policy classes_delete on public.classes;
drop policy classes_insert on public.classes;
drop policy classes_select on public.classes;
drop policy classes_select_exams on public.classes;
drop policy classes_update on public.classes;
create policy classes_select on public.classes for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'view'::text) AS scope_of) = 'class'::text) AND (id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[])))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))))));
create policy classes_insert on public.classes for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'create'::text) AS scope_of) = 'class'::text) AND (id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))))))));
create policy classes_update on public.classes for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))))))));
create policy classes_delete on public.classes for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))))))));

-- public.comp_off_credits: comp_off_credits_delete, comp_off_credits_insert, comp_off_credits_select, comp_off_credits_self_read, comp_off_credits_update
drop policy comp_off_credits_delete on public.comp_off_credits;
drop policy comp_off_credits_insert on public.comp_off_credits;
drop policy comp_off_credits_select on public.comp_off_credits;
drop policy comp_off_credits_self_read on public.comp_off_credits;
drop policy comp_off_credits_update on public.comp_off_credits;
create policy comp_off_credits_select on public.comp_off_credits for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))));
create policy comp_off_credits_insert on public.comp_off_credits for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy comp_off_credits_update on public.comp_off_credits for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy comp_off_credits_delete on public.comp_off_credits for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));

-- public.document_batches: document_batches_select, document_batches_write
drop policy document_batches_select on public.document_batches;
drop policy document_batches_write on public.document_batches;
create policy document_batches_select on public.document_batches for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(document_batches.kind, (document_batches.subject_type = 'student'::text)), false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(document_batches.kind, (document_batches.subject_type = 'student'::text)), true) AS can_access))));
create policy document_batches_insert on public.document_batches for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(document_batches.kind, (document_batches.subject_type = 'student'::text)), true) AS can_access)));
create policy document_batches_update on public.document_batches for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(document_batches.kind, (document_batches.subject_type = 'student'::text)), true) AS can_access)));
create policy document_batches_delete on public.document_batches for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(document_batches.kind, (document_batches.subject_type = 'student'::text)), true) AS can_access)));

-- public.document_template_application_fees: tpl_appfees_read, tpl_appfees_write
drop policy tpl_appfees_read on public.document_template_application_fees;
drop policy tpl_appfees_write on public.document_template_application_fees;
create policy document_template_application_fees_select on public.document_template_application_fees for select to public
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_access('admission_fees'::text, false) AS can_access) OR ( SELECT can_access('admission_forms'::text, false) AS can_access)))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_access('admission_fees'::text, true) AS can_access) OR ( SELECT can_access('admission_forms'::text, true) AS can_access)))));
create policy document_template_application_fees_insert on public.document_template_application_fees for insert to public
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_access('admission_fees'::text, true) AS can_access) OR ( SELECT can_access('admission_forms'::text, true) AS can_access))));
create policy document_template_application_fees_update on public.document_template_application_fees for update to public
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_access('admission_fees'::text, true) AS can_access) OR ( SELECT can_access('admission_forms'::text, true) AS can_access))));
create policy document_template_application_fees_delete on public.document_template_application_fees for delete to public
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_access('admission_fees'::text, true) AS can_access) OR ( SELECT can_access('admission_forms'::text, true) AS can_access))));

-- public.exam_mark_batches: exam_mark_batches_approver_insert, exam_mark_batches_approver_update, exam_mark_batches_delete, exam_mark_batches_insert, exam_mark_batches_select, exam_mark_batches_update
drop policy exam_mark_batches_approver_insert on public.exam_mark_batches;
drop policy exam_mark_batches_approver_update on public.exam_mark_batches;
drop policy exam_mark_batches_delete on public.exam_mark_batches;
drop policy exam_mark_batches_insert on public.exam_mark_batches;
drop policy exam_mark_batches_select on public.exam_mark_batches;
drop policy exam_mark_batches_update on public.exam_mark_batches;
create policy exam_mark_batches_select on public.exam_mark_batches for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'view'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'view'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));
create policy exam_mark_batches_insert on public.exam_mark_batches for insert to authenticated
  with check ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_do('exams'::text, 'approve'::text) AS can_do)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'approve'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'create'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'create'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))));
create policy exam_mark_batches_update on public.exam_mark_batches for update to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_do('exams'::text, 'approve'::text) AS can_do)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'approve'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'approve'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'edit'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))));
create policy exam_mark_batches_delete on public.exam_mark_batches for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('academics.exams'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.exams'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.exams'::text, 'delete'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));

-- public.inventory_po_sequences: Users can access their school PO sequence, inventory_po_sequences_delete, inventory_po_sequences_insert, inventory_po_sequences_select, inventory_po_sequences_update (dead: Users can access their school PO sequence)
drop policy "Users can access their school PO sequence" on public.inventory_po_sequences;
drop policy inventory_po_sequences_delete on public.inventory_po_sequences;
drop policy inventory_po_sequences_insert on public.inventory_po_sequences;
drop policy inventory_po_sequences_select on public.inventory_po_sequences;
drop policy inventory_po_sequences_update on public.inventory_po_sequences;
create policy inventory_po_sequences_select on public.inventory_po_sequences for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_po_sequences_insert on public.inventory_po_sequences for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_po_sequences_update on public.inventory_po_sequences for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_po_sequences_delete on public.inventory_po_sequences for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_purchase_bills: Users can access their school bills, inventory_purchase_bills_delete, inventory_purchase_bills_insert, inventory_purchase_bills_select, inventory_purchase_bills_update (dead: Users can access their school bills)
drop policy "Users can access their school bills" on public.inventory_purchase_bills;
drop policy inventory_purchase_bills_delete on public.inventory_purchase_bills;
drop policy inventory_purchase_bills_insert on public.inventory_purchase_bills;
drop policy inventory_purchase_bills_select on public.inventory_purchase_bills;
drop policy inventory_purchase_bills_update on public.inventory_purchase_bills;
create policy inventory_purchase_bills_select on public.inventory_purchase_bills for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_purchase_bills_insert on public.inventory_purchase_bills for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_bills_update on public.inventory_purchase_bills for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_bills_delete on public.inventory_purchase_bills for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_purchase_grns: Users can access their school GRNs, inventory_purchase_grns_delete, inventory_purchase_grns_insert, inventory_purchase_grns_select, inventory_purchase_grns_update (dead: Users can access their school GRNs)
drop policy "Users can access their school GRNs" on public.inventory_purchase_grns;
drop policy inventory_purchase_grns_delete on public.inventory_purchase_grns;
drop policy inventory_purchase_grns_insert on public.inventory_purchase_grns;
drop policy inventory_purchase_grns_select on public.inventory_purchase_grns;
drop policy inventory_purchase_grns_update on public.inventory_purchase_grns;
create policy inventory_purchase_grns_select on public.inventory_purchase_grns for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_purchase_grns_insert on public.inventory_purchase_grns for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_grns_update on public.inventory_purchase_grns for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_grns_delete on public.inventory_purchase_grns for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_purchase_orders: Users can access their school purchase orders, inventory_purchase_orders_delete, inventory_purchase_orders_insert, inventory_purchase_orders_select, inventory_purchase_orders_update (dead: Users can access their school purchase orders)
drop policy "Users can access their school purchase orders" on public.inventory_purchase_orders;
drop policy inventory_purchase_orders_delete on public.inventory_purchase_orders;
drop policy inventory_purchase_orders_insert on public.inventory_purchase_orders;
drop policy inventory_purchase_orders_select on public.inventory_purchase_orders;
drop policy inventory_purchase_orders_update on public.inventory_purchase_orders;
create policy inventory_purchase_orders_select on public.inventory_purchase_orders for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_purchase_orders_insert on public.inventory_purchase_orders for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_orders_update on public.inventory_purchase_orders for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_orders_delete on public.inventory_purchase_orders for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_purchase_requirements: Users can access their school requirements, inventory_purchase_requirements_delete, inventory_purchase_requirements_insert, inventory_purchase_requirements_select, inventory_purchase_requirements_update (dead: Users can access their school requirements)
drop policy "Users can access their school requirements" on public.inventory_purchase_requirements;
drop policy inventory_purchase_requirements_delete on public.inventory_purchase_requirements;
drop policy inventory_purchase_requirements_insert on public.inventory_purchase_requirements;
drop policy inventory_purchase_requirements_select on public.inventory_purchase_requirements;
drop policy inventory_purchase_requirements_update on public.inventory_purchase_requirements;
create policy inventory_purchase_requirements_select on public.inventory_purchase_requirements for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_purchase_requirements_insert on public.inventory_purchase_requirements for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_requirements_update on public.inventory_purchase_requirements for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_requirements_delete on public.inventory_purchase_requirements for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_purchase_returns: Users can access their school returns, inventory_purchase_returns_delete, inventory_purchase_returns_insert, inventory_purchase_returns_select, inventory_purchase_returns_update (dead: Users can access their school returns)
drop policy "Users can access their school returns" on public.inventory_purchase_returns;
drop policy inventory_purchase_returns_delete on public.inventory_purchase_returns;
drop policy inventory_purchase_returns_insert on public.inventory_purchase_returns;
drop policy inventory_purchase_returns_select on public.inventory_purchase_returns;
drop policy inventory_purchase_returns_update on public.inventory_purchase_returns;
create policy inventory_purchase_returns_select on public.inventory_purchase_returns for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_purchase_returns_insert on public.inventory_purchase_returns for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_returns_update on public.inventory_purchase_returns for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_purchase_returns_delete on public.inventory_purchase_returns for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_quotations: Users can access their school quotations, inventory_quotations_delete, inventory_quotations_insert, inventory_quotations_select, inventory_quotations_update (dead: Users can access their school quotations)
drop policy "Users can access their school quotations" on public.inventory_quotations;
drop policy inventory_quotations_delete on public.inventory_quotations;
drop policy inventory_quotations_insert on public.inventory_quotations;
drop policy inventory_quotations_select on public.inventory_quotations;
drop policy inventory_quotations_update on public.inventory_quotations;
create policy inventory_quotations_select on public.inventory_quotations for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access)));
create policy inventory_quotations_insert on public.inventory_quotations for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_quotations_update on public.inventory_quotations for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_quotations_delete on public.inventory_quotations for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.inventory_suppliers: Users can access their school suppliers, inventory_suppliers_delete, inventory_suppliers_insert, inventory_suppliers_library_select, inventory_suppliers_select, inventory_suppliers_update (dead: Users can access their school suppliers)
drop policy "Users can access their school suppliers" on public.inventory_suppliers;
drop policy inventory_suppliers_delete on public.inventory_suppliers;
drop policy inventory_suppliers_insert on public.inventory_suppliers;
drop policy inventory_suppliers_library_select on public.inventory_suppliers;
drop policy inventory_suppliers_select on public.inventory_suppliers;
drop policy inventory_suppliers_update on public.inventory_suppliers;
create policy inventory_suppliers_select on public.inventory_suppliers for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('library'::text, false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, false) AS can_access))));
create policy inventory_suppliers_insert on public.inventory_suppliers for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_suppliers_update on public.inventory_suppliers for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));
create policy inventory_suppliers_delete on public.inventory_suppliers for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('inventory'::text, true) AS can_access)));

-- public.issued_documents: issued_documents_select, issued_documents_write
drop policy issued_documents_select on public.issued_documents;
drop policy issued_documents_write on public.issued_documents;
create policy issued_documents_select on public.issued_documents for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(issued_documents.kind, (issued_documents.student_id IS NOT NULL)), false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(issued_documents.kind, (issued_documents.student_id IS NOT NULL)), true) AS can_access))));
create policy issued_documents_insert on public.issued_documents for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(issued_documents.kind, (issued_documents.student_id IS NOT NULL)), true) AS can_access)));
create policy issued_documents_update on public.issued_documents for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(issued_documents.kind, (issued_documents.student_id IS NOT NULL)), true) AS can_access)));
create policy issued_documents_delete on public.issued_documents for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access(issued_document_page(issued_documents.kind, (issued_documents.student_id IS NOT NULL)), true) AS can_access)));

-- public.leave_approval_levels: leave_approval_levels_delete, leave_approval_levels_insert, leave_approval_levels_member_read, leave_approval_levels_select, leave_approval_levels_update
drop policy leave_approval_levels_delete on public.leave_approval_levels;
drop policy leave_approval_levels_insert on public.leave_approval_levels;
drop policy leave_approval_levels_member_read on public.leave_approval_levels;
drop policy leave_approval_levels_select on public.leave_approval_levels;
drop policy leave_approval_levels_update on public.leave_approval_levels;
create policy leave_approval_levels_select on public.leave_approval_levels for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, false) AS can_access))));
create policy leave_approval_levels_insert on public.leave_approval_levels for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_approval_levels_update on public.leave_approval_levels for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_approval_levels_delete on public.leave_approval_levels for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));

-- public.leave_calendars: leave_calendars_delete, leave_calendars_insert, leave_calendars_member_read, leave_calendars_select, leave_calendars_update
drop policy leave_calendars_delete on public.leave_calendars;
drop policy leave_calendars_insert on public.leave_calendars;
drop policy leave_calendars_member_read on public.leave_calendars;
drop policy leave_calendars_select on public.leave_calendars;
drop policy leave_calendars_update on public.leave_calendars;
create policy leave_calendars_select on public.leave_calendars for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, false) AS can_access))));
create policy leave_calendars_insert on public.leave_calendars for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_calendars_update on public.leave_calendars for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_calendars_delete on public.leave_calendars for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));

-- public.leave_grants: leave_grants_delete, leave_grants_insert, leave_grants_select, leave_grants_self_read, leave_grants_update
drop policy leave_grants_delete on public.leave_grants;
drop policy leave_grants_insert on public.leave_grants;
drop policy leave_grants_select on public.leave_grants;
drop policy leave_grants_self_read on public.leave_grants;
drop policy leave_grants_update on public.leave_grants;
create policy leave_grants_select on public.leave_grants for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((scope = 'school'::text) OR (staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)) OR (department_id = ( SELECT s.department_id
   FROM staff s
  WHERE (s.id = ( SELECT iam.current_staff_id() AS current_staff_id))))))));
create policy leave_grants_insert on public.leave_grants for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_grants_update on public.leave_grants for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));
create policy leave_grants_delete on public.leave_grants for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('leave_management'::text, true) AS can_access)));

-- public.leave_policy_approvers: leave_policy_approvers_select, leave_policy_approvers_write
drop policy leave_policy_approvers_select on public.leave_policy_approvers;
drop policy leave_policy_approvers_write on public.leave_policy_approvers;
create policy leave_policy_approvers_select on public.leave_policy_approvers for select to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('leave_management'::text, 'edit'::text) AS can_do))));
create policy leave_policy_approvers_insert on public.leave_policy_approvers for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('leave_management'::text, 'edit'::text) AS can_do)));
create policy leave_policy_approvers_update on public.leave_policy_approvers for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('leave_management'::text, 'edit'::text) AS can_do)));
create policy leave_policy_approvers_delete on public.leave_policy_approvers for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('leave_management'::text, 'edit'::text) AS can_do)));

-- public.library_digital_resources: library_digital_resources_delete, library_digital_resources_insert, library_digital_resources_portal_select, library_digital_resources_select, library_digital_resources_update
drop policy library_digital_resources_delete on public.library_digital_resources;
drop policy library_digital_resources_insert on public.library_digital_resources;
drop policy library_digital_resources_portal_select on public.library_digital_resources;
drop policy library_digital_resources_select on public.library_digital_resources;
drop policy library_digital_resources_update on public.library_digital_resources;
create policy library_digital_resources_select on public.library_digital_resources for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('parent_library'::text, false) AS can_access) AND published AND (archived_at IS NULL) AND (audience = ANY (ARRAY['all'::text, 'students'::text])) AND ((access_scope = 'all'::text) OR (EXISTS ( SELECT 1
   FROM students st
  WHERE ((st.id = ANY (( SELECT iam.guardian_student_ids() AS guardian_student_ids)::uuid[])) AND (st.class_id = ANY (library_digital_resources.class_ids)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('library'::text, false) AS can_access))));
create policy library_digital_resources_insert on public.library_digital_resources for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('library'::text, true) AS can_access)));
create policy library_digital_resources_update on public.library_digital_resources for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('library'::text, true) AS can_access)));
create policy library_digital_resources_delete on public.library_digital_resources for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('library'::text, true) AS can_access)));

-- public.mail_identities: mail_identities_read, mail_identities_write
drop policy mail_identities_read on public.mail_identities;
drop policy mail_identities_write on public.mail_identities;
create policy mail_identities_select on public.mail_identities for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR (school_id = ( SELECT current_school_id() AS current_school_id)) OR (school_id IS NULL))) OR ((( SELECT is_super_admin() AS is_super_admin) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin)))));
create policy mail_identities_insert on public.mail_identities for insert to authenticated
  with check ((( SELECT is_super_admin() AS is_super_admin) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin))));
create policy mail_identities_update on public.mail_identities for update to authenticated
  using ((( SELECT is_super_admin() AS is_super_admin) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin))));
create policy mail_identities_delete on public.mail_identities for delete to authenticated
  using ((( SELECT is_super_admin() AS is_super_admin) OR ((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT is_school_admin() AS is_school_admin))));

-- public.payroll_item_lines: payroll_item_lines_select, payroll_item_lines_write
drop policy payroll_item_lines_select on public.payroll_item_lines;
drop policy payroll_item_lines_write on public.payroll_item_lines;
create policy payroll_item_lines_select on public.payroll_item_lines for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('payroll'::text, 'view'::text) AS can_do) OR (EXISTS ( SELECT 1
   FROM payroll_items i
  WHERE ((i.id = payroll_item_lines.item_id) AND (i.staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND is_manual AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM (payroll_items i
     JOIN payroll_cycles c ON ((c.id = i.cycle_id)))
  WHERE ((i.id = payroll_item_lines.item_id) AND (c.status = 'draft'::text)))))));
create policy payroll_item_lines_insert on public.payroll_item_lines for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND is_manual AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM (payroll_items i
     JOIN payroll_cycles c ON ((c.id = i.cycle_id)))
  WHERE ((i.id = payroll_item_lines.item_id) AND (c.status = 'draft'::text))))));
create policy payroll_item_lines_update on public.payroll_item_lines for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND is_manual AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM (payroll_items i
     JOIN payroll_cycles c ON ((c.id = i.cycle_id)))
  WHERE ((i.id = payroll_item_lines.item_id) AND (c.status = 'draft'::text))))));
create policy payroll_item_lines_delete on public.payroll_item_lines for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND is_manual AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM (payroll_items i
     JOIN payroll_cycles c ON ((c.id = i.cycle_id)))
  WHERE ((i.id = payroll_item_lines.item_id) AND (c.status = 'draft'::text))))));

-- public.platform_licenses: platform_licenses_read_own, platform_licenses_super
drop policy platform_licenses_read_own on public.platform_licenses;
drop policy platform_licenses_super on public.platform_licenses;
create policy platform_licenses_select on public.platform_licenses for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy platform_licenses_insert on public.platform_licenses for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_licenses_update on public.platform_licenses for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_licenses_delete on public.platform_licenses for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.platform_purchase_order_documents: platform_po_docs_read_own, platform_purchase_order_documents_super
drop policy platform_po_docs_read_own on public.platform_purchase_order_documents;
drop policy platform_purchase_order_documents_super on public.platform_purchase_order_documents;
create policy platform_purchase_order_documents_select on public.platform_purchase_order_documents for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR (EXISTS ( SELECT 1
   FROM platform_purchase_orders po
  WHERE ((po.id = platform_purchase_order_documents.purchase_order_id) AND (po.school_id = ( SELECT current_school_id() AS current_school_id))))))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy platform_purchase_order_documents_insert on public.platform_purchase_order_documents for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_order_documents_update on public.platform_purchase_order_documents for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_order_documents_delete on public.platform_purchase_order_documents for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.platform_purchase_order_services: platform_po_services_read_own, platform_purchase_order_services_super
drop policy platform_po_services_read_own on public.platform_purchase_order_services;
drop policy platform_purchase_order_services_super on public.platform_purchase_order_services;
create policy platform_purchase_order_services_select on public.platform_purchase_order_services for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR (EXISTS ( SELECT 1
   FROM platform_purchase_orders po
  WHERE ((po.id = platform_purchase_order_services.purchase_order_id) AND (po.school_id = ( SELECT current_school_id() AS current_school_id))))))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy platform_purchase_order_services_insert on public.platform_purchase_order_services for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_order_services_update on public.platform_purchase_order_services for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_order_services_delete on public.platform_purchase_order_services for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.platform_purchase_orders: platform_po_read_own, platform_purchase_orders_super
drop policy platform_po_read_own on public.platform_purchase_orders;
drop policy platform_purchase_orders_super on public.platform_purchase_orders;
create policy platform_purchase_orders_select on public.platform_purchase_orders for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy platform_purchase_orders_insert on public.platform_purchase_orders for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_orders_update on public.platform_purchase_orders for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_purchase_orders_delete on public.platform_purchase_orders for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.platform_sms_templates: platform_sms_templates_read, platform_sms_templates_write
drop policy platform_sms_templates_read on public.platform_sms_templates;
drop policy platform_sms_templates_write on public.platform_sms_templates;
create policy platform_sms_templates_select on public.platform_sms_templates for select to authenticated
  using (((is_active OR ( SELECT iam.is_platform_operator() AS is_platform_operator))) OR (( SELECT iam.is_platform_operator() AS is_platform_operator)));
create policy platform_sms_templates_insert on public.platform_sms_templates for insert to authenticated
  with check (( SELECT iam.is_platform_operator() AS is_platform_operator));
create policy platform_sms_templates_update on public.platform_sms_templates for update to authenticated
  using (( SELECT iam.is_platform_operator() AS is_platform_operator));
create policy platform_sms_templates_delete on public.platform_sms_templates for delete to authenticated
  using (( SELECT iam.is_platform_operator() AS is_platform_operator));

-- public.platform_support_messages: platform_support_messages_read_own, platform_support_messages_super
drop policy platform_support_messages_read_own on public.platform_support_messages;
drop policy platform_support_messages_super on public.platform_support_messages;
create policy platform_support_messages_select on public.platform_support_messages for select to authenticated
  using (((( SELECT is_super_admin() AS is_super_admin) OR ((NOT is_internal) AND (EXISTS ( SELECT 1
   FROM platform_support_tickets t
  WHERE ((t.id = platform_support_messages.ticket_id) AND (t.school_id = ( SELECT current_school_id() AS current_school_id)))))))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy platform_support_messages_insert on public.platform_support_messages for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_support_messages_update on public.platform_support_messages for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_support_messages_delete on public.platform_support_messages for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.platform_support_tickets: platform_support_tickets_super, platform_tickets_read_own
drop policy platform_support_tickets_super on public.platform_support_tickets;
drop policy platform_tickets_read_own on public.platform_support_tickets;
create policy platform_support_tickets_select on public.platform_support_tickets for select to authenticated
  using ((( SELECT is_super_admin() AS is_super_admin)) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))));
create policy platform_support_tickets_insert on public.platform_support_tickets for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy platform_support_tickets_update on public.platform_support_tickets for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy platform_support_tickets_delete on public.platform_support_tickets for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.salary_structure_lines: salary_structure_lines_select, salary_structure_lines_write
drop policy salary_structure_lines_select on public.salary_structure_lines;
drop policy salary_structure_lines_write on public.salary_structure_lines;
create policy salary_structure_lines_select on public.salary_structure_lines for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('payroll'::text, 'view'::text) AS can_do) OR (EXISTS ( SELECT 1
   FROM salary_structures s
  WHERE ((s.id = salary_structure_lines.structure_id) AND (s.staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do))));
create policy salary_structure_lines_insert on public.salary_structure_lines for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do)));
create policy salary_structure_lines_update on public.salary_structure_lines for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do)));
create policy salary_structure_lines_delete on public.salary_structure_lines for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do)));

-- public.school_applications: school_applications_read_own, school_applications_super
drop policy school_applications_read_own on public.school_applications;
drop policy school_applications_super on public.school_applications;
create policy school_applications_select on public.school_applications for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy school_applications_insert on public.school_applications for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy school_applications_update on public.school_applications for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy school_applications_delete on public.school_applications for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.school_member_roles: school_member_roles_admin_write, school_member_roles_self_select
drop policy school_member_roles_admin_write on public.school_member_roles;
drop policy school_member_roles_self_select on public.school_member_roles;
create policy school_member_roles_select on public.school_member_roles for select to authenticated
  using (((EXISTS ( SELECT 1
   FROM school_members m
  WHERE ((m.id = school_member_roles.member_id) AND (m.school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access))))) OR ((EXISTS ( SELECT 1
   FROM school_members m
  WHERE ((m.id = school_member_roles.member_id) AND (m.user_id = ( SELECT auth.uid() AS uid)))))));
create policy school_member_roles_insert on public.school_member_roles for insert to authenticated
  with check ((EXISTS ( SELECT 1
   FROM school_members m
  WHERE ((m.id = school_member_roles.member_id) AND (m.school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)))));
create policy school_member_roles_update on public.school_member_roles for update to authenticated
  using ((EXISTS ( SELECT 1
   FROM school_members m
  WHERE ((m.id = school_member_roles.member_id) AND (m.school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)))));
create policy school_member_roles_delete on public.school_member_roles for delete to authenticated
  using ((EXISTS ( SELECT 1
   FROM school_members m
  WHERE ((m.id = school_member_roles.member_id) AND (m.school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)))));

-- public.school_members: school_members_admin_select, school_members_admin_write, school_members_self_select
drop policy school_members_admin_select on public.school_members;
drop policy school_members_admin_write on public.school_members;
drop policy school_members_self_select on public.school_members;
create policy school_members_select on public.school_members for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, false) AS can_access))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access))) OR ((user_id = ( SELECT auth.uid() AS uid))));
create policy school_members_insert on public.school_members for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)));
create policy school_members_update on public.school_members for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)));
create policy school_members_delete on public.school_members for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_access('accounts'::text, true) AS can_access)));

-- public.school_subscriptions: school_subscriptions_read, school_subscriptions_write
drop policy school_subscriptions_read on public.school_subscriptions;
drop policy school_subscriptions_write on public.school_subscriptions;
create policy school_subscriptions_select on public.school_subscriptions for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy school_subscriptions_insert on public.school_subscriptions for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy school_subscriptions_update on public.school_subscriptions for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy school_subscriptions_delete on public.school_subscriptions for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.sections: sections_delete, sections_insert, sections_select, sections_select_exams, sections_update
drop policy sections_delete on public.sections;
drop policy sections_insert on public.sections;
drop policy sections_select on public.sections;
drop policy sections_select_exams on public.sections;
drop policy sections_update on public.sections;
create policy sections_select on public.sections for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'view'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'view'::text) AS scope_of) = 'assigned'::text) AND (id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))))));
create policy sections_insert on public.sections for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'create'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'create'::text) AS scope_of) = 'assigned'::text) AND (id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));
create policy sections_update on public.sections for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'edit'::text) AS scope_of) = 'assigned'::text) AND (id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));
create policy sections_delete on public.sections for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('academics'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.sessions'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('academics.sessions'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('academics.sessions'::text, 'delete'::text) AS scope_of) = 'assigned'::text) AND (id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));

-- public.staff_loans: staff_loans_select, staff_loans_write
drop policy staff_loans_select on public.staff_loans;
drop policy staff_loans_write on public.staff_loans;
create policy staff_loans_select on public.staff_loans for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)) OR ( SELECT can_do('payroll'::text, 'view'::text) AS can_do)))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'approve'::text) AS can_do))));
create policy staff_loans_insert on public.staff_loans for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'approve'::text) AS can_do)));
create policy staff_loans_update on public.staff_loans for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'approve'::text) AS can_do)));
create policy staff_loans_delete on public.staff_loans for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('payroll'::text, 'approve'::text) AS can_do)));

-- public.staff_settlement_lines: staff_settlement_lines_select, staff_settlement_lines_write
drop policy staff_settlement_lines_select on public.staff_settlement_lines;
drop policy staff_settlement_lines_write on public.staff_settlement_lines;
create policy staff_settlement_lines_select on public.staff_settlement_lines for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('payroll'::text, 'view'::text) AS can_do) OR (EXISTS ( SELECT 1
   FROM staff_settlements s
  WHERE ((s.id = staff_settlement_lines.settlement_id) AND (s.staff_id = ( SELECT iam.current_staff_id() AS current_staff_id)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (source = 'manual'::text) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM staff_settlements s
  WHERE ((s.id = staff_settlement_lines.settlement_id) AND (s.status = 'draft'::text)))))));
create policy staff_settlement_lines_insert on public.staff_settlement_lines for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (source = 'manual'::text) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM staff_settlements s
  WHERE ((s.id = staff_settlement_lines.settlement_id) AND (s.status = 'draft'::text))))));
create policy staff_settlement_lines_update on public.staff_settlement_lines for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (source = 'manual'::text) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM staff_settlements s
  WHERE ((s.id = staff_settlement_lines.settlement_id) AND (s.status = 'draft'::text))))));
create policy staff_settlement_lines_delete on public.staff_settlement_lines for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (source = 'manual'::text) AND ( SELECT can_do('payroll'::text, 'edit'::text) AS can_do) AND (EXISTS ( SELECT 1
   FROM staff_settlements s
  WHERE ((s.id = staff_settlement_lines.settlement_id) AND (s.status = 'draft'::text))))));

-- public.student_subjects: student_subjects_delete, student_subjects_insert, student_subjects_select, student_subjects_select_exams, student_subjects_update
drop policy student_subjects_delete on public.student_subjects;
drop policy student_subjects_insert on public.student_subjects;
drop policy student_subjects_select on public.student_subjects;
drop policy student_subjects_select_exams on public.student_subjects;
drop policy student_subjects_update on public.student_subjects;
create policy student_subjects_select on public.student_subjects for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[])))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))) AND (( SELECT exam_keys_whole_school() AS exam_keys_whole_school) OR (class_id = ANY (( SELECT exam_scoped_classes() AS exam_scoped_classes)::uuid[])) OR (section_id = ANY (( SELECT exam_scoped_sections() AS exam_scoped_sections)::uuid[]))))));
create policy student_subjects_insert on public.student_subjects for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));
create policy student_subjects_update on public.student_subjects for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));
create policy student_subjects_delete on public.student_subjects for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))))))));

-- public.students: students_delete, students_insert, students_select, students_select_exams, students_update
drop policy students_delete on public.students;
drop policy students_insert on public.students;
drop policy students_select on public.students;
drop policy students_select_exams on public.students;
drop policy students_update on public.students;
create policy students_select on public.students for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ((profile_id = ( SELECT auth.uid() AS uid)) OR ((id = ANY (( SELECT iam.guardian_student_ids() AS guardian_student_ids)::uuid[])) AND ( SELECT can_access('parent_children'::text, false) AS can_access)) OR ((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('students'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'view'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'view'::text) AS scope_of) = 'own'::text) AND (profile_id = ( SELECT auth.uid() AS uid)))))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))) AND (( SELECT exam_keys_whole_school() AS exam_keys_whole_school) OR (class_id = ANY (( SELECT exam_scoped_classes() AS exam_scoped_classes)::uuid[])) OR (section_id = ANY (( SELECT exam_scoped_sections() AS exam_scoped_sections)::uuid[]))))));
create policy students_insert on public.students for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('students'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'create'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'create'::text) AS scope_of) = 'own'::text) AND (profile_id = ( SELECT auth.uid() AS uid))))))));
create policy students_update on public.students for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('students'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'edit'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'edit'::text) AS scope_of) = 'own'::text) AND (profile_id = ( SELECT auth.uid() AS uid))))))));
create policy students_delete on public.students for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('students'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('students.list'::text, 'delete'::text) AS can) AND ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])) OR ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = 'class'::text) AND (class_id = ANY (( SELECT iam.scoped_classes() AS scoped_classes)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = 'assigned'::text) AND (section_id = ANY (( SELECT iam.scoped_sections() AS scoped_sections)::uuid[]))) OR ((( SELECT iam.scope_of('students.list'::text, 'delete'::text) AS scope_of) = 'own'::text) AND (profile_id = ( SELECT auth.uid() AS uid))))))));

-- public.subjects: subjects_delete, subjects_insert, subjects_select, subjects_select_exams, subjects_update
drop policy subjects_delete on public.subjects;
drop policy subjects_insert on public.subjects;
drop policy subjects_select on public.subjects;
drop policy subjects_select_exams on public.subjects;
drop policy subjects_update on public.subjects;
create policy subjects_select on public.subjects for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'view'::text) AS can) AND (( SELECT iam.scope_of('academics.subjects'::text, 'view'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text])))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('exams'::text, false) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.exams'::text, 'view'::text) AS can))))));
create policy subjects_insert on public.subjects for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'create'::text) AS can) AND (( SELECT iam.scope_of('academics.subjects'::text, 'create'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text]))))));
create policy subjects_update on public.subjects for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'edit'::text) AS can) AND (( SELECT iam.scope_of('academics.subjects'::text, 'edit'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text]))))));
create policy subjects_delete on public.subjects for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND (((NOT ( SELECT iam.rls_enabled() AS rls_enabled)) AND ( SELECT can_access('subjects'::text, true) AS can_access)) OR (( SELECT iam.rls_enabled() AS rls_enabled) AND ( SELECT iam.can('academics.subjects'::text, 'delete'::text) AS can) AND (( SELECT iam.scope_of('academics.subjects'::text, 'delete'::text) AS scope_of) = ANY (ARRAY['all'::text, 'trust'::text, 'school'::text]))))));

-- public.subscription_plans: subscription_plans_read, subscription_plans_write
drop policy subscription_plans_read on public.subscription_plans;
drop policy subscription_plans_write on public.subscription_plans;
create policy subscription_plans_select on public.subscription_plans for select to authenticated
  using ((true) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy subscription_plans_insert on public.subscription_plans for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy subscription_plans_update on public.subscription_plans for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy subscription_plans_delete on public.subscription_plans for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.template_library: template_library_read, template_library_write
drop policy template_library_read on public.template_library;
drop policy template_library_write on public.template_library;
create policy template_library_select on public.template_library for select to public
  using (((is_active OR iam.is_platform_operator())) OR (iam.is_platform_operator()));
create policy template_library_insert on public.template_library for insert to public
  with check (iam.is_platform_operator());
create policy template_library_update on public.template_library for update to public
  using (iam.is_platform_operator());
create policy template_library_delete on public.template_library for delete to public
  using (iam.is_platform_operator());

-- public.tenant_usage: tenant_usage_read, tenant_usage_write
drop policy tenant_usage_read on public.tenant_usage;
drop policy tenant_usage_write on public.tenant_usage;
create policy tenant_usage_select on public.tenant_usage for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) OR ( SELECT is_super_admin() AS is_super_admin))) OR (( SELECT is_super_admin() AS is_super_admin)));
create policy tenant_usage_insert on public.tenant_usage for insert to authenticated
  with check (( SELECT is_super_admin() AS is_super_admin));
create policy tenant_usage_update on public.tenant_usage for update to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));
create policy tenant_usage_delete on public.tenant_usage for delete to authenticated
  using (( SELECT is_super_admin() AS is_super_admin));

-- public.ticket_categories: ticket_categories_select, ticket_categories_write
drop policy ticket_categories_select on public.ticket_categories;
drop policy ticket_categories_write on public.ticket_categories;
create policy ticket_categories_select on public.ticket_categories for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do) OR ( SELECT can_do('parent_helpdesk'::text, 'view'::text) AS can_do)))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_categories_insert on public.ticket_categories for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_categories_update on public.ticket_categories for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_categories_delete on public.ticket_categories for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

-- public.ticket_queue_classes: ticket_queue_classes_select, ticket_queue_classes_write
drop policy ticket_queue_classes_select on public.ticket_queue_classes;
drop policy ticket_queue_classes_write on public.ticket_queue_classes;
create policy ticket_queue_classes_select on public.ticket_queue_classes for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do) OR ( SELECT can_do('parent_helpdesk'::text, 'view'::text) AS can_do)))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_queue_classes_insert on public.ticket_queue_classes for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queue_classes_update on public.ticket_queue_classes for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queue_classes_delete on public.ticket_queue_classes for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

-- public.ticket_queue_members: ticket_queue_members_select, ticket_queue_members_write
drop policy ticket_queue_members_select on public.ticket_queue_members;
drop policy ticket_queue_members_write on public.ticket_queue_members;
create policy ticket_queue_members_select on public.ticket_queue_members for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_queue_members_insert on public.ticket_queue_members for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queue_members_update on public.ticket_queue_members for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queue_members_delete on public.ticket_queue_members for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

-- public.ticket_queues: ticket_queues_select, ticket_queues_write
drop policy ticket_queues_select on public.ticket_queues;
drop policy ticket_queues_write on public.ticket_queues;
create policy ticket_queues_select on public.ticket_queues for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do) OR (is_active AND open_to_parents AND ( SELECT can_do('parent_helpdesk'::text, 'view'::text) AS can_do) AND ( SELECT ticket_queue_admits_my_children(ticket_queues.id) AS ticket_queue_admits_my_children))))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_queues_insert on public.ticket_queues for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queues_update on public.ticket_queues for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_queues_delete on public.ticket_queues for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

-- public.ticket_sla_policies: ticket_sla_policies_select, ticket_sla_policies_write
drop policy ticket_sla_policies_select on public.ticket_sla_policies;
drop policy ticket_sla_policies_write on public.ticket_sla_policies;
create policy ticket_sla_policies_select on public.ticket_sla_policies for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_sla_policies_insert on public.ticket_sla_policies for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_sla_policies_update on public.ticket_sla_policies for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_sla_policies_delete on public.ticket_sla_policies for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

-- public.ticket_statuses: ticket_statuses_select, ticket_statuses_write
drop policy ticket_statuses_select on public.ticket_statuses;
drop policy ticket_statuses_write on public.ticket_statuses;
create policy ticket_statuses_select on public.ticket_statuses for select to authenticated
  using ((((school_id = ( SELECT current_school_id() AS current_school_id)) AND (( SELECT can_do('helpdesk'::text, 'view'::text) AS can_do) OR ( SELECT can_do('parent_helpdesk'::text, 'view'::text) AS can_do)))) OR (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do))));
create policy ticket_statuses_insert on public.ticket_statuses for insert to authenticated
  with check (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_statuses_update on public.ticket_statuses for update to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));
create policy ticket_statuses_delete on public.ticket_statuses for delete to authenticated
  using (((school_id = ( SELECT current_school_id() AS current_school_id)) AND ( SELECT can_do('helpdesk'::text, 'approve'::text) AS can_do)));

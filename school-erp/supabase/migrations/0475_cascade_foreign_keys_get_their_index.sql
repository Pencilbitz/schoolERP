-- =============================================================================
-- 0475 — the foreign keys a cascade has to scan
--
-- ── What this is, and what it is NOT ────────────────────────────────────────
-- SESSION O asks for index verification at volume. The volume half needs the
-- fixture OI-4 is still waiting for. **This half does not**: a foreign key with
-- no index on its referencing column is wrong at any row count, because the
-- parent's DELETE has to seq-scan the child to find the rows it must cascade to.
--
-- Asked of the catalogue, 2026-09-17: **579 single-column foreign keys in
-- `public` have no index leading with their own column.** That is not 579 bugs
-- — most point at lookup tables nobody deletes from, and indexing all of them
-- would cost write throughput everywhere to speed up nothing. The ones that
-- matter are the CASCADE paths, and they group like this:
--
--     parent              on delete   unindexed children
--     profiles            NO ACTION   204
--     academic_sessions   CASCADE      27
--     classes             NO ACTION    20
--     staff               CASCADE      17
--     students            CASCADE      16
--
-- This migration takes the `students` and `staff` cascades. Every table below is
-- one row per child or per employee, so each is a sequential scan of a growing
-- table every time one is deleted — and `purge_school` deletes a whole tenant,
-- which is OI-5's "a school of 8,000 families cannot be deleted at all".
--
-- ── Why these are not a write-throughput tax ───────────────────────────────
-- Because the application already reads every one of them by exactly this
-- column: this child's notes, this child's checkups, this child's transport
-- attendance. The index pays for itself on the read path and happens to make
-- the cascade sane.
--
-- `academic_sessions` (27) and the `profiles` NO ACTION set (204) are NOT taken
-- here. The first wants a look at whether a session is ever really deleted; the
-- second is mostly `created_by`/`actor_id` audit columns, where an index per
-- table is a real cost for a delete that may never happen.
-- =============================================================================

begin;

-- Short, because a busy table would otherwise hold this migration open. A
-- failure here is safe to retry: every statement is `if not exists`.
set local lock_timeout = '5s';

create index if not exists idx_admission_family_links_staff_id on public.admission_family_links (staff_id);
create index if not exists idx_admission_family_links_student_id on public.admission_family_links (student_id);
create index if not exists idx_exam_remarks_student_id on public.exam_remarks (student_id);
create index if not exists idx_exam_rubric_grades_student_id on public.exam_rubric_grades (student_id);
create index if not exists idx_face_enrolments_staff_id on public.face_enrolments (staff_id);
create index if not exists idx_face_verifications_staff_id on public.face_verifications (staff_id);
create index if not exists idx_fee_cancellation_requests_student_id on public.fee_cancellation_requests (student_id);
create index if not exists idx_leave_encashments_staff_id on public.leave_encashments (staff_id);
create index if not exists idx_leave_policy_approvers_staff_id on public.leave_policy_approvers (staff_id);
create index if not exists idx_leave_policy_assignments_staff_id on public.leave_policy_assignments (staff_id);
create index if not exists idx_leave_requests_staff_id on public.leave_requests (staff_id);
create index if not exists idx_nurse_visits_student_id on public.nurse_visits (student_id);
create index if not exists idx_parent_form_responses_student_id on public.parent_form_responses (student_id);
create index if not exists idx_payroll_items_staff_id on public.payroll_items (staff_id);
create index if not exists idx_salary_structures_staff_id on public.salary_structures (staff_id);
create index if not exists idx_staff_group_members_staff_id on public.staff_group_members (staff_id);
create index if not exists idx_staff_leave_balances_staff_id on public.staff_leave_balances (staff_id);
create index if not exists idx_staff_loans_staff_id on public.staff_loans (staff_id);
create index if not exists idx_staff_remark_tags_staff_id on public.staff_remark_tags (staff_id);
create index if not exists idx_staff_remarks_staff_id on public.staff_remarks (staff_id);
create index if not exists idx_staff_settlements_staff_id on public.staff_settlements (staff_id);
create index if not exists idx_student_family_links_staff_id on public.student_family_links (staff_id);
create index if not exists idx_student_family_links_sibling_id on public.student_family_links (sibling_id);
create index if not exists idx_student_health_checkups_student_id on public.student_health_checkups (student_id);
create index if not exists idx_student_immunizations_student_id on public.student_immunizations (student_id);
create index if not exists idx_student_incidents_student_id on public.student_incidents (student_id);
create index if not exists idx_student_leave_requests_student_id on public.student_leave_requests (student_id);
create index if not exists idx_student_notes_student_id on public.student_notes (student_id);
create index if not exists idx_student_sibling_matches_sibling_id on public.student_sibling_matches (sibling_id);
create index if not exists idx_student_siblings_sibling_id on public.student_siblings (sibling_id);
create index if not exists idx_transport_attendance_student_id on public.transport_attendance (student_id);
create index if not exists idx_transport_drivers_staff_id on public.transport_drivers (staff_id);
create index if not exists idx_transport_missed_pickup_alerts_student_id on public.transport_missed_pickup_alerts (student_id);

commit;

/*
 * 0363 — one keyword vocabulary, identical in every school.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `template_merge_fields` is per-school, and every migration that added tokens
 * did so with `insert … select from public.schools` — a one-off pass over the
 * schools that existed AT THAT MOMENT. The only thing seeding a NEW school was
 * `seed_signatory_tokens`, which inserts three rows.
 *
 * So the palette a school got depended on the date it was created. The five
 * probe tenants already sat on 198 tokens against everybody else's 205, and a
 * school created tomorrow would have opened the report card designer to a
 * keyword panel holding three entries — with every other token still resolving
 * perfectly at print time, and every one of them reported to the designer as
 * "unresolved", because this table is also the "is this a real token" check.
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * The vocabulary becomes a FUNCTION, `seed_template_merge_fields(school)`, and
 * one place owns it. The school-created trigger calls it, so a new school gets
 * the whole list; the backfill at the bottom runs it for every school that
 * already exists, so everyone converges on the same list today.
 *
 * `on conflict do nothing` throughout: a school that has renamed a label keeps
 * its own wording. This adds what is missing and overwrites nothing.
 *
 * ── Adding a token from here on ─────────────────────────────────────────────
 * Add it to this function and re-run the backfill. Do not write another
 * `insert … select from public.schools` — that is the pattern that produced
 * five different vocabularies.
 *
 * The list is the vocabulary as it stood on 2026-09-10, taken from a complete
 * tenant rather than retyped, so this migration invents nothing.
 */

create or replace function public.seed_template_merge_fields(p_school_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  select p_school_id, v.category, v.label, v.token, v.source_key, v.sort_order
  from (values
    ('Admission-Student-Details', 'Admission No', 'admission_no', 'admission_no', 1),
    ('Admission-Student-Details', 'Admission Date', 'admission_date', 'admission_date', 2),
    ('Admission-Student-Details', 'Application No', 'application_no', 'application_no', 3),
    ('Admission-Student-Details', 'Enquiry No', 'enquiry_no', 'enquiry_no', 4),
    ('Admission-Student-Details', 'Student Name', 'student_name', 'student_name', 5),
    ('Admission-Student-Details', 'First Name', 'first_name', 'first_name', 6),
    ('Admission-Student-Details', 'Middle Name', 'middle_name', 'middle_name', 7),
    ('Admission-Student-Details', 'Last Name', 'last_name', 'last_name', 8),
    ('Admission-Student-Details', 'Date Of Birth', 'dob', 'dob', 9),
    ('Admission-Student-Details', 'Gender', 'gender', 'gender', 10),
    ('Admission-Student-Details', 'Birth Place', 'birth_place', 'birth_place', 11),
    ('Admission-Student-Details', 'Nationality', 'nationality', 'nationality', 12),
    ('Admission-Student-Details', 'Religion', 'religion', 'religion', 13),
    ('Admission-Student-Details', 'Caste', 'caste', 'caste', 14),
    ('Admission-Student-Details', 'Category', 'category', 'category', 15),
    ('Admission-Student-Details', 'Blood Group', 'blood_group', 'blood_group', 16),
    ('Admission-Student-Details', 'Class', 'class', 'class', 17),
    ('Admission-Student-Details', 'Section', 'section', 'section', 18),
    ('Examination', 'Examination Name', 'exam_name', 'exam_name', 60),
    ('Examination', 'Total Marks Obtained', 'total_marks', 'total_marks', 61),
    ('Examination', 'Total Marks Out Of', 'total_max', 'total_max', 62),
    ('Examination', 'Percentage', 'exam_percentage', 'percentage', 63),
    ('Examination', 'Overall Grade', 'exam_grade', 'grade', 64),
    ('Examination', 'Rank', 'rank', 'rank', 65),
    ('Examination', 'Ranked Out Of', 'rank_of', 'rank_of', 66),
    ('Examination', 'Subjects Counted', 'subjects_counted', 'subjects_counted', 67),
    ('Examination', 'Papers Missed', 'absent_count', 'absent_count', 68),
    ('Examination', 'Result', 'result', 'result', 69),
    ('Examination', 'Grace Marks Given', 'grace_marks', 'grace_marks', 70),
    ('Examination', 'Grade Key / Legend', 'grade_key', 'grade_key', 71),
    ('Examination', 'Subject Teacher Remark', 'remark_subject', 'remark_subject', 72),
    ('Examination', 'Class Teacher Remark', 'remark_class', 'remark_class', 73),
    ('Examination', 'Principal Remark', 'remark_principal', 'remark_principal', 74),
    ('Examination-Across-The-Year', 'This subject in assessment 1 — Marks', 'line_exam_1', 'line_exam_1', 401),
    ('Examination-Across-The-Year', 'This subject in assessment 1 — Grade', 'line_exam_1_grade', 'line_exam_1_grade', 402),
    ('Examination-Across-The-Year', 'This subject in assessment 2 — Marks', 'line_exam_2', 'line_exam_2', 411),
    ('Examination-Across-The-Year', 'This subject in assessment 2 — Grade', 'line_exam_2_grade', 'line_exam_2_grade', 412),
    ('Examination-Across-The-Year', 'This subject in assessment 3 — Marks', 'line_exam_3', 'line_exam_3', 421),
    ('Examination-Across-The-Year', 'This subject in assessment 3 — Grade', 'line_exam_3_grade', 'line_exam_3_grade', 422),
    ('Examination-Across-The-Year', 'This subject in assessment 4 — Marks', 'line_exam_4', 'line_exam_4', 431),
    ('Examination-Across-The-Year', 'This subject in assessment 4 — Grade', 'line_exam_4_grade', 'line_exam_4_grade', 432),
    ('Examination-Across-The-Year', 'This subject in assessment 5 — Marks', 'line_exam_5', 'line_exam_5', 441),
    ('Examination-Across-The-Year', 'This subject in assessment 5 — Grade', 'line_exam_5_grade', 'line_exam_5_grade', 442),
    ('Examination-Across-The-Year', 'This subject in assessment 6 — Marks', 'line_exam_6', 'line_exam_6', 451),
    ('Examination-Across-The-Year', 'This subject in assessment 6 — Grade', 'line_exam_6_grade', 'line_exam_6_grade', 452),
    ('Examination-Across-The-Year', 'Assessment 1 — Name', 'exam_1_name', 'exam_1_name', 471),
    ('Examination-Across-The-Year', 'Assessment 1 — Total', 'exam_1_total', 'exam_1_total', 472),
    ('Examination-Across-The-Year', 'Assessment 1 — Out of', 'exam_1_out_of', 'exam_1_out_of', 473),
    ('Examination-Across-The-Year', 'Assessment 1 — Percentage', 'exam_1_percent', 'exam_1_percent', 474),
    ('Examination-Across-The-Year', 'Assessment 1 — Grade', 'exam_1_grade', 'exam_1_grade', 475),
    ('Examination-Across-The-Year', 'Assessment 1 — Result', 'exam_1_result', 'exam_1_result', 476),
    ('Examination-Across-The-Year', 'Assessment 2 — Name', 'exam_2_name', 'exam_2_name', 481),
    ('Examination-Across-The-Year', 'Assessment 2 — Total', 'exam_2_total', 'exam_2_total', 482),
    ('Examination-Across-The-Year', 'Assessment 2 — Out of', 'exam_2_out_of', 'exam_2_out_of', 483),
    ('Examination-Across-The-Year', 'Assessment 2 — Percentage', 'exam_2_percent', 'exam_2_percent', 484),
    ('Examination-Across-The-Year', 'Assessment 2 — Grade', 'exam_2_grade', 'exam_2_grade', 485),
    ('Examination-Across-The-Year', 'Assessment 2 — Result', 'exam_2_result', 'exam_2_result', 486),
    ('Examination-Across-The-Year', 'Assessment 3 — Name', 'exam_3_name', 'exam_3_name', 491),
    ('Examination-Across-The-Year', 'Assessment 3 — Total', 'exam_3_total', 'exam_3_total', 492),
    ('Examination-Across-The-Year', 'Assessment 3 — Out of', 'exam_3_out_of', 'exam_3_out_of', 493),
    ('Examination-Across-The-Year', 'Assessment 3 — Percentage', 'exam_3_percent', 'exam_3_percent', 494),
    ('Examination-Across-The-Year', 'Assessment 3 — Grade', 'exam_3_grade', 'exam_3_grade', 495),
    ('Examination-Across-The-Year', 'Assessment 3 — Result', 'exam_3_result', 'exam_3_result', 496),
    ('Examination-Across-The-Year', 'Assessment 4 — Name', 'exam_4_name', 'exam_4_name', 501),
    ('Examination-Across-The-Year', 'Assessment 4 — Total', 'exam_4_total', 'exam_4_total', 502),
    ('Examination-Across-The-Year', 'Assessment 4 — Out of', 'exam_4_out_of', 'exam_4_out_of', 503),
    ('Examination-Across-The-Year', 'Assessment 4 — Percentage', 'exam_4_percent', 'exam_4_percent', 504),
    ('Examination-Across-The-Year', 'Assessment 4 — Grade', 'exam_4_grade', 'exam_4_grade', 505),
    ('Examination-Across-The-Year', 'Assessment 4 — Result', 'exam_4_result', 'exam_4_result', 506),
    ('Examination-Across-The-Year', 'Assessment 5 — Name', 'exam_5_name', 'exam_5_name', 511),
    ('Examination-Across-The-Year', 'Assessment 5 — Total', 'exam_5_total', 'exam_5_total', 512),
    ('Examination-Across-The-Year', 'Assessment 5 — Out of', 'exam_5_out_of', 'exam_5_out_of', 513),
    ('Examination-Across-The-Year', 'Assessment 5 — Percentage', 'exam_5_percent', 'exam_5_percent', 514),
    ('Examination-Across-The-Year', 'Assessment 5 — Grade', 'exam_5_grade', 'exam_5_grade', 515),
    ('Examination-Across-The-Year', 'Assessment 5 — Result', 'exam_5_result', 'exam_5_result', 516),
    ('Examination-Across-The-Year', 'Assessment 6 — Name', 'exam_6_name', 'exam_6_name', 521),
    ('Examination-Across-The-Year', 'Assessment 6 — Total', 'exam_6_total', 'exam_6_total', 522),
    ('Examination-Across-The-Year', 'Assessment 6 — Out of', 'exam_6_out_of', 'exam_6_out_of', 523),
    ('Examination-Across-The-Year', 'Assessment 6 — Percentage', 'exam_6_percent', 'exam_6_percent', 524),
    ('Examination-Across-The-Year', 'Assessment 6 — Grade', 'exam_6_grade', 'exam_6_grade', 525),
    ('Examination-Across-The-Year', 'Assessment 6 — Result', 'exam_6_result', 'exam_6_result', 526),
    ('Examination-Attendance', 'Days present', 'attendance_present_days', 'attendance_present_days', 501),
    ('Examination-Attendance', 'Days absent', 'attendance_absent_days', 'attendance_absent_days', 502),
    ('Examination-Attendance', 'Days on leave', 'attendance_leave_days', 'attendance_leave_days', 503),
    ('Examination-Attendance', 'Working days', 'attendance_working_days', 'attendance_working_days', 504),
    ('Examination-Attendance', 'Attendance %', 'attendance_percentage', 'attendance_percentage', 505),
    ('Examination-Components', 'This subject — component 1 Marks', 'line_col_1', 'line_col_1', 301),
    ('Examination-Components', 'This subject — component 1 Name', 'line_col_1_name', 'line_col_1_name', 302),
    ('Examination-Components', 'This subject — component 1 Max', 'line_col_1_max', 'line_col_1_max', 303),
    ('Examination-Components', 'This subject — component 1 Grade', 'line_col_1_grade', 'line_col_1_grade', 304),
    ('Examination-Components', 'This subject — component 2 Marks', 'line_col_2', 'line_col_2', 311),
    ('Examination-Components', 'This subject — component 2 Name', 'line_col_2_name', 'line_col_2_name', 312),
    ('Examination-Components', 'This subject — component 2 Max', 'line_col_2_max', 'line_col_2_max', 313),
    ('Examination-Components', 'This subject — component 2 Grade', 'line_col_2_grade', 'line_col_2_grade', 314),
    ('Examination-Components', 'This subject — component 3 Marks', 'line_col_3', 'line_col_3', 321),
    ('Examination-Components', 'This subject — component 3 Name', 'line_col_3_name', 'line_col_3_name', 322),
    ('Examination-Components', 'This subject — component 3 Max', 'line_col_3_max', 'line_col_3_max', 323),
    ('Examination-Components', 'This subject — component 3 Grade', 'line_col_3_grade', 'line_col_3_grade', 324),
    ('Examination-Components', 'This subject — component 4 Marks', 'line_col_4', 'line_col_4', 331),
    ('Examination-Components', 'This subject — component 4 Name', 'line_col_4_name', 'line_col_4_name', 332),
    ('Examination-Components', 'This subject — component 4 Max', 'line_col_4_max', 'line_col_4_max', 333),
    ('Examination-Components', 'This subject — component 4 Grade', 'line_col_4_grade', 'line_col_4_grade', 334),
    ('Examination-Components', 'Component 1 heading', 'col_1_name', 'col_1_name', 341),
    ('Examination-Components', 'Component 2 heading', 'col_2_name', 'col_2_name', 342),
    ('Examination-Components', 'Component 3 heading', 'col_3_name', 'col_3_name', 343),
    ('Examination-Components', 'Component 4 heading', 'col_4_name', 'col_4_name', 344),
    ('Examination-Subject-Slots', 'How many subjects', 'subject_count', 'subject_count', 99),
    ('Examination-Subject-Slots', 'Subject 1 — Name', 'subject_1_name', 'subject_1_name', 101),
    ('Examination-Subject-Slots', 'Subject 1 — Max', 'subject_1_max', 'subject_1_max', 102),
    ('Examination-Subject-Slots', 'Subject 1 — Marks', 'subject_1_marks', 'subject_1_marks', 103),
    ('Examination-Subject-Slots', 'Subject 1 — Grade', 'subject_1_grade', 'subject_1_grade', 104),
    ('Examination-Subject-Slots', 'Subject 1 — Result', 'subject_1_result', 'subject_1_result', 105),
    ('Examination-Subject-Slots', 'Subject 2 — Name', 'subject_2_name', 'subject_2_name', 111),
    ('Examination-Subject-Slots', 'Subject 2 — Max', 'subject_2_max', 'subject_2_max', 112),
    ('Examination-Subject-Slots', 'Subject 2 — Marks', 'subject_2_marks', 'subject_2_marks', 113),
    ('Examination-Subject-Slots', 'Subject 2 — Grade', 'subject_2_grade', 'subject_2_grade', 114),
    ('Examination-Subject-Slots', 'Subject 2 — Result', 'subject_2_result', 'subject_2_result', 115),
    ('Examination-Subject-Slots', 'Subject 3 — Name', 'subject_3_name', 'subject_3_name', 121),
    ('Examination-Subject-Slots', 'Subject 3 — Max', 'subject_3_max', 'subject_3_max', 122),
    ('Examination-Subject-Slots', 'Subject 3 — Marks', 'subject_3_marks', 'subject_3_marks', 123),
    ('Examination-Subject-Slots', 'Subject 3 — Grade', 'subject_3_grade', 'subject_3_grade', 124),
    ('Examination-Subject-Slots', 'Subject 3 — Result', 'subject_3_result', 'subject_3_result', 125),
    ('Examination-Subject-Slots', 'Subject 4 — Name', 'subject_4_name', 'subject_4_name', 131),
    ('Examination-Subject-Slots', 'Subject 4 — Max', 'subject_4_max', 'subject_4_max', 132),
    ('Examination-Subject-Slots', 'Subject 4 — Marks', 'subject_4_marks', 'subject_4_marks', 133),
    ('Examination-Subject-Slots', 'Subject 4 — Grade', 'subject_4_grade', 'subject_4_grade', 134),
    ('Examination-Subject-Slots', 'Subject 4 — Result', 'subject_4_result', 'subject_4_result', 135),
    ('Examination-Subject-Slots', 'Subject 5 — Name', 'subject_5_name', 'subject_5_name', 141),
    ('Examination-Subject-Slots', 'Subject 5 — Max', 'subject_5_max', 'subject_5_max', 142),
    ('Examination-Subject-Slots', 'Subject 5 — Marks', 'subject_5_marks', 'subject_5_marks', 143),
    ('Examination-Subject-Slots', 'Subject 5 — Grade', 'subject_5_grade', 'subject_5_grade', 144),
    ('Examination-Subject-Slots', 'Subject 5 — Result', 'subject_5_result', 'subject_5_result', 145),
    ('Examination-Subject-Slots', 'Subject 6 — Name', 'subject_6_name', 'subject_6_name', 151),
    ('Examination-Subject-Slots', 'Subject 6 — Max', 'subject_6_max', 'subject_6_max', 152),
    ('Examination-Subject-Slots', 'Subject 6 — Marks', 'subject_6_marks', 'subject_6_marks', 153),
    ('Examination-Subject-Slots', 'Subject 6 — Grade', 'subject_6_grade', 'subject_6_grade', 154),
    ('Examination-Subject-Slots', 'Subject 6 — Result', 'subject_6_result', 'subject_6_result', 155),
    ('Examination-Subject-Slots', 'Subject 7 — Name', 'subject_7_name', 'subject_7_name', 161),
    ('Examination-Subject-Slots', 'Subject 7 — Max', 'subject_7_max', 'subject_7_max', 162),
    ('Examination-Subject-Slots', 'Subject 7 — Marks', 'subject_7_marks', 'subject_7_marks', 163),
    ('Examination-Subject-Slots', 'Subject 7 — Grade', 'subject_7_grade', 'subject_7_grade', 164),
    ('Examination-Subject-Slots', 'Subject 7 — Result', 'subject_7_result', 'subject_7_result', 165),
    ('Examination-Subject-Slots', 'Subject 8 — Name', 'subject_8_name', 'subject_8_name', 171),
    ('Examination-Subject-Slots', 'Subject 8 — Max', 'subject_8_max', 'subject_8_max', 172),
    ('Examination-Subject-Slots', 'Subject 8 — Marks', 'subject_8_marks', 'subject_8_marks', 173),
    ('Examination-Subject-Slots', 'Subject 8 — Grade', 'subject_8_grade', 'subject_8_grade', 174),
    ('Examination-Subject-Slots', 'Subject 8 — Result', 'subject_8_result', 'subject_8_result', 175),
    ('Examination-Subject-Slots', 'Subject 9 — Name', 'subject_9_name', 'subject_9_name', 181),
    ('Examination-Subject-Slots', 'Subject 9 — Max', 'subject_9_max', 'subject_9_max', 182),
    ('Examination-Subject-Slots', 'Subject 9 — Marks', 'subject_9_marks', 'subject_9_marks', 183),
    ('Examination-Subject-Slots', 'Subject 9 — Grade', 'subject_9_grade', 'subject_9_grade', 184),
    ('Examination-Subject-Slots', 'Subject 9 — Result', 'subject_9_result', 'subject_9_result', 185),
    ('Examination-Subject-Slots', 'Subject 10 — Name', 'subject_10_name', 'subject_10_name', 191),
    ('Examination-Subject-Slots', 'Subject 10 — Max', 'subject_10_max', 'subject_10_max', 192),
    ('Examination-Subject-Slots', 'Subject 10 — Marks', 'subject_10_marks', 'subject_10_marks', 193),
    ('Examination-Subject-Slots', 'Subject 10 — Grade', 'subject_10_grade', 'subject_10_grade', 194),
    ('Examination-Subject-Slots', 'Subject 10 — Result', 'subject_10_result', 'subject_10_result', 195),
    ('Examination-Subject-Slots', 'Subject 11 — Name', 'subject_11_name', 'subject_11_name', 201),
    ('Examination-Subject-Slots', 'Subject 11 — Max', 'subject_11_max', 'subject_11_max', 202),
    ('Examination-Subject-Slots', 'Subject 11 — Marks', 'subject_11_marks', 'subject_11_marks', 203),
    ('Examination-Subject-Slots', 'Subject 11 — Grade', 'subject_11_grade', 'subject_11_grade', 204),
    ('Examination-Subject-Slots', 'Subject 11 — Result', 'subject_11_result', 'subject_11_result', 205),
    ('Examination-Subject-Slots', 'Subject 12 — Name', 'subject_12_name', 'subject_12_name', 211),
    ('Examination-Subject-Slots', 'Subject 12 — Max', 'subject_12_max', 'subject_12_max', 212),
    ('Examination-Subject-Slots', 'Subject 12 — Marks', 'subject_12_marks', 'subject_12_marks', 213),
    ('Examination-Subject-Slots', 'Subject 12 — Grade', 'subject_12_grade', 'subject_12_grade', 214),
    ('Examination-Subject-Slots', 'Subject 12 — Result', 'subject_12_result', 'subject_12_result', 215),
    ('Fee-Receipt-Details', 'Receipt No', 'receipt_no', 'receipt_no', 50),
    ('Fee-Receipt-Details', 'Amount', 'fee_amount', 'fee_amount', 51),
    ('Fee-Receipt-Details', 'Amount in Words', 'amount_words', 'amount_words', 52),
    ('Fee-Receipt-Details', 'Payment Mode', 'payment_mode', 'payment_mode', 53),
    ('Fee-Receipt-Details', 'Payment Date', 'payment_date', 'payment_date', 54),
    ('Fee-Receipt-Details', 'Certificate No', 'certificate_no', 'certificate_no', 60),
    ('Fee-Receipt-Details', 'Cancellation No', 'cancellation_no', 'cancellation_no', 300),
    ('Fee-Receipt-Details', 'Refund Voucher No', 'refund_no', 'refund_no', 301),
    ('Fee-Receipt-Details', 'Document No', 'document_no', 'document_no', 302),
    ('Fee-Receipt-Details', 'Receipt Date', 'receipt_date', 'receipt_date', 303),
    ('Fee-Receipt-Details', 'Amount', 'amount', 'amount', 304),
    ('Fee-Receipt-Details', 'Reason', 'reason', 'reason', 306),
    ('Fee-Receipt-Details', 'Approved By', 'approved_by', 'approved_by', 307),
    ('Fee-Receipt-Details', 'Decided On', 'decided_on', 'decided_on', 308),
    ('Fee-Receipt-Details', 'Wallet Receipt No', 'wallet_no', 'wallet_no', 310),
    ('Fee-Receipt-Details', 'Held on Account', 'held_amount', 'held_amount', 311),
    ('Fee-Receipt-Details', 'Wallet Balance', 'wallet_balance', 'wallet_balance', 312),
    ('Parent-Contact-Details', 'Parent / Guardian', 'parent_name', 'parent_name', 20),
    ('Parent-Contact-Details', 'Father Name', 'father_name', 'father_name', 21),
    ('Parent-Contact-Details', 'Mother Name', 'mother_name', 'mother_name', 22),
    ('Parent-Contact-Details', 'Mobile No', 'phone', 'phone', 23),
    ('Parent-Contact-Details', 'Email', 'email', 'email', 24),
    ('Parent-Contact-Details', 'Address', 'address', 'address', 25),
    ('Parent-Contact-Details', 'Occupation', 'occupation', 'occupation', 26),
    ('Parent-Contact-Details', 'Annual Income', 'annual_income', 'annual_income', 27),
    ('Parent-Contact-Details', 'Student Address', 'student_address', 'student_address', 28),
    ('Previous-School-Details', 'Previous School', 'previous_school', 'previous_school', 30),
    ('Previous-School-Details', 'Board', 'board', 'board', 31),
    ('Previous-School-Details', 'Percentage %', 'percentage', 'percentage', 32),
    ('School-Setup', 'School Name', 'school_name', 'school_name', 40),
    ('School-Setup', 'School Address', 'school_address', 'school_address', 41),
    ('School-Setup', 'School Phone', 'school_phone', 'school_phone', 42),
    ('School-Setup', 'School Email', 'school_email', 'school_email', 43),
    ('School-Setup', 'Board', 'school_board', 'school_board', 44),
    ('School-Setup', 'Academic Year', 'academic_year', 'academic_year', 45),
    ('School-Setup', 'Signatory Name', 'signatory_name', 'signatory_name', 46),
    ('School-Setup', 'Signatory Designation', 'signatory_role', 'signatory_role', 47),
    ('School-Setup', 'Today''s Date', 'date', 'date', 48)
  ) as v(category, label, token, source_key, sort_order)
  on conflict (school_id, token) do nothing;
end $$;

/*
  The trigger seeded three signatory tokens and nothing else. It calls the
  whole vocabulary now — `seed_signatory_tokens` stays, and its three rows are
  in the list above, so calling both is harmless.
*/
create or replace function public.on_school_created_tokens()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.seed_template_merge_fields(new.id);
  perform public.seed_signatory_tokens(new.id);
  return new;
end $$;

/* Everybody who already exists, brought up to the same list. */
do $$
declare
  v_school uuid;
  v_before int;
begin
  select count(*) into v_before from public.template_merge_fields;

  for v_school in select id from public.schools loop
    perform public.seed_template_merge_fields(v_school);
  end loop;

  raise notice 'Merge fields: % -> %, across % schools.',
    v_before,
    (select count(*) from public.template_merge_fields),
    (select count(*) from public.schools);
end $$;

-- =============================================================================
-- 0155 — STUDENT REPORTS CATALOG SCHEMA & SEED
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.student_report_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code INT NOT NULL UNIQUE,
  key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  badge_color TEXT DEFAULT 'bg-blue-600 text-white',
  sort_order INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.student_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id UUID NOT NULL REFERENCES public.student_report_categories(id) ON DELETE CASCADE,
  report_key TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  query_type TEXT DEFAULT 'class_wise_count',
  sort_order INT DEFAULT 0,
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Indexing for performance & search
CREATE INDEX IF NOT EXISTS idx_student_report_categories_sort ON public.student_report_categories(sort_order, code);
CREATE INDEX IF NOT EXISTS idx_student_reports_category ON public.student_reports(category_id, sort_order);

-- Enable Row Level Security (RLS)
ALTER TABLE public.student_report_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_reports ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users to read report categories & reports catalog
CREATE POLICY "authenticated_users_read_student_report_categories"
  ON public.student_report_categories
  FOR SELECT
  TO authenticated
  USING (true);

CREATE POLICY "authenticated_users_read_student_reports"
  ON public.student_reports
  FOR SELECT
  TO authenticated
  USING (is_active = true);

-- Seed Categories
INSERT INTO public.student_report_categories (code, key, title, description, badge_color, sort_order)
VALUES
  (1, 'student-count', 'Student Count Reports', 'Track and analyze student enrollment trends with custom, class-wise, and tally reports, providing valuable insights into student population distribution.', 'bg-blue-600 text-white', 1),
  (2, 'behavior-incidents', 'Student Behavior and Incident Reports', 'Monitor student behavior and disciplinary incidents with penalty reports and remark scores, facilitating proactive intervention and behavior management.', 'bg-rose-500 text-white', 2),
  (3, 'admission-withdrawal', 'Admission and Withdrawal Reports', 'Track new student admissions, transfer certificates, exits, and roll changes.', 'bg-amber-500 text-white', 3),
  (4, 'custom-report', 'Custom Report', 'Build dynamic query reports with customizable column selections and filters.', 'bg-teal-500 text-white', 4),
  (5, 'birthday-family', 'Student Birthday and Family Reports', 'Reports on upcoming student birthdays, sibling enrollments, and family connections.', 'bg-amber-600 text-white', 5),
  (6, 'documentation', 'Student Documentation Reports', 'Track document compliance, pending certificates, and missing student files.', 'bg-purple-600 text-white', 6),
  (7, 'system-management', 'System Management Reports', 'System-level statistics on student portal activations and login history.', 'bg-orange-500 text-white', 7)
ON CONFLICT (key) DO UPDATE
SET title = EXCLUDED.title, description = EXCLUDED.description, badge_color = EXCLUDED.badge_color;

-- Seed Reports
INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'class-wise-count-report', '1.1', 'Class Wise Count Report', 'View class and section-wise count of students breakdown across all divisions.', 'class_wise_count', 1
FROM public.student_report_categories c WHERE c.key = 'student-count'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'custom-student-count-report', '1.2', 'Custom Student Count Report', 'Generate customized student enrollment counts filtered by custom parameters.', 'custom_count', 2
FROM public.student_report_categories c WHERE c.key = 'student-count'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'student-count-tally-report', '1.3', 'Student Count Tally Report', 'Cross-tabulation of total student counts per gender and category.', 'count_tally', 3
FROM public.student_report_categories c WHERE c.key = 'student-count'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'student-count-monthly-report', '1.4', 'Student Count Monthly Report', 'Month-by-month historical trend of active student registrations.', 'monthly_count', 4
FROM public.student_report_categories c WHERE c.key = 'student-count'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'incident-penalty-report', '2.1', 'Incident Penalty Report', 'Detailed log of recorded infractions, conduct issues, and assigned penalties.', 'incident_penalty', 1
FROM public.student_report_categories c WHERE c.key = 'behavior-incidents'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'student-remark-scores-report', '2.2', 'Student Remark Scores Report', 'Overall remark points and behavior score tracking for all students.', 'remark_scores', 2
FROM public.student_report_categories c WHERE c.key = 'behavior-incidents'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'admission-summary-report', '3.1', 'Admission Summary Report', 'Breakdown of newly admitted students by session and entry date.', 'admission_summary', 1
FROM public.student_report_categories c WHERE c.key = 'admission-withdrawal'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'exit-tc-report', '3.2', 'Exit & TC Status Report', 'List of issued Transfer Certificates and exit applications.', 'exit_tc', 2
FROM public.student_report_categories c WHERE c.key = 'admission-withdrawal'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'custom-student-filter-report', '4.1', 'Custom Student Filter Report', 'Filter students dynamically by gender, status, admission date, and custom tags.', 'custom_filter', 1
FROM public.student_report_categories c WHERE c.key = 'custom-report'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'birthday-calendar-report', '5.1', 'Upcoming Birthday Report', 'List of students celebrating birthdays in the selected period.', 'birthday_calendar', 1
FROM public.student_report_categories c WHERE c.key = 'birthday-family'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'sibling-directory-report', '5.2', 'Sibling Mapping Report', 'Cross-reference of enrolled siblings in the school.', 'sibling_mapping', 2
FROM public.student_report_categories c WHERE c.key = 'birthday-family'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'document-compliance-report', '6.1', 'Document Compliance Report', 'Status of birth certificates, Aadhaar, previous TC, and photo submissions.', 'document_compliance', 1
FROM public.student_report_categories c WHERE c.key = 'documentation'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

INSERT INTO public.student_reports (category_id, report_key, code, title, description, query_type, sort_order)
SELECT c.id, 'portal-activity-report', '7.1', 'Student Portal Access Log', 'Student profile activation and portal login activity.', 'portal_activity', 1
FROM public.student_report_categories c WHERE c.key = 'system-management'
ON CONFLICT (report_key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description;

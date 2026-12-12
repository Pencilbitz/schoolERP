-- Supabase's advisor flagged these functions as having a mutable search_path
-- (lint 0011): they resolved names through whatever search_path the caller
-- had. Each is pinned to `public, extensions`, which is what the API roles and
-- cron already resolve through, so behaviour is unchanged and a caller can no
-- longer redirect a name to an object of its own.
--
-- Built-in range constructors (timerange, timemultirange) are left alone.

alter function active_session_id() set search_path = public, extensions;
alter function attendance_credit(text,numeric) set search_path = public, extensions;
alter function billing_fy(date) set search_path = public, extensions;
alter function billing_gst_split(numeric,numeric,boolean) set search_path = public, extensions;
alter function billing_invoice_immutable() set search_path = public, extensions;
alter function card_code_spelling(text) set search_path = public, extensions;
alter function clamped_date(integer,integer,integer) set search_path = public, extensions;
alter function clear_sender_proof_on_change() set search_path = public, extensions;
alter function clear_student_deactivation() set search_path = public, extensions;
alter function enforce_single_active_session() set search_path = public, extensions;
alter function guard_enquiry_delete() set search_path = public, extensions;
alter function guard_exam_remarks_locked() set search_path = public, extensions;
alter function guard_receipt_delete() set search_path = public, extensions;
alter function is_page_size(text) set search_path = public, extensions;
alter function partner_commission_guard() set search_path = public, extensions;
alter function payroll_cycles_before_write() set search_path = public, extensions;
alter function payroll_period(date,uuid) set search_path = public, extensions;
alter function platform_po_requires_approved_application() set search_path = public, extensions;
alter function platform_po_terms_frozen() set search_path = public, extensions;
alter function round_result_percent(numeric,text,integer) set search_path = public, extensions;
alter function sr_pre_request() set search_path = public, extensions;
alter function support_chat_caption(integer) set search_path = public, extensions;
alter function touch_updated_at() set search_path = public, extensions;

-- =============================================================================
-- 0543 — the revokes are said again, because the database lost them
--
-- ── What happened ──────────────────────────────────────────────────────────
-- Migrations across this codebase revoke EXECUTE from `anon` and, for some
-- functions, from `authenticated`. 0329 is named `tenant_guard_sweep` and does
-- little else. Those statements ran. The privileges are back anyway.
--
-- Measured on 2026-09-29 by comparing every `revoke … on function … from …`
-- that NAMES a role against `has_function_privilege`: 168 function overloads
-- `anon` can execute, and 41 that `authenticated` can, that a migration
-- explicitly took away. Both lists are below, verbatim.
--
-- Proven exploitable as bare role `anon` — no login, the key that ships in the
-- browser bundle — in a rolled-back transaction:
--
--     set local role anon;
--     set local request.jwt.claims = '{"role":"anon"}';
--     select public.next_admission_number('<another school uuid>', 'enquiry');
--     -- ENQ0050
--
-- A write into a school the caller has no relationship with. It is the same
-- proof 0287 was written to answer, working again.
--
-- ── Why `assert_tenant` is not the answer here ─────────────────────────────
-- It returns early unless `auth.role() = 'authenticated'`, so `anon` passes
-- through every function that calls it. For an anon-reachable function the
-- revoke IS the defence. 0540 and 0541 each do both halves for one function;
-- this does the revoke half for the rest.
--
-- ── Two mechanisms, both reproduced ────────────────────────────────────────
--   1. `pg_default_acl` for schema `public`, objtype `f`, grants EXECUTE to
--      `anon`, `authenticated` and `service_role`, and Postgres additionally
--      grants it to PUBLIC. Every function in `public` is anon-callable the
--      instant it exists; a revoke is the only thing in the way.
--   2. `create or replace` PRESERVES a revoke. `drop function` + `create
--      function` RESETS the ACL to those defaults. A revoke belongs to a
--      function OBJECT, so any signature change silently restores the grants —
--      and a signature change is what forces drop+create.
--
-- Mechanism 2 does not explain the bulk of it. `next_admission_number(uuid,
-- text)` is the exact signature 0329 revoked, is never redefined after it, and
-- is granted anyway. The damage correlates with migration number — everything
-- revoked from about 0392 up is intact, everything below is not — which points
-- at the 2026-09-08 project move to Mumbai: a restore into a project whose
-- default privileges re-grant on create, with the revokes not reproduced.
--
-- ── Why this is safe, checked function by function ─────────────────────────
-- Revoking EXECUTE from `anon` blocks a DIRECT PostgREST call and nothing else.
-- A call made from inside another `security definer` function is authorised by
-- that function's owner, not by the original caller, so trigger chains and
-- definer-to-definer calls are untouched — which is most of what these are for
-- (92 of them have no `.rpc()` call anywhere in `src`).
--
-- Every name below was checked against the app:
--
--   * NONE of the 168 is called from a public route group — `(portal)`,
--     `(marketing)` or `(auth)`. The public admission portal's own functions
--     (`portal_apply`, `portal_config`, `portal_sign_in`,
--     `portal_enquiry_form`, `portal_submit_enquiry`, `school_by_subdomain`)
--     are anon BY DESIGN, were never revoked from anon, and so are absent from
--     this list. §3 check 5 asserts they still work, to prove the sweep did
--     not overreach.
--   * Of the 41 losing `authenticated`, 37 are never called from `src` at all
--     and the other four — `memberships_for`, `record_face_punch`,
--     `exam_notification_batch`, `exam_notifications_due` — are called only
--     through the service-role client. `record_face_punch`'s own call site
--     says so: "The service role, because `record_face_punch` is revoked from
--     every other".
--   * The remaining 127 KEEP `authenticated`, and §3 check 3 asserts it,
--     because revoking PUBLIC can otherwise take an authenticated grant down
--     with it.
--
-- `service_role` is never touched, and §3 check 4 asserts every function still
-- has it, so the sweep, the worker and the admin client keep working.
--
-- ── The guard ──────────────────────────────────────────────────────────────
-- `ci:sharding` cannot see this: its `revoked` set is a hand-written list and
-- its header explains that parsing the migrations was abandoned because the
-- result "quietly removed grade_for, leave_day_class, exam_default_term,
-- next_admission_number and seed_tenant_settings … every one of which
-- has_function_privilege says is still callable by authenticated today". That
-- diagnosis was wrong: there is no grant-back for those five — 0329 revoked
-- them and nothing re-granted them in SQL. The parser was right and the
-- DATABASE had drifted. A guard for this has to ask the database.
--
-- ── Names, overloads, and three numbers that are all correct ───────────────
-- The arrays below hold NAMES — 167 and 40 — because `grade_for` is one name
-- with two signatures and needs writing once. The loop reads live overloads out
-- of `pg_proc`, so:
--
--   168  overloads the audit found anon could actually reach
--   171  overloads this loop passes over, because it matches by NAME and three
--        more signatures of `next_series_no`/`preview_series_no` were already
--        closed (re-revoking them is a no-op)
--    41  overloads that also lose `authenticated`
--
-- All three are asserted. The first draft asserted 168 for the second of them
-- and failed on its own dry run, which is what surfaced the three extras and
-- the widening they could have caused — see the comment inside the loop.
-- =============================================================================

do $$
declare
  -- anon loses EXECUTE on every overload of these 167 names (168 overloads).
  v_anon_off text[] := array[
    'admission_active_stages', 'admission_age_ok', 'admission_entry_stages', 'admission_fee_lines',
    'admission_receipt_template_for', 'admission_stages', 'apply_due_student_deactivations', 'apply_fee_category_reallocation',
    'approval_candidates', 'approval_route', 'assign_cancellation_no', 'assign_reco_no',
    'assign_wallet_no', 'chat_conversation_send_blocked', 'chat_is_blocked', 'chat_roles_may_interact',
    'check_fee_receipt_instrument', 'check_receipt_against_tenders', 'check_receipt_tenders', 'check_wallet_entry',
    'clear_provisional_promotions', 'count_leave_days', 'document_template_kind', 'effective_leave_policy',
    'ensure_parent_role', 'exam_activity_score', 'exam_batch_status', 'exam_clone',
    'exam_current_remarks', 'exam_default_term', 'exam_entry_mode_for_activity', 'exam_eval_formula',
    'exam_final_results', 'exam_grade_scale', 'exam_notification_batch', 'exam_notifications_due',
    'exam_passfail_config', 'exam_presence_scores_zero', 'exam_publication_recipients', 'exam_publish',
    'exam_rank_config', 'exam_recalc_map', 'exam_recalc_subject', 'exam_reorder_activities',
    'exam_reorder_assessments', 'exam_reorder_subject_maps', 'exam_result_published', 'exam_results',
    'exam_save_remark', 'exam_scale_for_activity', 'exam_scale_for_map', 'fee_approval_chain',
    'fee_document_template_for', 'finalize_leave_request', 'grade_for', 'guard_cancellation_request',
    'guard_receipt_wallet_columns', 'guard_wallet_entry_immutable', 'guard_wallet_refund_allocation', 'iam_apply_default_scopes',
    'iam_contract_matrix', 'iam_explain_scope', 'iam_grant_scopes', 'iam_legacy_map',
    'iam_rls_apply_report', 'iam_rls_set', 'iam_rls_status', 'iam_scope_coverage',
    'iam_scope_ungenerated', 'iam_set_grant_scope', 'iam_shadow_report', 'iam_tree_summary',
    'iam_vocabulary', 'is_fee_document', 'issue_fee_certificate_no', 'leave_year_bounds',
    'leave_year_for', 'library_cancel_stock_verification_session', 'library_collect_fine', 'library_complete_stock_verification_scan',
    'library_create_purchase_order', 'library_create_purchase_request', 'library_create_reservation', 'library_decide_stock_verification',
    'library_issue_book', 'library_receive_grn', 'library_renew_loan', 'library_report_damaged',
    'library_report_lost', 'library_resolve_lost_damaged_copy', 'library_return_book', 'library_scan_stock_verification',
    'library_start_stock_verification_session', 'library_transfer_copies', 'match_admission_siblings', 'match_admission_staff_parents',
    'match_student_siblings', 'match_student_staff_parents', 'memberships_for', 'message_approval_allows_self',
    'message_approval_route', 'my_child_report_design', 'my_child_result_lines', 'my_child_result_summary',
    'my_grade_bands', 'next_admission_number', 'next_biometric_pin', 'next_document_no',
    'next_fee_challan_no', 'next_fee_receipt_no', 'next_fee_targeted_no', 'next_letter_no',
    'next_series_no', 'next_tc_no', 'notice_visible_to_me', 'number_series_defaults',
    'numbering_designs', 'numbering_target_options', 'payment_gateway_options', 'payment_linked_account_options',
    'portal_approve_enquiry', 'portal_issue_credential', 'portal_issue_credential_raw', 'post_wallet_payout',
    'preview_series_no', 'preview_series_run', 'promote_students', 'receipt_template_for',
    'recheck_admission_siblings', 'recheck_admission_staff_parents', 'recheck_school_admission_siblings', 'recheck_school_admission_staff_parents',
    'recheck_school_student_family', 'recheck_student_family', 'record_face_punch', 'record_fee_due_date_change',
    'resolve_number_series', 'resolve_payment_route', 'revert_promotions', 'school_session_token',
    'school_takes_payments_online', 'seed_certificate_no_token', 'seed_report_card_tokens', 'seed_school_defaults',
    'seed_signatory_tokens', 'seed_tenant_settings', 'series_dimension_name', 'series_highest_issued',
    'series_student_category', 'set_template_series', 'student_document_checklist', 'student_document_compliance',
    'student_takes_subject', 'student_wallet_id', 'students_missing_document', 'sync_fee_instrument_use',
    'sync_student_wallet', 'sync_wallet_from_receipt', 'template_number_claims', 'template_number_runs',
    'template_page_key', 'template_series_doc_type', 'tenant_archive_bank_account', 'tenant_bank_accounts',
    'tenant_save_bank_account', 'term_grade_scale', 'transfer_student_wallet'
  ];

  -- ...and authenticated loses it on this subset of 40 names (41 overloads),
  -- which is what the migrations that named it asked for.
  v_auth_off text[] := array[
    'apply_due_student_deactivations', 'chat_is_blocked', 'chat_roles_may_interact', 'exam_default_term',
    'exam_notification_batch', 'exam_notifications_due', 'finalize_leave_request', 'grade_for',
    'iam_apply_default_scopes', 'iam_contract_matrix', 'iam_explain_scope', 'iam_grant_scopes',
    'iam_legacy_map', 'iam_rls_apply_report', 'iam_rls_set', 'iam_rls_status',
    'iam_scope_coverage', 'iam_scope_ungenerated', 'iam_set_grant_scope', 'iam_shadow_report',
    'iam_tree_summary', 'iam_vocabulary', 'match_admission_siblings', 'match_admission_staff_parents',
    'match_student_siblings', 'match_student_staff_parents', 'memberships_for', 'next_admission_number',
    'next_document_no', 'next_fee_challan_no', 'next_fee_receipt_no', 'next_fee_targeted_no',
    'next_tc_no', 'portal_issue_credential_raw', 'record_face_punch', 'seed_certificate_no_token',
    'seed_report_card_tokens', 'seed_school_defaults', 'seed_signatory_tokens', 'seed_tenant_settings'
  ];

  r           record;
  v_missing   text;
  v_had_auth  boolean;
  v_revoked   int := 0;
  v_authgone  int := 0;
  v_kept      int := 0;
begin
  /* ---- the lists are the ones this migration was written for ------------- */
  if array_length(v_anon_off, 1) <> 167 or array_length(v_auth_off, 1) <> 40 then
    raise exception '0543: expected 167 and 40 names, got % and %',
      array_length(v_anon_off, 1), array_length(v_auth_off, 1);
  end if;

  /*
   * A name that matches nothing is a typo, and a typo must not read as "that
   * one was already safe". Both lists are checked against the catalogue before
   * anything is revoked.
   */
  select string_agg(n, ', ') into v_missing
    from unnest(v_anon_off || v_auth_off) as n
   where not exists (
     select 1 from pg_proc p
      where p.proname = n and p.pronamespace = 'public'::regnamespace
   );
  if v_missing is not null then
    raise exception '0543: no such function(s) — check the spelling: %', v_missing;
  end if;

  /*
   * Looped over the LIVE overloads rather than over spelled-out signatures.
   *
   * A revoke needs an exact argument list, `grade_for` carries two, and the
   * spelling drifts — `pg_get_function_identity_arguments` writes the
   * parameter NAMES into the list, which is the mistake 0541's verification
   * block made. `oid::regprocedure` is the one form that is always both exact
   * and current.
   */
  for r in
    select p.oid, p.oid::regprocedure::text as sig, p.proname
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname = any(v_anon_off)
     order by 2
  loop
    /*
     * Read before writing, so the re-grant below can only PRESERVE.
     *
     * The names are matched by name and therefore reach every overload, and
     * three of the overloads reached this way were never in the audited set at
     * all: `next_series_no(uuid,text,text,text,uuid,uuid,uuid,uuid,uuid)` and
     * two `preview_series_no` signatures already had anon revoked. Re-revoking
     * those is a no-op, but re-GRANTING authenticated on an overload that
     * legitimately lacked it would be a widening — this migration handing out
     * a privilege nobody asked it to. So the grant is conditional on the
     * privilege having been there a statement ago, which makes widening
     * structurally impossible rather than merely unlikely.
     */
    v_had_auth := has_function_privilege('authenticated', r.oid, 'EXECUTE');

    -- PUBLIC as well as anon: the privilege arrives by both doors, and
    -- revoking only the named role leaves the pseudo-role grant standing —
    -- which is the no-op 0540 caught in its own first application.
    execute format('revoke all on function %s from public, anon', r.sig);
    v_revoked := v_revoked + 1;

    if r.proname = any(v_auth_off) then
      execute format('revoke all on function %s from authenticated', r.sig);
      v_authgone := v_authgone + 1;
    elsif v_had_auth then
      -- Said again explicitly: dropping the PUBLIC grant above can take an
      -- authenticated caller's only route with it, and these are functions the
      -- app calls as a signed-in user.
      execute format('grant execute on function %s to authenticated', r.sig);
      v_kept := v_kept + 1;
    end if;
  end loop;

  /*
   * 171, not 168. The audit counted the overloads anon could actually reach;
   * this loop matches by NAME and so also passes over the three named above
   * that were already closed. Both numbers are asserted because either one
   * moving means the catalogue is not the one this migration was written
   * against.
   */
  if v_revoked <> 171 or v_authgone <> 41 then
    raise exception '0543: expected 171 overloads and 41 authenticated revokes, did % and %',
      v_revoked, v_authgone;
  end if;

  raise notice '0543: anon revoked on % overload(s); authenticated revoked on %, kept on %.',
    v_revoked, v_authgone, v_kept;
end $$;


/* -------------------------------------------------------------------------- */
/* §3. Self-verification — the privileges, not the statements                 */
/*                                                                            */
/* Asserted with `has_function_privilege` rather than trusted from a REVOKE    */
/* line, which is the lesson 0540 paid for: `revoke … from anon,              */
/* authenticated` on a function whose grant came from PUBLIC reported REVOKE   */
/* and changed nothing.                                                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_anon_off text[] := array[
    'admission_active_stages', 'admission_age_ok', 'admission_entry_stages', 'admission_fee_lines',
    'admission_receipt_template_for', 'admission_stages', 'apply_due_student_deactivations', 'apply_fee_category_reallocation',
    'approval_candidates', 'approval_route', 'assign_cancellation_no', 'assign_reco_no',
    'assign_wallet_no', 'chat_conversation_send_blocked', 'chat_is_blocked', 'chat_roles_may_interact',
    'check_fee_receipt_instrument', 'check_receipt_against_tenders', 'check_receipt_tenders', 'check_wallet_entry',
    'clear_provisional_promotions', 'count_leave_days', 'document_template_kind', 'effective_leave_policy',
    'ensure_parent_role', 'exam_activity_score', 'exam_batch_status', 'exam_clone',
    'exam_current_remarks', 'exam_default_term', 'exam_entry_mode_for_activity', 'exam_eval_formula',
    'exam_final_results', 'exam_grade_scale', 'exam_notification_batch', 'exam_notifications_due',
    'exam_passfail_config', 'exam_presence_scores_zero', 'exam_publication_recipients', 'exam_publish',
    'exam_rank_config', 'exam_recalc_map', 'exam_recalc_subject', 'exam_reorder_activities',
    'exam_reorder_assessments', 'exam_reorder_subject_maps', 'exam_result_published', 'exam_results',
    'exam_save_remark', 'exam_scale_for_activity', 'exam_scale_for_map', 'fee_approval_chain',
    'fee_document_template_for', 'finalize_leave_request', 'grade_for', 'guard_cancellation_request',
    'guard_receipt_wallet_columns', 'guard_wallet_entry_immutable', 'guard_wallet_refund_allocation', 'iam_apply_default_scopes',
    'iam_contract_matrix', 'iam_explain_scope', 'iam_grant_scopes', 'iam_legacy_map',
    'iam_rls_apply_report', 'iam_rls_set', 'iam_rls_status', 'iam_scope_coverage',
    'iam_scope_ungenerated', 'iam_set_grant_scope', 'iam_shadow_report', 'iam_tree_summary',
    'iam_vocabulary', 'is_fee_document', 'issue_fee_certificate_no', 'leave_year_bounds',
    'leave_year_for', 'library_cancel_stock_verification_session', 'library_collect_fine', 'library_complete_stock_verification_scan',
    'library_create_purchase_order', 'library_create_purchase_request', 'library_create_reservation', 'library_decide_stock_verification',
    'library_issue_book', 'library_receive_grn', 'library_renew_loan', 'library_report_damaged',
    'library_report_lost', 'library_resolve_lost_damaged_copy', 'library_return_book', 'library_scan_stock_verification',
    'library_start_stock_verification_session', 'library_transfer_copies', 'match_admission_siblings', 'match_admission_staff_parents',
    'match_student_siblings', 'match_student_staff_parents', 'memberships_for', 'message_approval_allows_self',
    'message_approval_route', 'my_child_report_design', 'my_child_result_lines', 'my_child_result_summary',
    'my_grade_bands', 'next_admission_number', 'next_biometric_pin', 'next_document_no',
    'next_fee_challan_no', 'next_fee_receipt_no', 'next_fee_targeted_no', 'next_letter_no',
    'next_series_no', 'next_tc_no', 'notice_visible_to_me', 'number_series_defaults',
    'numbering_designs', 'numbering_target_options', 'payment_gateway_options', 'payment_linked_account_options',
    'portal_approve_enquiry', 'portal_issue_credential', 'portal_issue_credential_raw', 'post_wallet_payout',
    'preview_series_no', 'preview_series_run', 'promote_students', 'receipt_template_for',
    'recheck_admission_siblings', 'recheck_admission_staff_parents', 'recheck_school_admission_siblings', 'recheck_school_admission_staff_parents',
    'recheck_school_student_family', 'recheck_student_family', 'record_face_punch', 'record_fee_due_date_change',
    'resolve_number_series', 'resolve_payment_route', 'revert_promotions', 'school_session_token',
    'school_takes_payments_online', 'seed_certificate_no_token', 'seed_report_card_tokens', 'seed_school_defaults',
    'seed_signatory_tokens', 'seed_tenant_settings', 'series_dimension_name', 'series_highest_issued',
    'series_student_category', 'set_template_series', 'student_document_checklist', 'student_document_compliance',
    'student_takes_subject', 'student_wallet_id', 'students_missing_document', 'sync_fee_instrument_use',
    'sync_student_wallet', 'sync_wallet_from_receipt', 'template_number_claims', 'template_number_runs',
    'template_page_key', 'template_series_doc_type', 'tenant_archive_bank_account', 'tenant_bank_accounts',
    'tenant_save_bank_account', 'term_grade_scale', 'transfer_student_wallet'
  ];
  v_auth_off text[] := array[
    'apply_due_student_deactivations', 'chat_is_blocked', 'chat_roles_may_interact', 'exam_default_term',
    'exam_notification_batch', 'exam_notifications_due', 'finalize_leave_request', 'grade_for',
    'iam_apply_default_scopes', 'iam_contract_matrix', 'iam_explain_scope', 'iam_grant_scopes',
    'iam_legacy_map', 'iam_rls_apply_report', 'iam_rls_set', 'iam_rls_status',
    'iam_scope_coverage', 'iam_scope_ungenerated', 'iam_set_grant_scope', 'iam_shadow_report',
    'iam_tree_summary', 'iam_vocabulary', 'match_admission_siblings', 'match_admission_staff_parents',
    'match_student_siblings', 'match_student_staff_parents', 'memberships_for', 'next_admission_number',
    'next_document_no', 'next_fee_challan_no', 'next_fee_receipt_no', 'next_fee_targeted_no',
    'next_tc_no', 'portal_issue_credential_raw', 'record_face_punch', 'seed_certificate_no_token',
    'seed_report_card_tokens', 'seed_school_defaults', 'seed_signatory_tokens', 'seed_tenant_settings'
  ];
  v_bad text;
begin
  -- 1. anon is out, everywhere on the list.
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any(v_anon_off)
     and has_function_privilege('anon', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception '0543: anon can still execute: %', v_bad;
  end if;

  -- 2. authenticated is out on the subset that asked for it.
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any(v_auth_off)
     and has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception '0543: authenticated can still execute: %', v_bad;
  end if;

  -- 3. ...and KEPT everywhere else on the list. This is the half that would
  --    break screens if it were wrong, so it fails the migration rather than
  --    being discovered by a user.
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any(v_anon_off)
     and not (p.proname = any(v_auth_off))
     and not has_function_privilege('authenticated', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception '0543: authenticated LOST execute on: %', v_bad;
  end if;

  -- 4. service_role is untouched — the sweep, the worker and the admin client
  --    all go through it.
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname = any(v_anon_off)
     and not has_function_privilege('service_role', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception '0543: service_role LOST execute on: %', v_bad;
  end if;

  -- 5. The control group: the public admission portal is anon BY DESIGN and
  --    must be exactly as it was. If the sweep reached these, it reached too
  --    far.
  select string_agg(p.oid::regprocedure::text, ', ') into v_bad
    from pg_proc p
   where p.pronamespace = 'public'::regnamespace
     and p.proname in ('portal_apply', 'portal_config', 'portal_sign_in',
                       'portal_enquiry_form', 'portal_submit_enquiry',
                       'school_by_subdomain')
     and not has_function_privilege('anon', p.oid, 'EXECUTE');
  if v_bad is not null then
    raise exception '0543: the sweep broke the public portal: %', v_bad;
  end if;

  raise notice '0543: anon is out on 168, authenticated on 41, and the portal still opens.';
end $$;

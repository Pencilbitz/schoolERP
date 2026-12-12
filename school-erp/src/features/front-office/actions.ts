'use server';

import { revalidatePath } from 'next/cache';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { eqOperand } from '@/lib/db/filter-text';
import { recordAudit } from '@/lib/audit';
import { schoolClockTime } from '@/lib/school-time';
import { requirePage } from '@/lib/auth/session';
import { notifyRole, notifyUsers } from '@/features/notifications/actions';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import type { FrontOfficeSettingsRow } from '@/types/database';
import {
  asStringArray,
  assignEnquirySchema,
  blacklistSchema,
  checkOutVisitorSchema,
  collectCourierSchema,
  emergencyGatePassSchema,
  ENQUIRY_STATUS_TRANSITIONS,
  enquirySchema,
  frontOfficeSettingsSchema,
  gatePassApprovalDecisionSchema,
  gatePassSchema,
  registerVisitorSchema,
  removeBlacklistEntrySchema,
  updateEnquiryStatusSchema,
  verifyGatePassExitSchema,
} from '@/features/front-office/schema';

/**
 * Front Office — FO-1.
 *
 * Every mutation logs through the existing audit trail (`recordAudit`, 0011)
 * and the existing notification centre (`notifyUsers`/`notifyRole`, 0012)
 * rather than a module-specific copy of either. `requirePage('front_office', …)`
 * is the same grant for every screen — 'approve' is reserved for gate-pass
 * sign-off (§2 of migration 0154's header); everything else, including the
 * blacklist and the settings screen, is 'edit'.
 */

const PATHS = [
  '/front-office',
  '/front-office/visitors',
  '/front-office/gate-pass',
  '/front-office/enquiries',
  '/front-office/blacklist',
];

function refresh(extra?: string) {
  for (const path of PATHS) revalidatePath(path);
  if (extra) revalidatePath(extra);
}

async function getSettings(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<FrontOfficeSettingsRow> {
  const { data, error } = await supabase
    .from('front_office_settings')
    .select('*')
    .eq('school_id', schoolId)
    .single();

  if (error || !data) {
    return {
      id: 'default',
      school_id: schoolId,
      expected_visit_duration_minutes: 60,
      notify_host_on_registration: true,
      block_on_blacklist_match: true,
      blacklist_match_fields: ['name', 'id_proof_no'],
      blacklist_alert_admin: true,
      blacklist_alert_security: true,
      security_role_id: null,
      gate_pass_types: ['student', 'staff', 'visitor'],
      gate_pass_workflow: {},
      emergency_override_roles: [],
      require_qr: true,
      visitor_required_fields: ['name', 'contact', 'purpose', 'host_id'],
      visitor_badge_fields: ['name', 'purpose', 'host_name', 'badge_no'],
      overdue_threshold_minutes: 30,
      enquiry_types: ['admission', 'general', 'complaint', 'courier', 'other'],
      default_sla_hours: 24,
      sla_reminder_enabled: true,
      sla_escalation_enabled: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as unknown as FrontOfficeSettingsRow;
  }
  
  return data;
}

/* -------------------------------------------------------------------------- */
/* Visitors                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Register (or re-register) a visitor.
 *
 * Blacklist screening runs before anything is written — a match stops the
 * registration outright rather than creating a visit log and then undoing it.
 * The visitor master is found-or-created by contact number so a repeat
 * visitor gets one growing history instead of a new row every time.
 */
/**
 * The employee behind a login.
 *
 * Half of this module addresses people by PROFILE id — the host of a visit, the
 * clerk an enquiry is assigned to — because that is what the in-app bell needs.
 * The alert dispatcher addresses employees by `staff.id`, because that is what
 * a rule narrowed to a department can be checked against. This is the one hop
 * between them, and it returns an empty list rather than null when it fails:
 * an empty list means "name nobody", which the dispatcher reads as silence,
 * and silence is the right answer when the person cannot be identified. The
 * alternative — passing nothing — would let the rule's audience expand to
 * every employee in the school.
 */
async function staffFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  profileId: string | null | undefined,
): Promise<string[]> {
  if (!profileId) return [];
  const { data } = await supabase
    .from('staff')
    .select('id')
    .eq('profile_id', profileId)
    .maybeSingle();
  return data ? [data.id] : [];
}

/**
 * The host of a visit: who to tell, and the name the message calls them.
 *
 * The check-in SMS reads "… to see {{host_name}} regarding …" and was sent
 * with that blank empty, so the host's phone said "to see  regarding". The
 * staff record's name is the one the school knows them by; a host with no
 * staff row, an office login, falls back to the name on their profile.
 */
async function hostFor(
  supabase: Awaited<ReturnType<typeof createClient>>,
  profileId: string | null | undefined,
): Promise<{ staffIds: string[]; name: string }> {
  if (!profileId) return { staffIds: [], name: '' };
  const { data: staff } = await supabase
    .from('staff')
    .select('id, first_name, last_name')
    .eq('profile_id', profileId)
    .maybeSingle();
  const staffIds = staff ? [staff.id] : [];
  const staffName = staff ? [staff.first_name, staff.last_name].filter(Boolean).join(' ') : '';
  if (staffName) return { staffIds, name: staffName };

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', profileId)
    .maybeSingle();
  return { staffIds, name: profile?.full_name ?? '' };
}

export async function registerVisitor(
  input: unknown,
): Promise<ActionResult<{ visitorId: string; logId: string; checkInAt: string; badgeNo: string | null; purpose: string; hostId: string }>> {
  const parsed = registerVisitorSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();
    const settings = await getSettings(supabase, session.schoolId);

    if (settings.block_on_blacklist_match) {
      const matchFields = asStringArray(settings.blacklist_match_fields);
      const { data: active } = await supabase
        .from('front_office_blacklist')
        .select('id, name, id_proof_no, reason')
        .eq('school_id', session.schoolId)
        .is('removed_at', null);

      const nameNorm = values.name.trim().toLowerCase();
      const hit = (active ?? []).find((row) => {
        if (matchFields.includes('name') && row.name.trim().toLowerCase() === nameNorm) {
          return true;
        }
        if (
          matchFields.includes('id_proof_no') &&
          values.id_proof_no &&
          row.id_proof_no &&
          row.id_proof_no === values.id_proof_no
        ) {
          return true;
        }
        return false;
      });

      if (hit) {
        await recordAudit({
          action: 'reject',
          entityType: 'front_office_visitor',
          entityLabel: values.name,
          summary: `Blocked at registration — blacklist match: ${hit.reason}`,
        });

        if (settings.blacklist_alert_admin) {
          await notifyRole({
            role: 'admin',
            title: 'Blocked visitor registration',
            body: `${values.name} matched a blacklist entry: ${hit.reason}`,
            kind: 'error',
            category: 'front_office',
          });
        }
        if (settings.blacklist_alert_security && settings.security_role_id) {
          await notifyRole({
            roleId: settings.security_role_id,
            title: 'Blocked visitor registration',
            body: `${values.name} matched a blacklist entry: ${hit.reason}`,
            kind: 'error',
            category: 'front_office',
          });
        }

        // `_blacklist` is a marker key, not a field on the form — the UI reads
        // it to render the blocking modal instead of an inline field error.
        return fail(
          `This visitor matches a blacklist record. Reason: ${hit.reason}. Registration cannot continue.`,
          { _blacklist: [hit.reason] },
        );
      }
    }

    const { data: existing } = await supabase
      .from('front_office_visitors')
      .select('id')
      .eq('school_id', session.schoolId)
      .eq('contact', values.contact)
      .maybeSingle();

    let visitorId = existing?.id ?? null;
    if (!visitorId) {
      const { data: created, error: createError } = await supabase
        .from('front_office_visitors')
        .insert({
          school_id: session.schoolId,
          name: values.name,
          contact: values.contact,
          id_proof_type: values.id_proof_type ?? null,
          id_proof_no: values.id_proof_no,
          photo_url: values.photo_url,
          vehicle_number: values.vehicle_number,
        })
        .select('id')
        .single();

      if (createError || !created) return failed(createError, { action: 'hit' });
      visitorId = created.id;
    }

    const { data: badgeNo } = await supabase.rpc('next_front_office_number', {
      p_school_id: session.schoolId,
      p_doc_type: 'visitor_badge',
    });

    const { data: log, error: logError } = await supabase
      .from('front_office_visitor_logs')
      .insert({
        school_id: session.schoolId,
        visitor_id: visitorId,
        host_id: values.host_id,
        department_id: values.department_id,
        purpose: values.purpose,
        expected_duration_minutes:
          values.expected_duration_minutes ?? settings.expected_visit_duration_minutes,
        badge_no: badgeNo ?? null,
        created_by: session.userId,
      })
      .select('id, check_in_at, badge_no')
      .single();

    if (logError || !log) return failed(logError, { action: 'hit' });

    await recordAudit({
      action: 'create',
      entityType: 'front_office_visitor_log',
      entityId: log.id,
      entityLabel: values.name,
      summary: `Visitor registered — meeting for ${values.purpose}`,
    });

    if (settings.notify_host_on_registration) {
      await notifyUsers({
        userIds: [values.host_id],
        title: `${values.name} is here to see you`,
        body: values.purpose,
        kind: 'info',
        category: 'front_office',
        link: `/front-office/visitors/${visitorId}`,
        entityType: 'front_office_visitor_log',
        entityId: log.id,
      });
    }

    /**
     * And the alert, which is a different thing from the bell above.
     *
     * `notify_host_on_registration` puts a line in the host's in-app centre if
     * they happen to be looking at the ERP. The alert is what reaches them on
     * the phone they are actually holding, on the channels the school chose,
     * and it is switched on separately — a school that wants neither has two
     * switches to find, which is one more than ideal and far better than a
     * visitor arriving unannounced because the two were merged.
     */
    const host = await hostFor(supabase, values.host_id);
    notifyAlert('visitor.checked_in', {
      staffIds: host.staffIds,
      entity: { type: 'front_office_visitor_log', id: log.id },
      link: `/front-office/visitors/${visitorId}`,
      vars: {
        visitor_name: values.name,
        host_name: host.name,
        purpose: values.purpose,
        time: schoolClockTime(log.check_in_at),
      },
    });

    refresh();
    return ok({
      visitorId,
      logId: log.id,
      checkInAt: log.check_in_at,
      badgeNo: log.badge_no,
      purpose: values.purpose,
      hostId: values.host_id,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'hit' });
  }
}

/** Check if a visitor already exists by contact or ID proof number. */
export async function checkExistingVisitor(
  contact: string,
  idProofNo: string | null,
): Promise<ActionResult<{ id: string; name: string; contact: string; id_proof_type: string | null; id_proof_no: string | null; photo_url: string | null; last_visit?: { host_id: string | null; check_in_at: string } } | null>> {
  try {
    const session = await requirePage('front_office', 'view');
    const supabase = await createClient();

    let query = supabase.from('front_office_visitors').select('id, name, contact, id_proof_type, id_proof_no, photo_url').eq('school_id', session.schoolId);
    
    if (contact && idProofNo) {
      // Quoted: an identity-proof number carrying a comma or a bracket is
      // PostgREST grammar, and the lookup answered 400 rather than "no match".
      query = query.or(
        `contact.eq.${eqOperand(contact)},id_proof_no.eq.${eqOperand(idProofNo)}`,
      );
    } else if (contact) {
      query = query.eq('contact', contact);
    } else if (idProofNo) {
      query = query.eq('id_proof_no', idProofNo);
    } else {
      return ok(null);
    }

    const { data: existing } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle();

    if (!existing) return ok(null);

    const { data: lastVisit } = await supabase
      .from('front_office_visitor_logs')
      .select('host_id, check_in_at')
      .eq('visitor_id', existing.id)
      .order('check_in_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    return ok({
      ...existing,
      last_visit: lastVisit || undefined,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'checkExistingVisitor' });
  }
}

/** Check-out. Refuses a visitor who has already checked out. */
export async function checkOutVisitor(input: unknown): Promise<ActionResult<null>> {
  const parsed = checkOutVisitorSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: log } = await supabase
      .from('front_office_visitor_logs')
      .select('id, status, host_id, visitor_id')
      .eq('id', parsed.data.logId)
      .maybeSingle();

    if (!log) return fail('Visit not found.');
    if (log.status !== 'on_campus') return fail('This visitor has already checked out.');

    const { error } = await supabase
      .from('front_office_visitor_logs')
      .update({ check_out_at: new Date().toISOString(), status: 'checked_out' })
      .eq('id', log.id);

    if (error) return failed(error, { action: 'checkOutVisitor' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_visitor_log',
      entityId: log.id,
      summary: 'Visitor checked out',
    });

    // The host, and only the host: "your visitor has left the building" is
    // information for the person who was expecting them, not for the school.
    const { data: visitor } = await supabase
      .from('front_office_visitors')
      .select('name')
      .eq('id', log.visitor_id)
      .maybeSingle();

    notifyAlert('visitor.checked_out', {
      staffIds: await staffFor(supabase, log.host_id),
      entity: { type: 'front_office_visitor_log', id: log.id },
      link: '/front-office/visitors',
      vars: {
        visitor_name: visitor?.name ?? 'Your visitor',
        time: schoolClockTime(new Date()),
      },
    });

    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'checkOutVisitor' });
  }
}

/* -------------------------------------------------------------------------- */
/* Gate passes                                                                 */
/* -------------------------------------------------------------------------- */

/** Reads front_office_settings.gate_pass_workflow, written by the settings form. */
function workflowFor(settings: FrontOfficeSettingsRow, personType: string): string[] {
  const workflow = settings.gate_pass_workflow as Record<string, unknown> | null;
  return asStringArray(workflow?.[personType]);
}

/** Requests a pass and seeds its configured approval steps (possibly none). */
export async function createGatePass(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = gatePassSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();
    const settings = await getSettings(supabase, session.schoolId);
    const steps = workflowFor(settings, values.person_type);

    const { data: passNo } = await supabase.rpc('next_front_office_number', {
      p_school_id: session.schoolId,
      p_doc_type: 'gate_pass',
    });

    const { data: pass, error } = await supabase
      .from('front_office_gate_passes')
      .insert({
        school_id: session.schoolId,
        pass_no: passNo ?? '',
        person_type: values.person_type,
        person_id: values.person_id,
        reason: values.reason,
        valid_from: values.valid_from,
        valid_to: values.valid_to,
        status: steps.length > 0 ? 'pending' : 'approved',
        requested_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !pass) return failed(error, { action: 'createGatePass' });

    if (steps.length > 0) {
      const { error: stepsError } = await supabase.from('front_office_gate_pass_approvals').insert(
        steps.map((role, index) => ({
          school_id: session.schoolId,
          gate_pass_id: pass.id,
          step_no: index + 1,
          approver_role: role,
        })),
      );
      if (stepsError) return failed(stepsError, { action: 'createGatePass' });
    }

    await recordAudit({
      action: 'create',
      entityType: 'front_office_gate_pass',
      entityId: pass.id,
      entityLabel: passNo ?? undefined,
      summary: `Gate pass requested — ${values.reason}`,
    });

    refresh('/front-office/gate-pass');
    return ok({ id: pass.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createGatePass' });
  }
}

/**
 * Decide one step of a pass's approval trail.
 *
 * A rejection at any step rejects the whole pass. An approval flips the pass
 * to `approved` only once every step has been decided — deciding step 1 of 2
 * leaves the pass `pending` on step 2.
 */
export async function decideGatePassApproval(input: unknown): Promise<ActionResult<null>> {
  const parsed = gatePassApprovalDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'approve');
    const supabase = await createClient();

    const { data: approval } = await supabase
      .from('front_office_gate_pass_approvals')
      .select('id, gate_pass_id, decision')
      .eq('id', values.approvalId)
      .maybeSingle();

    if (!approval) return fail('Approval step not found.');
    if (approval.decision !== 'pending') return fail('This step has already been decided.');

    const { error } = await supabase
      .from('front_office_gate_pass_approvals')
      .update({
        decision: values.decision,
        decided_at: new Date().toISOString(),
        approver_id: session.userId,
        reason: values.reason,
      })
      .eq('id', approval.id);

    if (error) return failed(error, { action: 'decideGatePassApproval' });

    if (values.decision === 'rejected') {
      await supabase
        .from('front_office_gate_passes')
        .update({ status: 'rejected' })
        .eq('id', approval.gate_pass_id);
    } else {
      const { count } = await supabase
        .from('front_office_gate_pass_approvals')
        .select('id', { count: 'exact', head: true })
        .eq('gate_pass_id', approval.gate_pass_id)
        .eq('decision', 'pending');

      if ((count ?? 0) === 0) {
        await supabase
          .from('front_office_gate_passes')
          .update({ status: 'approved' })
          .eq('id', approval.gate_pass_id);
      }
    }

    await recordAudit({
      action: values.decision === 'approved' ? 'approve' : 'reject',
      entityType: 'front_office_gate_pass',
      entityId: approval.gate_pass_id,
      summary: values.reason ?? undefined,
    });

    refresh('/front-office/gate-pass');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'decideGatePassApproval' });
  }
}

/**
 * Admin/Principal override, mandatory reason, skips straight to `approved`.
 *
 * Gated on the same 'approve' grant every other sign-off needs — the settings
 * screen's `emergency_override_roles` decides which roles the UI *offers*
 * this button to, not a second authorisation path RLS knows nothing about.
 */
export async function emergencyOverrideGatePass(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = emergencyGatePassSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'approve');
    const supabase = await createClient();

    const { data: passNo } = await supabase.rpc('next_front_office_number', {
      p_school_id: session.schoolId,
      p_doc_type: 'gate_pass',
    });

    const { data: pass, error } = await supabase
      .from('front_office_gate_passes')
      .insert({
        school_id: session.schoolId,
        pass_no: passNo ?? '',
        person_type: values.person_type,
        person_id: values.person_id,
        reason: values.reason,
        valid_from: values.valid_from,
        valid_to: values.valid_to,
        status: 'approved',
        is_emergency: true,
        emergency_reason: values.emergency_reason,
        requested_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !pass) return failed(error, { action: 'emergencyOverrideGatePass' });

    await supabase.from('front_office_gate_pass_approvals').insert({
      school_id: session.schoolId,
      gate_pass_id: pass.id,
      step_no: 1,
      approver_role: 'emergency_override',
      approver_id: session.userId,
      decision: 'approved',
      decided_at: new Date().toISOString(),
      reason: values.emergency_reason,
    });

    await recordAudit({
      action: 'approve',
      entityType: 'front_office_gate_pass',
      entityId: pass.id,
      summary: `Emergency override — ${values.emergency_reason}`,
    });

    refresh('/front-office/gate-pass');
    return ok({ id: pass.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'emergencyOverrideGatePass' });
  }
}

/** Security marks the exit. Refuses an unapproved, already-used or expired pass. */
export async function verifyGatePassExit(input: unknown): Promise<ActionResult<null>> {
  const parsed = verifyGatePassExitSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: pass } = await supabase
      .from('front_office_gate_passes')
      .select('id, status, valid_to')
      .eq('id', parsed.data.passId)
      .maybeSingle();

    if (!pass) return fail('Gate pass not found.');
    if (pass.status === 'used') return fail('This pass has already been used.');
    if (pass.status !== 'approved') return fail('This pass is not approved yet.');

    if (new Date(pass.valid_to) < new Date()) {
      await supabase.from('front_office_gate_passes').update({ status: 'expired' }).eq('id', pass.id);
      return fail('This pass has expired.');
    }

    const { error } = await supabase
      .from('front_office_gate_passes')
      .update({
        status: 'used',
        exit_verified_by: session.userId,
        exit_at: new Date().toISOString(),
      })
      .eq('id', pass.id);

    if (error) return failed(error, { action: 'verifyGatePassExit' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_gate_pass',
      entityId: pass.id,
      summary: 'Exit verified at gate',
    });

    refresh('/front-office/gate-pass');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'verifyGatePassExit' });
  }
}

/* -------------------------------------------------------------------------- */
/* Blacklist                                                                   */
/* -------------------------------------------------------------------------- */

export async function addBlacklistEntry(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = blacklistSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: entry, error } = await supabase
      .from('front_office_blacklist')
      .insert({
        school_id: session.schoolId,
        name: values.name,
        id_proof_no: values.id_proof_no,
        reason: values.reason,
        visitor_id: values.visitor_id,
        added_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !entry) return failed(error, { action: 'addBlacklistEntry' });

    await recordAudit({
      action: 'create',
      entityType: 'front_office_blacklist',
      entityId: entry.id,
      entityLabel: values.name,
      summary: `Blacklisted — ${values.reason}`,
    });

    refresh('/front-office/blacklist');
    return ok({ id: entry.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'addBlacklistEntry' });
  }
}

/** Soft-removal — the entry (and the fact it once existed) stays on the record. */
export async function removeBlacklistEntry(input: unknown): Promise<ActionResult<null>> {
  const parsed = removeBlacklistEntrySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('front_office_blacklist')
      .select('id, name, removed_at')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (!existing) return fail('Blacklist entry not found.');
    if (existing.removed_at) return fail('This entry has already been removed.');

    const { error } = await supabase
      .from('front_office_blacklist')
      .update({ removed_at: new Date().toISOString(), removed_by: session.userId })
      .eq('id', existing.id);

    if (error) return failed(error, { action: 'removeBlacklistEntry' });

    await recordAudit({
      action: 'delete',
      entityType: 'front_office_blacklist',
      entityId: existing.id,
      entityLabel: existing.name,
      summary: 'Removed from blacklist',
    });

    refresh('/front-office/blacklist');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'removeBlacklistEntry' });
  }
}

/* -------------------------------------------------------------------------- */
/* Enquiries — Courier/Parcel is `type: 'courier'`, not a separate flow        */
/* -------------------------------------------------------------------------- */

export async function createEnquiry(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = enquirySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();
    const settings = await getSettings(supabase, session.schoolId);

    const { data: enquiryNo } = await supabase.rpc('next_front_office_number', {
      p_school_id: session.schoolId,
      p_doc_type: 'enquiry',
    });

    const slaDueAt = new Date(
      Date.now() + settings.default_sla_hours * 60 * 60 * 1000,
    ).toISOString();

    const { data: enquiry, error } = await supabase
      .from('front_office_enquiries')
      .insert({
        school_id: session.schoolId,
        enquiry_no: enquiryNo ?? '',
        type: values.type,
        enquirer_name: values.enquirer_name,
        contact: values.contact,
        details: values.details,
        assigned_to: values.assigned_to,
        sla_due_at: slaDueAt,
        courier_item: values.type === 'courier' ? values.courier_item : null,
        courier_received_from: values.type === 'courier' ? values.courier_received_from : null,
        courier_addressed_to: values.type === 'courier' ? values.courier_addressed_to : null,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error || !enquiry) return failed(error, { action: 'createEnquiry' });

    await recordAudit({
      action: 'create',
      entityType: 'front_office_enquiry',
      entityId: enquiry.id,
      entityLabel: values.enquirer_name,
      summary: `Enquiry logged — ${values.type}`,
    });

    if (values.assigned_to) {
      await notifyUsers({
        userIds: [values.assigned_to],
        title: `New enquiry assigned — ${values.enquirer_name}`,
        body: values.details ?? undefined,
        kind: 'info',
        category: 'front_office',
        link: `/front-office/enquiries/${enquiry.id}`,
        entityType: 'front_office_enquiry',
        entityId: enquiry.id,
      });
    }

    /**
     * Aimed at whoever has to answer it.
     *
     * Unassigned, this names nobody and the alert records that it sent
     * nothing — which is the truth, and visible on the alerts screen, rather
     * than a message to two hundred employees about an enquiry none of them
     * owns.
     */
    notifyAlert(
      values.type === 'complaint' ? 'frontoffice.complaint_logged' : 'frontoffice.enquiry_logged',
      {
        staffIds: await staffFor(supabase, values.assigned_to),
        entity: { type: 'front_office_enquiry', id: enquiry.id },
        link: `/front-office/enquiries/${enquiry.id}`,
        vars: {
          contact_name: values.enquirer_name,
          reference: enquiryNo ?? '',
        },
      },
    );

    refresh('/front-office/enquiries');
    return ok({ id: enquiry.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createEnquiry' });
  }
}

export async function assignEnquiry(input: unknown): Promise<ActionResult<null>> {
  const parsed = assignEnquirySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('front_office_enquiries')
      .update({ assigned_to: values.assigned_to })
      .eq('id', values.id);

    if (error) return failed(error, { action: 'assignEnquiry' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_enquiry',
      entityId: values.id,
      summary: 'Enquiry assigned',
    });

    await notifyUsers({
      userIds: [values.assigned_to],
      title: 'An enquiry was assigned to you',
      kind: 'info',
      category: 'front_office',
      link: `/front-office/enquiries/${values.id}`,
      entityType: 'front_office_enquiry',
      entityId: values.id,
    });

    refresh('/front-office/enquiries');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignEnquiry' });
  }
}

/** Only the moves in ENQUIRY_STATUS_TRANSITIONS are allowed. */
export async function updateEnquiryStatus(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateEnquiryStatusSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: enquiry } = await supabase
      .from('front_office_enquiries')
      .select('id, status')
      .eq('id', values.id)
      .maybeSingle();

    if (!enquiry) return fail('Enquiry not found.');

    const allowed = ENQUIRY_STATUS_TRANSITIONS[enquiry.status];
    if (!allowed.includes(values.status)) {
      return fail(`An enquiry cannot move from "${enquiry.status}" to "${values.status}".`);
    }

    const { error } = await supabase
      .from('front_office_enquiries')
      .update({ status: values.status })
      .eq('id', enquiry.id);

    if (error) return failed(error, { action: 'updateEnquiryStatus' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_enquiry',
      entityId: enquiry.id,
      before: { status: enquiry.status },
      after: { status: values.status },
      summary: `Status moved to ${values.status}`,
    });

    refresh('/front-office/enquiries');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateEnquiryStatus' });
  }
}

/** Manual "this is overdue" nudge — the dashboard/report surface the breach; this notifies. */
export async function escalateEnquiry(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();
    const settings = await getSettings(supabase, session.schoolId);

    if (!settings.sla_escalation_enabled) {
      return fail('SLA escalation is turned off in Front Office settings.');
    }

    const { data: enquiry } = await supabase
      .from('front_office_enquiries')
      .select('id, enquiry_no, enquirer_name, assigned_to, status')
      .eq('id', id)
      .maybeSingle();

    if (!enquiry) return fail('Enquiry not found.');
    if (enquiry.status === 'resolved' || enquiry.status === 'closed') {
      return fail('This enquiry is already closed out.');
    }

    await notifyRole({
      role: 'admin',
      title: `Enquiry ${enquiry.enquiry_no} has breached its SLA`,
      body: `From ${enquiry.enquirer_name}, still "${enquiry.status}".`,
      kind: 'warning',
      category: 'front_office',
    });

    if (enquiry.assigned_to) {
      await notifyUsers({
        userIds: [enquiry.assigned_to],
        title: `Enquiry ${enquiry.enquiry_no} has breached its SLA`,
        kind: 'warning',
        category: 'front_office',
        link: `/front-office/enquiries/${enquiry.id}`,
        entityType: 'front_office_enquiry',
        entityId: enquiry.id,
      });
    }

    await recordAudit({
      action: 'update',
      entityType: 'front_office_enquiry',
      entityId: enquiry.id,
      summary: 'Escalated — SLA breached',
    });

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'escalateEnquiry' });
  }
}

/** Records who picked up a parcel. A courier-only terminal action, not a generic status edit. */
export async function collectCourier(input: unknown): Promise<ActionResult<null>> {
  const parsed = collectCourierSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { data: enquiry } = await supabase
      .from('front_office_enquiries')
      .select('id, type, status')
      .eq('id', values.id)
      .maybeSingle();

    if (!enquiry) return fail('Enquiry not found.');
    if (enquiry.type !== 'courier') return fail('This is not a courier entry.');
    if (enquiry.status === 'resolved' || enquiry.status === 'closed') {
      return fail('This parcel has already been marked collected.');
    }

    const { error } = await supabase
      .from('front_office_enquiries')
      .update({
        courier_collected_by: values.courier_collected_by,
        courier_collected_at: new Date().toISOString(),
        status: 'resolved',
      })
      .eq('id', enquiry.id);

    if (error) return failed(error, { action: 'collectCourier' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_enquiry',
      entityId: enquiry.id,
      summary: `Parcel collected by ${values.courier_collected_by}`,
    });

    refresh('/front-office/enquiries');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'collectCourier' });
  }
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                    */
/* -------------------------------------------------------------------------- */

export async function updateFrontOfficeSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = frontOfficeSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('front_office', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('front_office_settings')
      .update(values)
      .eq('school_id', session.schoolId);

    if (error) return failed(error, { action: 'updateFrontOfficeSettings' });

    await recordAudit({
      action: 'update',
      entityType: 'front_office_settings',
      summary: 'Front Office settings updated',
    });

    revalidatePath('/settings/front-office', 'layout');
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateFrontOfficeSettings' });
  }
}

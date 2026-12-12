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
import { likeOperand } from '@/lib/db/filter-text';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import type { DisciplineSettingsRow } from '@/types/database';
import type { DisciplineStudent } from '@/features/discipline/student-picker';
import {
  approveIncidentActionSchema,
  closeIncidentSchema,
  createIncidentSchema,
  deactivateIncidentTypeSchema,
  disciplineSettingsSchema,
  incidentTypeSchema,
  recordIncidentActionSchema,
  reviewIncidentSchema,
  setIncidentVisibilitySchema,
  updateIncidentTypeSchema,
  type EscalationRule,
} from '@/features/discipline/schema';

/**
 * Discipline — incidents, reviews and actions (page key `discipline`).
 *
 * Every mutation logs through the existing audit trail (`recordAudit`, 0011)
 * rather than a module-specific copy of it, same as front office.
 */

const PATHS = ['/discipline', '/discipline/incidents', '/discipline/reports'];

function refresh(extra?: string) {
  for (const path of PATHS) revalidatePath(path);
  if (extra) revalidatePath(extra);
}

const DEFAULT_ESCALATION_RULES: EscalationRule[] = [
  { count: 3, severity: 'moderate', window: 'term', escalate_to: 'principal_review' },
];

async function getSettings(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<DisciplineSettingsRow> {
  const { data } = await supabase
    .from('discipline_settings')
    .select('*')
    .eq('school_id', schoolId)
    .single();

  if (data) return data;

  return {
    id: 'default',
    school_id: schoolId,
    escalation_rules: DEFAULT_ESCALATION_RULES,
    principal_review_role_id: null,
    notify_reporter_on_status_change: true,
    notify_on_escalation: true,
    updated_at: new Date().toISOString(),
  } as unknown as DisciplineSettingsRow;
}

/*
  Was `escapeFilterText`, which backslash-escaped `,()%*` and did not work:
  PostgREST has no backslash escape at this level, so an escaped comma fails
  to parse exactly as a bare one does. Searching for a student whose name
  carries a comma answered 400 for as long as that function existed. Quoting
  is the mechanism that does work — see `lib/db/filter-text`.
*/

/* -------------------------------------------------------------------------- */
/* Students                                                                    */
/* -------------------------------------------------------------------------- */

export async function searchStudentsForIncident(
  query: string,
): Promise<ActionResult<DisciplineStudent[]>> {
  try {
    const session = await requirePage('discipline', 'view');
    const trimmed = query.trim();
    if (trimmed.length < 2) return ok([]);

    const supabase = await createClient();
    const like = likeOperand(trimmed);
    const { data, error } = await supabase
      .from('students')
      .select('id, first_name, last_name, admission_no, class_name, section')
      .eq('school_id', session.schoolId)
      // Active only. Incidents ALREADY recorded against a student who has since
      // left stay readable — `queries.ts` resolves those names by id and does
      // not filter — but a new one is raised about somebody on the roll.
      .eq('status', 'active')
      .or(`first_name.ilike.${like},last_name.ilike.${like},admission_no.ilike.${like}`)
      .order('class_name', { nullsFirst: false })
      .order('section', { nullsFirst: false })
      .order('roll_no', { nullsFirst: false })
      .order('first_name', { nullsFirst: false })
      .limit(10);

    if (error) return failed(error, { action: 'searchStudentsForIncident' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        fullName: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        className: row.class_name,
        section: row.section,
      })),
    );
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'searchStudentsForIncident' });
  }
}

/* -------------------------------------------------------------------------- */
/* Incidents                                                                   */
/* -------------------------------------------------------------------------- */

export async function createIncident(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createIncidentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data: incidentNo, error: numberError } = await supabase.rpc('next_discipline_number', {
      p_school_id: session.schoolId,
      p_doc_type: 'incident',
    });
    if (numberError || !incidentNo) return failed(numberError, { action: 'createIncident' });

    /* Two objects rather than one, so the fallback below can leave the second
       out instead of deleting keys back off a copy of the first. */
    const row = {
      school_id: session.schoolId,
      incident_no: incidentNo,
      incident_type_id: values.incident_type_id,
      severity: values.severity,
      description: values.description,
      location: values.location,
      occurred_at: values.occurred_at,
      reported_by: session.userId,
      witnesses: values.witnesses,
      attachments: values.attachments,
    };
    const familyFlags = {
      notify_parents: values.notify_parents,
      visible_to_parents: values.visible_to_parents,
    };

    let { data: incident, error } = await supabase
      .from('discipline_incidents')
      .insert({ ...row, ...familyFlags })
      .select('id')
      .single();

    /*
      The straddle, until 0624 is applied.

      PostgREST answers `PGRST204` for a WRITE naming a column the schema cache
      has never heard of — a different code from the `42703` a READ gets, which
      is why both are spelled out where they are checked. On that one code, and
      only that one, the incident is filed without the two flags: a teacher
      pressing Submit must not lose their report because a column is missing.
      What they lose is the portal half — `visible_to_parents` cannot be stored,
      so nothing reaches /parent/conduct until the migration lands. The alert
      half still honours the box below, because that decision is made in THIS
      request and needs no column to carry it.

      The day 0624 is applied the first attempt simply succeeds and this goes
      cold by itself. Same shape as `registerDeviceToken`'s 42P10 fallback.
    */
    if (error?.code === 'PGRST204') {
      ({ data: incident, error } = await supabase
        .from('discipline_incidents')
        .insert(row)
        .select('id')
        .single());
    }

    if (error || !incident) return failed(error, { action: 'createIncident' });

    const { error: linkError } = await supabase.from('discipline_incident_students').insert(
      values.student_ids.map((studentId) => ({
        school_id: session.schoolId,
        incident_id: incident.id,
        student_id: studentId,
      })),
    );
    if (linkError) return failed(linkError, { action: 'createIncident' });

    await recordAudit({
      action: 'create',
      entityType: 'discipline_incident',
      entityId: incident.id,
      entityLabel: incidentNo,
      summary:
        `Incident reported — ${values.student_ids.length} student(s) involved` +
        ` · families ${values.notify_parents ? 'alerted' : 'not alerted'}` +
        ` · ${values.visible_to_parents ? 'shown in the parent app' : 'not shown in the parent app'}`,
    });

    /**
     * The families, once — one firing naming every child involved.
     *
     * Not one per child, unlike the absence alert, and for the opposite
     * reason: an incident is a single event with a single account of it, and
     * two children in the same fight produce one message to each family about
     * the same thing. The dispatcher resolves each family separately, so no
     * parent is told who else was involved.
     *
     * Gated on the box since 0624. Note what it does NOT gate: the alert rule
     * itself still has to be on for the school, and the reporter-notification
     * settings are untouched. This is a veto a teacher holds over one
     * occurrence, not a second switch competing with the school's own.
     */
    if (values.notify_parents) {
      notifyAlert('discipline.incident_logged', {
        studentIds: values.student_ids,
        entity: { type: 'discipline_incidents', id: incident.id },
        link: `/discipline/incidents/${incident.id}`,
        // `student_name` is left to the dispatcher, which fills it per family
        // from the child that guardian is linked to — naming one child here
        // would put the wrong name in front of the other family.
        vars: { date: values.occurred_at.slice(0, 10) },
      });
    }

    refresh(`/discipline/incidents/${incident.id}`);
    return ok({ id: incident.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createIncident' });
  }
}

/**
 * Share this incident with the families involved, or stop sharing it.
 *
 * ── Why this exists at all, when the form already asks ────────────────────
 * Because the form asks at the worst possible moment. An incident is filed
 * minutes after it happened, by the person who saw it, before anybody has
 * spoken to the children — and the two things that decide whether a family
 * should read the school's account of it (is it accurate? is the matter
 * settled?) are both still unknown. So the box on the form is a first answer
 * and this is the correction: a reviewer who finds the description names
 * another child can withdraw it, and a reviewer who held it back during an
 * investigation can release it when the investigation ends.
 *
 * `edit`, not `approve`. Sharing a record with the family it is about is part
 * of handling the incident, not a sign-off on it — the approval gate in this
 * module guards suspensions, and borrowing it here would mean a Principal had
 * to countersign every record a class teacher wanted a parent to see.
 */
export async function setIncidentParentVisibility(
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = setIncidentVisibilitySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data: incident, error: readError } = await supabase
      .from('discipline_incidents')
      .select('id, incident_no')
      .eq('id', values.incidentId)
      .eq('school_id', session.schoolId)
      .single();
    if (readError || !incident) return failed(readError, { action: 'setIncidentParentVisibility' });

    const { error } = await supabase
      .from('discipline_incidents')
      .update({ visible_to_parents: values.visibleToParents })
      .eq('id', values.incidentId);

    /* The same missing-column answer `createIncident` straddles, said out loud
       instead — there is no half of this act that can still succeed, and a
       toast that lies about having shared a record with a family is the one
       failure this module cannot afford. See 0624. */
    if (error?.code === 'PGRST204') {
      return fail(
        'Sharing with families is not available yet — migration 0624 has not been applied to this database.',
      );
    }
    if (error) return failed(error, { action: 'setIncidentParentVisibility' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident',
      entityId: values.incidentId,
      entityLabel: incident.incident_no,
      summary: values.visibleToParents
        ? 'Shared with the families involved — visible in the parent app'
        : 'Withdrawn from the parent app',
    });

    refresh(`/discipline/incidents/${values.incidentId}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setIncidentParentVisibility' });
  }
}

/**
 * Resolves the date window a `window: 'term' | 'session' | 'all_time'`
 * escalation rule counts within. Falls back to the whole academic session
 * when no term's dates cover today — a school that has not dated its terms
 * must not silently disable escalation.
 */
async function resolveEscalationWindow(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  window: EscalationRule['window'],
): Promise<{ from: string | null; to: string | null }> {
  if (window === 'all_time') return { from: null, to: null };

  const year = await getAcademicYear();
  if (!year.selected) return { from: null, to: null };

  if (window === 'session') {
    return { from: year.selected.start_date, to: year.selected.end_date };
  }

  const today = new Date().toISOString().slice(0, 10);
  const { data: term } = await supabase
    .from('terms')
    .select('start_date, end_date')
    .eq('academic_session_id', year.selected.id)
    .lte('start_date', today)
    .gte('end_date', today)
    .maybeSingle();

  return term
    ? { from: term.start_date, to: term.end_date }
    : { from: year.selected.start_date, to: year.selected.end_date };
}

/**
 * Reviewer confirms/updates severity, and every rule in
 * discipline_settings.escalation_rules is checked against each involved
 * student's incident history in the rule's window — "3rd Moderate incident
 * in a term" — server-action logic, not a trigger, so it stays readable and
 * testable. A hit flags the incident; recordIncidentAction reads that flag to
 * decide whether a suspension needs Principal sign-off even at a severity
 * that would not otherwise require it.
 */
export async function reviewIncident(input: unknown): Promise<ActionResult<null>> {
  const parsed = reviewIncidentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data: incident, error: incidentError } = await supabase
      .from('discipline_incidents')
      .select('id, status, incident_no')
      .eq('id', values.incidentId)
      .single();
    if (incidentError || !incident) return failed(incidentError, { action: 'reviewIncident' });
    if (incident.status !== 'submitted') {
      return fail('This incident has already been reviewed.');
    }

    const { error: updateError } = await supabase
      .from('discipline_incidents')
      .update({ severity: values.severity, reviewed_by: session.userId, reviewed_at: new Date().toISOString() })
      .eq('id', values.incidentId);
    if (updateError) return failed(updateError, { action: 'reviewIncident' });

    for (const override of values.studentOverrides) {
      await supabase
        .from('discipline_incident_students')
        .update({ severity_override: override.severity })
        .eq('incident_id', values.incidentId)
        .eq('student_id', override.studentId);
    }

    const { data: studentRows } = await supabase
      .from('discipline_incident_students')
      .select('student_id, severity_override')
      .eq('incident_id', values.incidentId);

    const settings = await getSettings(supabase, session.schoolId);
    const rules = (settings.escalation_rules as unknown as EscalationRule[] | null) ?? [];

    let triggered = false;
    let ruleLabel: string | null = null;

    // Two queries, not an embedded select (`discipline_incidents!inner(...)`):
    // PostgREST embedding needs relationship metadata this codebase's
    // hand-maintained database.ts does not carry (every TableDef declares
    // `Relationships: []` — see the conduct register page's own note on why
    // it does the same thing).
    for (const student of studentRows ?? []) {
      const { data: links } = await supabase
        .from('discipline_incident_students')
        .select('incident_id')
        .eq('student_id', student.student_id);
      const incidentIds = (links ?? []).map((link) => link.incident_id);
      if (incidentIds.length === 0) continue;

      const effectiveSeverity = student.severity_override ?? values.severity;
      for (const rule of rules) {
        if (rule.severity !== effectiveSeverity) continue;
        const { from, to } = await resolveEscalationWindow(supabase, session.schoolId, rule.window);

        let countQuery = supabase
          .from('discipline_incidents')
          .select('id', { count: 'exact', head: true })
          .in('id', incidentIds)
          .eq('severity', rule.severity);
        if (from) countQuery = countQuery.gte('occurred_at', from);
        if (to) countQuery = countQuery.lte('occurred_at', to);

        const { count } = await countQuery;
        if ((count ?? 0) >= rule.count) {
          triggered = true;
          ruleLabel = `${rule.count}${ordinalSuffix(rule.count)} ${rule.severity} incident in the ${rule.window.replace('_', ' ')}`;
        }
      }
    }

    const { error: statusError } = await supabase
      .from('discipline_incidents')
      .update({
        status: 'under_review',
        escalation_triggered: triggered,
        escalation_rule_label: ruleLabel,
      })
      .eq('id', values.incidentId);
    if (statusError) return failed(statusError, { action: 'incidentIds' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident',
      entityId: values.incidentId,
      entityLabel: incident.incident_no,
      summary: triggered
        ? `Reviewed — severity confirmed as ${values.severity}; escalation rule triggered (${ruleLabel})`
        : `Reviewed — severity confirmed as ${values.severity}`,
    });

    refresh(`/discipline/incidents/${values.incidentId}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'incidentIds' });
  }
}

function ordinalSuffix(n: number): string {
  if (n % 10 === 1 && n % 100 !== 11) return 'st';
  if (n % 10 === 2 && n % 100 !== 12) return 'nd';
  if (n % 10 === 3 && n % 100 !== 13) return 'rd';
  return 'th';
}

async function syncIncidentStatusAfterAction(
  supabase: Awaited<ReturnType<typeof createClient>>,
  incidentId: string,
): Promise<void> {
  const { data: incident } = await supabase
    .from('discipline_incidents')
    .select('status')
    .eq('id', incidentId)
    .single();
  if (!incident || incident.status === 'closed' || incident.status === 'submitted') return;

  const { count: pendingCount } = await supabase
    .from('discipline_incident_actions')
    .select('id', { count: 'exact', head: true })
    .eq('incident_id', incidentId)
    .eq('approval_status', 'pending');

  const nextStatus = (pendingCount ?? 0) > 0 ? 'pending_approval' : 'action_recorded';
  if (incident.status !== nextStatus) {
    await supabase.from('discipline_incidents').update({ status: nextStatus }).eq('id', incidentId);
  }
}

/**
 * A suspension on a major-severity incident, or one an escalation rule has
 * flagged, needs Principal sign-off before it takes effect. Every other
 * action is effective immediately.
 */
export async function recordIncidentAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = recordIncidentActionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data: incident, error: incidentError } = await supabase
      .from('discipline_incidents')
      .select('id, status, severity, escalation_triggered, incident_no')
      .eq('id', values.incidentId)
      .single();
    if (incidentError || !incident) return failed(incidentError, { action: 'recordIncidentAction' });
    if (incident.status !== 'under_review' && incident.status !== 'pending_approval') {
      return fail('This incident is not open for recording actions.');
    }

    const needsApproval =
      values.actionType === 'suspension' && (incident.severity === 'major' || incident.escalation_triggered);

    const { error } = await supabase.from('discipline_incident_actions').insert({
      school_id: session.schoolId,
      incident_id: values.incidentId,
      student_id: values.studentId,
      action_type: values.actionType,
      notes: values.notes,
      approval_status: needsApproval ? 'pending' : 'not_required',
      recorded_by: session.userId,
    });
    if (error) return failed(error, { action: 'recordIncidentAction' });

    await syncIncidentStatusAfterAction(supabase, values.incidentId);

    await recordAudit({
      action: 'create',
      entityType: 'discipline_incident_action',
      entityId: values.incidentId,
      entityLabel: incident.incident_no,
      summary: needsApproval
        ? `Suspension recorded — awaiting Principal approval`
        : `Action recorded — ${values.actionType.replace('_', ' ')}`,
    });

    /**
     * Announced only when the action is actually in force.
     *
     * A suspension waiting on the Principal's signature is not a decision yet,
     * and a family told about one that is then refused has been told something
     * untrue about their child by a system that cannot take it back.
     */
    if (!needsApproval) {
      notifyAlert('discipline.action_recorded', {
        studentIds: [values.studentId],
        entity: { type: 'discipline_incidents', id: values.incidentId },
        link: `/discipline/incidents/${values.incidentId}`,
        vars: { date: new Date().toISOString().slice(0, 10) },
      });
    }

    refresh(`/discipline/incidents/${values.incidentId}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'recordIncidentAction' });
  }
}

export async function approveIncidentAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = approveIncidentActionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'approve');
    const supabase = await createClient();

    const { data: actionRow, error: actionError } = await supabase
      .from('discipline_incident_actions')
      .select('id, incident_id, approval_status')
      .eq('id', values.actionId)
      .single();
    if (actionError || !actionRow) return failed(actionError, { action: 'approveIncidentAction' });
    if (actionRow.approval_status !== 'pending') {
      return fail('This action has already been decided.');
    }

    const { error } = await supabase
      .from('discipline_incident_actions')
      .update({
        approval_status: values.decision,
        approved_by: session.userId,
        approved_at: new Date().toISOString(),
        decision_reason: values.reason,
      })
      .eq('id', values.actionId);
    if (error) return failed(error, { action: 'approveIncidentAction' });

    await syncIncidentStatusAfterAction(supabase, actionRow.incident_id);

    const { data: incidentRow } = await supabase
      .from('discipline_incidents')
      .select('incident_no')
      .eq('id', actionRow.incident_id)
      .single();

    await recordAudit({
      action: values.decision === 'approved' ? 'approve' : 'reject',
      entityType: 'discipline_incident_action',
      entityId: actionRow.incident_id,
      entityLabel: incidentRow?.incident_no ?? null,
      summary: `Suspension ${values.decision}${values.reason ? ` — ${values.reason}` : ''}`,
    });

    refresh(`/discipline/incidents/${actionRow.incident_id}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'approveIncidentAction' });
  }
}

export async function closeIncident(input: unknown): Promise<ActionResult<null>> {
  const parsed = closeIncidentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data: incident, error: incidentError } = await supabase
      .from('discipline_incidents')
      .select('id, status, incident_no')
      .eq('id', values.incidentId)
      .single();
    if (incidentError || !incident) return failed(incidentError, { action: 'closeIncident' });
    if (incident.status !== 'action_recorded') {
      return fail('An incident can only be closed once its actions have been recorded.');
    }

    const { error } = await supabase
      .from('discipline_incidents')
      .update({ status: 'closed', closed_at: new Date().toISOString() })
      .eq('id', values.incidentId);
    if (error) return failed(error, { action: 'closeIncident' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident',
      entityId: values.incidentId,
      entityLabel: incident.incident_no,
      summary: 'Incident closed',
    });

    refresh(`/discipline/incidents/${values.incidentId}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'closeIncident' });
  }
}

/* -------------------------------------------------------------------------- */
/* Incident types (configurable lookup)                                       */
/* -------------------------------------------------------------------------- */

export async function createIncidentType(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = incidentTypeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('discipline_incident_types')
      .insert({ school_id: session.schoolId, name: values.name, description: values.description })
      .select('id')
      .single();
    if (error || !data) return failed(error, { action: 'createIncidentType' });

    await recordAudit({
      action: 'create',
      entityType: 'discipline_incident_type',
      entityId: data.id,
      entityLabel: values.name,
      summary: `Incident type added — ${values.name}`,
    });

    revalidatePath('/settings/discipline/incident-types');
    revalidatePath('/discipline/incidents/new');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createIncidentType' });
  }
}

export async function updateIncidentType(input: unknown): Promise<ActionResult<null>> {
  const parsed = updateIncidentTypeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('discipline_incident_types')
      .update({ name: values.name, description: values.description })
      .eq('id', values.id);
    if (error) return failed(error, { action: 'updateIncidentType' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident_type',
      entityId: values.id,
      entityLabel: values.name,
      summary: `Incident type updated — ${values.name}`,
    });

    revalidatePath('/settings/discipline/incident-types');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateIncidentType' });
  }
}

export async function deactivateIncidentType(input: unknown): Promise<ActionResult<null>> {
  const parsed = deactivateIncidentTypeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('discipline_incident_types')
      .update({ is_active: false })
      .eq('id', values.id);
    if (error) return failed(error, { action: 'deactivateIncidentType' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident_type',
      entityId: values.id,
      summary: 'Incident type deactivated',
    });

    revalidatePath('/settings/discipline/incident-types');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deactivateIncidentType' });
  }
}

/**
 * Put a retired type back on the list.
 *
 * The counterpart to `deactivateIncidentType`. Without it a mis-click is a
 * one-way door that only SQL can undo — and the row is never deleted, so the
 * name is still sitting in the table blocking nothing. The unique index on
 * (school_id, lower(name)) is partial on `is_active`, so reactivating a name
 * that has since been re-added as a new type is refused by the database; that
 * refusal reaches the user through `describeError` rather than being
 * pre-checked here, same as every other constraint in this module.
 */
export async function reactivateIncidentType(input: unknown): Promise<ActionResult<null>> {
  const parsed = deactivateIncidentTypeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('discipline_incident_types')
      .update({ is_active: true })
      .eq('id', values.id);
    if (error) return failed(error, { action: 'reactivateIncidentType' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_incident_type',
      entityId: values.id,
      summary: 'Incident type reactivated',
    });

    revalidatePath('/settings/discipline/incident-types');
    revalidatePath('/discipline/incidents/new');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reactivateIncidentType' });
  }
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                    */
/* -------------------------------------------------------------------------- */

export async function updateDisciplineSettings(input: unknown): Promise<ActionResult<null>> {
  const parsed = disciplineSettingsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage('discipline', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('discipline_settings')
      .upsert(
        {
          school_id: session.schoolId,
          escalation_rules: values.escalation_rules,
          principal_review_role_id: values.principal_review_role_id,
          notify_reporter_on_status_change: values.notify_reporter_on_status_change,
          notify_on_escalation: values.notify_on_escalation,
        },
        { onConflict: 'school_id' },
      );
    if (error) return failed(error, { action: 'updateDisciplineSettings' });

    await recordAudit({
      action: 'update',
      entityType: 'discipline_settings',
      summary: 'Discipline settings updated',
    });

    revalidatePath('/settings/discipline');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateDisciplineSettings' });
  }
}

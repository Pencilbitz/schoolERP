import 'server-only';

import { getCustomFieldsForForm, getFormLayout } from '@/features/custom-fields/queries';
import { escalationRuleSchema, type EscalationRule } from '@/features/discipline/schema';
import { loadExitApprovalRoute } from '@/features/students/exit-approval-route';
import { canEditNow, requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { DisciplineSettingsRow, StudentDocumentTypeRow, TemplateKind } from '@/types/database';

import type { DesignSummary } from './readiness';
import type { StudentSetupData } from './setup-data';

/**
 * Everything Settings → Students and its guided walk are built from, in one
 * read.
 *
 * ── Why one loader for two routes ──────────────────────────────────────────
 * The workspace and the guide must never show a school two different states of
 * itself, and the only way to guarantee that is for both to be handed the same
 * value. It is the same arrangement `loadAdmissionSetup` has, for the same
 * reason.
 *
 * ── Why this asks for no page grant of its own ─────────────────────────────
 * It takes the session and reads, and leaves the gate to the two routes that
 * call it — which need different ones. Both require `settings` to be opened at
 * all, because this is a Settings screen and that is who could open it
 * before; the readiness list underneath additionally needs `students`, and the
 * page checks that itself so it can EXPLAIN a missing grant rather than
 * redirect somebody who is allowed to be here.
 *
 * Every card these screens render saves through
 * `features/students/settings-actions` or the discipline actions, which answer
 * to `students` and `discipline` — so `canEdit` below is the student grant and
 * not the settings one. A page that draws an editable screen for somebody every
 * button on it then refuses is exactly the bug the letters gallery had.
 */

/** The rules a school that has never opened the discipline screen is running. */
const DEFAULT_ESCALATION: EscalationRule[] = [
  { count: 3, severity: 'moderate', window: 'term', escalate_to: 'principal_review' },
];

const DESIGN_KINDS: TemplateKind[] = ['id_card', 'letter', 'transfer_certificate'];

export async function loadStudentSetup(): Promise<StudentSetupData> {
  const session = await requireTenant();
  const supabase = await createClient();

  const [
    { data: classRows },
    { count: sectionCount },
    { count: studentCount },
    { data: documents },
    { data: templates },
    { data: drawnTemplates },
    { data: templateClasses },
    { data: studentSettings },
    exitRoute,
    { data: disciplineSettings },
    { data: roles },
    { data: incidentTypes },
  ] = await Promise.all([
    supabase.from('classes').select('name').order('sort_order').order('name'),
    supabase.from('sections').select('id', { count: 'exact', head: true }),
    // The whole roll, not this session's slice: this number is here to say
    // whether anybody has ever been enrolled, and a school mid-rollover would
    // otherwise read as empty on the very screen that explains enrolment.
    supabase.from('students').select('id', { count: 'exact', head: true }),
    supabase.from('student_document_types').select('*').order('sort_order').order('name'),
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', DESIGN_KINDS)
      .eq('is_active', true),
    /*
     * The same designs, minus the ones with nothing on them.
     *
     * A second query rather than selecting `html` and measuring it here: the
     * column holds the whole document, and a school with a dozen designs would
     * be shipping half a megabyte of markup to a settings page to answer a
     * yes/no question. `neq ''` is the proxy — a design saved empty is the case
     * that actually happens, and every print path refuses it while every picker
     * still lists it.
     */
    supabase
      .from('document_templates')
      .select('id, kind')
      .in('kind', DESIGN_KINDS)
      .eq('is_active', true)
      .neq('html', ''),
    supabase.from('document_template_classes').select('template_id'),
    supabase
      .from('student_settings')
      .select('exit_approval_required')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    // The same reader Settings → Exits & certificates uses, so the approver
    // picker on the exits step and that screen are one route, not two (0087).
    loadExitApprovalRoute(supabase, session.schoolId),
    supabase
      .from('discipline_settings')
      .select('*')
      .eq('school_id', session.schoolId)
      .maybeSingle(),
    supabase.from('roles').select('id, name').order('name'),
    supabase.from('discipline_incident_types').select('id, is_active'),
  ]);

  // The student form's own arrangement, and the questions this school added to
  // it. Both are RPCs, so they run beside each other rather than in sequence.
  const [layout, customFields, canEdit, canEditSettings] = await Promise.all([
    getFormLayout(['student']),
    getCustomFieldsForForm(['student']),
    canEditNow(session, 'students'),
    // Naming the exit approver writes `approval_routes`, which RLS binds to
    // the settings grant — so it is asked for separately.
    canEditNow(session, 'settings'),
  ]);

  const drawnIds = new Set((drawnTemplates ?? []).map((row) => row.id));
  const mappedIds = new Set((templateClasses ?? []).map((row) => row.template_id));

  const summarise = (kind: TemplateKind): DesignSummary => {
    const rows = (templates ?? []).filter((row) => row.kind === kind);
    const drawn = rows.filter((row) => drawnIds.has(row.id));
    return {
      total: rows.length,
      drawn: drawn.length,
      // Counted among the DRAWN ones only: a blank design mapped to every class
      // is not a design this school can print, and calling it mapped would turn
      // the "nothing is drawn on it" warning into a tick.
      mapped: drawn.filter((row) => mappedIds.has(row.id)).length,
    };
  };

  const disciplineRow = (disciplineSettings ?? null) as DisciplineSettingsRow | null;
  // Re-parsed rather than trusted: the rules are jsonb, and one written by an
  // older shape of the screen should read as a missing rule here rather than
  // crash the page that explains what the rules are.
  const parsedRules = escalationRuleSchema
    .array()
    .safeParse(disciplineRow?.escalation_rules ?? DEFAULT_ESCALATION);

  const incidentRows = incidentTypes ?? [];

  return {
    classCount: (classRows ?? []).length,
    sectionCount: sectionCount ?? 0,
    studentCount: studentCount ?? 0,
    classNames: [...new Set((classRows ?? []).map((row) => row.name))],

    /*
     * "Arranged" means the school has saved something about this form — a
     * heading of its own, a built-in field it moved, hid or made mandatory, or
     * a question it added. An empty layout is not a school with no opinion; it
     * is a school running the form exactly as shipped, which is a fine answer
     * and a different one.
     */
    layoutCustomised: Boolean(
      layout &&
        (layout.groups.length > 0 || layout.builtins.length > 0 || layout.custom.length > 0),
    ),
    customFieldCount: customFields.length,

    documents: (documents ?? []) as StudentDocumentTypeRow[],

    idCards: summarise('id_card'),
    letters: summarise('letter'),
    transferCertificates: summarise('transfer_certificate'),

    // No row yet means the default, which is that approval IS required — the
    // same answer the database gives, so a school that has never opened the
    // exits screen reads the rule the exit flow actually applies.
    exitApprovalRequired: studentSettings?.exit_approval_required ?? true,
    exitApprovers: exitRoute.namedNames,
    exitRoute: {
      named: exitRoute.named,
      candidates: exitRoute.candidates,
      stranded: exitRoute.stranded,
    },
    canEditExitRoute: canEdit && canEditSettings,

    discipline: {
      escalation_rules: parsedRules.success ? parsedRules.data : DEFAULT_ESCALATION,
      principal_review_role_id: disciplineRow?.principal_review_role_id ?? null,
      notify_reporter_on_status_change: disciplineRow?.notify_reporter_on_status_change ?? true,
      notify_on_escalation: disciplineRow?.notify_on_escalation ?? true,
    },
    roles: roles ?? [],
    incidentTypeCount: incidentRows.length,
    activeIncidentTypeCount: incidentRows.filter((row) => row.is_active).length,

    canEdit,
  };
}

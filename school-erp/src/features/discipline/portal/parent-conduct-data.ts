import 'server-only';

import { cache } from 'react';

import { requireParentPage } from '@/lib/auth/parent-session';
import { createAdminClient } from '@/lib/supabase/server';
import type {
  DisciplineActionType,
  DisciplineIncidentStatus,
  DisciplineSeverity,
} from '@/types/database';

/**
 * The discipline incidents one child's family may read.
 *
 * ── Three gates, and each one answers a different question ────────────────
 *   1. `parent_conduct` — may this FAMILY open the page at all? A school's
 *      decision, once, in the roles editor.
 *   2. The child is one of this session's own — enforced below, in app code,
 *      before anything is read.
 *   3. `visible_to_parents` on the incident — did the person who filed this
 *      one share it? Per occurrence, and the only gate of the three that a
 *      teacher touches.
 *
 * All three apply at once, and the page is empty unless all three say yes.
 *
 * ── Why this reads elevated, and what that obliges ────────────────────────
 * `discipline_incidents` is gated on the `discipline` page key by
 * `apply_tenant_rls` (0176) and has no guardian arm — deliberately: that table
 * is the register a teacher writes in, and widening its SELECT policy with a
 * guardian clause would put every family inside it, with `visible_to_parents`
 * as the only thing between them and 50 working notes. One missing `and` in a
 * policy and the leak is silent and total.
 *
 * So the policy stays shut and the obligation moves here, above the read: the
 * student must be one of this session's own children, and every query carries
 * the session's school id. Same contract `fees/parent-certificate-data.ts`
 * states, in the same words, for the same reason.
 *
 * ── Why a wrong student id answers [] and not 403 ─────────────────────────
 * A refusal distinguishable from "nothing here" is an oracle: post somebody
 * else's student id and the error tells you whether you guessed a real child.
 * An empty list is the same answer a child with no shared incidents gets.
 *
 * ── Why `0624` is straddled rather than assumed ───────────────────────────
 * The two flag columns may not exist yet, and a `select` naming one answers
 * `42703`. The fallback is an EMPTY list, not an unfiltered one: an
 * un-migrated database cannot tell this loader which incidents a school chose
 * to share, and the safe reading of "I don't know" is "none of them".
 */

export interface MyChildsIncident {
  id: string;
  incidentNo: string;
  typeName: string;
  /** The per-child judgement where the review set one, else the incident's. */
  severity: DisciplineSeverity;
  status: DisciplineIncidentStatus;
  description: string;
  location: string | null;
  occurredAt: string;
  /** Only this child's actions, and only the ones the school has settled. */
  actions: {
    id: string;
    actionType: DisciplineActionType;
    notes: string | null;
    recordedAt: string | null;
  }[];
}

/**
 * The actions a family may be shown.
 *
 * `pending` is withheld, and that is the whole point of the list: a suspension
 * awaiting the Principal is a recommendation, not a decision, and a page that
 * printed it would tell a family their child is suspended before the school
 * has decided whether they are. `rejected` is withheld for the mirror reason —
 * it is a thing that did not happen, and the record of it is the school's own
 * working history.
 */
const SETTLED = new Set(['not_required', 'approved']);

export const loadMyChildsIncidents = cache(
  async (studentId: string): Promise<MyChildsIncident[]> => {
    const session = await requireParentPage('parent_conduct');

    /* Gate 2, on the caller's own session, before anything is read with
       elevation. */
    if (!session.children.some((child) => child.id === studentId)) return [];

    const admin = createAdminClient();

    const { data: links } = await admin
      .from('discipline_incident_students')
      .select('incident_id, severity_override')
      .eq('school_id', session.schoolId)
      .eq('student_id', studentId);

    const incidentIds = (links ?? []).map((link) => link.incident_id);
    if (incidentIds.length === 0) return [];

    const overrideOf = new Map(
      (links ?? []).map((link) => [link.incident_id, link.severity_override]),
    );

    const { data: incidents, error } = await admin
      .from('discipline_incidents')
      .select(
        'id, incident_no, severity, status, description, location, occurred_at, visible_to_parents, type:discipline_incident_types(name)',
      )
      .in('id', incidentIds)
      .eq('school_id', session.schoolId)
      .eq('visible_to_parents', true)
      .order('occurred_at', { ascending: false });

    /* 0624 not applied: `visible_to_parents` does not exist, so nothing here
       can be known to have been shared. Fail closed and say so in the log —
       silence would present as "this school shares nothing". */
    if (error?.code === '42703') {
      console.warn(
        '[parent/conduct] discipline_incidents.visible_to_parents is missing — migration 0624 has not been applied. Showing nothing.',
      );
      return [];
    }
    if (error || !incidents || incidents.length === 0) return [];

    const sharedIds = incidents.map((incident) => incident.id);

    /*
      This child's actions and nobody else's.

      `discipline_incident_actions` is one row per student per action, so a
      fight between two children carries two of them on one incident. Filtering
      on `incident_id` alone would hand each family both — which is the exact
      crossing the description warning on the report form is about, except this
      one would happen without anybody typing a name.
    */
    const { data: actions } = await admin
      .from('discipline_incident_actions')
      .select('id, incident_id, action_type, approval_status, notes, recorded_at')
      .in('incident_id', sharedIds)
      .eq('school_id', session.schoolId)
      .eq('student_id', studentId)
      .order('recorded_at', { ascending: false });

    const actionsOf = new Map<string, MyChildsIncident['actions']>();
    for (const action of actions ?? []) {
      if (!SETTLED.has(action.approval_status ?? 'not_required')) continue;
      const list = actionsOf.get(action.incident_id) ?? [];
      list.push({
        id: action.id,
        actionType: action.action_type,
        notes: action.notes,
        recordedAt: action.recorded_at,
      });
      actionsOf.set(action.incident_id, list);
    }

    return incidents.map((incident) => ({
      id: incident.id,
      incidentNo: incident.incident_no,
      typeName:
        (incident.type as unknown as { name: string } | null)?.name ?? 'Incident',
      // The review's per-child judgement wins. A shove and a punch in the same
      // incident are one row and two severities, and a family reading the
      // header severity for the other child's part would be told something
      // untrue about their own.
      severity: overrideOf.get(incident.id) ?? incident.severity,
      status: incident.status,
      description: incident.description,
      location: incident.location,
      occurredAt: incident.occurred_at,
      actions: actionsOf.get(incident.id) ?? [],
    }));
  },
);

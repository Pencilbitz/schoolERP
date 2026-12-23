import { NextResponse } from 'next/server';

import { ACTION_TYPE_LABELS, SEVERITY_LABELS } from '@/features/discipline/schema';
import { loadMyChildsIncidents } from '@/features/discipline/portal/parent-conduct-data';
import type { DisciplineIncidentStatus } from '@/types/database';

import { asMobileCaller, jsonBody, uuidOf } from '../../caller';

/**
 * `/parent/conduct` for the phone: the incidents the school chose to share
 * about one child.
 *
 * The phone cannot read the discipline tables itself. They have no guardian
 * arm in their policies on purpose (see `parent-conduct-data.ts`), so the
 * same loader the web page uses answers here, with all three of its gates:
 * the `parent_conduct` grant, the child being this login's own, and
 * `visible_to_parents` on each incident. The words are resolved here too, so
 * the two surfaces cannot word a record differently.
 */
const FAMILY_STATUS: Record<DisciplineIncidentStatus, string | null> = {
  submitted: 'The school is still looking into this.',
  under_review: 'The school is still looking into this.',
  pending_approval: 'The school is still looking into this.',
  action_recorded: null,
  closed: null,
};

export async function POST(request: Request) {
  const body = await jsonBody(request);
  const studentId = body ? uuidOf(body, 'studentId') : null;
  if (!studentId) {
    return NextResponse.json({ ok: false, message: 'Name the child.' }, { status: 400 });
  }

  return asMobileCaller(request, 'You are not allowed to open Conduct.', async () => {
    const incidents = await loadMyChildsIncidents(studentId);

    return {
      ok: true,
      incidents: incidents.map((incident) => ({
        id: incident.id,
        typeName: incident.typeName,
        severity: incident.severity,
        severityLabel: SEVERITY_LABELS[incident.severity] ?? incident.severity,
        description: incident.description,
        location: incident.location,
        occurredAt: incident.occurredAt,
        statusNote: FAMILY_STATUS[incident.status] ?? null,
        actions: incident.actions.map((action) => ({
          id: action.id,
          label: ACTION_TYPE_LABELS[action.actionType] ?? action.actionType,
          notes: action.notes,
        })),
      })),
    };
  });
}

import type { Metadata } from 'next';

import { ShieldAlert } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { ACTION_TYPE_LABELS } from '@/features/discipline/schema';
import { SeverityBadge } from '@/features/discipline/status';
import { loadMyChildsIncidents } from '@/features/discipline/portal/parent-conduct-data';
import { PanelEmpty, PanelList, PanelRow, PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { requireParentPage } from '@/lib/auth/parent-session';
import { formatDate } from '@/lib/format';
import type { DisciplineIncidentStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Conduct' };

/**
 * What the school is still doing about it, in a family's words.
 *
 * Not `IncidentStatusBadge`. That badge says "Submitted", "Under Review",
 * "Pending Approval" — the school's own workflow, and three of its five words
 * mean nothing outside the staff room. Worse, "Pending Approval" would tell a
 * family that something is being decided about their child without saying what,
 * which is the shape of message this whole page is trying not to send.
 *
 * So the five internal statuses collapse to the two things a parent can act on:
 * the school is still looking into it, or the school has finished. `null` draws
 * no line at all, because "Closed" on a record a family is reading for the first
 * time is a fact about a filing cabinet.
 */
const FAMILY_STATUS: Record<DisciplineIncidentStatus, string | null> = {
  submitted: 'The school is still looking into this.',
  under_review: 'The school is still looking into this.',
  pending_approval: 'The school is still looking into this.',
  action_recorded: null,
  closed: null,
};

/**
 * The conduct page — the incidents a school has chosen to share with a family.
 *
 * ── Why an incident is here at all ─────────────────────────────────────────
 * Because the alert was never enough. `discipline.incident_logged` sends one
 * sentence ("an incident involving your child was recorded — please speak to
 * the class teacher") and deliberately carries no detail, which is right for a
 * text message at 9pm and useless a week later: the parent who could not get
 * through to the teacher has nothing to re-read, and the parent who did has
 * nothing to check what they were told against. This is that record.
 *
 * ── Why it is often empty, and why it exists anyway ───────────────────────
 * Nothing reaches this page unless somebody at the school ticked "Show this in
 * the parent app" on the incident itself (0624) — and the 50 incidents filed
 * before that box existed are all withheld, because their descriptions were
 * written for a reviewer. An empty page here is the normal, correct state for
 * most families, and its empty line is doing real work: it says that a school
 * recording nothing and a school choosing not to share are different things, so
 * a parent who was telephoned about an incident does not read an empty list as
 * the school denying it happened.
 *
 * ── One child, the active one ──────────────────────────────────────────────
 * Same as every other register in this portal. A conduct record is the one
 * thing a family least wants merged across siblings.
 *
 * ── Not gated on `isReadOnlyYear` ─────────────────────────────────────────
 * Nothing on this page acts, so there is nothing to withhold in a year the
 * family has left. The incidents simply follow the child row the year names.
 */
export default async function ParentConductPage() {
  const session = await requireParentPage('parent_conduct');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader
          title="Conduct"
          description="What the school has shared about your child's behaviour."
        />
        <PreviewNotice what="conduct records" />
      </>
    );
  }

  const incidents = await loadMyChildsIncidents(child.id);

  return (
    <>
      <PageHeader
        title="Conduct"
        description="Read the school’s notes about your child. Check what the school did."
      />
      <PortalPanel
        tone="rose"
        icon={ShieldAlert}
        title={`What the school has shared about ${child.first_name}`}
        hint="The newest is first. Each record is the school's own account of what happened."
        footer={
          incidents.length > 0
            ? 'Ask the class teacher if any details look wrong. The school can fix its records.'
            : undefined
        }
      >
        {incidents.length === 0 ? (
          <PanelEmpty>
            There is nothing here for {child.first_name}. You can see only the notes the school shared with you. If the school spoke to you about something and you cannot see it here, ask the class teacher.
          </PanelEmpty>
        ) : (
          <PanelList>
            {incidents.map((incident) => {
              const status = FAMILY_STATUS[incident.status];

              return (
                <PanelRow
                  key={incident.id}
                  label={incident.typeName}
                  hint={
                    /* A template literal, not two JSX expressions with a bullet
                       between them: a `·` sitting alone between `{}` loses the
                       space in front of it when the line wraps in the source.
                       See [[jsx-eats-space-before-expression]]. */
                    incident.location
                      ? `${formatDate(incident.occurredAt)} · ${incident.location}`
                      : formatDate(incident.occurredAt)
                  }
                  badge={<SeverityBadge severity={incident.severity} />}
                >
                  <div className="mt-2 space-y-2">
                    <p className="text-sm whitespace-pre-wrap">{incident.description}</p>

                    {incident.actions.length > 0 && (
                      <div className="rounded-lg border border-border bg-muted/40 px-3 py-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          What the school did
                        </p>
                        <ul className="mt-1 space-y-1">
                          {incident.actions.map((action) => (
                            <li key={action.id} className="text-sm">
                              {ACTION_TYPE_LABELS[action.actionType]}
                              {action.notes && (
                                <span className="text-muted-foreground"> — {action.notes}</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {status && <p className="text-xs text-muted-foreground">{status}</p>}
                  </div>
                </PanelRow>
              );
            })}
          </PanelList>
        )}
      </PortalPanel>
    </>
  );
}

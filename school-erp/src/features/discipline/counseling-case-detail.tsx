import Link from 'next/link';

import {
  CalendarClock,
  ClipboardList,
  Eye,
  HeartHandshake,
  ListChecks,
  ShieldAlert,
  UserRound,
} from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CaseStatusBadge, FollowUpStatusBadge, ReferralTypeBadge } from '@/features/discipline/counseling-status';
import { sessionTopics, type CounselingCaseDetail } from '@/features/discipline/counseling-queries';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';

/**
 * One counselling case, read-only.
 *
 * A server component with no `'use client'` of its own — it renders the badges,
 * which are client references, but nothing here responds to a click. That is
 * the whole reason it can be a server component: the incident side's detail
 * view (`incident-detail.tsx`) is a client component because it carries the
 * review and action forms, and this view carries none.
 *
 * ── What it deliberately does not do ───────────────────────────────────────
 * It does not record that it was opened. There is a table for that —
 * `discipline_counseling_access_logs`, added by 0177 §2 under the comment
 * "Since this is an audit log, it should be insert-only" — and nothing in the
 * database writes it: checked on 2026-11-25, the four counselling tables carry
 * four triggers between them (three `touch_updated_at`, one
 * `discipline_sync_incident_flag`) and not one touches the log, and no function
 * in the database mentions the table at all. Its six rows are seed data.
 *
 * So writing it from here would be inventing the contract rather than following
 * it, and inventing it in the worst place: a server component's render is not a
 * transaction a reader asked for — Next re-runs it on a prefetch and on a
 * Suspense retry — so an insert here would record views that nobody performed
 * and miss the ones it was supposed to catch. Whoever builds the counsellor's
 * write flow should write the log from the action that opens a case, and then
 * the panel at the foot of this screen becomes the audit trail it is named
 * after. Until then it says plainly that it is not one.
 */
export function CounselingCaseDetailView({
  detail,
  canSeeIncident,
}: {
  detail: CounselingCaseDetail;
  /**
   * Whether the reader also holds `discipline`.
   *
   * A case referred from an incident names that incident, and the incident lives
   * behind the OTHER grant. The fact that there was one is on a
   * `discipline_counseling` row and is shown either way; the link to it is only
   * rendered for somebody who could open it, because a link that lands on
   * `/dashboard?denied=discipline` is worse than no link — the reader cannot
   * tell a refusal from a broken page.
   */
  canSeeIncident: boolean;
}) {
  const { case: caseRow, sessions, followUps, views } = detail;
  const openFollowUps = followUps.filter((followUp) => followUp.status !== 'completed').length;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <HeartHandshake className="size-4 text-muted-foreground" aria-hidden />
            Case
            <span className="font-mono text-sm font-normal">{caseRow.case_no}</span>
            <CaseStatusBadge status={caseRow.status} />
            <ReferralTypeBadge referralType={caseRow.referral_type} />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Fact
              icon={UserRound}
              label="Student"
              /*
               * The one field on this screen that can come back missing for a
               * reason that is not a fault. `public.students` is gated on
               * `can_access('students')` and these four tables are not, so a
               * role holding only counselling reads the case and not the child's
               * name — see the header of `counseling-queries.ts`. Saying so is
               * the point: an empty cell reads as lost data.
               */
              value={detail.studentName ?? 'Name withheld'}
              hint={
                detail.studentName
                  ? [detail.classSection, detail.admissionNo].filter(Boolean).join(' · ') || null
                  : "Reading a child's name needs the Students grant as well"
              }
              muted={!detail.studentName}
            />
            <Fact
              icon={HeartHandshake}
              label="Counsellor"
              value={detail.counsellorName ?? 'Unassigned'}
              muted={!detail.counsellorName}
            />
            <Fact
              icon={CalendarClock}
              label="Opened"
              value={formatDateTime(caseRow.opened_at)}
              hint={caseRow.closed_at ? `Closed ${formatDateTime(caseRow.closed_at)}` : 'Still open'}
            />
            <Fact
              icon={ClipboardList}
              label="Sessions recorded"
              value={formatNumber(sessions.length)}
            />
            <Fact
              icon={ListChecks}
              label="Follow-ups"
              value={formatNumber(followUps.length)}
              hint={
                followUps.length === 0
                  ? 'None planned'
                  : openFollowUps > 0
                    ? `${formatNumber(openFollowUps)} still open`
                    : 'All completed'
              }
            />
            <Fact
              icon={ShieldAlert}
              label="Came from an incident"
              value={caseRow.incident_id ? 'Yes' : 'No'}
              hint={
                caseRow.incident_id && !canSeeIncident
                  ? 'The incident itself needs the Discipline grant'
                  : null
              }
              trailing={
                caseRow.incident_id && canSeeIncident ? (
                  <Link
                    href={`/discipline/incidents/${caseRow.incident_id}`}
                    className="text-sm font-medium text-primary-strong hover:underline"
                  >
                    Open the incident
                  </Link>
                ) : null
              }
            />
          </dl>

          {caseRow.closure_summary && (
            <div className="rounded-md border border-border bg-surface/60 p-3">
              <p className="text-xs font-medium text-muted-foreground">Closure summary</p>
              <p className="mt-1 whitespace-pre-wrap text-sm">{caseRow.closure_summary}</p>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ClipboardList className="size-4 text-muted-foreground" aria-hidden />
            Sessions
            <span className="text-sm font-normal text-muted-foreground">
              Oldest first — a case reads as a course of sessions
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <EmptyState
              icon={ClipboardList}
              title="No session recorded"
              description="A case can be opened before the first meeting happens."
              className="py-8"
            />
          ) : (
            /*
              An ordered list and not a table. A session is four paragraphs of
              prose — observations, notes, the plan — and a row that has to hold
              them either truncates them or makes a seven-column table as tall as
              one card per row anyway. The numbering is the point of `<ol>`: "the
              fourth session" is how a counsellor refers to one.
            */
            <ol className="space-y-3">
              {sessions.map((sessionRow, index) => {
                const topics = sessionTopics(sessionRow.topics);
                return (
                  <li
                    key={sessionRow.id}
                    className="rounded-md border border-border bg-surface/60 p-4"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-sm font-semibold">
                        Session {index + 1}
                        <span className="ml-2 font-normal text-muted-foreground tabular-nums">
                          {formatDateTime(sessionRow.session_date)}
                        </span>
                      </p>
                      {sessionRow.duration_minutes !== null && (
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {formatNumber(sessionRow.duration_minutes)} min
                        </span>
                      )}
                    </div>

                    {topics.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {topics.map((topic) => (
                          <Badge key={topic} variant="secondary">
                            {topic}
                          </Badge>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 space-y-3">
                      <Prose label="Observations" value={sessionRow.observations} />
                      <Prose label="Notes" value={sessionRow.notes} />
                      <Prose label="Follow-up plan" value={sessionRow.follow_up_plan} />
                    </div>

                    {sessionRow.next_session_date && (
                      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                        <CalendarClock className="size-3.5" aria-hidden />
                        {/* A `date` column, not a timestamp — formatted from the
                            stored string, so no timezone shifts it a day. */}
                        Next session planned for {formatDate(sessionRow.next_session_date)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="size-4 text-muted-foreground" aria-hidden />
            Follow-ups
            <span className="text-sm font-normal text-muted-foreground">
              Soonest first, with everything still open ahead of what is done
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {followUps.length === 0 ? (
            <EmptyState
              icon={ListChecks}
              title="No follow-up planned"
              description="Nothing has been scheduled against this case."
              className="py-8"
            />
          ) : (
            <ul className="space-y-2">
              {followUps.map((followUp) => (
                <li
                  key={followUp.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-md border border-border bg-surface/60 p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium">{followUp.purpose}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Due {formatDate(followUp.follow_up_date)}
                      {followUp.completed_at &&
                        ` · completed ${formatDate(followUp.completed_at)}`}
                    </p>
                    {followUp.notes && (
                      <p className="whitespace-pre-wrap text-sm text-muted-foreground">
                        {followUp.notes}
                      </p>
                    )}
                  </div>
                  <FollowUpStatusBadge status={followUp.status} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Eye className="size-4 text-muted-foreground" aria-hidden />
            Access log
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {/*
            The caveat comes BEFORE the rows, and it is not a footnote.

            `discipline_counseling_access_logs` is described by 0177 as an audit
            log, and nothing writes it — so a panel that simply listed its rows
            would read as "these are the people who have opened this case", which
            is a claim the data cannot support and the most dangerous possible
            wrong answer on this screen: it would let somebody conclude that a
            case had NOT been read.
          */}
          <p className="text-sm text-muted-foreground">
            This log is not written by the application yet. Nothing in the database
            records a view — no trigger and no function. So what is listed
            here is whatever has been written directly, and a missing entry
            does not mean nobody has read this case. Opening this screen did
            not add one.
          </p>

          {views.length === 0 ? (
            <EmptyState
              icon={Eye}
              title="Nothing recorded"
              description="No row has been written against this case."
              className="py-8"
            />
          ) : (
            <ul className="space-y-1.5">
              {views.map((view) => (
                <li
                  key={view.id}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/50 pb-1.5 text-sm last:border-0 last:pb-0"
                >
                  <span>
                    {view.viewerName ?? 'Unknown reader'}
                    <span className="ml-2 text-xs text-muted-foreground">{view.action}</span>
                  </span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(view.viewedAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** One labelled fact in the case header. */
function Fact({
  icon: Icon,
  label,
  value,
  hint,
  muted,
  trailing,
}: {
  icon: typeof HeartHandshake;
  label: string;
  value: string;
  hint?: string | null;
  muted?: boolean;
  trailing?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className={`mt-0.5 text-sm font-medium ${muted ? 'text-muted-foreground' : ''}`}>
        {value}
      </dd>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      {trailing && <div className="mt-1">{trailing}</div>}
    </div>
  );
}

/**
 * One of a session's prose fields.
 *
 * Renders nothing at all when the field is empty, rather than a heading over a
 * blank line: all three are nullable, and a counsellor who recorded only
 * observations should not be shown two empty sections implying they skipped
 * something. `whitespace-pre-wrap` because these are typed in a textarea and
 * the paragraph breaks are the author's.
 */
function Prose({ label, value }: { label: string; value: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-0.5 whitespace-pre-wrap text-sm">{value}</p>
    </div>
  );
}

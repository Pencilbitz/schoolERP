import 'server-only';

import {
  CalendarCheck,
  CircleCheck,
  FileWarning,
  IndianRupee,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  TriangleAlert,
  UserRound,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { attendanceCredit, formatDays } from '@/features/attendance/status-types';
import { loadStudentFeeCard } from '@/features/fees/student-fee-data';
import { exitTypeLabel } from '@/features/students/exit-types';
import { StudentStatusToggle } from '@/features/students/status-toggle';
import { ageInYears, formatCurrency, formatDate, formatDateTime, fullName } from '@/lib/format';
import { dayAfter } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { StudentRow } from '@/types/database';

/**
 * The student dashboard — the answer screen.
 *
 * ── What it is for ─────────────────────────────────────────────────────────
 * The commonest visit to a child's page is somebody wanting to KNOW something:
 * what is owed, how often they are here, who to ring, what is still missing
 * from their file. The record tab beside this one is for changing those facts;
 * this one is for reading them without changing anything, which is why the only
 * control on it is the status switch.
 *
 * ── Why it leads with a row of tiles ───────────────────────────────────────
 * Four questions get asked far more than the rest — attendance, money,
 * paperwork, conduct — and each has a numeric answer with a threshold attached.
 * They were previously spread across three grey cards of equal weight, so the
 * one number somebody came for was found by reading all of them. A tile row
 * states all four at a glance and colours each by whether it is a problem.
 *
 * ── Why colour is never the only thing saying so ───────────────────────────
 * Every tile carries a glyph and a worded verdict as well as its tint, so "this
 * one is bad" survives a colourblind reader, a greyscale print and a screenshot
 * pasted into a message. The tints come from the application's reserved status
 * tokens; the decorative card headers use the section tones instead, so nothing
 * borrows a status colour to mean "the fourth card".
 *
 * ── Why the fee figures come from the fee card ─────────────────────────────
 * `loadStudentFeeCard` is the same function the counter, the certificates and
 * the challans read. A dashboard that recomputed a balance its own way would
 * eventually quote a parent a number no other screen agrees with.
 *
 * ── What is still absent, and why ──────────────────────────────────────────
 * No store orders, no published exam result, no feedback register: this product
 * has none of the three, and a card reading "0 orders" where no order can exist
 * is not an empty state, it is a false one.
 */
export async function StudentDashboard({
  student,
  canSeeFees,
  canEdit,
  counts,
  siblingCount,
  leaveCount,
  classTeacher,
}: {
  student: StudentRow;
  canSeeFees: boolean;
  /** Whether this reader may change the record — decides the status switch. */
  canEdit: boolean;
  /** Already counted for the tab labels; not re-derived here. */
  counts: {
    documentsOutstanding: number;
    documentsRequired: number;
    incidentsOpen: number;
    notes: number;
  };
  siblingCount: number;
  leaveCount: number;
  classTeacher: { id: string; name: string } | null;
}) {
  const supabase = await createClient();
  const name = fullName(student.first_name, student.last_name);
  const details = (student.details ?? {}) as Record<string, unknown>;
  const text = (key: string) => {
    const value = details[key];
    return typeof value === 'string' && value.trim() !== '' ? value : null;
  };

  const [card, { data: attendance }, { data: statusLog }] = await Promise.all([
    canSeeFees ? loadStudentFeeCard(student.id) : Promise.resolve(null),
    supabase.from('attendance').select('status, day_value').eq('student_id', student.id),
    /**
     * Who took this child off the roll, and who put them back.
     *
     * Not read from the columns: 0252's trigger clears them the moment the
     * student is made active again, so they answer "why are they inactive
     * NOW" and nothing about the flip before that. `log_audit` stamps the
     * actor from `auth.uid()` and denormalises the name, so this row survives
     * both the next flip and the actor leaving the school.
     *
     * Filtered to rows whose diff actually touched `status` — an ordinary edit
     * to the child's phone number is not a standing change and does not belong
     * in this list.
     */
    supabase
      .from('audit_logs')
      .select('id, summary, created_at, actor_name, actor_role, changes')
      .eq('entity_type', 'student')
      .eq('entity_id', student.id)
      .not('changes->before->>status', 'is', null)
      .order('created_at', { ascending: false })
      .limit(8),
  ]);

  const standingHistory = (statusLog ?? []).map((row) => {
    const changes = (row.changes ?? {}) as { after?: { status?: string } };
    return {
      id: row.id,
      becameInactive: changes.after?.status === 'inactive',
      summary: row.summary,
      actor: row.actor_name,
      role: row.actor_role,
      at: row.created_at,
    };
  });

  const marks = attendance ?? [];
  // Holidays are not working days for anybody, so counting them would deflate
  // every child's percentage by the same wrong amount.
  const working = marks.filter((row) => row.status !== 'holiday').length;
  // Days attended, not rows: a half-day status counts half (0630).
  const present = marks.reduce((sum, row) => sum + attendanceCredit(row.status, row.day_value), 0);
  const absent = marks.filter((row) => row.status === 'absent').length;
  const rate = working > 0 ? Math.round((present / working) * 1000) / 10 : null;

  const balance = card ? Math.max(0, card.totals.payable - card.received) : 0;
  const collectedShare =
    card && card.totals.payable > 0 ? Math.min(100, (card.received / card.totals.payable) * 100) : 0;

  const age = ageInYears(student.dob);
  const classSection = [student.class_name, student.section].filter(Boolean).join(' - ') || null;

  const address =
    [text('addr_line1'), text('addr_line2'), text('city'), text('state'), text('pincode')]
      .filter(Boolean)
      .join(', ') || null;

  const href = (tab: string) => `/students/${student.id}?tab=${tab}`;

  return (
    <div className="space-y-4">
      {/*
        The four questions, answered before anything is read. Each tile links to
        the tab that explains its number: a count of two missing documents is
        only useful next to a way of finding out which two.
      */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          icon={<CalendarCheck />}
          label="Attendance"
          value={rate === null ? '—' : `${rate}%`}
          note={
            rate === null
              ? 'Nothing marked yet'
              : rate < 75
                ? `Below the 75% line · ${absent} absent`
                : `${formatDays(present)} of ${working} working days`
          }
          tone={rate === null ? 'neutral' : rate < 75 ? 'danger' : 'good'}
        />

        {canSeeFees && card ? (
          <StatTile
            icon={<IndianRupee />}
            label="Fee outstanding"
            value={formatCurrency(balance)}
            note={
              balance > 0
                ? `${formatCurrency(card.received)} of ${formatCurrency(card.totals.payable)} received`
                : card.totals.payable > 0
                  ? 'Fully collected'
                  : 'Nothing charged this year'
            }
            // Nothing charged is not good news, it is no news: a green tile
            // there would claim a bill was settled that was never raised.
            tone={card.totals.payable === 0 ? 'neutral' : balance > 0 ? 'warning' : 'good'}
            href={`/students/${student.id}/fees`}
          />
        ) : (
          <StatTile
            icon={<IndianRupee />}
            label="Fee outstanding"
            value="Hidden"
            note="You are not allowed to see fees."
            tone="neutral"
          />
        )}

        <StatTile
          icon={<FileWarning />}
          label="Documents pending"
          value={String(counts.documentsOutstanding)}
          note={
            counts.documentsOutstanding > 0
              ? 'Required papers not collected'
              : counts.documentsRequired > 0
                ? 'The file is complete'
                : 'No document is required of this class'
          }
          tone={
            counts.documentsOutstanding > 0
              ? 'warning'
              : counts.documentsRequired > 0
                ? 'good'
                : 'neutral'
          }
          href={href('documents')}
        />

        <StatTile
          icon={<ShieldAlert />}
          label="Open incidents"
          value={String(counts.incidentsOpen)}
          note={counts.incidentsOpen > 0 ? 'Still awaiting an outcome' : 'Nothing open'}
          tone={counts.incidentsOpen > 0 ? 'danger' : 'good'}
          href={href('conduct')}
        />
      </div>

      {/*
        Facts on the left, numbers on the right. The two are read for different
        reasons — "who do I ring" against "what is owed" — and interleaving them
        in one three-column grid was what made the old layout a hunt.
      */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <div className="space-y-4">
          <Card tone="violet" icon={<UserRound />} title="About this student">
            <div className="flex items-center gap-4">
              <Avatar className="size-20 border border-border">
                {student.photo_url && <AvatarImage src={student.photo_url} alt="" />}
                <AvatarFallback className="text-lg font-semibold">
                  {name.slice(0, 2).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="text-base font-semibold">{name}</p>
                <p className="text-sm text-muted-foreground">
                  {classSection ?? 'Not assigned to a class'}
                  {student.roll_no ? ` · Roll ${student.roll_no}` : ''}
                </p>
                {student.promoted && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-warning-strong">
                    <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                    Promoted out of this year, so this is history and cannot be edited.
                  </p>
                )}
              </div>
            </div>

            <dl className="mt-5 grid gap-x-6 gap-y-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3">
              <Fact label="Admission no." value={student.admission_no} />
              <Fact
                label="Date of birth"
                value={
                  student.dob
                    ? `${formatDate(student.dob)}${age !== null ? ` · ${age} yrs` : ''}`
                    : null
                }
              />
              <Fact label="Gender" value={student.gender} />
              <Fact label="Blood group" value={student.blood_group} />
              <Fact label="Religion" value={student.religion} />
              <Fact label="Category" value={text('category')} />
              <Fact label="House" value={text('house')} />
              <Fact label="Mother tongue" value={text('mother_tongue')} />
              <Fact label="Nationality" value={text('nationality')} />
              <Fact label="UID" value={text('uid')} />
              <Fact
                label="Admitted"
                value={student.date_of_admission ? formatDate(student.date_of_admission) : null}
              />
              <Fact label="Admission class" value={text('admission_class')} />
            </dl>

            {address && (
              <p className="mt-4 flex items-start gap-2 border-t border-border pt-4 text-sm">
                <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span>{address}</span>
              </p>
            )}
          </Card>

          {/*
            Every number here is dialled or written to, so each is a link rather
            than a string to copy out by hand. A front desk ringing a parent from
            a phone should not be retyping ten digits off a screen.
          */}
          <Card tone="rose" icon={<Users />} title="Family & contacts">
            <div className="space-y-3">
              <Contact
                role="Father"
                name={student.father_name ?? text('father_name')}
                phone={text('father_mobile')}
                email={text('father_email')}
                occupation={text('father_occupation')}
              />
              <Contact
                role="Mother"
                name={student.mother_name ?? text('mother_name')}
                phone={text('mother_mobile')}
                email={text('mother_email')}
                occupation={text('mother_occupation')}
              />
              <Contact
                role={text('guardian_relation') ?? 'Guardian'}
                name={student.guardian_name ?? text('guardian_name')}
                phone={student.guardian_phone ?? text('guardian_mobile')}
                email={text('guardian_email')}
                occupation={text('guardian_occupation')}
              />
              <Contact
                role="The student"
                name={name}
                phone={student.phone}
                email={student.email}
                occupation={null}
              />
            </div>

            {text('primary_contact') && (
              <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">
                Primary contact for this family:{' '}
                <span className="font-medium text-foreground">{text('primary_contact')}</span>
              </p>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card tone="teal" icon={<CircleCheck />} title="Standing">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">Status on the roll</p>
                <p className="mt-0.5 text-sm font-medium">
                  {student.status !== 'active'
                    ? 'Off the roll — not in registers or fee runs'
                    : student.inactive_from
                      ? `On the roll until ${formatDate(student.inactive_from)}`
                      : 'On the active roll'}
                </p>
              </div>
              <StudentStatusToggle
                studentId={student.id}
                studentName={name}
                status={student.status}
                inactiveFrom={student.inactive_from}
                canEdit={canEdit}
                promoted={Boolean(student.promoted)}
              />
            </div>

            {/*
              Why they are off the roll, stated where the status is — not two
              tabs away. An inactive record whose reason has to be hunted for is
              the state 0252 exists to end.
            */}
            {student.inactive_type && (
              <div
                className={cn(
                  'mt-3 space-y-1.5 rounded-lg border p-3 text-sm',
                  student.status === 'active'
                    ? 'border-warning/30 bg-warning-subtle/50'
                    : 'border-border bg-muted/40',
                )}
              >
                <p className="font-medium">{exitTypeLabel(student.inactive_type)}</p>
                {student.inactive_reason && (
                  <p className="text-muted-foreground">{student.inactive_reason}</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {student.status === 'active' ? 'Last day' : 'Last attended'}{' '}
                  {student.inactive_from ? formatDate(student.inactive_from) : 'unrecorded'}
                  {student.deactivated_at && ` · recorded ${formatDateTime(student.deactivated_at)}`}
                </p>
                {/*
                  Only on the pending side, and only ever once: a record that
                  has already flipped does not need to be told what is going to
                  happen to it.
                */}
                {student.status === 'active' && student.inactive_from && (
                  <p className="text-xs font-medium text-warning-strong">
                    Comes off the roll automatically on {formatDate(dayAfter(student.inactive_from))}
                    . Until then they stay in the register, the fee run and the class lists.
                  </p>
                )}
              </div>
            )}

            {standingHistory.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-xs font-medium text-muted-foreground">Standing history</p>
                <ul className="mt-2 space-y-2">
                  {standingHistory.map((entry) => (
                    <li key={entry.id} className="flex gap-2.5 text-xs">
                      {/* Colour is a second signal only — the words on the right
                          already say which direction this was. */}
                      <span
                        className={cn(
                          'mt-1.5 size-1.5 shrink-0 rounded-full',
                          entry.becameInactive ? 'bg-muted-foreground/50' : 'bg-success',
                        )}
                        aria-hidden
                      />
                      <div className="min-w-0">
                        <p className="text-foreground">
                          {entry.becameInactive ? 'Marked inactive' : 'Made active again'}
                          {' by '}
                          <span className="font-medium">{entry.actor ?? 'a deleted user'}</span>
                          {entry.role && (
                            <span className="text-muted-foreground"> ({entry.role})</span>
                          )}
                        </p>
                        <p className="text-muted-foreground">{formatDateTime(entry.at)}</p>
                        {entry.becameInactive && entry.summary && (
                          <p className="mt-0.5 text-muted-foreground">{entry.summary}</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <dl className="mt-4 space-y-2.5 border-t border-border pt-4 text-sm">
              <Line label="Class-Section" value={classSection ?? '—'} />
              <Line label="Class teacher" value={classTeacher?.name ?? 'Not assigned'} />
              <Line
                label="Siblings linked"
                value={siblingCount > 0 ? String(siblingCount) : 'None'}
                href={siblingCount > 0 ? href('siblings') : undefined}
              />
              <Line
                label="Leave requests"
                value={leaveCount > 0 ? String(leaveCount) : 'None'}
                href={leaveCount > 0 ? href('leave') : undefined}
              />
              <Line
                label="Notes on file"
                value={counts.notes > 0 ? String(counts.notes) : 'None'}
                href={counts.notes > 0 ? href('notes') : undefined}
              />
            </dl>
          </Card>

          {canSeeFees && card ? (
            <Card
              tone="amber"
              icon={<IndianRupee />}
              title="Fee"
              action={
                <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
                  <Link href={`/students/${student.id}/fees`}>Fee card</Link>
                </Button>
              }
            >
              <p className="text-2xl font-semibold">{formatCurrency(card.totals.payable)}</p>
              <p className="text-xs text-muted-foreground">Total payable this year</p>

              {/*
                No meter where there is no ratio. With nothing charged the fill
                is zero-wide and all that shows is the track — which, being a
                step of the fill's own ramp, is a full green bar reading as
                "collected in full" under the words "0% collected".
              */}
              {card.totals.payable > 0 && (
                <Meter
                  percent={collectedShare}
                  tone={balance > 0 ? 'warning' : 'good'}
                  label={`${Math.round(collectedShare)}% collected`}
                />
              )}

              <dl className="mt-4 space-y-2 text-sm">
                <Line
                  label="Received"
                  value={formatCurrency(card.received)}
                  valueClass="text-success-strong"
                />
                <Line label="Still receivable" value={formatCurrency(balance)} />
                {card.refunded > 0 && (
                  <Line label="Refunded" value={formatCurrency(card.refunded)} />
                )}
              </dl>
            </Card>
          ) : (
            <Card tone="amber" icon={<IndianRupee />} title="Fee">
              <p className="text-sm text-muted-foreground">
                You are not allowed to see this student’s fees.
              </p>
            </Card>
          )}

          <Card tone="sky" icon={<CalendarCheck />} title="Attendance">
            {working === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing has been marked for this student yet.
              </p>
            ) : (
              <>
                <p className="text-2xl font-semibold">{rate}%</p>
                <p className="text-xs text-muted-foreground">
                  Present across {working} working days
                </p>

                <Meter
                  percent={rate ?? 0}
                  tone={rate !== null && rate < 75 ? 'danger' : 'good'}
                  label={
                    rate !== null && rate < 75 ? 'Below the 75% line' : 'At or above the 75% line'
                  }
                />

                <div className="mt-4 grid grid-cols-3 2xl:grid-fill-3 gap-2 text-center">
                  <Figure label="Working" value={working} />
                  <Figure label="Present" value={present} tone="good" />
                  <Figure label="Absent" value={absent} tone="danger" />
                </div>

                <p className="mt-3 text-xs text-muted-foreground">
                  Holidays are left out. They are not working days for anybody, and counting
                  them would pull down every child’s percentage by the same
                  wrong amount.
                </p>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Pieces                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The reserved status tints, and the neutral for "there is no answer".
 *
 * These are the application's own status tokens rather than a palette invented
 * here, so a warning on this screen is the same warning the fee counter and the
 * exit register draw. Nothing decorative is allowed to borrow one — the card
 * headers below use the section tones instead.
 */
const TONES = {
  good: { tile: 'bg-success-subtle text-success-strong', value: 'text-success-strong' },
  warning: { tile: 'bg-warning-subtle text-warning-strong', value: 'text-warning-strong' },
  danger: { tile: 'bg-destructive-subtle text-destructive', value: 'text-destructive' },
  neutral: { tile: 'bg-muted text-muted-foreground', value: 'text-foreground' },
} as const;

type Tone = keyof typeof TONES;

/**
 * One headline number.
 *
 * The value stays in ink rather than wearing its tone: at this size a warning
 * amber and a danger red are two shades of "not black" and read as decoration.
 * The glyph tile beside it carries the colour, and the note under it says the
 * same thing in words — which is what survives greyscale and colourblindness.
 *
 * Proportional figures, not `tabular-nums`: tabular gives every digit the width
 * of a zero, which at 24px leaves a number like 121 looking gappy. Tabular is
 * for columns that must align, which is the `Line` rows, not this.
 */
function StatTile({
  icon,
  label,
  value,
  note,
  tone,
  href,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  tone: Tone;
  href?: string;
}) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <p className="mt-1 truncate text-2xl font-semibold">{value}</p>
        </div>
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4.5',
            TONES[tone].tile,
          )}
          aria-hidden
        >
          {icon}
        </span>
      </div>
      <p className="mt-2 line-clamp-2 text-xs text-muted-foreground">{note}</p>
    </>
  );

  const shell = 'rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4';

  if (!href) return <div className={shell}>{body}</div>;

  return (
    <Link
      href={href}
      className={cn(
        shell,
        'block transition-colors hover:border-primary/40 hover:bg-accent/40',
        'focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
      )}
    >
      {body}
    </Link>
  );
}

/**
 * The decorative tones, kept apart from the status ones above.
 *
 * Same six-colour language the record form's sections use, so a reader moving
 * between the two tabs of one child sees one system rather than two.
 */
const CARD_TONES = {
  violet: { band: 'bg-violet-50 dark:bg-violet-950/40', tile: 'bg-violet-500 text-white dark:bg-violet-600' },
  sky: { band: 'bg-sky-50 dark:bg-sky-950/40', tile: 'bg-sky-500 text-white dark:bg-sky-600' },
  rose: { band: 'bg-rose-50 dark:bg-rose-950/40', tile: 'bg-rose-500 text-white dark:bg-rose-600' },
  amber: {
    band: 'bg-amber-50 dark:bg-amber-950/40',
    tile: 'bg-amber-500 text-amber-950 dark:bg-amber-600 dark:text-amber-50',
  },
  teal: { band: 'bg-teal-50 dark:bg-teal-950/40', tile: 'bg-teal-500 text-white dark:bg-teal-600' },
} as const;

function Card({
  tone,
  icon,
  title,
  action,
  children,
}: {
  tone: keyof typeof CARD_TONES;
  icon: ReactNode;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header
        className={cn(
          'flex items-center gap-3 border-b border-border px-4 py-3',
          CARD_TONES[tone].band,
        )}
      >
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg shadow-sm [&_svg]:size-4',
            CARD_TONES[tone].tile,
          )}
          aria-hidden
        >
          {icon}
        </span>
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight">{title}</h2>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/**
 * A ratio against a limit.
 *
 * The track is a lighter step of the fill's own ramp rather than a neutral grey,
 * so the bar reads as one object in one state across its whole width instead of
 * a coloured piece sitting in an unrelated grey slot. The fill keeps a rounded
 * end and is anchored square to its start.
 */
function Meter({ percent, tone, label }: { percent: number; tone: Tone; label: string }) {
  const clamped = Math.max(0, Math.min(100, percent));

  return (
    <div className="mt-3">
      <div
        className={cn(
          'h-2 overflow-hidden rounded-full',
          tone === 'good' && 'bg-success-subtle',
          tone === 'warning' && 'bg-warning-subtle',
          tone === 'danger' && 'bg-destructive-subtle',
          tone === 'neutral' && 'bg-muted',
        )}
        role="img"
        aria-label={label}
      >
        <div
          className={cn(
            'h-full rounded-r-full',
            tone === 'good' && 'bg-success-strong',
            tone === 'warning' && 'bg-warning-strong',
            tone === 'danger' && 'bg-destructive',
            tone === 'neutral' && 'bg-muted-foreground',
          )}
          style={{ width: `${clamped}%` }}
        />
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('truncate text-sm', !value && 'text-muted-foreground italic')}>
        {value || 'Not on record'}
      </dd>
    </div>
  );
}

function Line({
  label,
  value,
  valueClass,
  href,
}: {
  label: string;
  value: string;
  valueClass?: string;
  href?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('truncate font-medium tabular-nums', valueClass)}>
        {href ? (
          <Link href={href} className="underline-offset-2 hover:underline">
            {value}
          </Link>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

/**
 * One person the school might need to reach.
 *
 * A row with no name at all is dropped rather than printed as "Not on record":
 * three empty people stacked above the one real contact is the noise this card
 * exists to cut through.
 */
function Contact({
  role,
  name,
  phone,
  email,
  occupation,
}: {
  role: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  occupation: string | null;
}) {
  if (!name && !phone && !email) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-border bg-surface/50 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{role}</p>
        <p className="truncate text-sm font-medium">{name ?? 'Name not on record'}</p>
        {occupation && <p className="truncate text-xs text-muted-foreground">{occupation}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {phone && (
          <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
            <a href={`tel:${phone.replace(/\s/g, '')}`}>
              <Phone className="size-3.5" aria-hidden />
              {phone}
            </a>
          </Button>
        )}
        {email && (
          <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-xs">
            <a href={`mailto:${email}`} className="max-w-[14rem]">
              <Mail className="size-3.5" aria-hidden />
              <span className="truncate">{email}</span>
            </a>
          </Button>
        )}
      </div>
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: Tone }) {
  return (
    <div className="rounded-lg border border-border p-2">
      <p
        className={cn(
          'text-lg font-semibold',
          tone === 'good' && 'text-success-strong',
          tone === 'danger' && value > 0 && 'text-destructive',
        )}
      >
        {value}
      </p>
      <p className="text-[0.7rem] text-muted-foreground">{label}</p>
    </div>
  );
}

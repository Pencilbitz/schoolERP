'use client';

import { CalendarRange, ChevronRight, DoorClosed, DoorOpen, Landmark, Loader2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { EmptyState } from '@/components/shared/states';
import {
  setClassAdmissionOpen,
  setClassesAdmissionOpen,
  setSessionAdmissionEnabled,
} from '@/features/academics/actions';
import { boardTone, normaliseClassBoard } from '@/features/school/boards';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import { Callout, SetupCard } from '@/components/shared/setup/shell';

export interface ScopeSession {
  id: string;
  name: string;
  is_active: boolean;
  admission_enabled: boolean;
}

export interface ScopeClass {
  id: string;
  name: string;
  academic_session_id: string;
  admission_open: boolean;
  total_capacity: number | null;
  /** Which of the school's boards runs this class (0226). Null when none does. */
  board: string | null;
}

/** The group a class with no board — or one the school has dropped — falls into. */
const UNASSIGNED_LABEL = 'Not tied to a board';

/**
 * Which sessions and classes are taking admissions.
 *
 * Two switches deep on purpose, because the school's question is two questions:
 * a session is open for the year, and inside it a class has seats. A class
 * switch does nothing while its session is closed, so it is disabled rather
 * than left on next to a form that offers nothing — the screen would otherwise
 * be showing an "open" class that no parent can pick.
 */
export function ScopeCard({
  sessions,
  classes,
  boards,
  canEdit,
}: {
  sessions: ScopeSession[];
  classes: ScopeClass[];
  boards: string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  /**
   * Which sessions are expanded.
   *
   * Every session used to render its whole class list at once. A school with
   * four years of history and thirteen classes each is fifty-two switches down
   * one card, and the only list anybody opened this tab to change — the year
   * being admitted into — is somewhere in the middle of it.
   *
   * Seeded from the session actually accepting admissions, falling back to the
   * current year and then to the first row, so the card is never a stack of
   * closed headers with nothing to act on. A Set rather than a single id
   * because comparing this year's open classes with next year's is a normal
   * thing to be doing here.
   */
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const opening =
      sessions.find((row) => row.admission_enabled) ??
      sessions.find((row) => row.is_active) ??
      sessions[0];
    return new Set(opening ? [opening.id] : []);
  });

  function toggleExpanded(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function toggleSession(id: string, name: string, enabled: boolean) {
    setBusy(id);
    toastResult(
      await setSessionAdmissionEnabled(id, enabled),
      enabled ? `${name} is now accepting admissions.` : `${name} is closed for admissions.`,
    );
    setBusy(null);
    // Turning a session on is the moment its class list becomes worth reading,
    // so it opens itself rather than leaving a flipped switch above a closed
    // header with the next thing to do hidden inside it.
    if (enabled) setExpanded((current) => new Set(current).add(id));
    router.refresh();
  }

  async function toggleClass(id: string, name: string, open: boolean) {
    setBusy(id);
    toastResult(
      await setClassAdmissionOpen(id, open),
      open ? `${name} is open for admission.` : `${name} is closed for admission.`,
    );
    setBusy(null);
    router.refresh();
  }

  /**
   * Open or close a whole group — a session, or one board inside it.
   *
   * "We are admitting into next year" is one decision about a wing, not
   * thirteen decisions about classes, and saying it one switch at a time was
   * thirteen presses and thirteen refreshes of the list being pressed.
   *
   * Narrowed to the rows that would actually change, so opening a wing where
   * one class is already open reports "1 class opened" rather than claiming
   * thirteen. The per-class switches are untouched: this is a faster way to the
   * same state, never a replacement for setting one class on its own.
   */
  async function toggleGroup(key: string, label: string, rows: ScopeClass[], open: boolean) {
    const changing = rows.filter((row) => row.admission_open !== open);
    if (changing.length === 0) return;

    setBusy(key);
    toastResult(
      await setClassesAdmissionOpen(
        changing.map((row) => row.id),
        open,
      ),
      `${changing.length} ${changing.length === 1 ? 'class' : 'classes'} in ${label} ` +
        `${open ? 'opened' : 'closed'} for admission.`,
    );
    setBusy(null);
    router.refresh();
  }

  if (sessions.length === 0) {
    return (
      <EmptyState
        title="No academic sessions yet"
        description="Create an academic year before opening admissions."
      />
    );
  }

  const openSessions = sessions.filter((s) => s.admission_enabled).length;

  return (
    <SetupCard
      icon={CalendarRange}
      title="Open for admission"
      description="Turn on the academic year you are admitting into, then open the classes that have seats. Only classes inside an open academic year appear on the form, and everything else stays hidden from parents."
      badge={
        <Badge variant={openSessions > 0 ? 'success' : 'secondary'} className="tabular-nums">
          {openSessions} of {sessions.length} sessions open
        </Badge>
      }
    >
      {openSessions === 0 && (
        <Callout tone="warning" icon={DoorOpen}>
          No session is accepting admissions, so nothing can be admitted — on the public form or at
          the counter. Turn one on below.
        </Callout>
      )}

      <div className="space-y-4">
        {sessions.map((academicSession) => (
          <SessionSection
            key={academicSession.id}
            session={academicSession}
            classes={classes.filter((c) => c.academic_session_id === academicSession.id)}
            boards={boards}
            expanded={expanded.has(academicSession.id)}
            onToggleExpanded={() => toggleExpanded(academicSession.id)}
            busy={busy}
            canEdit={canEdit}
            onToggleSession={toggleSession}
            onToggleClass={toggleClass}
            onToggleGroup={toggleGroup}
          />
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/academic-sessions">Manage sessions</Link>
        </Button>
        <Button asChild variant="outline" size="sm">
          <Link href="/settings/classes">Manage classes</Link>
        </Button>
      </div>
    </SetupCard>
  );
}

/**
 * One academic session, and the classes inside it.
 *
 * Collapsed by default unless it is the one being admitted into — see the
 * `expanded` seed in `ScopeCard`. The header stays readable while closed: the
 * session switch, whether it is accepting, and how many of its classes are
 * open, so a collapsed row still answers the question without being opened.
 */
function SessionSection({
  session,
  classes,
  boards,
  expanded,
  onToggleExpanded,
  busy,
  canEdit,
  onToggleSession,
  onToggleClass,
  onToggleGroup,
}: {
  session: ScopeSession;
  classes: ScopeClass[];
  boards: string[];
  expanded: boolean;
  onToggleExpanded: () => void;
  busy: string | null;
  canEdit: boolean;
  onToggleSession: (id: string, name: string, enabled: boolean) => void;
  onToggleClass: (id: string, name: string, open: boolean) => void;
  onToggleGroup: (key: string, label: string, rows: ScopeClass[], open: boolean) => void;
}) {
  const openClasses = classes.filter((c) => c.admission_open).length;

  /**
   * The classes of this session, one group per board, in the school's own board
   * order with the untagged ones last.
   *
   * A school with one board — or none — gets a single group, which renders
   * without a heading: the flat list it always had. The grouping only appears
   * where there is something to group.
   */
  const groups = useMemo(() => {
    const byBoard = new Map<string, ScopeClass[]>();
    for (const row of classes) {
      const key = normaliseClassBoard(boards, row.board) ?? UNASSIGNED_LABEL;
      byBoard.set(key, [...(byBoard.get(key) ?? []), row]);
    }
    return [...boards, UNASSIGNED_LABEL]
      .filter((key) => byBoard.has(key))
      .map((key) => ({
        board: key === UNASSIGNED_LABEL ? null : key,
        label: key,
        rows: byBoard.get(key) ?? [],
      }));
  }, [classes, boards]);

  const panelId = `admission-scope-${session.id}`;
  // Every class switch inside is dead while the session itself is off, so the
  // group buttons must be too — otherwise "Open all" reports success and changes
  // nothing a parent can see on the form.
  const classesEditable = canEdit && session.admission_enabled;

  return (
    <section
      className={cn(
        'overflow-hidden rounded-lg border transition-colors',
        session.admission_enabled && 'border-primary/30',
      )}
    >
      <div
        className={cn(
          'flex items-center gap-3 p-3.5',
          expanded && 'border-b',
          session.admission_enabled ? 'bg-primary-subtle/40' : 'bg-muted/40',
        )}
      >
        {/*
          The disclosure and the switch are siblings, never nested. A switch
          inside the expand button would be a control within a control — invalid
          markup, and on touch the half that swallows the tap.
        */}
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <ChevronRight
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform',
              expanded && 'rotate-90',
            )}
            aria-hidden
          />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {session.name}
              {session.is_active && <Badge variant="secondary">Current year</Badge>}
              {session.admission_enabled ? (
                <Badge variant="success">Accepting admissions</Badge>
              ) : (
                <Badge variant="outline">Closed</Badge>
              )}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
              {classes.length === 0
                ? 'No classes in this academic year'
                : `${openClasses} of ${classes.length} classes open`}
            </span>
          </span>
        </button>

        <Switch
          checked={session.admission_enabled}
          disabled={!canEdit || busy === session.id}
          onCheckedChange={(checked) => onToggleSession(session.id, session.name, checked)}
          aria-label={`Admissions for ${session.name}`}
          className="shrink-0"
        />
      </div>

      {expanded && (
        <div id={panelId}>
          {classes.length === 0 ? (
            <p className="p-3.5 text-sm text-muted-foreground">
              No classes in this session yet.{' '}
              <Link href="/settings/classes" className="underline underline-offset-2">
                Add classes
              </Link>
              .
            </p>
          ) : (
            <>
              {/* The session-wide pair, above every group it covers. */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-3.5 py-2">
                <p className="text-xs text-muted-foreground">
                  {session.admission_enabled
                    ? 'Every class in this session, in one press.'
                    : 'Turn the session on above before you can open a class inside it.'}
                </p>
                <GroupButtons
                  scopeKey={`${session.id}-all`}
                  label={session.name}
                  rows={classes}
                  busy={busy}
                  disabled={!classesEditable}
                  onToggleGroup={onToggleGroup}
                />
              </div>

              {groups.map((group) => (
                <div key={group.label}>
                  {groups.length > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-surface/60 px-3.5 py-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                            boardTone(boards, group.board).chip,
                          )}
                        >
                          <Landmark className="size-3" aria-hidden />
                          {group.label}
                        </span>
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {group.rows.filter((row) => row.admission_open).length} of{' '}
                          {group.rows.length} open
                        </span>
                      </span>
                      <GroupButtons
                        scopeKey={`${session.id}-${group.label}`}
                        label={group.label}
                        rows={group.rows}
                        busy={busy}
                        disabled={!classesEditable}
                        onToggleGroup={onToggleGroup}
                      />
                    </div>
                  )}

                  {/* Two columns from `sm` up: a school with twelve classes is
                      otherwise a column of switches taller than the screen, and
                      the reader is comparing them, not reading them in order. */}
                  <ul className="grid sm:grid-cols-2">
                    {group.rows.map((classRecord, index) => (
                      <li
                        key={classRecord.id}
                        className={cn(
                          'flex items-center justify-between gap-3 border-b px-3.5 py-2.5',
                          'sm:[&:nth-last-child(-n+2)]:border-b-0 sm:odd:border-r',
                          index === group.rows.length - 1 && 'border-b-0',
                          !session.admission_enabled && 'opacity-60',
                        )}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{classRecord.name}</p>
                          <p className="text-xs text-muted-foreground tabular-nums">
                            {classRecord.total_capacity !== null
                              ? `${classRecord.total_capacity} seats`
                              : 'No seat limit set'}
                          </p>
                        </div>
                        <Switch
                          checked={classRecord.admission_open}
                          disabled={!classesEditable || busy === classRecord.id}
                          onCheckedChange={(checked) =>
                            onToggleClass(classRecord.id, classRecord.name, checked)
                          }
                          aria-label={`Admission for ${classRecord.name}`}
                          className="shrink-0"
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * Open-all and close-all for one group of classes.
 *
 * Each is disabled when it would do nothing — every class already open, or
 * already closed — so the pair says what state the group is in before either is
 * pressed, and pressing one can never produce a "0 classes opened" toast.
 */
function GroupButtons({
  scopeKey,
  label,
  rows,
  busy,
  disabled,
  onToggleGroup,
}: {
  scopeKey: string;
  label: string;
  rows: ScopeClass[];
  busy: string | null;
  disabled: boolean;
  onToggleGroup: (key: string, label: string, rows: ScopeClass[], open: boolean) => void;
}) {
  const allOpen = rows.every((row) => row.admission_open);
  const allClosed = rows.every((row) => !row.admission_open);
  const working = busy === scopeKey;

  return (
    <span className="flex shrink-0 items-center gap-1">
      {working && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 bg-card px-2 text-xs"
        disabled={disabled || working || allOpen || rows.length === 0}
        onClick={() => onToggleGroup(scopeKey, label, rows, true)}
      >
        <DoorOpen className="size-3.5" aria-hidden />
        Open all
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-7 bg-card px-2 text-xs"
        disabled={disabled || working || allClosed || rows.length === 0}
        onClick={() => onToggleGroup(scopeKey, label, rows, false)}
      >
        <DoorClosed className="size-3.5" aria-hidden />
        Close all
      </Button>
    </span>
  );
}

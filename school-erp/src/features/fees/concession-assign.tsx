'use client';

import { Plus, Search, Users, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { assignConcession, withdrawConcession } from '@/features/fees/actions';
import {
  OPEN_ENDED_VALUE,
  chainFor,
  type ApprovalBand,
} from '@/features/fees/approval-band-policy';
import { CONCESSION_KIND_LABELS, CONCESSION_KIND_NOTES } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatNumber } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ConcessionKind, ConcessionStatus } from '@/types/database';

import { FEE_RAIL } from './colour';
import {
  CONCESSION_CHIP,
  CONCESSION_COLOUR,
  STATUS_DOT,
  STATUS_LABEL,
  STATUS_PILL,
  describeConcessionValue,
} from './concession-tone';

export interface AssignStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  category: string | null;
}

export interface AssignedRow {
  id: string;
  studentId: string;
  concessionId: string;
  status: ConcessionStatus;
}

export interface ConcessionOption {
  id: string;
  name: string;
  kind: ConcessionKind;
  percent: boolean;
  value: number;
}

function describeValue(option: ConcessionOption) {
  return describeConcessionValue(option.percent, option.value);
}

/** The three ways a clerk narrows this roll. */
const FILTERS = [
  { key: 'all', label: 'Everyone' },
  { key: 'holding', label: 'Holding one' },
  { key: 'pending', label: 'Awaiting approval' },
  { key: 'none', label: 'On nothing' },
] as const;

type Filter = (typeof FILTERS)[number]['key'];

/**
 * Who is getting what.
 *
 * The assignment and the concessions a student already holds are the same
 * question asked twice, so they share a row rather than living on two screens.
 * Nothing here grants anything: every row this writes is pending until it is
 * approved, which is why the chips say so rather than showing a tick.
 *
 * ── What the table could not do ────────────────────────────────────────────
 * It listed a class in admission order and offered one button per row, which is
 * fine for the child a parent is standing in front of you about and useless for
 * the job this screen is actually opened to do: granting the sibling concession
 * to the eleven families who claimed it this week. So the roll can now be
 * searched, narrowed to who is on something and who is on nothing, and worked
 * in bulk — one concession, one reason, as many students as are ticked.
 */
export function ConcessionAssign({
  students,
  rows,
  concessions,
  assignable,
  classNav,
  canEdit,
  needsApproval,
  bands = [],
  approverNames = {},
}: {
  students: AssignStudent[];
  rows: AssignedRow[];
  /** Every concession, retired ones included — the chips name what was given. */
  concessions: ConcessionOption[];
  /** Only the ones still active. A retired discount is not offered again. */
  assignable: ConcessionOption[];
  /**
   * The class picker, rendered on the server and slotted into this toolbar.
   *
   * It belongs in the same frame as the search and the filters — all three
   * narrow what the table below shows — but it is a set of links, and links
   * that survive without JavaScript should not be rebuilt as client state to
   * satisfy a layout.
   */
  classNav?: ReactNode;
  canEdit: boolean;
  /**
   * Whether this school makes a concession wait for a second signature.
   *
   * Read from `approvals.concession_approval`. Without it every sentence on
   * this screen was written as though approval were mandatory — "this is a
   * request", "Send for approval" — and a school that has turned the second
   * signature off would be told its discount was queued at the exact moment the
   * server granted it.
   */
  needsApproval: boolean;
  /**
   * The school's amount scale for a concession (0272), read here so the screen
   * can say what THIS one will need rather than what concessions need in
   * general.
   *
   * Empty is "no bands set", and the switch above decides instead — `chainFor`'s
   * null-versus-empty, carried intact: a band naming nobody is a school saying
   * a discount this size goes through unsigned, which is a different statement
   * from having set no scale at all.
   */
  bands?: ApprovalBand[];
  /** Approver id → name, so the screen can say WHO rather than "somebody". */
  approverNames?: Record<string, string>;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<AssignStudent[] | null>(null);
  const [choice, setChoice] = useState('');
  const [remark, setRemark] = useState('');
  const [pending, startTransition] = useTransition();

  const optionById = useMemo(
    () => new Map(concessions.map((option) => [option.id, option])),
    [concessions],
  );

  const byStudent = useMemo(() => {
    const map = new Map<string, AssignedRow[]>();
    for (const row of rows) {
      const list = map.get(row.studentId) ?? [];
      list.push(row);
      map.set(row.studentId, list);
    }
    return map;
  }, [rows]);

  // A row counts as "holding" only on an approved or pending row: a withdrawn
  // request is a fact about who asked, not a discount anybody has.
  const standing = useMemo(() => {
    const map = new Map<string, { approved: number; pending: number }>();
    for (const row of rows) {
      const entry = map.get(row.studentId) ?? { approved: 0, pending: 0 };
      if (row.status === 'approved') entry.approved += 1;
      if (row.status === 'pending') entry.pending += 1;
      map.set(row.studentId, entry);
    }
    return map;
  }, [rows]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return students.filter((student) => {
      if (
        needle &&
        !student.name.toLowerCase().includes(needle) &&
        !(student.admissionNo ?? '').toLowerCase().includes(needle)
      ) {
        return false;
      }
      const held = standing.get(student.id) ?? { approved: 0, pending: 0 };
      if (filter === 'holding') return held.approved > 0;
      if (filter === 'pending') return held.pending > 0;
      if (filter === 'none') return held.approved === 0 && held.pending === 0;
      return true;
    });
  }, [students, query, filter, standing]);

  const counts = useMemo(() => {
    let holding = 0;
    let waiting = 0;
    let none = 0;
    for (const student of students) {
      const held = standing.get(student.id) ?? { approved: 0, pending: 0 };
      if (held.approved > 0) holding += 1;
      if (held.pending > 0) waiting += 1;
      // Counted, not subtracted: a child holding one concession and waiting on
      // a second is in both of the first two counts, so `total − holding −
      // waiting` would report a class as having fewer students on nothing than
      // it has — and can go negative.
      if (held.approved === 0 && held.pending === 0) none += 1;
    }
    return { holding, waiting, none };
  }, [students, standing]);

  const chosen = choice ? optionById.get(choice) : undefined;

  /**
   * Who has to sign for THIS concession — the amount decides, not the act.
   *
   * ── What was wrong ────────────────────────────────────────────────────────
   * The screen read only `approvals.concession_approval`, so every assignment
   * was described the same way. A school with a "up to ₹1,000 nobody signs"
   * band was told "Send for approval" over a ₹500 sibling discount that in fact
   * went straight through — and the settings page states the rule the other
   * way round: where a school sets bands, the bands decide, and the switch is
   * only for schools that set none.
   *
   * `chainFor` is the same matcher `assignConcession` runs when it opens the
   * chain, which is why it lives on the client side of the `server-only` line.
   * A percentage is banded open-ended for the reason `OPEN_ENDED_VALUE`
   * documents: 50% is a different sum on every bill, so the top band signs.
   *
   * Nothing is chosen yet on first open, and the answer then is the school's
   * general one — the switch — because there is no amount to band.
   */
  const chain = chosen
    ? chainFor(bands, chosen.percent ? OPEN_ENDED_VALUE : chosen.value)
    : null;
  const willWait = chain === null ? needsApproval : chain.length > 0;
  const signatories = (chain ?? []).map(
    (id) => approverNames[id] ?? 'somebody who has since left',
  );
  const selected = shown.filter((student) => picked.has(student.id));
  const allShownPicked = shown.length > 0 && selected.length === shown.length;

  function toggle(id: string) {
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setPicked((previous) => {
      if (allShownPicked) return new Set<string>();
      const next = new Set(previous);
      for (const student of shown) next.add(student.id);
      return next;
    });
  }

  function open(people: AssignStudent[]) {
    setTarget(people);
    setChoice('');
    setRemark('');
  }

  /**
   * One request per student, sent in order.
   *
   * Deliberately not a single call: the action refuses a student who is already
   * at the school's concession cap, or who already holds this discount, and
   * those are per-student answers. Sending them one at a time means eleven
   * students with one bad row grant ten rather than none, and the toast says
   * which happened.
   */
  function save() {
    if (!target || target.length === 0 || !choice) return;
    startTransition(async () => {
      let granted = 0;
      let firstError: string | undefined;

      for (const student of target) {
        const result = await assignConcession({
          student_id: student.id,
          concession_id: choice,
          remark: remark.trim() === '' ? null : remark.trim(),
        });
        if (result?.ok) granted += 1;
        else if (!firstError) firstError = result?.error ?? 'Something went wrong.';
      }

      if (granted === target.length) {
        toast.success(
          needsApproval
            ? target.length === 1
              ? 'Sent for approval.'
              : `${formatNumber(granted)} requests sent for approval.`
            : target.length === 1
              ? 'Concession granted.'
              : `${formatNumber(granted)} concessions granted.`,
        );
        setTarget(null);
        setPicked(new Set());
      } else if (granted > 0) {
        // A partial result is neither a success nor a failure, and saying only
        // one of the two would leave a clerk believing eleven families were
        // recorded when nine were.
        toast.warning(
          `${formatNumber(granted)} of ${formatNumber(target.length)} sent. ${firstError ?? ''}`.trim(),
        );
        setTarget(null);
        setPicked(new Set());
      } else {
        toast.error(firstError ?? 'Nothing was assigned.');
      }

      router.refresh();
    });
  }

  function withdraw(row: AssignedRow) {
    startTransition(async () => {
      toastResult(await withdrawConcession(row.id), 'Request withdrawn.');
      router.refresh();
    });
  }

  return (
    <>
      {/* One toolbar, ruled.
          Class, search and the four narrowings were three bands stacked above
          the table, which read as three separate controls belonging to three
          different things. They are one question — which rows do I want — so
          they share a frame and a hairline. */}
      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface/60">
        {classNav && <div className="px-3 py-2.5">{classNav}</div>}

        <div className="flex flex-wrap items-center gap-2 p-2.5">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search this class by name or admission number"
            aria-label="Search students"
            className="bg-card pl-9"
          />
        </div>

          <nav aria-label="Filter students" className="flex flex-wrap gap-1.5">
          {FILTERS.map((option) => {
            const on = option.key === filter;
            const count =
              option.key === 'all'
                ? students.length
                : option.key === 'holding'
                  ? counts.holding
                  : option.key === 'pending'
                    ? counts.waiting
                    : counts.none;

            return (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilter(option.key)}
                aria-pressed={on}
                className={cn(
                  'flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  on
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border text-muted-foreground hover:bg-accent hover:text-foreground',
                )}
              >
                {option.label}
                <span className={cn('text-xs tabular-nums', on ? 'opacity-80' : 'opacity-60')}>
                  {formatNumber(count)}
                </span>
              </button>
            );
          })}
          </nav>
        </div>
      </div>

      {/* The bulk bar. Present only when something is ticked, so it never sits
          on the page as a control with nothing to act on. */}
      {canEdit && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/45 bg-primary-subtle px-4 py-2.5 text-sm text-primary-subtle-foreground">
          <Users className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold tabular-nums">{formatNumber(selected.length)}</strong>{' '}
            {selected.length === 1 ? 'student' : 'students'} selected.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
          <Button size="sm" onClick={() => open(selected)}>
            <Plus className="size-4" aria-hidden />
            Assign to {formatNumber(selected.length)}
          </Button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canEdit && (
                <th className="w-10">
                  <Checkbox
                    checked={allShownPicked}
                    onCheckedChange={toggleAll}
                    aria-label="Select every student shown"
                  />
                </th>
              )}
              <th>Student</th>
              <th className="w-40">Fee category</th>
              <th>Concessions</th>
              {canEdit && (
                <th className="w-28">
                  <span className="sr-only">Assign</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.length === 0 && (
              <tr>
                <td
                  colSpan={canEdit ? 5 : 3}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  No student in this class matches that.
                </td>
              </tr>
            )}

            {shown.map((student) => {
              const held = byStudent.get(student.id) ?? [];
              const on = picked.has(student.id);

              return (
                <tr
                  key={student.id}
                  className={cn('transition-colors', on ? 'bg-primary-subtle/40' : 'hover:bg-accent/40')}
                >
                  {canEdit && (
                    <td className="px-4 py-3 align-top">
                      <Checkbox
                        checked={on}
                        onCheckedChange={() => toggle(student.id)}
                        aria-label={`Select ${student.name}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium">{student.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {student.admissionNo ?? 'No admission number'}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top text-muted-foreground">
                    {student.category ?? 'Not allocated'}
                  </td>
                  <td className="px-4 py-3 align-top">
                    {held.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      <ul className="flex flex-wrap gap-1.5">
                        {held.map((row) => {
                          const option = optionById.get(row.concessionId);
                          return (
                            <li
                              key={row.id}
                              className={cn(
                                'inline-flex items-center gap-1.5 rounded-full py-1 pr-1 pl-2 text-xs font-medium',
                                STATUS_PILL[row.status],
                              )}
                              title={STATUS_LABEL[row.status]}
                            >
                              {/* The status as a dot as well as a tint: the
                                  four fills are readable side by side and much
                                  less so alone, and this is the column a
                                  reader scans down. */}
                              <span
                                className={cn('size-1.5 rounded-full', STATUS_DOT[row.status])}
                                aria-hidden
                              />
                              <span>
                                {option?.name ?? 'Unknown'}
                                {option && ` · ${describeValue(option)}`}
                              </span>
                              {/* Approved rows carry no remove button: the
                                  action refuses them, and offering a control
                                  that always fails is worse than not offering
                                  one. */}
                              {canEdit && row.status === 'pending' ? (
                                <button
                                  type="button"
                                  onClick={() => withdraw(row)}
                                  disabled={pending}
                                  aria-label={`Withdraw ${option?.name ?? 'concession'}`}
                                  className="rounded-full p-0.5 transition-opacity hover:opacity-70 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
                                >
                                  <X className="size-3" aria-hidden />
                                </button>
                              ) : (
                                <span className="pr-1.5" />
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right align-top">
                      <Button size="sm" variant="outline" onClick={() => open([student])}>
                        <Plus className="size-4" aria-hidden />
                        Assign
                      </Button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* The legend. Four tints mean nothing until somebody says what they are,
          and the difference between "approved" and "awaiting" is the difference
          between money given away and money offered. */}
      {rows.length > 0 && (
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          {(['approved', 'pending', 'rejected', 'withdrawn'] as ConcessionStatus[]).map(
            (status) => (
              <li key={status} className="flex items-center gap-1.5">
                <span className={cn('size-2 rounded-full', STATUS_DOT[status])} aria-hidden />
                {STATUS_LABEL[status]}
              </li>
            ),
          )}
        </ul>
      )}

      <Dialog open={target !== null} onOpenChange={(next) => !next && setTarget(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {target && target.length > 1
                ? `Assign a concession to ${formatNumber(target.length)} students`
                : 'Assign a concession'}
            </DialogTitle>
            <DialogDescription>
              {target && target.length === 1
                ? target[0].name
                : target?.map((student) => student.name).join(', ')}
              {' · '}
              {willWait
                ? 'this is a request. Nothing comes off the bill until it has been approved.'
                : 'this school grants a concession as it is assigned. The bill drops as soon as you save, and you are recorded as having signed for it.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="concession">Concession</Label>
              <Select value={choice} onValueChange={setChoice}>
                <SelectTrigger id="concession">
                  <SelectValue placeholder="Choose a concession" />
                </SelectTrigger>
                <SelectContent>
                  {assignable.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.name} · {CONCESSION_KIND_LABELS[option.kind]} ·{' '}
                      {describeValue(option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* What was chosen, restated. A select collapses to one line of
                small text the moment it closes, and this is a decision about
                money that somebody is about to make for eleven families. */}
            {chosen && (
              <div className="relative overflow-hidden rounded-lg border border-border bg-surface/60 py-3 pr-4 pl-5">
                <span
                  className={cn(
                    'absolute inset-y-0 left-0 w-1',
                    FEE_RAIL[CONCESSION_COLOUR[chosen.kind]] ?? FEE_RAIL.sky,
                  )}
                  aria-hidden
                />
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{chosen.name}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {CONCESSION_KIND_NOTES[chosen.kind]}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-lg font-semibold tabular-nums">{describeValue(chosen)}</p>
                    <span
                      className={cn(
                        'mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium',
                        CONCESSION_CHIP[chosen.kind] ?? CONCESSION_CHIP.general,
                      )}
                    >
                      {CONCESSION_KIND_LABELS[chosen.kind]}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* ── What this particular discount will need ────────────────────
                Named people where the school has named them: "the principal
                signs, because it is over ₹1,000" is a different amount of help
                from "it needs approval" to somebody deciding what to promise a
                family. Only once a concession is chosen — before that there is
                no amount to band, and the sentence in the header above is the
                school's general answer. */}
            {chosen && (
              <p
                className={cn(
                  'rounded-lg px-3.5 py-2.5 text-xs leading-relaxed',
                  willWait
                    ? 'bg-warning-subtle/50 text-warning-strong'
                    : 'bg-muted/60 text-muted-foreground',
                )}
              >
                {willWait
                  ? signatories.length > 0
                    ? `${signatories.join(', then ')} ${signatories.length === 1 ? 'has' : 'have'} to sign for ${describeValue(chosen)}. It takes nothing off the bill until then.`
                    : 'This waits for a second signature, and takes nothing off the bill until it is granted.'
                  : chain === null
                    ? 'This school grants a concession as it is assigned. The bill drops as soon as you save.'
                    : `${describeValue(chosen)} is inside the band that needs no signature. The bill drops as soon as you save.`}
              </p>
            )}

            <div className="grid gap-2">
              <Label htmlFor="remark">Why (optional)</Label>
              <Textarea
                id="remark"
                value={remark}
                onChange={(event) => setRemark(event.target.value)}
                rows={3}
                maxLength={200}
                placeholder="Elder sibling in Class VIII, admission no. 2024/118."
              />
              <p className="text-xs text-muted-foreground">
                {willWait
                  ? 'The approver reads this. A claim with nothing behind it is usually sent back.'
                  : 'Recorded against the assignment, and it is the only place the reason for this discount will be written down.'}
                {target && target.length > 1
                  ? ' The same reason is recorded against every student selected.'
                  : ''}
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setTarget(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || choice === ''}>
              {pending
                ? willWait
                  ? 'Sending…'
                  : 'Granting…'
                : target && target.length > 1
                  ? willWait
                    ? `Send ${formatNumber(target.length)} for approval`
                    : `Grant to ${formatNumber(target.length)}`
                  : willWait
                    ? 'Send for approval'
                    : 'Grant concession'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

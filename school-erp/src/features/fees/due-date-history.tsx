import { ArrowRight, CalendarClock, CircleAlert, History } from '@/components/icon-set';

import { formatCurrency, formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { FeeDueDateChangeRow } from '@/types/database';
import { LedgerSheet } from '@/features/fees/ui';

/**
 * Every time a due date on this plan was moved.
 *
 * ── Why this sits under the editor rather than on the audit page ───────────
 * The person who needs it is the bursar with a parent in front of them asking
 * why the fine appeared, and the answer — "Q2 used to be the 15th, the
 * principal extended it to the 31st on the 12th, after we had already taken
 * ₹1.2 lakh against it" — has to be one scroll from the dates themselves. The
 * general audit log (0011) still records the same change, and is still where
 * somebody auditing the whole school starts; this is the fee module answering
 * its own question on its own screen.
 *
 * ── What each row has to say, and why all four parts are there ─────────────
 * The dates alone are not an answer. "Overdue moved from the 15th to the 31st"
 * could be a typo corrected before anybody was billed, or a decision taken
 * three weeks into collection that retroactively unmade fines the school had
 * already charged. The collected figure — captured AT THE CHANGE, not
 * recomputed now — is what tells those two apart, so it is on the row rather
 * than a click away, and it is phrased as a sentence rather than a bare number
 * because "₹0" and "nothing had been collected" read very differently at a
 * glance.
 *
 * ── Why the unmoved date is still printed ──────────────────────────────────
 * A row showing only what changed makes the reader hold the other half in
 * their head, and the two dates are only meaningful as a pair — an overdue
 * date says nothing without the due date it follows. Both are shown; the one
 * that did not move is dimmed and labelled, which is faster to read than
 * absence and cannot be mistaken for "there is no due date".
 */
export function DueDateHistory({ changes }: { changes: FeeDueDateChangeRow[] }) {
  return (
    <LedgerSheet
      caption="Due date history"
      note="Every change to a due or overdue date on this plan. It shows what the date was, who changed it, and what had already been collected against it at the time."
      aside={
        changes.length > 0 && (
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {formatNumber(changes.length)} {changes.length === 1 ? 'change' : 'changes'}
          </span>
        )
      }
    >
      {changes.length === 0 ? (
        <p className="flex items-start gap-2.5 px-5 py-8 text-center text-sm text-muted-foreground sm:text-left">
          <History className="mt-0.5 hidden size-4 shrink-0 sm:block" aria-hidden />
          <span>
            No due date on this plan has been moved. Once one is moved, this register
            keeps what it was, who changed it and when. A due date is what a
            family was told, so it is not overwritten quietly.
          </span>
        </p>
      ) : (
        <ol className="divide-y divide-border">
          {changes.map((change) => (
            <ChangeRow key={change.id} change={change} />
          ))}
        </ol>
      )}
    </LedgerSheet>
  );
}

function ChangeRow({ change }: { change: FeeDueDateChangeRow }) {
  const afterCollection = change.collected_receipts > 0;

  return (
    <li className={cn('px-5 py-4', afterCollection && 'bg-warning-subtle/30')}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-semibold">
          {change.installment_seq !== null && (
            <span className="mr-1.5 text-xs font-medium text-muted-foreground tabular-nums">
              {String(change.installment_seq).padStart(2, '0')}
            </span>
          )}
          {change.installment_name}
          {change.installment_id === null && (
            <span className="ml-2 rounded-full border border-border px-2 py-0.5 text-[11px] font-normal text-muted-foreground">
              since removed
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatDateTime(change.changed_at)}
        </p>
      </div>

      <dl className="mt-2.5 grid gap-2 sm:grid-cols-2">
        <DateMove
          label="Due from"
          from={change.previous_due_start_date}
          to={change.due_start_date}
        />
        <DateMove
          label="Overdue from"
          from={change.previous_due_end_date}
          to={change.due_end_date}
        />
      </dl>

      <p className="mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <span>
          Changed by{' '}
          <span className="font-medium text-foreground">
            {change.changed_by_name ?? 'a user who has since been removed'}
          </span>
          {change.changed_by_role && ` (${change.changed_by_role})`}
        </span>
      </p>

      {/* The sentence that decides how the row reads. Present whichever way it
          falls: "nothing had been collected" is as much a finding as the
          opposite, and leaving it out on the quiet case would make its absence
          ambiguous — no collection, or no record of it? */}
      <p
        className={cn(
          'mt-1.5 flex items-start gap-1.5 text-xs',
          afterCollection ? 'text-warning-strong' : 'text-muted-foreground',
        )}
      >
        {afterCollection ? (
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
        ) : (
          <CalendarClock className="mt-px size-3.5 shrink-0" aria-hidden />
        )}
        <span className="tabular-nums">
          {afterCollection ? (
            <>
              Changed after collection had started —{' '}
              <strong className="font-semibold">{formatCurrency(change.collected_amount)}</strong>{' '}
              was already received against this instalment, over{' '}
              {formatNumber(change.collected_receipts)}{' '}
              {change.collected_receipts === 1 ? 'receipt' : 'receipts'}.
            </>
          ) : (
            'Nothing had been collected against this instalment when the date moved.'
          )}
        </span>
      </p>

      {change.reason && (
        <p className="mt-2 border-l-2 border-border pl-3 text-sm text-muted-foreground italic">
          {change.reason}
        </p>
      )}
    </li>
  );
}

/**
 * One date, before and after.
 *
 * The shift is printed in days because that is the unit the question is asked
 * in — "how much longer did they get" — and two dates a fortnight apart do not
 * subtract themselves in the reader's head. Computed here from the two ISO
 * strings rather than stored: it is the difference between two columns on the
 * same row and a third column holding it could only ever disagree with them.
 */
function DateMove({ label, from, to }: { label: string; from: string; to: string }) {
  const moved = from !== to;
  const days = moved ? dayShift(from, to) : 0;

  return (
    <div className="min-w-0">
      <dt className="eyebrow">{label}</dt>
      <dd
        className={cn(
          'flex flex-wrap items-center gap-1.5 text-sm tabular-nums',
          !moved && 'text-muted-foreground',
        )}
      >
        {moved ? (
          <>
            <span className="text-muted-foreground line-through">{formatDate(from)}</span>
            <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="font-semibold">{formatDate(to)}</span>
            {days !== 0 && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[11px] leading-tight',
                  days > 0
                    ? 'bg-warning-subtle text-warning-strong'
                    : 'bg-destructive/10 text-destructive',
                )}
              >
                {days > 0 ? '+' : '−'}
                {formatNumber(Math.abs(days))} {Math.abs(days) === 1 ? 'day' : 'days'}
              </span>
            )}
          </>
        ) : (
          <>
            <span>{formatDate(to)}</span>
            <span className="text-xs text-muted-foreground/80">unchanged</span>
          </>
        )}
      </dd>
    </div>
  );
}

/**
 * Whole days between two `yyyy-MM-dd` values.
 *
 * Parsed as UTC midnight on both sides deliberately. Reading them in the
 * browser's zone would put one of the pair on the wrong side of midnight for
 * any reader east or west of the server, and a fortnight's extension would
 * print as thirteen days for some of them.
 */
function dayShift(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

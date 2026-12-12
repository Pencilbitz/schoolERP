import { CalendarOff, ChevronDown, UserRoundX, Wallet } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { PersonAvatar } from '@/features/leave/person-avatar';
import { leaveTypeColor } from '@/features/leave/leave-display';
import {
  getLeaveLedger,
  getMyLeaveOffer,
  getMyLeaveRules,
  type LeaveLedgerPerson,
  type MyLeaveOption,
} from '@/features/leave/queries';
import { leaveYearLabel } from '@/features/leave/schema';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { StaffLeaveBalanceView } from '@/types/database';

/** "3", "3.5" — never "3.50", and never a floating-point tail. */
function days(value: number | string): string {
  const rounded = Math.round(Number(value) * 2) / 2;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** entitled + carried forward + any correction: the pool the year started with. */
function granted(row: StaffLeaveBalanceView): number {
  return Number(row.entitled) + Number(row.carried_forward) + Number(row.adjusted);
}

/**
 * One leave type as a meter.
 *
 * The headline is what is LEFT, because that is the number somebody opens this
 * screen to find; the bar underneath is what has gone, in the type's own
 * colour, so a glance says "half my casual leave is spent" without reading a
 * single figure. The six-column ledger is still there for the people who need
 * to reconcile it — it is just no longer the first thing anybody meets.
 */
function BalanceMeter({ row }: { row: StaffLeaveBalanceView }) {
  const pool = granted(row);
  const taken = Number(row.availed) + Number(row.encashed);
  const used = pool > 0 ? Math.min(100, Math.max(0, (taken / pool) * 100)) : 0;
  const overdrawn = Number(row.available) < 0;

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: leaveTypeColor(row.leave_type_color) }}
            aria-hidden
          />
          <p className="truncate text-sm font-medium">{row.leave_type_name}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!row.is_paid && (
            <Badge variant="secondary" className="text-[0.6875rem]">
              Unpaid
            </Badge>
          )}
          <span className="font-mono text-[0.6875rem] text-muted-foreground">
            {row.leave_type_code}
          </span>
        </div>
      </div>

      {row.counts_toward_balance ? (
        <>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span
              className={cn(
                'text-[1.625rem] leading-none font-semibold tabular-nums tracking-tight',
                overdrawn && 'text-destructive',
              )}
            >
              {days(row.available)}
            </span>
            <span className="text-xs text-muted-foreground">
              of {days(pool)} {Number(pool) === 1 ? 'day' : 'days'} left
            </span>
          </p>

          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{ width: `${used}%`, backgroundColor: leaveTypeColor(row.leave_type_color) }}
              aria-hidden
            />
          </div>

          <p className="mt-2 text-xs text-muted-foreground">
            {days(taken)} taken
            {Number(row.carried_forward) !== 0 && ` · ${days(row.carried_forward)} carried in`}
            {Number(row.adjusted) !== 0 &&
              ` · ${Number(row.adjusted) > 0 ? '+' : ''}${days(row.adjusted)} correction`}
          </p>
        </>
      ) : (
        <>
          <p className="mt-3 text-[1.625rem] leading-none font-semibold tabular-nums tracking-tight">
            {days(row.availed)}
          </p>
          {/* No pool, so no meter: a bar with nothing to fill against would be
              a decoration that implies a limit this type does not have. */}
          <p className="mt-2 text-xs text-muted-foreground">
            taken this year · not charged to a balance
          </p>
        </>
      )}
    </div>
  );
}

/** The reconciliation view: every column of the ledger, for one person. */
function LedgerTable({ rows }: { rows: StaffLeaveBalanceView[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[36rem] text-sm">
        <thead className="bg-muted/60 text-left">
          <tr>
            <th className="px-3 py-2 font-medium">Leave type</th>
            <th className="px-3 py-2 text-right font-medium">Entitled</th>
            <th className="px-3 py-2 text-right font-medium">Carried</th>
            <th className="px-3 py-2 text-right font-medium">Adjusted</th>
            <th className="px-3 py-2 text-right font-medium">Taken</th>
            <th className="px-3 py-2 text-right font-medium">Available</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <tr key={row.id} className="transition-colors hover:bg-accent/25">
              <td className="px-3 py-2">
                <span className="flex items-center gap-2">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: leaveTypeColor(row.leave_type_color) }}
                    aria-hidden
                  />
                  {row.leave_type_name}
                  <span className="font-mono text-xs text-muted-foreground">
                    {row.leave_type_code}
                  </span>
                  {!row.is_paid && (
                    <Badge variant="outline" className="text-[0.6875rem]">
                      Unpaid
                    </Badge>
                  )}
                </span>
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{days(row.entitled)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{days(row.carried_forward)}</td>
              <td className="px-3 py-2 text-right tabular-nums">
                {Number(row.adjusted) === 0
                  ? '—'
                  : `${Number(row.adjusted) > 0 ? '+' : ''}${days(row.adjusted)}`}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{days(row.availed)}</td>
              <td
                className={cn(
                  'px-3 py-2 text-right font-medium tabular-nums',
                  Number(row.available) < 0 && 'text-destructive',
                )}
              >
                {days(row.available)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Somebody else's ledger, folded shut.
 *
 * A native `<details>` rather than a Radix accordion, so the whole list stays a
 * server render with no client boundary. HR at a fifty-staff school was
 * previously handed fifty stacked six-column tables and asked to scroll; the
 * summary row carries the only figure that survives that scroll — how much is
 * left — and the table is one click away for the person who needs it.
 */
function PersonLedger({ person }: { person: LeaveLedgerPerson }) {
  return (
    <details className="group rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/25 [&::-webkit-details-marker]:hidden">
        <PersonAvatar name={person.name} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{person.name}</p>
          {person.employeeNo && (
            <p className="font-mono text-xs text-muted-foreground">{person.employeeNo}</p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="text-sm font-semibold tabular-nums">
            {days(person.totals.available)}{' '}
            <span className="text-xs font-normal text-muted-foreground">left</span>
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {days(person.totals.availed)} of {days(person.totals.entitled)} taken
          </p>
        </div>
        <ChevronDown
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden
        />
      </summary>
      <div className="border-t border-border p-4">
        <LedgerTable rows={person.rows} />
      </div>
    </details>
  );
}

export async function LeaveBalancesPanel({
  schoolId,
  myStaffId,
  canEdit,
}: {
  schoolId: string;
  myStaffId: string | null;
  /** Decides whether the empty state tells the reader to fix it or to ask HR. */
  canEdit: boolean;
}) {
  const supabase = await createClient();
  const ledger = await getLeaveLedger(supabase, schoolId, myStaffId);
  const label = leaveYearLabel(ledger.year, ledger.startMonth);

  const me = ledger.people.find((person) => person.isMe) ?? null;
  const others = ledger.people.filter((person) => !person.isMe);

  if (ledger.people.length === 0) {
    return !myStaffId ? (
      <EmptyState
        icon={UserRoundX}
        title="Your login isn’t linked to a staff record"
        description="Ask the office to link your account under Staff to see your leave balance."
      />
    ) : (
      <EmptyState
        icon={CalendarOff}
        title={`No balances for ${label} yet`}
        description={
          canEdit
            ? 'Assign everybody a leave policy and regenerate balances under Settings → Leave types & policies.'
            : 'Ask HR to generate this year’s leave balances.'
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      {me && (
        <section className="space-y-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
              <Wallet className="size-4 text-muted-foreground" aria-hidden />
              Your balance
            </h2>
            <p className="text-sm text-muted-foreground">
              Leave year {label}. Available is what was granted and carried forward, plus any
              correction, less what has been taken.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
            {[...me.rows]
              .sort(
                (a, b) =>
                  Number(b.counts_toward_balance) - Number(a.counts_toward_balance) ||
                  a.leave_type_name.localeCompare(b.leave_type_name),
              )
              .map((row) => (
                <BalanceMeter key={row.id} row={row} />
              ))}
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold tracking-tight">
                {me ? 'Everyone else' : 'Staff balances'}
              </h2>
              <p className="text-sm text-muted-foreground">
                Open a name to see the full ledger for {label}.
              </p>
            </div>
            <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium tabular-nums text-muted-foreground">
              {others.length} {others.length === 1 ? 'person' : 'people'}
            </span>
          </div>

          <div className="space-y-2">
            {others.map((person) => (
              <PersonLedger key={person.staffId} person={person} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * One granted kind as a meter, for the person it belongs to.
 *
 * The sibling above takes a full `StaffLeaveBalanceView` and prints the whole
 * ledger — entitled, carried, adjusted, taken. This one has three numbers and
 * says only what they support: `my_leave_kinds` folds carry-forward and any
 * correction into `available`, so subtracting it from `entitled` would be a
 * "taken" figure that is wrong for anybody who carried days in. The figure
 * somebody opens this tab to find is what is LEFT, and that is exact.
 */
function MyBalanceMeter({ option }: { option: MyLeaveOption }) {
  /*
   * The pool is the LARGER of the two figures, and that is not a fudge.
   *
   * `my_leave_kinds` returns `entitled` as the grant/ledger entitlement alone,
   * while `available` folds in carry-forward and any correction. So somebody
   * with 12 entitled days and 5 carried in has `available` 17 against
   * `entitled` 12 — and reading the denominator straight off `entitled` printed
   * "17 of 12 days left" with an empty bar, because `used` went negative and
   * clamped. The sibling `BalanceMeter` has the ledger's own columns and uses
   * `entitled + carried + adjusted`; this one has two numbers, and the honest
   * pool they support is the one that cannot be smaller than what is left.
   */
  const pool = Math.max(option.entitled, option.available);
  const used = pool > 0 ? Math.min(100, Math.max(0, ((pool - option.available) / pool) * 100)) : 0;
  const overdrawn = option.available < 0;

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: leaveTypeColor(option.color) }}
            aria-hidden
          />
          <p className="truncate text-sm font-medium">{option.name}</p>
        </div>
        <span className="shrink-0 font-mono text-[0.6875rem] text-muted-foreground">
          {option.code}
        </span>
      </div>

      {option.countsTowardBalance ? (
        <>
          <p className="mt-3 flex items-baseline gap-1.5">
            <span
              className={cn(
                'text-[1.625rem] leading-none font-semibold tabular-nums tracking-tight',
                overdrawn && 'text-destructive',
              )}
            >
              {days(option.available)}
            </span>
            <span className="text-xs text-muted-foreground">
              of {days(pool)} {pool === 1 ? 'day' : 'days'} left
            </span>
          </p>

          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className="h-full rounded-full transition-[width] duration-500"
              style={{ width: `${used}%`, backgroundColor: leaveTypeColor(option.color) }}
              aria-hidden
            />
          </div>
        </>
      ) : (
        <>
          <p className="mt-3 text-[1.625rem] leading-none font-semibold tabular-nums tracking-tight">
            —
          </p>
          {/* No pool, so no meter: a bar with nothing to fill against would be
              a decoration that implies a limit this type does not have. */}
          <p className="mt-2 text-xs text-muted-foreground">not charged to a balance</p>
        </>
      )}
    </div>
  );
}

/**
 * The Balances tab as the applicant sees it — her own entitlement and nothing
 * else.
 *
 * A separate panel rather than a flag on `LeaveBalancesPanel`, because the two
 * answer different questions from different sources. That one reads
 * `getLeaveLedger`, which goes through `vw_staff_leave_balances`: a view owned
 * by `postgres` with no `security_invoker` and an `anon` grant, so it answers
 * EVERY school's ledger to anybody who asks. Handing it to a login that does
 * not hold `leave_management` would publish the whole staffroom's leave — the
 * exact thing 0584 declined to do when it left `staff_leave_balances_select`
 * alone. This asks `my_leave_kinds` instead, which cannot answer for anybody
 * but the caller.
 *
 * So there is no "Everyone else" section here, and its absence is the point
 * rather than an omission.
 */
export async function MyLeaveBalancesPanel() {
  const supabase = await createClient();
  const [options, rules] = await Promise.all([
    getMyLeaveOffer(supabase),
    getMyLeaveRules(supabase),
  ]);

  // `leave_settings.year_start_month` is behind the module's key, so the
  // January-only short form `leaveYearLabel` draws cannot be chosen here. The
  // two-year form is what `leave_year_for` means by 2026 at a school whose year
  // does not open in January, and it is what the phone prints.
  const label = `${rules.leaveYear}-${String((rules.leaveYear + 1) % 100).padStart(2, '0')}`;

  if (!rules.configured) {
    return (
      <EmptyState
        icon={CalendarOff}
        title="Leave hasn’t been set up here yet"
        description="There is no leave year and no kinds to apply against. The office opens the module under Settings → Leave."
      />
    );
  }

  if (options.length === 0) {
    return (
      <EmptyState
        icon={CalendarOff}
        title={`No leave assigned to you for ${label}`}
        description="Ask HR to grant it. Until they do, there is nothing to apply against and no balance to show."
      />
    );
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <Wallet className="size-4 text-muted-foreground" aria-hidden />
          Your balance
        </h2>
        <p className="text-sm text-muted-foreground">
          Leave year {label}. What is left already includes anything carried forward and any
          correction HR has made.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        {[...options]
          .sort(
            (a, b) =>
              Number(b.countsTowardBalance) - Number(a.countsTowardBalance) ||
              a.name.localeCompare(b.name),
          )
          .map((option) => (
            <MyBalanceMeter key={option.leaveTypeId} option={option} />
          ))}
      </div>
    </section>
  );
}

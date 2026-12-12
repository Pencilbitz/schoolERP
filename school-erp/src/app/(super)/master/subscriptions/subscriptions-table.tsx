'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  Ban,
  Building2,
  CircleCheck,
  Clock,
  Download,
  ExternalLink,
  FlaskConical,
  MoreHorizontal,
  Pencil,
} from '@/components/icons';
import { NotBuiltYet } from '@/components/console/console-page';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  SortSelect,
  useListQuery,
  type FilterDef,
  type SavedView,
} from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { DataTable } from '@/components/shared/data-table';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import {
  ChangeStatusDialog,
  ChangeSubscriptionDialog,
  ExtendTrialDialog,
} from '@/features/platform/subscriptions/dialogs';
import {
  describeDays,
  RENEWAL_WINDOW_DAYS,
  SUBSCRIPTION_CYCLE_LABELS,
  TRIAL_WINDOW_DAYS,
  type PlanOption,
  type SubscriptionRow,
  type SubscriptionStatus,
} from '@/features/platform/subscriptions/types';
import { downloadCsv, toCsv } from '@/lib/csv';
import { formatDate, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

interface SubscriptionsTableProps {
  rows: SubscriptionRow[];
  totalCount: number;
  plans: PlanOption[];
  statusOptions: { value: string; label: string; count: number }[];
  planOptions: { value: string; label: string; count: number }[];
  canEdit: boolean;
  canExport: boolean;
}

const SORT_OPTIONS = [
  { value: 'renewal', label: 'Renewing soonest' },
  { value: 'trial_end', label: 'Trial ending soonest' },
  { value: 'mrr', label: 'Highest monthly fee' },
  { value: 'students', label: 'Most students' },
  { value: 'name', label: 'Name A–Z' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  { key: 'paying', label: 'Paying', params: { status: 'active' } },
  {
    key: 'renewing',
    label: 'Renewing soon',
    params: { window: 'renewing' },
    description: `Renewal falls within ${RENEWAL_WINDOW_DAYS} days`,
  },
  {
    key: 'trial_ending',
    label: 'Trials ending',
    params: { window: 'trial_ending' },
    description: `Trial ends within ${TRIAL_WINDOW_DAYS} days, or already has`,
  },
  {
    key: 'overdue',
    label: 'Renewal passed',
    params: { window: 'overdue_renewal' },
    description: 'Renewal date is in the past and nothing has been invoiced',
  },
  {
    key: 'past_due',
    label: 'Not paid',
    params: { status: 'past_due' },
    description: 'An invoice is past its due date',
  },
  {
    key: 'no_plan',
    label: 'Not on a plan',
    params: { window: 'no_plan' },
    description: 'Nothing has ever been sold to these schools',
  },
];

/** Statuses an operator can move a subscription to from the row menu. */
const STATUS_ACTIONS: { status: SubscriptionStatus; label: string; destructive?: boolean }[] = [
  { status: 'active', label: 'Mark active' },
  { status: 'past_due', label: 'Mark past due' },
  { status: 'suspended', label: 'Suspend', destructive: true },
  { status: 'cancelled', label: 'Cancel', destructive: true },
];

export function SubscriptionsTable({
  rows,
  totalCount,
  plans,
  statusOptions,
  planOptions,
  canEdit,
  canExport,
}: SubscriptionsTableProps) {
  const router = useRouter();
  const { get, set } = useListQuery();

  const [changing, setChanging] = useState<SubscriptionRow | null>(null);
  const [extending, setExtending] = useState<SubscriptionRow | null>(null);
  const [statusTarget, setStatusTarget] = useState<{
    row: SubscriptionRow;
    status: SubscriptionStatus;
  } | null>(null);

  const filters: FilterDef[] = [
    { key: 'status', label: 'Status', allLabel: 'Any status', options: statusOptions },
    { key: 'plan', label: 'Plan', allLabel: 'Any plan', options: planOptions },
    {
      key: 'cycle',
      label: 'Billing cycle',
      chipLabel: 'Cycle',
      allLabel: 'Any billing cycle',
      options: [
        { value: 'monthly', label: 'Monthly' },
        { value: 'half_yearly', label: 'Half-yearly' },
        { value: 'yearly', label: 'Yearly' },
      ],
    },
  ];

  const columns = useMemo<ColumnDef<SubscriptionRow, unknown>[]>(
    () => [
      {
        accessorKey: 'schoolName',
        header: 'School',
        meta: 'School',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Building2 className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.schoolName}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[row.original.schoolCode, row.original.subdomain].filter(Boolean).join(' · ')}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'plan',
        header: 'Plan',
        meta: 'Plan',
        accessorFn: (row) => row.planName ?? '',
        cell: ({ row }) =>
          row.original.planName ? (
            <div className="min-w-0">
              <p className="truncate text-sm">{row.original.planName}</p>
              <p className="text-xs text-muted-foreground capitalize">
                {SUBSCRIPTION_CYCLE_LABELS[row.original.billingCycle]}
                {row.original.planIsActive === false && ' · archived plan'}
              </p>
            </div>
          ) : (
            <span className="text-sm text-warning-strong">No plan</span>
          ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <div className="space-y-1">
            <StatusPill status={row.original.status} size="sm" />
            {!row.original.hasSubscription && (
              <p className="text-[0.6875rem] text-muted-foreground">No subscription row</p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'amount',
        header: 'Billed',
        meta: 'Billed',
        cell: ({ row }) =>
          row.original.amount > 0 ? (
            <div className="whitespace-nowrap">
              <p className="text-sm tabular-nums">₹{formatNumber(row.original.amount)}</p>
              <p className="text-xs text-muted-foreground">
                per{' '}
                {row.original.billingCycle === 'yearly'
                  ? 'year'
                  : row.original.billingCycle === 'half_yearly'
                    ? 'half-year'
                    : 'month'}
              </p>
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'mrr',
        header: 'Per month',
        meta: 'Per month',
        cell: ({ row }) => {
          const paying = row.original.status === 'active' || row.original.status === 'past_due';
          return paying && row.original.mrr > 0 ? (
            <span className="tabular-nums">₹{formatNumber(Math.round(row.original.mrr))}</span>
          ) : (
            <span
              className="text-muted-foreground"
              title="Only active and past-due subscriptions count as revenue"
            >
              —
            </span>
          );
        },
      },
      {
        id: 'dates',
        header: 'Next date',
        meta: 'Next date',
        accessorFn: (row) => row.renewsOn ?? row.trialEndsOn ?? '',
        cell: ({ row }) => <NextDateCell row={row.original} />,
      },
      {
        accessorKey: 'studentCount',
        header: 'Students',
        meta: 'Students',
        cell: ({ row }) => (
          <span className="tabular-nums">{formatNumber(row.original.studentCount)}</span>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: 'Actions',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex justify-end" onClick={(event) => event.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`Actions for ${row.original.schoolName}`}
                >
                  <MoreHorizontal className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuItem
                  onSelect={() => router.push(`/master/tenants/${row.original.schoolId}`)}
                >
                  <ExternalLink className="size-4" aria-hidden />
                  Open school account
                </DropdownMenuItem>

                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setChanging(row.original)}>
                      <Pencil className="size-4" aria-hidden />
                      Change subscription
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => setExtending(row.original)}>
                      <FlaskConical className="size-4" aria-hidden />
                      Extend trial
                    </DropdownMenuItem>

                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                      Move to
                    </DropdownMenuLabel>
                    {STATUS_ACTIONS.filter((action) => action.status !== row.original.status).map(
                      (action) => (
                        <DropdownMenuItem
                          key={action.status}
                          variant={action.destructive ? 'destructive' : 'default'}
                          onSelect={() =>
                            setStatusTarget({ row: row.original, status: action.status })
                          }
                        >
                          {action.status === 'active' ? (
                            <CircleCheck className="size-4" aria-hidden />
                          ) : action.status === 'past_due' ? (
                            <Clock className="size-4" aria-hidden />
                          ) : (
                            <Ban className="size-4" aria-hidden />
                          )}
                          {action.label}
                        </DropdownMenuItem>
                      ),
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [canEdit, router],
  );

  const deferred = PLANNED_MODULES.subscriptions;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        {canExport && (
          <Button variant="outline" size="sm" onClick={() => exportCsv(rows)}>
            <Download className="size-4" aria-hidden />
            Export
          </Button>
        )}
      </div>

      <FilterBar filters={filters} searchPlaceholder="Search school, code or plan…" />

      <DataTable
        toolbar={() => (
          <>
            <ResultCount shown={rows.length} total={totalCount} noun="schools" />
            <SortSelect
              value={get('sort') || 'renewal'}
              onChange={(value) => set('sort', value)}
              options={SORT_OPTIONS}
            />
          </>
        )}
        columns={columns}
        data={rows}
        getRowId={(row) => row.schoolId}
        onRowClick={(row) => router.push(`/master/tenants/${row.schoolId}/subscription`)}
        emptyTitle={
          totalCount === 0 ? 'No schools yet' : 'No subscriptions match these filters'
        }
        emptyDescription={
          totalCount === 0
            ? 'Create a school first — its subscription starts the moment you sell it a plan.'
            : 'Try clearing a filter or widening the search.'
        }
      />

      {deferred && (
        <NotBuiltYet summary="Not in subscriptions yet" items={deferred.capabilities} spec={deferred.spec} />
      )}

      <ChangeSubscriptionDialog
        row={changing}
        plans={plans}
        open={changing !== null}
        onOpenChange={(next) => !next && setChanging(null)}
      />
      <ExtendTrialDialog
        row={extending}
        open={extending !== null}
        onOpenChange={(next) => !next && setExtending(null)}
      />
      <ChangeStatusDialog
        row={statusTarget?.row ?? null}
        intent={statusTarget?.status ?? null}
        onClose={() => setStatusTarget(null)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Cells                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * One column for two different clocks.
 *
 * A trial's end date and a paying subscription's renewal date are never both the
 * thing to act on, and showing two half-empty columns makes the list harder to
 * scan. So this shows whichever one is live, says which it is, and turns amber
 * once it is close and red once it has passed.
 */
function NextDateCell({ row }: { row: SubscriptionRow }) {
  const trial = row.status === 'trial';
  const date = trial ? row.trialEndsOn : row.renewsOn;
  const days = trial ? row.daysToTrialEnd : row.daysToRenewal;

  if (!date) {
    return (
      <span className="text-sm text-muted-foreground">
        {trial ? 'No end date' : '—'}
      </span>
    );
  }

  const window = trial ? TRIAL_WINDOW_DAYS : RENEWAL_WINDOW_DAYS;
  const overdue = days !== null && days < 0;
  const soon = days !== null && days >= 0 && days <= window;

  return (
    <div className="whitespace-nowrap">
      <p className="text-sm tabular-nums">{formatDate(date)}</p>
      <p
        className={cn(
          'text-xs',
          overdue ? 'font-medium text-destructive' : soon ? 'font-medium text-warning-strong' : 'text-muted-foreground',
        )}
      >
        {trial ? 'trial ends ' : 'renews '}
        {describeDays(days)}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Export                                                                      */
/* -------------------------------------------------------------------------- */

/** Through `lib/csv`, for the reason the schools export gives. */
function exportCsv(rows: SubscriptionRow[]) {
  const csv = toCsv(
    [
      'School',
      'Code',
      'Plan',
      'Status',
      'Billing cycle',
      'Amount (INR)',
      'Monthly fee (INR)',
      'Started',
      'Trial ends',
      'Renews',
      'Cancelled',
      'Students',
    ],
    rows.map((row) => [
      row.schoolName,
      row.schoolCode,
      row.planName ?? '',
      row.status,
      row.billingCycle,
      row.amount,
      row.status === 'active' || row.status === 'past_due' ? Math.round(row.mrr) : 0,
      row.startedOn ?? '',
      row.trialEndsOn ?? '',
      row.renewsOn ?? '',
      row.cancelledOn ?? '',
      row.studentCount,
    ]),
  );

  downloadCsv(`subscriptions-${new Date().toISOString().slice(0, 10)}.csv`, csv);
}

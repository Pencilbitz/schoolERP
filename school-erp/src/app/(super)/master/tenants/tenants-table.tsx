'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  Ban,
  Building2,
  CircleCheck,
  Download,
  ExternalLink,
  Loader2,
  MoreHorizontal,
  Plus,
} from '@/components/icons';
import {
  BulkActionBar,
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
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { bulkSetTenantActive, setTenantActive } from '@/features/platform/tenants/actions';
import { quotaPercent, type TenantRow } from '@/features/platform/tenants/types';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv, toCsv } from '@/lib/csv';
import { formatDate, formatNumber } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

interface TenantsTableProps {
  rows: TenantRow[];
  totalCount: number;
  statusOptions: { value: string; label: string; count: number }[];
  planOptions: { value: string; label: string; count: number }[];
  boardOptions: { value: string; label: string; count: number }[];
  canCreate: boolean;
  canEdit: boolean;
  canExport: boolean;
}

/*
  "MRR" is gone from every column, tile and menu in the console.

  It is the right word in a board pack and the wrong one on a screen somebody
  uses to run a school business: it says nothing to a reader who has not met
  it, and the figure under it — what this school pays each month — needs no
  acronym at all.
*/
const SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'students', label: 'Most students' },
  { value: 'mrr', label: 'Highest monthly fee' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  { key: 'active', label: 'Active', params: { status: 'active' } },
  { key: 'trials', label: 'Trials', params: { status: 'trial' } },
  {
    key: 'past_due',
    label: 'Not paid',
    params: { status: 'past_due' },
    description: 'An invoice is past its due date',
  },
  {
    key: 'suspended',
    label: 'Suspended',
    params: { status: 'suspended' },
    description: 'Read-only for the school',
  },
  {
    key: 'largest',
    label: 'Biggest',
    params: { sort: 'students' },
    description: 'Most students first',
  },
];

export function TenantsTable({
  rows,
  totalCount,
  statusOptions,
  planOptions,
  boardOptions,
  canCreate,
  canEdit,
  canExport,
}: TenantsTableProps) {
  const router = useRouter();
  const { get, set } = useListQuery();
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [bulkIntent, setBulkIntent] = useState<'suspend' | 'resume' | null>(null);

  const selectedIds = useMemo(
    () => Object.keys(selection).filter((id) => selection[id]),
    [selection],
  );

  const filters: FilterDef[] = [
    { key: 'status', label: 'Status', allLabel: 'Any status', options: statusOptions },
    { key: 'plan', label: 'Plan', allLabel: 'Any plan', options: planOptions },
    ...(boardOptions.length > 1
      ? [
          {
            key: 'board',
            label: 'Board',
            allLabel: 'Any board',
            options: boardOptions,
          } satisfies FilterDef,
        ]
      : []),
  ];

  async function toggleOne(tenant: TenantRow, isActive: boolean) {
    setPendingId(tenant.id);
    const result = await setTenantActive({ tenantId: tenant.id, isActive });
    toastResult(result, isActive ? `${tenant.name} reinstated.` : `${tenant.name} suspended.`);
    setPendingId(null);
    router.refresh();
  }

  const columns = useMemo<ColumnDef<TenantRow, unknown>[]>(() => {
    const base: ColumnDef<TenantRow, unknown>[] = [];

    if (canEdit) {
      base.push({
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && 'indeterminate')
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
            aria-label="Select all schools on this page"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            onClick={(event) => event.stopPropagation()}
            aria-label={`Select ${row.original.name}`}
          />
        ),
      });
    }

    base.push(
      {
        accessorKey: 'name',
        header: 'School',
        meta: 'School',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
              <Building2 className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[row.original.code, row.original.subdomain, row.original.board]
                  .filter(Boolean)
                  .join(' · ')}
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
                {row.original.billingCycle ?? '—'}
              </p>
            </div>
          ) : (
            <span className="text-sm text-muted-foreground">No plan</span>
          ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <StatusPill status={row.original.status} size="sm" />,
      },
      {
        accessorKey: 'studentCount',
        header: 'Students',
        meta: 'Students',
        cell: ({ row }) => (
          <QuotaCell used={row.original.studentCount} limit={row.original.quota?.maxStudents} />
        ),
      },
      {
        accessorKey: 'staffCount',
        header: 'Staff',
        meta: 'Staff',
        cell: ({ row }) => (
          <span className="tabular-nums">{formatNumber(row.original.staffCount)}</span>
        ),
      },
      {
        accessorKey: 'mrr',
        header: 'Per month',
        meta: 'Per month',
        cell: ({ row }) =>
          row.original.mrr > 0 ? (
            <span className="tabular-nums">
              ₹{formatNumber(Math.round(row.original.mrr))}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'storage',
        header: 'Storage',
        meta: 'Storage',
        accessorFn: (row) => row.usage.storageMb,
        cell: ({ row }) => (
          <QuotaCell
            used={row.original.usage.storageMb}
            limit={row.original.quota?.storageQuotaMb}
            unit="MB"
          />
        ),
      },
      {
        accessorKey: 'createdAt',
        header: 'Created',
        meta: 'Created',
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-muted-foreground">
            {formatDate(row.original.createdAt)}
          </span>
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
                  aria-label={`Actions for ${row.original.name}`}
                  disabled={pendingId === row.original.id}
                >
                  {pendingId === row.original.id ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <MoreHorizontal className="size-4" />
                  )}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onSelect={() => router.push(`/master/tenants/${row.original.id}`)}>
                  <ExternalLink className="size-4" aria-hidden />
                  Open school account
                </DropdownMenuItem>
                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    {row.original.isActive ? (
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => toggleOne(row.original, false)}
                      >
                        <Ban className="size-4" aria-hidden />
                        Suspend
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onSelect={() => toggleOne(row.original, true)}>
                        <CircleCheck className="size-4" aria-hidden />
                        Reinstate
                      </DropdownMenuItem>
                    )}
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    );

    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, pendingId, router]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        <div className="flex items-center gap-2">
          {canExport && (
            <Button variant="outline" size="sm" onClick={() => exportCsv(rows)}>
              <Download className="size-4" aria-hidden />
              Export
            </Button>
          )}
          {canCreate && (
            /*
              Not a dialog any more.

              A tenant is no longer something an operator types into existence:
              since 0588 a school code may only be created from an APPROVED
              application that carries an APPROVED purchase order. Leaving a
              "New tenant" dialog here that the server would refuse would be a
              button whose only job is to produce an error, so it leads to the
              step that actually starts the sequence.
            */
            <Button asChild size="sm">
              <Link href="/master/onboarding/new">
                <Plus className="size-4" aria-hidden />
                New school
              </Link>
            </Button>
          )}
        </div>
      </div>

      <FilterBar filters={filters} searchPlaceholder="Search name, code or web address…" />

      <DataTable
        toolbar={() => (
          <>
            <ResultCount shown={rows.length} total={totalCount} noun="schools" />
            <SortSelect
              value={get('sort') || 'newest'}
              onChange={(value) => set('sort', value)}
              options={SORT_OPTIONS}
            />
          </>
        )}
        columns={columns}
        data={rows}
        getRowId={(row) => row.id}
        rowSelection={selection}
        onRowSelectionChange={canEdit ? setSelection : undefined}
        onRowClick={(row) => router.push(`/master/tenants/${row.id}`)}
        emptyTitle={totalCount === 0 ? 'No schools yet' : 'No schools match these filters'}
        emptyDescription={
          totalCount === 0
            ? 'Start a school application to get going.'
            : 'Try clearing a filter or widening the search.'
        }
        emptyAction={
          totalCount === 0 && canCreate ? (
            <Button asChild size="sm">
              <Link href="/master/onboarding/new">
                <Plus className="size-4" aria-hidden />
                New school
              </Link>
            </Button>
          ) : undefined
        }
        hideColumnToggle={false}
      />

      <BulkActionBar
        count={selectedIds.length}
        actions={[
          { key: 'suspend', label: 'Suspend', icon: Ban, tone: 'destructive' },
          { key: 'resume', label: 'Reinstate', icon: CircleCheck },
        ]}
        onAction={(key) => setBulkIntent(key === 'suspend' ? 'suspend' : 'resume')}
        onClear={() => setSelection({})}
      />

      <BulkReasonDialog
        intent={bulkIntent}
        count={selectedIds.length}
        onClose={() => setBulkIntent(null)}
        onConfirm={async (reason) => {
          const isActive = bulkIntent === 'resume';
          const result = await bulkSetTenantActive({ tenantIds: selectedIds, isActive, reason });
          const done = toastResult(
            result,
            `${selectedIds.length} tenant${selectedIds.length === 1 ? '' : 's'} ${
              isActive ? 'reinstated' : 'suspended'
            }.`,
          );
          if (done) {
            setSelection({});
            setBulkIntent(null);
            router.refresh();
          }
        }}
      />

    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Cells                                                                       */
/* -------------------------------------------------------------------------- */

/** Usage against a plan limit, with the bar only where a limit actually exists. */
function QuotaCell({
  used,
  limit,
  unit,
}: {
  used: number;
  limit: number | null | undefined;
  unit?: string;
}) {
  const percent = quotaPercent(used, limit);
  const display = unit === 'MB' ? formatNumber(Math.round(used)) : formatNumber(used);

  return (
    <div className="min-w-[4.5rem] space-y-1">
      <p className="text-sm tabular-nums">
        {display}
        {unit ? ` ${unit}` : ''}
        {limit ? (
          <span className="text-muted-foreground"> / {formatNumber(limit)}</span>
        ) : null}
      </p>
      {percent !== null && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
          <div
            className={cn(
              'h-full rounded-full transition-[width]',
              percent >= 100 ? 'bg-destructive' : percent >= 80 ? 'bg-warning' : 'bg-primary',
            )}
            style={{ width: `${Math.min(percent, 100)}%` }}
          />
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Bulk confirmation                                                           */
/* -------------------------------------------------------------------------- */

function BulkReasonDialog({
  intent,
  count,
  onClose,
  onConfirm,
}: {
  intent: 'suspend' | 'resume' | null;
  count: number;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();
  const suspending = intent === 'suspend';

  return (
    <Dialog
      open={intent !== null}
      onOpenChange={(next) => {
        if (!next && !pending) {
          setReason('');
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {suspending ? 'Suspend' : 'Reinstate'} {count} school{count === 1 ? '' : 's'}?
          </DialogTitle>
          <DialogDescription>
            {suspending
              ? 'Their staff can still sign in, but the app becomes read-only. The reason is shown to them and recorded against each school.'
              : 'Full access is restored immediately. The reason is recorded against each school.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label htmlFor="bulk-reason" className="text-sm font-medium">
            Reason <span className="text-destructive">*</span>
          </label>
          <Textarea
            id="bulk-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              suspending ? 'Invoice 21 days overdue, fifth reminder sent.' : 'Payment received on 12 Sep.'
            }
            rows={3}
          />
          <p className="text-xs text-muted-foreground">
            At least 10 characters. {reason.trim().length}/10
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={suspending ? 'destructive' : 'default'}
            disabled={pending || reason.trim().length < 10}
            onClick={() =>
              startTransition(async () => {
                await onConfirm(reason.trim());
                setReason('');
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {suspending ? 'Suspend' : 'Reinstate'} {count}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Export                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Exports exactly the rows on screen, with the filters already applied.
 *
 * Client-side is correct at this scale; §M12 routes anything above 5,000 rows
 * through the async report pipeline instead.
 */
/**
 * The schools list, as a spreadsheet.
 *
 * Through `lib/csv`, not a hand-rolled escaper. The names in this file come
 * from an application form somebody outside the company filled in, and a cell
 * that begins `=` is a FORMULA to Excel — including ones it offers to run. The
 * shared writer defuses those and emits the byte-order mark without which a
 * Devanagari school name arrives as mojibake. See [[csv-writer-defuses-cells]].
 */
function exportCsv(rows: TenantRow[]) {
  const csv = toCsv(
    [
      'Name',
      'Code',
      'Web address',
      'Board',
      'Status',
      'Plan',
      'Billing cycle',
      'Monthly fee (INR)',
      'Students',
      'Staff',
      'Users',
      'Storage (MB)',
      'Created',
    ],
    rows.map((row) => [
      row.name,
      row.code,
      row.subdomain ?? '',
      row.board ?? '',
      row.status,
      row.planName ?? '',
      row.billingCycle ?? '',
      Math.round(row.mrr),
      row.studentCount,
      row.staffCount,
      row.userCount,
      Math.round(row.usage.storageMb),
      row.createdAt.slice(0, 10),
    ]),
  );

  downloadCsv(`schools-${new Date().toISOString().slice(0, 10)}.csv`, csv);
}

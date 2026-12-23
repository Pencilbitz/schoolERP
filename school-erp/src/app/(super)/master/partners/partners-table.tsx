'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';

import { Download, HandCoins, Loader2, Plus, Sparkles } from '@/components/icons';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  SortSelect,
  useListQuery,
  type SavedView,
} from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { DataTable } from '@/components/shared/data-table';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { accrueCommissions, savePartner } from '@/features/platform/partners/actions';
import { savePartnerSchema } from '@/features/platform/partners/schema';
import {
  COMMISSION_KIND_LABELS,
  describeCommission,
  PARTNER_KIND_LABELS,
  PARTNER_STATUS_LABELS,
  type PartnerRow,
} from '@/features/platform/partners/types';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv, toCsv } from '@/lib/csv';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';
import { toastResult } from '@/lib/forms';

const SORT_OPTIONS = [
  { value: 'owed', label: 'Most owed' },
  { value: 'earned', label: 'Most earned' },
  { value: 'schools', label: 'Most schools' },
  { value: 'name', label: 'Name A–Z' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  {
    key: 'owed',
    label: 'We owe them',
    params: { view: 'owed' },
    description: 'Earned something that has not been paid out',
  },
  { key: 'active', label: 'Working with us', params: { status: 'active' } },
  { key: 'ended', label: 'Finished', params: { status: 'ended' } },
];

type FormValues = z.input<typeof savePartnerSchema>;

/**
 * The partner list, and the one dialog that creates and edits them.
 *
 * Filtering and sorting are done here rather than on the server: the whole
 * programme is tens of rows, they are already in memory for the totals, and a
 * round trip to re-sort twenty partners would be slower than the render.
 */
export function PartnersTable({
  rows,
  canCreate,
  canEdit,
  canExport,
}: {
  rows: PartnerRow[];
  canCreate: boolean;
  canEdit: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const { get, set } = useListQuery();
  const [editing, setEditing] = useState<PartnerRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [pending, startTransition] = useTransition();

  const status = get('status');
  const view = get('view');
  const sort = get('sort') || 'owed';
  const query = get('q').trim().toLowerCase();

  const filtered = useMemo(() => {
    let list = [...rows];
    if (status && status !== 'all') list = list.filter((row) => row.status === status);
    if (view === 'owed') list = list.filter((row) => row.owedTotal > 0);
    if (query) {
      list = list.filter((row) =>
        [row.name, row.code, row.contactName, row.email, row.phone, row.city]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(query)),
      );
    }
    list.sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'schools') return b.liveSchoolCount - a.liveSchoolCount;
      if (sort === 'earned') return b.earnedTotal - a.earnedTotal;
      return b.owedTotal - a.owedTotal;
    });
    return list;
  }, [rows, status, view, query, sort]);

  function onAccrue() {
    startTransition(async () => {
      const result = await accrueCommissions({});
      const created = result?.ok ? result.data.created : 0;
      toastResult(
        result,
        created > 0
          ? `${created} commission${created === 1 ? '' : 's'} worked out.`
          : 'Everything that has been invoiced is already worked out.',
      );
      router.refresh();
    });
  }

  const columns = useMemo<ColumnDef<PartnerRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Partner',
        meta: 'Partner',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.code}
              {row.original.city ? ` · ${row.original.city}` : ''}
              {` · ${PARTNER_KIND_LABELS[row.original.kind]}`}
            </p>
          </div>
        ),
      },
      {
        id: 'contact',
        header: 'Contact',
        meta: 'Contact',
        accessorFn: (row) => row.email ?? '',
        cell: ({ row }) => (
          <div className="min-w-0 text-sm">
            <p className="truncate">{row.original.contactName ?? row.original.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.phone ?? row.original.email ?? '—'}
            </p>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => (
          <StatusPill
            status={row.original.status === 'active' ? 'active' : row.original.status}
            label={PARTNER_STATUS_LABELS[row.original.status]}
            size="sm"
          />
        ),
      },
      {
        accessorKey: 'liveSchoolCount',
        header: 'Schools',
        meta: 'Schools',
        cell: ({ row }) => (
          <div className="text-sm">
            <span className="tabular-nums">{formatNumber(row.original.liveSchoolCount)}</span>
            {row.original.schoolCount > row.original.liveSchoolCount && (
              <span className="text-muted-foreground">
                {' '}
                of {formatNumber(row.original.schoolCount)}
              </span>
            )}
          </div>
        ),
      },
      {
        id: 'deal',
        header: 'Usual share',
        meta: 'Usual share',
        accessorFn: (row) => row.defaultCommissionValue,
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {describeCommission(row.original.defaultCommissionKind, row.original.defaultCommissionValue)}
          </span>
        ),
      },
      {
        accessorKey: 'earnedTotal',
        header: 'Earned',
        meta: 'Earned',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums">{formatRupees(row.original.earnedTotal)}</span>
        ),
      },
      {
        accessorKey: 'owedTotal',
        header: 'We owe',
        meta: 'We owe',
        cell: ({ row }) =>
          row.original.owedTotal > 0 ? (
            <span className="whitespace-nowrap tabular-nums text-warning-strong">
              {formatRupees(row.original.owedTotal)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        accessorKey: 'lastEarnedOn',
        header: 'Last earned',
        meta: 'Last earned',
        cell: ({ row }) => (
          <span className="whitespace-nowrap text-sm text-muted-foreground">
            {row.original.lastEarnedOn ? formatDate(row.original.lastEarnedOn) : 'Nothing yet'}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <Button variant="outline" size="sm" onClick={() => exportCsv(filtered)}>
              <Download className="size-4" aria-hidden />
              Export
            </Button>
          )}
          {canCreate && (
            <Button variant="outline" size="sm" onClick={onAccrue} disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Sparkles className="size-4" aria-hidden />
              )}
              Work out commissions
            </Button>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              New partner
            </Button>
          )}
        </div>
      </div>

      <FilterBar
        filters={[
          {
            key: 'status',
            label: 'Status',
            allLabel: 'Any status',
            options: (['active', 'paused', 'ended'] as const).map((value) => ({
              value,
              label: PARTNER_STATUS_LABELS[value],
            })),
          },
        ]}
        searchPlaceholder="Search partner, code, contact or town…"
      />

      <DataTable
        toolbar={() => (
          <>
            <ResultCount shown={filtered.length} total={rows.length} noun="partners" />
            <SortSelect
              value={sort}
              onChange={(value) => set('sort', value)}
              options={SORT_OPTIONS}
            />
          </>
        )}
        columns={columns}
        data={filtered}
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/master/partners/${row.id}`)}
        emptyTitle={rows.length === 0 ? 'No partners yet' : 'No partner matches these filters'}
        emptyDescription={
          rows.length === 0
            ? 'Add the person or firm that signs schools up. Then tag their purchase orders, and the share is worked out every month.'
            : 'Try clearing a filter or widening the search.'
        }
        emptyAction={
          rows.length === 0 && canCreate ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              New partner
            </Button>
          ) : undefined
        }
      />

      <PartnerDialog
        partner={editing}
        open={creating || editing !== null}
        canEdit={canEdit}
        onOpenChange={(next) => {
          if (next) return;
          setCreating(false);
          setEditing(null);
        }}
        onSaved={() => {
          setCreating(false);
          setEditing(null);
          router.refresh();
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * What is owed, as a spreadsheet.
 *
 * Exports what is ON SCREEN — the filtered, sorted list — because a file that
 * disagrees with the table somebody is looking at is how two versions of the
 * same month start circulating. Bank details are deliberately absent: this is
 * the file that gets mailed around, and an account number does not need to
 * travel with it.
 */
function exportCsv(rows: PartnerRow[]) {
  const csv = toCsv(
    [
      'Partner',
      'Code',
      'Status',
      'Contact',
      'Phone',
      'Email',
      'Town',
      'PAN',
      'TDS (%)',
      'Usual share',
      'Schools',
      'Live schools',
      'Earned (INR)',
      'Paid (INR)',
      'Owed (INR)',
      'Last earned',
    ],
    rows.map((row) => [
      row.name,
      row.code,
      PARTNER_STATUS_LABELS[row.status],
      row.contactName ?? '',
      row.phone ?? '',
      row.email ?? '',
      row.city ?? '',
      row.pan ?? '',
      row.tdsPercent,
      describeCommission(row.defaultCommissionKind, row.defaultCommissionValue),
      row.schoolCount,
      row.liveSchoolCount,
      Math.round(row.earnedTotal),
      Math.round(row.paidTotal),
      Math.round(row.owedTotal),
      row.lastEarnedOn ?? '',
    ]),
  );

  downloadCsv(`channel-partners-${new Date().toISOString().slice(0, 10)}.csv`, csv);
}

function PartnerDialog({
  partner,
  open,
  canEdit,
  onOpenChange,
  onSaved,
}: {
  partner: PartnerRow | null;
  open: boolean;
  canEdit: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}) {
  const form = useForm<FormValues>({
    resolver: zodResolver(savePartnerSchema),
    values: {
      partnerId: partner?.id,
      name: partner?.name ?? '',
      kind: partner?.kind ?? 'individual',
      status: partner?.status ?? 'active',
      contactName: partner?.contactName ?? '',
      email: partner?.email ?? '',
      phone: partner?.phone ?? '',
      address: '',
      city: partner?.city ?? '',
      stateCode: '',
      pan: partner?.pan ?? '',
      gstin: partner?.gstin ?? '',
      bankAccountName: '',
      bankAccountNumber: '',
      bankIfsc: '',
      tdsPercent: partner?.tdsPercent ?? 0,
      defaultCommissionKind: partner?.defaultCommissionKind ?? 'percent',
      defaultCommissionValue: partner?.defaultCommissionValue ?? 0,
      signedOn: partner?.signedOn ?? '',
      notes: '',
    },
  });

  const [saving, startSaving] = useTransition();
  const readOnly = Boolean(partner) && !canEdit;

  function onSubmit(values: FormValues) {
    startSaving(async () => {
      const result = await savePartner(values);
      if (toastResult(result, partner ? 'Partner updated.' : 'Partner added.')) onSaved();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader icon={HandCoins}>
          <DialogTitle>
            {partner ? partner.name : 'New channel partner'}
          </DialogTitle>
          <DialogDescription>
            What they are owed is worked out from the purchase orders you tag with their name. The
            share below is only what a new order starts on.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                control={form.control}
                name="name"
                label="Name"
                placeholder="Ravi Kumar, or Orbit Edu Services"
                required
                readOnly={readOnly}
              />
              <SelectField
                control={form.control}
                name="kind"
                label="A person or a company?"
                options={Object.entries(PARTNER_KIND_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
                disabled={readOnly}
              />
              <TextField
                control={form.control}
                name="contactName"
                label="Person to speak to"
                placeholder="Leave blank if it is the partner themselves"
                readOnly={readOnly}
              />
              <TextField
                control={form.control}
                name="phone"
                label="Phone"
                type="tel"
                readOnly={readOnly}
              />
              <TextField
                control={form.control}
                name="email"
                label="Email"
                type="email"
                readOnly={readOnly}
              />
              <TextField control={form.control} name="city" label="Town" readOnly={readOnly} />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                control={form.control}
                name="defaultCommissionKind"
                label="What they earn"
                options={Object.entries(COMMISSION_KIND_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
                disabled={readOnly}
              />
              <TextField
                control={form.control}
                name="defaultCommissionValue"
                label="How much"
                type="number"
                min={0}
                step="0.01"
                description="A percentage, or rupees — whichever the line beside it says."
                readOnly={readOnly}
              />
              <TextField
                control={form.control}
                name="tdsPercent"
                label="TDS to deduct (%)"
                type="number"
                min={0}
                max={100}
                step="0.01"
                description="Held back from every payout. 194H is 5%."
                readOnly={readOnly}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <TextField control={form.control} name="pan" label="PAN" readOnly={readOnly} />
              <TextField control={form.control} name="gstin" label="GSTIN" readOnly={readOnly} />
              <SelectField
                control={form.control}
                name="status"
                label="Status"
                options={Object.entries(PARTNER_STATUS_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
                disabled={readOnly}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <TextField
                control={form.control}
                name="bankAccountName"
                label="Account name"
                readOnly={readOnly}
              />
              <TextField
                control={form.control}
                name="bankAccountNumber"
                label="Account number"
                readOnly={readOnly}
              />
              <TextField control={form.control} name="bankIfsc" label="IFSC" readOnly={readOnly} />
            </div>

            <TextAreaField
              control={form.control}
              name="notes"
              label="Notes"
              rows={2}
              disabled={readOnly}
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              {!readOnly && (
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  {partner ? 'Save changes' : 'Add partner'}
                </Button>
              )}
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

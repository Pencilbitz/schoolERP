import { CalendarClock, Coins, Layers, Lock, Wallet } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { StructureCopyDialog, type CopyTarget } from '@/features/fees/structure-copy-dialog';
import { StructureGrid, type ScheduleOption } from '@/features/fees/structure-grid';
import { isLocked } from '@/features/fees/collection-lock';
import { PriceListHeader } from '@/features/fees/structure-cards';
import { loadStructureGrid } from '@/features/fees/structure-data';
import { LedgerFigure, LedgerScreen } from '@/features/fees/ui';
import { getAcademicYear } from '@/lib/academic-year';
import { formatCurrency, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { FeeColour, FeeScheduleInstallmentRow, FeeScheduleRow } from '@/types/database';

export const metadata: Metadata = { title: 'Fee structure' };

export default async function CategoryStructurePage({
  params,
}: {
  params: Promise<{ classId: string; categoryId: string }>;
}) {
  const { classId, categoryId } = await params;
  const { klass, category, rows, canEdit } = await loadStructureGrid(classId, categoryId);

  if (!klass || !category) notFound();

  // The plans the dialog can choose from, with their instalments, so opening it
  // costs no round trip — pricing six heads in a row is the normal case.
  const supabase = await createClient();
  const year = await getAcademicYear();

  const { data: scheduleRows } = year.selected
    ? await supabase
        .from('fee_schedules')
        .select('*')
        .eq('academic_session_id', year.selected.id)
        .order('name')
    : { data: null };

  const scheduleIds = ((scheduleRows ?? []) as FeeScheduleRow[]).map((row) => row.id);
  const { data: installmentRows } =
    scheduleIds.length > 0
      ? await supabase
          .from('fee_schedule_installments')
          .select('id, schedule_id, name, due_start_date, due_end_date')
          .in('schedule_id', scheduleIds)
          .order('seq')
      : { data: null };

  const bySchedule = new Map<string, ScheduleOption['installments']>();
  for (const row of (installmentRows ?? []) as Pick<
    FeeScheduleInstallmentRow,
    'id' | 'schedule_id' | 'name' | 'due_start_date' | 'due_end_date'
  >[]) {
    const list = bySchedule.get(row.schedule_id) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      due_start_date: row.due_start_date,
      due_end_date: row.due_end_date,
    });
    bySchedule.set(row.schedule_id, list);
  }

  const schedules: ScheduleOption[] = ((scheduleRows ?? []) as FeeScheduleRow[]).map((row) => ({
    id: row.id,
    name: row.name,
    installments: bySchedule.get(row.id) ?? [],
  }));

  /* ---- Where this price list could go next ----------------------------- */
  // Three facts per class, and each changes what the copy dialog may offer:
  // whether the class exists in this session, whether this category is offered
  // in it, and whether it already has heads priced under that category. A
  // dialog that offered all thirteen equally would silently do nothing for
  // some of them and overwrite others.
  const [{ data: otherClasses }, { data: categoryClasses }, { data: siblingStructures }] =
    year.selected
      ? await Promise.all([
          supabase
            .from('classes')
            .select('id, name')
            .eq('academic_session_id', year.selected.id)
            .neq('id', klass.id)
            .order('sort_order')
            .order('name'),
          supabase
            .from('fee_category_classes')
            .select('class_id')
            .eq('category_id', category.id)
            .eq('academic_session_id', year.selected.id),
          supabase
            .from('fee_structures')
            .select('id, class_id')
            .eq('category_id', category.id)
            .eq('academic_session_id', year.selected.id),
        ])
      : [{ data: null }, { data: null }, { data: null }];

  const siblingIds = (siblingStructures ?? []).map((row) => row.id);
  const { data: siblingItems } =
    siblingIds.length > 0
      ? await supabase
          .from('fee_structure_items')
          .select('structure_id')
          .in('structure_id', siblingIds)
      : { data: null };

  // "Priced" means a structure with lines in it. An empty structure is not a
  // class somebody has already done — it is a class somebody started.
  const withItems = new Set((siblingItems ?? []).map((row) => row.structure_id));
  const pricedClasses = new Set(
    (siblingStructures ?? []).filter((row) => withItems.has(row.id)).map((row) => row.class_id),
  );
  const offeredClasses = new Set((categoryClasses ?? []).map((row) => row.class_id));

  const copyTargets: CopyTarget[] = (otherClasses ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    offered: offeredClasses.has(row.id),
    priced: pricedClasses.has(row.id),
  }));

  // Nothing to copy from is not a state worth offering a button for.
  const hasPrices = rows.some((row) => row.item !== null);

  /* ---- What this price list currently says ------------------------------ */
  // Read here rather than inside the table so the figures can sit above it,
  // where the two screens above this one keep theirs.
  const charged = rows.filter((row) => row.item?.is_active).length;
  // Priced means priced against instalments — the only way a head bills. The
  // item's own `amount` is the yearly figure they add up to, never a price.
  const priced = rows.filter(
    (row) => row.item?.is_active && (row.item.installmentCount ?? 0) > 0,
  ).length;
  const perAnnum = rows.reduce(
    (total, row) => (row.item?.is_active ? total + (row.item.installmentTotal ?? 0) : total),
    0,
  );

  /**
   * What this price list has already taken.
   *
   * The screen knew this per row — it is what decides whether a row can be
   * edited — and never stated it as a figure, so "how far into the year is this
   * list" was a question only the day book could answer. It is also the
   * cheapest possible explanation of why half the switches are disabled.
   *
   * Students are summed per head rather than counted distinctly: one family
   * paying tuition and transport is two rows here. The caption says so, because
   * a headcount that is really a row count and does not admit it is the kind of
   * figure somebody quotes in a meeting.
   */
  const locked = rows.filter((row) => isLocked(row.collected));
  const collected = rows.reduce((total, row) => total + row.collected.amount, 0);

  return (
    <LedgerScreen
      eyebrow="Fees"
      title={klass.name}
      description="Switch a head on, choose its plan, and price the instalments it is charged in."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Fee structure', href: '/fees/structures' },
        { label: klass.name, href: `/fees/structures/${klass.id}` },
        { label: category.name },
      ]}
      actions={
        canEdit &&
        hasPrices &&
        copyTargets.length > 0 && (
          <StructureCopyDialog
            sourceClassId={klass.id}
            sourceClassName={klass.name}
            categoryId={category.id}
            categoryName={category.name}
            targets={copyTargets}
          />
        )
      }
      banner={
        /**
         * No plan, no prices.
         *
         * An amount is stored against an instalment, so a session with no fee
         * schedule cannot hold a single figure — and until now the only place
         * that was said was inside the pricing dialog, three clicks and one
         * empty select later. It belongs on arrival, where it can still save
         * the trip.
         */
        rows.length > 0 && schedules.length === 0 ? (
          <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 overflow-hidden rounded-card border border-warning/50 bg-warning-subtle px-4 py-3.5">
            <span
              className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-strong"
              aria-hidden
            >
              <CalendarClock className="size-4.5" />
            </span>
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="text-sm font-semibold text-warning-strong">
                This academic year has no fee schedule
              </p>
              <p className="text-sm text-warning-strong/85">
                Add an instalment before you set any prices.
              </p>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/schedules">Create a schedule</Link>
            </Button>
          </div>
        ) : null
      }
      className="space-y-5"
    >
      {rows.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
          <LedgerFigure
            icon={Layers}
            tone="primary"
            value={`${formatNumber(charged)} of ${formatNumber(rows.length)}`}
            label="Heads charged"
            hint={
              charged === rows.length
                ? 'Every head that applies is switched on'
                : `${formatNumber(rows.length - charged)} switched off`
            }
          />
          <LedgerFigure
            icon={Coins}
            /* A head switched on and left at nothing is the one failure this
               screen can produce silently: it looks configured and bills zero. */
            tone={charged > priced ? 'warning' : 'success'}
            value={charged === 0 ? '—' : `${formatNumber(priced)} of ${formatNumber(charged)}`}
            label="Carry a price"
            hint={
              charged === 0
                ? 'Nothing is charged here yet'
                : charged > priced
                  ? `${formatNumber(charged - priced)} charged and worth nothing`
                  : 'Every charged head carries an amount'
            }
          />
          <LedgerFigure
            icon={Wallet}
            tone="info"
            /* Nothing charged is not a price of nothing. `₹0.00` here is a
               perfectly legible claim that this class is free, which is the
               one thing an empty price list does not mean. */
            value={charged === 0 ? '—' : formatCurrency(perAnnum)}
            label="Per annum"
            hint={
              charged === 0
                ? 'Nothing is charged in this category yet'
                : `One ${category.name} student in ${klass.name}`
            }
          />
          <LedgerFigure
            icon={Lock}
            tone={locked.length > 0 ? 'info' : 'neutral'}
            value={collected > 0 ? formatCurrency(collected) : '—'}
            label="Already collected"
            hint={
              locked.length === 0
                ? 'Nothing paid yet — every price is still open'
                : `${formatNumber(locked.length)} ${locked.length === 1 ? 'head is' : 'heads are'} fixed for this session`
            }
          />
        </div>
      )}

      <PriceListHeader
        klass={{ id: klass.id, name: klass.name }}
        category={{
          name: category.name,
          code: category.code,
          colour: (category.colour ?? 'sky') as FeeColour,
        }}
        charged={charged}
        heads={rows.length}
        perAnnum={perAnnum}
      />

      {rows.length === 0 ? (
        <EmptyState
          title="No heads apply to this class and category"
          description="A fee head can be priced here only if it is mapped to this class and is not limited to other categories. Adhoc heads are not shown, because they are billed one student at a time."
          action={
            <Button asChild size="sm" variant="outline">
              <Link href="/fees/types">Go to fee types</Link>
            </Button>
          }
        />
      ) : (
        <StructureGrid
          classId={klass.id}
          categoryId={category.id}
          rows={rows}
          schedules={schedules}
          canEdit={canEdit}
        />
      )}
    </LedgerScreen>
  );
}

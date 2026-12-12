'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { getAcademicYear } from '@/lib/academic-year';
import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getSession, requirePage } from '@/lib/auth/session';
import { ensureStopFeeHeads } from '@/features/transport/stop-fee-head';
import { createClient } from '@/lib/supabase/server';

import { getFeeSchedulesMatrixData } from './actions';
import {
  blockedChanges,
  changesFromGrid,
  explainBlocked,
} from '@/features/transport/fee-pricing-lock';
import { loadPricingLock } from '@/features/transport/fee-pricing-lock-data';
import { recordPricingRun } from './fee-pricing-history';
import { inTransportYear } from './year-scope';
import {
  MAX_PRICING_ROWS,
  MAX_INSTALMENT_AMOUNT,
  isBillable,
  readPricingGrid,
  type PricingWorkspace,
  type SheetInstallment,
} from './fee-pricing-sheet';
import type { ClassItem } from './fee-settings-types';

/**
 * Loading and applying a whole-school transport price list.
 *
 * ── Why the workspace is built once and shared ─────────────────────────────
 * The template, the browser preview and the apply must all judge a row against
 * the same routes, the same mapping and the same stored prices. Three loaders
 * would be three chances to disagree, and the way that disagreement surfaces is
 * a preview that passes a file the server then refuses.
 *
 * ── Why the apply re-reads everything ──────────────────────────────────────
 * The browser sends rows it has already judged. Nothing about that is trusted:
 * the workspace is rebuilt from the database and every row is judged again here
 * before a rupee is written. A payload that names a stop belonging to another
 * school, or prices a class in an instalment Fee Settings does not bill it in,
 * dies on this side regardless of what the preview said.
 */

/* -------------------------------------------------------------------------- */
/* Loading                                                                    */
/* -------------------------------------------------------------------------- */

export async function loadPricingWorkspace(): Promise<ActionResult<PricingWorkspace>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();

    // The pricing grid is this year's routes and their stops — 0551. Pricing a
    // stop that belongs to a year you are not in would set a fare nobody pays.
    const pricingYearId = (await getAcademicYear()).selected?.id ?? null;

    const { data: routeRows } = await inTransportYear(
      supabase.from('transport_routes').select('id, name, code').eq('is_active', true),
      pricingYearId,
    ).order('name');

    const pricingRouteIds = (routeRows ?? []).map((row) => row.id);
    const pricingStopQuery = supabase
      .from('transport_stops')
      .select('id, route_id, name, sequence_no')
      .in('route_id', pricingRouteIds)
      .eq('is_active', true)
      .order('sequence_no');

    const [{ data: stopRows }, { data: settingsRow }, matrix] =
      await Promise.all([
        pricingRouteIds.length ? pricingStopQuery : { data: [] },
        supabase
          .from('school_settings')
          .select('features')
          .eq('school_id', session.schoolId)
          .maybeSingle(),
        getFeeSchedulesMatrixData(),
      ]);

    if (!matrix.ok || !matrix.data) {
      return fail(matrix.ok ? 'Fee settings could not be read.' : matrix.error);
    }

    const features = (settingsRow?.features as Record<string, unknown>) || {};
    const pricing =
      (features.stop_installment_pricing as PricingWorkspace['pricing']) || {};
    const mappings = matrix.data.savedMappings || {};

    const { classes, installments } = billableAxes(
      matrix.data.classes,
      matrix.data.schedules,
      mappings,
    );

    return ok({
      routes: (routeRows ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        code: row.code,
      })),
      stops: (stopRows ?? []).map((row) => ({
        id: row.id,
        routeId: row.route_id,
        name: row.name,
        sequenceNo: row.sequence_no,
      })),
      classes,
      installments,
      mappings,
      pricing,
      today: schoolToday(),
      schoolName: session.school?.name ?? 'this school',
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'features' });
  }
}

/**
 * The classes and instalments a sheet may carry.
 *
 * Only what Fee Settings has mapped. A class nobody bills transport for is not
 * a row somebody should be asked to leave blank — it is a row that should not
 * exist, and an instalment no class is mapped to is a column of nothing but NA.
 */
function billableAxes(
  allClasses: ClassItem[],
  schedules: { id: string; name: string; installments: { id: string; name: string }[] }[],
  mappings: Record<string, Record<string, string[]>>,
): { classes: ClassItem[]; installments: SheetInstallment[] } {
  const mappedKeys = new Set<string>();
  const mappedInstallmentIds = new Set<string>();

  for (const [key, bySchedule] of Object.entries(mappings)) {
    let any = false;
    for (const list of Object.values(bySchedule)) {
      if (Array.isArray(list) && list.length > 0) {
        any = true;
        list.forEach((id) => mappedInstallmentIds.add(id));
      }
    }
    if (any) mappedKeys.add(key);
  }

  const classes = allClasses.filter((cls) => mappedKeys.has(cls.id) || mappedKeys.has(cls.name));

  const installments: SheetInstallment[] = [];
  for (const schedule of schedules) {
    for (const inst of schedule.installments) {
      if (mappedInstallmentIds.has(inst.id)) {
        installments.push({
          id: inst.id,
          scheduleId: schedule.id,
          name: inst.name,
          scheduleName: schedule.name,
        });
      }
    }
  }

  return { classes, installments };
}

/**
 * Today, in the school's own timezone.
 *
 * Never `toISOString().slice(0, 10)` — IST makes local midnight serialise to
 * yesterday, and a sheet stamped with yesterday's date is a support call.
 */
function schoolToday(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/* -------------------------------------------------------------------------- */
/* Applying                                                                   */
/* -------------------------------------------------------------------------- */

const importSchema = z.object({
  file_name: z.string().max(200).default(''),
  file_size: z.number().int().min(0).max(64 * 1024 * 1024).default(0),
  /**
   * Where the upload route parked the workbook. A bare uuid, never a path —
   * the folder is re-derived from this session's own school, so a forged value
   * can name a file but never a tenant.
   */
  stash: z.string().uuid().nullable().default(null),
  /**
   * The grid the browser read, sent back verbatim rather than the verdicts it
   * reached. Judging happens here; the client's opinion is a preview, not an
   * input. Sending the grid also means one reader runs over one shape on both
   * sides, so the sentence a clerk saw is the sentence the server would give.
   */
  grid: z.array(z.array(z.string())).min(1).max(MAX_PRICING_ROWS + 30),
});

export interface PricingImportResult {
  applied: number;
  refused: number;
  unchanged: number;
  invalid: number;
  /** What the applied rows now bill for the year, across every class. */
  total: number;
  /** What the same rows billed before, so a summary can state the move. */
  wasTotal: number;
  /** The refusals, in the sheet's own row numbers. */
  failures: { line: number; message: string }[];
}

export async function importTransportFeePricing(
  input: unknown,
): Promise<ActionResult<PricingImportResult>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = importSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const loaded = await loadPricingWorkspace();
    if (!loaded.ok || !loaded.data) {
      return fail(loaded.ok ? 'The routes could not be read.' : loaded.error);
    }
    const workspace = loaded.data;

    /* The same reader the preview ran, over the same grid, on this side. */
    const read = readPricingGrid(parsed.data.grid, workspace);
    if (read.fatal) return fail(read.fatal);
    if (read.ready === 0) {
      return fail(
        read.errors > 0
          ? `Nothing to apply — ${read.errors} row${read.errors === 1 ? '' : 's'} still need fixing.`
          : 'Nothing to apply — every row matches the saved prices.',
      );
    }

    /*
     * A second, independent pass over the payloads.
     *
     * `readPricingGrid` already refuses an unbillable cell, so this is
     * belt-and-braces — but it is the last thing standing between a crafted
     * payload and a written price, and it costs a loop. A row that fails here
     * is refused individually rather than failing the batch: nine hundred good
     * prices must not be lost to one bad one.
     */
    const stopIds = new Set(workspace.stops.map((stop) => stop.id));
    const classById = new Map(workspace.classes.map((cls) => [cls.id, cls]));
    const instById = new Map(workspace.installments.map((inst) => [inst.id, inst]));

    const failures: PricingImportResult['failures'] = [];
    const accepted: { stopId: string; cls: ClassItem; amounts: Record<string, number> }[] = [];

    for (const row of read.rows) {
      if (!row.payload) continue;
      const { line, stopId, classId, amounts } = row.payload;

      if (!stopIds.has(stopId)) {
        failures.push({ line, message: 'That stop is not one of this school’s.' });
        continue;
      }
      const cls = classById.get(classId);
      if (!cls) {
        failures.push({ line, message: 'That class does not have transport instalments mapped.' });
        continue;
      }

      let bad: string | null = null;
      for (const [instId, amount] of Object.entries(amounts)) {
        const inst = instById.get(instId);
        if (!inst) {
          bad = 'An instalment on that row is no longer part of a fee schedule.';
          break;
        }
        if (!isBillable(workspace, cls, inst)) {
          bad = `${cls.name} is not billed in ${inst.name}.`;
          break;
        }
        if (!Number.isFinite(amount) || amount < 0 || amount > MAX_INSTALMENT_AMOUNT) {
          bad = `${inst.name} is not an amount this school can charge.`;
          break;
        }
      }
      if (bad) {
        failures.push({ line, message: bad });
        continue;
      }

      accepted.push({ stopId, cls, amounts });
    }

    /*
     * A price a family has already paid is closed to the workbook too.
     *
     * The upload is the door where this matters most: one file re-prices nine
     * hundred cells at once, and a settled quarter among them would re-value
     * instalments the school has banked. Refused per LINE rather than per
     * batch, on this function's own rule — nine hundred good prices must not
     * be lost to one — and only when the amount actually moves, so an upload
     * that restates a paid quarter unchanged still applies the rest.
     */
    const lock = await loadPricingLock(session.schoolId);
    if (lock.enabled && accepted.length > 0) {
      const lineOf = new Map(
        read.rows
          .filter((row) => row.payload)
          .map((row) => [`${row.payload!.stopId}:${row.payload!.classId}`, row.payload!.line]),
      );

      const survivors: typeof accepted = [];
      for (const entry of accepted) {
        const blocked = blockedChanges(lock, [
          ...changesFromGrid(entry.stopId, { [entry.cls.id]: entry.amounts }),
          ...changesFromGrid(entry.stopId, { [entry.cls.name]: entry.amounts }),
        ]);

        if (blocked.length === 0) {
          survivors.push(entry);
          continue;
        }

        failures.push({
          line: lineOf.get(`${entry.stopId}:${entry.cls.id}`) ?? 0,
          message: explainBlocked(blocked),
        });
      }

      accepted.length = 0;
      accepted.push(...survivors);
    }

    if (accepted.length === 0) {
      return fail('Every row was refused. Nothing was saved.');
    }

    /* ---- One read, one merge, one write ---------------------------------- */

    const supabase = await createClient();
    const { data: existing } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const features = ((existing?.features as Record<string, unknown>) || {});
    const pricing: PricingWorkspace['pricing'] = {
      ...((features.stop_installment_pricing as PricingWorkspace['pricing']) || {}),
    };

    let total = 0;
    let wasTotal = 0;

    for (const entry of accepted) {
      const stopGrid = { ...(pricing[entry.stopId] || {}) };

      /*
       * Written under the class id and the class name both, because the pricing
       * screen still reads either — see `fee-settings-view`. Dropping the name
       * key here would make a bulk-priced stop look unpriced to a grid that
       * happened to look it up by name.
       */
      const before = stopGrid[entry.cls.id] || stopGrid[entry.cls.name] || {};
      const merged = { ...before, ...entry.amounts };

      for (const inst of workspace.installments) {
        if (!isBillable(workspace, entry.cls, inst)) continue;
        wasTotal += before[inst.id] ?? 0;
        total += merged[inst.id] ?? 0;
      }

      stopGrid[entry.cls.id] = merged;
      stopGrid[entry.cls.name] = merged;
      pricing[entry.stopId] = stopGrid;
    }

    /*
     * A head per priced stop, or the whole workbook is unbillable.
     *
     * Prices go into a JSON blob; the CHARGE has to hang off a `fee_types`
     * row. Importing nine hundred prices against stops with no head produced a
     * clean success message and a fee card that charged nobody a rupee — see
     * `ensureStopFeeHead`. Done before the write so a partial failure leaves
     * the prices unsaved rather than saved-and-uncollectable.
     */
    const headless = await ensureStopFeeHeads(
      supabase,
      session.schoolId,
      accepted.map((entry) => entry.stopId),
      (await getAcademicYear()).selected?.id ?? null,
    );

    if (headless.length > 0) {
      return fail(
        `Saved nothing: no fee head could be created for ${headless.join(', ')}, so those fares could not be billed.`,
      );
    }

    const { error } = await supabase.from('school_settings').upsert(
      {
        school_id: session.schoolId,
        features: { ...features, stop_installment_pricing: pricing } as never,
      },
      { onConflict: 'school_id' },
    );

    if (error) return failed(error, { action: 'features' });

    /*
     * The upload itself, recorded — who, when, what file, what moved.
     *
     * After the write and never fatal: the prices are already saved, and a
     * history row that could not be written is a gap in a log, not a reason to
     * tell a clerk their nine hundred prices failed. `recordPricingRun`
     * swallows its own failures for exactly that reason.
     *
     * The file itself was archived by the upload route — the one moment it was
     * on the server — and all that travels here is its stash id. Posting the
     * workbook again alongside the grid would double the payload of every
     * apply to keep a copy of something we already have.
     */
    const year = await getAcademicYear();
    const fullSession = await getSession();

    await recordPricingRun({
      schoolId: session.schoolId,
      sessionId: year.selected?.id ?? null,
      userId: session.userId,
      userName: fullSession?.profile?.full_name ?? session.email ?? null,
      fileName: parsed.data.file_name || 'transport-fee.xlsx',
      stash: parsed.data.stash,
      fileSize: parsed.data.file_size,
      totals: {
        rows: read.rows.length,
        applied: accepted.length,
        refused: failures.length,
        unchanged: read.unchanged + read.skipped,
        invalid: read.errors,
        amount: total,
      },
    });

    revalidatePath('/transport/fees');
    revalidatePath('/transport/fees/settings');
    revalidatePath('/transport');

    return ok({
      applied: accepted.length,
      refused: failures.length,
      unchanged: read.unchanged + read.skipped,
      invalid: read.errors,
      total,
      wasTotal,
      failures,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'features' });
  }
}

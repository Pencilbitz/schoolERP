'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { fail, failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { createClient } from '@/lib/supabase/server';

import type { StopInstallmentPricing } from './fee-reallocation';

/**
 * Last year's yard, as this year's starting point — 0551.
 *
 * Giving a route a year made a new year correct and EMPTY: a school that
 * created 2027-28 opened the Transport Yard and found no routes, no stops and
 * no fares, having had all three the moment before. Without this, the scoping
 * is a regression dressed as a fix — the same sentence the subject-teacher
 * mapping's `CopyYearDialog` was written under, and for the same reason.
 *
 * ── What is copied, and what is looked up again ────────────────────────────
 * Routes, their stops, their trips and the trips' stop times are COPIED: they
 * describe a run, and next year's run starts as this year's until somebody
 * changes it. The bus and the driver on a route are carried across as ids
 * rather than copied, because the fleet is not year-scoped — the same vehicle
 * row is the same vehicle next July.
 *
 * Everything that is itself year-scoped is LOOKED UP AGAIN BY NAME, never
 * carried by id: fee heads, classes and instalments are all one row per year
 * since 0405, so a copied id would point at last year's row and price this
 * year's stop against a head this year does not bill. Name is the join, the
 * same rule the teacher-mapping rollover uses for classes. What has no match
 * in the target year is DROPPED and counted, never guessed at.
 *
 * ── What is NOT copied ─────────────────────────────────────────────────────
 * Riders. A `students` row belongs to one year, so last year's children are
 * not this year's rows to assign; next year's roll is put on the bus through
 * the assign screens once it exists. Copying rides would also copy the fares
 * they generate, which is a bill nobody asked for.
 */

const copyYearSchema = z.object({
  from_session_id: z.uuid(),
  /** Carry each stop's fee head and fare across, where this year has the head. */
  include_fares: z.boolean().default(true),
  /** Carry the trips and their stop times. */
  include_trips: z.boolean().default(true),
  /** Count everything and write nothing. */
  dry_run: z.boolean().default(false),
});

export interface CopyYearTransportReport {
  /** The year copied from, for a sentence the dialog can show back. */
  fromYearName: string;
  routes: { copied: number; skippedExisting: number };
  stops: { copied: number };
  trips: { copied: number; stopTimes: number };
  fares: {
    /** Stops whose fee head was found in this year by name and re-linked. */
    headsLinked: number;
    /** Stops whose head has no counterpart this year — left unpriced. */
    headsDropped: number;
    /** Fare slabs written for this year. */
    slabsCopied: number;
    /** Cells of the stop pricing grid carried across. */
    pricesCopied: number;
    /** Cells dropped because the class or instalment has no match this year. */
    pricesDropped: number;
  };
  /** True when nothing was written. */
  dryRun: boolean;
}

const PATHS = ['/transport', '/transport/fees', '/transport/dashboard'];

export async function copyTransportFromYear(
  input: unknown,
): Promise<ActionResult<CopyYearTransportReport>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = copyYearSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const { from_session_id, include_fares, include_trips, dry_run } = parsed.data;

    const year = await getAcademicYear();
    const target = year.selected?.id ?? null;

    if (!target) {
      return fail('This school has no academic session, so there is no year to copy into.');
    }
    if (from_session_id === target) {
      return fail(`${year.selected?.name ?? 'That year'} is the year you are looking at.`);
    }

    const fromYearName =
      year.years.find((row) => row.id === from_session_id)?.name ?? 'the other year';

    const supabase = await createClient();

    /* ---- What is already here ------------------------------------------- */

    const [{ data: sourceRoutes }, { data: targetRoutes }] = await Promise.all([
      supabase
        .from('transport_routes')
        .select(
          'id, name, code, direction, is_active, notes, vehicle_id, driver_id, attendant_id, total_distance_km',
        )
        .eq('school_id', session.schoolId)
        .eq('academic_session_id', from_session_id)
        .order('name'),
      supabase
        .from('transport_routes')
        .select('name')
        .eq('school_id', session.schoolId)
        .eq('academic_session_id', target),
    ]);

    if (!sourceRoutes || sourceRoutes.length === 0) {
      return fail(`${fromYearName} has no routes to copy.`);
    }

    /*
     * A route already in this year is left alone, not overwritten.
     *
     * The dialog can be opened twice, and the second run must not duplicate the
     * yard or quietly revert a route somebody has already edited into shape for
     * next year. `nulls not distinct` on the unique index would refuse the
     * duplicate anyway; refusing it here means a report instead of an error.
     */
    const taken = new Set((targetRoutes ?? []).map((row) => norm(row.name)));
    const toCopy = sourceRoutes.filter((row) => !taken.has(norm(row.name)));

    const report: CopyYearTransportReport = {
      fromYearName,
      routes: { copied: 0, skippedExisting: sourceRoutes.length - toCopy.length },
      stops: { copied: 0 },
      trips: { copied: 0, stopTimes: 0 },
      fares: {
        headsLinked: 0,
        headsDropped: 0,
        slabsCopied: 0,
        pricesCopied: 0,
        pricesDropped: 0,
      },
      dryRun: dry_run,
    };

    if (toCopy.length === 0) {
      return ok(report);
    }

    const sourceRouteIds = toCopy.map((row) => row.id);

    /* ---- Everything hanging off those routes ------------------------------ */

    const [{ data: sourceStops }, { data: sourceServices }] = await Promise.all([
      supabase
        .from('transport_stops')
        .select(
          'id, route_id, name, landmark, sequence_no, pickup_time, drop_time, distance_km, latitude, longitude, is_active, fee_type_id',
        )
        .in('route_id', sourceRouteIds)
        .order('sequence_no'),
      include_trips
        ? supabase
            .from('transport_services')
            .select('id, route_id, name, code, shift, applicable_days, is_active')
            .in('route_id', sourceRouteIds)
        : Promise.resolve({ data: [] }),
    ]);

    const sourceServiceIds = (sourceServices ?? []).map((row) => row.id);
    const { data: sourceServiceStops } = sourceServiceIds.length
      ? await supabase
          .from('transport_service_stops')
          .select('service_id, stop_id, sequence_no, pickup_time, drop_time')
          .in('service_id', sourceServiceIds)
          .order('sequence_no')
      : { data: [] };

    /* ---- The year-scoped things, re-found by name ------------------------- */

    const headByName = new Map<string, string>();
    const sourceHeadName = new Map<string, string>();

    if (include_fares) {
      const sourceHeadIds = [
        ...new Set((sourceStops ?? []).map((row) => row.fee_type_id).filter(Boolean) as string[]),
      ];

      const [{ data: sourceHeads }, { data: targetHeads }] = await Promise.all([
        sourceHeadIds.length
          ? supabase.from('fee_types').select('id, name').in('id', sourceHeadIds)
          : Promise.resolve({ data: [] }),
        supabase
          .from('fee_types')
          .select('id, name')
          .eq('school_id', session.schoolId)
          .eq('academic_session_id', target)
          .is('archived_at', null),
      ]);

      for (const row of sourceHeads ?? []) sourceHeadName.set(row.id, row.name);
      for (const row of targetHeads ?? []) headByName.set(norm(row.name), row.id);
    }

    /* ---- Write ------------------------------------------------------------ */

    // Source stop id -> new stop id, so the pricing grid can be remapped.
    const stopIdMap = new Map<string, string>();

    for (const source of toCopy) {
      const stops = (sourceStops ?? []).filter((row) => row.route_id === source.id);
      const services = (sourceServices ?? []).filter((row) => row.route_id === source.id);

      report.routes.copied += 1;
      report.stops.copied += stops.length;
      report.trips.copied += services.length;
      report.trips.stopTimes += (sourceServiceStops ?? []).filter((row) =>
        services.some((service) => service.id === row.service_id),
      ).length;

      for (const stop of stops) {
        if (!include_fares || !stop.fee_type_id) continue;
        const name = sourceHeadName.get(stop.fee_type_id);
        if (name && headByName.has(norm(name))) report.fares.headsLinked += 1;
        else report.fares.headsDropped += 1;
      }

      if (dry_run) continue;

      const { data: newRoute, error: routeErr } = await supabase
        .from('transport_routes')
        .insert({
          school_id: session.schoolId,
          academic_session_id: target,
          name: source.name,
          code: source.code,
          direction: source.direction,
          is_active: source.is_active,
          notes: source.notes,
          vehicle_id: source.vehicle_id,
          driver_id: source.driver_id,
          attendant_id: source.attendant_id,
          total_distance_km: source.total_distance_km,
        })
        .select('id')
        .single();

      if (routeErr || !newRoute) {
        return failed(routeErr ?? new Error('route insert returned nothing'), {
          action: 'copyTransportFromYear',
        });
      }

      for (const stop of stops) {
        const headName = stop.fee_type_id ? sourceHeadName.get(stop.fee_type_id) : null;
        const head = headName ? (headByName.get(norm(headName)) ?? null) : null;

        const { data: newStop, error: stopErr } = await supabase
          .from('transport_stops')
          .insert({
            school_id: session.schoolId,
            route_id: newRoute.id,
            name: stop.name,
            landmark: stop.landmark,
            sequence_no: stop.sequence_no,
            pickup_time: stop.pickup_time,
            drop_time: stop.drop_time,
            distance_km: stop.distance_km,
            latitude: stop.latitude,
            longitude: stop.longitude,
            is_active: stop.is_active,
            fee_type_id: include_fares ? head : null,
          })
          .select('id')
          .single();

        if (stopErr || !newStop) {
          return failed(stopErr ?? new Error('stop insert returned nothing'), {
            action: 'copyTransportFromYear',
          });
        }
        stopIdMap.set(stop.id, newStop.id);
      }

      for (const service of services) {
        const { data: newService, error: serviceErr } = await supabase
          .from('transport_services')
          .insert({
            school_id: session.schoolId,
            // Equal to the route's, which `fk_transport_services_route_year`
            // requires — and the route was just written into `target`.
            academic_session_id: target,
            route_id: newRoute.id,
            name: service.name,
            code: service.code,
            shift: service.shift,
            applicable_days: service.applicable_days,
            is_active: service.is_active,
          })
          .select('id')
          .single();

        if (serviceErr || !newService) {
          return failed(serviceErr ?? new Error('service insert returned nothing'), {
            action: 'copyTransportFromYear',
          });
        }

        const times = (sourceServiceStops ?? [])
          .filter((row) => row.service_id === service.id)
          .map((row) => ({
            school_id: session.schoolId,
            service_id: newService.id,
            stop_id: stopIdMap.get(row.stop_id),
            sequence_no: row.sequence_no,
            pickup_time: row.pickup_time,
            drop_time: row.drop_time,
          }))
          .filter((row) => row.stop_id);

        if (times.length > 0) {
          const { error } = await supabase.from('transport_service_stops').insert(times as never);
          if (error) return failed(error, { action: 'copyTransportFromYear' });
        }
      }
    }

    if (include_fares) {
      const fares = await copyFares({
        supabase,
        schoolId: session.schoolId,
        fromSessionId: from_session_id,
        targetSessionId: target,
        stopIdMap,
        headByName,
        sourceHeadName,
        dryRun: dry_run,
      });
      if (!fares.ok) return fares.result;
      report.fares.slabsCopied = fares.slabsCopied;
      report.fares.pricesCopied = fares.pricesCopied;
      report.fares.pricesDropped = fares.pricesDropped;
    }

    if (!dry_run) for (const path of PATHS) revalidatePath(path);

    return ok(report);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'copyTransportFromYear' });
  }
}

/** Names join across years, so they are compared the way people type them. */
function norm(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * The money: the annual slab against each head, and the stop pricing grid.
 *
 * The grid is keyed stop → class → instalment, and every one of those three is
 * year-scoped, so all three are re-found in the target year: the stop by the id
 * map built while copying, and the class and the instalment by name. A cell
 * whose class or instalment has no counterpart is dropped and counted — a fare
 * filed under the wrong instalment would bill a family on the wrong date, which
 * is worse than a fare nobody has set yet.
 */
async function copyFares(args: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  schoolId: string;
  fromSessionId: string;
  targetSessionId: string;
  stopIdMap: Map<string, string>;
  headByName: Map<string, string>;
  sourceHeadName: Map<string, string>;
  dryRun: boolean;
}): Promise<
  | { ok: true; slabsCopied: number; pricesCopied: number; pricesDropped: number }
  | { ok: false; result: ActionResult<never> }
> {
  const {
    supabase,
    schoolId,
    fromSessionId,
    targetSessionId,
    stopIdMap,
    headByName,
    sourceHeadName,
    dryRun,
  } = args;

  let slabsCopied = 0;
  let pricesCopied = 0;
  let pricesDropped = 0;

  /* ---- The annual slabs -------------------------------------------------- */

  const [{ data: sourceSlabs }, { data: targetSlabs }] = await Promise.all([
    supabase
      .from('transport_fee_slabs')
      .select('fee_type_id, amount, effective_from, installment_type')
      .eq('school_id', schoolId)
      .eq('academic_year_id', fromSessionId),
    supabase
      .from('transport_fee_slabs')
      .select('fee_type_id')
      .eq('school_id', schoolId)
      .eq('academic_year_id', targetSessionId),
  ]);

  const alreadyPriced = new Set((targetSlabs ?? []).map((row) => row.fee_type_id));

  const slabRows = (sourceSlabs ?? [])
    .map((row) => {
      // `fee_type_id` is nullable on this table: 0182 allows a slab that names
      // no head, and there is nothing to re-find for one.
      const name = row.fee_type_id ? sourceHeadName.get(row.fee_type_id) : undefined;
      const head = name ? headByName.get(norm(name)) : undefined;
      if (!head || alreadyPriced.has(head)) return null;
      return {
        school_id: schoolId,
        academic_year_id: targetSessionId,
        fee_type_id: head,
        amount: row.amount,
        effective_from: row.effective_from,
        installment_type: row.installment_type,
      };
    })
    .filter(Boolean);

  slabsCopied = slabRows.length;

  if (!dryRun && slabRows.length > 0) {
    const { error } = await supabase.from('transport_fee_slabs').insert(slabRows as never);
    if (error) return { ok: false, result: await failed(error, { action: 'copyTransportFromYear' }) };
  }

  /* ---- The stop pricing grid --------------------------------------------- */

  const { data: settingsRow } = await supabase
    .from('school_settings')
    .select('features')
    .eq('school_id', schoolId)
    .maybeSingle();

  const features = (settingsRow?.features as Record<string, unknown>) || {};
  const pricing = (features.stop_installment_pricing as StopInstallmentPricing) || {};

  // Classes and instalments of both years, so the grid's other two axes can be
  // re-found by name in the target year.
  const [{ data: classRows }, { data: instalmentRows }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name, academic_session_id')
      .eq('school_id', schoolId)
      .in('academic_session_id', [fromSessionId, targetSessionId]),
    supabase
      .from('fee_schedule_installments')
      .select('id, name, fee_schedules!inner(school_id, academic_session_id)')
      .eq('fee_schedules.school_id', schoolId)
      .in('fee_schedules.academic_session_id', [fromSessionId, targetSessionId])
      .returns<
        {
          id: string;
          name: string;
          fee_schedules: { school_id: string; academic_session_id: string | null };
        }[]
      >(),
  ]);

  const targetClassByName = new Map<string, string>();
  const sourceClassName = new Map<string, string>();
  for (const row of classRows ?? []) {
    if (row.academic_session_id === targetSessionId) targetClassByName.set(norm(row.name), row.id);
    else sourceClassName.set(row.id, row.name);
  }

  const targetInstByName = new Map<string, string>();
  const sourceInstName = new Map<string, string>();
  for (const row of instalmentRows ?? []) {
    if (row.fee_schedules.academic_session_id === targetSessionId) {
      targetInstByName.set(norm(row.name), row.id);
    } else {
      sourceInstName.set(row.id, row.name);
    }
  }

  const next: StopInstallmentPricing = { ...pricing };

  for (const [sourceStopId, byClass] of Object.entries(pricing)) {
    const newStopId = stopIdMap.get(sourceStopId);
    if (!newStopId) continue;

    const carried: Record<string, Record<string, number>> = { ...(next[newStopId] ?? {}) };

    for (const [sourceClassId, byInstalment] of Object.entries(byClass)) {
      const className = sourceClassName.get(sourceClassId);
      const newClassId = className ? targetClassByName.get(norm(className)) : undefined;

      if (!newClassId) {
        pricesDropped += Object.keys(byInstalment).length;
        continue;
      }

      const cells: Record<string, number> = { ...(carried[newClassId] ?? {}) };

      for (const [sourceInstId, amount] of Object.entries(byInstalment)) {
        const instName = sourceInstName.get(sourceInstId);
        const newInstId = instName ? targetInstByName.get(norm(instName)) : undefined;

        if (!newInstId) {
          pricesDropped += 1;
          continue;
        }
        // A fare already set for next year is the school's decision, not this
        // dialog's — an existing cell is never overwritten.
        if (cells[newInstId] !== undefined) continue;

        cells[newInstId] = amount;
        pricesCopied += 1;
      }

      if (Object.keys(cells).length > 0) carried[newClassId] = cells;
    }

    if (Object.keys(carried).length > 0) next[newStopId] = carried;
  }

  if (!dryRun && pricesCopied > 0) {
    const { error } = await supabase
      .from('school_settings')
      .update({ features: { ...features, stop_installment_pricing: next } as never })
      .eq('school_id', schoolId);
    if (error) return { ok: false, result: await failed(error, { action: 'copyTransportFromYear' }) };
  }

  return { ok: true, slabsCopied, pricesCopied, pricesDropped };
}

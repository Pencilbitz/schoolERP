'use server';

import { revalidatePath } from 'next/cache';

import {
  type TransportFeeSettingsData,
  type CentralFeeScheduleData,
  type MatrixDataResult,
  type ClassItem,
  type FeeScheduleDetail,
  DEFAULT_TRANSPORT_FEE_SETTINGS,
} from './fee-settings-types';
import {
  blockedChanges,
  changesFromGrid,
  explainBlocked,
} from '@/features/transport/fee-pricing-lock';
import { loadPricingLock } from '@/features/transport/fee-pricing-lock-data';
import { createCrudActions } from '@/lib/actions/crud';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import { ensureStopFeeHead, ensureStopFeeHeads } from '@/features/transport/stop-fee-head';
import {
  assignmentSchema,
  driverSchema,
  endAssignmentSchema,
  routeCrewSchema,
  routeSchema,
  stopSchema,
  vehicleSchema,
  slabSchema,
  fuelLogSchema,
  serviceLogSchema,
  complianceDocumentSchema,
} from '@/features/transport/schema';
import {
  MIN_STOPS_PER_ROUTE,
  duplicateStopNameMessage,
  isStopNameClash,
  readStopList,
  stopNameKey,
  tidyStopName,
} from '@/features/transport/stop-rules';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { schoolToday } from '@/lib/school-time';
import { inSlabYear, inStudentYear } from './year-scope';
import { isRealInstalmentKey } from './fee-reallocation';

/**
 * Transport — TR-1.
 *
 * The flat masters go through `createCrudActions`. The two that do not are the
 * stop and the assignment, and each is hand-written for the same reason: their
 * uniqueness rules produce the errors a person actually hits while typing, and
 * a constraint name is not a sentence anybody can act on.
 */

const PATHS = ['/transport', '/transport/vehicles', '/transport/drivers'];

function refresh(extra?: string) {
  for (const path of PATHS) revalidatePath(path);
  if (extra) revalidatePath(extra);
}

const vehicles = createCrudActions({
  table: 'transport_vehicles',
  page: 'transport',
  schema: vehicleSchema,
  revalidate: PATHS,
  label: 'vehicle',
});
export const createVehicle = vehicles.create;
export const updateVehicle = vehicles.update;
export const deleteVehicle = vehicles.remove;

const drivers = createCrudActions({
  table: 'transport_drivers',
  page: 'transport',
  schema: driverSchema,
  revalidate: PATHS,
  label: 'driver',
});
export const createDriver = drivers.create;
export const updateDriver = drivers.update;
export const deleteDriver = drivers.remove;

const routes = createCrudActions({
  table: 'transport_routes',
  page: 'transport',
  schema: routeSchema,
  revalidate: PATHS,
  label: 'route',
  // 0551: a route is run for one year. Stamped from the shell on create.
  yearScoped: true,
});
export const createRoute = routes.create;
export const updateRoute = routes.update;
/**
 * Deleting a route is guarded — see `removeRoute`, which is what screens call.
 * The raw crud delete stays private so nothing can reach past the guard.
 */
const deleteRouteRow = routes.remove;

/**
 * A stop as the route builder hands it over.
 *
 * There is no `sequence_no`: the order of the array IS the order of the run.
 * A person building a route drags rows, and asking them to also keep a dense,
 * unique number column in step is asking them to maintain the index by hand.
 */
export interface RouteStopItem {
  /** Absent on a row the form has just added. */
  id?: string;
  name: string;
  landmark?: string | null;
  pickup_time?: string | null;
  drop_time?: string | null;
  fee_type_id?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  is_active?: boolean;
}

/**
 * The route header as a save hands it over. Every field bar the name is
 * optional and an absent one is left alone — see `batchSaveRoute` for why
 * that matters.
 */
export interface RouteHeaderItem {
  name: string;
  code?: string | null;
  direction?: 'pickup' | 'drop' | 'both';
  is_active?: boolean;
  vehicle_id?: string | null;
  driver_id?: string | null;
  attendant_id?: string | null;
  total_distance_km?: number | string | null;
  notes?: string | null;
}

/**
 * Blank rows out, and two stops with the same name refused.
 *
 * The database has no opinion about duplicate names — `unique (route_id,
 * sequence_no)` is about the order, not the label — but "Station Road" twice
 * in a run is a typo every time, and it is the driver who finds out.
 */
/**
 * The submitted stop list, judged by the same rules the dialogs show.
 *
 * The rules themselves live in `stop-rules.ts` rather than here: a `'use
 * server'` module cannot export a plain function, and both editors need to say
 * "one more stop" before somebody presses Save rather than after.
 */
function readStopDrafts(stops: RouteStopItem[]): { rows: RouteStopItem[] } | { error: string } {
  return readStopList(stops);
}

/**
 * Create a route and the stops that were typed alongside it.
 *
 * The two writes are not one transaction — PostgREST has no such thing — so
 * the failure case is spelled out rather than swallowed: the route exists by
 * then, and a plain "failed" sends somebody back to create a second one.
 */
export async function createRouteWithStops(
  routeInput: unknown,
  stops: RouteStopItem[] = [],
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('transport', 'edit');

    const draft = readStopDrafts(stops);
    if ('error' in draft) return fail(draft.error, { stops: [draft.error] });

    const created = await createRoute(routeInput);
    if (!created.ok) return created;

    const routeId = created.data.id;

    if (draft.rows.length > 0) {
      const supabase = await createClient();
      const { error } = await (supabase.from('transport_stops') as any).insert(
        draft.rows.map((stop, index) => ({
          route_id: routeId,
          school_id: session.schoolId,
          name: stop.name,
          landmark: stop.landmark || null,
          sequence_no: index + 1,
          pickup_time: stop.pickup_time || null,
          drop_time: stop.drop_time || null,
          fee_type_id: stop.fee_type_id || null,
          latitude: stop.latitude ?? null,
          longitude: stop.longitude ?? null,
          is_active: stop.is_active ?? true,
        })),
      );

      if (error) {
        refresh();
        return fail(
          `The route was saved, but its stops were not (${describeError(error)}). Open the route and add them there.`,
        );
      }
    }

    refresh();
    return ok({ id: routeId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createRouteWithStops' });
  }
}

export interface RouteSaveResult {
  id: string;
  /** Stops taken out of the run but kept, because children rode from them. */
  retired: string[];
}

/**
 * Save a route header and its whole stop list in one go.
 *
 * ── Three things this has to get right ────────────────────────────────────
 *
 * **The header is merged, not replaced.** `routeSchema` defaults `direction` to
 * `both` and `is_active` to true, so validating a partial payload does not
 * leave the missing fields alone — it overwrites them with the defaults. A
 * screen that only edits the name and the stops would quietly restart a
 * suspended route and turn a drop-only run into a two-way one.
 *
 * **A removed stop is not always a deletable one.** `transport_assignments`
 * cascades from the stop, so deleting one takes every ride ever recorded from
 * it — including the ended ones, which are exactly what a fee dispute in March
 * is answered with. So: nobody riding and nobody ever having ridden, delete;
 * children riding today, refuse and say who; only history, retire the stop and
 * keep the rows.
 *
 * **Numbers have to move out of the way before they move back.** `unique
 * (route_id, sequence_no)` means a reorder cannot be written in place — two
 * stops would share a number mid-flight — so the survivors are parked above
 * the current maximum first.
 */
export async function batchUpdateRouteStops(
  routeId: string,
  routeData: RouteHeaderItem,
  stops: RouteStopItem[],
): Promise<ActionResult<RouteSaveResult>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    const draft = readStopDrafts(stops);
    if ('error' in draft) return fail(draft.error);
    const wanted = draft.rows;

    const { data: current } = await supabase
      .from('transport_routes')
      .select(
        'code, direction, is_active, vehicle_id, driver_id, attendant_id, notes, total_distance_km',
      )
      .eq('id', routeId)
      .maybeSingle();

    if (!current) return fail('That route no longer exists. It may have been deleted elsewhere.');

    const { data: existing } = await supabase
      .from('transport_stops')
      .select('id, name, sequence_no')
      .eq('route_id', routeId)
      .order('sequence_no');

    const existingRows = existing ?? [];
    const keptIds = new Set(wanted.map((stop) => stop.id).filter(Boolean) as string[]);
    const dropped = existingRows.filter((row) => !keptIds.has(row.id));

    /* ---- what becomes of the stops somebody took off the list ----------- */
    const retire: { id: string; name: string }[] = [];
    const remove: string[] = [];

    if (dropped.length > 0) {
      /*
       * Every ride on the dropped stops, not the first thousand.
       *
       * The two collections below decide whether a stop may be taken off the
       * route at all: `live` REFUSES the removal of a stop children still ride
       * from, and `past` retires a stop with history rather than deleting it.
       * Both are built by membership, so a ride that fell beyond the thousand-row
       * ceiling does not make a number slightly low — it makes a stop with
       * riders look empty, and the refusal never fires. Several busy stops
       * dropped at once reach that ceiling easily.
       */
      const rides = await selectAllIn<{ stop_id: string; ends_on: string | null }>(
        dropped.map((row) => row.id),
        (chunk) =>
          supabase.from('transport_assignments').select('stop_id, ends_on').in('stop_id', chunk),
        { label: 'transport_assignments/stop-removal' },
      );

      const live = new Map<string, number>();
      const past = new Set<string>();
      for (const ride of rides) {
        if (ride.ends_on === null) live.set(ride.stop_id, (live.get(ride.stop_id) ?? 0) + 1);
        else past.add(ride.stop_id);
      }

      const blocked = dropped.find((row) => live.has(row.id));
      if (blocked) {
        const riders = live.get(blocked.id) ?? 0;
        return fail(
          `${riders} child${riders === 1 ? '' : 'ren'} still ride${riders === 1 ? 's' : ''} from ${blocked.name}. Move them to another stop before taking it off the route.`,
        );
      }

      for (const row of dropped) {
        if (past.has(row.id)) retire.push({ id: row.id, name: row.name });
        else remove.push(row.id);
      }
    }

    /* ---- the header, merged onto the row rather than replacing it -------- */
    const patch = Object.fromEntries(
      Object.entries(routeData).filter(([, value]) => value !== undefined),
    );
    const header = await updateRoute(routeId, { ...current, ...patch });
    if (!header.ok) return header;

    /* ---- park, delete, then renumber ------------------------------------ */
    const parking = existingRows.reduce((max, row) => Math.max(max, row.sequence_no), 0) + 1;
    const surviving = existingRows.filter((row) => !remove.includes(row.id));

    for (const [index, row] of surviving.entries()) {
      const { error } = await (supabase.from('transport_stops') as any)
        .update({ sequence_no: parking + index })
        .eq('id', row.id);
      if (error) return failed(error, { action: 'batchUpdateRouteStops' });
    }

    if (remove.length > 0) {
      const { error } = await supabase.from('transport_stops').delete().in('id', remove);
      if (error) return failed(error, { action: 'batchUpdateRouteStops' });
    }

    for (const [index, stop] of wanted.entries()) {
      const values: Record<string, unknown> = { name: stop.name, sequence_no: index + 1 };
      // Only the fields the caller actually sent. A screen that edits the order
      // and the names must not blank out times and fare slabs it never showed.
      if (stop.landmark !== undefined) values.landmark = stop.landmark || null;
      if (stop.pickup_time !== undefined) values.pickup_time = stop.pickup_time || null;
      if (stop.drop_time !== undefined) values.drop_time = stop.drop_time || null;
      if (stop.fee_type_id !== undefined) values.fee_type_id = stop.fee_type_id || null;
      if (stop.latitude !== undefined) values.latitude = stop.latitude ?? null;
      if (stop.longitude !== undefined) values.longitude = stop.longitude ?? null;
      if (stop.is_active !== undefined) values.is_active = stop.is_active;

      const { error } =
        stop.id && keptIds.has(stop.id)
          ? await (supabase.from('transport_stops') as any).update(values).eq('id', stop.id)
          : await (supabase.from('transport_stops') as any).insert({
              ...values,
              route_id: routeId,
              school_id: session.schoolId,
              is_active: values.is_active ?? true,
            });

      if (error) {
        /*
         * The list itself was checked for duplicates before any of this ran, so
         * a name clash HERE means the final list is fine and an intermediate
         * state was not — which happens exactly when two stops trade names. The
         * rows are written one at a time (PostgREST has no transaction), so the
         * first write lands while the second still holds the name it is giving
         * up. Nothing can order around a genuine two-way swap, so it is named
         * as what it is and the way out is spelled out.
         */
        if (isStopNameClash(error)) {
          return fail(
            `Two stops on this route are trading names, and they cannot both change at once. ` +
              `Give “${stop.name}” a temporary name, save, then rename it.`,
          );
        }
        return failed(error, { action: 'batchUpdateRouteStops' });
      }
    }

    for (const [index, row] of retire.entries()) {
      const { error } = await (supabase.from('transport_stops') as any)
        .update({ sequence_no: wanted.length + index + 1, is_active: false })
        .eq('id', row.id);
      if (error) return failed(error, { action: 'batchUpdateRouteStops' });
    }

    refresh(`/transport/routes/${routeId}`);
    return ok({ id: routeId, retired: retire.map((row) => row.name) });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'batchUpdateRouteStops' });
  }
}

/* -------------------------------------------------------------------------- */
/* Trips: the run the bus actually makes, morning and afternoon               */
/* -------------------------------------------------------------------------- */

/**
 * One trip on a route, as the trips screen hands it over.
 *
 * ── Why a route's crew is not enough ──────────────────────────────────────
 * A route is a line on a map; a trip is a bus going down it at a time of day.
 * The morning run and the afternoon run are routinely a different bus with a
 * different driver — the same vehicle does two schools' mornings — and the
 * stop the bus reaches at 07:20 on the way in is not the one it reaches first
 * on the way home. `transport_services` is where that lives, which is why the
 * times and the crew hang off the trip rather than off the route.
 */
export interface RouteTripInput {
  /** Absent until the trip has been saved once. */
  serviceId?: string | null;
  kind: 'pickup' | 'drop';
  name: string;
  applicableDays: string[];
  isActive: boolean;
  vehicleId: string | null;
  driverId: string | null;
  attendantId: string | null;
  /** One entry per stop on the route, in the order the trip makes them. */
  stops: { stopId: string; time: string | null }[];
}

const SHIFT_FOR_KIND = { pickup: 'morning', drop: 'afternoon' } as const;

/** The name a trip gets when nobody has named it — the trips screen's default too. */
const DEFAULT_TRIP_TITLE = { pickup: 'Pick-up trip', drop: 'Drop trip' } as const;

/** Monday to Saturday: the trips screen's default, and the column's. */
const DEFAULT_TRIP_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * Put a crew on a trip from today, keeping the one it replaces on the record.
 *
 * `transport_service_assignments` carries `effective_from`/`effective_to` so
 * "who was driving on the 14th" survives a substitution. A change therefore
 * closes the standing row today and opens a new one; asking for the crew that
 * is already there writes nothing, so saving twice does not split the history.
 *
 * Returns the database error, or null.
 */
async function setStandingCrew(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  serviceId: string,
  crew: { vehicleId: string | null; driverId: string | null; attendantId: string | null },
): Promise<{ message: string; code?: string } | null> {
  const { data: standing, error: readError } = await supabase
    .from('transport_service_assignments')
    .select('id, vehicle_id, driver_id, attendant_id')
    .eq('service_id', serviceId)
    .is('effective_to', null)
    .order('effective_from', { ascending: false })
    .limit(1);
  if (readError) return readError;

  const current = standing?.[0] ?? null;
  const wanted = {
    vehicle_id: crew.vehicleId || null,
    driver_id: crew.driverId || null,
    attendant_id: crew.attendantId || null,
  };
  const changed =
    current === null
      ? Object.values(wanted).some(Boolean)
      : current.vehicle_id !== wanted.vehicle_id ||
        current.driver_id !== wanted.driver_id ||
        current.attendant_id !== wanted.attendant_id;

  if (!changed) return null;

  const today = schoolToday();

  if (current) {
    const { error } = await (supabase.from('transport_service_assignments') as any)
      .update({ effective_to: today })
      .eq('id', current.id);
    if (error) return error;
  }

  if (Object.values(wanted).some(Boolean)) {
    const { error } = await (supabase.from('transport_service_assignments') as any).insert({
      ...wanted,
      school_id: schoolId,
      service_id: serviceId,
      effective_from: today,
    });
    if (error) return error;
  }

  return null;
}

/**
 * Save a trip: its identity, its crew, and its time at every stop.
 *
 * The crew is versioned rather than overwritten. `transport_service_assignments`
 * carries `effective_from`/`effective_to` precisely so "who was driving on the
 * 14th" survives a substitution — so a change closes the standing row today
 * and opens a new one, and reading the current crew means reading the row with
 * no end date.
 */
export async function saveRouteTrip(
  routeId: string,
  input: RouteTripInput,
): Promise<ActionResult<{ serviceId: string }>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    const name = input.name.trim();
    if (name.length < 2) return fail('Give the trip a name.');
    if (input.applicableDays.length === 0) {
      return fail('Pick at least one day — a trip that runs on no day never runs.');
    }

    const shift = SHIFT_FOR_KIND[input.kind];
    const values = {
      name,
      shift,
      applicable_days: input.applicableDays,
      is_active: input.isActive,
    };

    let serviceId = input.serviceId ?? null;

    if (serviceId) {
      const { error } = await (supabase.from('transport_services') as any)
        .update(values)
        .eq('id', serviceId);
      if (error) {
        return error.code === '23505'
          ? fail(`Another trip is already called "${name}".`)
          : failed(error, { action: 'saveRouteTrip' });
      }
    } else {
      /*
       * The year comes from the ROUTE, not from the shell — 0551.
       *
       * `fk_transport_services_route_year` refuses a service whose year differs
       * from its route's, so reading the shell here would turn "you opened last
       * year's route and added a trip" into a foreign-key refusal with nothing
       * on screen to explain it. A trip belongs to the run it is a trip of.
       */
      const { data: routeYear } = await supabase
        .from('transport_routes')
        .select('academic_session_id')
        .eq('id', routeId)
        .maybeSingle();

      const { data, error } = await (supabase.from('transport_services') as any)
        .insert({
          ...values,
          route_id: routeId,
          school_id: session.schoolId,
          academic_session_id: routeYear?.academic_session_id ?? null,
        })
        .select('id')
        .single();
      if (error) {
        return error.code === '23505'
          ? fail(`Another trip is already called "${name}".`)
          : failed(error, { action: 'saveRouteTrip' });
      }
      serviceId = data.id as string;
    }

    /* ---- the times, rewritten rather than reconciled ---------------------
     * `unique (service_id, sequence_no)` makes an in-place reorder a dance of
     * temporary numbers, and nothing points at a service stop, so clearing the
     * list and writing it back is both simpler and safe here — unlike a route
     * stop, which children's rides hang off.
     */
    const { error: clearError } = await supabase
      .from('transport_service_stops')
      .delete()
      .eq('service_id', serviceId);
    if (clearError) return failed(clearError, { action: 'saveRouteTrip' });

    const timed = input.stops.filter((stop) => stop.stopId);
    if (timed.length > 0) {
      const { error } = await (supabase.from('transport_service_stops') as any).insert(
        timed.map((stop, index) => ({
          school_id: session.schoolId,
          service_id: serviceId,
          stop_id: stop.stopId,
          sequence_no: index + 1,
          pickup_time: input.kind === 'pickup' ? stop.time || null : null,
          drop_time: input.kind === 'drop' ? stop.time || null : null,
        })),
      );
      if (error) return failed(error, { action: 'saveRouteTrip' });
    }

    /* ---- the crew, versioned ------------------------------------------- */
    const crewError = await setStandingCrew(supabase, session.schoolId, serviceId, {
      vehicleId: input.vehicleId,
      driverId: input.driverId,
      attendantId: input.attendantId,
    });
    if (crewError) return failed(crewError, { action: 'saveRouteTrip' });

    refresh(`/transport/routes/${routeId}`);
    revalidatePath(`/transport/routes/${routeId}/trips`);
    return ok({ serviceId: serviceId as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRouteTrip' });
  }
}

/**
 * One bus and crew for every trip a route runs — the yard list's shortcut.
 *
 * Most routes are one bus and one driver both ways, and making somebody open
 * the trips screen and save the same three dropdowns twice is the part they
 * skip. So this writes, in one go:
 *
 *   - the route row's own `vehicle_id`/`driver_id`/`attendant_id`, which the
 *     load view (seats free), the parent portal and the staff app read; and
 *   - the standing crew of each trip the route runs — both, or the one its
 *     direction allows — dated from today exactly as the trips screen does it.
 *
 * A trip that has not been set up yet is created with the trips screen's own
 * defaults (its name, Monday to Saturday, running), because the crew has to
 * hang off something. Its stop times are left for the trips screen.
 */
export async function assignRouteCrew(
  routeId: string,
  input: unknown,
): Promise<ActionResult<{ trips: number }>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = routeCrewSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);
    const crew = parsed.data;

    const supabase = await createClient();

    const { data: route } = await supabase
      .from('transport_routes')
      .select('id, name, direction, academic_session_id')
      .eq('id', routeId)
      .maybeSingle();
    if (!route) return fail('That route no longer exists. It may have been deleted elsewhere.');

    /* ---- the route row: what parents and the seat count read ----------- */
    const { data: updated, error: routeError } = await supabase
      .from('transport_routes')
      .update({
        vehicle_id: crew.vehicleId,
        driver_id: crew.driverId,
        attendant_id: crew.attendantId,
      })
      .eq('id', routeId)
      .select('id');
    if (routeError) return failed(routeError, { action: 'assignRouteCrew' });
    // RLS refuses an update by matching nothing, not by erroring.
    if (!updated?.length) return fail('You cannot change this route’s bus and crew.');

    /* ---- each trip the route runs ------------------------------------- */
    const kinds: ('pickup' | 'drop')[] =
      route.direction === 'pickup'
        ? ['pickup']
        : route.direction === 'drop'
          ? ['drop']
          : ['pickup', 'drop'];

    const { data: services, error: servicesError } = await supabase
      .from('transport_services')
      .select('id, shift')
      .eq('route_id', routeId);
    if (servicesError) return failed(servicesError, { action: 'assignRouteCrew' });

    let trips = 0;
    for (const kind of kinds) {
      const shift = SHIFT_FOR_KIND[kind];
      const serviceIds = (services ?? [])
        .filter((row) => row.shift === shift)
        .map((row) => row.id);

      if (serviceIds.length === 0) {
        const created = await createDefaultTrip(supabase, {
          schoolId: session.schoolId,
          routeId,
          routeName: route.name,
          yearId: route.academic_session_id,
          kind,
        });
        if ('error' in created) {
          return fail(
            `The route now shows this bus and crew, but the ${DEFAULT_TRIP_TITLE[kind].toLowerCase()} could not be set up (${describeError(created.error)}). Set it on the route’s Trips & timings screen.`,
          );
        }
        serviceIds.push(created.id);
      }

      for (const serviceId of serviceIds) {
        const error = await setStandingCrew(supabase, session.schoolId, serviceId, crew);
        if (error) {
          return fail(
            `The route now shows this bus and crew, but the ${DEFAULT_TRIP_TITLE[kind].toLowerCase()} was not updated (${describeError(error)}). Set it on the route’s Trips & timings screen.`,
          );
        }
        trips += 1;
      }
    }

    refresh(`/transport/routes/${routeId}`);
    revalidatePath(`/transport/routes/${routeId}/trips`);
    return ok({ trips });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignRouteCrew' });
  }
}

/**
 * A trip with the trips screen's defaults, for a route that has none yet.
 *
 * Trip names are unique within a school's year, and two routes can share a
 * name, so a clash on the plain "North Campus — Pick-up trip" is retried with
 * the route's id on the end rather than refused: the person asked for a bus on
 * a route, not to name a trip, and can rename it on the trips screen.
 */
async function createDefaultTrip(
  supabase: Awaited<ReturnType<typeof createClient>>,
  trip: {
    schoolId: string;
    routeId: string;
    routeName: string;
    yearId: string | null;
    kind: 'pickup' | 'drop';
  },
): Promise<{ id: string } | { error: { message: string; code?: string } }> {
  const base = `${trip.routeName} — ${DEFAULT_TRIP_TITLE[trip.kind]}`;
  const names = [base, `${base} (${trip.routeId.slice(0, 8)})`];

  let lastError: { message: string; code?: string } = { message: 'not attempted' };
  for (const name of names) {
    const { data, error } = await supabase
      .from('transport_services')
      .insert({
        name,
        shift: SHIFT_FOR_KIND[trip.kind],
        applicable_days: DEFAULT_TRIP_DAYS,
        is_active: true,
        route_id: trip.routeId,
        school_id: trip.schoolId,
        // From the route, not the shell — fk_transport_services_route_year.
        academic_session_id: trip.yearId,
      })
      .select('id')
      .single();
    if (!error) return { id: data.id as string };
    lastError = error;
    if (error.code !== '23505') break;
  }
  return { error: lastError };
}

/**
 * The route list's "Edit details": its name, number, direction and whether it
 * runs, and nothing else.
 *
 * Merged onto the row rather than sent alone. `updateRoute` writes the whole
 * schema, and every field it is not handed (the bus, the driver, the attendant,
 * the notes, the distance) reads as empty and is written as null. The dialog
 * shows none of those, so it must not be the thing that clears them.
 */
export async function updateRouteDetails(
  routeId: string,
  details: { name: string; code: string | null; direction: 'pickup' | 'drop' | 'both'; is_active: boolean },
): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { data: current } = await supabase
      .from('transport_routes')
      .select('code, direction, is_active, vehicle_id, driver_id, attendant_id, notes, total_distance_km')
      .eq('id', routeId)
      .maybeSingle();

    if (!current) return fail('That route no longer exists. It may have been deleted elsewhere.');

    return await updateRoute(routeId, { ...current, ...details });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateRouteDetails' });
  }
}

/**
 * Delete a route, or refuse and say why.
 *
 * `transport_stops` cascades from the route and `transport_assignments`
 * cascades from the stop, so a plain delete of a route that has ever carried
 * anybody takes every ride ever recorded on it — silently, and including the
 * ended ones a fee dispute is settled with. A route that has carried children
 * is retired instead: it stops appearing on new work and keeps its history.
 */
export async function removeRoute(routeId: string): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { data: stops } = await supabase
      .from('transport_stops')
      .select('id')
      .eq('route_id', routeId);

    const stopIds = (stops ?? []).map((row) => row.id);

    if (stopIds.length > 0) {
      const { count } = await supabase
        .from('transport_assignments')
        .select('id', { count: 'exact', head: true })
        .in('stop_id', stopIds);

      if ((count ?? 0) > 0) {
        return fail(
          `${count} ride${count === 1 ? '' : 's'} on record started from this route, and deleting it would take ${count === 1 ? 'that record' : 'those records'} too. Mark the route as not running instead.`,
        );
      }
    }

    return await deleteRouteRow(routeId);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'stopIds' });
  }
}

/**
 * Read transport fee settings for the current school session.
 */
export async function getTransportFeeSettings(): Promise<ActionResult<TransportFeeSettingsData>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const transportSettings = featuresObj.transport_fee_settings;

    if (!transportSettings) {
      return ok(DEFAULT_TRANSPORT_FEE_SETTINGS);
    }

    return ok({
      ...DEFAULT_TRANSPORT_FEE_SETTINGS,
      ...transportSettings,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}

/**
 * Save transport fee settings for the current school session.
 */
/**
 * `class_schedule_mappings`, keyed by class ID and nothing else.
 *
 * ── The shape this repairs ─────────────────────────────────────────────────
 * The settings screen used to write every class mapping TWICE — once under the
 * class id and once under its name — so that any reader keying either way would
 * find it. Both readers take the id first and fall back to the name, so the
 * second copy was never needed; what it produced was two records of one
 * decision, free to drift. Rename a class and the name-keyed half is orphaned,
 * still holding the mapping as it was, still reachable by a reader that misses
 * the id.
 *
 * Normalised on the way IN rather than only in the screen that writes it: the
 * blob is a free-form JSON column that several paths have touched over time,
 * and a stale key left in it is invisible until the day it wins.
 *
 * A name key is folded onto the class it names, and loses to an id key that is
 * already there — the id is the record the screen has been writing, and the
 * name is the copy that may be out of date. A name matching no live class is
 * dropped: it is a class that has been renamed or removed, and keeping it means
 * keeping a mapping nothing can reach.
 */
async function normaliseScheduleMappings(
  schoolId: string,
  mappings: Record<string, Record<string, string[]>> | undefined,
): Promise<Record<string, Record<string, string[]>>> {
  if (!mappings || Object.keys(mappings).length === 0) return {};

  const supabase = await createClient();
  const { data: classes } = await supabase
    .from('classes')
    .select('id, name')
    .eq('school_id', schoolId);

  const idOf = new Map((classes ?? []).map((row) => [row.name, row.id]));
  const isClassId = new Set((classes ?? []).map((row) => row.id));

  const out: Record<string, Record<string, string[]>> = {};

  // Ids first, so a name key can never overwrite the record the screen writes.
  for (const [key, bySchedule] of Object.entries(mappings)) {
    if (isClassId.has(key)) out[key] = bySchedule;
  }

  for (const [key, bySchedule] of Object.entries(mappings)) {
    if (isClassId.has(key)) continue;
    const id = idOf.get(key);
    if (id && !out[id]) out[id] = bySchedule;
  }

  return out;
}

export async function saveTransportFeeSettings(
  input: TransportFeeSettingsData
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    // Fetch existing settings
    const { data: existingRow } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const currentFeatures = (existingRow?.features as Record<string, any>) || {};
    const updatedFeatures = {
      ...currentFeatures,
      transport_fee_settings: {
        ...input,
        class_schedule_mappings: await normaliseScheduleMappings(
          session.schoolId,
          input.class_schedule_mappings,
        ),
      },
    };

    const { error } = await supabase.from('school_settings').upsert(
      {
        school_id: session.schoolId,
        features: updatedFeatures as any,
      },
      { onConflict: 'school_id' }
    );

    if (error) {
      return failed(error, { action: 'currentFeatures' });
    }

    refresh('/transport/fees');
    refresh('/transport/fees/settings');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'currentFeatures' });
  }
}

/**
 * Fetch the central Fee Schedule from the database for Transport Fee.
 * Single source of truth: Settings -> Fees -> Fee Schedule
 */
export async function getCentralTransportFeeSchedule(
  routeId: string
): Promise<ActionResult<CentralFeeScheduleData>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();

    // 1. Fetch central fee schedules
    const { data: schedules } = await supabase
      .from('fee_schedules')
      .select('id, name, is_active, academic_session_id')
      .eq('school_id', session.schoolId)
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    // Look for a schedule with 'transport' in the name, or grab the first schedule
    const transportSchedule = (schedules || []).find((s) =>
      s.name.toLowerCase().includes('transport')
    ) || (schedules && schedules.length > 0 ? schedules[0] : null);

    if (transportSchedule) {
      const { data: installmentRows } = await supabase
        .from('fee_schedule_installments')
        .select('*')
        .eq('schedule_id', transportSchedule.id)
        .order('seq', { ascending: true });

      const totalFee = 24000;
      const instCount = installmentRows?.length || 3;
      const defaultAmounts = [9600, 7200, 7200];

      const installments = (installmentRows || []).map((inst, idx) => {
        const amt = defaultAmounts[idx] || Math.round(totalFee / instCount);
        const pct = Math.round((amt / totalFee) * 100);
        return {
          id: inst.id,
          seq: inst.seq,
          name: inst.name,
          dueDate: inst.due_start_date || '2026-06-15',
          amount: amt,
          percentage: pct,
        };
      });

      return ok({
        scheduleId: transportSchedule.id,
        scheduleName: transportSchedule.name,
        academicYear: '2026-2027',
        totalFee,
        installmentCount: installments.length > 0 ? installments.length : 3,
        status: 'active',
        installments: installments.length > 0 ? installments : [
          { id: '1', seq: 1, name: 'Instalment 1', dueDate: '2026-06-15', amount: 9600, percentage: 40 },
          { id: '2', seq: 2, name: 'Instalment 2', dueDate: '2026-09-15', amount: 7200, percentage: 30 },
          { id: '3', seq: 3, name: 'Instalment 3', dueDate: '2026-12-15', amount: 7200, percentage: 30 },
        ],
      });
    }

    // Default fallback schedule
    return ok({
      scheduleId: null,
      scheduleName: 'Transport Fee Schedule – 2026-27',
      academicYear: '2026-2027',
      totalFee: 24000,
      installmentCount: 3,
      status: 'active',
      installments: [
        { id: '1', seq: 1, name: 'Instalment 1', dueDate: '2026-06-15', amount: 9600, percentage: 40 },
        { id: '2', seq: 2, name: 'Instalment 2', dueDate: '2026-09-15', amount: 7200, percentage: 30 },
        { id: '3', seq: 3, name: 'Instalment 3', dueDate: '2026-12-15', amount: 7200, percentage: 30 },
      ],
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'installments' });
  }
}

/**
 * Fetch classes, fee schedules, installments, and saved class-installment mappings
 * for the Transport Fee Settings INSTALMENTS matrix table.
 *
 * ── Only what Fees → Fee Schedules actually holds ─────────────────────────
 * Transport is billed in the school's own instalments and nowhere else, so
 * this returns exactly those: the schedules of the year on screen, with the
 * instalments they really have. It used to make up whatever was missing — a
 * class list (Nursery … Grade 8), five sample schedules ("Vision bitz", "AD",
 * "OP", "Sk", "Transport Schedule") and "Instalment 1–3" on any schedule that
 * had none. A school with no instalments yet could map and price transport
 * against those, and the fee card then billed each fare as one undated line no
 * instalment named. Now an empty answer is an empty answer, and the settings
 * screen says what to create: "No active fee schedule exists yet", or "<plan>
 * has no instalments yet".
 */
export async function getFeeSchedulesMatrixData(): Promise<ActionResult<MatrixDataResult>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();
    const yearId = (await getAcademicYear()).selected?.id ?? null;

    /*
     * 1. Fetch classes — of the year on screen.
     *
     * `classes` is one row per class per academic year, so the unfiltered read
     * this used to do put every year's classes on the pricing grid's axis: a
     * school with two years priced "Grade 1" twice and could not tell the
     * columns apart. The fare grid has to stand on the same year as the routes
     * it prices (0551).
     */
    const { data: classRows } = await inStudentYear(
      supabase.from('classes').select('id, name').eq('school_id', session.schoolId),
      yearId,
    )
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true });

    const classes: ClassItem[] = (classRows ?? []).map((c) => ({ id: c.id, name: c.name }));

    /*
     * 2. Fetch fee schedules — of the same year.
     *
     * Unfiltered, last year's plan sat beside this year's, and its instalments
     * could be ticked for this year's classes: a fare due in a quarter that
     * closed twelve months ago.
     */
    let scheduleQuery = supabase
      .from('fee_schedules')
      .select('id, name, is_active')
      .eq('school_id', session.schoolId)
      .eq('is_active', true);
    if (yearId) scheduleQuery = scheduleQuery.eq('academic_session_id', yearId);
    const { data: scheduleRows } = await scheduleQuery.order('created_at', { ascending: true });

    // 3. Fetch installments for each schedule
    const scheduleIds = (scheduleRows || []).map((s) => s.id);
    let installmentRows: any[] = [];
    let scheduleClassRows: any[] = [];

    if (scheduleIds.length > 0) {
      const { data: instData } = await supabase
        .from('fee_schedule_installments')
        .select('*')
        .in('schedule_id', scheduleIds)
        .order('seq', { ascending: true });
      installmentRows = instData || [];

      const { data: classMapData } = await supabase
        .from('fee_schedule_classes')
        .select('schedule_id, class_id')
        .in('schedule_id', scheduleIds);
      scheduleClassRows = classMapData || [];
    }

    const schedules: FeeScheduleDetail[] = (scheduleRows || []).map((s) => {
      const mappedClassIds = scheduleClassRows
        .filter((c) => c.schedule_id === s.id)
        .map((c) => c.class_id);

      return {
        id: s.id,
        name: s.name,
        mappedClassIds: mappedClassIds.length > 0 ? mappedClassIds : undefined,
        // Exactly the instalments the schedule has — none is none.
        installments: installmentRows
          .filter((i) => i.schedule_id === s.id)
          .map((i) => ({
            id: i.id,
            scheduleId: i.schedule_id,
            seq: i.seq,
            name: i.name,
            dueStartDate: i.due_start_date,
            dueEndDate: i.due_end_date,
          })),
      };
    });

    // 4. Fetch saved mappings from school_settings
    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const transportSettings = featuresObj.transport_fee_settings || {};
    const savedMappings = transportSettings.class_schedule_mappings || {};
    const allStopPricing = featuresObj.stop_installment_pricing || {};

    return ok({
      classes,
      schedules,
      savedMappings,
      allStopPricing,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}





/**
 * Save a stop.
 *
 * Two stops sharing a place in the run is the mistake a person makes while
 * typing a route in, and `23505` on an index name is not something they can act
 * on. The message names the number that clashed and marks the field.
 */
export async function saveStop(
  input: unknown,
  stopId?: string,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = stopSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { route_id, ...values } = parsed.data;
    values.name = tidyStopName(values.name);

    /*
     * Two different 23505s can come back from this table now — the old
     * `(route_id, sequence_no)` and 0292's stop-name index — and the message
     * that used to be shown for every one of them named the sequence number.
     * Telling somebody their stop number is taken when what clashed was the
     * NAME sends them to edit the wrong field.
     */
    const clash = (error: { code?: string; message?: string }) =>
      isStopNameClash(error)
        ? fail(duplicateStopNameMessage(values.name), { name: ['Already on this route'] })
        : fail(`Another stop on this route is already number ${parsed.data.sequence_no}.`, {
            sequence_no: ['Already used on this route'],
          });

    /*
     * Asked before it is written, so the answer is a sentence naming the stop
     * rather than a constraint. The index is still what makes it true — this
     * is the courtesy, not the guarantee. Only ACTIVE stops are looked at, for
     * the reason 0292 gives: a retired stop is off the run.
     */
    const { data: siblings } = await supabase
      .from('transport_stops')
      .select('id, name')
      .eq('route_id', route_id)
      .eq('is_active', true);

    const wanted = stopNameKey(values.name);
    const taken = (siblings ?? []).find(
      (row) => row.id !== stopId && stopNameKey(row.name) === wanted,
    );
    if (taken) {
      return fail(duplicateStopNameMessage(taken.name), { name: ['Already on this route'] });
    }

    if (stopId) {
      const { error } = await (supabase.from('transport_stops') as any).update(values).eq('id', stopId);
      if (error) return error.code === '23505' ? clash(error) : failed(error, { action: 'taken' });
      refresh(`/transport/routes/${route_id}`);
      return ok({ id: stopId });
    }

    const { data, error } = await (supabase.from('transport_stops') as any)
      .insert({ ...values, route_id, school_id: session.schoolId })
      .select('id')
      .single();

    if (error) return error.code === '23505' ? clash(error) : failed(error, { action: 'taken' });
    refresh(`/transport/routes/${route_id}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'taken' });
  }
}

/**
 * Remove a stop.
 *
 * Deleting it cascades to the children riding from it, which is a much bigger
 * act than the button suggests. So they are counted first and named as the
 * reason, rather than being removed quietly.
 */
export async function deleteStop(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { data: stop } = await supabase
      .from('transport_stops')
      .select('route_id, is_active')
      .eq('id', id)
      .maybeSingle();

    const { count } = await supabase
      .from('transport_assignments')
      .select('id', { count: 'exact', head: true })
      .eq('stop_id', id)
      .is('ends_on', null);

    if ((count ?? 0) > 0) {
      return fail(
        `${count} child${count === 1 ? '' : 'ren'} still ride${count === 1 ? 's' : ''} from this stop. Move them first.`,
      );
    }

    /*
     * The minimum, checked on the way out as well as the way in.
     *
     * Enforcing it only where a whole list is saved would leave this button as
     * the way around it: delete stops one at a time and the route ends up with
     * one, which is the state the rule exists to prevent. Retiring a stop is
     * the same act by another name, so an inactive stop is not counted.
     */
    if (stop?.route_id && stop.is_active) {
      const { count: active } = await supabase
        .from('transport_stops')
        .select('id', { count: 'exact', head: true })
        .eq('route_id', stop.route_id)
        .eq('is_active', true);

      if ((active ?? 0) <= MIN_STOPS_PER_ROUTE) {
        return fail(
          `A route needs at least ${MIN_STOPS_PER_ROUTE} stops, and this one has ${active}. ` +
            `Add another stop before removing this one, or delete the whole route.`,
        );
      }
    }

    const { error } = await supabase.from('transport_stops').delete().eq('id', id);
    if (error) return failed(error, { action: 'deleteStop' });

    refresh(stop?.route_id ? `/transport/routes/${stop.route_id}` : undefined);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteStop' });
  }
}

export async function assignRider(input: unknown): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = assignmentSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('transport_assignments')
      .insert({ ...parsed.data, school_id: session.schoolId, created_by: session.userId })
      .select('id')
      .single();

    if (error) {
      // The partial unique index on live assignments: a child cannot be picked
      // up from two stops on the same morning.
      if (error.code === '23505') {
        return fail(
          'This child already rides in that direction. End the current assignment before starting another.',
        );
      }
      return failed(error, { action: 'assignRider' });
    }

    /**
     * The family is told where their child will be picked up.
     *
     * The stop and the route are read back through the stop rather than taken
     * from the form, which carries an id and nothing a parent could read. A
     * message naming a uuid is worse than no message.
     */
    {
      const { data: stop } = await supabase
        .from('transport_stops')
        .select('name, transport_routes(name)')
        .eq('id', parsed.data.stop_id)
        .maybeSingle();

      const route = stop?.transport_routes as unknown as { name: string } | null;

      notifyAlert('transport.route_assigned', {
        studentIds: [parsed.data.student_id],
        entity: { type: 'transport_assignments', id: data.id },
        link: `/transport/assign/${parsed.data.student_id}`,
        vars: {
          route_name: route?.name ?? '',
          stop_name: stop?.name ?? '',
          from_date: parsed.data.starts_on,
        },
      });
    }

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignRider' });
  }
}

/**
 * End a ride.
 *
 * Deliberately not a delete. A child who rode from July to December rode, and
 * the record of it is what settles a fee dispute in March.
 */
export async function endRide(input: unknown): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const parsed = endAssignmentSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { error } = await supabase
      .from('transport_assignments')
      .update({ ends_on: parsed.data.ends_on })
      .eq('id', parsed.data.id);

    if (error) return failed(error, { action: 'endRide' });
    refresh();
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'endRide' });
  }
}

/*
 * `bulkAssignTransportService` used to live here.
 *
 * It took a list of admission numbers and typed stop NAMES, inserted one row
 * per match and reported the rest as failures — which meant two spellings of a
 * stop were two different stops, a child who already rode was an error rather
 * than a change, and one duplicate took the whole batch down with a 23505. It
 * has been replaced by `features/transport/assign-bulk-actions`, where every
 * value is chosen from a list built out of this school's own configuration,
 * every row is previewed with its fare before anything is written, and the
 * upload is archived so a seat can be traced back to the sheet it came from.
 */

const slabs = createCrudActions({
  table: 'transport_fee_slabs',
  page: 'transport',
  schema: slabSchema,
  revalidate: ['/transport/fees'],
  label: 'transport fee slab',
});
export const createSlab = slabs.create;
export const updateSlab = slabs.update;
export const deleteSlab = slabs.remove;

const fuelLogs = createCrudActions({
  table: 'transport_fuel_logs',
  page: 'transport',
  schema: fuelLogSchema,
  revalidate: ['/transport/fuel-log'],
  label: 'fuel log',
});
export const createFuelLog = fuelLogs.create;
export const updateFuelLog = fuelLogs.update;
export const deleteFuelLog = fuelLogs.remove;

/**
 * A short-lived link to a fuel bill.
 *
 * Same reasoning as `transportDocumentLink`: `transport-docs` is private, so
 * the row stores the object path and the link is minted per view. Reading the
 * row back through the session's client is what keeps one school's bill out of
 * another's hands — the id alone proves nothing, the RLS policy on the select
 * does.
 */
export async function fuelReceiptLink(
  logId: string,
  disposition: 'view' | 'download' = 'view',
): Promise<ActionResult<{ url: string }>> {
  try {
    await requirePage('transport', 'view');
    const supabase = await createClient();

    const { data: log, error } = await supabase
      .from('transport_fuel_logs')
      .select('receipt_url, bill_no')
      .eq('id', logId)
      .maybeSingle();

    if (error) return failed(error, { action: 'fuelReceiptLink' });
    if (!log) return fail('That fuel log could not be found.');
    if (!log.receipt_url) return fail('No receipt has been attached to this entry yet.');

    const { data: signed, error: signError } = await supabase.storage
      .from('transport-docs')
      .createSignedUrl(
        log.receipt_url,
        300,
        disposition === 'download'
          ? { download: `fuel-bill-${log.bill_no || logId.slice(0, 8)}` }
          : undefined,
      );

    if (signError || !signed?.signedUrl) {
      return fail(signError ? signError.message : 'Could not create a link to that receipt.');
    }

    return ok({ url: signed.signedUrl });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'fuelReceiptLink' });
  }
}

const serviceLogs = createCrudActions({
  table: 'transport_service_logs',
  page: 'transport',
  schema: serviceLogSchema,
  revalidate: ['/transport/logs'],
  label: 'service log',
});
export const createServiceLog = serviceLogs.create;
export const updateServiceLog = serviceLogs.update;
export const deleteServiceLog = serviceLogs.remove;

/**
 * A short-lived link to a workshop invoice.
 *
 * `document_url` on a service log is a misnomer inherited from 0185: what the
 * column holds is the OBJECT PATH inside the private `transport-docs` bucket,
 * never a URL. The list used to render it straight into an `href`, which gave
 * every attachment a link to a path that resolves to nothing — this mints the
 * signed URL per click instead, the same way the fuel bill and the compliance
 * scan already do.
 */
export async function serviceDocumentLink(
  logId: string,
  disposition: 'view' | 'download' = 'view',
): Promise<ActionResult<{ url: string }>> {
  try {
    await requirePage('transport', 'view');
    const supabase = await createClient();

    const { data: log, error } = await supabase
      .from('transport_service_logs')
      .select('document_url, log_no')
      .eq('id', logId)
      .maybeSingle();

    if (error) return failed(error, { action: 'serviceDocumentLink' });
    if (!log) return fail('That service log could not be found.');
    if (!log.document_url) return fail('No document has been attached to this entry yet.');

    const { data: signed, error: signError } = await supabase.storage
      .from('transport-docs')
      .createSignedUrl(
        log.document_url,
        300,
        disposition === 'download'
          ? { download: `service-${log.log_no || logId.slice(0, 8)}` }
          : undefined,
      );

    if (signError || !signed?.signedUrl) {
      return fail(signError ? signError.message : 'Could not create a link to that document.');
    }

    return ok({ url: signed.signedUrl });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'serviceDocumentLink' });
  }
}

/**
 * Save pricing slab for a transport stop, creating optional fee type head if not present.
 */
export async function saveStopPricing(
  stopId: string,
  amount: number,
  effectiveFrom: string,
  installmentType: 'monthly' | 'term' | 'annual'
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    // 1. Fetch stop details
    const { data: stop, error: stopErr } = await supabase
      .from('transport_stops')
      .select('id, name, fee_type_id')
      .eq('id', stopId)
      .single();

    if (stopErr || !stop) {
      return fail(stopErr?.message || 'Stop not found');
    }

    let feeTypeId = stop.fee_type_id;

    // 2. Create fee type if missing
    if (!feeTypeId) {
      // Check if one already exists
      const stopHeadYearId = (await getAcademicYear()).selected?.id ?? null;

      const { data: existing } = await inFeeYear(
        supabase
          .from('fee_types')
          .select('id')
          .eq('school_id', session.schoolId)
          .eq('name', `Stop Fee - ${stop.name}`)
          .eq('nature', 'optional'),
        stopHeadYearId,
      ).maybeSingle();

      if (existing) {
        feeTypeId = existing.id;
      } else {
        const { data: newFee, error: feeErr } = await supabase
          .from('fee_types')
          .insert({
            school_id: session.schoolId,
            academic_session_id: stopHeadYearId,
            name: `Stop Fee - ${stop.name}`,
            label: stop.name,
            nature: 'optional',
            is_active: true,
          })
          .select('id')
          .single();

        if (feeErr || !newFee) {
          return fail(feeErr?.message || 'Failed to create fee type head');
        }
        feeTypeId = newFee.id;
      }

      // Update stop fee_type_id association
      const { error: assocErr } = await supabase
        .from('transport_stops')
        .update({ fee_type_id: feeTypeId })
        .eq('id', stopId);

      if (assocErr) {
        return fail(assocErr.message || 'Failed to link fee head to stop');
      }
    }

    /*
     * 3. Save amount in transport_fee_slabs — for THIS year.
     *
     * 0182 gave this table `academic_year_id` and nothing ever wrote to it, so
     * one head carried one fare for the life of the school and this lookup was
     * a `maybeSingle()` over a set that could only ever hold one row. 0551
     * backfilled the column; from here a fare is a fare for a year, and the
     * same head can be priced differently next year without rewriting this one.
     *
     * `maybeSingle()` is now load-bearing rather than lucky: without the year
     * in the filter it would start throwing the moment a second year's fare
     * existed, which is a screen that breaks on the day a school rolls over.
     */
    const slabYearId = (await getAcademicYear()).selected?.id ?? null;

    const { data: existingSlab } = await inSlabYear(
      supabase
        .from('transport_fee_slabs')
        .select('id')
        .eq('school_id', session.schoolId)
        .eq('fee_type_id', feeTypeId),
      slabYearId,
    ).maybeSingle();

    if (existingSlab) {
      const { error: slabErr } = await supabase
        .from('transport_fee_slabs')
        .update({
          amount,
          effective_from: effectiveFrom,
          installment_type: installmentType,
        })
        .eq('id', existingSlab.id);

      if (slabErr) return fail(slabErr.message);
    } else {
      const { error: slabErr } = await supabase
        .from('transport_fee_slabs')
        .insert({
          school_id: session.schoolId,
          academic_year_id: slabYearId,
          fee_type_id: feeTypeId,
          amount,
          effective_from: effectiveFrom,
          installment_type: installmentType,
        });

      if (slabErr) return fail(slabErr.message);
    }

    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveStopPricing' });
  }
}

/**
 * Save a compliance certificate — the number, the two dates, the notice the
 * renewal wants, and the scan.
 *
 * `status` is still written because 0182 declared the column not-null, but it
 * is a cache and nothing reads it: the screens and the dashboard both compute
 * the band from `expiry_date` against today, since a stored band is wrong from
 * the morning a certificate lapses until something happens to touch the row.
 *
 * A replaced file does NOT delete the one it replaces. A school asked for last
 * year's cover note after an accident still has it in the bucket; what it
 * costs is a few hundred kilobytes.
 */
export async function saveComplianceDocument(
  ownerId: string,
  ownerType: 'vehicle' | 'driver',
  input: unknown,
  docId?: string,
): Promise<ActionResult<{ id: string }>> {
  const parsed = complianceDocumentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();
    const values = parsed.data;

    // The cache, computed the same way `documentHealth` does on the client so
    // the two never disagree on the day a row is written.
    const today = new Date();
    const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const [ey, em, ed] = values.expiry_date.split('-').map(Number);
    const expiry = new Date(ey, em - 1, ed).getTime();
    const daysLeft = Math.round((expiry - midnight) / 86_400_000);
    const status: 'valid' | 'expiring_soon' | 'expired' =
      daysLeft < 0 ? 'expired' : daysLeft <= values.reminder_days ? 'expiring_soon' : 'valid';

    const payload = {
      school_id: session.schoolId,
      owner_id: ownerId,
      owner_type: ownerType,
      document_type: values.document_type,
      document_number: values.document_number,
      issue_date: values.issue_date,
      expiry_date: values.expiry_date,
      reminder_days: values.reminder_days,
      notes: values.notes,
      status,
      // Only overwrite the file columns when this save carried a file. An edit
      // that only moved the expiry date must not blank the scan already on file.
      ...(values.file_path
        ? {
            file_path: values.file_path,
            file_name: values.file_name,
            file_size: values.file_size,
            file_mime: values.file_mime,
          }
        : {}),
    };

    if (docId) {
      const { error } = await (supabase.from('transport_compliance_documents') as any)
        .update(payload)
        .eq('id', docId);

      if (error) return failed(error, { action: 'saveComplianceDocument' });
      refresh(`/transport/vehicles/${ownerId}`);
      return ok({ id: docId });
    }

    const { data, error } = await (supabase.from('transport_compliance_documents') as any)
      .insert(payload)
      .select('id')
      .single();

    if (error || !data) {
      // 0182 allows one document of each type per owner. The constraint name is
      // not a sentence; this is.
      if (error?.code === '23505') {
        return fail(
          'That document type is already on file for this vehicle. Edit the existing row to record a renewal.',
        );
      }
      return fail(error ? describeError(error) : 'Failed to add document');
    }

    refresh(`/transport/vehicles/${ownerId}`);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveComplianceDocument' });
  }
}

/**
 * Delete a compliance document, and the scan attached to it.
 *
 * The object is removed on a best effort: a row left behind pointing at a file
 * nobody can fetch is worse than an orphaned object nobody can find, so a
 * storage failure does not abort the delete.
 */
export async function deleteComplianceDocument(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { data: doc } = await (supabase.from('transport_compliance_documents') as any)
      .select('file_path, owner_id')
      .eq('id', id)
      .maybeSingle();

    const { error } = await (supabase.from('transport_compliance_documents') as any)
      .delete()
      .eq('id', id);

    if (error) return failed(error, { action: 'deleteComplianceDocument' });

    if (doc?.file_path) {
      await supabase.storage.from('transport-docs').remove([doc.file_path]);
    }

    refresh(doc?.owner_id ? `/transport/vehicles/${doc.owner_id}` : undefined);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteComplianceDocument' });
  }
}

/**
 * A short-lived link to a compliance scan.
 *
 * The bucket is private (0289), so a URL is minted per view rather than stored
 * on the row — a stored link would either never expire or rot. The object
 * policy still decides whether this session may have it; this only asks.
 */
export async function transportDocumentLink(
  docId: string,
  disposition: 'view' | 'download' = 'view',
): Promise<ActionResult<{ url: string; fileName: string | null }>> {
  try {
    await requirePage('transport', 'view');
    const supabase = await createClient();

    const { data: doc, error } = await (supabase.from('transport_compliance_documents') as any)
      .select('file_path, file_name')
      .eq('id', docId)
      .maybeSingle();

    if (error) return failed(error, { action: 'transportDocumentLink' });
    if (!doc) return fail('That document could not be found.');
    if (!doc.file_path) return fail('No file has been attached to this document yet.');

    const { data: signed, error: signError } = await supabase.storage
      .from('transport-docs')
      .createSignedUrl(
        doc.file_path,
        300,
        disposition === 'download' ? { download: doc.file_name ?? true } : undefined,
      );

    if (signError || !signed?.signedUrl) {
      return fail(signError ? signError.message : 'Could not create a link to that file.');
    }

    return ok({ url: signed.signedUrl, fileName: doc.file_name ?? null });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'transportDocumentLink' });
  }
}

/**
 * Save the uploaded vehicle photo. Takes the storage PATH, not a URL — the
 * bucket is private, so the page signs the path when it renders.
 */
export async function setVehicleImage(
  vehicleId: string,
  imagePath: string,
): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { error } = await (supabase as any)
      .from('transport_vehicles')
      .update({ image_url: imagePath })
      .eq('id', vehicleId);

    if (error) return failed(error, { action: 'setVehicleImage' });
    refresh(`/transport/vehicles/${vehicleId}`);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setVehicleImage' });
  }
}

/**
 * Check if a vehicle or driver has any expired compliance documents.
 * Used to warn or block operations when certificates are expired.
 */
export async function checkExpiredComplianceDocs(
  ownerType: 'vehicle' | 'driver',
  ownerId: string,
): Promise<{ hasExpired: boolean; expiredTypes: string[] }> {
  try {
    const supabase = await createClient();
    const todayStr = schoolToday();
    const { data } = await (supabase.from('transport_compliance_documents') as any)
      .select('document_type, expiry_date')
      .eq('owner_type', ownerType)
      .eq('owner_id', ownerId)
      .lt('expiry_date', todayStr);

    if (data && data.length > 0) {
      return {
        hasExpired: true,
        expiredTypes: data.map((d: any) => d.document_type),
      };
    }
    return { hasExpired: false, expiredTypes: [] };
  } catch {
    return { hasExpired: false, expiredTypes: [] };
  }
}

/**
 * Fetch saved class-wise installment pricing for a specific transport stop
 */
export async function getStopClassInstallmentPricing(
  stopId: string
): Promise<ActionResult<Record<string, Record<string, number>>>> {
  try {
    const session = await requirePage('transport');
    const supabase = await createClient();

    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const stopPricingObj = featuresObj.stop_installment_pricing || {};
    const savedForStop = stopPricingObj[stopId] || {};

    return ok(savedForStop);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}

/**
 * Save class-wise installment pricing amounts for a transport stop
 */
export async function saveStopClassInstallmentPricing(
  stopId: string,
  amounts: Record<string, Record<string, number>>
): Promise<ActionResult<null>> {
  try {
    // 'edit', not merely 'transport': this writes prices. A read grant opened
    // the screen; it does not get to change what a family is charged.
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    /*
     * A price a family has already paid is closed — see `fee-pricing-lock`.
     * Checked before the read-merge-write below so nothing is half-applied,
     * and only the changed cells are judged: re-saving an untouched grid is
     * what this screen does on every save.
     */
    const lock = await loadPricingLock(session.schoolId);
    const blocked = blockedChanges(lock, changesFromGrid(stopId, amounts));
    if (blocked.length > 0) return fail(explainBlocked(blocked));

    /*
     * Every fare against an instalment that exists in Fees → Fee Schedules.
     *
     * A bus fare is billed in the school's own instalments and nowhere else
     * (see `billablePrices`), so a price keyed by anything else would save
     * cleanly and charge nobody. Refused whole, before anything is written.
     */
    const pricedKeys = new Set<string>();
    for (const byInstalment of Object.values(amounts ?? {})) {
      for (const [key, value] of Object.entries(byInstalment ?? {})) {
        if (Number(value) > 0) pricedKeys.add(key);
      }
    }
    const candidateIds = [...pricedKeys].filter(isRealInstalmentKey);
    const { data: knownRows } =
      candidateIds.length > 0
        ? await supabase
            .from('fee_schedule_installments')
            .select('id')
            .eq('school_id', session.schoolId)
            .in('id', candidateIds)
        : { data: [] as { id: string }[] };
    const known = new Set((knownRows ?? []).map((row) => row.id));
    if ([...pricedKeys].some((key) => !known.has(key))) {
      return fail(
        'Saved nothing: some prices are not against an instalment in Fees → Fee Schedules. Create the instalments there, tick them for the class in Transport → Fee Settings, and price them again.',
      );
    }

    /*
     * The head first, or the prices are unbillable.
     *
     * Pricing a stop and never attaching a fee head to it is the gap that made
     * the whole transport-to-counter path dead: the grid saved, the children
     * were assigned, and the fee card skipped every one of them because there
     * was no head to charge. Done before the prices are written so a school
     * that saves the grid once ends up with both halves, and idempotent, so
     * re-saving an existing stop changes nothing.
     */
    const { data: stopRow } = await supabase
      .from('transport_stops')
      .select('id, name, fee_type_id')
      .eq('id', stopId)
      .maybeSingle();

    if (stopRow && !stopRow.fee_type_id) {
      const headId = await ensureStopFeeHead(
        supabase,
        session.schoolId,
        stopRow,
        (await getAcademicYear()).selected?.id ?? null,
      );
      if (!headId) {
        return fail(
          `Saved nothing: ${stopRow.name} has no fee head and one could not be created, so its fare could not be billed.`,
        );
      }
    }

    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const stopPricingObj = featuresObj.stop_installment_pricing || {};

    const updatedStopPricing = {
      ...stopPricingObj,
      [stopId]: amounts,
    };

    const updatedFeatures = {
      ...featuresObj,
      stop_installment_pricing: updatedStopPricing,
    };

    const { error } = await supabase.from('school_settings').upsert(
      {
        school_id: session.schoolId,
        features: updatedFeatures as any,
      },
      { onConflict: 'school_id' }
    );

    if (error) {
      return failed(error, { action: 'featuresObj' });
    }

    refresh('/transport/fees');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}

/**
 * Copy class-wise installment stop pricing from a source route to target routes
 */
export async function copyRouteInstallmentPricing(
  sourceRouteId: string,
  targetRouteIds: string[]
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    if (!targetRouteIds || targetRouteIds.length === 0) {
      return fail('Please select at least one target route to copy pricing to.');
    }

    // 1. Fetch stops for source route
    const { data: sourceStops } = await supabase
      .from('transport_stops')
      .select('id, name, sequence_no')
      .eq('route_id', sourceRouteId);

    if (!sourceStops || sourceStops.length === 0) {
      return fail('Source route has no stops configured to copy.');
    }

    // 2. Fetch current stop_installment_pricing from school_settings
    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const stopPricingObj = featuresObj.stop_installment_pricing || {};

    // Collect source amounts for source stops
    const sourceStopAmounts: Record<number, Record<string, Record<string, number>>> = {};
    let firstAvailableAmounts: Record<string, Record<string, number>> | null = null;

    sourceStops.forEach((s) => {
      if (stopPricingObj[s.id]) {
        sourceStopAmounts[s.sequence_no] = stopPricingObj[s.id];
        if (!firstAvailableAmounts) {
          firstAvailableAmounts = stopPricingObj[s.id];
        }
      }
    });

    if (!firstAvailableAmounts) {
      return fail('No saved instalment pricing found on the source route stops.');
    }

    // 3. Fetch target stops for target routes
    const { data: targetStops } = await supabase
      .from('transport_stops')
      .select('id, route_id, sequence_no')
      .in('route_id', targetRouteIds);

    const updatedStopPricing = { ...stopPricingObj };
    const copies: { stopId: string; grid: Record<string, Record<string, number>> }[] = [];

    (targetStops || []).forEach((tStop) => {
      const copied = sourceStopAmounts[tStop.sequence_no] || firstAvailableAmounts;
      if (copied) {
        updatedStopPricing[tStop.id] = copied;
        copies.push({ stopId: tStop.id, grid: copied });
      }
    });

    /*
     * A copy is a price change on every stop it lands on, so it is judged the
     * same way — and refused as a whole rather than partially: "twelve of your
     * fourteen stops were re-priced" is not a state anybody can reason about.
     */
    const lock = await loadPricingLock(session.schoolId);
    const blocked = blockedChanges(
      lock,
      copies.flatMap((copy) => changesFromGrid(copy.stopId, copy.grid)),
    );
    if (blocked.length > 0) return fail(explainBlocked(blocked));

    /*
     * A head per stop the copy lands on — the same rule the grid and the
     * workbook follow, and the one this path was missing.
     *
     * Copying prices is creating prices as far as a target stop is concerned:
     * a stop that had none now has a full grid, and without a `fee_types` row
     * to hang the charge on it is priced and unbillable. The copy reported a
     * clean success and every child boarding there was charged nothing. Done
     * before the write, so a head that cannot be made leaves the prices unsaved
     * rather than saved-and-uncollectable.
     */
    const headless = await ensureStopFeeHeads(
      supabase,
      session.schoolId,
      copies.map((copy) => copy.stopId),
      (await getAcademicYear()).selected?.id ?? null,
    );

    if (headless.length > 0) {
      return fail(
        `Copied nothing: no fee head could be created for ${headless.join(', ')}, so those fares could not be billed.`,
      );
    }

    const updatedFeatures = {
      ...featuresObj,
      stop_installment_pricing: updatedStopPricing,
    };

    const { error } = await supabase.from('school_settings').upsert(
      {
        school_id: session.schoolId,
        features: updatedFeatures as any,
      },
      { onConflict: 'school_id' }
    );

    if (error) {
      return failed(error, { action: 'featuresObj' });
    }

    refresh('/transport/fees');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}

/**
 * Copy class-wise installment pricing from a source stop to target stops
 */
export async function copyStopInstallmentPricingToOtherStops(
  sourceStopId: string,
  targetStopIds: string[]
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    if (!targetStopIds || targetStopIds.length === 0) {
      return fail('Please select at least one target stop to copy pricing to.');
    }

    const { data: row } = await supabase
      .from('school_settings')
      .select('features')
      .eq('school_id', session.schoolId)
      .maybeSingle();

    const featuresObj = (row?.features as Record<string, any>) || {};
    const stopPricingObj = featuresObj.stop_installment_pricing || {};

    const sourceAmounts = stopPricingObj[sourceStopId];

    if (!sourceAmounts || Object.keys(sourceAmounts).length === 0) {
      return fail('No saved class instalment pricing found for this stop to copy.');
    }

    const updatedStopPricing = { ...stopPricingObj };

    targetStopIds.forEach((tStopId) => {
      updatedStopPricing[tStopId] = sourceAmounts;
    });

    // The fourth door into the same write: pasting one stop's prices onto
    // others. Judged like the rest, and refused whole.
    const lock = await loadPricingLock(session.schoolId);
    const blocked = blockedChanges(
      lock,
      targetStopIds.flatMap((tStopId) => changesFromGrid(tStopId, sourceAmounts)),
    );
    if (blocked.length > 0) return fail(explainBlocked(blocked));

    // And a head per target, for the reason given on the route copy above: a
    // pasted price with no `fee_types` row behind it charges nobody.
    const headless = await ensureStopFeeHeads(
      supabase,
      session.schoolId,
      targetStopIds,
      (await getAcademicYear()).selected?.id ?? null,
    );

    if (headless.length > 0) {
      return fail(
        `Copied nothing: no fee head could be created for ${headless.join(', ')}, so those fares could not be billed.`,
      );
    }

    const updatedFeatures = {
      ...featuresObj,
      stop_installment_pricing: updatedStopPricing,
    };

    const { error } = await supabase.from('school_settings').upsert(
      {
        school_id: session.schoolId,
        features: updatedFeatures as any,
      },
      { onConflict: 'school_id' }
    );

    if (error) {
      return failed(error, { action: 'featuresObj' });
    }

    refresh('/transport/fees');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'featuresObj' });
  }
}





/**
 * Putting a school's children on buses from one spreadsheet — every rule that
 * judges a row, and nothing that touches a database or an Excel file.
 *
 * ── Why this file has no ExcelJS and no Supabase in it ─────────────────────
 * Four things read an assignment sheet: the workbook writer that produces the
 * template, the upload that turns a file back into a grid, the server that
 * applies it, and the CI guard that proves the round trip. If each judged rows
 * for itself they would drift, and the way that drift shows up is the worst
 * kind — a preview that tells a clerk six hundred children are ready and a
 * server that then refuses half of them, after the first half are already on
 * buses. So the columns, the rows and every verdict live here as pure
 * functions over `string[][]`, and the ends only turn cells into strings.
 *
 * ── Why the sheet is dropdowns and not free text ───────────────────────────
 * The importer this replaces asked for a stop NAME typed into a cell. Two
 * spellings of "Kumaran Nagar" are two different stops to a lookup and one
 * stop to the person typing, so the rows that failed were the rows a clerk was
 * most certain about. Every column that names a piece of configuration —
 * pick-up, drop, fee schedule, the instalment the fare starts at — is
 * therefore a list built from that configuration at the moment the template is
 * downloaded, and a cell that is not on its list is refused rather than
 * guessed at.
 *
 * ── Why an upload can change a service and not only create one ─────────────
 * The old rule was "first assignment only": a child who already rode was a
 * failed row, so a school that moved forty children to a new stop in July had
 * to open forty screens. A change is the ordinary case, not the exception —
 * what makes it safe is that the preview names it as a change, says which
 * service is being closed and on what day, and prices both sides before
 * anything is written.
 *
 * ── The one thing the sheet cannot express ─────────────────────────────────
 * The database holds ONE stop per live assignment (`transport_assignments`),
 * so a child picked up at one stop and dropped at another is a single row
 * whose fare follows the pick-up — exactly what the single-child screen does.
 * A row that names two different stops is accepted and warned about, never
 * silently halved.
 */

/*
 * Through the alias, not `./fee-reallocation`. This module is loaded directly
 * by the CI guard under plain Node, whose resolver has no opinion about a
 * relative import with the extension left off — `@/…` is the one specifier
 * shape `scripts/ci/alias-hook.mjs` can repair.
 */
import { classPricingFor, type StopInstallmentPricing } from '@/features/transport/fee-reallocation';

/* -------------------------------------------------------------------------- */
/* What the sheet is built from                                               */
/* -------------------------------------------------------------------------- */

export interface SheetRoute {
  id: string;
  name: string;
  code: string | null;
}

export interface SheetStop {
  id: string;
  routeId: string;
  name: string;
  sequenceNo: number;
  pickupTime: string | null;
  dropTime: string | null;
}

export interface SheetInstalment {
  id: string;
  name: string;
  seq: number;
  dueStartDate: string | null;
  dueEndDate: string | null;
}

export interface SheetSchedule {
  id: string;
  name: string;
  installments: SheetInstalment[];
}

/** One child the sheet may carry a row for. */
export interface SheetStudent {
  id: string;
  admissionNo: string | null;
  name: string;
  classId: string | null;
  className: string | null;
  sectionName: string | null;
}

/** A service the child is riding under today — what a change has to close. */
export interface LiveRide {
  id: string;
  stopId: string;
  direction: TransportDirection;
  startsOn: string;
  /**
   * Null means still riding. A date in the future means the office has already
   * booked the end of this service — it is still live today, and a change has
   * to close it earlier rather than pretend it is not there.
   */
  endsOn: string | null;
  scheduleId: string | null;
  instalmentId: string | null;
}

export type TransportDirection = 'pickup' | 'drop' | 'both';

/** Everything a row is judged against. Built once, used by both ends. */
export interface AssignWorkspace {
  routes: SheetRoute[];
  stops: SheetStop[];
  schedules: SheetSchedule[];
  /** The children the sheet covers — the scope for a template, the file's own
   *  rows for an upload. A child not in here is a child this file cannot name. */
  students: SheetStudent[];
  /** Open assignments, by student id. Absent means the child rides nothing. */
  live: Record<string, LiveRide[]>;
  pricing: StopInstallmentPricing;
  /** Today in the school's timezone, as `YYYY-MM-DD`. */
  today: string;
  schoolName: string;
  /** Which children the template was built for, in words, for the guide sheet. */
  scopeLabel: string;
}

/* -------------------------------------------------------------------------- */
/* The columns                                                                */
/* -------------------------------------------------------------------------- */

/** Whose row this is. Read-only — printed by us, never typed into. */
export const IDENTITY_HEADERS = [
  'Admission No',
  'Student Name',
  'Class',
  'Section',
  'Rides Today',
] as const;

/** The five decisions. Every one of them is a list, except the date. */
export const ENTRY_HEADERS = [
  'Pick-up Stop',
  'Drop Stop',
  'Fee Schedule',
  'Charge From',
  'Effective From',
] as const;

/** Hidden, so a renamed child still lands on the right row. */
export const KEY_HEADERS = ['Student ID'] as const;

export function assignHeaders(): string[] {
  return [...IDENTITY_HEADERS, ...ENTRY_HEADERS, ...KEY_HEADERS];
}

/** The drop cell that means "wherever they were picked up". */
export const SAME_AS_PICKUP = 'Same as pick-up';

/** What a child with no live service prints in the Rides Today column. */
export const RIDES_NOTHING = 'Not assigned';

/**
 * The most rows one upload may carry.
 *
 * Not a limit on how many children a school may have. It is a limit on how
 * many assignments one request may write before it outlives its own timeout
 * halfway through — and a half-applied roll of buses is the outcome this whole
 * feature exists to avoid. A school with more children than this uploads by
 * class, which is what the template's own scope picker is for.
 */
export const MAX_ASSIGN_ROWS = 5000;

/* -------------------------------------------------------------------------- */
/* Labels — the values that go in the dropdowns                               */
/* -------------------------------------------------------------------------- */

/**
 * A stop as one unambiguous line of text.
 *
 * Route first, because stop names repeat across routes ("Bus Stand" is on
 * three) and a bare stop name is the ambiguity the old importer resolved by
 * guessing.
 *
 * The NAME leads and the code follows it in brackets. Code-first was the first
 * attempt and it read terribly against real data: this product's schools
 * number their routes `1`, `2`, `3`, so every dropdown entry began "1 · " and
 * the clerk had to remember which run route 1 was. The code is still there —
 * it is what is painted on the bus, and it is what tells two routes with the
 * same name apart.
 */
export function stopLabel(route: SheetRoute | undefined, stop: SheetStop): string {
  if (!route) return `Unrouted · ${stop.name}`;
  const code = route.code?.trim();
  return `${route.name}${code ? ` (${code})` : ''} · ${stop.name}`;
}

/** An instalment, qualified by the schedule it belongs to. */
export function instalmentLabel(schedule: SheetSchedule, inst: SheetInstalment): string {
  return `${schedule.name} › ${inst.name}`;
}

/** Every stop label the sheet offers, in route and sequence order. */
export function stopOptions(workspace: AssignWorkspace): string[] {
  const routeById = new Map(workspace.routes.map((route) => [route.id, route]));
  return [...workspace.stops]
    .sort((a, b) => {
      const left = routeById.get(a.routeId)?.name ?? '';
      const right = routeById.get(b.routeId)?.name ?? '';
      return left === right ? a.sequenceNo - b.sequenceNo : left.localeCompare(right);
    })
    .map((stop) => stopLabel(routeById.get(stop.routeId), stop));
}

/** Every instalment label the sheet offers, schedule by schedule. */
export function instalmentOptions(workspace: AssignWorkspace): string[] {
  const out: string[] = [];
  for (const schedule of workspace.schedules) {
    for (const inst of schedule.installments) out.push(instalmentLabel(schedule, inst));
  }
  return out;
}

export function scheduleOptions(workspace: AssignWorkspace): string[] {
  return workspace.schedules.map((schedule) => schedule.name);
}

/* -------------------------------------------------------------------------- */
/* The template's own rows                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The sheet as it is downloaded: one row per child, already holding the
 * service they ride today.
 *
 * Pre-filled for the same reason the price list is. A school moving eleven
 * children out of six hundred must not have to retype the other five hundred
 * and eighty-nine, and a row that comes back exactly as it went out is
 * reported as unchanged and never rewritten — so re-uploading last term's file
 * is a no-op rather than six hundred writes.
 */
export function assignRows(workspace: AssignWorkspace): string[][] {
  const routeById = new Map(workspace.routes.map((route) => [route.id, route]));
  const stopById = new Map(workspace.stops.map((stop) => [stop.id, stop]));
  const scheduleById = new Map(workspace.schedules.map((s) => [s.id, s]));

  return workspace.students.map((student) => {
    const rides = workspace.live[student.id] ?? [];
    const current = billedRide(rides);
    const stop = current ? stopById.get(current.stopId) : undefined;
    const label = stop ? stopLabel(routeById.get(stop.routeId), stop) : '';

    const pickup = !current || current.direction !== 'drop' ? label : '';
    const drop = !current || current.direction !== 'pickup' ? label : '';

    const schedule = current?.scheduleId ? scheduleById.get(current.scheduleId) : undefined;
    const inst = schedule?.installments.find((i) => i.id === current?.instalmentId);

    return [
      student.admissionNo ?? '',
      student.name,
      student.className ?? '',
      student.sectionName ?? '',
      current && stop ? `${label} · ${directionWord(current.direction)}` : RIDES_NOTHING,
      pickup,
      drop && drop === pickup ? SAME_AS_PICKUP : drop,
      schedule?.name ?? '',
      schedule && inst ? instalmentLabel(schedule, inst) : '',
      current?.startsOn ?? '',
      student.id,
    ];
  });
}

/** The ride a fare is read off — the one the pick-up is billed against. */
export function billedRide(rides: LiveRide[]): LiveRide | null {
  if (rides.length === 0) return null;

  /*
   * An open-ended ride beats one with an end date already booked. Without that
   * preference a child moved this morning — which leaves yesterday's row
   * closed AS OF TODAY and today's row open — could have the closed row
   * printed as "rides today", and the sheet would offer to move them back.
   */
  const open = rides.filter((ride) => ride.endsOn === null);
  const pool = open.length > 0 ? open : rides;

  return (
    pool.find((ride) => ride.direction === 'both') ??
    pool.find((ride) => ride.direction === 'pickup') ??
    pool[0]
  );
}

export function directionWord(direction: TransportDirection): string {
  if (direction === 'pickup') return 'Pick-up only';
  if (direction === 'drop') return 'Drop only';
  return 'Both ways';
}

/* -------------------------------------------------------------------------- */
/* Reading a file back                                                        */
/* -------------------------------------------------------------------------- */

/**
 * `new` puts a child on a bus who is on none. `change` closes the service they
 * ride today and opens another — the expensive one, and the reason the preview
 * is not optional. `unchanged` came back exactly as it went out. `skip` names
 * nothing at all. `error` must be corrected before anything is applied.
 */
export type AssignStatus = 'new' | 'change' | 'unchanged' | 'skip' | 'error';

export interface AssignPayload {
  /** The spreadsheet's own row number, so "row 47" is row 47 in Excel. */
  line: number;
  studentId: string;
  stopId: string;
  direction: TransportDirection;
  startsOn: string;
  scheduleId: string | null;
  instalmentId: string | null;
  /** Live assignment ids this row closes, on `startsOn`. Empty for a new ride. */
  closes: string[];
  notes: string;
}

export interface ReadAssignRow {
  line: number;
  admissionNo: string;
  studentName: string;
  className: string;
  section: string;
  /** What the child rides today, in words. */
  wasService: string;
  /** What the row will make them ride. */
  service: string;
  routeName: string;
  dropService: string;
  direction: TransportDirection | null;
  scheduleName: string;
  instalmentName: string;
  effectiveFrom: string;
  /** The year's fare at the new stop for this child's class. */
  fare: number;
  /** The year's fare at the stop they ride today. */
  wasFare: number;
  status: AssignStatus;
  /** Why the row is refused. Set only on `error`. */
  message: string | null;
  /** Things worth saying out loud that do not stop the row going in. */
  warnings: string[];
  payload?: AssignPayload;
}

export interface ReadAssignResult {
  rows: ReadAssignRow[];
  /** Set when the file itself is unusable — no header, no rows, wrong columns. */
  fatal: string | null;
  /** Headings that matched no column of ours and were ignored. */
  ignored: string[];
  created: number;
  changed: number;
  unchanged: number;
  skipped: number;
  errors: number;
  /** Rows carrying a warning that will still be applied. */
  flagged: number;
  /** What the rows that move will bill for the year, and what they bill today. */
  fare: number;
  wasFare: number;
}

const EMPTY: ReadAssignResult = {
  rows: [],
  fatal: null,
  ignored: [],
  created: 0,
  changed: 0,
  unchanged: 0,
  skipped: 0,
  errors: 0,
  flagged: 0,
  fare: 0,
  wasFare: 0,
};

/**
 * Read a grid against this school's routes, stops, schedules and roll.
 *
 * Nothing here trusts the file's own ids without checking them: a student id
 * that is not in the workspace is refused rather than looked up, which is what
 * stops a sheet downloaded at one school being uploaded at another.
 */
export function readAssignGrid(
  grid: string[][],
  workspace: AssignWorkspace,
): ReadAssignResult {
  if (workspace.stops.length === 0) {
    return {
      ...EMPTY,
      fatal:
        'No route has any stops yet, so there is nothing a sheet could assign anybody to. Add stops under Route Management first.',
    };
  }

  const headerIndex = findAssignHeaderRow(grid);
  if (headerIndex < 0) {
    return {
      ...EMPTY,
      fatal:
        'No header row was found. The sheet needs a row carrying Admission No and Pick-up Stop, which is what the downloaded template has.',
    };
  }

  const header = grid[headerIndex].map((cell) => (cell ?? '').trim());
  const column = (label: string) => header.findIndex((cell) => key(cell) === key(label));

  const at = {
    admissionNo: column('Admission No'),
    studentName: column('Student Name'),
    className: column('Class'),
    section: column('Section'),
    pickup: column('Pick-up Stop'),
    drop: column('Drop Stop'),
    schedule: column('Fee Schedule'),
    instalment: column('Charge From'),
    effectiveFrom: column('Effective From'),
    studentId: column('Student ID'),
  };

  if (at.admissionNo < 0 && at.studentId < 0) {
    return {
      ...EMPTY,
      fatal:
        'That sheet has no Admission No column. Download the template again and fill that in — the column names are how a row is matched to a child.',
    };
  }
  if (at.pickup < 0 && at.drop < 0) {
    return {
      ...EMPTY,
      fatal:
        'That sheet has no Pick-up Stop column and no Drop Stop column. So it says nothing about which bus anybody is on.',
    };
  }

  const known = new Set(
    [...IDENTITY_HEADERS, ...ENTRY_HEADERS, ...KEY_HEADERS].map((label) => key(label)),
  );
  const ignored = header.filter((label) => label !== '' && !known.has(key(label)));

  /* ---- Lookups ---------------------------------------------------------- */

  const routeById = new Map(workspace.routes.map((route) => [route.id, route]));
  const stopById = new Map(workspace.stops.map((stop) => [stop.id, stop]));
  const studentById = new Map(workspace.students.map((student) => [student.id, student]));
  const studentsByAdmission = groupBy(workspace.students, (student) =>
    key(student.admissionNo ?? ''),
  );

  /* A stop is found by its full label first, and by a bare stop name second —
   * a school that typed "Station Road" into a fresh sheet is still describing
   * a stop, as long as only one route has one by that name. */
  const stopsByLabel = groupBy(workspace.stops, (stop) =>
    key(stopLabel(routeById.get(stop.routeId), stop)),
  );
  const stopsByName = groupBy(workspace.stops, (stop) => key(stop.name));

  const schedulesByName = groupBy(workspace.schedules, (schedule) => key(schedule.name));

  const instalmentIndex: { schedule: SheetSchedule; inst: SheetInstalment }[] = [];
  for (const schedule of workspace.schedules) {
    for (const inst of schedule.installments) instalmentIndex.push({ schedule, inst });
  }
  const instalmentsByLabel = groupBy(instalmentIndex, (entry) =>
    key(instalmentLabel(entry.schedule, entry.inst)),
  );
  const instalmentsByName = groupBy(instalmentIndex, (entry) => key(entry.inst.name));

  /* ---- The rows ---------------------------------------------------------- */

  const rows: ReadAssignRow[] = [];
  const seenStudents = new Map<string, number>();
  let overflow = 0;

  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const cells = grid[index];
    const line = index + 1;
    const cell = (column: number) => (column >= 0 ? (cells[column] ?? '').trim() : '');

    const rawAdmission = cell(at.admissionNo);
    const rawStudentId = cell(at.studentId);
    const rawPickup = cell(at.pickup);
    const rawDrop = cell(at.drop);
    const rawSchedule = cell(at.schedule);
    const rawInstalment = cell(at.instalment);
    const rawDate = cell(at.effectiveFrom);

    const anything = [rawAdmission, rawStudentId, rawPickup, rawDrop, rawSchedule, rawInstalment]
      .some((value) => value !== '');
    if (!anything) continue;

    if (rows.length >= MAX_ASSIGN_ROWS) {
      overflow += 1;
      continue;
    }

    const base: ReadAssignRow = {
      line,
      admissionNo: rawAdmission,
      studentName: cell(at.studentName),
      className: cell(at.className),
      section: cell(at.section),
      wasService: '',
      service: '',
      routeName: '',
      dropService: '',
      direction: null,
      scheduleName: '',
      instalmentName: '',
      effectiveFrom: '',
      fare: 0,
      wasFare: 0,
      status: 'error',
      message: null,
      warnings: [],
    };

    /* ---- Who ------------------------------------------------------------ */

    let student: SheetStudent | null = null;
    if (rawStudentId) {
      student = studentById.get(rawStudentId) ?? null;
      if (!student) {
        rows.push({
          ...base,
          message:
            'The hidden Student ID on this row is not one of this school’s children. Download a fresh template rather than editing that column.',
        });
        continue;
      }
    } else if (rawAdmission) {
      const found = studentsByAdmission.get(key(rawAdmission)) ?? [];
      if (found.length === 0) {
        rows.push({
          ...base,
          message: `No child on the roll has admission number “${rawAdmission}”.`,
        });
        continue;
      }
      if (found.length > 1) {
        rows.push({
          ...base,
          message: `More than one child answers to “${rawAdmission}”. Use the downloaded template, which carries the id.`,
        });
        continue;
      }
      student = found[0];
    } else {
      rows.push({ ...base, message: 'This row names no child.' });
      continue;
    }

    const already = seenStudents.get(student.id);
    if (already !== undefined) {
      rows.push({
        ...base,
        admissionNo: student.admissionNo ?? base.admissionNo,
        studentName: student.name,
        className: student.className ?? base.className,
        section: student.sectionName ?? base.section,
        message: `This child is already on row ${already}. One child cannot be given two services in one file.`,
      });
      continue;
    }
    seenStudents.set(student.id, line);

    const rides = workspace.live[student.id] ?? [];
    const current = billedRide(rides);
    const currentStop = current ? stopById.get(current.stopId) : undefined;
    const wasFare = current ? annualFare(workspace, current.stopId, student) : 0;

    const identified: ReadAssignRow = {
      ...base,
      admissionNo: student.admissionNo ?? base.admissionNo,
      studentName: student.name,
      className: student.className ?? base.className,
      section: student.sectionName ?? base.section,
      wasService: currentStop
        ? `${stopLabel(routeById.get(currentStop.routeId), currentStop)} · ${directionWord(current!.direction)}`
        : RIDES_NOTHING,
      wasFare,
    };

    /* ---- Nothing asked for ---------------------------------------------- */

    if (rawPickup === '' && rawDrop === '') {
      rows.push({
        ...identified,
        status: 'skip',
        message: null,
        warnings: current
          ? [
              'Left blank, so the service this child rides today is left exactly as it is. Ending a service is done on the child’s own screen.',
            ]
          : [],
      });
      continue;
    }

    /* ---- Which stops ----------------------------------------------------- */

    const pickupStop = rawPickup === '' ? null : resolveStop(rawPickup);
    if (rawPickup !== '' && !pickupStop) {
      rows.push({ ...identified, message: stopComplaint(rawPickup) });
      continue;
    }

    let dropStop: SheetStop | null = null;
    if (key(rawDrop) === key(SAME_AS_PICKUP)) {
      if (!pickupStop) {
        rows.push({
          ...identified,
          message: `The drop says “${SAME_AS_PICKUP}” but no pick-up stop is named on this row.`,
        });
        continue;
      }
      dropStop = pickupStop;
    } else if (rawDrop !== '') {
      dropStop = resolveStop(rawDrop);
      if (!dropStop) {
        rows.push({ ...identified, message: stopComplaint(rawDrop) });
        continue;
      }
    }

    const direction: TransportDirection =
      pickupStop && dropStop ? 'both' : pickupStop ? 'pickup' : 'drop';

    /*
     * The stop the fare is billed against — pick-up wins, exactly as it does
     * on the single-child screen and for the same reason: one live assignment
     * carries one stop, and the morning stop is the one a school prices by.
     */
    const billedStop = (pickupStop ?? dropStop)!;
    const route = routeById.get(billedStop.routeId);
    const warnings: string[] = [];

    if (pickupStop && dropStop && pickupStop.id !== dropStop.id) {
      warnings.push(
        `Picked up at ${stopLabel(routeById.get(pickupStop.routeId), pickupStop)} and dropped at ${stopLabel(
          routeById.get(dropStop.routeId),
          dropStop,
        )}. The fare follows the pick-up stop — the drop is recorded on the assignment’s note.`,
      );
    }

    /* ---- Which schedule, and from which instalment ----------------------- */

    let schedule: SheetSchedule | null = null;
    if (rawSchedule !== '') {
      const found = schedulesByName.get(key(rawSchedule)) ?? [];
      if (found.length !== 1) {
        rows.push({
          ...identified,
          message:
            found.length === 0
              ? `“${rawSchedule}” is not one of this school’s fee schedules.`
              : `More than one fee schedule is called “${rawSchedule}”.`,
        });
        continue;
      }
      schedule = found[0];
    }

    let instalment: SheetInstalment | null = null;
    if (rawInstalment !== '') {
      const found =
        instalmentsByLabel.get(key(rawInstalment)) ?? instalmentsByName.get(key(rawInstalment)) ?? [];
      if (found.length !== 1) {
        rows.push({
          ...identified,
          message:
            found.length === 0
              ? `“${rawInstalment}” is not an instalment of any fee schedule. Pick one from the list.`
              : `“${rawInstalment}” names an instalment in more than one schedule. Pick the “Schedule › Instalment” form from the list.`,
        });
        continue;
      }
      if (schedule && found[0].schedule.id !== schedule.id) {
        rows.push({
          ...identified,
          message: `“${found[0].inst.name}” belongs to ${found[0].schedule.name}, not to ${schedule.name}.`,
        });
        continue;
      }
      schedule = found[0].schedule;
      instalment = found[0].inst;
    }

    if (schedule && !instalment) {
      warnings.push(
        `No instalment named, so the fare starts at the first instalment of ${schedule.name} still open on the effective date.`,
      );
    }

    /* ---- From when ------------------------------------------------------- */

    const startsOn = rawDate === '' ? workspace.today : readDate(rawDate);
    if (!startsOn) {
      rows.push({
        ...identified,
        message: `“${rawDate}” is not a date this sheet can read. Use the picker, or type it as YYYY-MM-DD.`,
      });
      continue;
    }
    if (startsOn < workspace.today) {
      warnings.push(
        `Backdated to ${startsOn}. Instalments already due between then and today are charged at this stop’s fare.`,
      );
    }

    /* ---- What it does ---------------------------------------------------- */

    const fare = annualFare(workspace, billedStop.id, student);
    if (fare === 0) {
      warnings.push(
        `${billedStop.name} has no price for ${student.className ?? 'this class'}, so this child would ride and be billed nothing. Price it under Transport Fee.`,
      );
    }

    const service = `${stopLabel(route, billedStop)} · ${directionWord(direction)}`;
    const resolved: ReadAssignRow = {
      ...identified,
      service,
      routeName: route?.name ?? '',
      dropService: dropStop ? stopLabel(routeById.get(dropStop.routeId), dropStop) : '',
      direction,
      scheduleName: schedule?.name ?? '',
      instalmentName: instalment ? instalmentLabel(schedule!, instalment) : '',
      effectiveFrom: startsOn,
      fare,
      warnings,
    };

    /*
     * The rides still running ON the day the new one starts. A service the
     * office has already booked to end in March is left alone by a change
     * starting in June — closing it would rewrite a decision somebody made
     * deliberately — and one that ends exactly on the new start date needs no
     * closing, because that is already where it stops.
     */
    const closes = rides
      .filter((ride) => ride.endsOn === null || ride.endsOn > startsOn)
      .map((ride) => ride.id);

    /*
     * Unchanged means the row asks for exactly what is already running, and
     * that nothing ELSE would have to be closed to grant it. `closes` is what
     * decides the second half rather than a count of the child's rides: a
     * child moved this morning has yesterday's row closed as of today and
     * today's row open, and counting rides called that a change — which would
     * have moved her back on an upload nobody edited.
     */
    const unchanged =
      current !== null &&
      closes.length === 1 &&
      closes[0] === current.id &&
      current.stopId === billedStop.id &&
      current.direction === direction &&
      current.startsOn === startsOn &&
      (current.scheduleId ?? null) === (schedule?.id ?? null) &&
      (current.instalmentId ?? null) === (instalment?.id ?? null);

    /*
     * A row that came back exactly as it went out is never rewritten — not
     * even when the office has already booked an end date for it. Rewriting it
     * would close a service on the day it started and reopen it with the end
     * date gone, so a school that downloaded the sheet, changed eleven rows and
     * uploaded it would silently un-book every leaver in the file.
     */
    if (unchanged) {
      rows.push({
        ...resolved,
        status: 'unchanged',
        warnings: current!.endsOn
          ? [`This service is already booked to end on ${current!.endsOn}, and the sheet leaves that alone.`]
          : [],
      });
      continue;
    }

    if (current && startsOn < current.startsOn) {
      rows.push({
        ...resolved,
        status: 'error',
        message: `The change would start on ${startsOn}, before the service this child rides began on ${current.startsOn}. A service cannot be closed before it opened.`,
      });
      continue;
    }

    const notes = [
      schedule ? `Fee schedule: ${schedule.name}` : null,
      instalment ? `Charged from: ${instalment.name}` : null,
      dropStop && pickupStop && dropStop.id !== pickupStop.id
        ? `Dropped at: ${dropStop.name}`
        : null,
      'Bulk upload',
    ]
      .filter(Boolean)
      .join(' | ');

    rows.push({
      ...resolved,
      status: current ? 'change' : 'new',
      payload: {
        line,
        studentId: student.id,
        stopId: billedStop.id,
        direction,
        startsOn,
        scheduleId: schedule?.id ?? null,
        instalmentId: instalment?.id ?? null,
        closes,
        notes,
      },
    });
  }

  if (rows.length === 0) {
    return { ...EMPTY, ignored, fatal: 'That sheet has a header but no rows under it.' };
  }

  const moving = rows.filter((row) => row.status === 'new' || row.status === 'change');

  return {
    rows,
    fatal: null,
    ignored,
    created: rows.filter((row) => row.status === 'new').length,
    changed: rows.filter((row) => row.status === 'change').length,
    unchanged: rows.filter((row) => row.status === 'unchanged').length,
    skipped: rows.filter((row) => row.status === 'skip').length,
    errors: rows.filter((row) => row.status === 'error').length,
    flagged: moving.filter((row) => row.warnings.length > 0).length,
    fare: moving.reduce((sum, row) => sum + row.fare, 0),
    wasFare: moving.reduce((sum, row) => sum + row.wasFare, 0),
    ...(overflow > 0
      ? {
          fatal:
            `That file has more than ${MAX_ASSIGN_ROWS.toLocaleString('en-IN')} rows. ` +
            'Download the template one class at a time — the scope picker above the download does that for you.',
        }
      : {}),
  };

  /* ---- Row helpers, closed over the indexes above ------------------------ */

  function resolveStop(label: string): SheetStop | null {
    const byLabel = stopsByLabel.get(key(label)) ?? [];
    if (byLabel.length === 1) return byLabel[0];
    if (byLabel.length > 1) return null;

    const byName = stopsByName.get(key(label)) ?? [];
    return byName.length === 1 ? byName[0] : null;
  }

  function stopComplaint(label: string): string {
    const byName = stopsByName.get(key(label)) ?? [];
    if (byName.length > 1) {
      return `More than one route has a stop called “${label}”. Pick the “Route · Stop” form from the list.`;
    }
    return `“${label}” is not one of this school’s stops. Pick one from the list in the cell.`;
  }
}

/* -------------------------------------------------------------------------- */
/* Small readers                                                              */
/* -------------------------------------------------------------------------- */

/** What a stop costs this child's class for the year. 0 means unpriced. */
export function annualFare(
  workspace: AssignWorkspace,
  stopId: string,
  student: Pick<SheetStudent, 'classId' | 'className'>,
): number {
  const priced = classPricingFor(workspace.pricing, stopId, [student.classId, student.className]);
  return Object.values(priced).reduce((sum, amount) => sum + amount, 0);
}

/**
 * A date as a school actually writes it.
 *
 * `YYYY-MM-DD` is what the template carries and what ExcelJS hands back for a
 * real date cell. The two slash forms are what somebody types into a sheet
 * they rebuilt by hand, and both are day-first here because that is how the
 * whole product reads a date — an American reading of `03/04/2026` would put a
 * child on a bus a month early and bill the term for it.
 */
export function readDate(cell: string): string | null {
  const value = (cell ?? '').replace(/^'/, '').trim();
  if (value === '') return null;

  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dmy = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) return valid(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));

  return null;

  function valid(year: number, month: number, day: number): string | null {
    if (year < 2000 || year > 2100) return null;
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    const at = new Date(Date.UTC(year, month - 1, day));
    if (at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
    return `${year}-${`${month}`.padStart(2, '0')}-${`${day}`.padStart(2, '0')}`;
  }
}

/**
 * The header row, found rather than assumed.
 *
 * The template has a band above the headings and a school that pasted the
 * columns into a fresh sheet has none, so the first row carrying both a child
 * column and a stop column wins, whichever row that turns out to be.
 */
export function findAssignHeaderRow(grid: string[][]): number {
  for (let index = 0; index < Math.min(grid.length, 20); index += 1) {
    const cells = (grid[index] ?? []).map((cell) => key(cell));
    const names = cells.includes(key('Admission No')) || cells.includes(key('Student ID'));
    const stops = cells.includes(key('Pick-up Stop')) || cells.includes(key('Drop Stop'));
    if (names && stops) return index;
  }
  return -1;
}

/**
 * A label reduced to what it means.
 *
 * Case, spacing and punctuation all go: `Pick-up Stop`, `pickup stop` and
 * `Pick Up Stop` are one column, and `R-01 · Station Road` still matches when
 * Excel has swallowed the middle dot into a plain hyphen on somebody's laptop.
 */
export function key(value: string): string {
  return (value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function groupBy<T>(items: T[], of: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = of(item);
    const bucket = map.get(k);
    if (bucket) bucket.push(item);
    else map.set(k, [item]);
  }
  return map;
}

export function formatRupees(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

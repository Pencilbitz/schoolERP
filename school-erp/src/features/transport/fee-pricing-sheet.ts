/**
 * The transport price list as a grid, and every rule that judges one.
 *
 * ── Why this file has no ExcelJS and no Supabase in it ─────────────────────
 * Three things read a price sheet: the workbook writer, the browser preview,
 * and the CI guard that proves the round trip. If each judged rows for itself
 * they would drift, and the way that drift shows up is the worst kind — a
 * preview that says a file is clean and a server that then refuses half of it.
 * So the columns, the rows and every verdict live here as pure functions over
 * `string[][]`, and the two ends only turn cells into strings.
 *
 * ── The shape of the sheet ─────────────────────────────────────────────────
 * One row per route × stop × class, one column per instalment. That is a lot
 * of rows — a real school runs ten routes of fifteen stops across twelve
 * classes — but it is the only shape in which "fill the fee details for all
 * routes in a single Excel" is a thing a person can actually do: they sort by
 * class, type one number, and fill down.
 *
 * The alternative — a sheet per route — was rejected because a school prices
 * by *distance band*, not by route: the same ₹1,500 goes on the third stop of
 * every route, and picking that up across eleven tabs is the error this
 * feature exists to remove.
 *
 * ── Why the ids are on the row, hidden ─────────────────────────────────────
 * A stop is identified by (route, stop, class), and all three are names a
 * school renames. The ids ride along in three hidden columns so a renamed stop
 * still lands on the right row; the names are the fallback, for the file
 * somebody rebuilt by hand or pasted into a fresh sheet. Ids first, names
 * second, and a row that resolves to neither is refused rather than guessed.
 */

import type { ClassItem } from './fee-settings-types';

/* -------------------------------------------------------------------------- */
/* What the sheet is built from                                               */
/* -------------------------------------------------------------------------- */

/** One instalment a class can be charged transport in — one entry column. */
export interface SheetInstallment {
  id: string;
  scheduleId: string;
  name: string;
  scheduleName: string;
}

export interface SheetStop {
  id: string;
  routeId: string;
  name: string;
  sequenceNo: number;
}

export interface SheetRoute {
  id: string;
  name: string;
  code: string | null;
}

/** Everything the preview needs to judge a file without asking the server. */
export interface PricingWorkspace {
  routes: SheetRoute[];
  stops: SheetStop[];
  /** Only classes Fee Settings has mapped to at least one instalment. */
  classes: ClassItem[];
  installments: SheetInstallment[];
  /**
   * classId (or class name) → scheduleId → instalment ids.
   *
   * Both spellings are on disk; see `fee-settings-view`. Read through
   * `isBillable`, never directly.
   */
  mappings: Record<string, Record<string, string[]>>;
  /** stopId → classId → instalmentId → amount, as it stands today. */
  pricing: Record<string, Record<string, Record<string, number>>>;
  /** School-local date the file was prepared, for the guide sheet. */
  today: string;
  schoolName: string;
}

/* -------------------------------------------------------------------------- */
/* Columns                                                                    */
/* -------------------------------------------------------------------------- */

/** Read-only, and the answer to "whose row am I typing into". */
export const IDENTITY_HEADERS = ['Route', 'Route Code', 'Stop', 'Stop No', 'Class'] as const;

/** Written by us, read by us, never by a person. Hidden in the workbook. */
export const KEY_HEADERS = ['Route ID', 'Stop ID', 'Class ID'] as const;

/** The one computed column, so a person can sanity-check a row as they type. */
export const TOTAL_HEADER = 'Year Total';

export function pricingHeaders(installments: SheetInstallment[]): string[] {
  return [
    ...IDENTITY_HEADERS,
    ...installments.map((inst) => inst.name),
    TOTAL_HEADER,
    ...KEY_HEADERS,
  ];
}

export type BandKind = 'identity' | 'entry' | 'total' | 'key';

export interface HeaderBand {
  kind: BandKind;
  label: string;
  /** Zero-based, inclusive. */
  from: number;
  to: number;
}

/**
 * The two-row header: a band across the top, the column names under it.
 *
 * The instalments are banded by their *schedule*, not one band per column —
 * "Quarterly 2026-27" over its four quarters is the sentence that tells a
 * bursar these are the same plan, which four separately-coloured columns do
 * not.
 */
export function headerBands(installments: SheetInstallment[]): HeaderBand[] {
  const bands: HeaderBand[] = [
    { kind: 'identity', label: 'Which stop, and which class', from: 0, to: IDENTITY_HEADERS.length - 1 },
  ];

  let cursor = IDENTITY_HEADERS.length;
  let index = 0;
  while (index < installments.length) {
    const scheduleId = installments[index].scheduleId;
    let end = index;
    while (end + 1 < installments.length && installments[end + 1].scheduleId === scheduleId) {
      end += 1;
    }
    bands.push({
      kind: 'entry',
      label: installments[index].scheduleName,
      from: cursor + index,
      to: cursor + end,
    });
    index = end + 1;
  }

  cursor += installments.length;
  bands.push({ kind: 'total', label: '', from: cursor, to: cursor });
  bands.push({ kind: 'key', label: 'Do not edit', from: cursor + 1, to: cursor + KEY_HEADERS.length });

  return bands;
}

/* -------------------------------------------------------------------------- */
/* Reading the current mapping and prices                                     */
/* -------------------------------------------------------------------------- */

/** Is this class charged transport in this instalment at all? */
export function isBillable(
  workspace: Pick<PricingWorkspace, 'mappings'>,
  cls: ClassItem,
  inst: SheetInstallment,
): boolean {
  const bySchedule = workspace.mappings[cls.id] || workspace.mappings[cls.name] || {};
  return (bySchedule[inst.scheduleId] || []).includes(inst.id);
}

/** What a cell holds today. Both key spellings, id first. */
export function currentAmount(
  workspace: Pick<PricingWorkspace, 'pricing'>,
  stopId: string,
  cls: ClassItem,
  instId: string,
): number {
  const grid = workspace.pricing[stopId];
  if (!grid) return 0;
  return grid[cls.id]?.[instId] ?? grid[cls.name]?.[instId] ?? 0;
}

/**
 * Every row the sheet ships with, already filled in with today's prices.
 *
 * Filled, not blank, because "download the template with data" is the whole
 * ask: a school corrects three figures and re-uploads, and a blank sheet would
 * make them retype nine hundred they did not want to change. It also means the
 * unchanged rows can be recognised on the way back in and left alone rather
 * than rewritten — see `readPricingGrid`.
 *
 * `NA_CELL` rather than blank for a class that is not billed in an instalment:
 * a blank invites a number, and a number there is the mistake that used to be
 * accepted silently and then ignored.
 */
export const NA_CELL = 'NA';

export function pricingRows(workspace: PricingWorkspace): (string | number)[][] {
  const byRoute = new Map(workspace.routes.map((route) => [route.id, route]));
  const rows: (string | number)[][] = [];

  const ordered = [...workspace.stops].sort((a, b) => {
    const routeA = byRoute.get(a.routeId)?.name ?? '';
    const routeB = byRoute.get(b.routeId)?.name ?? '';
    return routeA.localeCompare(routeB) || a.sequenceNo - b.sequenceNo;
  });

  for (const stop of ordered) {
    const route = byRoute.get(stop.routeId);
    if (!route) continue;

    for (const cls of workspace.classes) {
      const amounts = workspace.installments.map((inst) =>
        isBillable(workspace, cls, inst)
          ? currentAmount(workspace, stop.id, cls, inst.id) || ''
          : NA_CELL,
      );

      const total = amounts.reduce<number>(
        (sum, value) => (typeof value === 'number' ? sum + value : sum),
        0,
      );

      rows.push([
        route.name,
        route.code ?? '',
        stop.name,
        stop.sequenceNo,
        cls.name,
        ...amounts,
        total || '',
        route.id,
        stop.id,
        cls.id,
      ]);
    }
  }

  return rows;
}

/* -------------------------------------------------------------------------- */
/* Judging a file                                                             */
/* -------------------------------------------------------------------------- */

/** One (stop, class) row, in the shape the importer takes. */
export interface PricingRow {
  /** The spreadsheet's own row number, so "row 47" is row 47 in Excel. */
  line: number;
  stopId: string;
  classId: string;
  /** instalmentId → amount. Only billable instalments appear. */
  amounts: Record<string, number>;
}

export interface ReadPricingRow {
  line: number;
  route: string;
  stop: string;
  className: string;
  /**
   * `ready` changes something, `unchanged` matches what is stored, `skip` is
   * blank on a stop that has no price either, `error` must be corrected.
   *
   * `unchanged` is split out from `skip` on purpose: a school that re-uploads
   * last term's sheet wants to be told "nothing moved", not "1,800 skipped",
   * which reads like the file failed.
   */
  status: 'ready' | 'unchanged' | 'skip' | 'error';
  message: string | null;
  /** What the row will bill for the year once applied. */
  total: number;
  /** What it bills today, so the preview can show the move. */
  wasTotal: number;
  payload?: PricingRow;
}

export interface ReadPricingResult {
  rows: ReadPricingRow[];
  /** Set when the file itself is unusable — no header, no rows, wrong columns. */
  fatal: string | null;
  /** Headers that matched no instalment and were ignored. */
  ignored: string[];
  ready: number;
  unchanged: number;
  skipped: number;
  errors: number;
  /** What the ready rows come to for the year, across every class. */
  total: number;
  /** The same figure before the file — so the summary can state the delta. */
  wasTotal: number;
}

/**
 * The most rows one upload may carry.
 *
 * Not a limit on how many stops a school may price. It is a limit on how big a
 * single JSON blob may get before `school_settings.features` becomes something
 * nobody can debug, and on how long one request may run. Twenty routes of
 * twenty stops across fifteen classes is 6,000 — comfortably inside this, and
 * larger than any school this product has met.
 */
export const MAX_PRICING_ROWS = 20000;

/**
 * The highest price a single instalment may carry.
 *
 * A ceiling, not a policy: it exists to catch the row where somebody pasted a
 * phone number into a fee column, which is otherwise accepted as ₹98,76,54,321
 * and charged to a child. A school that genuinely needs more than this per
 * instalment can say so and the number moves.
 */
export const MAX_INSTALMENT_AMOUNT = 1_000_000;

/**
 * Read a workbook grid against this school's routes, stops and mapping.
 *
 * Nothing here trusts the file's own ids without checking them: an id that is
 * not this school's stop is refused, not looked up, which is what stops a
 * sheet downloaded at one school being uploaded at another.
 */
export function readPricingGrid(
  grid: string[][],
  workspace: PricingWorkspace,
): ReadPricingResult {
  const empty: ReadPricingResult = {
    rows: [],
    fatal: null,
    ignored: [],
    ready: 0,
    unchanged: 0,
    skipped: 0,
    errors: 0,
    total: 0,
    wasTotal: 0,
  };

  if (workspace.installments.length === 0) {
    return {
      ...empty,
      fatal:
        'No class has transport instalments mapped yet, so there is nothing a sheet could price. Map them in Fee Settings first.',
    };
  }

  const headerIndex = findHeaderRow(grid);
  if (headerIndex < 0) {
    return {
      ...empty,
      fatal:
        'No header row was found. The sheet needs a row carrying Stop and Class, which is what the downloaded template has.',
    };
  }

  const header = grid[headerIndex].map((cell) => cell.trim());
  const column = (label: string) =>
    header.findIndex((cell) => cell.toLowerCase() === label.toLowerCase());

  const at = {
    route: column('Route'),
    routeCode: column('Route Code'),
    stop: column('Stop'),
    className: column('Class'),
    routeId: column('Route ID'),
    stopId: column('Stop ID'),
    classId: column('Class ID'),
  };

  if (at.stop < 0 || at.className < 0) {
    return {
      ...empty,
      fatal:
        'That sheet has no Stop or Class column. Download the template again and fill that in — the column names are how a row is matched.',
    };
  }

  /*
   * Instalment columns are matched by name, and a name can repeat across two
   * schedules ("Instalment 1" in both). So a repeated heading binds to the
   * next unclaimed instalment of that name rather than the first, which keeps
   * left-to-right order meaningful and stops two columns writing one cell.
   */
  const claimed = new Set<string>();
  const instalmentAt = new Map<number, SheetInstallment>();
  header.forEach((label, index) => {
    if (!label) return;
    const match = workspace.installments.find(
      (inst) => !claimed.has(inst.id) && inst.name.toLowerCase() === label.toLowerCase(),
    );
    if (match) {
      claimed.add(match.id);
      instalmentAt.set(index, match);
    }
  });

  if (instalmentAt.size === 0) {
    return {
      ...empty,
      fatal:
        `None of that sheet's columns match an instalment. Expected one column per instalment, named: ${workspace.installments
          .map((inst) => inst.name)
          .join(', ')}.`,
    };
  }

  const known = new Set([
    ...IDENTITY_HEADERS.map((h) => h.toLowerCase()),
    ...KEY_HEADERS.map((h) => h.toLowerCase()),
    TOTAL_HEADER.toLowerCase(),
  ]);
  const ignored = header.filter(
    (label, index) =>
      label !== '' && !instalmentAt.has(index) && !known.has(label.toLowerCase()),
  );

  /* ---- Lookups ---------------------------------------------------------- */

  const stopById = new Map(workspace.stops.map((stop) => [stop.id, stop]));
  const routeById = new Map(workspace.routes.map((route) => [route.id, route]));
  const classById = new Map(workspace.classes.map((cls) => [cls.id, cls]));

  /** Name lookups are lower-cased and collision-aware — see `resolveByName`. */
  const stopsByName = groupBy(workspace.stops, (stop) => norm(stop.name));
  const classesByName = groupBy(workspace.classes, (cls) => norm(cls.name));
  const routesByName = groupBy(workspace.routes, (route) =>
    norm(route.code ? `${route.code}` : route.name),
  );
  const routesByPlainName = groupBy(workspace.routes, (route) => norm(route.name));

  const body = grid.slice(headerIndex + 1);
  if (body.length > MAX_PRICING_ROWS) {
    return {
      ...empty,
      fatal: `That file has ${body.length.toLocaleString('en-IN')} rows. The most one upload may carry is ${MAX_PRICING_ROWS.toLocaleString('en-IN')}.`,
    };
  }

  const rows: ReadPricingRow[] = [];
  /** (stopId, classId) already seen, so one cell cannot be priced twice. */
  const seen = new Map<string, number>();

  body.forEach((cells, offset) => {
    const line = headerIndex + offset + 2; // 1-based, and past the header
    const text = (index: number) => (index >= 0 ? (cells[index] ?? '').trim() : '');

    if (cells.every((cell) => (cell ?? '').trim() === '')) return;

    const routeLabel = text(at.route) || text(at.routeCode);
    const stopLabel = text(at.stop);
    const classLabel = text(at.className);

    const row: ReadPricingRow = {
      line,
      route: routeLabel,
      stop: stopLabel,
      className: classLabel,
      status: 'error',
      message: null,
      total: 0,
      wasTotal: 0,
    };

    /* ---- Which stop ----------------------------------------------------- */

    let stop = stopById.get(text(at.stopId)) ?? null;
    if (!stop && text(at.stopId)) {
      rows.push({ ...row, message: 'That Stop ID is not a stop at this school. Do not edit the ID columns.' });
      return;
    }
    if (!stop) {
      const routeId = text(at.routeId);
      const route =
        routeById.get(routeId) ??
        resolveByName(routesByName, routeLabel) ??
        resolveByName(routesByPlainName, routeLabel);

      const candidates = stopsByName.get(norm(stopLabel)) ?? [];
      const narrowed = route ? candidates.filter((s) => s.routeId === route.id) : candidates;

      if (narrowed.length === 0) {
        rows.push({
          ...row,
          message: stopLabel
            ? `No stop called “${stopLabel}”${route ? ` on ${route.name}` : ''}.`
            : 'This row names no stop.',
        });
        return;
      }
      if (narrowed.length > 1) {
        rows.push({
          ...row,
          message: `“${stopLabel}” is the name of ${narrowed.length} stops. Add the Route column so the row says which one.`,
        });
        return;
      }
      stop = narrowed[0];
    }

    const stopRoute = routeById.get(stop.routeId);
    row.route = stopRoute?.name ?? row.route;
    row.stop = stop.name;

    /* ---- Which class ---------------------------------------------------- */

    let cls = classById.get(text(at.classId)) ?? null;
    if (!cls && text(at.classId)) {
      rows.push({
        ...row,
        message:
          'That Class ID is not a class this school bills transport for. Do not edit the ID columns.',
      });
      return;
    }
    if (!cls) {
      const candidates = classesByName.get(norm(classLabel)) ?? [];
      if (candidates.length === 0) {
        rows.push({
          ...row,
          message: classLabel
            ? `“${classLabel}” is not a class with transport instalments mapped. Map it in Fee Settings, or remove the row.`
            : 'This row names no class.',
        });
        return;
      }
      if (candidates.length > 1) {
        rows.push({
          ...row,
          message: `${candidates.length} classes are called “${classLabel}”. Keep the Class ID column so the row says which one.`,
        });
        return;
      }
      cls = candidates[0];
    }
    row.className = cls.name;

    /* ---- One row per cell ----------------------------------------------- */

    const key = `${stop.id}:${cls.id}`;
    const previous = seen.get(key);
    if (previous !== undefined) {
      rows.push({
        ...row,
        message: `${cls.name} at ${stop.name} is already priced on row ${previous}. Two rows cannot price the same stop and class.`,
      });
      return;
    }
    seen.set(key, line);

    /* ---- The money ------------------------------------------------------ */

    const amounts: Record<string, number> = {};
    let typedSomething = false;
    let problem: string | null = null;

    for (const [index, inst] of instalmentAt) {
      const raw = text(index);
      const billable = isBillable(workspace, cls, inst);

      if (!billable) {
        // NA is what we wrote there; anything else is somebody typing into a
        // column this class is not billed in, which must not be silent.
        if (raw !== '' && norm(raw) !== norm(NA_CELL)) {
          problem = `${cls.name} is not billed in ${inst.name}, so that cell must stay ${NA_CELL}. Change the mapping in Fee Settings if it should be.`;
          break;
        }
        continue;
      }

      if (raw === '' || norm(raw) === norm(NA_CELL)) {
        // Blank on a billable cell means zero — "this class pays nothing in
        // this instalment" is a real answer, and the row's other cells decide
        // whether anything was typed at all.
        amounts[inst.id] = 0;
        continue;
      }

      const value = readAmount(raw);
      if (value === null) {
        problem = `“${raw}” under ${inst.name} is not an amount.`;
        break;
      }
      if (value < 0) {
        problem = `${inst.name} cannot be negative.`;
        break;
      }
      if (value > MAX_INSTALMENT_AMOUNT) {
        problem = `${inst.name} is ${formatRupees(value)}, over the ${formatRupees(MAX_INSTALMENT_AMOUNT)} ceiling. Check for a stray digit.`;
        break;
      }
      amounts[inst.id] = value;
      typedSomething = true;
    }

    if (problem) {
      rows.push({ ...row, message: problem });
      return;
    }

    /* ---- What it was, and whether it moved ------------------------------ */

    let wasTotal = 0;
    let same = true;
    for (const inst of workspace.installments) {
      if (!isBillable(workspace, cls, inst)) continue;
      const before = currentAmount(workspace, stop.id, cls, inst.id);
      wasTotal += before;
      if ((amounts[inst.id] ?? 0) !== before) same = false;
    }

    const total = Object.values(amounts).reduce((sum, value) => sum + value, 0);
    row.total = total;
    row.wasTotal = wasTotal;

    if (same) {
      // Nothing typed and nothing stored is a blank row somebody left alone;
      // nothing typed but something stored is a row that matches. Both are
      // "leave it as it is", and the wording is the only difference.
      row.status = total === 0 && !typedSomething && wasTotal === 0 ? 'skip' : 'unchanged';
      row.message = row.status === 'skip' ? 'Blank, and unpriced today.' : 'Same as the saved price.';
      rows.push(row);
      return;
    }

    row.status = 'ready';
    row.message = null;
    row.payload = { line, stopId: stop.id, classId: cls.id, amounts };
    rows.push(row);
  });

  if (rows.length === 0) {
    return {
      ...empty,
      ignored,
      fatal: 'That sheet has a header but no rows under it.',
    };
  }

  const ready = rows.filter((row) => row.status === 'ready');

  return {
    rows,
    fatal: null,
    ignored,
    ready: ready.length,
    unchanged: rows.filter((row) => row.status === 'unchanged').length,
    skipped: rows.filter((row) => row.status === 'skip').length,
    errors: rows.filter((row) => row.status === 'error').length,
    total: ready.reduce((sum, row) => sum + row.total, 0),
    wasTotal: ready.reduce((sum, row) => sum + row.wasTotal, 0),
  };
}

/* -------------------------------------------------------------------------- */
/* Small readers                                                              */
/* -------------------------------------------------------------------------- */

/**
 * An amount as a person wrote it.
 *
 * Accepts what a school actually types: `1500`, `1,500`, `₹1,500`, `1500.00`,
 * and the `'-117` a CSV writer produces when it defuses a leading minus (see
 * the CSV rules — every importer needs that inverse). Refuses anything else,
 * because a silent zero is the failure this whole file exists to prevent.
 */
export function readAmount(cell: string): number | null {
  const cleaned = cell
    .replace(/^'/, '')
    .replace(/[₹,\s]/g, '')
    .trim();
  if (cleaned === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;

  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  // Fees are whole rupees in this product; a stray paise is rounded rather
  // than refused, because refusing 1500.004 helps nobody.
  return Math.round(value);
}

/**
 * The header row, found rather than assumed.
 *
 * The template has a band above the headings, and a school that pasted the
 * columns into a fresh sheet has neither. So the first row carrying both Stop
 * and Class wins, whichever row that turns out to be.
 */
export function findHeaderRow(grid: string[][]): number {
  for (let index = 0; index < Math.min(grid.length, 20); index += 1) {
    const cells = grid[index].map((cell) => norm(cell));
    if (cells.includes('stop') && cells.includes('class')) return index;
  }
  return -1;
}

function norm(value: string): string {
  return (value ?? '').trim().toLowerCase();
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = map.get(k);
    if (bucket) bucket.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** One match, or null — an ambiguous name is not a match. */
function resolveByName<T>(index: Map<string, T[]>, label: string): T | null {
  const found = index.get(norm(label));
  return found && found.length === 1 ? found[0] : null;
}

export function formatRupees(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

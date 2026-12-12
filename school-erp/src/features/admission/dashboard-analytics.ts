import { ADMISSION_STAGES } from '@/features/admission/constants';
import { createClient } from '@/lib/supabase/server';
import type {
  AdmissionEvaluationVerdict,
  AdmissionOutcome,
  AdmissionStage,
  DashPoint,
  DocumentStatus,
} from '@/types/database';

/**
 * What the admission dashboard knows beyond `admission_dashboard()`.
 *
 * The RPC counts the season: how many, at which stage, from where. That answers
 * "how big is it" and stops. Everything here answers "how is it going" — which
 * sources actually convert rather than merely arrive, how long a record sits
 * before somebody touches it, whether the entrance papers have been marked,
 * which class is oversubscribed. Those are the questions a head of admissions
 * brings to a dashboard, and none of them can be read off a total.
 *
 * Computed here rather than in SQL on purpose. Every figure below is derived
 * from rows the caller can already see — the same enquiries the pipeline lists
 * — so nothing needs a `security definer` function to widen its view, and a
 * reader whose RLS hides half the season gets an honest half rather than a
 * total they are not entitled to. The cost is one pass per metric over an array
 * the page has already fetched, which is nothing next to a round trip.
 */

/** The enquiry columns the analysis needs. Selected once, read many times. */
export interface SeasonEnquiry {
  id: string;
  student_name: string;
  enquiry_no: string | null;
  class_applied: string | null;
  gender: string | null;
  source: string | null;
  status: AdmissionStage;
  outcome: AdmissionOutcome | null;
  submitted_online: boolean;
  previous_school: string | null;
  follow_up_date: string | null;
  date_of_admission: string | null;
  student_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface SourcePerformance {
  name: string;
  enquiries: number;
  converted: number;
  /** Converted as a share of that source's own enquiries, 0–1. */
  rate: number;
}

export interface ClassPressure {
  name: string;
  applicants: number;
  confirmed: number;
  capacity: number | null;
  admissionOpen: boolean;
  /** Applicants per published seat. Null where no capacity is published. */
  ratio: number | null;
}

export interface StageAge {
  stage: AdmissionStage;
  /** Records sitting in this stage with no decision recorded yet. */
  open: number;
  /** Median days since the record was last touched. Null when nothing is open. */
  medianDays: number | null;
  /** Of those, how many have not been touched in a fortnight. */
  stale: number;
}

export interface StalledEnquiry {
  id: string;
  name: string;
  enquiryNo: string | null;
  className: string | null;
  stage: AdmissionStage;
  days: number;
}

export interface DocumentCompliance {
  /** Applicants who have at least one document row against them. */
  tracked: number;
  collected: number;
  softCopy: number;
  pending: number;
  /** Applicants with nothing still pending. */
  complete: number;
}

export interface EvaluationSummary {
  candidates: number;
  /** Papers fully marked. */
  marked: number;
  passed: number;
  failed: number;
  inProgress: number;
  /** Mean percent across marked candidates, or null before anything is marked. */
  averagePercent: number | null;
  /** Marked candidates grouped into ten-point bands, high to low. */
  bands: DashPoint[];
}

export interface FollowupLoad {
  dueToday: number;
  dueThisWeek: number;
  overdue: number;
  /** Overdue by more than a week — the ones that have stopped being a slip. */
  overdueLong: number;
  /** Follow-up notes actually written in the last thirty days. */
  loggedRecently: number;
}

/**
 * One class's applicants, split by the step they have reached.
 *
 * Shaped for `StackedBars` — a `label` and named segments — because the whole
 * point is one column per class with the stages stacked inside it. The stages
 * are in PIPELINE order in every group, which is what lets the reader compare
 * the height of "still an enquiry" across ten classes at a glance; sorting each
 * column by size would make the same colour sit at a different height in every
 * one and destroy the comparison.
 */
export interface ClassStageSplit {
  label: string;
  segments: { name: string; value: number }[];
  total: number;
}

export interface AdmissionAnalytics {
  sources: SourcePerformance[];
  classes: ClassPressure[];
  /** Where each class's applicants have got to — see [ClassStageSplit]. */
  stageByClass: ClassStageSplit[];
  classConversion: SourcePerformance[];
  gender: { label: string; value: number }[];
  channel: { online: number; counter: number };
  stageAges: StageAge[];
  stalled: StalledEnquiry[];
  /** Days from first contact to a decision being recorded. */
  decisionDays: { median: number; fastest: number; slowest: number; sample: number } | null;
  documents: DocumentCompliance;
  evaluation: EvaluationSummary;
  followups: FollowupLoad;
  feeders: DashPoint[];
  siblings: { strong: number; possible: number; unmatched: number };
  /** Enquiries per week over the last twelve weeks, oldest first. */
  weekly: DashPoint[];
}

/* -------------------------------------------------------------------------- */
/* Small arithmetic                                                            */
/* -------------------------------------------------------------------------- */

const DAY = 86_400_000;

/** Whole days between two instants, never negative. */
function daysBetween(from: string, to: number): number {
  return Math.max(0, Math.floor((to - new Date(from).getTime()) / DAY));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/**
 * A record nobody has decided about yet.
 *
 * Shortlisted and waitlisted count as undecided on purpose: both are holding
 * positions, and a waitlist that nobody revisits is precisely the thing this
 * dashboard exists to surface. Only confirmed and rejected are finished.
 */
function isOpen(enquiry: SeasonEnquiry): boolean {
  return enquiry.outcome !== 'confirmed' && enquiry.outcome !== 'rejected';
}

function isConverted(enquiry: SeasonEnquiry): boolean {
  return enquiry.outcome === 'confirmed' || enquiry.student_id !== null;
}

/**
 * Postgrest sends `in` lists in the query string, so a season of two thousand
 * applicants would build a URL no server will accept. Every child table is read
 * in slices for that reason, not for throughput.
 */
const SLICE = 300;

function slices<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += SLICE) {
    out.push(items.slice(index, index + SLICE));
  }
  return out;
}

async function readInSlices<Row>(
  ids: string[],
  read: (slice: string[]) => PromiseLike<{ data: Row[] | null }>,
): Promise<Row[]> {
  if (ids.length === 0) return [];
  const pages = await Promise.all(slices(ids).map((slice) => read(slice)));
  return pages.flatMap((page) => page.data ?? []);
}

/* -------------------------------------------------------------------------- */
/* The analysis                                                                */
/* -------------------------------------------------------------------------- */

export async function getAdmissionAnalytics(
  enquiries: SeasonEnquiry[],
  sessionId: string | null,
): Promise<AdmissionAnalytics> {
  const supabase = await createClient();
  const ids = enquiries.map((row) => row.id);
  const now = Date.now();

  const classesQuery = sessionId
    ? supabase
        .from('classes')
        .select('id, name, total_capacity, admission_open, sort_order')
        .eq('academic_session_id', sessionId)
        .order('sort_order')
    : null;

  const [documents, evaluations, followups, siblingRows, classRows] = await Promise.all([
    readInSlices<{ enquiry_id: string; status: DocumentStatus }>(ids, (slice) =>
      supabase.from('admission_enquiry_documents').select('enquiry_id, status').in('enquiry_id', slice),
    ),
    readInSlices<{
      enquiry_id: string;
      percent: number;
      papers: number;
      entered: number;
      verdict: AdmissionEvaluationVerdict;
    }>(ids, (slice) =>
      supabase
        .from('vw_admission_evaluation')
        .select('enquiry_id, percent, papers, entered, verdict')
        .in('enquiry_id', slice),
    ),
    readInSlices<{ enquiry_id: string; followed_on: string }>(ids, (slice) =>
      supabase
        .from('admission_enquiry_followups')
        .select('enquiry_id, followed_on')
        .in('enquiry_id', slice)
        .gte('followed_on', new Date(now - 30 * DAY).toISOString().slice(0, 10)),
    ),
    readInSlices<{ enquiry_id: string; confidence: 'strong' | 'possible' }>(ids, (slice) =>
      supabase.from('admission_enquiry_siblings').select('enquiry_id, confidence').in('enquiry_id', slice),
    ),
    classesQuery ? classesQuery.then((result) => result.data ?? []) : Promise.resolve([]),
  ]);

  return {
    sources: sourcePerformance(enquiries),
    classes: classPressure(enquiries, classRows),
    stageByClass: stageByClass(enquiries, classRows),
    classConversion: classConversion(enquiries),
    gender: genderSplit(enquiries),
    channel: {
      online: enquiries.filter((row) => row.submitted_online).length,
      counter: enquiries.filter((row) => !row.submitted_online).length,
    },
    stageAges: stageAges(enquiries, now),
    stalled: stalled(enquiries, now),
    decisionDays: decisionDays(enquiries),
    documents: documentCompliance(documents),
    evaluation: evaluationSummary(evaluations),
    followups: followupLoad(enquiries, followups, now),
    feeders: feeders(enquiries),
    siblings: siblingSplit(enquiries, siblingRows),
    weekly: weekly(enquiries, now),
  };
}

/* -------------------------------------------------------------------------- */

/**
 * Volume and conversion side by side, because the two rank differently and the
 * gap between the rankings is the whole finding. Walk-ins are almost always the
 * largest source and almost never the best one; a school that only ever sees
 * the volume chart keeps buying the advertising that fills the top of the
 * funnel and never the referral scheme that fills the bottom.
 */
function sourcePerformance(enquiries: SeasonEnquiry[]): SourcePerformance[] {
  const tally = new Map<string, { enquiries: number; converted: number }>();

  for (const enquiry of enquiries) {
    const name = enquiry.source?.trim() || 'Not recorded';
    const row = tally.get(name) ?? { enquiries: 0, converted: 0 };
    row.enquiries += 1;
    if (isConverted(enquiry)) row.converted += 1;
    tally.set(name, row);
  }

  return [...tally.entries()]
    .map(([name, row]) => ({ name, ...row, rate: row.converted / row.enquiries }))
    .sort((a, b) => b.enquiries - a.enquiries)
    .slice(0, 8);
}

function classConversion(enquiries: SeasonEnquiry[]): SourcePerformance[] {
  const tally = new Map<string, { enquiries: number; converted: number }>();

  for (const enquiry of enquiries) {
    const name = enquiry.class_applied?.trim() || 'Class not stated';
    const row = tally.get(name) ?? { enquiries: 0, converted: 0 };
    row.enquiries += 1;
    if (isConverted(enquiry)) row.converted += 1;
    tally.set(name, row);
  }

  return [...tally.entries()]
    .map(([name, row]) => ({ name, ...row, rate: row.converted / row.enquiries }))
    .sort((a, b) => b.enquiries - a.enquiries)
    .slice(0, 10);
}

/**
 * Demand against published capacity, in the school's own class order.
 *
 * Matched on the class NAME, because that is what a parent's enquiry carries —
 * `class_applied` is the text on the form. A class the school does not run
 * therefore contributes no row here, which is right: capacity is a statement
 * about classes that exist.
 */
function classPressure(
  enquiries: SeasonEnquiry[],
  classRows: { name: string; total_capacity: number | null; admission_open: boolean }[],
): ClassPressure[] {
  const applicants = new Map<string, number>();
  const confirmed = new Map<string, number>();

  for (const enquiry of enquiries) {
    const name = enquiry.class_applied?.trim();
    if (!name) continue;
    applicants.set(name, (applicants.get(name) ?? 0) + 1);
    if (isConverted(enquiry)) confirmed.set(name, (confirmed.get(name) ?? 0) + 1);
  }

  return classRows
    .map((row) => {
      const count = applicants.get(row.name) ?? 0;
      const capacity = row.total_capacity && row.total_capacity > 0 ? row.total_capacity : null;
      return {
        name: row.name,
        applicants: count,
        confirmed: confirmed.get(row.name) ?? 0,
        capacity,
        admissionOpen: row.admission_open,
        ratio: capacity ? count / capacity : null,
      };
    })
    .filter((row) => row.applicants > 0 || row.capacity !== null);
}

/**
 * Each class as a column, its applicants stacked by the step they have reached.
 *
 * ── The question it answers ────────────────────────────────────────────────
 * "Demand by class" says how many want in; "Seat pressure" says how many seats
 * there are. Neither says how far along any of them are — so a class with
 * thirty applicants all still sitting at Enquiry and a class with thirty at
 * Confirmation read identically on both, though one is a month of work and the
 * other is a morning of admission numbers.
 *
 * ── Ordered in the class's own order, not by size ──────────────────────────
 * `classRows` arrives sorted by `sort_order`, which is the order a school
 * writes its own class list in — Nursery before Grade 1 before Grade 10. A
 * chart of classes sorted by volume makes the reader find each class before
 * they can read it, every time the numbers move.
 *
 * Classes with nobody applying are dropped. A column of zero height carries a
 * label and no information, and ten of them push the classes that do have
 * applicants into a third of the panel.
 */
function stageByClass(
  enquiries: SeasonEnquiry[],
  classRows: { name: string }[],
): ClassStageSplit[] {
  const byClass = new Map<string, Map<AdmissionStage, number>>();

  for (const enquiry of enquiries) {
    const name = enquiry.class_applied?.trim();
    if (!name) continue;
    const stages = byClass.get(name) ?? new Map<AdmissionStage, number>();
    stages.set(enquiry.status, (stages.get(enquiry.status) ?? 0) + 1);
    byClass.set(name, stages);
  }

  /*
   * The school's class order first, then any class named on an enquiry that is
   * not on the class list — a parent who wrote a class the school does not
   * keep. Those go last rather than being dropped: they are real applicants,
   * and a funnel that silently omits them does not add up to the total above it.
   */
  const ordered = [
    ...classRows.map((row) => row.name).filter((name) => byClass.has(name)),
    ...[...byClass.keys()].filter((name) => !classRows.some((row) => row.name === name)),
  ];

  return ordered.map((name) => {
    const stages = byClass.get(name)!;
    const segments = ADMISSION_STAGES.map((stage) => ({
      name: stage,
      value: stages.get(stage) ?? 0,
    }));
    return {
      label: name,
      segments,
      total: segments.reduce((sum, segment) => sum + segment.value, 0),
    };
  });
}

/**
 * Gender is free text on the enquiry form — schools type "Male", "male", "M".
 * Folded case-insensitively rather than shown as written, because three
 * spellings of one answer is a data-entry report, not a demographic.
 */
function genderSplit(enquiries: SeasonEnquiry[]): { label: string; value: number }[] {
  const tally = new Map<string, number>();

  for (const enquiry of enquiries) {
    const raw = enquiry.gender?.trim().toLowerCase();
    const label = !raw
      ? 'Not recorded'
      : raw.startsWith('m')
        ? 'Boys'
        : raw.startsWith('f')
          ? 'Girls'
          : 'Other';
    tally.set(label, (tally.get(label) ?? 0) + 1);
  }

  const order = ['Boys', 'Girls', 'Other', 'Not recorded'];
  return order
    .filter((label) => tally.has(label))
    .map((label) => ({ label, value: tally.get(label)! }));
}

/**
 * How long undecided records have been sitting, per stage.
 *
 * Measured from `updated_at`, which is "when anybody last touched this", not
 * "when it entered this stage" — there is no column for the latter. That makes
 * the figure a floor rather than an exact age, and the panel says so. It is
 * still the number that matters: a record nobody has edited in three weeks is
 * neglected whether or not it changed stage on the way in.
 */
function stageAges(enquiries: SeasonEnquiry[], now: number): StageAge[] {
  return ADMISSION_STAGES.map((stage) => {
    const open = enquiries.filter((row) => row.status === stage && isOpen(row));
    const ages = open.map((row) => daysBetween(row.updated_at, now));
    return {
      stage,
      open: open.length,
      medianDays: median(ages),
      stale: ages.filter((days) => days >= 14).length,
    };
  });
}

function stalled(enquiries: SeasonEnquiry[], now: number): StalledEnquiry[] {
  return enquiries
    .filter(isOpen)
    .map((row) => ({
      id: row.id,
      name: row.student_name,
      enquiryNo: row.enquiry_no,
      className: row.class_applied,
      stage: row.status,
      days: daysBetween(row.updated_at, now),
    }))
    .filter((row) => row.days >= 7)
    .sort((a, b) => b.days - a.days)
    .slice(0, 6);
}

/**
 * First contact to decision, in days.
 *
 * A confirmed record is dated by its admission date, which is exact. A rejected
 * one has no decision column at all, so it falls back to `updated_at` — the
 * moment the rejection was typed, give or take any later edit. Both are stated
 * as one median because a school comparing seasons wants one number, and the
 * approximation moves it by hours, not weeks.
 */
function decisionDays(
  enquiries: SeasonEnquiry[],
): { median: number; fastest: number; slowest: number; sample: number } | null {
  const spans = enquiries
    .filter((row) => !isOpen(row))
    .map((row) => daysBetween(row.created_at, new Date(row.date_of_admission ?? row.updated_at).getTime()))
    .filter((days) => Number.isFinite(days));

  if (spans.length === 0) return null;

  return {
    median: median(spans)!,
    fastest: Math.min(...spans),
    slowest: Math.max(...spans),
    sample: spans.length,
  };
}

function documentCompliance(rows: { enquiry_id: string; status: DocumentStatus }[]): DocumentCompliance {
  const pendingBy = new Map<string, number>();
  const tracked = new Set<string>();
  let collected = 0;
  let softCopy = 0;
  let pending = 0;

  for (const row of rows) {
    tracked.add(row.enquiry_id);
    if (row.status === 'collected') collected += 1;
    else if (row.status === 'soft_copy') softCopy += 1;
    else {
      pending += 1;
      pendingBy.set(row.enquiry_id, (pendingBy.get(row.enquiry_id) ?? 0) + 1);
    }
  }

  return {
    tracked: tracked.size,
    collected,
    softCopy,
    pending,
    complete: [...tracked].filter((id) => !pendingBy.has(id)).length,
  };
}

/**
 * The entrance papers. `vw_admission_evaluation` has already applied the class
 * rule — pass mark, and whether every subject must be cleared — so the verdict
 * here is the same verdict the candidate's own Evaluation tab shows.
 */
function evaluationSummary(
  rows: { percent: number; papers: number; entered: number; verdict: AdmissionEvaluationVerdict }[],
): EvaluationSummary {
  const marked = rows.filter((row) => row.verdict === 'pass' || row.verdict === 'fail');
  const bands = new Map<string, number>();

  for (const row of marked) {
    const floor = Math.min(90, Math.max(0, Math.floor(row.percent / 10) * 10));
    bands.set(`${floor}–${floor + 9}%`, (bands.get(`${floor}–${floor + 9}%`) ?? 0) + 1);
  }

  return {
    candidates: rows.length,
    marked: marked.length,
    passed: rows.filter((row) => row.verdict === 'pass').length,
    failed: rows.filter((row) => row.verdict === 'fail').length,
    inProgress: rows.filter((row) => row.verdict === 'in_progress').length,
    averagePercent: marked.length
      ? Math.round((marked.reduce((sum, row) => sum + row.percent, 0) / marked.length) * 10) / 10
      : null,
    bands: [...bands.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => Number.parseInt(b.label, 10) - Number.parseInt(a.label, 10)),
  };
}

function followupLoad(
  enquiries: SeasonEnquiry[],
  logged: { followed_on: string }[],
  now: number,
): FollowupLoad {
  const today = new Date(now).toISOString().slice(0, 10);
  const weekEnd = new Date(now + 7 * DAY).toISOString().slice(0, 10);
  const weekAgo = new Date(now - 7 * DAY).toISOString().slice(0, 10);

  const dated = enquiries.filter((row) => isOpen(row) && row.follow_up_date);

  return {
    dueToday: dated.filter((row) => row.follow_up_date === today).length,
    dueThisWeek: dated.filter((row) => row.follow_up_date! > today && row.follow_up_date! <= weekEnd)
      .length,
    overdue: dated.filter((row) => row.follow_up_date! < today).length,
    overdueLong: dated.filter((row) => row.follow_up_date! < weekAgo).length,
    loggedRecently: logged.length,
  };
}

/**
 * Where the children are coming from. Free text, so it is trimmed and folded
 * case-insensitively but otherwise left as written — a school knows its own
 * feeder schools by the names its parents use for them.
 */
function feeders(enquiries: SeasonEnquiry[]): DashPoint[] {
  const tally = new Map<string, { label: string; value: number }>();

  for (const enquiry of enquiries) {
    const name = enquiry.previous_school?.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const row = tally.get(key) ?? { label: name, value: 0 };
    row.value += 1;
    tally.set(key, row);
  }

  return [...tally.values()].sort((a, b) => b.value - a.value).slice(0, 8);
}

function siblingSplit(
  enquiries: SeasonEnquiry[],
  rows: { enquiry_id: string; confidence: 'strong' | 'possible' }[],
): { strong: number; possible: number; unmatched: number } {
  const best = new Map<string, 'strong' | 'possible'>();
  for (const row of rows) {
    if (row.confidence === 'strong' || !best.has(row.enquiry_id)) best.set(row.enquiry_id, row.confidence);
  }

  const strong = [...best.values()].filter((value) => value === 'strong').length;
  const possible = best.size - strong;
  return { strong, possible, unmatched: Math.max(0, enquiries.length - best.size) };
}

/**
 * Twelve weeks of intake, oldest first. Weeks rather than months because a
 * season is short: by the time a monthly chart has three bars the admission
 * window is over, and a rush that lasted a fortnight is invisible in it.
 */
function weekly(enquiries: SeasonEnquiry[], now: number): DashPoint[] {
  const buckets: DashPoint[] = [];
  const starts: number[] = [];

  // Anchor on the current week's Monday so the last bar is the week in progress.
  const anchor = new Date(now);
  anchor.setHours(0, 0, 0, 0);
  anchor.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7));

  for (let back = 11; back >= 0; back -= 1) {
    const start = new Date(anchor);
    start.setDate(start.getDate() - back * 7);
    starts.push(start.getTime());
    buckets.push({
      label: start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
      value: 0,
    });
  }

  for (const enquiry of enquiries) {
    const at = new Date(enquiry.created_at).getTime();
    if (at < starts[0]) continue;
    for (let index = starts.length - 1; index >= 0; index -= 1) {
      if (at >= starts[index]) {
        buckets[index].value += 1;
        break;
      }
    }
  }

  return buckets;
}

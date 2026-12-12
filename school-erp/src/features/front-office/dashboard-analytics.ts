import { createClient } from '@/lib/supabase/server';

/**
 * What the front-office dashboard knows beyond who is on campus right now.
 *
 * The desk's own screen answers *now* — who is in the building, what is
 * overdue, which passes are unsigned. That is the right lead, and it cannot
 * answer the question the office asks at the end of a week: *is today busy?*
 * Eleven visitors before lunch means one thing in a school that averages six and
 * another in one that averages forty.
 *
 * ── An open gate pass is not a queue length ────────────────────────────────
 * A pass pending approval and a pass approved but not yet used are both "open"
 * in ordinary speech and are two entirely different problems: one is waiting on
 * a person, the other is waiting on a child walking out of the gate. They are
 * counted separately throughout.
 *
 * ── SLA is computed, not stored ────────────────────────────────────────────
 * An enquiry is overdue when `sla_due_at` is behind us and it is still open.
 * Nothing writes a status when that moment passes, so anything reading a stored
 * flag would report a queue that was accurate whenever it was last touched.
 */

/** How far back the daily figures look. */
export const WINDOW_DAYS = 30;

const DAY = 86_400_000;

export interface FrontOfficeDashboardAnalytics {
  /** Visitor check-ins per day across the window, oldest first. */
  visitorTrend: { label: string; value: number }[];
  /** Gate passes issued per day across the window, oldest first. */
  passTrend: { label: string; value: number }[];
  /** Why visitors came, where a purpose was recorded. */
  purposes: { name: string; value: number }[];
  /** Visitor logs in the window by their current state. */
  visitorStatus: Record<string, number>;
  /** Gate passes in the window by status. */
  passStatus: Record<string, number>;
  /** Enquiries in the window by type, and by status. */
  enquiryTypes: { name: string; value: number }[];
  enquiryStatus: Record<string, number>;
  /** Open enquiries whose SLA has already passed. */
  slaBreached: number;
  /** Open enquiries due within the next 24 hours. */
  slaDueSoon: number;
  /** Totals across the window. */
  totals: { visitors: number; passes: number; enquiries: number };
  /** People the school has refused entry to. */
  blacklisted: number;
  /** Busiest hour of the day for check-ins, as a 24-hour number. */
  peakHour: number | null;
  /**
   * Check-ins by hour of day, trimmed to the hours the desk was actually open.
   *
   * The full 24 points are not what anybody wants to look at: a school gate is
   * shut for fourteen of them, and plotting the shut hours flattens the rush
   * into the middle of a mostly empty chart. So the series runs from the first
   * hour with a visitor in it to the last, and a quiet hour INSIDE that span is
   * kept — a lull at noon is a real feature of the day, where 3am is not.
   */
  visitorsByHour: { label: string; value: number }[];
}

export async function loadFrontOfficeDashboardAnalytics(
  schoolId: string,
): Promise<FrontOfficeDashboardAnalytics> {
  const supabase = await createClient();
  const since = new Date(Date.now() - WINDOW_DAYS * DAY).toISOString();

  const [logs, passes, enquiries, blacklist] = await Promise.all([
    supabase
      .from('front_office_visitor_logs')
      .select('id, check_in_at, purpose, status')
      .eq('school_id', schoolId)
      .gte('check_in_at', since)
      .limit(4000),
    supabase
      .from('front_office_gate_passes')
      .select('id, created_at, status')
      .eq('school_id', schoolId)
      .gte('created_at', since)
      .limit(4000),
    supabase
      .from('front_office_enquiries')
      .select('id, created_at, type, status, sla_due_at')
      .eq('school_id', schoolId)
      .gte('created_at', since)
      .limit(4000),
    supabase.from('front_office_blacklist').select('id').eq('school_id', schoolId),
  ]);

  const emptyDays = () => {
    const days = new Map<string, number>();
    for (let i = WINDOW_DAYS - 1; i >= 0; i -= 1) {
      days.set(new Date(Date.now() - i * DAY).toISOString().slice(0, 10), 0);
    }
    return days;
  };

  const toSeries = (days: Map<string, number>) =>
    [...days.entries()].map(([day, value]) => ({
      label: new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        timeZone: 'UTC',
      }),
      value,
    }));

  /* ---- Visitors ----------------------------------------------------------- */

  const visitorDays = emptyDays();
  const purposeCounts = new Map<string, number>();
  const visitorStatus: Record<string, number> = {};
  const hours = new Array<number>(24).fill(0);

  for (const log of logs.data ?? []) {
    const key = log.check_in_at.slice(0, 10);
    if (visitorDays.has(key)) visitorDays.set(key, (visitorDays.get(key) ?? 0) + 1);
    visitorStatus[log.status] = (visitorStatus[log.status] ?? 0) + 1;

    const purpose = log.purpose?.trim();
    if (purpose) {
      const name = purpose.charAt(0).toUpperCase() + purpose.slice(1).toLowerCase();
      purposeCounts.set(name, (purposeCounts.get(name) ?? 0) + 1);
    }

    hours[new Date(log.check_in_at).getHours()] += 1;
  }

  const busiest = hours.reduce(
    (best, count, hour) => (count > hours[best] ? hour : best),
    0,
  );

  // Trim to the open span rather than to the non-zero hours: see the note on
  // `visitorsByHour`. `findIndex`/`findLastIndex` both return -1 on an all-zero
  // day, which the slice below turns into an empty series — the honest answer
  // when nobody signed in at all.
  const firstHour = hours.findIndex((count) => count > 0);
  const lastHour = hours.findLastIndex((count) => count > 0);
  const visitorsByHour =
    firstHour === -1
      ? []
      : hours.slice(firstHour, lastHour + 1).map((count, index) => ({
          label: `${String(firstHour + index).padStart(2, '0')}:00`,
          value: count,
        }));

  /* ---- Passes and enquiries ------------------------------------------------ */

  const passDays = emptyDays();
  const passStatus: Record<string, number> = {};
  for (const pass of passes.data ?? []) {
    const key = pass.created_at.slice(0, 10);
    if (passDays.has(key)) passDays.set(key, (passDays.get(key) ?? 0) + 1);
    passStatus[pass.status] = (passStatus[pass.status] ?? 0) + 1;
  }

  const now = Date.now();
  const enquiryTypeCounts = new Map<string, number>();
  const enquiryStatus: Record<string, number> = {};
  let slaBreached = 0;
  let slaDueSoon = 0;

  for (const enquiry of enquiries.data ?? []) {
    enquiryTypeCounts.set(enquiry.type, (enquiryTypeCounts.get(enquiry.type) ?? 0) + 1);
    enquiryStatus[enquiry.status] = (enquiryStatus[enquiry.status] ?? 0) + 1;

    const open = enquiry.status === 'new' || enquiry.status === 'in_progress';
    if (!open || !enquiry.sla_due_at) continue;
    const due = new Date(enquiry.sla_due_at).getTime();
    if (due < now) slaBreached += 1;
    else if (due - now <= DAY) slaDueSoon += 1;
  }

  const rank = (counts: Map<string, number>, take: number) =>
    [...counts.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
      .slice(0, take);

  return {
    visitorTrend: toSeries(visitorDays),
    passTrend: toSeries(passDays),
    purposes: rank(purposeCounts, 8),
    visitorStatus,
    passStatus,
    enquiryTypes: rank(enquiryTypeCounts, 8),
    enquiryStatus,
    slaBreached,
    slaDueSoon,
    totals: {
      visitors: (logs.data ?? []).length,
      passes: (passes.data ?? []).length,
      enquiries: (enquiries.data ?? []).length,
    },
    blacklisted: (blacklist.data ?? []).length,
    peakHour: (logs.data ?? []).length > 0 ? busiest : null,
    visitorsByHour,
  };
}

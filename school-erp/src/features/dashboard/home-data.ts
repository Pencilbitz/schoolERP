import 'server-only';

import { canView, type AccessContext } from '@/lib/auth/permissions';
import { schoolToday, startOfMonth } from '@/lib/school-time';
import { inTransportYear } from '@/features/transport/year-scope';
import { createClient } from '@/lib/supabase/server';
import type {
  CommunicationChannel,
  CommunicationStatus,
  HolidayType,
} from '@/types/database';

/**
 * The five things the school dashboard shows that no module RPC returns.
 *
 * ── Why this is a second loader rather than more of `overview-data` ─────────
 * `loadSchoolOverview` reads the modules' own aggregate functions and nothing
 * else — one RPC per module, each of them the same function that module's own
 * dashboard reads, which is what keeps a figure here equal to the figure there.
 * The panels below have no such function behind them. An upcoming event is four
 * columns of `holidays`; a receipt row is four columns of `fee_receipts`. Adding
 * them to the RPCs would mean a migration per panel and an aggregate that
 * returns a list of rows, which is not what an aggregate is for.
 *
 * So they are plain reads, kept apart so the rule the RPC loader follows stays
 * visible in it: that file only ever calls functions, this one only ever selects
 * rows.
 *
 * ── The same two guarantees as its neighbour ───────────────────────────────
 * Every read is fired only when the caller may see the module it belongs to, and
 * all of them go out together. A null field means the module is invisible to
 * this reader OR the read failed, and the page draws nothing either way rather
 * than an empty panel that looks like a school with no events.
 */

/** One dated entry off the school calendar, closest first. */
export interface UpcomingEvent {
  id: string;
  name: string;
  date: string;
  type: HolidayType;
  /** Whether the school actually shuts — never inferred from `type`. */
  closesSchool: boolean;
  /** `#rrggbb`, the colour the calendar grid paints it. */
  color: string;
  /** False when the entry names particular classes or departments. */
  schoolWide: boolean;
}

/** A campaign, as the notice board reads it. */
export interface NoticeSummary {
  id: string;
  title: string;
  channel: CommunicationChannel;
  status: CommunicationStatus;
  /** When it went out, or when it was composed if it has not. */
  at: string;
  sent: boolean;
  delivered: number;
}

/** A receipt, as the counter's own register shows it. */
export interface ReceiptSummary {
  id: string;
  receiptNo: string | null;
  student: string;
  className: string;
  amount: number;
  paidOn: string;
}

/**
 * The four documents-and-admissions counts under the growth strip.
 *
 * `tc` and `certificates` are this calendar month; the two above them are
 * supplied by the module RPCs the page already holds, so they are not repeated
 * here. Splitting on `kind` rather than counting twice: a transfer certificate
 * is issued by the exit process and everything else by the letters desk, and a
 * strip that added them together would answer neither question.
 */
export interface GrowthCounts {
  tc: number;
  certificates: number;
}

/** The fleet, in the depth a landing page can carry. */
export interface FleetSnapshot {
  vehicles: number;
  active: number;
  routes: number;
  /** Children with a live assignment — no end date, or one still ahead. */
  riders: number;
}

export interface HomeExtras {
  events: UpcomingEvent[] | null;
  notices: NoticeSummary[] | null;
  receipts: ReceiptSummary[] | null;
  growth: GrowthCounts | null;
  fleet: FleetSnapshot | null;
}

/** How many rows each list panel draws. Beyond this the panel is a report. */
const LIMIT = 5;

interface EventRead {
  id: string;
  name: string;
  start_date: string;
  holiday_type: HolidayType;
  closes_school: boolean;
  color: string;
  is_school_wide: boolean;
}

interface NoticeRead {
  id: string;
  title: string;
  channel: CommunicationChannel;
  status: CommunicationStatus;
  sent_at: string | null;
  created_at: string;
  delivered_count: number | null;
}

interface ReceiptRead {
  id: string;
  receipt_no: string | null;
  amount: number | null;
  paid_on: string | null;
  created_at: string;
  students: {
    first_name: string | null;
    last_name: string | null;
    class_name: string | null;
    section: string | null;
  } | null;
}

export async function loadHomeExtras(
  ctx: AccessContext,
  sessionId: string | null,
): Promise<HomeExtras> {
  const supabase = await createClient();
  const today = schoolToday();
  const monthStart = startOfMonth(today);

  const none = <T>() => Promise.resolve({ data: null as T | null, count: null as number | null });

  /* The calendar, from today forward.
     `start_date` rather than `end_date`: a vacation that began last week is
     running, not upcoming, and a panel headed "Upcoming" that leads with it is
     telling the reader about a day they are standing in. */
  const eventsQuery = supabase
    .from('holidays')
    .select('id, name, start_date, holiday_type, closes_school, color, is_school_wide')
    .gte('start_date', today)
    .order('start_date')
    .order('name')
    .limit(LIMIT);

  const [events, notices, receipts, tc, certificates, vehicles, active, routes, riders] =
    await Promise.all([
      canView(ctx, 'academics')
        ? sessionId
          ? eventsQuery.or(`academic_session_id.eq.${sessionId},academic_session_id.is.null`)
          : eventsQuery
        : none(),

      /* Ordered by composition, not by dispatch.
         `sent_at` is null on everything queued, scheduled or awaiting a
         signature, and PostgREST sorts nulls last — so ordering on it would bury
         the campaign somebody submitted five minutes ago beneath one sent a
         fortnight back, which is the opposite of a notice board. */
      canView(ctx, 'communication')
        ? (() => {
            /* Filed under the year in the header (0509), like the events above
               it — a home page that answers "this year" in every other panel
               and "ever" in this one is reporting two different schools. No
               `is.null` branch, unlike the calendar: a holiday with no session
               is deliberately every-year, while an unfiled notice is one the
               school has declared no year for at all. */
            const q = supabase
              .from('communications')
              .select('id, title, channel, status, sent_at, created_at, delivered_count');
            return (sessionId ? q.eq('academic_session_id', sessionId) : q)
              .order('created_at', { ascending: false })
              .limit(LIMIT);
          })()
        : none(),

      /* Live receipts only. A cancelled receipt settled nothing and a counter
         register that lists it among today's takings is wrong by its amount. */
      canView(ctx, 'fees')
        ? supabase
            .from('fee_receipts')
            .select(
              'id, receipt_no, amount, paid_on, created_at, students(first_name, last_name, class_name, section)',
            )
            .is('deleted_at', null)
            .order('paid_on', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(LIMIT)
        : none(),

      canView(ctx, 'student_letters')
        ? supabase
            .from('student_certificates')
            .select('id', { count: 'exact', head: true })
            .eq('kind', 'transfer_certificate')
            .gte('issued_at', monthStart)
        : none(),

      canView(ctx, 'student_letters')
        ? supabase
            .from('student_certificates')
            .select('id', { count: 'exact', head: true })
            .neq('kind', 'transfer_certificate')
            .gte('issued_at', monthStart)
        : none(),

      canView(ctx, 'transport')
        ? supabase.from('transport_vehicles').select('id', { count: 'exact', head: true })
        : none(),
      canView(ctx, 'transport')
        ? supabase
            .from('transport_vehicles')
            .select('id', { count: 'exact', head: true })
            .eq('is_active', true)
        : none(),
      // The routes run in the year on screen — 0551. A school preparing next
      // year should not see this year's route count on next year's dashboard.
      canView(ctx, 'transport')
        ? inTransportYear(
            supabase.from('transport_routes').select('id', { count: 'exact', head: true }),
            sessionId,
          )
        : none(),
      /* A ride with no end date is running; one that ends today is still
         running today. `ends_on` is the last day of the ride, not the day after
         it — so the comparison is `gte`, and a `gt` here would report a child
         off the bus on the morning they are on it. */
      canView(ctx, 'transport')
        ? supabase
            .from('transport_assignments')
            .select('id', { count: 'exact', head: true })
            .or(`ends_on.is.null,ends_on.gte.${today}`)
        : none(),
    ]);

  const transportVisible = canView(ctx, 'transport');
  const lettersVisible = canView(ctx, 'student_letters');

  return {
    events: events.data
      ? (events.data as unknown as EventRead[]).map((row) => ({
          id: row.id,
          name: row.name,
          date: row.start_date,
          type: row.holiday_type,
          closesSchool: row.closes_school,
          color: row.color,
          schoolWide: row.is_school_wide,
        }))
      : null,

    notices: notices.data
      ? (notices.data as NoticeRead[]).map((row) => ({
          id: row.id,
          title: row.title,
          channel: row.channel,
          status: row.status,
          at: row.sent_at ?? row.created_at,
          sent: row.sent_at !== null,
          delivered: row.delivered_count ?? 0,
        }))
      : null,

    receipts: receipts.data
      ? (receipts.data as unknown as ReceiptRead[]).map((row) => ({
          id: row.id,
          receiptNo: row.receipt_no,
          student:
            [row.students?.first_name, row.students?.last_name].filter(Boolean).join(' ') ||
            'Unnamed student',
          className: [row.students?.class_name, row.students?.section]
            .filter(Boolean)
            .join(' · '),
          amount: row.amount ?? 0,
          // `paid_on` is the date on the receipt; `created_at` only says when it
          // was keyed, and a receipt back-dated to last Friday is a Friday
          // receipt however late somebody typed it.
          paidOn: row.paid_on ?? row.created_at,
        }))
      : null,

    growth: lettersVisible ? { tc: tc.count ?? 0, certificates: certificates.count ?? 0 } : null,

    fleet: transportVisible
      ? {
          vehicles: vehicles.count ?? 0,
          active: active.count ?? 0,
          routes: routes.count ?? 0,
          riders: riders.count ?? 0,
        }
      : null,
  };
}

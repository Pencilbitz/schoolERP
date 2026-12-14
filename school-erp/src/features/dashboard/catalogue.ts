import {
  ArrowLeftRight,
  BadgeCheck,
  Banknote,
  BarChart3,
  BookOpenCheck,
  Bus,
  Cake,
  CalendarCheck,
  CalendarDays,
  CircleGauge,
  ClipboardList,
  Coins,
  Fuel,
  Gauge,
  GraduationCap,
  HandCoins,
  History,
  IndianRupee,
  KeyRound,
  Library,
  ListChecks,
  MapPin,
  Megaphone,
  MessageSquare,
  Network,
  Package,
  Percent,
  PieChart,
  Receipt,
  Route,
  ScanFace,
  ShieldAlert,
  Siren,
  Sparkles,
  TrendingUp,
  Trophy,
  Truck,
  UserCheck,
  UserPlus,
  Users,
  UsersRound,
  Wallet,
  Warehouse,
  Wrench,
} from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';

import type { PageKey, PermissionAction } from '@/lib/auth/permissions';
import type { WidgetSpan } from '@/lib/dashboard-layout';

/**
 * Every panel the personal dashboard can draw, as data.
 *
 * ── Why a registry rather than twelve pages' worth of inline JSX ───────────
 * The module dashboards each build their widget list inside their own page
 * file, which is the right shape for a screen whose panels are fixed and whose
 * reader is already inside the module. It is the wrong shape for a board whose
 * whole promise is "put anything on here": a picker cannot offer a panel that
 * only exists halfway down a 1,500-line render, and a permission filter cannot
 * gate one either.
 *
 * So the personal board's panels are declared here first — id, title, what it
 * needs, and what it costs — and rendered from `render.tsx` against that
 * declaration. Three things fall out of it that were not possible before:
 *
 *   The picker is generated. Adding a widget to this list puts it in the
 *   gallery, in the right module group, for exactly the people whose grants
 *   allow it. There is no second list to keep in step.
 *
 *   The gate is declarative. `page` and `action` are what `can()` is asked, so
 *   "widget data based on roles and permissions" is not a convention each panel
 *   is trusted to follow — it is the one place the answer is computed, checked
 *   before the widget is offered AND again before it is rendered.
 *
 *   The queries follow the board. `source` names the loaders a widget needs,
 *   so a reader whose board carries four fee panels and nothing else pays for
 *   `fees_dashboard` and nothing else. See `sources.ts`.
 *
 * ── The ids are permanent ──────────────────────────────────────────────────
 * A widget id is written into the reader's layout cookie. Renaming one does not
 * migrate anybody's board, it silently empties the slot — `resolveOrder` drops
 * ids the code no longer defines. Retire an id by deleting the entry; never by
 * reusing it for a different panel.
 */

/* -------------------------------------------------------------------------- */
/* Where the figures come from                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The loaders a widget can draw on.
 *
 * Deliberately coarse — one key per round trip, not per figure. The unit that
 * matters is the query, because that is what is saved by not firing it: a board
 * with one attendance panel and a board with six both cost exactly one
 * `attendance_dashboard`.
 */
export type WidgetSource =
  | 'stats'
  | 'fees'
  | 'attendance'
  | 'admission'
  | 'students'
  | 'staff'
  | 'exams'
  | 'communication'
  | 'library'
  | 'inventory'
  | 'transport'
  | 'payroll'
  | 'extras'
  | 'activity'
  /** The reader's own register and leave balance. Keyed on them, not the school. */
  | 'mine'
  | 'celebrations'
  | 'accounts';

/* -------------------------------------------------------------------------- */
/* How the gallery is grouped                                                  */
/* -------------------------------------------------------------------------- */

export interface WidgetFamily {
  id: string;
  label: string;
  /** One line under the heading in the picker. */
  blurb: string;
  /** The grant every widget in the family is gated on, for the empty case. */
  page: PageKey;
  /** Where "open the full dashboard" goes — also the family's quick path. */
  href: string;
  icon: AppIcon;
  /** The token the family's rows and tiles are toned with. */
  tone: string;
}

/**
 * The modules, in the order the school's day runs in — the same order the
 * sidebar uses, so a reader hunting for "the fee one" looks in the same place
 * in both.
 */
const ALL_WIDGET_FAMILIES: readonly WidgetFamily[] = [
  {
    id: 'attendance',
    label: 'Attendance',
    blurb: 'Who is in today, and the way the register has been moving.',
    page: 'attendance',
    href: '/attendance/dashboard',
    icon: ClipboardList,
    tone: 'var(--info)',
  },
  {
    id: 'fees',
    label: 'Fees',
    blurb: 'What has come in, what is still owed, and how it was paid.',
    page: 'fees',
    href: '/fees',
    icon: IndianRupee,
    tone: 'var(--success)',
  },
  {
    id: 'students',
    label: 'Students',
    blurb: 'The students, showing how many there are, how they are spread, and the gaps in their records.',
    page: 'students',
    href: '/students/dashboard',
    icon: Users,
    tone: 'var(--primary)',
  },
  {
    id: 'staff',
    label: 'Staff',
    blurb: 'The staff body and today’s staff register.',
    page: 'staff',
    href: '/staff/dashboard',
    icon: BadgeCheck,
    tone: 'var(--warning)',
  },
  {
    id: 'admission',
    label: 'Admission',
    blurb: 'The enquiry stages, the seats, and the follow-ups waiting for someone to act.',
    page: 'admissions',
    href: '/admission/dashboard',
    icon: BookOpenCheck,
    tone: 'var(--info)',
  },
  {
    id: 'exams',
    label: 'Examinations',
    blurb: 'Marks entered, averages, and which class is where.',
    page: 'exams',
    href: '/exams/dashboard',
    icon: GraduationCap,
    tone: 'var(--warning)',
  },
  {
    id: 'communication',
    label: 'Messages',
    blurb: 'What the school sent, what arrived, and what is left in the allowance.',
    page: 'communication',
    href: '/communication/dashboard',
    icon: Megaphone,
    tone: 'var(--destructive)',
  },
  {
    id: 'transport',
    label: 'Transport',
    blurb: 'The fleet, the routes it runs, and what it costs to run them.',
    page: 'transport',
    href: '/transport/dashboard',
    icon: Bus,
    tone: 'var(--warning)',
  },
  {
    id: 'library',
    label: 'Library',
    blurb: 'Circulation, overdue books and the fines behind them.',
    page: 'library',
    href: '/library/dashboard',
    icon: Library,
    tone: 'var(--info)',
  },
  {
    id: 'inventory',
    label: 'Inventory',
    blurb: 'What the stores hold, what it is worth, and what has run out.',
    page: 'inventory',
    href: '/inventory/dashboard',
    icon: Package,
    tone: 'var(--primary)',
  },
  {
    id: 'payroll',
    label: 'Payroll',
    blurb: 'The last run, the trend, and who it did not cover.',
    page: 'payroll',
    href: '/payroll/dashboard',
    icon: Wallet,
    tone: 'var(--success)',
  },
  {
    id: 'school',
    label: 'Around the school',
    blurb: 'The calendar, the notice board, and what people have been changing.',
    page: 'dashboard',
    href: '/dashboard/admin',
    icon: Sparkles,
    tone: 'var(--primary)',
  },
] as const;

export type WidgetFamilyId = (typeof WIDGET_FAMILIES)[number]['id'];

/** Modules hidden from the dashboards. Take one out of this list to bring it back. */
const HIDDEN_PAGES: readonly PageKey[] = ['library', 'inventory'];

export const WIDGET_FAMILIES = ALL_WIDGET_FAMILIES.filter(
  (family) => !HIDDEN_PAGES.includes(family.page),
);

export const FAMILY_BY_ID: Record<string, WidgetFamily> = Object.fromEntries(
  WIDGET_FAMILIES.map((family) => [family.id, family]),
);

/* -------------------------------------------------------------------------- */
/* The widgets                                                                 */
/* -------------------------------------------------------------------------- */

export interface WidgetDef {
  /** Stable for ever — it is what the reader's layout cookie stores. */
  id: string;
  title: string;
  /** One line in the picker, saying what question the panel answers. */
  blurb: string;
  family: WidgetFamilyId;
  /** The grant that decides whether this widget exists for this reader. */
  page: PageKey;
  /**
   * Which grant on that page. Defaults to `view`.
   *
   * Set to `edit` only for a panel that is a worklist rather than a reading —
   * a queue of things to clear is an offer to clear them, and offering that to
   * somebody who may only read the module is a panel that exists to refuse.
   */
  action?: PermissionAction;
  /** Every loader this widget needs. Empty means it needs no query at all. */
  source: WidgetSource[];
  span: WidgetSpan;
  icon: AppIcon;
  /**
   * A figure tile rather than a panel.
   *
   * These are drawn at `span: 3` and read as a row when several sit together,
   * which is why the board floats them to the top of the default arrangement:
   * a KPI underneath a chart is not a KPI.
   */
  kpi?: boolean;
  /**
   * On a board nobody has arranged yet.
   *
   * The default board has to be useful on first open and short enough to read,
   * so this is about a dozen panels once a typical set of grants has filtered
   * it. Everything else is one click away in the gallery.
   */
  starter?: boolean;
}

/**
 * The catalogue.
 *
 * Ordered by module and, within a module, figure-first: the tiles, then the
 * trend, then the breakdowns, then the worklist. That order is what the picker
 * shows and what a fresh board inherits, so it is worth it being the order
 * somebody would actually read the module in.
 */
const ALL_WIDGETS: readonly WidgetDef[] = [
  /* ── Attendance ─────────────────────────────────────────────────────────── */
  {
    id: 'att-rate',
    title: 'Attendance today',
    blurb: 'The present rate for today’s register, against the days before it.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 3,
    icon: Percent,
    kpi: true,
    starter: true,
  },
  {
    id: 'att-marked',
    title: 'Marked today',
    blurb: 'How many students have been marked so far.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 3,
    icon: UserCheck,
    kpi: true,
  },
  {
    id: 'att-register',
    title: 'Today’s register',
    blurb: 'Present, absent, late and on leave, as today stands.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 4,
    icon: ClipboardList,
    starter: true,
  },
  {
    id: 'att-donut',
    title: 'Register ring',
    blurb: 'Today’s register as a ring, with the present rate in the middle.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 4,
    icon: PieChart,
  },
  {
    id: 'att-trend',
    title: 'Attendance trend',
    blurb: 'The present rate across the last thirty marked days.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 8,
    icon: TrendingUp,
    starter: true,
  },
  {
    id: 'att-sections',
    title: 'Present by section',
    blurb: 'Every class-section marked today, by how many are in.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 6,
    icon: Network,
  },
  {
    id: 'att-worst',
    title: 'Best and worst sections',
    blurb: 'Which sections are above the school’s rate today, and which are below.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 6,
    icon: Trophy,
  },
  {
    id: 'att-source',
    title: 'Marked by hand or device',
    blurb: 'How much of today’s register came off a biometric platform.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 4,
    icon: ScanFace,
  },
  {
    id: 'att-staff',
    title: 'Staff register',
    blurb: 'Which staff are in, out or on leave today.',
    family: 'attendance',
    page: 'attendance',
    source: ['attendance'],
    span: 4,
    icon: BadgeCheck,
  },

  /* ── Fees ───────────────────────────────────────────────────────────────── */
  {
    id: 'fee-collected',
    title: 'Fees collected',
    blurb: 'Everything taken this academic year, however it was paid.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 3,
    icon: IndianRupee,
    kpi: true,
    starter: true,
  },
  {
    id: 'fee-pending',
    title: 'Pending fees',
    blurb: 'Challans issued and still unpaid, which is the money due.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 3,
    icon: Receipt,
    kpi: true,
    starter: true,
  },
  {
    id: 'fee-today',
    title: 'Taken today',
    blurb: 'What the counter has collected since this morning.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 3,
    icon: HandCoins,
    kpi: true,
  },
  {
    id: 'fee-hub',
    title: 'Fees collection hub',
    blurb: 'The main money card, showing the dial, the total, the target and the trend.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 8,
    icon: Gauge,
    starter: true,
  },
  {
    id: 'fee-trend',
    title: 'Collection trend',
    blurb: 'Money in, month by month across the last twelve.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 8,
    icon: TrendingUp,
    starter: true,
  },
  {
    id: 'fee-demand',
    title: 'Settled against demand',
    blurb: 'How much of what the school has challaned has actually been paid.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 4,
    icon: Gauge,
    starter: true,
  },
  {
    id: 'fee-modes',
    title: 'How fees were paid',
    blurb: 'Cash, cheque and online, showing the mix behind the collection figure.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 4,
    icon: Coins,
  },
  {
    id: 'fee-split',
    title: 'Collection ring',
    blurb: 'Every rupee taken, split by mode, with the total in the middle.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 4,
    icon: PieChart,
  },
  {
    id: 'fee-class',
    title: 'Collection by class',
    blurb: 'Which classes the money is coming from, and which it is not.',
    family: 'fees',
    page: 'fees',
    source: ['fees'],
    span: 6,
    icon: BarChart3,
  },
  {
    id: 'fee-receipts',
    title: 'Latest receipts',
    blurb: 'The last few payments the counter took.',
    family: 'fees',
    page: 'fees',
    source: ['extras'],
    span: 4,
    icon: Receipt,
  },

  /* ── Students ───────────────────────────────────────────────────────────── */
  {
    id: 'stu-total',
    title: 'Students on the roll',
    blurb: 'How many children are enrolled in the selected year.',
    family: 'students',
    page: 'students',
    source: ['stats', 'students'],
    span: 3,
    icon: Users,
    kpi: true,
    starter: true,
  },
  {
    id: 'stu-class',
    title: 'Class strength',
    blurb: 'How the students are spread across the classes.',
    family: 'students',
    page: 'students',
    source: ['students'],
    span: 6,
    icon: Network,
    starter: true,
  },
  {
    id: 'stu-gender',
    title: 'Boys and girls',
    blurb: 'Enrolled students split by gender.',
    family: 'students',
    page: 'students',
    source: ['students'],
    span: 4,
    icon: UsersRound,
  },
  {
    id: 'stu-growth',
    title: 'New enrolments',
    blurb: 'Children joining the school, month by month.',
    family: 'students',
    page: 'students',
    source: ['students'],
    span: 6,
    icon: UserPlus,
  },
  {
    id: 'stu-gaps',
    title: 'Records needing attention',
    blurb: 'Students with no class, no roll number or no fee category.',
    family: 'students',
    page: 'students',
    action: 'edit',
    source: ['students'],
    span: 4,
    icon: ListChecks,
    starter: true,
  },

  {
    id: 'stu-health',
    title: 'Record completeness',
    blurb: 'How many students have a class, a roll number and a fee category.',
    family: 'students',
    page: 'students',
    source: ['students'],
    span: 4,
    icon: CircleGauge,
  },

  /* ── Staff ──────────────────────────────────────────────────────────────── */
  {
    id: 'staff-total',
    title: 'Staff on the books',
    blurb: 'The size of the staff body, and how many are active.',
    family: 'staff',
    page: 'staff',
    source: ['stats', 'staff'],
    span: 3,
    icon: BadgeCheck,
    kpi: true,
    starter: true,
  },
  {
    id: 'staff-today',
    title: 'Staff in today',
    blurb: 'Today’s staff register, at a glance.',
    family: 'staff',
    page: 'staff',
    source: ['staff'],
    span: 4,
    icon: UserCheck,
  },
  {
    id: 'staff-dept',
    title: 'Staff by department',
    blurb: 'Where the staff body sits across the school’s departments.',
    family: 'staff',
    page: 'staff',
    source: ['staff'],
    span: 6,
    icon: Network,
  },
  {
    id: 'staff-designation',
    title: 'Staff by designation',
    blurb: 'Teachers, assistants and drivers, showing how the payroll is made up.',
    family: 'staff',
    page: 'staff',
    source: ['staff'],
    span: 4,
    icon: UsersRound,
  },
  {
    id: 'staff-joined',
    title: 'Staff joining',
    blurb: 'New staff, month by month.',
    family: 'staff',
    page: 'staff',
    source: ['staff'],
    span: 6,
    icon: TrendingUp,
  },

  {
    id: 'staff-health',
    title: 'Staff coverage',
    blurb: 'How much of the staff body is active, in a department and able to sign in.',
    family: 'staff',
    page: 'staff',
    source: ['staff'],
    span: 4,
    icon: CircleGauge,
  },

  /* ── Admission ──────────────────────────────────────────────────────────── */
  {
    id: 'adm-total',
    title: 'Enquiries this year',
    blurb: 'Every admission record raised in the selected year.',
    family: 'admission',
    page: 'admissions',
    source: ['stats', 'admission'],
    span: 3,
    icon: BookOpenCheck,
    kpi: true,
  },
  {
    id: 'adm-pipeline',
    title: 'Admission pipeline',
    blurb: 'Where this year’s applicants have got to, stage by stage.',
    family: 'admission',
    page: 'admissions',
    source: ['admission'],
    span: 6,
    icon: Network,
    starter: true,
  },
  {
    id: 'adm-seats',
    title: 'Seat pressure',
    blurb: 'Capacity against what is enrolled and what is still in the pipeline.',
    family: 'admission',
    page: 'admissions',
    source: ['admission'],
    span: 4,
    icon: Gauge,
  },
  {
    id: 'adm-source',
    title: 'Where enquiries come from',
    blurb: 'The channels bringing applicants to the school.',
    family: 'admission',
    page: 'admissions',
    source: ['admission'],
    span: 4,
    icon: MapPin,
  },
  {
    id: 'adm-outcome',
    title: 'Admission outcomes',
    blurb: 'Confirmed, declined or withdrawn, showing how applications ended.',
    family: 'admission',
    page: 'admissions',
    source: ['admission'],
    span: 4,
    icon: ListChecks,
  },
  {
    id: 'adm-followups',
    title: 'Follow-ups waiting',
    blurb: 'Calls due and calls already overdue.',
    family: 'admission',
    page: 'admissions',
    action: 'edit',
    source: ['admission'],
    span: 4,
    icon: Siren,
    starter: true,
  },

  {
    id: 'adm-conversion',
    title: 'Conversion',
    blurb: 'How many enquiries became enrolled children.',
    family: 'admission',
    page: 'admissions',
    source: ['admission'],
    span: 4,
    icon: CircleGauge,
  },

  /* ── Examinations ───────────────────────────────────────────────────────── */
  {
    id: 'exam-count',
    title: 'Exams conducted',
    blurb: 'How many assessments the selected year has run.',
    family: 'exams',
    page: 'exams',
    source: ['exams'],
    span: 3,
    icon: GraduationCap,
    kpi: true,
  },
  {
    id: 'exam-average',
    title: 'Average mark',
    blurb: 'The school’s average across every mark entered.',
    family: 'exams',
    page: 'exams',
    source: ['exams'],
    span: 4,
    icon: Gauge,
  },
  {
    id: 'exam-class',
    title: 'Best and weakest classes',
    blurb: 'Which classes are above the school average, and which are below.',
    family: 'exams',
    page: 'exams',
    source: ['exams'],
    span: 6,
    icon: Trophy,
    starter: true,
  },
  {
    id: 'exam-entry',
    title: 'Mark entry progress',
    blurb: 'Which assessments still have marks outstanding.',
    family: 'exams',
    page: 'exams',
    action: 'edit',
    source: ['exams'],
    span: 6,
    icon: ListChecks,
  },
  {
    id: 'exam-status',
    title: 'Exams by status',
    blurb: 'Draft, live, locked and published, counted.',
    family: 'exams',
    page: 'exams',
    source: ['exams'],
    span: 4,
    icon: BarChart3,
  },

  {
    id: 'exam-pass',
    title: 'Pass rate',
    blurb: 'The share of marks at or above the pass line.',
    family: 'exams',
    page: 'exams',
    source: ['exams'],
    span: 4,
    icon: CircleGauge,
  },

  /* ── Messages ───────────────────────────────────────────────────────────── */
  {
    id: 'comm-volume',
    title: 'Messages sent',
    blurb: 'Campaign volume, month by month.',
    family: 'communication',
    page: 'communication',
    source: ['communication'],
    span: 6,
    icon: Megaphone,
  },
  {
    id: 'comm-channel',
    title: 'By channel',
    blurb: 'SMS, email, WhatsApp and push, showing the mix the school actually uses.',
    family: 'communication',
    page: 'communication',
    source: ['communication'],
    span: 4,
    icon: MessageSquare,
  },
  {
    id: 'comm-health',
    title: 'Delivery health',
    blurb: 'How much of what was attempted actually arrived.',
    family: 'communication',
    page: 'communication',
    source: ['communication'],
    span: 4,
    icon: Gauge,
  },
  {
    id: 'comm-quota',
    title: 'Allowance used',
    blurb: 'How much of this month’s SMS and email allowance has gone.',
    family: 'communication',
    page: 'communication',
    source: ['communication'],
    span: 4,
    icon: Banknote,
  },
  {
    id: 'comm-notices',
    title: 'Recent notices',
    blurb: 'The last few things the school sent out.',
    family: 'communication',
    page: 'communication',
    source: ['extras'],
    span: 4,
    icon: Megaphone,
    starter: true,
  },

  /* ── Transport ──────────────────────────────────────────────────────────── */
  {
    id: 'trn-fleet',
    title: 'Fleet at a glance',
    blurb: 'Buses, routes and riders, without loading the whole transport picture.',
    family: 'transport',
    page: 'transport',
    source: ['extras'],
    span: 4,
    icon: Bus,
    starter: true,
  },
  {
    id: 'trn-load',
    title: 'Route load',
    blurb: 'Riders against seats on every route that runs.',
    family: 'transport',
    page: 'transport',
    source: ['transport'],
    span: 6,
    icon: Route,
  },
  {
    id: 'trn-paperwork',
    title: 'Paperwork expiring',
    blurb: 'Certificates already lapsed, and the ones about to.',
    family: 'transport',
    page: 'transport',
    action: 'edit',
    source: ['transport'],
    span: 4,
    icon: ShieldAlert,
  },
  {
    id: 'trn-cost',
    title: 'Running cost',
    blurb: 'Fuel against workshop spend, month by month.',
    family: 'transport',
    page: 'transport',
    source: ['transport'],
    span: 6,
    icon: Fuel,
  },
  {
    id: 'trn-unstaffed',
    title: 'Routes that cannot run',
    blurb: 'Routes with no bus, or a bus with no driver.',
    family: 'transport',
    page: 'transport',
    action: 'edit',
    source: ['transport'],
    span: 4,
    icon: Truck,
  },

  {
    id: 'trn-economy',
    title: 'Fuel economy',
    blurb: 'Kilometres per litre, cost per kilometre, and the refills with no bill.',
    family: 'transport',
    page: 'transport',
    source: ['transport'],
    span: 4,
    icon: Fuel,
  },

  /* ── Library ────────────────────────────────────────────────────────────── */
  {
    id: 'lib-overdue',
    title: 'Books overdue',
    blurb: 'Copies out past their due date right now.',
    family: 'library',
    page: 'library',
    source: ['library'],
    span: 3,
    icon: Library,
    kpi: true,
  },
  {
    id: 'lib-circulation',
    title: 'Circulation',
    blurb: 'Issues and returns across the recent days.',
    family: 'library',
    page: 'library',
    source: ['library'],
    span: 6,
    icon: TrendingUp,
  },
  {
    id: 'lib-top-books',
    title: 'Most borrowed',
    blurb: 'The titles going out most often.',
    family: 'library',
    page: 'library',
    source: ['library'],
    span: 4,
    icon: BarChart3,
  },
  {
    id: 'lib-fines',
    title: 'Library fines',
    blurb: 'Collected this month, and what is still outstanding.',
    family: 'library',
    page: 'library',
    source: ['library'],
    span: 4,
    icon: Coins,
  },

  /* ── Inventory ──────────────────────────────────────────────────────────── */
  {
    id: 'inv-value',
    title: 'Stock value',
    blurb: 'What the stores are holding, in money.',
    family: 'inventory',
    page: 'inventory',
    source: ['inventory'],
    span: 3,
    icon: Warehouse,
    kpi: true,
  },
  {
    id: 'inv-low',
    title: 'Running low',
    blurb: 'Items under their reorder level, and the ones already out.',
    family: 'inventory',
    page: 'inventory',
    action: 'edit',
    source: ['inventory'],
    span: 4,
    icon: Siren,
  },
  {
    id: 'inv-category',
    title: 'Value by category',
    blurb: 'Where the money in the stores is sitting.',
    family: 'inventory',
    page: 'inventory',
    source: ['inventory'],
    span: 4,
    icon: Package,
  },
  {
    id: 'inv-top',
    title: 'Dearest lines',
    blurb: 'The stock lines carrying the most value.',
    family: 'inventory',
    page: 'inventory',
    source: ['inventory'],
    span: 6,
    icon: BarChart3,
  },

  {
    id: 'inv-health',
    title: 'Stock health',
    blurb: 'Lines in stock, running low, and out of stock, shown as three rings.',
    family: 'inventory',
    page: 'inventory',
    source: ['inventory'],
    span: 4,
    icon: CircleGauge,
  },

  /* ── Payroll ────────────────────────────────────────────────────────────── */
  {
    id: 'pay-latest',
    title: 'Last payroll run',
    blurb: 'What the most recent issued cycle came to.',
    family: 'payroll',
    page: 'payroll',
    source: ['payroll'],
    span: 4,
    icon: Wallet,
  },
  {
    id: 'pay-trend',
    title: 'Net paid',
    blurb: 'What payroll has cost, month by month.',
    family: 'payroll',
    page: 'payroll',
    source: ['payroll'],
    span: 6,
    icon: TrendingUp,
  },
  {
    id: 'pay-coverage',
    title: 'Payroll coverage',
    blurb: 'Active staff a run would silently skip for want of a salary structure.',
    family: 'payroll',
    page: 'payroll',
    action: 'edit',
    source: ['payroll'],
    span: 4,
    icon: ShieldAlert,
  },

  /* ── Around the school ──────────────────────────────────────────────────── */
  {
    id: 'cal-events',
    title: 'What is coming up',
    blurb: 'The next few things on the school calendar.',
    family: 'school',
    page: 'timetable',
    source: ['extras'],
    span: 4,
    icon: CalendarDays,
    starter: true,
  },
  {
    id: 'school-activity',
    title: 'Recent activity',
    blurb: 'What people have been changing across the school.',
    family: 'school',
    page: 'audit_logs',
    source: ['activity'],
    span: 4,
    icon: History,
  },
  {
    id: 'school-findings',
    title: 'What the figures say',
    blurb: 'The arithmetic on your own panels, said out loud.',
    family: 'school',
    page: 'dashboard',
    source: ['fees', 'attendance', 'admission', 'communication'],
    span: 8,
    icon: Sparkles,
    starter: true,
  },
  {
    id: 'school-worklist',
    title: 'Needs attention',
    blurb: 'Every queue across the school that is waiting for someone to act.',
    family: 'school',
    page: 'dashboard',
    source: ['fees', 'attendance', 'admission', 'students', 'communication'],
    span: 4,
    icon: ListChecks,
    starter: true,
  },
  {
    id: 'school-headcount',
    title: 'Head count',
    blurb: 'Students, teaching and non-teaching staff, and the ratio between them.',
    family: 'school',
    page: 'dashboard',
    source: ['stats', 'students', 'staff'],
    span: 4,
    icon: UsersRound,
  },
  {
    id: 'school-attrition',
    title: 'Joining and attrition',
    blurb: 'Who joined and who left this academic year, on both sides of the line.',
    family: 'school',
    page: 'dashboard',
    source: ['students', 'staff'],
    span: 4,
    icon: ArrowLeftRight,
  },
  {
    id: 'school-accounts',
    title: 'User accounts',
    blurb: 'How far the school has got handing out logins to students, staff and parents.',
    family: 'school',
    page: 'accounts',
    source: ['students', 'staff', 'accounts'],
    span: 4,
    icon: KeyRound,
  },
  {
    id: 'school-celebrations',
    title: 'Celebrations',
    blurb: 'Birthdays today and soon, and the work anniversaries beside them.',
    family: 'school',
    page: 'dashboard',
    source: ['celebrations'],
    span: 4,
    icon: Cake,
  },
  {
    id: 'my-attendance',
    title: 'My attendance',
    blurb: 'Your own month, marked day by day, and the leave you have left.',
    family: 'school',
    page: 'dashboard',
    source: ['mine'],
    span: 6,
    icon: CalendarCheck,
    starter: true,
  },
  {
    id: 'school-workshop',
    title: 'Workshop jobs',
    blurb: 'Recent bus servicing, and what it came to.',
    family: 'transport',
    page: 'transport',
    source: ['transport'],
    span: 4,
    icon: Wrench,
  },
] as const;

export const WIDGET_CATALOGUE: readonly WidgetDef[] = ALL_WIDGETS.filter(
  (widget) => !HIDDEN_PAGES.includes(widget.page),
);

export const WIDGET_BY_ID: Record<string, WidgetDef> = Object.fromEntries(
  WIDGET_CATALOGUE.map((widget) => [widget.id, widget]),
);

/**
 * The transport report catalogue, and how each entry is drawn.
 *
 * Mirrors `src/features/students/reports/definitions.ts` — the same three
 * pieces (what the reports ARE, one sentence and a colour per group, and a
 * sketch plus a provenance line per report) because the two index pages are
 * now the same page with different rows in it. A school that has learnt to
 * read one has learnt to read the other.
 */
import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';

export interface TransportReportItem {
  id: string;
  code: string; // e.g. "1.1"
  title: string;
  description: string;
  categoryKey: string;
}

export interface TransportReportCategory {
  key: string;
  number: number;
  title: string;
  description: string;
  reports: TransportReportItem[];
}

export const TRANSPORT_REPORT_CATEGORIES: TransportReportCategory[] = [
  {
    key: 'transport-management',
    number: 1,
    title: 'Transport Management Reports',
    description:
      'Reports on transport operations, including service details, maintenance records, fuel usage and vehicle documents.',
    reports: [
      {
        id: 'live-location-report',
        code: '1.1',
        title: 'Live Location Report',
        description: 'GPS-based real-time vehicle tracking report. (GPS tracking not configured.)',
        categoryKey: 'transport-management',
      },
      {
        id: 'maintenance-report',
        code: '1.2',
        title: 'Maintenance Report',
        description: 'Compliance document status and expiry tracking for all vehicles.',
        categoryKey: 'transport-management',
      },
      {
        id: 'transport-service-report',
        code: '1.3',
        title: 'Transport Service Report',
        description: 'Summary of active services, assigned vehicles and drivers by route.',
        categoryKey: 'transport-management',
      },
      {
        id: 'vehicle-cumulative-avg-report',
        code: '1.4',
        title: 'Transport Vehicle Cumulative Average Report',
        description: 'Cumulative fuel consumption, mileage and cost averages per vehicle.',
        categoryKey: 'transport-management',
      },
      {
        id: 'fuel-log-report',
        code: '1.5',
        title: 'Fuel Log Report',
        description: 'Detailed log of all vehicle refills, odometer readings and fuel costs.',
        categoryKey: 'transport-management',
      },
      {
        id: 'vehicle-document-report',
        code: '1.6',
        title: 'Vehicle Document',
        description: 'All compliance documents (RC, insurance, fitness, PUC) per vehicle with status.',
        categoryKey: 'transport-management',
      },
    ],
  },
  {
    key: 'transport-fee',
    number: 2,
    title: 'Transport Fee Reports',
    description:
      'Reports on transport fees, including summaries, defaulters and payments, so you can see what has been collected and what is pending.',
    reports: [
      {
        id: 'route-wise-fee-structure-report',
        code: '2.1',
        title: 'Route Wise Fee Structure Report',
        description:
          'The amount each stop charges each class, instalment by instalment. This is the price list as it stands today.',
        categoryKey: 'transport-fee',
      },
      {
        id: 'routewise-fee-summary',
        code: '2.2',
        title: 'Routewise Fee Summary',
        description:
          'Riders, billed, collected and outstanding for each route, with the share of stops still unpriced.',
        categoryKey: 'transport-fee',
      },
      {
        id: 'transport-fee-payable-paid-report',
        code: '2.3',
        title: 'Transport Fee Payable Paid Report',
        description:
          'One row per rider: what the year charges them, what they have settled and what is open.',
        categoryKey: 'transport-fee',
      },
      {
        id: 'transport-fee-defaulters',
        code: '2.4',
        title: 'Transport Fee Defaulters',
        description:
          'Riders with an unpaid transport instalment, showing the amount already past its due date.',
        categoryKey: 'transport-fee',
      },
      {
        id: 'transport-fee-instalment-collection',
        code: '2.5',
        title: 'Instalment Wise Collection Report',
        description:
          'Transport fare billed against collected for each instalment of the year, so a quarter that stalled is visible.',
        categoryKey: 'transport-fee',
      },
      {
        id: 'transport-unbillable-stops',
        code: '2.6',
        title: 'Unbillable Stops Report',
        description:
          'Stops that cannot charge a fare, because there is no price for a class or no fee head. It also lists the riders left unbilled by each one.',
        categoryKey: 'transport-fee',
      },
    ],
  },
  {
    key: 'route-passenger',
    number: 3,
    title: 'Route and Passenger Reports',
    description:
      'Route details including vehicle stops, passenger lists and attendance records, to help you plan routes and manage passengers.',
    reports: [
      {
        id: 'stop-wise-transport-passenger-report',
        code: '3.1',
        title: 'Stop Wise Transport Passenger Report',
        description: 'Count and list of passengers boarding/alighting at each stop.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'transport-route-wise-attendance-report',
        code: '3.2',
        title: 'Transport Route Wise Attendance Report',
        description: 'Boarding attendance records grouped by route and date.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'vehicle-stop-wise-report',
        code: '3.3',
        title: 'Vehicle Stop-Wise Report',
        description: 'Stops covered by each vehicle on its assigned service.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'student-staff-transport-report',
        code: '3.4',
        title: 'Student/Staff Transport Report',
        description: 'All students assigned to transport with their route and stop details.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'routewise-passengers-list-report',
        code: '3.5',
        title: 'Routewise Passengers List Report',
        description: 'Complete passenger list grouped by transport route.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'transport-school-attendance-report',
        code: '3.6',
        title: 'Transport & School Attendance Report',
        description: 'Cross-reference transport boarding events with school-day attendance.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'class-wise-route-wise-summary-report',
        code: '3.7',
        title: 'Class Wise & Route Wise Summary Report',
        description: 'Summary of transport assignments broken down by class and route.',
        categoryKey: 'route-passenger',
      },
      {
        id: 'route-occupancy-report',
        code: '3.8',
        title: 'Route Occupancy Report',
        description:
          'Riders on each route against what its bus holds, with the seats still free.',
        categoryKey: 'route-passenger',
      },
    ],
  },
  {
    key: 'availing-withdrawal',
    number: 4,
    title: 'Availing and Withdrawal Reports',
    description:
      'Trends in transport service take-up and withdrawals, to help you plan routes and allocate vehicles.',
    reports: [
      {
        id: 'availing-and-withdrawal-report',
        code: '4.1',
        title: 'Availing And Withdrawal Report',
        description:
          'Track students who started or ended transport services within a selected date range.',
        categoryKey: 'availing-withdrawal',
      },
    ],
  },
];

/** Flat lookup by report id */
export const TRANSPORT_REPORT_MAP: Record<string, TransportReportItem> =
  Object.fromEntries(
    TRANSPORT_REPORT_CATEGORIES.flatMap((c) => c.reports).map((r) => [r.id, r]),
  );

/* -------------------------------------------------------------------------- */
/* How the index draws them                                                   */
/* -------------------------------------------------------------------------- */

/**
 * One plain sentence per group, and the colour it is drawn in.
 *
 * The descriptions above are the ones the catalogue shipped with — three lines
 * of "facilitating effective management" that nobody reads. These are what the
 * group is actually for, in the words a transport in-charge would use, and
 * they are what the index shows under each heading.
 */
export const TRANSPORT_CATEGORY_PRESENTATION: Record<
  string,
  { blurb: string; tone: ReportTone }
> = {
  'transport-management': {
    blurb: 'The fleet itself, covering papers, services, fuel, and what each bus costs to run.',
    tone: 'info',
  },
  'transport-fee': {
    blurb: 'What the bus charges, who has paid it, and who has not.',
    tone: 'success',
  },
  'route-passenger': {
    blurb: 'Who rides which route, from which stop, and how full the bus is.',
    tone: 'warning',
  },
  'availing-withdrawal': {
    blurb: 'Who started on the bus and who came off it, and when.',
    tone: 'primary',
  },
};

export const DEFAULT_TRANSPORT_CATEGORY_PRESENTATION = {
  blurb: 'Reports in this group.',
  tone: 'neutral' as ReportTone,
};

/**
 * What each report comes out as, and what it is built from.
 *
 * `shape` is a promise about the output — a report declared `matrix` that
 * renders four columns of text has mis-sold itself, so change the shape when
 * the columns change. `source` is the technical answer to "where did this
 * number come from", which the one-line description deliberately is not, and
 * on the fee reports it is the answer that matters most: a fare is derived on
 * every read, never stored, so "transport_fee_slabs" would have been a lie.
 */
export const TRANSPORT_REPORT_PRESENTATION: Record<
  string,
  { shape: ReportShape; source: string }
> = {
  'live-location-report': {
    shape: 'locked',
    source: 'GPS tracking, which this school has not configured',
  },
  'maintenance-report': {
    shape: 'checklist',
    source: 'vehicle documents against their expiry dates',
  },
  'transport-service-report': {
    shape: 'rows',
    source: 'transport services and the vehicle and driver on each',
  },
  'vehicle-cumulative-avg-report': {
    shape: 'bars',
    source: 'fuel logs, averaged per vehicle',
  },
  'fuel-log-report': {
    shape: 'sheet',
    source: 'every refill recorded against a vehicle',
  },
  'vehicle-document-report': {
    shape: 'checklist',
    source: 'vehicle documents against the required list',
  },
  'route-wise-fee-structure-report': {
    shape: 'matrix',
    source: 'the stop price list, class against instalment',
  },
  'routewise-fee-summary': {
    shape: 'bars',
    source: 'each rider’s resolved fare, grouped by route',
  },
  'transport-fee-payable-paid-report': {
    shape: 'sheet',
    source: 'each rider’s fare against the receipts settling it',
  },
  'transport-fee-defaulters': {
    shape: 'ranking',
    source: 'unpaid transport instalments, largest first',
  },
  'transport-fee-instalment-collection': {
    shape: 'daybars',
    source: 'transport fares billed and collected, by instalment',
  },
  'transport-unbillable-stops': {
    shape: 'ticks',
    source: 'stops without a price or a fee head, and their riders',
  },
  'stop-wise-transport-passenger-report': {
    shape: 'bars',
    source: 'live assignments, counted at each stop',
  },
  'transport-route-wise-attendance-report': {
    shape: 'log',
    source: 'boarding scans against a route and date',
  },
  'vehicle-stop-wise-report': {
    shape: 'rows',
    source: 'the stops on each vehicle’s service',
  },
  'student-staff-transport-report': {
    shape: 'people',
    source: 'students with a live transport assignment',
  },
  'routewise-passengers-list-report': {
    shape: 'people',
    source: 'live assignments, grouped by route',
  },
  'transport-school-attendance-report': {
    shape: 'locked',
    source: 'boarding scans crossed with school attendance — not yet recorded',
  },
  'class-wise-route-wise-summary-report': {
    shape: 'matrix',
    source: 'live assignments, counted by class and route',
  },
  'route-occupancy-report': {
    shape: 'capacity',
    source: 'riders on each route against its bus capacity',
  },
  'availing-and-withdrawal-report': {
    shape: 'funnel',
    source: 'assignment start and end dates in the chosen window',
  },
};

export const DEFAULT_TRANSPORT_REPORT_PRESENTATION = {
  shape: 'rows' as ReportShape,
  source: 'transport records',
};

/** Presentation for a category key, never undefined. */
export function categoryPresentation(key: string) {
  return TRANSPORT_CATEGORY_PRESENTATION[key] ?? DEFAULT_TRANSPORT_CATEGORY_PRESENTATION;
}

/** Presentation for a report key, never undefined. */
export function reportPresentation(id: string) {
  return TRANSPORT_REPORT_PRESENTATION[id] ?? DEFAULT_TRANSPORT_REPORT_PRESENTATION;
}

/**
 * A report from the catalogue, by key or by its numbered code.
 *
 * A link can carry either — the cards link by key, and the numbered links
 * ('2.4') schools have written down are still in circulation.
 */
export function findTransportReport(id: string): TransportReportItem | undefined {
  for (const category of TRANSPORT_REPORT_CATEGORIES) {
    const match = category.reports.find((report) => report.id === id || report.code === id);
    if (match) return match;
  }
  return undefined;
}

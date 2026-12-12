/**
 * The communication report catalogue, and how each entry is drawn.
 *
 * Mirrors `students/reports/definitions.ts` and `transport/reports/definitions.ts`
 * — the same three pieces (what the reports ARE, one sentence and a colour per
 * group, and a sketch plus a provenance line per report) because those index
 * pages are now the same page with different rows in it. A school that has
 * learnt to read one has learnt to read this.
 *
 * ── What this module answers that no other screen does ─────────────────────
 * The communication dashboard says how much went out this month; the mailbox
 * lists campaigns one at a time. Neither answers "which messages failed, and
 * why" — the question a school arrives with after a parent says they were never
 * told. `message_log` has held that answer per recipient since 0115 and nothing
 * has ever read it back out. Half the catalogue below is that log, sliced the
 * four ways somebody actually asks for it.
 *
 * ── Why the filter spec lives here ─────────────────────────────────────────
 * The server needs it to know which query parameters to honour, and the client
 * needs it to know which controls to draw. Written twice, they drift, and the
 * failure is silent: a filter the reader can set and the report ignores.
 */
import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';

/** Every filter any communication report understands. */
export type CommunicationFilterKey =
  | 'fromDate'
  | 'toDate'
  | 'channel'
  | 'status'
  | 'module';

export interface CommunicationReportItem {
  id: string;
  /** The numbered code a school writes down — "2.3". */
  code: string;
  title: string;
  description: string;
  categoryKey: string;
  /** Controls this report draws, in the order they are drawn. */
  filters: CommunicationFilterKey[];
}

export interface CommunicationReportCategory {
  key: string;
  number: number;
  title: string;
  description: string;
  reports: CommunicationReportItem[];
}

export const COMMUNICATION_REPORT_CATEGORIES: CommunicationReportCategory[] = [
  {
    key: 'campaigns',
    number: 1,
    title: 'Campaign Reports',
    description:
      'What the office sent, to whom, on which channel, and how much of it the provider accepted.',
    reports: [
      {
        id: 'campaign-register',
        code: '1.1',
        title: 'Campaign Register',
        description:
          'Every campaign in the chosen period, showing the channel, audience, who sent it, and how many it reached.',
        categoryKey: 'campaigns',
        filters: ['fromDate', 'toDate', 'channel', 'status'],
      },
      {
        id: 'channel-summary',
        code: '1.2',
        title: 'Channel Wise Summary',
        description:
          'Campaigns, deliveries and failures on each channel, with the share that got through.',
        categoryKey: 'campaigns',
        filters: ['fromDate', 'toDate'],
      },
      {
        id: 'audience-summary',
        code: '1.3',
        title: 'Audience Wise Summary',
        description:
          'Who the school sends messages to, such as parents, staff, students or everyone, and how often.',
        categoryKey: 'campaigns',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'monthly-trend',
        code: '1.4',
        title: 'Month Wise Trend',
        description:
          'Campaigns and deliveries month by month, so a quiet term or a spike is visible.',
        categoryKey: 'campaigns',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'pending-queue',
        code: '1.5',
        title: 'Not Yet Sent',
        description:
          'Drafts, scheduled campaigns and anything waiting for approval, with the reason each one is still pending.',
        categoryKey: 'campaigns',
        filters: ['channel'],
      },
      {
        id: 'approval-trail',
        code: '1.6',
        title: 'Approval Trail',
        description:
          'Every submission, edit, approval and rejection, with the remark and how long it waited.',
        categoryKey: 'campaigns',
        filters: ['fromDate', 'toDate'],
      },
    ],
  },
  {
    key: 'delivery',
    number: 2,
    title: 'Delivery & Failure Reports',
    description:
      'Shown for each recipient rather than for each campaign. It shows whether the provider accepted the message, refused it, or was never given an address to try.',
    reports: [
      {
        id: 'delivery-log',
        code: '2.1',
        title: 'Delivery Log',
        description:
          'One row for each person on each channel. This is the record that shows whether a child\'s parent was informed.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel', 'status'],
      },
      {
        id: 'failed-deliveries',
        code: '2.2',
        title: 'Failed Deliveries',
        description:
          'Everything the provider refused, with the error it gave and the address it refused.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'failure-reasons',
        code: '2.3',
        title: 'Failure Reasons',
        description:
          'The same errors grouped and ranked together, because one wrong credential can look like four hundred separate failures until they are counted.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'unreachable-recipients',
        code: '2.4',
        title: 'Nobody Told',
        description:
          'People who were skipped, because there is no number or address on file, or the channel is not switched on. No message was attempted.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'purpose-summary',
        code: '2.5',
        title: 'Purpose Wise Delivery',
        description:
          'What the messages were for, such as notices, fee reminders, portal logins and absence alerts, and the result of each one.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel'],
      },
      {
        id: 'provider-summary',
        code: '2.6',
        title: 'Provider Wise Delivery',
        description:
          'Each gateway’s own record: attempted, accepted, refused, and the share it got through.',
        categoryKey: 'delivery',
        filters: ['fromDate', 'toDate', 'channel'],
      },
    ],
  },
  {
    key: 'alerts',
    number: 3,
    title: 'Automatic Alert Reports',
    description:
      'Messages that are sent automatically, without anyone pressing send. This shows which alerts ran, who they reached, and which ones did nothing.',
    reports: [
      {
        id: 'alert-firing-log',
        code: '3.1',
        title: 'Alert Firing Log',
        description:
          'Every time an alert ran, what it found, and how many people it actually told.',
        categoryKey: 'alerts',
        filters: ['fromDate', 'toDate', 'module', 'status'],
      },
      {
        id: 'alert-coverage',
        code: '3.2',
        title: 'Alert Coverage',
        description:
          'Every event this product can send on its own, whether this school switched it on, and when it last fired.',
        categoryKey: 'alerts',
        filters: ['module', 'status'],
      },
      {
        id: 'alert-failures',
        code: '3.3',
        title: 'Alerts That Sent Nothing',
        description:
          'Runs that reached no one, because no channel was set, there were no recipients, or an error occurred.',
        categoryKey: 'alerts',
        filters: ['fromDate', 'toDate', 'module'],
      },
    ],
  },
  {
    key: 'templates',
    number: 4,
    title: 'Template & Registration Reports',
    description:
      'The saved wording, and the DLT registration that decides whether an SMS written with it can carry at all.',
    reports: [
      {
        id: 'template-register',
        code: '4.1',
        title: 'Template Register',
        description:
          'Every saved template with its channel, audience, module and whether the composer offers it.',
        categoryKey: 'templates',
        filters: ['channel', 'status'],
      },
      {
        id: 'registration-status',
        code: '4.2',
        title: 'DLT Registration Status',
        description:
          'SMS and WhatsApp templates shown against their registration, and exactly what each one is missing.',
        categoryKey: 'templates',
        filters: ['channel'],
      },
      {
        id: 'template-usage',
        code: '4.3',
        title: 'Template Usage',
        description:
          'Which saved wording is actually used, how often, and which has never been sent once.',
        categoryKey: 'templates',
        filters: ['fromDate', 'toDate', 'channel'],
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/* Presentation                                                               */
/* -------------------------------------------------------------------------- */

export const COMMUNICATION_CATEGORY_PRESENTATION: Record<
  string,
  { tone: ReportTone; blurb: string }
> = {
  campaigns: { tone: 'primary', blurb: 'What was sent, and what it reached' },
  delivery: { tone: 'info', blurb: 'Per recipient — accepted, refused, or never tried' },
  alerts: { tone: 'warning', blurb: 'The messages that send themselves' },
  templates: { tone: 'success', blurb: 'The wording, and whether it may carry' },
};

export const DEFAULT_COMMUNICATION_CATEGORY_PRESENTATION = {
  tone: 'neutral' as ReportTone,
  blurb: 'Communication records',
};

export const COMMUNICATION_REPORT_PRESENTATION: Record<
  string,
  { shape: ReportShape; source: string }
> = {
  'campaign-register': { shape: 'sheet', source: 'the campaigns table, newest first' },
  'channel-summary': { shape: 'bars', source: 'campaigns grouped by the channel they went on' },
  'audience-summary': { shape: 'donut', source: 'campaigns grouped by the audience chosen' },
  'monthly-trend': { shape: 'daybars', source: 'campaigns counted into the month they were sent' },
  'pending-queue': { shape: 'timeline', source: 'campaigns that are not sent yet, and why' },
  'approval-trail': { shape: 'log', source: 'the approval events recorded against each campaign' },

  'delivery-log': { shape: 'rows', source: 'the message log — one row per person per channel' },
  'failed-deliveries': { shape: 'voided', source: 'message log rows the provider refused' },
  'failure-reasons': { shape: 'ranking', source: 'refusals grouped by the error text, biggest first' },
  'unreachable-recipients': { shape: 'people', source: 'message log rows the send path skipped' },
  'purpose-summary': { shape: 'matrix', source: 'the message log grouped by what it was for' },
  'provider-summary': { shape: 'bars', source: 'the message log grouped by gateway' },

  'alert-firing-log': { shape: 'log', source: 'the alert log, newest run first' },
  'alert-coverage': { shape: 'checklist', source: 'the alert catalogue against this school’s rules' },
  'alert-failures': { shape: 'voided', source: 'alert runs that ended with nobody told' },

  'template-register': { shape: 'sheet', source: 'the saved templates' },
  'registration-status': { shape: 'ticks', source: 'SMS and WhatsApp templates against their DLT trail' },
  'template-usage': { shape: 'ranking', source: 'campaigns counted against the template they used' },
};

export const DEFAULT_COMMUNICATION_REPORT_PRESENTATION = {
  shape: 'rows' as ReportShape,
  source: 'communication records',
};

/** Presentation for a category key, never undefined. */
export function categoryPresentation(key: string) {
  return (
    COMMUNICATION_CATEGORY_PRESENTATION[key] ?? DEFAULT_COMMUNICATION_CATEGORY_PRESENTATION
  );
}

/** Presentation for a report key, never undefined. */
export function reportPresentation(id: string) {
  return COMMUNICATION_REPORT_PRESENTATION[id] ?? DEFAULT_COMMUNICATION_REPORT_PRESENTATION;
}

/**
 * A report from the catalogue, by key or by its numbered code.
 *
 * A link can carry either — the cards link by key, and the numbered codes
 * ('2.3') a school writes on a handover note still resolve.
 */
export function findCommunicationReport(id: string): CommunicationReportItem | undefined {
  for (const category of COMMUNICATION_REPORT_CATEGORIES) {
    const match = category.reports.find((report) => report.id === id || report.code === id);
    if (match) return match;
  }
  return undefined;
}

/** Every report id, for the API's own allow-list. */
export function communicationReportIds(): string[] {
  return COMMUNICATION_REPORT_CATEGORIES.flatMap((category) =>
    category.reports.map((report) => report.id),
  );
}

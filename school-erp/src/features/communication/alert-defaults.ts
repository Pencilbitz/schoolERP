import type { AlertChannel, AlertEvent } from '@/features/communication/alert-catalogue';

/**
 * What an alert does at a school that has never set it up.
 *
 * ── What this used to be ───────────────────────────────────────────────────
 * Nothing. No `communication_alert_rules` row meant "off", so a school that had
 * not opened the alerts screen told nobody anything: a parent paid a fee, was
 * granted leave, had a child marked absent, and the app they installed for
 * exactly that stayed silent. The log said "switched off" for almost every
 * firing on the Demo school.
 *
 * ── The default, and why it stops where it does ───────────────────────────
 * The app's own channels only: the bell (`notice`) and the phone (`push`).
 * SMS, WhatsApp and email cost per message on the gateway's side and have
 * DLT/template approval behind them, so they stay a school's decision.
 *
 * And only for a firing that NAMES its people — the family of these children,
 * this member of staff, this applicant. A firing that names nobody resolves
 * to the whole audience (`audienceFor`: no occurrence means everyone), and a
 * default that buzzed every parent in the school about an exam timetable, or
 * every teacher about each enquiry at the front desk, is a broadcast nobody
 * chose. Those wait for the school to switch them on.
 *
 * A row the school wrote always wins, including one that switches the alert
 * OFF: this fills in for "never decided", not for "decided no".
 */

/** The channels a default may use: the free, in-app ones. */
const APP_CHANNELS: readonly AlertChannel[] = ['notice', 'push'];

/** Alerts with their own delivery that must never be defaulted. */
const NEVER_DEFAULT_MODULES = new Set(['portal']);

export interface DefaultAlertRule {
  is_enabled: true;
  channels: AlertChannel[];
  audience: string;
  class_ids: string[];
  section_ids: string[];
  department_ids: string[];
  staff_ids: string[];
  footer_note: null;
}

export interface NamedPeople {
  studentIds?: string[];
  staffIds?: string[];
  applicantIds?: string[];
}

/** Null when the alert stays off for a school with no rule. */
export function defaultAlertRule(
  event: Pick<AlertEvent, 'module' | 'audience' | 'channels' | 'status'>,
  named: NamedPeople,
): DefaultAlertRule | null {
  if (event.status !== 'live') return null;
  if (NEVER_DEFAULT_MODULES.has(event.module)) return null;

  const namesSomebody =
    (named.studentIds?.length ?? 0) > 0 ||
    (named.staffIds?.length ?? 0) > 0 ||
    (named.applicantIds?.length ?? 0) > 0;
  if (!namesSomebody) return null;

  const channels = APP_CHANNELS.filter((channel) => event.channels.includes(channel));
  if (channels.length === 0) return null;

  return {
    is_enabled: true,
    channels,
    audience: event.audience,
    class_ids: [],
    section_ids: [],
    department_ids: [],
    staff_ids: [],
    footer_note: null,
  };
}

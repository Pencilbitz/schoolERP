import type { AlertChannel } from '@/features/communication/alert-catalogue';
import { isOfferedChannel } from '@/features/communication/schema';
import type {
  CommunicationAlertRuleRow,
  CommunicationAudience,
  CommunicationChannel,
} from '@/types/database';

/**
 * What the screen holds per event, before anything is saved.
 *
 * A plain object rather than the row: a school that has never opened this
 * screen has no rows at all, and the list still has to render seventy events
 * with sensible defaults on each. Keeping the draft in this shape means the
 * "never touched" and the "saved last week" cases are the same code.
 */
export interface RuleState {
  is_enabled: boolean;
  channels: AlertChannel[];
  audience: CommunicationAudience;
  lead_days: number;
  send_hour: number | null;
  /* Who exactly (0299). Empty everywhere means "no narrowing". */
  class_ids: string[];
  section_ids: string[];
  department_ids: string[];
  staff_ids: string[];
  footer_note: string | null;
  note: string | null;
}

/** One alert's words on one channel. A template for two channels is two of these. */
export interface TemplateFact {
  id: string;
  event_key: string | null;
  channel: string;
  /** The other channels the same words go out on. Editing them edits all. */
  alsoFor: CommunicationChannel[];
  title: string;
  body: string;
  is_active: boolean;
}

/**
 * The lists a rule may be pointed at.
 *
 * Names travel with the ids so the screen can print "Parents of 8A and 8B"
 * rather than two uuids — and so that an id which no longer resolves shows as
 * missing instead of silently narrowing a rule to nobody.
 */
export interface AlertDirectory {
  classes: { id: string; name: string; sections: { id: string; name: string }[] }[];
  departments: { id: string; name: string }[];
  staff: { id: string; name: string; employee_no: string | null; department_id: string | null }[];
}

export function initialState(
  fallback: { channels: AlertChannel[]; audience: CommunicationAudience },
  rule: CommunicationAlertRuleRow | undefined,
): RuleState {
  /**
   * An untouched event shows the CATALOGUE's defaults — the channels and the
   * audience the event is worth sending on — so that switching one on is a
   * single act rather than a switch followed by four more decisions. Nothing is
   * written until the school presses save, so an unvisited event stays absent
   * from the table rather than being materialised as a row that says "off".
   */
  if (!rule) {
    return {
      is_enabled: false,
      channels: fallback.channels,
      audience: fallback.audience,
      lead_days: 0,
      send_hour: null,
      class_ids: [],
      section_ids: [],
      department_ids: [],
      staff_ids: [],
      footer_note: null,
      note: null,
    };
  }
  return {
    is_enabled: rule.is_enabled,
    // A rule saved before SMS and WhatsApp were withdrawn may still list them.
    channels: rule.channels.filter(isOfferedChannel),
    audience: rule.audience,
    lead_days: rule.lead_days,
    send_hour: rule.send_hour,
    // `?? []` and not a bare read: a row written before 0299 has these columns
    // filled by the database default, but a cached response from before the
    // schema reload does not, and one undefined here would blank a picker.
    class_ids: rule.class_ids ?? [],
    section_ids: rule.section_ids ?? [],
    department_ids: rule.department_ids ?? [],
    staff_ids: rule.staff_ids ?? [],
    footer_note: rule.footer_note ?? null,
    note: rule.note,
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value) => b.includes(value));
}

export function sameState(a: RuleState, b: RuleState): boolean {
  return (
    a.is_enabled === b.is_enabled &&
    a.audience === b.audience &&
    a.lead_days === b.lead_days &&
    a.send_hour === b.send_hour &&
    a.footer_note === b.footer_note &&
    a.note === b.note &&
    sameList(a.channels, b.channels) &&
    sameList(a.class_ids, b.class_ids) &&
    sameList(a.section_ids, b.section_ids) &&
    sameList(a.department_ids, b.department_ids) &&
    sameList(a.staff_ids, b.staff_ids)
  );
}

/**
 * Whether an audience reaches families and children at all.
 *
 * The class pickers are shown for these and hidden for the rest, because
 * "which class" is a question with no meaning when the message is going to the
 * accounts department — and a picker that does nothing is worse than no picker:
 * somebody fills it in and believes the rule is narrower than it is.
 */
export function reachesStudents(audience: CommunicationAudience): boolean {
  return audience === 'all' || audience === 'students' || audience === 'parents' || audience === 'class';
}

/** Whether an audience reaches employees, and so whether departments matter. */
export function reachesStaff(audience: CommunicationAudience): boolean {
  return audience === 'all' || audience === 'staff';
}

/**
 * The one line the card prints for who hears this.
 *
 * Written here rather than in the card because the dialog prints it too, and
 * two summaries of one rule drift the first time somebody adds a facet.
 */
export function describeRecipients(state: RuleState, directory: AlertDirectory): string {
  const parts: string[] = [];

  const base =
    state.audience === 'all'
      ? 'Everyone'
      : state.audience === 'parents'
        ? 'Parents'
        : state.audience === 'students'
          ? 'Students'
          : state.audience === 'staff'
            ? 'Staff'
            : 'One class';

  if (reachesStudents(state.audience) && state.class_ids.length > 0) {
    const names = state.class_ids
      .map((id) => directory.classes.find((klass) => klass.id === id)?.name)
      .filter(Boolean);
    const missing = state.class_ids.length - names.length;
    parts.push(
      `${base} of ${names.slice(0, 3).join(', ')}` +
        (names.length > 3 ? ` +${names.length - 3}` : '') +
        (missing > 0 ? ` (${missing} no longer exist)` : ''),
    );
  } else if (reachesStaff(state.audience) && state.department_ids.length > 0) {
    const names = state.department_ids
      .map((id) => directory.departments.find((department) => department.id === id)?.name)
      .filter(Boolean);
    parts.push(
      `${base} in ${names.slice(0, 2).join(', ')}` + (names.length > 2 ? ` +${names.length - 2}` : ''),
    );
  } else {
    parts.push(`${base}, school-wide`);
  }

  if (state.section_ids.length > 0) {
    parts.push(`${state.section_ids.length} section${state.section_ids.length === 1 ? '' : 's'}`);
  }

  if (state.staff_ids.length > 0) {
    parts.push(
      `copy to ${state.staff_ids.length} ${state.staff_ids.length === 1 ? 'person' : 'people'}`,
    );
  }

  return parts.join(' · ');
}

/** "3 days before, at 09:00" — the other half of the card's summary line. */
export function describeTiming(state: RuleState): string {
  const when =
    state.lead_days === 0
      ? 'When it happens'
      : `${state.lead_days} day${state.lead_days === 1 ? '' : 's'} before`;
  return state.send_hour === null
    ? when
    : `${when}, at ${String(state.send_hour).padStart(2, '0')}:00`;
}

/**
 * The last thing an alert actually did.
 *
 * The single most useful fact on this screen, and the one it could not show
 * until 0301: a rule that is switched on, aimed and worded still tells a school
 * nothing about whether any message has ever left the building. `status`
 * carries the refusals too — `off`, `no_channel`, `no_recipients` are four
 * different reasons a parent was not told and three of them are a setting.
 */
export interface AlertFiring {
  event_key: string;
  status: string;
  fired_at: string;
  /** 0432 — handed to the outbox. What a gateway then said is in `message_log`. */
  queued: number;
  /** Delivered inline. Since 0430 that means the in-app bell and nothing else. */
  sent: number;
  recipients: number;
  detail: string | null;
}

/** "4 minutes ago", "yesterday" — a duration a person reads, not a timestamp. */
export function sinceWords(iso: string): string {
  const then = new Date(iso).getTime();
  const minutes = Math.round((Date.now() - then) / 60000);

  if (!Number.isFinite(minutes) || minutes < 0) return 'just now';
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

  const days = Math.round(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString('en-IN');
}

/**
 * What the card says about a firing, in one clause.
 *
 * Written as a sentence about the SCHOOL's message rather than about the
 * system's status: "nothing sent — no channel ticked" is something a clerk can
 * act on; "no_channel" is a column value.
 */
export function firingWords(firing: AlertFiring): { text: string; tone: 'good' | 'warn' | 'mute' } {
  const when = sinceWords(firing.fired_at);

  switch (firing.status) {
    /**
     * The normal ending since 0430. Deliberately not worded as "sent": at the
     * moment this row is written nought of those messages have reached
     * anybody, and a school that could not tell a working queue from a dead one
     * is exactly what the outbox was built to prevent. "Handed on" is the
     * truth, and Communication → history is where the deliveries appear.
     */
    case 'queued':
      return {
        text: `Handed on ${when} — ${firing.queued} message${firing.queued === 1 ? '' : 's'} to send`,
        tone: 'good',
      };
    case 'sent':
      return {
        text: `Last sent ${when} — ${firing.sent} message${firing.sent === 1 ? '' : 's'}`,
        tone: 'good',
      };
    case 'nothing_sent':
      return { text: `Tried ${when}, nothing went out — ${firing.detail ?? ''}`, tone: 'warn' };
    case 'no_channel':
      return { text: `Triggered ${when} with no channel ticked`, tone: 'warn' };
    case 'no_recipients':
      return { text: `Triggered ${when} — ${firing.detail ?? 'nobody to tell'}`, tone: 'mute' };
    case 'off':
      return { text: `Triggered ${when} while switched off`, tone: 'mute' };
    default:
      return { text: `Failed ${when} — ${firing.detail ?? 'see the log'}`, tone: 'warn' };
  }
}

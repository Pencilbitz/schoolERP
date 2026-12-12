import 'server-only';

import { after } from 'next/server';

import {
  isDialable,
  isMailable,
  resolveSegments,
  type Recipient,
  type StoredSegment,
  RECIPIENT_KIND,
} from '@/features/communication/audience';
import {
  alertEvent,
  defaultContent,
  type AlertChannel,
  type AlertEvent,
  type AlertEventKey,
} from '@/features/communication/alert-catalogue';
import { defaultAlertRule } from '@/features/communication/alert-defaults';
import { enqueue, type OutboxMessage } from '@/features/communication/outbox';
import { alertPriority } from '@/features/communication/priority';
import {
  knownUnreachable,
  loadRoutingPolicy,
  routePhoneChannels,
  type RoutingPolicy,
} from '@/features/communication/routing';
import { getSession } from '@/lib/auth/session';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createClient, createAdminClient } from '@/lib/supabase/server';
import {
  loadModulePreferences,
  loadPreferences,
  type PreferenceSet,
} from '@/features/communication/preferences';
import { renderEmailHtml, renderPlainText } from '@/features/communication/markup';

/**
 * The thing that makes an automatic alert actually send.
 *
 * ── What was wrong before ─────────────────────────────────────────────────
 * 0298 gave a school a screen to switch eighty-one alerts on, 0299 gave it one
 * to aim them, and NOTHING read either table. Every rule was a preference with
 * no consequence: a school could arm the absence alert, aim it at 8B, edit its
 * wording, and no message anywhere in the product changed. The four events the
 * catalogue called `live` were live in spite of the rules, not because of them
 * — each sent from inside its own module, to its own audience, with its own
 * hard-coded sentence.
 *
 * This module is the seam that was missing. One function, called from wherever
 * the event actually happens, that answers the whole question: is this alert
 * on, who does this school want told, in what words, on which channels — and
 * then writes one row per message into `message_outbox`.
 *
 * ── Why it queues rather than sends (0430) ────────────────────────────────
 * It used to send. It resolved four hundred parents and called the SMS gateway
 * four hundred times, from inside a server action's `after()`. If that
 * invocation was torn down at parent 180 — a deploy, a timeout, an OOM, the
 * platform reclaiming a function that had already answered its request — the
 * remaining 220 messages did not fail. They ceased to exist: nothing had
 * recorded that they were meant, so nothing could ever send them, and the
 * screen had already told the clerk the alert went out.
 *
 * So the decision and the delivery are now two different moments with a table
 * between them. This module still owns the decision — entirely, including the
 * exact sentence each person gets. `features/communication/outbox-drain.ts`
 * owns the delivery. Nothing here calls a provider, and nothing here may.
 *
 * ── Why it never throws ───────────────────────────────────────────────────
 * An alert is a consequence of something that already happened. The receipt is
 * issued, the visitor is inside the building, the leave is approved — and if
 * the queue is having a bad afternoon, none of that may be undone. Every
 * failure here is caught, recorded in `communication_alert_log`, and returned
 * as a status the caller is free to ignore. A caller that awaits this and does
 * nothing with the result is using it correctly.
 *
 * ── Why the audience goes through `resolveSegments` ───────────────────────
 * Because the composer already answers "the parents of 8B, but only the ones
 * on the Palladam bus" and answering it a second time here would be a second
 * thing to drift. A rule is translated into the segments that screen already
 * speaks, and the existing resolver does the work.
 */

/* -------------------------------------------------------------------------- */
/* What a caller passes                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The reads every firing of one rule repeats, held for one sweep.
 *
 * ── What this is for ───────────────────────────────────────────────────────
 * The scheduled alert sweep fires one alert PER ROW it finds: one per child
 * with a birthday, one per pupil on a continuous absence, one per expiring
 * vehicle document. That per-row shape is right — each occurrence has its own
 * recipients, its own variables and its own line in the log — but most of the
 * reads behind it do not vary by row at all:
 *
 *   the RULE            the same row for every child under it
 *   its TEMPLATES       the same words
 *   the SCHOOL's name   the same school
 *   its ROLL            who the rule is narrowed to, where it narrows
 *   its OPT-OUTS        the module's `notification_preferences`
 *   its ROUTING         `message_routing_settings`, one row per school
 *
 * Every one of them was being fetched again for each child. The first three
 * were the original finding — a school with twenty-four birthdays asked
 * seventy-two questions it already had the answers to, once per school per day
 * across five hundred of them (SCALE-PLAN.md SESSION I) — and the roll, the
 * opt-outs and the routing policy are the same argument one rung down: a
 * four-hundred-child absence run asked for them four hundred times.
 *
 * What is deliberately NOT here is the AUDIENCE. `studentIds` is what makes one
 * birthday reach one family, so it is resolved per occurrence; grouping
 * guardian resolution across children means carrying a child id through a
 * shared recipient list and splitting it again afterwards, and getting that
 * wrong sends one family another family's alert (OI-32).
 *
 * ── Why the caller owns it ─────────────────────────────────────────────────
 * A module-level cache would outlive the request and serve a rule somebody
 * switched off a minute ago — silence that nothing explains. This is created by
 * the sweep, passed in, and dropped when the sweep ends, so its lifetime is
 * exactly one run and a rule change is picked up by the next one.
 *
 * Not passing one is always correct: every firing then reads for itself, which
 * is what the thirty event-driven callers inside a request should keep doing.
 */
/** The rule row, as every read of it below actually uses it. */
interface AlertRuleRow {
  is_enabled: boolean;
  channels: AlertChannel[];
  audience: string;
  class_ids: string[] | null;
  section_ids: string[] | null;
  department_ids: string[] | null;
  staff_ids: string[] | null;
  footer_note: string | null;
}

export interface AlertSweepCache {
  rules: Map<string, AlertRuleRow | null>;
  /**
   * Which children are inside a rule's classes, by rule.
   *
   * An occurrence-scoped alert names one child, and the audience then asks "is
   * that child in the classes this rule is narrowed to?" — one query per child,
   * asked again for every birthday and every absence under the same rule. The
   * answer does not depend on the child: it is the rule's roll. Read once and
   * the per-child question becomes a set lookup.
   *
   * `null` means the rule has no narrowing, so every named child qualifies.
   */
  narrowed: Map<string, Set<string> | null>;
  templates: Map<string, Map<string, { title: string; body: string; dlt_template_id: string | null }>>;
  schoolNames: Map<string, string>;
  /**
   * The school's channel-routing policy, by school.
   *
   * Five booleans that decide whether a ticked SMS and a ticked WhatsApp are
   * two messages or one with a fallback. It is a property of the SCHOOL, so
   * every firing under every rule of that school got the same answer, and
   * `loadRoutingPolicy`'s own header already said it should be read once per
   * firing rather than once per recipient — one sweep is the next rung of the
   * same argument.
   */
  routing: Map<string, RoutingPolicy>;
  /**
   * What the school's people have declined for this event's module, by
   * school:event — the same key as `rules` and `templates`.
   *
   * `loadPreferences` is scoped to the module, so it is the same read for every
   * firing under one rule; only the list of people it was asked about changed.
   * `loadModulePreferences` answers for all of them at once and `declined()` is
   * then a set lookup, exactly as the per-firing version was.
   *
   * `null` is "the module-wide read could not be completed" — see
   * `loadModulePreferences`. Stored rather than retried, so one school with an
   * enormous opt-out table does not re-attempt it for each of its firings.
   */
  preferences: Map<string, PreferenceSet | null>;
}

/** A scratchpad for one sweep. Create it per run, never per process. */
export function newAlertSweep(): AlertSweepCache {
  return {
    rules: new Map(),
    templates: new Map(),
    schoolNames: new Map(),
    narrowed: new Map(),
    routing: new Map(),
    preferences: new Map(),
  };
}

export interface AlertFireInput {
  /**
   * The placeholders in the text, by the catalogue's own variable names.
   *
   * Numbers are formatted the way a parent reads them — `{{amount}}` given
   * `2400` arrives as `₹2,400`, because every caller would otherwise format it
   * slightly differently and a school would see three shapes of rupee in three
   * messages from one system.
   */
  vars?: Record<string, string | number | null | undefined>;
  /**
   * The children this occurrence is about.
   *
   * Given, the alert reaches THEIR families and nobody else — narrowed further
   * by the rule's classes, which is how "absences, but only for LKG" works. Not
   * given, the rule's own audience is resolved in full, which is what a digest
   * or a school-wide announcement wants.
   */
  studentIds?: string[];
  /** The employees this occurrence is about. Same rule, on the staff side. */
  staffIds?: string[];
  /**
   * The people this is about who are not on the roll at all — an admission
   * enquiry, an applicant's parent.
   *
   * They are a third side, not a variety of parent: an applicant has no
   * student row, no guardian row and no class, so none of the audience words
   * reach them and no narrowing applies. Named here, they are always told;
   * the rule's audience decides who ELSE is, which for an offer letter is
   * usually nobody.
   */
  applicantIds?: string[];
  /** Where to go to see it, for the in-app bell. */
  link?: string;
  /** What it was about, for the log. */
  entity?: { type: string; id: string | null };
  /**
   * For a caller with no session — a webhook, a scheduled sweep.
   *
   * The service role bypasses RLS, so the school id travels WITH it and every
   * query below filters on it explicitly. Supplying one without the other is
   * how a single school's alert reaches every tenant in the database.
   */
  elevated?: { schoolId: string; actorId?: string | null };
  /**
   * A scratchpad shared by every firing in one sweep — see `AlertSweepCache`.
   *
   * Only the rule, the templates and the school name are taken from it. The
   * audience is NOT: it is resolved per occurrence, because `studentIds` is
   * what makes one birthday reach one family.
   */
  sweep?: AlertSweepCache;
}

export type AlertFireStatus =
  /** Written to `message_outbox`. The normal, successful ending. */
  | 'queued'
  /** Delivered inline. Since the outbox this means the in-app bell and nothing else. */
  | 'sent'
  | 'nothing_sent'
  | 'off'
  | 'no_channel'
  | 'no_recipients'
  | 'error';

export interface AlertFireResult {
  status: AlertFireStatus;
  recipients: number;
  /** Messages handed to `message_outbox`. Their fate is in `message_log`, later. */
  queued: number;
  /** Delivered inline — the bell. NOT a count of messages a provider accepted. */
  sent: number;
  failed: number;
  skipped: number;
  channels: AlertChannel[];
  detail: string | null;
}

function result(
  status: AlertFireStatus,
  detail: string | null,
  extra?: Partial<AlertFireResult>,
): AlertFireResult {
  return {
    status,
    recipients: 0,
    queued: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    channels: [],
    detail,
    ...extra,
  };
}

/* -------------------------------------------------------------------------- */
/* Words                                                                      */
/* -------------------------------------------------------------------------- */

/** Rupees, the way they appear on a receipt. One shape, for every alert. */
function money(value: number): string {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

function asText(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'number' ? money(value) : value;
}

/**
 * Substitute the placeholders, and leave the ones nobody supplied alone.
 *
 * Same rule as the composer's `personalise`, for the same reason: a token this
 * system understands and cannot fill renders as nothing, because a sentence
 * with a gap still reads — but a token nobody has ever heard of survives as
 * `{{studnet_name}}`, where the school can SEE the typo it made in the editor.
 * Blanking it would hide the mistake behind a message that merely reads oddly.
 */
function fill(
  text: string,
  vars: Record<string, string | number | null | undefined>,
  person: Recipient,
  schoolName: string,
): string {
  const values: Record<string, string> = {
    school_name: schoolName,
    school: schoolName,
    name: person.name,
    date: new Date().toLocaleDateString('en-IN'),
    // The child a guardian's message is about, when the caller did not name one
    // — `facts` carries it from `guardian_students.is_primary`.
    student_name: asText(vars.student_name) || (person.facts?.studentName ?? ''),
    class_name: asText(vars.class_name) || (person.facts?.className ?? ''),
    /**
     * The employee the message is addressed TO.
     *
     * Staff-audience alerts — a marks deadline, a call-back due — are written
     * as "Dear {{staff_name}}", and the name differs per recipient, so it
     * cannot travel in the `vars` bag the way an exam name can. Without this
     * the token rendered literally in every one of those messages.
     */
    staff_name: asText(vars.staff_name) || (person.kind === 'staff' ? person.name : ''),
  };

  for (const [key, value] of Object.entries(vars)) {
    values[key] = asText(value);
  }

  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole, token: string) => {
    const key = token.toLowerCase();
    return key in values ? values[key] : whole;
  });
}

interface Wording {
  title: string;
  body: string;
  /**
   * The registration this exact body was cleared under.
   *
   * Read from the template row for THIS channel, so it means whatever that
   * channel's portal handed back — a numeric DLT id for SMS, an approved
   * template name for WhatsApp. The caller is already inside a per-channel
   * branch, which is what keeps the two from being handed to the wrong gateway.
   */
  dlt: string | null;
}

/**
 * What this school says on this channel — its own words if it has written any.
 *
 * Falls back to the catalogue, and does NOT write anything: a school that has
 * never pressed "write the default text" still gets working alerts, and the
 * template row appears only when somebody edits it. Materialising a row here
 * would fill the templates screen with eighty-one entries nobody asked for.
 */
function wordingFor(
  event: AlertEvent,
  channel: AlertChannel,
  templates: Map<string, { title: string; body: string; dlt_template_id: string | null }>,
  footer: string | null,
): Wording {
  const held = templates.get(channel);
  const fallback = defaultContent(event, channel);

  const body = held?.body ?? fallback.body;

  return {
    title: held?.title ?? fallback.title,
    // The school's own closing line, on every channel. An SMS pays for it by
    // the character, which is why it is a setting and not a constant.
    body: footer ? `${body}\n\n${footer}` : body,
    dlt: held?.dlt_template_id ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/* Who                                                                        */
/* -------------------------------------------------------------------------- */

type SupabaseLike = Awaited<ReturnType<typeof createClient>>;

/**
 * The rule, translated into the segments the composer already speaks.
 *
 * ── Why the named ids are intersected here and not passed through ─────────
 * `segmentSchema.ids` means "exactly these, ignore the filters" — the right
 * reading for a person composing a notice while looking at the list. It is the
 * wrong reading for a rule: an absence alert aimed at LKG, told about a child
 * in UKG, must send NOTHING. Passing the child through as `ids` would send it
 * anyway and the school would never know its narrowing had been ignored. So
 * the children are filtered against the narrowing first, and an empty result is
 * a deliberate, recorded silence.
 */
async function audienceFor(
  supabase: SupabaseLike,
  schoolId: string | null,
  rule: {
    audience: string;
    class_ids: string[];
    section_ids: string[];
    department_ids: string[];
    staff_ids: string[];
  },
  input: AlertFireInput,
  /** Identifies this rule inside the sweep cache — see `AlertSweepCache`. */
  narrowKey: string,
): Promise<{ people: Recipient[]; aimedElsewhere: boolean }> {
  const sweep = input.sweep;
  const scope = <T>(query: T): T =>
    schoolId ? (query as { eq(c: string, v: string): T }).eq('school_id', schoolId) : query;

  const narrowing = [...rule.class_ids, ...rule.section_ids];
  const segments: StoredSegment[] = [];

  /**
   * The rule's roll, read once for the sweep rather than once per child.
   *
   * Only used when a sweep cache is supplied and the rule actually narrows;
   * every other caller keeps the per-child query below, which is correct and is
   * one round trip for a single firing.
   */
  let narrowedRoll: Set<string> | null | undefined;
  if (sweep && narrowing.length > 0) {
    if (sweep.narrowed.has(narrowKey)) {
      narrowedRoll = sweep.narrowed.get(narrowKey);
    } else {
      const rows = await selectAll<{ id: string }>(
        () =>
          scope(
            supabase
              .from('students')
              .select('id')
              .or(`class_id.in.(${narrowing.join(',')}),section_id.in.(${narrowing.join(',')})`),
          ) as never,
        { label: 'students/alert-narrowing' },
      );
      narrowedRoll = new Set(rows.map((row) => row.id));
      sweep.narrowed.set(narrowKey, narrowedRoll);
    }
  }

  /**
   * ── The rule that stops one child's absence reaching four hundred families ──
   *
   * An occurrence-scoped alert NAMES its subjects: this child was marked
   * absent, this employee applied for leave. The audience then says whom
   * around that subject to tell — the family, the child, the colleague.
   *
   * It must never be read as "and also everybody else". `visitor.gate_pass`
   * ships with audience `all` because a school may want the gate, the class
   * teacher and the parent told; combined with a named student that has to mean
   * "that student's side of `all`", not "that student plus every parent and
   * every employee in the school". So when a caller names subjects at all, only
   * the sides it named take part, and an alert about a visitor never reaches a
   * parent who has nothing to do with them.
   *
   * A caller that names nobody — a digest, a holiday announcement — resolves
   * the whole audience, which is exactly what those alerts mean.
   */
  const occurrence =
    input.studentIds !== undefined ||
    input.staffIds !== undefined ||
    input.applicantIds !== undefined;

  const wantsStudents =
    (rule.audience === 'all' ||
      rule.audience === 'students' ||
      rule.audience === 'parents' ||
      rule.audience === 'class') &&
    (!occurrence || input.studentIds !== undefined);
  const wantsStaff =
    (rule.audience === 'all' || rule.audience === 'staff') &&
    (!occurrence || input.staffIds !== undefined);

  let aimedElsewhere = false;

  /* ── The children ─────────────────────────────────────────────────────── */
  let children = input.studentIds ?? [];
  if (children.length > 0 && narrowing.length > 0) {
    let kept: string[];
    if (narrowedRoll) {
      // The same intersection, against the roll already in hand.
      kept = children.filter((id) => narrowedRoll.has(id));
    } else {
      /**
       * Chunked, because the caller decides how many children this is.
       *
       * One firing of the sweep names one child, but `fireAlert` is not only
       * the sweep: `promote_students` announces a whole run in one call and its
       * schema allows five hundred ids, and the discipline and library callers
       * pass lists of their own. Five hundred uuids in one `.in(…)` is a query
       * string near twenty kilobytes — and the read's answer was capped at the
       * thousand rows PostgREST returns without saying so. Both ends of that
       * fail in the same direction here: fewer ids come back, `kept` is short,
       * and children who ARE in the rule's classes are quietly dropped from
       * the audience. `selectAllIn` chunks the question and pages the answer;
       * for the one-child firing it is the same single request it always was.
       */
      try {
        const rows = await selectAllIn<{ id: string }>(
          children,
          (chunk) =>
            scope(
              supabase
                .from('students')
                .select('id')
                .in('id', chunk)
                .or(`class_id.in.(${narrowing.join(',')}),section_id.in.(${narrowing.join(',')})`),
            ) as never,
          { label: 'students/alert-narrowing-named' },
        );
        kept = rows.map((row) => row.id);
      } catch {
        /*
          The same empty answer the discarded `error` gave.

          This read used to destructure `{ data }` and ignore the error, so a
          failure meant `kept = []` — no recipients, and the firing recorded as
          "aimed at other classes". `selectAllIn` throws instead, and letting
          it through would change that record into an `error` row. Which is the
          more honest word is a separate argument from this one; what matters
          for a performance change is that the same thing happens.
        */
        kept = [];
      }
    }
    if (kept.length === 0) aimedElsewhere = true;
    children = kept;
  }

  if (wantsStudents && !(input.studentIds && children.length === 0)) {
    if (rule.audience === 'students') {
      segments.push({
        kind: 'students',
        // Named children win here because they ARE the narrowing — they have
        // already been intersected with the rule's classes above.
        ids: children,
        filters: children.length > 0 ? [] : narrowing,
      });
    } else {
      segments.push({
        kind: 'parents',
        children,
        // ANDed with `children` inside the resolver, which is the intersection
        // this alert wants: the parents of these children, in these classes.
        classes: children.length > 0 ? [] : narrowing,
      });
    }
  }

  /* ── The employees ────────────────────────────────────────────────────── */
  let named = input.staffIds ?? [];
  if (named.length > 0 && rule.department_ids.length > 0) {
    const { data } = await scope(
      supabase
        .from('staff')
        .select('id')
        .in('id', named)
        .in('department_id', rule.department_ids),
    );
    const kept = (data ?? []).map((row) => row.id);
    if (kept.length === 0 && !wantsStudents) aimedElsewhere = true;
    named = kept;
  }

  if (wantsStaff && !(input.staffIds && named.length === 0)) {
    segments.push({
      kind: 'staff',
      ids: named,
      filters: named.length > 0 ? [] : rule.department_ids,
    });
  }

  /* ── The applicants this is about, whatever the audience says ─────────── */
  if (input.applicantIds && input.applicantIds.length > 0) {
    segments.push({ kind: 'applicants', ids: input.applicantIds });
  }

  /* ── And the people the school always wants copied ────────────────────── */
  if (rule.staff_ids.length > 0) {
    segments.push({ kind: 'staff', ids: rule.staff_ids });
  }

  if (segments.length === 0) return { people: [], aimedElsewhere };

  const people = await resolveSegments(
    segments,
    schoolId ? { client: supabase, schoolId } : undefined,
  );

  /**
   * One person, once.
   *
   * A department head who is also on the copy list would otherwise be told
   * twice — and pay twice, on SMS. Keyed on kind AND id because a guardian and
   * a staff member may share neither table nor id space.
   */
  const seen = new Set<string>();
  const unique: Recipient[] = [];
  for (const person of people) {
    const key = `${person.kind}:${person.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(person);
  }

  return { people: unique, aimedElsewhere };
}

/**
 * Which of these people have a device registered in this school.
 *
 * Read with the service role whoever fired the alert. `device_tokens` lets a
 * signed-in user see only their own rows unless they are a school admin, so a
 * class teacher marking the register would otherwise see no family's device and
 * queue no push at all.
 *
 * Scoped by school because `sendPush` is: a device registered while signed in
 * to another school is not one this school's alert can reach.
 *
 * `null` means "could not tell", and the caller then queues everybody. A failed
 * read should not silence every push in the school. The drain resolves devices
 * again at send time and records "not installed" for anyone who has none.
 */
async function profilesWithDevices(
  schoolId: string,
  profileIds: string[],
): Promise<Set<string> | null> {
  if (profileIds.length === 0) return new Set();
  try {
    const admin = createAdminClient();
    const rows = await selectAllIn<{ profile_id: string }>(
      profileIds,
      (chunk) =>
        admin
          .from('device_tokens')
          .select('profile_id')
          .eq('school_id', schoolId)
          .in('profile_id', chunk),
      { label: 'device_tokens' },
    );
    return new Set(rows.map((row) => row.profile_id));
  } catch (error) {
    console.error('[alert] device lookup failed — queueing push for everybody', error);
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* The firing                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Fire one automatic alert, if this school has asked for it.
 *
 * Call it AFTER the write it reports on has succeeded, and do not let it decide
 * anything: `void fireAlert(...)` is a perfectly good use, and awaiting it only
 * to ignore the result is another.
 */
export async function fireAlert(
  eventKey: AlertEventKey,
  input: AlertFireInput = {},
): Promise<AlertFireResult> {
  const event = alertEvent(eventKey);
  if (!event) return result('error', `No alert in this build is called "${eventKey}".`);

  let schoolId: string | null = null;
  let actorId: string | null = null;

  try {
    if (input.elevated) {
      schoolId = input.elevated.schoolId;
      actorId = input.elevated.actorId ?? null;
    } else {
      /**
       * `getSession`, never `requireSession`.
       *
       * The latter redirects, and a redirect thrown from inside somebody else's
       * server action would abort the write that has already happened — an
       * alert must never be able to undo the thing it is reporting.
       */
      const session = await getSession();
      if (!session) return result('error', 'No session; the alert was not sent.');
      schoolId = session.schoolId;
      actorId = session.userId;
    }
  } catch (error) {
    return result('error', error instanceof Error ? error.message : 'Could not start.');
  }

  /**
   * The school's rule decides, not the permissions of whoever triggered it.
   *
   * ── What this used to do ──────────────────────────────────────────────────
   * A firing from a server action ran every read below under the SIGNED-IN
   * user's RLS. The rule, the wording and the audience are Communication data,
   * and `communication_alert_rules_select` admits only people who can VIEW
   * Communication; the log insert admits only people who can EDIT it. Checked
   * on production (2026-12-04) by impersonating real members:
   *
   *     DEMO Parent           sees 0 of the school's 7 rules
   *     DEMOSCH01 Parent      sees 0 of 4
   *     DEMOSCH01 Teacher     sees 4 of 4, cannot write the log
   *     DEMO01 Accountant     cannot see Communication at all
   *
   * So a help-desk acknowledgement raised by a family, a receipt taken by an
   * accountant without the Communication page, and every alert from anybody
   * without Communication edit were read as "switched off" — or fired and left
   * no log row — whatever the school had set. The alerts screen showed them on.
   *
   * ── Why elevating here is safe ────────────────────────────────────────────
   * Every web caller fires AFTER its own write succeeded under the user's RLS,
   * so the event is already proven; the session above proves who and which
   * school. From here on this is the same path the hourly sweep and
   * `/api/mobile/alerts` have always taken: the service role, with the school
   * id on every query (see `AlertFireInput.elevated`).
   */
  const supabase = createAdminClient() as unknown as SupabaseLike;

  const log = async (outcome: AlertFireResult) => {
    try {
      await supabase.from('communication_alert_log').insert({
        school_id: schoolId!,
        event_key: eventKey,
        status: outcome.status,
        channels: outcome.channels,
        recipients: outcome.recipients,
        queued: outcome.queued,
        sent: outcome.sent,
        failed: outcome.failed,
        skipped: outcome.skipped,
        detail: outcome.detail,
        entity_type: input.entity?.type ?? null,
        entity_id: input.entity?.id ?? null,
        actor_id: actorId,
      });
    } catch {
      // A log that cannot be written must not stop a message that can be sent.
      // The alternative — throwing here — would mean a full log table silences
      // every alert in the school.
    }
    return outcome;
  };

  try {
    /* ── Is it on? ──────────────────────────────────────────────────────── */
    const sweepKey = `${schoolId ?? ''}:${eventKey}`;

    let rule: AlertRuleRow | null;
    if (input.sweep?.rules.has(sweepKey)) {
      rule = input.sweep.rules.get(sweepKey) ?? null;
    } else {
      const { data } = await supabase
        .from('communication_alert_rules')
        .select('*')
        .eq('event_key', eventKey)
        .eq('school_id', schoolId!)
        .maybeSingle();
      rule = (data as AlertRuleRow | null) ?? null;
      input.sweep?.rules.set(sweepKey, rule);
    }

    // No row is "never decided": the app's own channels (bell + push) for a
    // firing about named people, otherwise off — see `alert-defaults.ts`. A row
    // that switches the alert off is still off. Either way it is recorded, so
    // "why was the parent not told" stays answerable.
    if (!rule) rule = defaultAlertRule(event, input);
    if (!rule || !rule.is_enabled) {
      return log(result('off', 'The alert is switched off for this school.'));
    }

    const channels = (rule.channels as AlertChannel[]).filter((channel) =>
      event.channels.includes(channel),
    );
    if (channels.length === 0) {
      return log(result('no_channel', 'Switched on, but no channel is ticked.'));
    }

    /* ── Who ────────────────────────────────────────────────────────────── */
    const { people, aimedElsewhere } = await audienceFor(
      supabase,
      schoolId,
      {
        audience: rule.audience,
        class_ids: rule.class_ids ?? [],
        section_ids: rule.section_ids ?? [],
        department_ids: rule.department_ids ?? [],
        staff_ids: rule.staff_ids ?? [],
      },
      input,
      sweepKey,
    );

    if (people.length === 0) {
      return log(
        result(
          'no_recipients',
          aimedElsewhere
            ? 'This alert is aimed at other classes or departments.'
            : 'Nobody in the chosen audience could be found.',
          { channels },
        ),
      );
    }

    /* ── Words ──────────────────────────────────────────────────────────── */
    let templates = input.sweep?.templates.get(sweepKey);
    if (!templates) {
      const { data: rows } = await supabase
        .from('communication_templates')
        .select('channel, title, body, dlt_template_id')
        .eq('event_key', eventKey)
        .eq('school_id', schoolId!);
      templates = new Map(
        (rows ?? []).map((row) => [
          row.channel,
          { title: row.title, body: row.body, dlt_template_id: row.dlt_template_id },
        ]),
      );
      input.sweep?.templates.set(sweepKey, templates);
    }

    let schoolName = schoolId ? input.sweep?.schoolNames.get(schoolId) : undefined;
    if (!schoolName) {
      const { data: school } = await supabase
        .from('schools')
        .select('name')
        .eq('id', schoolId!)
        .maybeSingle();
      schoolName = school?.name ?? 'your school';
      if (schoolId) input.sweep?.schoolNames.set(schoolId, schoolName);
    }

    /* ── Queue ──────────────────────────────────────────────────────────── */
    //
    // What used to be a send loop is now a build loop. Every message this
    // firing means is rendered here — where the audience, the template and the
    // school name are already in hand — and written down in one statement. The
    // gateway is somebody else's problem, minutes later, in a process that can
    // die without taking the messages with it.
    /**
     * What these people have declined — 0525.
     *
     * Loaded once for the whole firing rather than per person per channel: a
     * continuous-absence run is four hundred people and this is one query
     * scoped to the one module the event belongs to.
     *
     * An urgent event skips the table entirely and `declined()` answers false
     * for everybody. That is stated in `preferences.ts` rather than here so
     * that every caller inherits it and no future sender has to remember.
     *
     * ── Once per sweep, where there is a sweep ──────────────────────────────
     * A firing is per occurrence, so "once for the whole firing" was still once
     * per birthday and once per absence — the same school, the same module,
     * four hundred times. With a sweep cache the module's opt-outs are read
     * once and every firing asks the same set the same question; see
     * `loadModulePreferences` for why a superset answers identically, and for
     * the one case where it refuses and this falls back to the narrow read
     * below. Without a sweep — the thirty event-driven callers — nothing
     * changes: one firing, one read, about the people in front of it.
     */
    let preferences = input.sweep?.preferences.get(sweepKey) ?? null;
    if (input.sweep && !input.sweep.preferences.has(sweepKey)) {
      preferences = await loadModulePreferences({ schoolId: schoolId!, eventKey });
      input.sweep.preferences.set(sweepKey, preferences);
    }

    if (!preferences) {
      preferences = await loadPreferences({
        schoolId: schoolId!,
        eventKey,
        profileIds: people.map((person) => person.profileId),
      });
    }

    const outcome: AlertFireResult = {
      status: 'queued',
      recipients: people.length,
      queued: 0,
      sent: 0,
      failed: 0,
      skipped: 0,
      channels,
      detail: null,
    };

    const bell: string[] = [];
    const vars = input.vars ?? {};
    const queue: OutboxMessage[] = [];
    const priority = alertPriority(eventKey);

    /**
     * ── The idempotency key, and why the DATE is in it ────────────────────
     *
     * `enqueue` has taken a key since 0529 and nothing passed one. This is
     * where it earns its keep: every alert here is found by a SWEEP, and a
     * sweep is the thing that re-runs. A timed-out hourly pass, a webhook
     * redelivered, a worker restarted mid-school — each finds the same
     * absentees and the same overdue families and queues them again.
     *
     * The parts are §19's: the event, the record it is about, the person, the
     * channel. Plus the DAY, and that part is not decoration — without it this
     * would be actively wrong. `fee.due_reminder` is *supposed* to fire every
     * day until the money arrives; keyed on the family alone, the first
     * reminder would be the only one they ever got. With the date, a repeat
     * within the day is suppressed and tomorrow's still goes.
     *
     * `entity` distinguishes two alerts of one kind on one day — two visitors,
     * two payments — and where a sweep has no entity to name (a fee reminder
     * is about a family, not a row) the person and the day are exactly the
     * right grain: one reminder, per family, per day.
     *
     * Not applied to campaigns. A clerk who presses Send twice meant twice,
     * and `deliverSegmented` passes no key for that reason.
     */
    const today = new Date().toISOString().slice(0, 10);
    const idempotencyFor = (person: Recipient, channel: string) =>
      [
        'alert',
        eventKey,
        input.entity?.id ?? 'no-entity',
        person.profileId ?? person.phone ?? person.email ?? 'unknown',
        channel,
        today,
      ].join(':');

    /**
     * The words for each ticked channel, worked out once.
     *
     * `wordingFor` reads a map and falls back to the catalogue — cheap, but
     * four hundred recipients would call it four hundred times per channel for
     * an answer that cannot vary between them.
     */
    const wordings = new Map<AlertChannel, ReturnType<typeof wordingFor>>();
    for (const channel of channels) {
      wordings.set(channel, wordingFor(event, channel, templates, rule.footer_note ?? null));
    }

    /**
     * One queued message, addressed to one person on one channel.
     *
     * `fallback` is the channel to try if this one refuses the recipient
     * outright — and its words are rendered here, beside the primary's, because
     * an SMS sentence is not a WhatsApp sentence. See `features/communication/
     * routing.ts` for why the fallback exists at all.
     */
    const build = (
      channel: Exclude<AlertChannel, 'notice' | 'push'>,
      person: Recipient,
      fallback: 'sms' | 'whatsapp' | null,
    ): OutboxMessage => {
      const wording = wordings.get(channel)!;
      const fallbackWording = fallback ? wordings.get(fallback) : undefined;
      const render = (text: string) => renderPlainText(fill(text, vars, person, schoolName));

      return {
        schoolId: schoolId!,
        channel,
        recipient: (channel === 'email' ? person.email : person.phone)!,
        subject: channel === 'email' ? fill(wording.title, vars, person, schoolName) : null,
        body: render(wording.body),
        html:
          channel === 'email'
            ? renderEmailHtml(fill(wording.body, vars, person, schoolName))
            : null,
        // The same registration, handed to the channel it was cleared under — a
        // DLT id is not a WhatsApp template name and a gateway given the wrong
        // one refuses the message.
        dltId: channel === 'sms' ? wording.dlt : null,
        templateId: channel === 'whatsapp' ? wording.dlt : null,
        priority,
        purpose: `alert.${eventKey}`,
        entityType: input.entity?.type ?? 'communication_alert_rules',
        entityId: input.entity?.id ?? null,
        createdBy: actorId,
        /**
         * Who this is FOR — 0517, which this module never did.
         *
         * `deliverSegmented` has stamped these on campaign rows since 0517 and
         * `fireAlert` was written without them, so every alert ever sent —
         * 135 rows on this database, every absence and every birthday — landed
         * in `message_log` with no recipient recorded. The Inbox then falls
         * back to matching the ADDRESS, and on this data one address belongs
         * to a staff member and two students at once. The half of the
         * attribution fix that mattered most was missing from the messages
         * families actually receive.
         */
        recipientProfileId: person.profileId,
        recipientKind: RECIPIENT_KIND[person.kind],
        // One of these per person per channel per day — see `idempotencyFor`.
        idempotencyKey: idempotencyFor(person, channel),
        fallbackChannel: fallback,
        fallbackBody: fallbackWording ? render(fallbackWording.body) : null,
        fallbackDltId: fallback === 'sms' ? (fallbackWording?.dlt ?? null) : null,
        fallbackTemplateId: fallback === 'whatsapp' ? (fallbackWording?.dlt ?? null) : null,
      };
    };

    /* ── The board and the bell ─────────────────────────────────────────── */
    //
    // `notice` and `push` both land in the in-app notification centre: a person
    // signed in SEES it, whether or not any device of theirs can be reached.
    //
    // The bell is written INLINE rather than queued. A notification is a row in
    // this same database: queueing it would buy no durability — the insert
    // either commits or it does not — and would cost it the minutes until the
    // next drain, on the one channel a parent might be looking at right now.
    if (channels.includes('notice') || channels.includes('push')) {
      for (const person of people) {
        if (person.profileId) bell.push(person.profileId);
      }
    }

    /* ── Push: the same people's phones and browsers ────────────────────── */
    //
    // This used to stop at the bell. The reasoning was that push "needs a
    // device token this process does not hold", which stopped being true when
    // push became an outbox channel: the drain hands `sendPush` a PROFILE id
    // and the devices are looked up at send time. So ticking "App" on an alert
    // wrote the bell row and reached no device at all. The absence alert, the
    // fee reminder and the leave approval all stopped at the bell, and only
    // hand-composed campaigns ever reached a phone.
    //
    // Only people with a registered device are queued. Everybody else would be
    // a "has not installed the app" row in `message_log` for every alert, every
    // day, and they already have the bell above.
    if (channels.includes('push')) {
      const wording = wordings.get('push')!;
      const seen = new Set<string>();
      const candidates: (Recipient & { profileId: string })[] = [];
      for (const person of people) {
        if (!person.profileId || seen.has(person.profileId)) continue;
        seen.add(person.profileId);
        if (preferences.declined(person.profileId, 'push')) {
          outcome.skipped += 1;
          continue;
        }
        candidates.push(person as Recipient & { profileId: string });
      }

      const devices = await profilesWithDevices(
        schoolId!,
        candidates.map((person) => person.profileId),
      );

      for (const person of candidates) {
        if (devices && !devices.has(person.profileId)) continue;
        queue.push({
          schoolId: schoolId!,
          channel: 'push',
          // A profile id, not an address — see the push branch in
          // `outbox-drain.ts`, which resolves this person's devices at send time.
          recipient: person.profileId,
          // The drain reads `subject` back as the notification's title.
          subject: fill(wording.title, vars, person, schoolName),
          body: renderPlainText(fill(wording.body, vars, person, schoolName)),
          priority,
          purpose: `alert.${eventKey}`,
          entityType: input.entity?.type ?? 'communication_alert_rules',
          entityId: input.entity?.id ?? null,
          createdBy: actorId,
          recipientProfileId: person.profileId,
          recipientKind: RECIPIENT_KIND[person.kind],
          idempotencyKey: idempotencyFor(person, 'push'),
        });
      }
    }

    /* ── Email ──────────────────────────────────────────────────────────── */
    if (channels.includes('email')) {
      for (const person of people) {
        // Declined is SKIPPED, not failed: nothing went wrong, and a school
        // reading its own log should see the same word it sees for a parent
        // with no address on file — nobody was reached, nobody was charged.
        if (preferences.declined(person.profileId, 'email')) {
          outcome.skipped += 1;
          continue;
        }
        if (!isMailable(person.email)) {
          outcome.skipped += 1;
          continue;
        }
        queue.push(build('email', person, null));
      }
    }

    /* ── SMS and WhatsApp, collapsed into one message ───────────────────── */
    //
    // ── What changes here, and what a school will notice ─────────────────
    // A school that ticks both today gets BOTH sent, to the same number, for
    // the same event, and pays for both. That is not a feature anybody asked
    // for; it is what happens when a list of channels is read as a list of
    // things to do rather than as a list of ways to reach somebody.
    //
    // With `message_routing_settings.is_enabled` — which is FALSE for every
    // school until one opens the screen — the tick list becomes what it reads
    // like: the ways this message may travel, of which one is chosen, with the
    // other held as the fallback. With the policy off, both are queued, exactly
    // as before.
    const phoneChannels = channels.filter(
      (channel): channel is 'sms' | 'whatsapp' => channel === 'sms' || channel === 'whatsapp',
    );

    if (phoneChannels.length > 0) {
      /**
       * One read per school per sweep, not one per firing.
       *
       * The row is the school's own policy — it cannot differ between two
       * birthdays — so a sweep reads it once and routes every occurrence
       * against the object, which is what `loadRoutingPolicy`'s header asks
       * for one rung down (once per firing, not once per recipient). Cached by
       * SCHOOL rather than by rule: the whole-estate sweep interleaves schools
       * and each of them gets its own entry.
       *
       * Without a sweep the read happens exactly as before. The cache lives
       * for one run, so a school that switches routing on mid-morning is
       * routed the new way by the next sweep rather than the next deploy.
       */
      let policy = input.sweep?.routing.get(schoolId!);
      if (!policy) {
        policy = await loadRoutingPolicy(schoolId!);
        input.sweep?.routing.set(schoolId!, policy);
      }

      /**
       * What the gateways have already told us about these numbers — one query
       * for the whole audience, and only when there is a policy that could act
       * on the answer.
       */
      const unreachable = policy.enabled
        ? await knownUnreachable(
            people.map((person) => person.phone ?? '').filter((phone) => phone !== ''),
          )
        : new Map<string, Set<'sms' | 'whatsapp'>>();

      for (const person of people) {
        /**
         * Unreachable is skipped HERE, and never reaches the queue.
         *
         * `sendSms(null)` would write a "no mobile number" row to `message_log`
         * for every parent without one, on every absence, every day. The fact is
         * already on the student's record; repeating it four hundred times a
         * week buries the failures that mean something.
         *
         * Counted ONCE per person now, where it used to be counted once per
         * ticked channel — a parent with no phone number is one person nobody
         * could reach, not two.
         */
        if (!isDialable(person.phone)) {
          outcome.skipped += 1;
          continue;
        }

        /**
         * Declined channels are removed BEFORE the routing decision — 0525.
         *
         * Not after, and the difference is the whole of the fallback. This
         * person may have declined SMS while leaving WhatsApp on; filtering
         * afterwards would let the policy choose SMS, find it declined, drop
         * the message, and never consider the channel they were happy with.
         * Narrowing the list first means the policy picks among the ways this
         * person is actually willing to be reached, and still keeps one as the
         * fallback if two survive.
         */
        const allowed = phoneChannels.filter(
          (channel) => !preferences.declined(person.profileId, channel),
        );

        if (allowed.length === 0) {
          outcome.skipped += 1;
          continue;
        }

        const decision = routePhoneChannels(
          policy,
          allowed,
          priority,
          unreachable.get(person.phone!) ?? new Set(),
        );

        if (!decision) {
          for (const channel of allowed) queue.push(build(channel, person, null));
          continue;
        }

        queue.push(build(decision.channel, person, decision.fallback));
      }
    }

    if (queue.length > 0) {
      const written = await enqueue(queue);
      outcome.queued = written.queued;

      /**
       * A duplicate is a SKIP, not a failure — 0529.
       *
       * Without this line the arithmetic below would count every deduplicated
       * message as lost, and a sweep that re-ran correctly would report four
       * hundred failures. That is the worst possible reading: it is the
       * idempotency working, and it would look like the queue breaking.
       */
      const duplicates = written.duplicates ?? 0;
      outcome.skipped += duplicates;

      // A message that could not even be written down is the one failure this
      // design still has, and it is counted as a failure rather than as a skip:
      // there WAS a way to send it and the system lost it.
      outcome.failed += queue.length - written.queued - duplicates;

      if (written.error) outcome.detail = written.error;
      else if (duplicates > 0 && written.queued === 0) {
        // Said out loud, because "queued 0" with no explanation is the shape
        // of a broken sweep. This one already did its work.
        outcome.detail = `Already sent today — ${duplicates} message(s) were not queued again.`;
      }
    }

    /* ── The bell, once, however many channels asked for it ─────────────── */
    const profiles = [...new Set(bell)];
    if (profiles.length > 0) {
      const wording = wordingFor(
        event,
        channels.includes('push') ? 'push' : 'notice',
        templates,
        rule.footer_note ?? null,
      );
      const title = fill(wording.title, vars, people[0], schoolName);
      const body = renderPlainText(fill(wording.body, vars, people[0], schoolName));

      /**
       * Inserted directly, because `notify_users` reads the school off
       * `current_school_id()` and a sweeper has no session — the RPC would
       * silently write nothing, which is the failure mode the library
       * sweeper's header warns about. Every firing takes this path now (see
       * the note where `supabase` is created).
       */
      const { error } = await supabase.from('notifications').insert(
        profiles.map((id) => ({
          school_id: schoolId!,
          user_id: id,
          title,
          body,
          kind: 'info' as const,
          category: event.module,
          link: input.link ?? '/communication/alerts',
          entity_type: input.entity?.type ?? null,
          entity_id: input.entity?.id ?? null,
          actor_id: actorId,
        })),
      );
      if (error) outcome.failed += profiles.length;
      else outcome.sent += profiles.length;
    }

    /**
     * What this firing is called, now that it no longer knows what was sent.
     *
     * `queued` is the normal, successful ending: the messages are written down
     * and the drain will send them. `sent` survives for the one case where
     * something really was delivered inline — the bell, and only the bell.
     * `nothing_sent` means neither happened, which is still the honest answer
     * a school needs: an alert that fired and reached nobody.
     */
    if (outcome.queued > 0) {
      outcome.status = 'queued';
    } else if (outcome.sent > 0) {
      outcome.status = 'sent';
    } else {
      outcome.status = 'nothing_sent';
      outcome.detail =
        outcome.detail ??
        (outcome.failed > 0
          ? 'Nothing could be queued — check the server log for this school.'
          : 'Nobody in the audience could be reached on the ticked channels.');
    }

    return log(outcome);
  } catch (error) {
    return log(
      result('error', error instanceof Error ? error.message : 'The alert could not be sent.'),
    );
  }
}

/**
 * Fire and forget — properly.
 *
 * ── Why there is still an `after`, now that nothing is sent inline ────────
 * The gateway call is gone; the work that remains is not nothing. Resolving a
 * rule's audience is several queries and can be four hundred people, and a
 * clerk pressing Save should not wait for it any more than they should have
 * waited for an SMS.
 *
 * What changed is what a torn-down invocation costs. Before, it lost messages
 * silently. Now the worst case is that the queue never gets written — the
 * alert simply did not fire, which is the failure `communication_alert_log`
 * has always been able to show.
 *
 * ── Why `after` and not a bare floating promise ───────────────────────────
 * A promise merely
 * dropped on the floor is not deferred work — the runtime is free to finish
 * the response and tear the invocation down with the send half-made, and on a
 * serverless host it usually does. The alert would then work perfectly in
 * development and silently vanish in production, which is the worst of the
 * available outcomes.
 *
 * `after` is the runtime's own answer: the callback runs once the response has
 * been sent, with the invocation kept alive for it. Errors are swallowed here
 * as well, because every one of them is already recorded in
 * `communication_alert_log` — and an alert must never take down the receipt it
 * is reporting on.
 */
export function notifyAlert(eventKey: AlertEventKey, input: AlertFireInput = {}): void {
  after(async () => {
    await fireAlert(eventKey, input).catch(() => undefined);
  });
}

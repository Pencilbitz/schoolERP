import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import {
  SEGMENT_KINDS,
  SEGMENT_LABELS,
  type SegmentKind,
  type segmentSchema,
} from '@/features/communication/schema';
import type { AdmissionStage, GuardianRelation } from '@/types/database';
import type { z } from 'zod';

export { SEGMENT_KINDS, SEGMENT_LABELS };
export type { SegmentKind };

/** One chosen group, as validated by `segmentSchema`. Every facet present. */
export type Segment = z.output<typeof segmentSchema>;

/**
 * A group as it may actually be found in the column.
 *
 * Campaigns stored before the role/gender/individual facets existed carry only
 * `kind` and `filters`, and they are real rows that still have to send. Rather
 * than make every caller coerce — the sweeper, the send action, the preview —
 * the missing facets are filled in HERE, once, at the boundary where jsonb
 * stops being a document and starts being an argument.
 */
export type StoredSegment = {
  kind: SegmentKind;
  filters?: string[];
  roles?: string[];
  genders?: ('M' | 'F')[];
  ids?: string[];
  classes?: string[];
  houses?: string[];
  routes?: string[];
  children?: string[];
};

function normalise(segment: StoredSegment): Segment {
  return {
    kind: segment.kind,
    filters: segment.filters ?? [],
    roles: segment.roles ?? [],
    genders: segment.genders ?? [],
    ids: segment.ids ?? [],
    classes: segment.classes ?? [],
    houses: segment.houses ?? [],
    routes: segment.routes ?? [],
    children: segment.children ?? [],
  };
}

/**
 * Who a campaign is addressed to, and which channels can actually carry it.
 *
 * ── Why this exists beside `deliver.ts#audienceFor` ─────────────────────────
 * That function answers the OLD question: one audience word ('all', 'staff',
 * 'class') resolved to a list of people. The composer now asks a different one
 * — several groups at once, each with its own filters, and for each group a
 * count of who is reachable on which channel BEFORE anything is sent. Widening
 * `audienceFor` to carry both would have made one function that does neither
 * clearly, so the old one stays for campaigns composed under the old model and
 * this one serves the new. Both read the same tables.
 *
 * ── Why reach is counted and not guessed ────────────────────────────────────
 * A school picking "all parents" is deciding whether to spend SMS credits. The
 * useful number is not how many parents there are, it is how many have a phone
 * this system can dial — and those differ by more than most schools expect.
 * Every count below comes from the same rows the send will iterate, so the
 * figure on the screen is the figure that will be attempted.
 *
 * ── Why a bad number is not the same as a missing one ───────────────────────
 * "No number on file" is an office task: somebody has to ring the family. "A
 * number that cannot be dialled" is a data-entry error: nine digits, or a
 * landline typed into the mobile box. Rolling them together hides the second,
 * which is the one a clerk can fix in a minute. They are counted apart.
 */

type SupabaseLike = Awaited<ReturnType<typeof createClient>>;

/* -------------------------------------------------------------------------- */
/* The vocabulary                                                             */
/* -------------------------------------------------------------------------- */

export interface Recipient {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  /** The login this person holds, if any — how a push finds their device. */
  profileId: string | null;
  kind: SegmentKind;
  /**
   * What a message may say ABOUT this person.
   *
   * Carried on the recipient rather than looked up during the send, because
   * personalisation runs once per person and a query there would be four
   * hundred round trips for facts one join already answered. Every field is
   * optional: a vendor has no class, a guardian has no roll number, and a
   * token that cannot be filled is blanked rather than left as `{{class}}`
   * in somebody's SMS.
   */
  facts?: {
    /** For a guardian, the CHILD the message is about. */
    studentId?: string | null;
    studentName?: string | null;
    className?: string | null;
    section?: string | null;
    admissionNo?: string | null;
    rollNo?: string | null;
    /** Which class to price them in. `loadClassDues` batches on it. */
    classId?: string | null;
  };
}

/**
 * The audience's word for a group, and the log's word for one person.
 *
 * `SegmentKind` is plural because it names a GROUP you pick — "parents",
 * "students". `message_log.recipient_kind` is singular because it names the one
 * person a row was addressed to, and it says `guardian` where the composer says
 * `parents` because that is the table the address came out of.
 *
 * It lives here because BOTH senders need it: `deliverSegmented` for campaigns
 * and `fireAlert` for alerts. It began as a private const in the first of those,
 * and the second was written without it — which is how 135 alert rows ended up
 * in `message_log` with no recipient recorded at all.
 */
export const RECIPIENT_KIND: Record<
  SegmentKind,
  'staff' | 'guardian' | 'student' | 'applicant' | 'other'
> = {
  parents: 'guardian',
  staff: 'staff',
  students: 'student',
  applicants: 'applicant',
  others: 'other',
};

export interface ChannelReach {
  /** Has an address this system can use. */
  reachable: number;
  /** Nothing on file. An office task. */
  missing: number;
  /** Something on file that cannot be used. A data-entry error. */
  invalid: number;
}

export interface AudienceReach {
  total: number;
  /**
   * `push.reachable` is who may be NOTIFIED — anybody holding a login, because
   * the in-app copy is written for them whether or not they own a device.
   * `devices` is how many of those will additionally be PINGED while the app or
   * the browser is closed. Two different questions that one number used to
   * answer badly: a school whose whole staff had accounts was shown a zero.
   */
  push: ChannelReach;
  /** Of `push.reachable`, how many carry a registered device. */
  devices: number;
  email: ChannelReach;
  sms: ChannelReach;
  /** Reachable on no channel at all — this campaign cannot touch them. */
  unreachable: number;
  /**
   * How many people hold exactly each combination of channels.
   *
   * ── Why the three counts above are not enough ─────────────────────────
   * A composer that drops SMS from the cascade has to say how many people it
   * can still reach, and the per-channel figures cannot answer that: 0 by
   * app and 13 by email is somewhere between 13 and 13 people, but 15 by SMS
   * and 13 by email is somewhere between 15 and 28 — the overlap is not
   * recoverable from the totals. Adding them up over-counts anyone holding
   * both, and taking the largest under-counts.
   *
   * So each person is tallied once against the sorted signature of what they
   * hold — `''`, `'email'`, `'email,sms'` — which is at most eight numbers
   * and lets any subset be summed exactly.
   */
  combos: Record<string, number>;
  /**
   * What SMART mode will actually buy, person by person.
   *
   * ── Why the composer could not work this out for itself ───────────────
   * It tried, and it got it wrong in the one place that spends money. The
   * send review walked the cascade by subtracting each rung's reach from a
   * single running total — `left -= min(left, reach[rung].reachable)` — but
   * the three per-channel figures are independent counts over the SAME
   * people, so whoever came first consumed somebody the later rung was for.
   * Ten recipients where five hold a device AND an email and five hold only
   * a phone: push took 5, email took min(5,5)=5, nothing was left, and the
   * screen omitted the text-message line entirely for a send that buys five
   * texts. "This costs nothing" is the single most expensive thing this
   * module can say wrongly.
   *
   * `combos` cannot answer it either: its `push` token means "holds a
   * login", and the cascade stops at push only for a REGISTERED DEVICE
   * (`routeCascade`), which the signature does not record.
   *
   * So it is counted here, where the people are, with the cascade's own
   * tests in the cascade's own order (`SMART_CASCADE` = push → email → sms).
   * One number per rung, each person in exactly one of them, and the sum of
   * the four is always `total`.
   */
  cascade: {
    /** Reached by a push to a registered device, so no email or SMS is bought. */
    push: number;
    /** No device, but a usable email address. */
    email: number;
    /** Neither — this is the rung that costs the school money. */
    sms: number;
    /** No device, no email, no number: the cascade cannot place them at all. */
    unreachable: number;
  };
}

/* -------------------------------------------------------------------------- */
/* What counts as an address                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Indian mobile numbers, the only kind the SMS adapters normalise.
 *
 * Ten digits, or twelve beginning 91. A ten-digit number starting 0-5 is a
 * landline or a typo — Indian mobiles begin 6, 7, 8 or 9 — and rejecting it
 * here is what turns it into a visible "invalid" count instead of a silent
 * gateway refusal at send time.
 */
export function isDialable(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return /^[6-9]/.test(digits);
  if (digits.length === 12) return digits.startsWith('91') && /^[6-9]/.test(digits.slice(2));
  return false;
}

/** Deliberately loose. Bouncing is the mail server's job, not this one's. */
export function isMailable(email: string | null | undefined): boolean {
  if (!email) return false;
  const trimmed = email.trim();
  return trimmed.length > 3 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

/* -------------------------------------------------------------------------- */
/* Resolution                                                                 */
/* -------------------------------------------------------------------------- */

function fullName(first: string, last: string | null): string {
  return [first, last].filter(Boolean).join(' ').trim();
}

/**
 * Turn the chosen groups into the people they name.
 *
 * ── Why the school id travels with an elevated client ───────────────────────
 * Same rule as `deliver.ts`, and for the same reason: the scheduled sweeper has
 * no session, so it must use the service role, and the service role bypasses
 * RLS. Reading a roll with it and no filter returns every tenant's people. So
 * supplying a client obliges you to supply the school it is scoped to.
 */
/* -------------------------------------------------------------------------- */
/* Narrowing by a student's world                                             */
/* -------------------------------------------------------------------------- */

/**
 * Which students ride any of these routes, today.
 *
 * A route is not stored on the assignment — the assignment names a STOP, and
 * the stop names the route — so this is two hops rather than one column. Rides
 * that have already ended are excluded: a family that moved off the bus in
 * April is not "on route 3" in September, and treating them as such is how a
 * timetable change reaches people it does not concern.
 */
async function stopsOnRoutes(
  supabase: SupabaseLike,
  scope: <T>(query: T) => T,
  routeIds: string[],
): Promise<string[]> {
  const rows = await selectAll<{ id: string }>(
    () => scope(supabase.from('transport_stops').select('id').in('route_id', routeIds)),
    { label: 'transport_stops' },
  );
  return rows.map((row) => row.id);
}

/** Today, as the assignment tables store it. */
function rideWindow(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Students riding any of these routes today. */
async function studentRidersOn(
  supabase: SupabaseLike,
  scope: <T>(query: T) => T,
  routeIds: string[],
): Promise<Set<string>> {
  const stopIds = await stopsOnRoutes(supabase, scope, routeIds);
  if (stopIds.length === 0) return new Set();

  const today = rideWindow();
  const rows = await selectAll<{ student_id: string }>(
    () =>
      scope(
        supabase
          .from('transport_assignments')
          .select('student_id')
          .in('stop_id', stopIds)
          .lte('starts_on', today)
          .or(`ends_on.is.null,ends_on.gte.${today}`),
      ),
    { label: 'transport_assignments' },
  );
  return new Set(rows.map((row) => row.student_id));
}

/**
 * Staff riding any of these routes today.
 *
 * Their own table (0294), never `transport_assignments` — that one is what the
 * fee engine reads, and staff ride free.
 */
async function staffRidersOn(
  supabase: SupabaseLike,
  scope: <T>(query: T) => T,
  routeIds: string[],
): Promise<Set<string>> {
  const stopIds = await stopsOnRoutes(supabase, scope, routeIds);
  if (stopIds.length === 0) return new Set();

  const today = rideWindow();
  const rows = await selectAll<{ staff_id: string }>(
    () =>
      scope(
        supabase
          .from('transport_staff_assignments')
          .select('staff_id')
          .in('stop_id', stopIds)
          .lte('starts_on', today)
          .or(`ends_on.is.null,ends_on.gte.${today}`),
      ),
    { label: 'transport_staff_assignments' },
  );
  return new Set(rows.map((row) => row.staff_id));
}

/**
 * Every spelling of a gender this database actually holds.
 *
 * `schema.ts` says the column stores single letters, and for staff it does.
 * `students.gender` does not: 138 rows say `M`/`F` and 17 say
 * `Male`/`Female`/`male`/`female`, because the admission form and the bulk
 * importer disagreed for a while. Matching only the letters made "the girls"
 * silently return nobody in exactly the tenants that used the form — and "no
 * recipients" is not an error, so the filter looked like it worked.
 *
 * Widened here rather than migrated: rewriting a column every screen reads is
 * a change that belongs in its own migration with its own verification, not
 * as a side effect of a messaging filter.
 */
function genderSpellings(genders: ('M' | 'F')[]): string[] {
  const spellings: Record<'M' | 'F', string[]> = {
    M: ['M', 'm', 'Male', 'male', 'MALE'],
    F: ['F', 'f', 'Female', 'female', 'FEMALE'],
  };
  return genders.flatMap((value) => spellings[value]);
}

/**
 * What a message may say about a set of students.
 *
 * One query for the whole audience rather than one per guardian, for the same
 * reason `loadClassDues` is batched: a campaign to four hundred families would
 * otherwise be four hundred lookups of a fact one `in` answers.
 */
async function studentFacts(
  supabase: SupabaseLike,
  scope: <T>(query: T) => T,
  studentIds: string[],
): Promise<Map<string, NonNullable<Recipient['facts']>>> {
  const facts = new Map<string, NonNullable<Recipient['facts']>>();
  if (studentIds.length === 0) return facts;

  /**
   * Chunked and paged: this is one row per child of every recipient, so a
   * whole-school parent campaign asks about thousands of them at once. Capped,
   * it filled `{{class}}` and `{{admission_no}}` for the first thousand and
   * left them blank for everybody else.
   */
  const data = await selectAllIn<{
    id: string;
    first_name: string;
    last_name: string | null;
    class_name: string | null;
    section: string | null;
    admission_no: string | null;
    roll_no: number | null;
    class_id: string | null;
  }>(
    studentIds,
    (chunk) =>
      scope(
        supabase
          .from('students')
          .select('id, first_name, last_name, class_name, section, admission_no, roll_no, class_id')
          .in('id', chunk),
      ),
    { label: 'students/facts' },
  );

  for (const row of data) {
    facts.set(row.id, {
      studentId: row.id,
      studentName: fullName(row.first_name, row.last_name),
      className: row.class_name,
      section: row.section,
      admissionNo: row.admission_no,
      rollNo: row.roll_no === null ? null : String(row.roll_no),
      classId: row.class_id,
    });
  }
  return facts;
}

/**
 * The students a segment's student-shaped facets describe.
 *
 * Returns `null` when none of them is set, which means "no constraint" — the
 * caller must not confuse that with the empty array, which means "these facets
 * were set and nobody matched". Getting those two the same way round is how a
 * campaign addressed to one empty house would go to the whole school.
 */
async function studentsMatching(
  supabase: SupabaseLike,
  scope: <T>(query: T) => T,
  facets: {
    classes: string[];
    houses: string[];
    genders: ('M' | 'F')[];
    routes: string[];
    children: string[];
  },
): Promise<string[] | null> {
  const { classes, houses, genders, routes, children } = facets;
  if (
    classes.length === 0 &&
    houses.length === 0 &&
    genders.length === 0 &&
    routes.length === 0 &&
    children.length === 0
  ) {
    return null;
  }

  /**
   * Built fresh per page.
   *
   * This is the read that decides who a whole-school announcement reaches. At
   * 1,000 rows it was the ceiling on every campaign in the product: a school
   * with five thousand children addressed a thousand of them and the composer
   * reported success.
   */
  const buildQuery = () => {
    let query = scope(supabase.from('students').select('id').eq('status', 'active'));

    if (children.length > 0) query = query.in('id', children);
    // A class id and a section id are both unambiguous on their own, so the
    // one list carries either — the composer sends a section id when a section
    // was ticked and a class id when the whole class was.
    if (classes.length > 0) {
      query = query.or(
        `class_id.in.(${classes.join(',')}),section_id.in.(${classes.join(',')})`,
      );
    }
    if (houses.length > 0) query = query.in('house_id', houses);
    if (genders.length > 0) query = query.in('gender', genderSpellings(genders));

    return query;
  };

  const rows = await selectAll<{ id: string }>(buildQuery, { label: 'students/segment' });
  let ids = rows.map((row) => row.id);

  if (routes.length > 0) {
    const riders = await studentRidersOn(supabase, scope, routes);
    ids = ids.filter((id) => riders.has(id));
  }

  return ids;
}

export async function resolveSegments(
  stored: StoredSegment[],
  elevated?: { client: SupabaseLike; schoolId: string },
): Promise<Recipient[]> {
  if (stored.length === 0) return [];

  const segments = stored.map(normalise);

  const supabase = elevated?.client ?? (await createClient());
  const scope = <T>(query: T): T =>
    elevated ? (query as { eq(c: string, v: string): T }).eq('school_id', elevated.schoolId) : query;

  const people: Recipient[] = [];

  for (const segment of segments) {
    switch (segment.kind) {
      case 'parents': {
        /**
         * The narrowing is decided first, the query is built last.
         *
         * This block used to build one `query` and await it once, which
         * capped the recipient list at a thousand guardians — the ceiling on
         * every parent campaign in the product. Paging needs a fresh query per
         * page, so what the filters ARE is worked out here and the query that
         * carries them is built by `base()` as many times as it takes.
         */
        let narrow: string[] | null = null;
        let relations: GuardianRelation[] = [];

        if (segment.ids.length > 0) {
          narrow = segment.ids;
        } else {
          if (segment.filters.length > 0) {
            relations = segment.filters as GuardianRelation[];
          }

          /*
           * Everything else a school narrows parents by is a fact about the
           * CHILD — the class, the gender, the house, the bus — and the
           * guardian row carries none of them. So the children are resolved
           * first and the guardians are whoever `guardian_students` links to
           * them.
           *
           * `gender` here means the student's. That is the only reading
           * available: `guardians` has no gender column, which is why the
           * facet used to be hidden for this group entirely.
           */
          const studentIds = await studentsMatching(supabase, scope, {
            classes: segment.classes,
            houses: segment.houses,
            genders: segment.genders,
            routes: segment.routes,
            children: segment.children,
          });

          if (studentIds !== null) {
            // Facets were set and matched nobody. Falling through would send
            // to every guardian in the school, so the group ends here.
            if (studentIds.length === 0) break;

            const links = await selectAllIn<{ guardian_id: string }>(
              studentIds,
              (chunk) =>
                scope(
                  supabase.from('guardian_students').select('guardian_id').in('student_id', chunk),
                ),
              { label: 'guardian_students/by-student' },
            );
            const guardianIds = [...new Set(links.map((row) => row.guardian_id))];
            if (guardianIds.length === 0) break;
            narrow = guardianIds;
          }
        }

        const base = () => {
          let query = scope(
            supabase
              .from('guardians')
              .select('id, full_name, phone, email, profile_id, relation')
              .eq('is_active', true),
          );
          if (relations.length > 0) query = query.in('relation', relations);
          return query;
        };

        // Mirrors `guardians` as the schema declares it — `full_name` is NOT
        // NULL there, and `Recipient.name` is a plain string because of it.
        type GuardianRow = {
          id: string;
          full_name: string;
          phone: string | null;
          email: string | null;
          profile_id: string | null;
          relation: GuardianRelation | null;
        };

        const data = narrow
          ? await selectAllIn<GuardianRow>(narrow, (chunk) => base().in('id', chunk), {
              label: 'guardians',
            })
          : await selectAll<GuardianRow>(base, { label: 'guardians' });

        /*
         * The child a guardian's message is about.
         *
         * A guardian may have two children; the primary link is the one a
         * single-recipient message is addressed on behalf of, which is what
         * `guardian_students.is_primary` was added for. Without this every
         * `{{class}}` in a parent campaign would come out blank.
         */
        const guardianIds = (data ?? []).map((row) => row.id);
        const childOf = new Map<string, string>();
        if (guardianIds.length > 0) {
          /**
           * `is_primary` first, and the paging sort second.
           *
           * The primary link must win the `childOf` race below, so it has to
           * arrive first WITHIN a guardian. `selectAll` adds its own stable
           * sort for paging; this one is applied before it and therefore
           * dominates, which is the order this loop has always relied on.
           */
          const links = await selectAllIn<{
            guardian_id: string;
            student_id: string;
            is_primary: boolean;
          }>(
            guardianIds,
            (chunk) =>
              scope(
                supabase
                  .from('guardian_students')
                  .select('guardian_id, student_id, is_primary')
                  .in('guardian_id', chunk)
                  .order('is_primary', { ascending: false }),
              ),
            { label: 'guardian_students/by-guardian' },
          );
          for (const link of links) {
            if (!childOf.has(link.guardian_id)) childOf.set(link.guardian_id, link.student_id);
          }
        }

        const childFacts = await studentFacts(supabase, scope, [...new Set(childOf.values())]);

        for (const row of data ?? []) {
          const childId = childOf.get(row.id) ?? null;
          people.push({
            id: row.id,
            name: row.full_name,
            phone: row.phone,
            email: row.email,
            profileId: row.profile_id,
            kind: 'parents',
            facts: childId ? (childFacts.get(childId) ?? { studentId: childId }) : undefined,
          });
        }
        break;
      }

      case 'staff': {
        /**
         * Filters decided first, query built per page — same shape as the
         * parents block above, and for the same reason: this list was capped
         * at a thousand people.
         */
        const byId = segment.ids.length > 0;
        const base = () => {
          let query = scope(
            supabase
              .from('staff')
              .select('id, first_name, last_name, phone, email, profile_id, department_id')
              .eq('status', 'active'),
          );
          if (!byId) {
            // ANDed: "Teaching" AND "Head of Department" AND female is three
            // narrowings of one list, not three lists joined.
            if (segment.filters.length > 0) query = query.in('department_id', segment.filters);
            if (segment.roles.length > 0) query = query.in('role_id', segment.roles);
            if (segment.genders.length > 0) query = query.in('gender', segment.genders);
          }
          return query;
        };

        type StaffRow = {
          id: string;
          first_name: string;
          last_name: string | null;
          phone: string | null;
          email: string | null;
          profile_id: string | null;
          department_id: string | null;
        };

        const data = byId
          ? await selectAllIn<StaffRow>(segment.ids, (chunk) => base().in('id', chunk), {
              label: 'staff',
            })
          : await selectAll<StaffRow>(base, { label: 'staff' });

        // Staff ride on their own table (0294), never on `transport_assignments`
        // — that one is what the fee engine reads and staff ride free.
        const riders =
          segment.ids.length === 0 && segment.routes.length > 0
            ? await staffRidersOn(supabase, scope, segment.routes)
            : null;

        for (const row of data ?? []) {
          if (riders && !riders.has(row.id)) continue;
          people.push({
            id: row.id,
            name: fullName(row.first_name, row.last_name),
            phone: row.phone,
            email: row.email,
            profileId: row.profile_id,
            kind: 'staff',
          });
        }
        break;
      }

      case 'students': {
        const byId = segment.ids.length > 0;
        const base = () => {
          let query = scope(
            supabase
              .from('students')
              .select(
                'id, first_name, last_name, phone, guardian_phone, email, class_id, section_id, class_name, section, admission_no, roll_no',
              )
              .eq('status', 'active'),
          );
          // A student filter names classes; sections narrow within them, and
          // the composer sends section ids in the same list because a section
          // id is unambiguous on its own.
          if (!byId) {
            if (segment.filters.length > 0) {
              query = query.or(
                `class_id.in.(${segment.filters.join(',')}),section_id.in.(${segment.filters.join(',')})`,
              );
            }
            // `classes` is read too, so a campaign copied from a parents group
            // does not quietly lose its class narrowing.
            if (segment.classes.length > 0) {
              query = query.or(
                `class_id.in.(${segment.classes.join(',')}),section_id.in.(${segment.classes.join(',')})`,
              );
            }
            if (segment.houses.length > 0) query = query.in('house_id', segment.houses);
            if (segment.genders.length > 0) {
              query = query.in('gender', genderSpellings(segment.genders));
            }
          }
          return query;
        };

        type StudentRow = {
          id: string;
          first_name: string;
          last_name: string | null;
          phone: string | null;
          guardian_phone: string | null;
          email: string | null;
          class_id: string | null;
          section_id: string | null;
          class_name: string | null;
          section: string | null;
          admission_no: string | null;
          // A number in the schema, not a string — tsc caught the guess.
          roll_no: number | null;
        };

        const data = byId
          ? await selectAllIn<StudentRow>(segment.ids, (chunk) => base().in('id', chunk), {
              label: 'students',
            })
          : await selectAll<StudentRow>(base, { label: 'students' });

        // The bus is two hops from the student — assignment names a stop, stop
        // names the route — so it narrows the fetched rows rather than the
        // query. Skipped entirely when nobody asked, which is most sends.
        const riders =
          segment.ids.length === 0 && segment.routes.length > 0
            ? await studentRidersOn(supabase, scope, segment.routes)
            : null;

        for (const row of data ?? []) {
          if (riders && !riders.has(row.id)) continue;
          people.push({
            id: row.id,
            name: fullName(row.first_name, row.last_name),
            // The guardian's number first: it is the one a school dials, and a
            // child's own phone is often the child's.
            phone: row.guardian_phone ?? row.phone,
            email: row.email,
            // Students reach the portal through their own login, which this
            // table does not carry — push to students goes via the portal
            // session, not a staff profile. Left null rather than guessed.
            profileId: null,
            kind: 'students',
            facts: {
              studentId: row.id,
              studentName: fullName(row.first_name, row.last_name),
              className: row.class_name,
              section: row.section,
              admissionNo: row.admission_no,
              rollNo: row.roll_no === null ? null : String(row.roll_no),
              classId: row.class_id,
            },
          });
        }
        break;
      }

      case 'applicants': {
        const byId = segment.ids.length > 0;
        const base = () => {
          let query = scope(
            supabase
              .from('admission_enquiries')
              .select('id, student_name, parent_name, phone, email, status'),
          );
          if (!byId) {
            if (segment.filters.length > 0) {
              query = query.in('status', segment.filters as AdmissionStage[]);
            }
            if (segment.genders.length > 0) {
              query = query.in('gender', genderSpellings(segment.genders));
            }
          }
          return query;
        };

        type ApplicantRow = {
          id: string;
          student_name: string;
          parent_name: string | null;
          phone: string | null;
          email: string | null;
          status: string | null;
        };

        const data = byId
          ? await selectAllIn<ApplicantRow>(segment.ids, (chunk) => base().in('id', chunk), {
              label: 'admission_enquiries',
            })
          : await selectAll<ApplicantRow>(base, { label: 'admission_enquiries' });
        for (const row of data ?? []) {
          people.push({
            id: row.id,
            // The parent is who an admission message is for; the child's name
            // is the subject of it, not the addressee.
            name: row.parent_name ?? row.student_name,
            phone: row.phone,
            email: row.email,
            profileId: null,
            kind: 'applicants',
          });
        }
        break;
      }

      case 'others': {
        // Vendors carry neither a role nor a gender; only `ids` narrows them.
        const data = await selectAll<{
          id: string;
          company_name: string;
          display_name: string | null;
          contact_person: string | null;
          phone_no: string | null;
          email_id: string | null;
          status: boolean | null;
        }>(
          () =>
            scope(
              supabase
                .from('inventory_suppliers')
                .select(
                  'id, company_name, display_name, contact_person, phone_no, email_id, status',
                )
                .eq('status', true),
            ),
          { label: 'inventory_suppliers' },
        );
        const chosen =
          segment.ids.length > 0
            ? data.filter((row) => segment.ids.includes(row.id))
            : data;
        for (const row of chosen) {
          people.push({
            id: row.id,
            name: row.display_name ?? row.company_name,
            phone: row.phone_no,
            email: row.email_id,
            profileId: null,
            kind: 'others',
          });
        }
        break;
      }
    }
  }

  // One person can sit in two chosen groups — a parent who is also staff, a
  // department picked twice. Sending twice would be the school's mistake shown
  // back to the family as spam, so the first mention wins.
  const seen = new Set<string>();
  return people.filter((person) => {
    const key = `${person.kind}:${person.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Which of these people each channel can actually reach.
 *
 * `pushable` is the set of profile ids with a registered device. Passed in
 * rather than looked up per person, because a campaign to four hundred would
 * otherwise be four hundred queries for a fact one query answers.
 */
export function reachOf(people: Recipient[], pushable: Set<string>): AudienceReach {
  const reach: AudienceReach = {
    total: people.length,
    push: { reachable: 0, missing: 0, invalid: 0 },
    devices: 0,
    email: { reachable: 0, missing: 0, invalid: 0 },
    sms: { reachable: 0, missing: 0, invalid: 0 },
    unreachable: 0,
    combos: {},
    cascade: { push: 0, email: 0, sms: 0, unreachable: 0 },
  };

  for (const person of people) {
    // Eligible: they hold a login, so the bell reaches them.
    const hasPush = person.profileId !== null;
    if (hasPush) reach.push.reachable += 1;
    else reach.push.missing += 1;
    // And of those, the ones a push will actually wake while the app is shut.
    const hasDevice = hasPush && pushable.has(person.profileId!);
    if (hasDevice) reach.devices += 1;

    const hasEmail = isMailable(person.email);
    if (hasEmail) reach.email.reachable += 1;
    else if (person.email && person.email.trim() !== '') reach.email.invalid += 1;
    else reach.email.missing += 1;

    const hasSms = isDialable(person.phone);
    if (hasSms) reach.sms.reachable += 1;
    else if (person.phone && person.phone.trim() !== '') reach.sms.invalid += 1;
    else reach.sms.missing += 1;

    if (!hasPush && !hasEmail && !hasSms) reach.unreachable += 1;

    // The order is fixed so the same person always lands on the same key.
    const signature = [hasPush && 'push', hasEmail && 'email', hasSms && 'sms']
      .filter(Boolean)
      .join(',');
    reach.combos[signature] = (reach.combos[signature] ?? 0) + 1;

    /*
     * The cascade, for this one person, in SMART_CASCADE's order.
     *
     * `hasDevice` and NOT `hasPush`, deliberately: `routeCascade`'s push arm
     * is `profileId !== null && pushable.has(profileId)`, because an in-app
     * copy is waiting when somebody opens the app rather than arriving on its
     * own — stopping the cascade there is cheaper and quietly less delivered.
     * The two tests must stay identical, or this figure promises a bill the
     * send does not match.
     */
    if (hasDevice) reach.cascade.push += 1;
    else if (hasEmail) reach.cascade.email += 1;
    else if (hasSms) reach.cascade.sms += 1;
    else reach.cascade.unreachable += 1;
  }

  return reach;
}


/** The profile ids that have at least one device registered. */
export async function pushableProfiles(
  elevated?: { client: SupabaseLike; schoolId: string },
): Promise<Set<string>> {
  const supabase = elevated?.client ?? (await createClient());

  /**
   * Paged, because this one decides the bill.
   *
   * A profile missing from this set is treated as having no app, and a parent
   * with no app is sent an SMS. Truncated at a thousand device tokens, a
   * school whose families have installed the app would have been charged for
   * SMS to almost all of them — and the delivery report would have looked
   * entirely normal, because every one of those messages really was sent.
   */
  const rows = await selectAll<{ profile_id: string }>(
    () => {
      const query = supabase.from('device_tokens').select('profile_id');
      return elevated ? query.eq('school_id', elevated.schoolId) : query;
    },
    { label: 'device_tokens' },
  );

  return new Set(rows.map((row) => row.profile_id));
}

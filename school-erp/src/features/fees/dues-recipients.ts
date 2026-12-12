import 'server-only';

import { isDialable } from '@/features/communication/audience';
import { DUES_AUDIENCE_LABELS, type DuesAudience } from '@/features/fees/dues-audience';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { Json } from '@/types/database';

/**
 * Finding the four people a fee reminder might be addressed to.
 *
 * ── Why two sources, and which wins ────────────────────────────────────────
 * A parent's number lives in two places for good historical reasons. The
 * admission form writes `students.details` (`father_mobile`, `mother_email`, …)
 * because that is what the family typed; `guardians` (0133) holds the row the
 * office curates afterwards, keyed on the number the school actually dials, and
 * it is the row that carries a portal login. The guardian record wins where it
 * exists — it is the corrected one — and the admission details fill the gaps,
 * which is most families, because most schools never open the accounts screen.
 *
 * ── Why the admin client for guardians ─────────────────────────────────────
 * `guardians` and `guardian_students` are gated on the `accounts` page: the
 * screen for handing out portal logins. A fee clerk chasing dues does not hold
 * that permission and should not need it merely to learn which number to text.
 * The precedent is `health/notify-incident.ts`, and the safeguard is the same:
 * every read below is scoped by `school_id` explicitly, because the admin
 * client bypasses tenant RLS and `student_id` alone is not proof of tenancy.
 *
 * Nothing here decides whether to send. It answers "who could be told", and the
 * caller — which has already authorised itself — decides who is.
 */

export interface DuesContact {
  audience: DuesAudience;
  /** For the log line and the dialog's summary, never for the message body. */
  name: string | null;
  phone: string | null;
  email: string | null;
  /** The portal login this person holds, if any. How the bell finds them. */
  profileId: string | null;
}

export interface DuesFamily {
  studentId: string;
  className: string | null;
  contacts: DuesContact[];
}

/**
 * Which addresses ONE family holds, per recipient.
 *
 * Booleans rather than the addresses themselves, and this is the whole point of
 * the type: the dialog has to tell a clerk "four of these six mothers have an
 * email" before they spend money, and it must do that without a parent's phone
 * number ever being serialised into a page that a browser extension, a screen
 * recording or a shoulder can read. Counting is a job that needs to know an
 * address exists, not what it is.
 *
 * Per student rather than per class because the dialog counts over the SELECTED
 * families, and a total for the class would be a different number from the one
 * the send attempts.
 */
export type FamilyReach = Record<DuesAudience, { phone: boolean; email: boolean; portal: boolean }>;

/** Keyed by student id, for handing to a client component. */
export type ReachMap = Record<string, FamilyReach>;

function emptyReach(): FamilyReach {
  const reach = {} as FamilyReach;
  for (const audience of Object.keys(DUES_AUDIENCE_LABELS) as DuesAudience[]) {
    reach[audience] = { phone: false, email: false, portal: false };
  }
  return reach;
}

/**
 * The same rows the send will iterate, reduced to what may be shown.
 *
 * Built from `loadDuesFamilies` output rather than from a query of its own, so
 * a family the dialog counts as reachable is a family `deliverDuesReminder`
 * will actually find an address for. Two queries answering "who can we reach"
 * two ways is how a dialog promises six and delivers four.
 */
export function reachMapOf(families: Iterable<DuesFamily>): ReachMap {
  const map: ReachMap = {};

  for (const family of families) {
    const reach = emptyReach();
    for (const contact of family.contacts) {
      reach[contact.audience] = {
        phone: Boolean(contact.phone),
        email: Boolean(contact.email),
        portal: Boolean(contact.profileId),
      };
    }
    map[family.studentId] = reach;
  }

  return map;
}

type Details = Record<string, Json | undefined>;

function text(bag: Details, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = bag[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

/** An address is either usable or absent. A blank string is absent. */
function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * The one contact a caller wants when it wants exactly one — the guardian's
 * number ahead of the student's own, which is why a school asks for it.
 */
export function primaryPhone(contacts: DuesContact[]): string | null {
  const order: DuesAudience[] = ['guardian', 'father', 'mother', 'student'];
  for (const audience of order) {
    const hit = contacts.find((contact) => contact.audience === audience && contact.phone);
    if (hit?.phone) return hit.phone;
  }
  return null;
}

/**
 * Every reachable person behind a list of students.
 *
 * Batched for the same reason `loadClassDues` is: this serves a class of forty
 * and a query per child is forty round trips for one question. Four queries,
 * whatever the class size.
 */
export async function loadDuesFamilies(
  schoolId: string,
  studentIds: string[],
): Promise<Map<string, DuesFamily>> {
  const families = new Map<string, DuesFamily>();
  if (studentIds.length === 0) return families;

  const supabase = await createClient();
  const admin = createAdminClient();

  const [{ data: students }, { data: links }] = await Promise.all([
    supabase
      .from('students')
      // ONE string literal — a `+` here collapses the row type, see the fee card.
      .select(
        'id, class_name, phone, email, guardian_name, guardian_phone, father_name, mother_name, profile_id, details',
      )
      .in('id', studentIds),
    admin
      .from('guardian_students')
      .select('student_id, guardian_id, relation')
      .eq('school_id', schoolId)
      .in('student_id', studentIds),
  ]);

  const guardianIds = [...new Set((links ?? []).map((row) => row.guardian_id))];

  /*
   * Every guardian, not the first thousand.
   *
   * This is the recipient list for a fee-dues run. A school of twelve hundred
   * children with two contacts each is twenty-four hundred rows, so a truncated
   * read addresses a fraction of the families and the run reports success —
   * the same fault Session F found in `communication/audience.ts`, in the one
   * place where the message is about money.
   */
  const guardians = guardianIds.length
    ? await selectAllIn<{
        id: string;
        full_name: string | null;
        phone: string | null;
        email: string | null;
        relation: string | null;
        profile_id: string | null;
        login_enabled: boolean;
        is_active: boolean;
      }>(
        guardianIds,
        (chunk) =>
          admin
            .from('guardians')
            .select('id, full_name, phone, email, relation, profile_id, login_enabled, is_active')
            .eq('school_id', schoolId)
            .in('id', chunk),
        { label: 'guardians/dues-recipients' },
      )
    : [];

  type CuratedGuardian = {
    full_name: string | null;
    phone: string | null;
    email: string | null;
    profile_id: string | null;
    login_enabled: boolean;
    is_active: boolean;
  };

  /**
   * A portal login only counts if it belongs to THIS school.
   *
   * `guardians.profile_id` is a plain uuid with no tenant column beside it, and
   * a seeded or hand-edited row can point at a profile in another school — one
   * does today: DEMO01's only guardian login references DEMO's administrator.
   * Nothing downstream would deliver on it (`notify_users` writes only inside
   * the caller's school, and `find_or_create_conversation` refuses with "That
   * person is not part of this school"), so the leak is not the danger. The
   * danger is the promise: the dialog counts that family as reachable, a clerk
   * ticks Chat believing somebody will read it, and the send reports a failure
   * they cannot act on.
   *
   * Filtered here, once, so "has a portal login" means the same thing in the
   * count the clerk reads and in the send that follows it.
   */
  const claimedProfiles = [
    ...new Set([
      ...(guardians ?? []).map((row) => row.profile_id),
      ...(students ?? []).map((row) => row.profile_id),
    ]),
  ].filter((id): id is string => Boolean(id));

  const { data: ownProfiles } = claimedProfiles.length
    ? await admin.from('profiles').select('id').eq('school_id', schoolId).in('id', claimedProfiles)
    : { data: null };

  const thisSchool = new Set((ownProfiles ?? []).map((row) => row.id));
  const ours = (id: string | null | undefined) => (id && thisSchool.has(id) ? id : null);

  const guardianById = new Map<string, CuratedGuardian>(
    (guardians ?? []).map((row) => [
      row.id,
      { ...row, profile_id: ours(row.profile_id) } as CuratedGuardian,
    ]),
  );

  /** student id → relation → the curated guardian row. */
  const curated = new Map<string, Map<DuesAudience, CuratedGuardian>>();

  /**
   * student id → relations the school has linked a guardian for but switched
   * that guardian OFF, with no active guardian left in the relation.
   *
   * Deactivating a guardian is the school saying "stop contacting this person"
   * — after a custody change, say. The numbers copied onto the student record
   * at admission are very often that same person's, so falling back to them
   * would send the deactivated parent the very reminder the school stopped.
   */
  const switchedOff = new Map<string, Set<DuesAudience>>();

  for (const link of links ?? []) {
    const guardian = guardianById.get(link.guardian_id);
    if (guardian && !guardian.is_active) {
      const off = switchedOff.get(link.student_id) ?? new Set<DuesAudience>();
      off.add(link.relation as DuesAudience);
      switchedOff.set(link.student_id, off);
    }
    if (!guardian || !guardian.is_active) continue;

    // The link's own relation is the one that describes THIS child — the same
    // adult can be a father to one pupil and a guardian to their nephew.
    const relation = link.relation as DuesAudience;
    const byRelation = curated.get(link.student_id) ?? new Map<DuesAudience, CuratedGuardian>();
    // First one wins, so a school with two rows for the same relation keeps the
    // one it linked first rather than flip-flopping between page loads.
    if (!byRelation.has(relation)) byRelation.set(relation, guardian);
    curated.set(link.student_id, byRelation);
  }

  for (const student of students ?? []) {
    const details = (student.details ?? {}) as Details;
    const byRelation = curated.get(student.id) ?? new Map<DuesAudience, CuratedGuardian>();
    const off = switchedOff.get(student.id);
    const contacts: DuesContact[] = [];

    const add = (
      audience: DuesAudience,
      fallback: { name: string | null; phone: string | null; email: string | null; profileId?: string | null },
    ) => {
      const record = byRelation.get(audience);

      // Switched off, and nobody active in the relation: nobody to tell.
      if (!record && audience !== 'student' && off?.has(audience)) return;

      /*
       * A curated guardian is the authority on how to reach them. Their own
       * blank phone is NOT filled from the admission form: that number is
       * whatever was true the day the child joined, and the guardian record is
       * where the school keeps it current. The student-record fallback is only
       * for a relation the school has never curated at all.
       */
      const phone = record ? clean(record.phone) : fallback.phone;
      const email = record ? clean(record.email) : fallback.email;
      const profileId = record
        ? record.login_enabled
          ? (record.profile_id ?? null)
          : null
        : (fallback.profileId ?? null);
      const name = record ? (clean(record.full_name) ?? fallback.name) : fallback.name;

      // A recipient with no address of any kind is not a recipient. Listing
      // them would put "0 reachable" rows in the dialog's count and make a
      // clerk think the send failed.
      if (!phone && !email && !profileId) return;

      contacts.push({
        audience,
        name,
        // A number that cannot be dialled is a data-entry error, not an
        // address. Dropping it here is what turns it into a visible "no
        // number on file" instead of a gateway refusal nobody reads.
        phone: isDialable(phone) ? phone : null,
        email,
        profileId,
      });
    };

    add('father', {
      name: clean(student.father_name) ?? text(details, 'father_name'),
      phone: text(details, 'father_mobile', 'father_phone', 'father_mobile_alt'),
      email: text(details, 'father_email'),
    });

    add('mother', {
      name: clean(student.mother_name) ?? text(details, 'mother_name'),
      phone: text(details, 'mother_mobile', 'mother_phone', 'mother_mobile_alt'),
      email: text(details, 'mother_email'),
    });

    add('guardian', {
      name: clean(student.guardian_name) ?? text(details, 'guardian_name'),
      phone: clean(student.guardian_phone) ?? text(details, 'guardian_mobile', 'guardian_phone'),
      email: text(details, 'guardian_email'),
    });

    add('student', {
      name: null,
      phone: clean(student.phone),
      email: clean(student.email),
      profileId: ours(student.profile_id),
    });

    families.set(student.id, {
      studentId: student.id,
      className: clean(student.class_name),
      contacts,
    });
  }

  return families;
}

'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { TARGET_COLUMNS } from '@/features/photos/naming';
// Aliased: each of these files already has a local `failed` counter or
// list, and a module import of that name would be shadowed inside the very
// function that reports — `failed(error)` would call a number.
import {
  describeError,
  fail,
  failed as failedWith,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { getAcademicYear, readOnlyMessage } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { StudentRow } from '@/types/database';

/**
 * Loading a register's photographs from a folder of files.
 *
 * ── Why the matching is done here and not in the browser ────────────────────
 * The screen could be handed the whole roll and match against it in memory,
 * which would be one query instead of one per batch. It would also put three
 * thousand children's names, classes and admission numbers into a page that
 * only ever needed to know whether four hundred numbers exist. The browser
 * sends the numbers it read off the filenames; this sends back only the people
 * those numbers name.
 *
 * ── Why the upload itself is not here ───────────────────────────────────────
 * Same reason `setStudentPhoto` gives: a file crossing a server action is a
 * base64 payload in a POST body, and four hundred photographs would be a
 * request no server accepts. The browser compresses, uploads to the bucket
 * directly, and sends back the URLs — which is all these actions ever see.
 *
 * ── Why one pair of actions serves children and employees ───────────────────
 * The two registers differ in three facts — which grant opens them, which
 * column holds their number, and whether they are filed under an academic
 * year — and in nothing else. Those three are named at the top of each
 * function and everything after them is shared. Two copies of this file would
 * be two places to fix the next thing that is wrong with the matching, and the
 * staff copy is the one that would not get fixed.
 */

/** One person a filename resolved to, and what is already on their record. */
export type PhotoTargetMatch = {
  id: string;
  /** The admission or employee number, spelt as the register holds it. */
  key: string;
  name: string;
  /** Class and section, or department and designation — whatever tells two apart. */
  detail: string | null;
  photo_url: string | null;
  /** Always null for staff, who have no parents on their record. */
  father_photo_url: string | null;
  mother_photo_url: string | null;
};

const lookupSchema = z.object({
  subject: z.enum(['student', 'staff']),
  keys: z.array(z.string().min(1)).min(1).max(4000),
});

const saveSchema = z.object({
  subject: z.enum(['student', 'staff']),
  entries: z
    .array(
      z.object({
        person_id: z.uuid(),
        target: z.enum(['student', 'father', 'mother', 'staff']),
        // A storage path, not a URL. The buckets went private in 0394 and the
        // uploader stopped minting public links; `z.url()` here rejected every
        // path and made a working bulk import fail validation.
        photo_url: z.string().min(1).max(500),
      }),
    )
    .min(1)
    .max(200),
});

/** How many numbers go into one `in (...)`. Keeps the URL under any proxy's cap. */
const LOOKUP_CHUNK = 300;

/**
 * Which of these numbers name somebody on the register.
 *
 * Students are scoped to the selected year for the same reason `validate.ts`
 * scopes its lookup: a promoted child has one row per session under the same
 * admission number, and an unscoped match would write the photograph onto
 * whichever row came back first — sometimes last year's, where nothing reads
 * it. Staff are not filed under a year and are not scoped.
 */
export async function lookupPhotoTargets(input: unknown): Promise<ActionResult<PhotoTargetMatch[]>> {
  const parsed = lookupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage(parsed.data.subject === 'student' ? 'students' : 'staff', 'view');
    const supabase = await createClient();

    // `in (...)` is case-sensitive and a filename is typed by whoever held the
    // camera. Asking for the three casings a number is ever written in costs
    // nothing and rescues the folder named `adm1041.jpg`.
    const wanted = new Set<string>();
    for (const value of parsed.data.keys) {
      const trimmed = value.trim();
      if (!trimmed) continue;
      wanted.add(trimmed);
      wanted.add(trimmed.toUpperCase());
      wanted.add(trimmed.toLowerCase());
    }

    const keys = [...wanted];
    const matches = new Map<string, PhotoTargetMatch>();
    const year = parsed.data.subject === 'student' ? await getAcademicYear() : null;

    for (let index = 0; index < keys.length; index += LOOKUP_CHUNK) {
      const chunk = keys.slice(index, index + LOOKUP_CHUNK);

      if (parsed.data.subject === 'student') {
        let query = supabase
          .from('students')
          .select(
            'id, admission_no, first_name, last_name, class_name, section, photo_url, father_photo_url, mother_photo_url',
          )
          .in('admission_no', chunk);

        if (year?.selected) query = query.eq('academic_session_id', year.selected.id);

        const { data, error } = await query;
        if (error) return failedWith(error, { action: 'lookupPhotoTargets' });

        for (const row of data ?? []) {
          add(matches, row.admission_no, {
            id: row.id,
            key: row.admission_no ?? '',
            name: personName(row),
            detail: join(row.class_name, row.section),
            photo_url: row.photo_url,
            father_photo_url: row.father_photo_url,
            mother_photo_url: row.mother_photo_url,
          });
        }
        continue;
      }

      const { data, error } = await supabase
        .from('staff')
        .select('id, employee_no, first_name, last_name, department, designation, photo_url')
        .in('employee_no', chunk);

      if (error) return failedWith(error, { action: 'lookupPhotoTargets' });

      for (const row of data ?? []) {
        add(matches, row.employee_no, {
          id: row.id,
          key: row.employee_no ?? '',
          name: personName(row),
          detail: join(row.designation, row.department),
          photo_url: row.photo_url,
          father_photo_url: null,
          mother_photo_url: null,
        });
      }
    }

    return ok([...matches.values()]);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'lookupPhotoTargets' });
  }
}

/**
 * File a batch of uploaded photographs against their records.
 *
 * Called once per batch as the browser gets through the folder rather than
 * once at the end: a connection that drops after two hundred photographs
 * should leave two hundred people with faces, not nothing. Every batch is
 * independently complete.
 */
export async function savePhotos(
  input: unknown,
): Promise<ActionResult<{ saved: number; failed: { person_id: string; error: string }[] }>> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { subject, entries } = parsed.data;

  try {
    await requirePage(subject === 'student' ? 'students' : 'staff', 'edit');

    if (subject === 'student') {
      // A closed year is history everywhere else in the product, and a
      // photograph is not the exception that reopens it. Staff are not filed
      // under a year at all, which is why this is inside the branch.
      const year = await getAcademicYear();
      if (year.isHistorical) return fail(readOnlyMessage(year));
    }

    // The subject decides which columns are even reachable. Without this, a
    // hand-made request naming a `father` target against the staff table would
    // be a 400 from Postgres about a column that does not exist rather than a
    // refusal, and against the student table it would be a way to write a
    // child's parent column while holding only the staff grant.
    const allowed: string[] = subject === 'student' ? ['student', 'father', 'mother'] : ['staff'];
    if (entries.some((entry) => !allowed.includes(entry.target))) {
      return fail('That photograph does not belong to this register.');
    }

    const supabase = await createClient();

    // One row, one statement, however many of the three faces the folder had
    // for that child. Three separate updates to one record is three round
    // trips and two chances for the record to be half written.
    // The student shape is the superset — staff reach only `photo_url`, which
    // both tables spell the same way and which `allowed` has already confined
    // them to.
    type PhotoPatch = Partial<
      Pick<StudentRow, 'photo_url' | 'father_photo_url' | 'mother_photo_url'>
    >;
    const byPerson = new Map<string, PhotoPatch>();
    for (const entry of entries) {
      const patch: PhotoPatch = byPerson.get(entry.person_id) ?? {};
      patch[TARGET_COLUMNS[entry.target]] = entry.photo_url;
      byPerson.set(entry.person_id, patch);
    }

    const results = await Promise.all(
      [...byPerson].map(async ([personId, patch]) => {
        const { error } =
          subject === 'student'
            ? await supabase.from('students').update(patch).eq('id', personId)
            : // Narrowed rather than passed through: `staff` has no parent
              // columns, and handing it a patch typed as though it might is
              // how a column that does not exist reaches the database.
              await supabase
                .from('staff')
                .update({ photo_url: patch.photo_url ?? null })
                .eq('id', personId);
        return { personId, patch, error };
      }),
    );

    const failed: { person_id: string; error: string }[] = [];
    let saved = 0;

    for (const result of results) {
      if (result.error) {
        failed.push({ person_id: result.personId, error: describeError(result.error) });
        continue;
      }
      saved += Object.keys(result.patch).length;
      revalidatePath(
        subject === 'student' ? `/students/${result.personId}` : `/staff/${result.personId}`,
      );
    }

    // The list and the identity-card sheet both read the photograph off the
    // register, and both are where somebody goes straight after a load to
    // check that it worked.
    if (subject === 'student') {
      revalidatePath('/students');
      revalidatePath('/students/id-cards');
    } else {
      revalidatePath('/staff');
      revalidatePath('/staff/id-cards');
    }

    return ok({ saved, failed });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failedWith(error, { action: 'savePhotos' });
  }
}

/* -------------------------------------------------------------------------- */

/** First match wins: a number spelt two ways is still one person. */
function add(matches: Map<string, PhotoTargetMatch>, key: string | null, match: PhotoTargetMatch) {
  const folded = (key ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!folded || matches.has(folded)) return;
  matches.set(folded, match);
}

function personName(row: { first_name: string; last_name: string | null }): string {
  return [row.first_name, row.last_name].filter(Boolean).join(' ');
}

function join(first: string | null, second: string | null): string | null {
  return [first, second].filter(Boolean).join(' · ') || null;
}

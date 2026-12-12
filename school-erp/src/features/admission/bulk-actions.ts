'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { describeError, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { auditedBatch } from '@/lib/audit/with-audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { isEnquiryLocked, nextStage } from '@/features/admission/constants';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import type { AdmissionOutcome, AdmissionStage } from '@/types/database';

/**
 * Acting on a selection.
 *
 * The admission season is the one time of year this data is handled in bulk: a
 * hundred applications arrive in a fortnight and get moved, printed and pruned
 * in batches. Doing that one row at a time is a hundred round trips and a
 * hundred chances to stop halfway.
 *
 * Two rules shape everything below.
 *
 * **The selection is a list of ids, not a list of records.** The browser sends
 * what the user ticked; the server re-reads those rows through RLS and decides
 * for itself what each one is. A row the caller cannot see is not in the result
 * set, so it is neither acted on nor described — the client is told a count of
 * what went missing and nothing about what it was.
 *
 * **Nothing is skipped silently.** Every record that could not be moved or
 * deleted comes back named, with the reason. A bulk operation that reports
 * "done" while quietly leaving eleven of forty behind is discovered a week
 * later, by which time nobody can say which eleven.
 */

const idsSchema = z
  .array(z.uuid())
  .min(1, 'Select at least one record.')
  // Not a performance limit — a guard against a selection that spans a whole
  // season arriving as one statement. The UI pages at 100.
  .max(500, 'Select fewer than 500 records at a time.');

/** `enquiry.deleted` declares `requiresReason`, so the reason is part of the
 *  payload rather than an afterthought the wrapper checks for separately. */
const deleteSchema = z.object({
  ids: idsSchema,
  reason: z.string(),
});

/**
 * A batch move, and the decision that goes with the ones landing on
 * Confirmation.
 *
 * The outcome is optional and applies ONLY to records arriving at
 * `confirmation` — a selection spanning two stages moves each record one step
 * from where it is, and "waitlisted" means nothing to one that has just become
 * an application. `shortlist` where none is given, which is what this action
 * always wrote and what `advanceStage` still defaults to.
 */
const advanceSchema = z.object({
  ids: idsSchema,
  outcome: z.enum(['shortlist', 'waitlist', 'rejected']).optional(),
});

export interface BulkOutcome {
  /** How many records the operation actually changed. */
  affected: number;
  /** Named and explained. See the note above about silence. */
  blocked: { name: string; reason: string }[];
  /** Selected, then not found on re-read: deleted meanwhile, or out of scope. */
  missing: number;
}

interface SelectedRow {
  id: string;
  student_name: string;
  status: AdmissionStage;
  outcome: AdmissionOutcome | null;
  student_id: string | null;
}

/**
 * A confirmed admission is finished business: the student record exists, fees
 * may be receipted against it, and the enquiry is now its own audit trail.
 *
 * Database triggers enforce this too (`guard_enquiry_delete`,
 * `guard_enquiry_transitions`). Repeating the rule here is not redundancy — a
 * trigger raises on the first offending row and rolls the whole statement back,
 * so without this partition one confirmed admission in a selection of forty
 * would silently cancel the other thirty-nine.
 */
function finalReason(row: SelectedRow): string | null {
  // The same predicate the selection dialog previews with, so what the user is
  // warned about and what the server refuses cannot drift apart.
  if (!isEnquiryLocked(row)) return null;
  return row.outcome === 'confirmed' ? 'confirmed admission' : 'already a student record';
}

async function loadSelection(ids: string[]): Promise<SelectedRow[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('admission_enquiries')
    .select('id, student_name, status, outcome, student_id')
    .in('id', ids);
  return (data ?? []) as SelectedRow[];
}

function refresh() {
  revalidatePath('/admission');
  revalidatePath('/dashboard');
}

/* -------------------------------------------------------------------------- */

/**
 * Move every selected record one stage forward.
 *
 * One statement per transition rather than one per record, which is why the
 * rows are grouped by where they are going rather than looped over. A record
 * entering confirmation is seeded as shortlisted, matching `advanceStage` — the
 * single-record path — so a batch and a click leave the data in the same state.
 */
export async function advanceEnquiries(input: unknown): Promise<ActionResult<BulkOutcome>> {
  /*
   * Still accepts a bare array of ids.
   *
   * This action has one caller, but it is a server action: its signature is a
   * public entry point, and a deploy where a cached client sends the old shape
   * to the new server is a normal five minutes of any deploy, not an edge case.
   * A bare array arriving after the change would fail validation and report
   * "Select at least one record" over a full selection.
   */
  const parsed = advanceSchema.safeParse(
    Array.isArray(input) ? { ids: input } : input,
  );
  if (!parsed.success) return invalid(parsed.error);

  const decision = parsed.data.outcome ?? 'shortlist';

  try {
    await requirePage('admissions', 'edit');
    const supabase = await createClient();

    const rows = await loadSelection(parsed.data.ids);
    const blocked: BulkOutcome['blocked'] = [];
    const byTarget = new Map<AdmissionStage, SelectedRow[]>();

    for (const row of rows) {
      const final = finalReason(row);
      if (final) {
        blocked.push({ name: row.student_name, reason: final });
        continue;
      }

      const target = nextStage(row.status);
      if (!target) {
        blocked.push({ name: row.student_name, reason: 'already at the last stage' });
        continue;
      }

      byTarget.set(target, [...(byTarget.get(target) ?? []), row]);
    }

    let affected = 0;
    /** The ones just declined — told after every write has landed. */
    const declined: SelectedRow[] = [];

    for (const [target, group] of byTarget) {
      const ids = group.map((row) => row.id);
      const { error } = await supabase
        .from('admission_enquiries')
        .update(
          // The decision belongs to the records arriving at Confirmation and to
          // no others: a record that has just become an application is not
          // shortlisted, waitlisted or rejected, and writing one of those three
          // onto it would put a word in the Outcome column that the rest of the
          // pipeline cannot read.
          target === 'confirmation' ? { status: target, outcome: decision } : { status: target },
        )
        .in('id', ids);

      if (error) return failed(error, { action: 'advanceEnquiries' });
      affected += ids.length;
      if (target === 'confirmation' && decision === 'rejected') declined.push(...group);
      for (const id of ids) revalidatePath(`/admission/${id}`);
    }

    /*
     * The families whose application was turned down are told — the same
     * sentence `setOutcome` and `advanceStage` send when one record is
     * declined on its own screen.
     *
     * Announced after the loop rather than inside it, and only for rows the
     * update actually covered: a batch that fell over on its second group must
     * not have told forty families they were refused while the records still
     * say otherwise.
     */
    for (const row of declined) {
      notifyAlert('admission.declined', {
        applicantIds: [row.id],
        entity: { type: 'admission_enquiries', id: row.id },
        link: `/admission/enquiries/${row.id}`,
        vars: { contact_name: '', student_name: row.student_name, academic_year: '' },
      });
    }

    refresh();
    return ok({ affected, blocked, missing: parsed.data.ids.length - rows.length });
  } catch (error) {
    return failed(error, { action: 'advanceEnquiries' });
  }
}

/**
 * Delete every selected record that is still deletable.
 *
 * The partition happens before the delete, so the caller is told what will
 * survive rather than discovering it.
 *
 * A deleted enquiry leaves nothing behind — its follow-ups, documents and stage
 * history all cascade away with it — so the audit row written here is the only
 * surviving evidence that the applicant was ever in the system. That is what
 * makes the reason mandatory rather than polite, and it is what the Deleted
 * Entries report reads: there is no table of deleted enquiries, because a
 * deleted enquiry is not a row anywhere.
 */
export async function deleteEnquiries(input: unknown): Promise<ActionResult<BulkOutcome>> {
  // Carried on the result so `describe` can name each applicant without
  // re-reading rows that no longer exist.
  let removed: SelectedRow[] = [];

  return auditedBatch({
    page: 'admissions',
    event: 'enquiry.deleted',
    schema: deleteSchema,
    input,
    handler: async (values) => {
      const supabase = await createClient();
      const rows = await loadSelection(values.ids);
      const blocked: BulkOutcome['blocked'] = [];
      const deletable: SelectedRow[] = [];

      for (const row of rows) {
        const final = finalReason(row);
        if (final) blocked.push({ name: row.student_name, reason: final });
        else deletable.push(row);
      }

      if (deletable.length > 0) {
        const { error } = await supabase
          .from('admission_enquiries')
          .delete()
          .in(
            'id',
            deletable.map((row) => row.id),
          );
        if (error) throw new Error(describeError(error));
      }

      removed = deletable;
      refresh();

      return {
        affected: deletable.length,
        blocked,
        missing: values.ids.length - rows.length,
      } satisfies BulkOutcome;
    },
    // One row per applicant removed, not one row saying "12 deleted". A count
    // cannot answer "was this child's application deleted, and by whom".
    describe: () =>
      removed.map((row) => ({
        entityId: row.id,
        entityLabel: row.student_name,
        before: {
          student_name: row.student_name,
          status: row.status,
          outcome: row.outcome,
        },
      })),
  });
}

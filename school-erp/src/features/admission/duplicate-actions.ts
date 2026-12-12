'use server';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';
import {
  scoreDuplicate,
  summariseDuplicates,
  type DuplicateCandidate,
  type DuplicateMatch,
} from '@/features/admission/validation';
import { normalisePhone } from '@/lib/validation/primitives';

export interface DuplicateReport {
  blocking: DuplicateMatch[];
  warnings: DuplicateMatch[];
  siblings: DuplicateMatch[];
  checked: number;
}

/**
 * Look for an existing enquiry that is the same child — or the same family.
 *
 * Called as the registrar types, not on submit. Finding out after filling
 * thirty fields that the record already exists is the point at which people
 * start creating duplicates on purpose to avoid the argument.
 *
 * The candidate query is deliberately broad and cheap — an indexed match on
 * phone, email or first name token — and the JUDGEMENT happens in pure code in
 * `validation.ts`. That split is what keeps the scoring unit-testable and stops
 * the rules from being spread across a WHERE clause nobody can read.
 */
export async function checkForDuplicates(input: {
  student_name?: string;
  parent_name?: string | null;
  phone?: string | null;
  email?: string | null;
  dob?: string | null;
  /** Editing an existing record: never report it as a duplicate of itself. */
  excludeId?: string | null;
}): Promise<ActionResult<DuplicateReport>> {
  try {
    await requirePage('admissions');
    const supabase = await createClient();

    const name = (input.student_name ?? '').trim();
    const phone = normalisePhone(input.phone);
    const email = input.email?.trim().toLowerCase() || null;

    // Nothing distinctive to match on yet.
    if (!phone && !email && name.length < 3) {
      return ok({ blocking: [], warnings: [], siblings: [], checked: 0 });
    }

    // `or` across the three identifying columns. Last-six-digits matching is
    // what makes a number typed as `98765 43210` find one stored as
    // `+919876543210`.
    const clauses: string[] = [];
    if (phone) clauses.push(`phone.ilike.${likeOperand(phone.slice(-6))}`);
    if (email) clauses.push(`email.ilike.${likeOperand(email)}`);
    if (name.length >= 3) clauses.push(`student_name.ilike.${likeOperand(name.split(/\s+/)[0])}`);

    let query = supabase
      .from('admission_enquiries')
      .select('id, student_name, parent_name, phone, email, dob, class_applied, status, created_at')
      .or(clauses.join(','))
      .limit(25);

    if (input.excludeId) query = query.neq('id', input.excludeId);

    const { data, error } = await query;
    if (error) return failed(error, { action: 'name' });

    const candidates = (data ?? []) as DuplicateCandidate[];
    const matches = candidates
      .map((candidate) =>
        scoreDuplicate(
          {
            student_name: name,
            parent_name: input.parent_name ?? null,
            phone: input.phone ?? null,
            email: input.email ?? null,
            dob: input.dob ?? null,
          },
          candidate,
        ),
      )
      .filter((match) => match.verdict !== 'clear');

    return ok({ ...summariseDuplicates(matches), checked: candidates.length });
  } catch (error) {
    return failed(error, { action: 'candidates' });
  }
}

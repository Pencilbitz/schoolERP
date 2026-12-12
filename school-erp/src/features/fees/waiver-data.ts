import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type { FeeWaiverRow, WaiverKind } from '@/types/database';

import type { WaiverRow } from './waiver-register';
import { getAcademicYear } from '@/lib/academic-year';
import { inFeeYear } from './year-scope';

/**
 * The write-off register, resolved into names.
 *
 * ── Why this is a function and not a query on each screen ──────────────────
 * Two screens read this list — the fee module's waiver register and the fine
 * module's write-off face — and they differ only by which `kind` they ask for.
 * Written twice, the second copy is the one that forgets to include refused
 * rows, or resolves an archived head to "Unknown", and the two screens then
 * disagree about what the school has forgiven.
 *
 * Archived heads are looked up deliberately: a write-off against a head the
 * school has since retired must still say what it was for. That is the
 * historical-lookup case migration 0126 keeps those rows for.
 */
export async function loadWaiverRows(kind?: WaiverKind, limit = 500): Promise<WaiverRow[]> {
  const supabase = await createClient();

  /*
   * The selected year (0405 audit). `fee_waivers` has always carried
   * `academic_session_id`; this register never asked for it, so "what has this
   * school forgiven" answered with every year at once and no column saying
   * which — two years of write-offs interleaved by date, and a total that
   * belonged to no year.
   *
   * Resolved here rather than taken as a parameter because both callers are
   * pages showing the same year as the rest of the screen, and a third caller
   * that forgot to pass it would silently reopen the leak.
   */
  const year = await getAcademicYear();

  const query = inFeeYear(
    supabase.from('fee_waivers').select('*'),
    year.selected?.id ?? null,
  )
    .order('requested_at', { ascending: false })
    .limit(limit);

  const { data } = await (kind ? query.eq('kind', kind) : query);
  const waivers = (data ?? []) as FeeWaiverRow[];
  if (waivers.length === 0) return [];

  const studentIds = [...new Set(waivers.map((row) => row.student_id))];
  const typeIds = [...new Set(waivers.map((row) => row.fee_type_id))];
  const personIds = [
    ...new Set(waivers.flatMap((row) => [row.requested_by, row.decided_by]).filter(Boolean)),
  ] as string[];

  const [{ data: students }, { data: types }, { data: profiles }] = await Promise.all([
    studentIds.length > 0
      ? supabase
          .from('students')
          .select('id, first_name, last_name, admission_no')
          .in('id', studentIds)
      : Promise.resolve({ data: null }),
    typeIds.length > 0
      ? supabase.from('fee_types').select('id, name').in('id', typeIds)
      : Promise.resolve({ data: null }),
    personIds.length > 0
      ? supabase.from('profiles').select('id, full_name').in('id', personIds)
      : Promise.resolve({ data: null }),
  ]);

  const studentById = new Map(
    (
      (students ?? []) as {
        id: string;
        first_name: string;
        last_name: string | null;
        admission_no: string | null;
      }[]
    ).map((row) => [row.id, row]),
  );
  const typeName = new Map(
    ((types ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
  );
  const personName = new Map(
    ((profiles ?? []) as { id: string; full_name: string | null }[]).map((row) => [
      row.id,
      row.full_name,
    ]),
  );

  return waivers.map((row) => {
    const student = studentById.get(row.student_id);
    return {
      id: row.id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Unknown student',
      admissionNo: student?.admission_no ?? null,
      headName: typeName.get(row.fee_type_id) ?? 'Unknown head',
      kind: row.kind,
      amount: Number(row.amount),
      status: row.status,
      reason: row.reason,
      requestedOn: row.requested_at,
      requestedBy: row.requested_by ? (personName.get(row.requested_by) ?? null) : null,
      decidedOn: row.decided_at,
      decidedBy: row.decided_by ? (personName.get(row.decided_by) ?? null) : null,
      decisionRemark: row.decision_remark,
    };
  });
}

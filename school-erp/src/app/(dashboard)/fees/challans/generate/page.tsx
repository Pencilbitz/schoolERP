import type { Metadata } from 'next';

import {
  ChallanGenerator,
  type GeneratableClass,
  type GeneratableStudent,
} from '@/features/fees/challan-generator';
import { loadChallanTemplate, payableLines } from '@/features/fees/challan-print';
import { LedgerScreen } from '@/features/fees/ui';
import { inFeeYear } from '@/features/fees/year-scope';
import { getAcademicYear } from '@/lib/academic-year';
import { canPrint } from '@/lib/auth/permissions';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { createClient } from '@/lib/supabase/server';

import { applyStudentOrder } from '@/lib/students/order';
export const metadata: Metadata = { title: 'Generate fee challans' };

/**
 * How many students may be priced in one request.
 *
 * The same bound as `generateChallansSchema`, and for the same reason: pricing
 * is what the work is proportional to, not the number of classes. Past this the
 * screen names what it left out rather than quietly listing a short roll — a
 * clerk who cannot see the last class is a clerk who does not issue it.
 */
const PRICE_CAP = 200;

/*
 * How many fee cards are computed at once: `DEFAULT_READ_CONCURRENCY`, which
 * this screen is where the number was measured. Each `payableLines` is roughly
 * thirty queries; one class fired through `Promise.all` was already forty of
 * those in flight, several classes would be hundreds, and Postgres answers a
 * stampede more slowly than it answers a queue. The bulk ISSUE action prices
 * through the same helper — see `generateClassChallans`.
 */

/** `?class=a&class=b`, and `?class=a,b` because that is what people paste. */
function readClassIds(raw: string | string[] | undefined): string[] {
  const parts = (Array.isArray(raw) ? raw : raw ? [raw] : []).flatMap((value) =>
    value.split(','),
  );
  return [...new Set(parts.map((part) => part.trim()).filter(Boolean))];
}

/**
 * Generate Fee Challan — one class or several.
 *
 * ── Why every student is priced on the server before the screen renders ─────
 * A challan is a numbered document. Letting a clerk tick forty and discovering
 * on submit that eleven owe nothing would burn eleven numbers on slips nobody
 * can hand over. `payableLines` is the same function the single-student button
 * uses, so the figure quoted here and the figure printed on the slip cannot
 * disagree.
 *
 * That is N fee-card computations for N students, which is why classes are
 * chosen first rather than the whole school being listed, why the run is capped
 * and why the pricing is queued rather than fired all at once.
 */
export default async function GenerateChallansPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string | string[] }>;
}) {
  const session = await requirePage('fees');
  const { class: rawClass } = await searchParams;
  const classIds = readClassIds(rawClass);
  const supabase = await createClient();

  /*
   * The selected year's classes. `classes` is one row per class per academic
   * year, so an unfiltered read offered "Nursery" once for each year — and the
   * other year's row has none of this year's children in it.
   */
  const { data: allClasses } = await inFeeYear(
    supabase.from('classes').select('id, name'),
    (await getAcademicYear()).selected?.id ?? null,
  ).order('sort_order');

  const chosenClasses = (allClasses ?? []).filter((row) => classIds.includes(row.id));

  let students: GeneratableStudent[] = [];
  let classes: GeneratableClass[] = [];
  let overflow = 0;

  if (chosenClasses.length > 0) {
    /*
     * The design is resolved per class before the roll is built. A class with
     * nothing to print on cannot issue anything, and the screen should say so
     * against that class rather than let a clerk tick forty boxes first and
     * read one refusal covering all of them.
     */
    const designed = await Promise.all(
      chosenClasses.map(async (row) => ({
        id: row.id,
        name: row.name,
        hasTemplate: Boolean(await loadChallanTemplate(session.schoolId, row.id)),
      })),
    );

    const { data: rows } = await applyStudentOrder(
      supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, section, class_id')
        .in(
          'class_id',
          chosenClasses.map((row) => row.id),
        )
        .eq('status', 'active'),
    );

    /*
     * Ordered class by class, in the order the classes were picked. The roll
     * comes back sorted by name within the whole selection, which would
     * interleave two classes' children — and the stack coming off the printer
     * is handed out class by class.
     */
    const order = new Map(chosenClasses.map((row, index) => [row.id, index]));
    const roll = [...(rows ?? [])].sort(
      (a, b) => (order.get(a.class_id ?? '') ?? 0) - (order.get(b.class_id ?? '') ?? 0),
    );

    overflow = Math.max(0, roll.length - PRICE_CAP);
    const priced = roll.slice(0, PRICE_CAP);
    const ids = priced.map((row) => row.id);

    // Open challans for the whole selection in one query rather than per student.
    const { data: open } = ids.length
      ? await supabase
          .from('fee_challans')
          .select('id, student_id, challan_no, amount')
          .in('student_id', ids)
          .eq('status', 'issued')
      : { data: [] };

    const openBy = new Map(
      (open ?? []).map((row) => [
        row.student_id,
        { id: row.id, no: row.challan_no, amount: Number(row.amount) },
      ]),
    );

    const byId = new Map(designed.map((row) => [row.id, row]));

    students = await mapWithLimit(priced, async (row) => {
      const payable = await payableLines(row.id);
      const outstanding = payable?.total ?? 0;
      const existing = openBy.get(row.id);

      return {
        id: row.id,
        name: fullName(row.first_name, row.last_name),
        admissionNo: row.admission_no,
        section: row.section,
        classId: row.class_id ?? '',
        className: byId.get(row.class_id ?? '')?.name ?? '—',
        outstanding,
        validTill: payable?.validTill ?? null,
        openChallanId: existing?.id ?? null,
        openChallanNo: existing?.no ?? null,
        // The reprint rule, stated on the row: the same amount means the same
        // demand, and the same demand is reprinted rather than reissued.
        openChallanSame: Boolean(existing) && existing!.amount === outstanding,
      };
    });

    // Counted from what was actually priced, so a class truncated by the cap
    // does not claim a roll the screen is not showing.
    classes = designed.map((row) => ({
      ...row,
      students: students.filter((student) => student.classId === row.id).length,
    }));
  }

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Generate Fee Challan"
      description="Issue the slips for one class or several, then take the whole stack off the printer."
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Challans', href: '/fees/challans' },
        { label: 'Generate' },
      ]}
    >
      <ChallanGenerator
        allClasses={allClasses ?? []}
        classes={classes}
        students={students}
        overflow={overflow}
        priceCap={PRICE_CAP}
        canEdit={await canEditNow(session, 'fees')}
        canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
      />
    </LedgerScreen>
  );
}

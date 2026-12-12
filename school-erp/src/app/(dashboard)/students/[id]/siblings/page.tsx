import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { AddSibling, type Candidate } from '@/features/students/add-sibling';
import { MERGE_KEYS } from '@/features/students/sibling-fields';
import { requireWritablePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';

import { applyStudentOrder } from '@/lib/students/order';
export const metadata: Metadata = { title: 'Add sibling' };

/**
 * Add Siblings.
 *
 * ── Why the candidates are searched rather than listed ──────────────────────
 * A school of three thousand has three thousand candidate siblings, and the one
 * being looked for is known by name. Listing them all would be a dropdown
 * nobody can use and a query nobody needs.
 *
 * ── Why only the mergeable keys are sent to the browser ─────────────────────
 * The comparison table needs the other child's parent details, and nothing
 * else. Sending the whole `details` bag would put another student's medical
 * notes and custom fields into a page that has no reason to hold them.
 */
function parentDetails(details: unknown): Record<string, string> {
  const bag = details && typeof details === 'object' ? (details as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const key of MERGE_KEYS) {
    const value = bag[key];
    if (typeof value === 'string' && value.trim()) out[key] = value;
    else if (typeof value === 'number') out[key] = String(value);
  }
  return out;
}

export default async function AddSiblingPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { id } = await params;
  const { q } = await searchParams;
  await requireWritablePage('students');

  const supabase = await createClient();
  const term = (q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);

  const { data: student } = await supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, class_name, section, details')
    .eq('id', id)
    .maybeSingle();

  if (!student) notFound();

  const name = fullName(student.first_name, student.last_name);

  /**
   * Already-linked siblings are excluded from the results.
   *
   * The database would refuse a duplicate anyway — the unique index sees to
   * that — but offering a name that can only produce "they are already linked"
   * is a dead end the screen can simply not show.
   */
  const { data: existing } = await supabase
    .from('student_siblings')
    .select('sibling_id')
    .eq('student_id', id);

  const excluded = new Set([id, ...(existing ?? []).map((row) => row.sibling_id)]);

  const { data: matches } =
    term.length >= 2
      ? await applyStudentOrder(
          supabase
            .from('students')
            .select('id, first_name, last_name, admission_no, class_name, section, details')
            .or([`first_name.ilike.${like}`, `last_name.ilike.${like}`, `admission_no.ilike.${like}`].join(','))
            .eq('status', 'active'),
        ).limit(25)
      : { data: [] };

  const candidates: Candidate[] = (matches ?? [])
    .filter((row) => !excluded.has(row.id))
    .map((row) => ({
      id: row.id,
      name: fullName(row.first_name, row.last_name),
      admissionNo: row.admission_no,
      classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
      details: parentDetails(row.details),
    }));

  return (
    <>
      <PageHeader
        title="Add Siblings"
        description={`Linking a brother or sister to ${name}.`}
        breadcrumbs={[
          { label: 'Student Hub', href: '/students' },
          { label: name, href: `/students/${id}` },
          { label: 'Add sibling' },
        ]}
      />

      <AddSibling
        studentId={student.id}
        studentName={name}
        current={parentDetails(student.details)}
        candidates={candidates}
        term={term}
      />
    </>
  );
}

import { Mail } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import { Button } from '@/components/ui/button';
import { canEdit, canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { fullName } from '@/lib/format';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { loadLetterTemplates } from '@/features/students/letter-print';
import { cn } from '@/lib/utils';
import { LetterRegister, type IssuedLetter } from './letter-register';
import { BulkRuns, type BulkRun } from './bulk-runs';
import type { ClassOption } from '@/features/students/student-filters';

export const metadata: Metadata = { title: 'Letter generation' };

const SIZES = [5, 15, 25, 50];

/**
 * One letter or a class of them.
 *
 * Links rather than a client tab set, because each half is a different query
 * and the page is rendered on the server: a tab that only swapped what was
 * already downloaded would mean downloading both halves every time, and the
 * one nobody opened would still be paid for. Carrying the type and the dates
 * across means switching does not throw away what was being looked for.
 */
function RegisterTabs({
  bulk,
  params,
}: {
  bulk: boolean;
  params: { type?: string; from?: string; to?: string };
}) {
  const carried = new URLSearchParams();
  if (params.type) carried.set('type', params.type);
  if (params.from) carried.set('from', params.from);
  if (params.to) carried.set('to', params.to);

  const single = carried.toString();
  const many = new URLSearchParams(carried);
  many.set('tab', 'bulk');

  const tab = 'border-b-2 px-4 py-2.5 text-sm font-medium transition-colors';

  return (
    <div className="flex gap-2 border-b border-border">
      <Link
        href={single ? `/students/letters?${single}` : '/students/letters'}
        className={cn(
          tab,
          bulk
            ? 'border-transparent text-muted-foreground hover:text-foreground'
            : 'border-primary text-primary-strong',
        )}
        aria-current={bulk ? undefined : 'page'}
      >
        Student-wise
      </Link>
      <Link
        href={`/students/letters?${many.toString()}`}
        className={cn(
          tab,
          bulk
            ? 'border-primary text-primary-strong'
            : 'border-transparent text-muted-foreground hover:text-foreground',
        )}
        aria-current={bulk ? 'page' : undefined}
      >
        Bulk
      </Link>
    </div>
  );
}

/** The Letter Type value standing for transfer certificates, which have no
 *  design of their own in the letter list — the exit process owns theirs. */
const TC = 'tc';

/**
 * Letter generation.
 *
 * ── A register, not a workbench ─────────────────────────────────────────────
 * This screen used to be a template picker with a live preview, which answered
 * "make me a letter" and nothing else. The question an office actually brings
 * to it is the other one: WHAT WENT OUT — for this class, of this type, between
 * these dates, under which certificate number. So the letters already issued
 * are the screen, generating a new one is a dialog on top of it, and every row
 * can be printed again from the number it was issued under.
 *
 * ── Why transfer certificates are not issued here ───────────────────────────
 * A TC is the school's last point of leverage on a family that is leaving: it
 * is issued through the exit process, which checks the balance and makes
 * somebody record why it is going out over a debt. A second door to the same
 * document would be a door with no lock on it, so this screen says where that
 * door is instead of being one.
 */
export default async function StudentLettersPage({
  searchParams,
}: {
  searchParams: Promise<{
    tab?: string;
    type?: string;
    class?: string;
    section?: string;
    from?: string;
    to?: string;
    student?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePage('student_letters');
  const params = await searchParams;
  const supabase = await createClient();
  const year = await getAcademicYear();
  const ctx = { role: session.role, permissions: session.permissions };

  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 15;
  const page = Math.max(1, Number(params.page) || 1);

  const templates = await loadLetterTemplates();

  if (templates.length === 0) {
    return (
      <>
        <PageHeader
          title="Letter generation"
          description="Bonafide, character and conduct certificates, which are issued, numbered and stored."
          breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Letters' }]}
        />
        <EmptyState
          icon={Mail}
          title="No letter designs yet"
          description="A letter is your school's own document, so there is no ready-made layout. Design one and it becomes a certificate type here."
          action={
            <Button asChild>
              <Link href="/settings/letter-templates">Design a letter</Link>
            </Button>
          }
        />
      </>
    );
  }

  // The year on the sidebar, as everywhere else: the filters offer the classes
  // a letter can be written for now, not every class the school has ever had.
  const [{ data: classRows }, { data: sectionRows }] = await Promise.all([
    supabase
      .from('classes')
      .select('id, name, academic_session_id')
      .order('sort_order')
      .order('name'),
    supabase.from('sections').select('id, name, class_id').order('sort_order').order('name'),
  ]);

  const classes: ClassOption[] = (classRows ?? [])
    .filter((row) => !year.selected || row.academic_session_id === year.selected.id)
    .map((row) => ({
      id: row.id,
      name: row.name,
      sections: (sectionRows ?? [])
        .filter((section) => section.class_id === row.id)
        .map((section) => ({ id: section.id, name: section.name })),
    }));

  const templateOptions = templates.map((template) => ({
    id: template.id,
    name: template.name,
  }));

  /* ---- Bulk: the runs, rather than the letters they produced ------------- */
  if (params.tab === 'bulk') {
    let runQuery = supabase
      .from('document_batches')
      .select('id, scope_label, template_name, count, created_by, created_at', { count: 'exact' })
      .eq('subject_type', 'student')
      .eq('kind', 'letter')
      .order('created_at', { ascending: false });

    if (params.type && params.type !== TC) runQuery = runQuery.eq('template_id', params.type);
    if (params.from) runQuery = runQuery.gte('created_at', params.from);
    if (params.to) runQuery = runQuery.lte('created_at', `${params.to}T23:59:59.999Z`);

    const { data: batches, count: runCount } = await runQuery.range(
      (page - 1) * size,
      page * size - 1,
    );

    const authorIds = [...new Set((batches ?? []).map((row) => row.created_by).filter(Boolean))];
    const { data: authors } = authorIds.length
      ? await supabase.from('profiles').select('id, full_name').in('id', authorIds as string[])
      : { data: [] };
    const authorName = new Map((authors ?? []).map((row) => [row.id, row.full_name]));

    const runs: BulkRun[] = (batches ?? []).map((row) => ({
      id: row.id,
      scopeLabel: row.scope_label,
      typeName: row.template_name,
      count: row.count,
      generatedBy: row.created_by ? (authorName.get(row.created_by) ?? null) : null,
      generatedOn: row.created_at,
    }));

    return (
      <>
        <PageHeader
          title="Letter generation"
          description="A class at a time: one design, one bundle, every letter still numbered on its own."
          breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Letters' }]}
        />

        <RegisterTabs bulk params={params} />

        <BulkRuns
          runs={runs}
          templates={templateOptions}
          classes={classes}
          canGenerate={canEdit(ctx, 'student_letters')}
          canPrint={canPrint(ctx, 'student_letters')}
        />

        <div className="rounded-lg border border-border">
          <UrlPager page={page} size={size} total={runCount ?? 0} />
        </div>
      </>
    );
  }

  // The register reads the view, not the table: transfer certificates are
  // issued by the exit process and live on the exit that issued them, and an
  // office asking what went out for V-B this term does not care which table the
  // answer is in. One list, one filter, one page count. See 0084.
  let query = supabase
    .from('student_certificates')
    .select(
      'id, kind, student_id, type_id, type_name, class_name, section, certificate_no, issued_at',
      { count: 'exact' },
    )
    .not('student_id', 'is', null)
    .order('issued_at', { ascending: false });

  // A design's id, or the one kind that has no design of its own to point at.
  if (params.type === TC) query = query.eq('kind', 'transfer_certificate');
  else if (params.type) query = query.eq('type_id', params.type);

  if (params.class) query = query.eq('class_name', params.class);
  if (params.section) query = query.eq('section', params.section);
  if (params.from) query = query.gte('issued_at', params.from);
  // Inclusive of the day named, which is what a person reading "To 12-Jul"
  // means by it — `lte` on a bare date would stop at midnight and drop
  // everything issued during that day.
  if (params.to) query = query.lte('issued_at', `${params.to}T23:59:59.999Z`);

  const { data: rows, count } = await query.range((page - 1) * size, page * size - 1);

  // The names are resolved for the page on screen only. Joining them into the
  // query above would drop every letter whose student has since been removed,
  // and the register is the one place that must still be able to say a
  // certificate was issued to somebody who is no longer on the roll.
  const studentIds = [...new Set((rows ?? []).map((row) => row.student_id).filter(Boolean))];
  const { data: students } = studentIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, photo_url')
        .in('id', studentIds as string[])
    : { data: [] };

  // A path since 0394, signed before the register is indexed by it.
  const byId = new Map(
    (await signOn('student-docs', students ?? [], 'photo_url')).map((row) => [row.id, row]),
  );

  const issued: IssuedLetter[] = (rows ?? []).map((row) => {
    const student = row.student_id ? byId.get(row.student_id) : undefined;
    return {
      id: row.id,
      kind: row.kind,
      studentId: row.student_id,
      studentName: student ? fullName(student.first_name, student.last_name) : 'Former student',
      admissionNo: student?.admission_no ?? null,
      photoUrl: student?.photo_url ?? null,
      classSection: [row.class_name, row.section].filter(Boolean).join(' - ') || null,
      letterType: row.type_name,
      letterNo: row.certificate_no,
      generatedOn: row.issued_at,
    };
  });

  // Arriving from a child's record: the dialog opens on them rather than on an
  // empty search box they have already filled in once.
  const { data: prefill } = params.student
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name, section')
        .eq('id', params.student)
        .maybeSingle()
    : { data: null };

  return (
    <>
      <PageHeader
        title="Letter generation"
        description="See the documents issued, who got them, their numbers and which number comes next."
        breadcrumbs={[{ label: 'Student Hub', href: '/students' }, { label: 'Letters' }]}
      />

      <RegisterTabs bulk={false} params={params} />

      <LetterRegister
        issued={issued}
        templates={templateOptions}
        classes={classes}
        prefill={
          prefill
            ? {
                id: prefill.id,
                name: fullName(prefill.first_name, prefill.last_name),
                admissionNo: prefill.admission_no,
                classSection:
                  [prefill.class_name, prefill.section].filter(Boolean).join(' - ') || null,
              }
            : null
        }
        canGenerate={canEdit(ctx, 'student_letters')}
        canPrint={canPrint(ctx, 'student_letters')}
      />

      <div className="rounded-lg border border-border">
        <UrlPager page={page} size={size} total={count ?? 0} />
      </div>
    </>
  );
}

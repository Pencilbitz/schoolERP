import { Plus, UserSearch } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { getDirectEnrolNotice } from '@/features/students/direct-enrol';
import { AddStudentButton } from '@/features/students/direct-enrol-dialog';
import { StudentHubDesks } from '@/features/students/hub-desks';
import { StudentFilters, type ClassOption } from '@/features/students/student-filters';
import { StudentList, type StudentRow, type StudentView } from '@/features/students/student-list';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { fullName } from '@/lib/format';
import { applyStudentOrder, sortStudents, buildClassRanks } from '@/lib/students/order';
import { signOn } from '@/lib/storage/signed';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Student Hub' };

/**
 * The roll.
 *
 * ── Why it is server-paginated now ──────────────────────────────────────────
 * It used to fetch every student in the year and filter them in the browser.
 * That is fine for the seeded demo and wrong for a school: three hundred and
 * thirty-two rows is a slow first paint, three thousand is a broken one, and
 * the row a clerk wants is found by class and section rather than by scrolling.
 *
 * Filters, page and page size are all URL parameters, which is what turns this
 * into a worklist: open a child, edit, come back — and come back to VII-B on
 * the page you left.
 *
 * ── Why every filter is read here ───────────────────────────────────────────
 * The filter bar offers seven controls and this page used to honour four of
 * them. Gender, academic year and "regular admissions" were rendered, chipped
 * as applied, and then dropped on the floor; class had become multi-select
 * while the query still matched one name; and section offered its options keyed
 * by row id while `students.section` stores the section's *name*, so choosing
 * one reliably returned nothing. A control that does not filter is worse than
 * an absent one — it tells the clerk the list is narrower than it is.
 */

const SIZES = [15, 25, 50, 100];

/** The filter bar's "no opinion" sentinel — it round-trips through the URL. */
const ALL = '__all__';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/** The class filter is multi-select; it arrives as `class=IV,V,VI`. */
function list(raw: string | undefined): string[] {
  if (!raw || raw === ALL) return [];
  return raw
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

export default async function StudentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    class?: string;
    section?: string;
    gender?: string;
    year?: string;
    status?: string;
    needs?: string;
    allyears?: string;
    page?: string;
    size?: string;
    /** `cards` for the photo grid; anything else is the table. */
    view?: string;
    /** Set by the Health & Medical rail so a row opens on the Health tab
     *  instead of the default Dashboard one — see `detailHref` below. */
    from?: string;
  }>;
}) {
  const session = await requirePage('students');
  const params = await searchParams;
  const detailHref = (id: string) => (params.from === 'health' ? `/students/${id}?tab=health` : `/students/${id}`);
  const year = await getAcademicYear();
  const supabase = await createClient();

  const term = (params.q ?? '').trim().slice(0, 60);
  const like = likeOperand(term);
  const size = SIZES.includes(Number(params.size)) ? Number(params.size) : 25;
  const page = Math.max(1, Number(params.page) || 1);

  /**
   * Active unless told otherwise.
   *
   * A missing parameter means the clerk has not answered, and the answer a roll
   * assumes is "the children who are here" — so the default stays active-only.
   * "All statuses" is a real, separate answer, though: chasing a transfer
   * certificate needs the child who has already left. It writes `__all__`
   * rather than dropping the parameter, so the two cases stay distinguishable.
   */
  const status = params.status === ALL ? null : params.status === 'inactive' ? 'inactive' : 'active';

  const wantedClasses = list(params.class);
  const wantedSection = params.section && params.section !== ALL ? params.section : null;
  const gender = params.gender && params.gender !== ALL ? params.gender : null;

  /**
   * Which year's roll.
   *
   * The sidebar's year is the default, as it is on every other screen. The
   * filter bar can override it with one specific year, or stand it down
   * entirely — `allyears=1` is what "every academic year" writes, and it is
   * the only way to find a child who left two sessions ago.
   */
  const allYears = params.allyears === '1';
  const pickedYear = params.year && params.year !== ALL ? params.year : null;
  const sessionId = allYears ? null : (pickedYear ?? year.selected?.id ?? null);

  /**
   * The classes and sections the filter bar offers.
   *
   * Scoped by the SAME status the list is, or the dropdown offers a class whose
   * only students have left — pick it and the list comes back empty, which
   * reads as a broken filter rather than as an accurate one.
   */
  let distinctClassQuery = supabase
    .from('students')
    .select('class_name, section')
    .not('class_name', 'is', null)
    .neq('class_name', '');
  if (status) distinctClassQuery = distinctClassQuery.eq('status', status);
  if (sessionId) distinctClassQuery = distinctClassQuery.eq('academic_session_id', sessionId);

  const [{ data: distinctClassRows }, { data: classRows }, { data: sectionRows }] = await Promise.all([
    distinctClassQuery,
    supabase.from('classes').select('id, name, sort_order, academic_session_id').order('sort_order'),
    supabase.from('sections').select('id, name, class_id').order('sort_order'),
  ]);

  // One rank per class name, shared with the row comparator below so the filter
  // bar and the list agree on what order the school's classes come in.
  const classRanks = buildClassRanks(classRows);

  /**
   * Sections are offered by *name*, not by row id.
   *
   * `students.section` is text — the section's name, copied in at admission —
   * so a uuid on the right of the filter can never match it. Two classes both
   * having a section "A" is normal and means the same thing to the query, so
   * the names are deduplicated per class.
   */
  const sectionsByClassName: Record<string, { id: string; name: string }[]> = {};
  const classIdToName = new Map((classRows ?? []).map((c) => [c.id, c.name]));
  for (const section of sectionRows ?? []) {
    const cName = classIdToName.get(section.class_id);
    if (!cName) continue;
    const bucket = (sectionsByClassName[cName] ??= []);
    if (!bucket.some((existing) => existing.name === section.name)) {
      bucket.push({ id: section.name, name: section.name });
    }
  }

  // A section a student is filed under but that no `sections` row describes is
  // still a section a clerk has to be able to filter by.
  for (const row of distinctClassRows ?? []) {
    const cName = (row as { class_name: string | null }).class_name;
    const sName = (row as { section: string | null }).section;
    if (!cName || !sName) continue;
    const bucket = (sectionsByClassName[cName] ??= []);
    if (!bucket.some((existing) => existing.name === sName)) {
      bucket.push({ id: sName, name: sName });
    }
  }

  const uniqueClassNames = Array.from(
    new Set((distinctClassRows ?? []).map((r) => (r as { class_name: string | null }).class_name).filter((n): n is string => Boolean(n))),
  ).sort((a, b) => {
    const aOrder = classRanks.get(a) ?? Number.MAX_SAFE_INTEGER;
    const bOrder = classRanks.get(b) ?? Number.MAX_SAFE_INTEGER;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return a.localeCompare(b);
  });

  const classes: ClassOption[] = uniqueClassNames.map((name) => ({
    id: name, // use name as id for filtering (students.class_name = plain text)
    name,
    sections: (sectionsByClassName[name] ?? []).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
  }));

  let query = supabase
    .from('students')
    .select(
      'id, first_name, last_name, admission_no, roll_no, class_name, section, gender, photo_url, date_of_admission, guardian_name, father_name, guardian_phone, phone, status, promoted, details',
      { count: 'exact' },
    );

  if (status) query = query.eq('status', status);
  if (sessionId) query = query.eq('academic_session_id', sessionId);

  // One class is the common case and stays an equality; several is what the
  // multi-select produces, and `in` is the only thing that answers it.
  if (wantedClasses.length === 1) query = query.eq('class_name', wantedClasses[0]);
  else if (wantedClasses.length > 1) query = query.in('class_name', wantedClasses);

  if (wantedSection) query = query.eq('section', wantedSection);
  if (gender) query = query.eq('gender', gender);

  if (term.length >= 2) {
    query = query.or(
      [
        `first_name.ilike.${like}`,
        `last_name.ilike.${like}`,
        `admission_no.ilike.${like}`,
        `guardian_name.ilike.${like}`,
        `father_name.ilike.${like}`,
      ].join(','),
    );
  }

  /**
   * "With special needs" is a `details` key, not a column.
   *
   * PostgREST can filter inside jsonb — `details->>special_needs=eq.yes` — so
   * this stays a database filter rather than a page of rows fetched and thrown
   * away, which is what filtering it in the browser would be.
   *
   * Its opposite is not `neq.yes`: a student nobody has answered the question
   * for has no key at all, and `neq` drops nulls rather than keeping them. Most
   * of a school is in that bucket, so leaving it out would empty the list.
   */
  if (params.needs === '1') query = query.eq('details->>special_needs', 'yes');
  else if (params.needs === '0') {
    query = query.or('details->>special_needs.is.null,details->>special_needs.neq.yes');
  }

  const { data: rows, count } = await applyStudentOrder(query).range((page - 1) * size, page * size - 1);

  // The database sorted the page by class *name*; this puts it in the school's
  // own class order. See `lib/students/order.ts` for why the two differ.
  const students = sortStudents(rows ?? [], classRanks);
  const canEdit = await canEditNow(session, 'students');
  // Read only where the button that raises it renders: a clerk who cannot add a
  // student is not asked which door they meant.
  const directEnrol = canEdit ? await getDirectEnrolNotice() : null;
  const total = count ?? 0;
  const view: StudentView = params.view === 'cards' ? 'cards' : 'table';

  const scopeLabel = allYears
    ? 'all academic years'
    : pickedYear
      ? (year.years.find((option) => option.id === pickedYear)?.name ?? 'the selected year')
      : (year.selected?.name ?? 'the current year');

  /**
   * Flattened here rather than in the list.
   *
   * The list is a client component — selection and the view switch are things
   * you do to rows already on screen — so everything crossing that boundary has
   * to be serialisable and settled. Names, initials and the fallback from
   * guardian to father are decisions, and they are made once, on the server,
   * where the three views cannot each make them differently.
   */
  // `photo_url` is a storage path since 0394. Signed for the page of the roll
  // that is actually on screen — one call, not one per child.
  const listRows: StudentRow[] = (await signOn('student-docs', students, 'photo_url')).map(
    (student) => {
    const name = fullName(student.first_name, student.last_name);
    const details = (student.details ?? {}) as Record<string, unknown>;
    return {
      id: student.id,
      href: detailHref(student.id),
      name,
      initials: initials(name),
      admissionNo: student.admission_no,
      rollNo: student.roll_no ?? null,
      className: student.class_name,
      section: student.section,
      gender: student.gender,
      photoUrl: student.photo_url,
      admittedOn: student.date_of_admission,
      contactName: student.guardian_name ?? student.father_name,
      contactPhone: student.guardian_phone ?? student.phone,
      inactive: student.status === 'inactive',
      promoted: Boolean(student.promoted),
      specialNeeds: details.special_needs === 'yes',
    };
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student Hub"
        badge={
          total > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              {total.toLocaleString()} {total === 1 ? 'student' : 'students'}
            </Badge>
          )
        }
        description={
          params.from === 'health'
            ? 'Pick a student to open their Health file — checkups, immunizations and incidents.'
            : allYears
              ? 'Every student on the roll, across every academic year.'
              : `Every student enrolled in ${scopeLabel}.`
        }
        actions={
          canEdit && directEnrol && (
            /* Not a plain link any more: a school that runs admissions is asked
               which door it meant before the form opens. See `AddStudentButton`. */
            <AddStudentButton notice={directEnrol} size="sm">
              <Plus className="size-4" aria-hidden />
              Add student
            </AddStudentButton>
          )
        }
      />

      {/* The rest of the module, named on the hub rather than only in the
          sidebar — see `StudentHubDesks`. Above the filter bar because it is
          navigation, and navigation that sits under a form reads as part of
          the form. */}
      <StudentHubDesks ctx={{ role: session.role, permissions: session.permissions }} />

      <StudentFilters
        classes={classes}
        academicYears={year.years}
        sessionName={year.selected?.name ?? null}
      />

      {listRows.length === 0 ? (
        <EmptyState
          icon={UserSearch}
          title={term ? `Nobody matches \u201c${term}\u201d` : 'No student matches these filters'}
          description={
            term
              ? 'Try part of the first name, the surname, the admission number, or a parent\u2019s name.'
              : 'Choose more classes or sections. To find a student from an earlier year, choose “All academic years”.'
          }
        />
      ) : (
        <StudentList rows={listRows} view={view} page={page} size={size} total={total} canEdit={canEdit} />
      )}
    </div>
  );
}

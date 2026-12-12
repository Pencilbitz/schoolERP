import { CalendarClock } from '@/components/icons';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { listLibraryForKind } from '@/features/platform/template-library/queries';
import { loadReportCardMapping } from '@/features/templates/report-card-mapping';
import { ReportCardMappingBoard } from '@/features/templates/report-card-mapping-board';
import { canEditNow, requirePage, requireTenant } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Report card mapping' };

/**
 * Which report card every assessment of the year will actually print.
 *
 * ── Why this is a page and not a panel on the gallery ────────────────────
 * §5.1 scopes a report card three ways at once — class, term and assessment —
 * and the gallery can only ever show one card's claim. The question a school
 * asks in results week is the other direction: "what will the Half Yearly print
 * for Grade 6?", and until now the only way to answer it was to publish and
 * look. The scoring that decides it is real, unforgiving and invisible.
 *
 * The screen is two tabs over that scoring — the cards themselves, and what
 * each one is for — and both are editable in place, so nothing about mapping a
 * card needs a second URL. The cell-by-cell matrix the figures are computed
 * from still exists at `/mapping/matrix` on the same loader, but it is no
 * longer linked from here.
 *
 * `requirePage('admission_forms')` because a report card is a DESIGN — the same
 * grant the gallery and the designer answer to. Creating one from here goes
 * through `attachReportCardToExam`, which re-checks that grant AND the exams
 * one, so this page is a convenient door to Settings and never a way past it.
 */
export default async function ReportCardMappingPage() {
  const session = await requirePage('admission_forms');

  /*
    The ready-made designs and the school's own name, for the Gallery tab —
    read straight from the two sources `getTemplates` reads them from rather
    than calling that whole loader for two fields. `listLibraryForKind` goes
    through the tenant client, so 0240's read policy decides what is visible:
    published designs to anybody signed in, drafts to operators only.
  */
  const [mapping, library, tenant] = await Promise.all([
    loadReportCardMapping(),
    listLibraryForKind('report_card'),
    requireTenant(),
  ]);

  if (!mapping.ready) {
    return (
      <>
        <PageHeader title="Report card mapping" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="A report card is chosen for each assessment, and an assessment belongs to an academic year."
        />
      </>
    );
  }

  /*
    The four-step journey strip used to sit above this — see
    `report-card-journey.tsx`, which the gallery still carries. It is gone from
    here: it cost four cards of height before a word of the actual work, and
    this screen is now the whole job rather than one stop on a tour.
  */
  return (
    <ReportCardMappingBoard
      sessionName={mapping.sessionName}
      rows={mapping.rows}
      cards={mapping.cards}
      terms={mapping.terms}
      classes={mapping.classes}
      unmappedAssessments={mapping.unmappedAssessments}
      library={library}
      schoolName={tenant.school.name}
      canEdit={await canEditNow(session, 'admission_forms')}
    />
  );
}

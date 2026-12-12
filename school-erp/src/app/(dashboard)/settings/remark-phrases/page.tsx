import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { RemarkPhraseManager } from '@/features/exams/remark-phrase-manager';
import { loadRemarkPhrases } from '@/features/exams/remark-phrases';
import { loadRemarkVoices } from '@/features/exams/remarks-entry';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Remark phrases' };

/**
 * The school's remark bank — 0569 — on a page of its own.
 *
 * ── Why it is not a tab of Result Rules any more ──────────────────────────
 * It was, and nobody found it. Result Rules is where a school goes for pass
 * marks, rounding and how rank is counted; the sentences teachers pick from
 * while writing report cards are not any of those, and the tile that led
 * there contains neither the word remark nor the word phrase. "Where do I add
 * the phrases?" had a four-click answer behind a name that did not mention
 * them.
 *
 * Two of that page's six tabs were not result rules at all — this and "Who
 * keys and who signs". A settings screen that collects everything adjacent to
 * a module is a screen whose name stops predicting its contents.
 *
 * The same manager is also on the remarks board itself, opened scoped to the
 * roll in front of you. This page is for the other job: a tidy-up across
 * classes, where the question is "what does the whole school have" rather
 * than "what is this class offered".
 */
export default async function RemarkPhrasesPage() {
  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const supabase = await createClient();

  const [phrases, canEdit, { data: classes }] = await Promise.all([
    loadRemarkPhrases(),
    canEditNow(session, 'exams'),
    year.selected
      ? supabase
          .from('classes')
          .select('id, name')
          .eq('academic_session_id', year.selected.id)
          .order('sort_order')
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);

  /*
    The voices a phrase can be filed under: the three built-in ones plus every
    commentary field the school has defined (0367). Resolved with the same
    loader the remarks board uses, so a field retired there stops being an
    option here too.
  */
  const voices = (
    await loadRemarkVoices(['class_teacher', 'subject_teacher', 'principal'])
  ).map((voice) => ({ value: voice.key, label: voice.label }));

  return (
    <>
      <PageHeader
        title="Remark phrases"
        description="The sentences a teacher can choose from while writing report card remarks, for the whole school or for one class."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Examinations', href: '/settings/examinations' },
          { label: 'Remark phrases' },
        ]}
      />

      <section className="panel p-5">
        <RemarkPhraseManager
          phrases={phrases}
          classes={classes ?? []}
          voices={voices}
          canEdit={canEdit}
        />
      </section>
    </>
  );
}

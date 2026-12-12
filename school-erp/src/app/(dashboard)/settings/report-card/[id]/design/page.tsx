import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { DraftHandoffBanner } from '@/features/templates/draft-handoff-banner';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues, sampleRowsFor } from '@/features/templates/sample';
import { ReportCardDesigner } from '@/features/templates/report-card-designer';
import {
  blocksFromHtml,
  htmlDivergedFromBlocks,
  type CardBlock,
  type CardTheme,
} from '@/features/templates/report-card-blocks';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Design report card' };

/**
 * The no-code report card designer.
 *
 * A sibling of `/settings/report-card/[id]`, not a replacement: that route is
 * the HTML editor every other template kind uses, and a school with a card it
 * hand-built keeps it. This one arranges blocks and compiles them into the same
 * HTML column (0324), so both doors lead to one card.
 */
export default async function DesignReportCardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('admission_forms');
  const data = await getTemplateForDesigner(id);

  /**
   * The kind is checked because `getTemplateForDesigner` fetches by id alone —
   * another kind's id typed into this URL would otherwise open a receipt in a
   * report card builder and compile a report card over it.
   */
  if (!data || data.template.kind !== 'report_card') notFound();

  /**
   * `design_blocks` is null for a card whose HTML was written by hand. The
   * designer opens on a starter in that case and warns before it overwrites,
   * rather than refusing — "your card cannot be edited here" is a dead end for
   * exactly the schools most likely to want this screen.
   */
  const saved = (data.template.design_blocks as CardBlock[] | null) ?? null;
  const theme = (data.template.design_theme as Partial<CardTheme> | null) ?? null;

  /*
    The WORKING copy, not the published card. The HTML editor saves a private
    draft, and a designer that read only `html` showed an older card the moment
    anybody saved there — "edit the HTML and the blocks are not synced". Reading
    the draft into the canvas publishes nothing: the carried regions only reach
    the published card when somebody presses Save design, which has always been
    this screen's publish. The banner below says a draft is being shown.
  */
  const hasDraft =
    typeof data.template.draft_html === 'string' &&
    data.template.draft_html !== data.template.html;
  const working = hasDraft ? (data.template.draft_html as string) : data.template.html;

  /**
   * The blocks that produce the card AS IT STANDS, not as it was last compiled.
   *
   * The two editors write one `html` column, and compilation only ever ran one
   * way — so a card corrected in the HTML editor could not be re-opened here
   * without the next save discarding the correction. `blocksFromHtml` reads it
   * back: a region still matching its block keeps that block with every setting
   * intact, and one that was edited is carried as markup this screen shows,
   * moves and re-emits untouched rather than pretending to understand.
   *
   * For a card nobody has hand-edited this returns the saved blocks and
   * recompiles byte-identically, so opening the designer changes nothing.
   */
  const derived = blocksFromHtml(working, saved, theme);

  /* Computed ONCE — it recompiles the whole card to answer — and read twice:
     by `draftNotCarried` just below and by the `htmlEditedByHand` prop. */
  const diverged = htmlDivergedFromBlocks(working, saved, theme);

  /*
    A draft the reader could not carry — no markers survive in it, so
    `blocksFromHtml` fell back to the saved blocks — must still be SHOWN, or
    the canvas displays the old card over a banner claiming it shows the draft,
    and Save design quietly compiles the old blocks over the person's edit.
    (That is not hypothetical: it is how the first cut of this sync lost a
    probe edit to version history.) Carried whole as one raw region instead:
    block-by-block editing is given up for this card, and in exchange the
    canvas tells the truth and Save publishes what it shows.
  */
  const draftNotCarried =
    hasDraft &&
    (saved === null ||
      (diverged && !(derived ?? []).some((block) => block.type === 'raw')));

  // `derived` is null for a card authored as raw HTML with no blocks saved —
  // the designer opens its starter there, exactly as before.
  const blocks: CardBlock[] | null = draftNotCarried
    ? [{ id: 'draft-carried', type: 'raw', html: working ?? '' }]
    : derived;

  /**
   * The real classes this card can be previewed against.
   *
   * Distinct (assessment, class) pairs that actually have subjects mapped —
   * anything else would offer a choice that produces an empty table. Scoped to
   * the current session so the list stays short and means "this year".
   */
  const supabase = await createClient();
  const year = await getAcademicYear();

  const previewSources: {
    examId: string;
    examName: string;
    classId: string;
    className: string;
  }[] = [];

  if (year.selected) {
    const { data: exams } = await supabase
      .from('exams')
      .select('id, name')
      .eq('academic_session_id', year.selected.id)
      .order('starts_on', { nullsFirst: false })
      .order('name');

    const examIds = (exams ?? []).map((row) => row.id);

    const [{ data: maps }, { data: classes }] = await Promise.all([
      examIds.length
        ? supabase.from('exam_subject_maps').select('exam_id, class_id').in('exam_id', examIds)
        : Promise.resolve({ data: [] as { exam_id: string; class_id: string }[] }),
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', year.selected.id)
        .order('sort_order'),
    ]);

    const examName = new Map((exams ?? []).map((row) => [row.id, row.name]));
    const className = new Map((classes ?? []).map((row) => [row.id, row.name]));

    const seen = new Set<string>();
    for (const row of maps ?? []) {
      const key = `${row.exam_id}|${row.class_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      previewSources.push({
        examId: row.exam_id,
        examName: examName.get(row.exam_id) ?? 'Assessment',
        classId: row.class_id,
        className: className.get(row.class_id) ?? 'Class',
      });
    }

    previewSources.sort(
      (a, b) =>
        a.className.localeCompare(b.className) || a.examName.localeCompare(b.examName),
    );
  }

  return (
    <>
      <PageHeader
        title="Design the report card"
        description={`${data.template.name} — arrange the blocks, and the card is built for you.`}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Report cards', href: '/settings/report-card' },
          { label: data.template.name, href: `/settings/report-card/${id}` },
          { label: 'Design' },
        ]}
        actions={
          <Link
            href={`/settings/report-card/${id}?view=html`}
            prefetch={false}
            className="text-sm underline underline-offset-4"
          >
            Open saved HTML
          </Link>
        }
      />

      {/*
        Live, both ways: the canvas above derives from the draft when one
        exists, so an HTML edit shows here the moment it is saved there. The
        banner says so — and says what Save design will do about it.
      */}
      {hasDraft && <DraftHandoffBanner templateId={data.template.id} />}

      <ReportCardDesigner
        templateId={data.template.id}
        templateName={data.template.name}
        pageSize={data.template.page_size}
        blocks={blocks}
        theme={theme}
        /* Uploads are tenant-prefixed, so one school's crests stay its own. */
        schoolId={session.schoolId}
        hasHandWrittenHtml={Boolean(working?.trim())}
        /*
          Whether the card on file says something these blocks no longer do.

          The two editors write the same `html` column on purpose — the designer
          compiles into it, `/settings/report-card/<id>` types into it — so for a
          card nobody has hand-edited these agree and this is false. When it is
          true, the next Save here replaces somebody's markup, and the screen has
          to say so before it does rather than after.
        */
        htmlEditedByHand={diverged}
        /*
          Whether the hand edit is actually being CARRIED, or only detected.

          The round trip reads the markers `compileBlocks` stamps into the saved
          card — and every card compiled before that existed has none. For those,
          `blocksFromHtml` correctly hands back the saved blocks and the edit is
          still lost on the next save, so the screen must keep the old warning
          rather than promise a carry it cannot perform. One re-save from this
          screen stamps the markers and the promise becomes true.
        */
        htmlCarried={(blocks ?? []).some((block) => block.type === 'raw')}
        storedHtml={working ?? ''}
        startDirty={hasDraft}
        mergeFields={data.mergeFields}
        sampleValues={sampleMergeValues(session.school?.name ?? 'Your School')}
        sampleLines={sampleRowsFor('report_card') ?? []}
        previewSources={previewSources}
        canEdit={await canEditNow(session, 'admission_forms')}
      />
    </>
  );
}

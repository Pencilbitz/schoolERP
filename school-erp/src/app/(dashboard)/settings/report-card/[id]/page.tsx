import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { cardPreviewTargets } from '@/features/templates/card-preview-targets';
import { getTemplateForDesigner } from '@/features/templates/queries';
import { sampleMergeValues } from '@/features/templates/sample';
import { TemplateDesigner } from '@/features/templates/template-designer';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { VersionHistory } from '@/features/templates/version-history';

export const metadata: Metadata = { title: 'Edit report card' };

/**
 * Edit a report card — the same designer every other kind uses.
 *
 * ── Why this file exists ───────────────────────────────────────────────────
 * `TemplatesManager` links every card at `${basePath}/${id}`, which is how
 * all twelve galleries open a design. Six of them never had the route: this
 * gallery, and five others found beside it. Clicking Edit reached a 404, which
 * reads as the feature being broken rather than as one missing file — and it
 * stayed missing because a gallery renders perfectly well without its editor.
 *
 * ── Why the kind is checked ────────────────────────────────────────────────
 * `getTemplateForDesigner` fetches by id alone, so another kind's id typed into
 * this URL would open this designer over somebody else's document and save it
 * back under the wrong kind. Same guard, same reason, on every editor route.
 */
export default async function EditReportCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const [{ id }, { view }] = await Promise.all([params, searchParams]);
  const session = await requirePage('admission_forms');
  const data = await getTemplateForDesigner(id);

  if (!data || data.template.kind !== 'report_card') notFound();

  const editable = await canEditNow(session, 'admission_forms');

  /*
    Which real class-sections this card would print for. Read here rather than
    in the client so the picker is populated the moment the Preview tab is
    opened — and empty, silently, for a school that has not closed an
    assessment yet, which is the state a brand new card is designed in.
  */
  const previewTargets = await cardPreviewTargets(data.template.id);

  return (
    <>
      <PageHeader
        title="Edit Report Card"
        description={data.template.name}
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Report cards', href: '/settings/report-card' },
          { label: data.template.name },
        ]}
        actions={
          <div className="flex items-center gap-3">
            {/*
              The way out of HTML, offered where somebody meets the HTML.
              A school that opened this expecting a designer and found markup
              has no reason to guess that a block builder exists one URL away.
            */}
            <Link
              href={`/settings/report-card/${id}/design`}
              className="text-sm underline underline-offset-4"
            >
              Build it with blocks instead
            </Link>
            {data.versions.length > 0 && (
              <VersionHistory
                templateId={data.template.id}
                versions={data.versions}
                canEdit={editable}
              />
            )}
          </div>
        }
      />

      {data.template.design_blocks != null && (
        /* One line, not a paragraph — it is read once and then sits above the
           editor on every visit. Save publishes on report cards (one design,
           two editing methods), so the old "stays a private draft" sentence
           would now be wrong as well as long. */
        <p className="rounded-lg border border-info/40 bg-info-subtle/40 px-4 py-2 text-sm text-muted-foreground">
          <strong className="font-medium text-foreground">One design, two editors.</strong> Saving here changes the card that prints, and the block designer shows it at
          once. Recognised regions stay blocks. Your own markup is carried
          through, never redrawn.
        </p>
      )}

      <TemplateDesigner
        key={view === 'html' ? 'html' : 'design'}
        template={data.template}
        initialMode={view === 'html' ? 'source' : 'design'}
        mergeFields={data.mergeFields}
        sampleValues={sampleMergeValues(session.school?.name ?? 'Your School')}
        previewTargets={previewTargets}
        canEdit={editable}
      />
    </>
  );
}

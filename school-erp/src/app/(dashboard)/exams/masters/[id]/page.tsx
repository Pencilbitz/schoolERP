import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { GraduationCap, Info, SlidersHorizontal, Star } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { GradeScaleEditor, type BandDraft } from '@/features/exams/grade-scale-editor';
import { GradeScaleSettingsForm } from '@/features/exams/grade-scale-settings-form';
import { Crown, PanelHead, ScaleKindChip } from '@/features/exams/grading-ui';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { GradeScaleRow } from '@/types/database';

export const metadata: Metadata = { title: 'Grading scale' };

/**
 * One grading scale, and everything about it in one place.
 *
 * ── Why a scale has its own address ───────────────────────────────────────
 * Its bands used to be drawn on Settings › Examinations, under a row of links
 * that switched which scale the editor was pointed at — a screen whose title
 * said "Examinations" while its contents belonged to whichever scale had last
 * been clicked, sharing the page with the school's rank and pass rules. The
 * editor REPLACES the bands of the scale it is handed, so "which scale is this"
 * was the single most important fact on the page and it was stated by a query
 * string.
 *
 * It is a URL now. The scale is in the address bar, the name is the heading,
 * and the result rules — which are the school's, not this scale's — are on
 * their own page.
 */
export default async function GradingScalePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await requirePage('exams');
  const supabase = await createClient();

  const { data: scale } = await supabase
    .from('grade_scales')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  // RLS scopes the read to the school, so "not found" and "another tenant's
  // scale" arrive here as the same thing — which is what they should be.
  if (!scale) notFound();

  const [{ data: bands }, { data: maps }, { data: activities }] = await Promise.all([
    supabase
      .from('grade_bands')
      .select('grade, min_percent, max_percent, grade_point, remark, is_pass, description, color, sort_order')
      .eq('scale_id', id)
      // An ordinal scale has no percentage to order by, and its sequence is the
      // one the school typed — so `sort_order` leads and the range only breaks
      // ties within it (0192).
      .order('sort_order')
      .order('min_percent', { ascending: false, nullsFirst: false }),
    supabase.from('exam_subject_maps').select('id').eq('grade_scale_id', id),
    supabase.from('exam_activities').select('id').eq('grade_scale_id', id),
  ]);

  const usedBy = (maps ?? []).length + (activities ?? []).length;

  const initial: BandDraft[] = (bands ?? []).map((band) => ({
    grade: band.grade,
    min_percent: band.min_percent === null ? '' : String(band.min_percent),
    max_percent: band.max_percent === null ? '' : String(band.max_percent),
    grade_point: band.grade_point === null ? '' : String(band.grade_point),
    remark: band.remark ?? '',
    is_pass: band.is_pass,
    description: band.description ?? '',
    color: band.color ?? '',
  }));

  const editable = await canEditNow(session, 'exams');

  return (
    <>
      <PageHeader
        title={scale.name}
        description={
          scale.description ??
          'The letters this scale prints, and the marks each one covers.'
        }
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Grading scales', href: '/exams/masters' },
          { label: scale.name },
        ]}
        badge={
          <span className="flex flex-wrap items-center gap-2">
            <ScaleKindChip kind={scale.scale_kind} />
            {scale.is_default && (
              <Badge variant="secondary" className="gap-1">
                <Star className="size-3" aria-hidden />
                School default
              </Badge>
            )}
            {!scale.is_active && <Badge variant="outline">Retired</Badge>}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link href="/exams/masters">All scales</Link>
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:items-start">
        <div className="space-y-5 lg:order-1">
          <GradeScaleEditor
            key={scale.id}
            initial={initial}
            initialKind={scale.scale_kind}
            initialRounding={{
              mode: scale.round_mode ?? '',
              decimals: scale.round_decimals === null ? '' : String(scale.round_decimals),
            }}
            scaleId={scale.id}
            canEdit={editable}
          />

          <p className="flex items-start gap-2 rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <strong className="font-medium text-foreground">Rounding is this scale&rsquo;s</strong>{' '}
              (0573), because it decides which band a mark lands in — a scale cutting A1 at 91
              grades 90.6% differently depending on it. Everything else about how a result is
              judged — the pass mark, grace, whether a class is ranked at all — is the
              school&rsquo;s rule and lives under{' '}
              <Link href="/settings/exams" className="underline">
                Result rules
              </Link>
              , including the rounding this scale falls back to when it states none. The pass tick
              beside a band is only what the band is <em>called</em>.
            </span>
          </p>
        </div>

        <aside className="lg:order-2">
          <section className="panel">
            <Crown tone="sky" />
            <PanelHead
              tone="sky"
              icon={GraduationCap}
              title="Scale details"
              hint={
                usedBy === 0
                  ? 'Not named by any assessment yet.'
                  : `Named by ${usedBy === 1 ? 'one subject' : `${usedBy} subjects`} across the school's assessments.`
              }
            />
            <GradeScaleSettingsForm
              scale={scale as GradeScaleRow}
              usedBy={usedBy}
              canEdit={editable}
            />
          </section>

          <p className="mt-3 px-1 text-xs text-muted-foreground">
            <SlidersHorizontal className="mr-1 inline size-3" aria-hidden />
            Percentage or list is decided by the bands panel, because changing it rewrites every
            band inside the scale.
          </p>
        </aside>
      </div>
    </>
  );
}

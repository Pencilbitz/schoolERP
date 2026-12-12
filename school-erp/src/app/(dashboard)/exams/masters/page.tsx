import type { Metadata } from 'next';
import Link from 'next/link';

import { Plus, SlidersHorizontal } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { GradeScaleGallery, type ScaleCard } from '@/features/exams/grade-scale-gallery';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { GradeScaleKind } from '@/types/database';

export const metadata: Metadata = { title: 'Grading scales' };

/**
 * Every grading scale the school owns.
 *
 * ── Why this page holds only scales ───────────────────────────────────────
 * It was "Examination masters", and before 0126 it held terms and subjects
 * too — a second copy of both, so a subject could mean one thing on a
 * timetable and another on a report card. What is left is the one master the
 * examination module genuinely owns: nothing else in the product turns a
 * percentage into a letter.
 *
 * ── Why creating and editing are separate addresses ───────────────────────
 * A scale is its bands. Both jobs need the eight rows of ranges on screen at
 * once, which is a page and not a dialog — so this is a list and nothing else,
 * `new` draws the first draft, and `[id]` is where a scale is lived with.
 */
export default async function GradingScalesPage() {
  const session = await requirePage('exams');
  const supabase = await createClient();

  const [{ data: scales }, { data: bands }, { data: maps }, { data: activities }] =
    await Promise.all([
      supabase
        .from('grade_scales')
        .select('id, name, description, scale_kind, is_default, is_active, sort_order')
        .order('is_default', { ascending: false })
        .order('sort_order')
        .order('name'),
      supabase
        .from('grade_bands')
        .select('scale_id, grade, min_percent, max_percent, is_pass, color, sort_order')
        .order('sort_order')
        .order('min_percent', { ascending: false, nullsFirst: false }),
      // What a scale is used BY, so the card can say whether unpicking it is
      // safe: a subject names one, and so may a single column inside a subject.
      supabase.from('exam_subject_maps').select('grade_scale_id').not('grade_scale_id', 'is', null),
      supabase.from('exam_activities').select('grade_scale_id').not('grade_scale_id', 'is', null),
    ]);

  const usage: Record<string, number> = {};
  for (const row of [...(maps ?? []), ...(activities ?? [])]) {
    if (row.grade_scale_id) usage[row.grade_scale_id] = (usage[row.grade_scale_id] ?? 0) + 1;
  }

  const cards: ScaleCard[] = (scales ?? []).map((scale) => ({
    id: scale.id,
    name: scale.name,
    description: scale.description,
    kind: scale.scale_kind as GradeScaleKind,
    isDefault: scale.is_default,
    isActive: scale.is_active,
    usedBy: usage[scale.id] ?? 0,
    bands: (bands ?? [])
      .filter((band) => band.scale_id === scale.id)
      .map((band) => ({
        grade: band.grade,
        minPercent: band.min_percent,
        maxPercent: band.max_percent,
        isPass: band.is_pass,
        color: band.color,
      })),
  }));

  const editable = canEdit({ role: session.role, permissions: session.permissions }, 'exams');
  const unfinished = cards.filter((card) => card.bands.length === 0).length;
  const noDefault = cards.length > 0 && !cards.some((card) => card.isDefault);

  return (
    <>
      <PageHeader
        title="Grading scales"
        description="What a percentage is called on a report card. A school may keep several, such as a scholastic scale and a co-scholastic list, and every assessment chooses one."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Grading scales' }]}
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/settings/exams">
                <SlidersHorizontal className="size-4" aria-hidden />
                Result rules
              </Link>
            </Button>
            {editable && (
              <Button asChild>
                <Link href="/exams/masters/new">
                  <Plus className="size-4" aria-hidden />
                  New scale
                </Link>
              </Button>
            )}
          </>
        }
      />

      {(unfinished > 0 || noDefault) && (
        <div className="rounded-card border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          <p className="font-medium text-warning-strong">Something here grades nothing yet</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            {unfinished > 0 && (
              <li>
                {unfinished === 1
                  ? 'One scale has no bands drawn.'
                  : `${unfinished} scales have no bands drawn.`}{' '}
                Open it and draw them, or a report card on that scale prints a dash.
              </li>
            )}
            {noDefault && (
              <li>
                No scale is the school default, so a subject that names none falls back to nothing.
              </li>
            )}
          </ul>
        </div>
      )}

      <GradeScaleGallery scales={cards} canEdit={editable} />

      <p className="rounded-card border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
        Terms are created under{' '}
        <Link href="/settings/terms" className="underline">
          Terms
        </Link>{' '}
        and subjects under{' '}
        <Link href="/settings/subjects" className="underline">
          Subjects
        </Link>
        , then mapped to their classes in{' '}
        <Link href="/settings/class-subjects" className="underline">
          Class Subjects
        </Link>
        . An assessment examines those, so a subject means the same thing on a timetable, in an
        exam and on a report card. How a result is judged and ordered lives in{' '}
        <Link href="/settings/exams" className="underline">
          Result rules
        </Link>
        .
      </p>
    </>
  );
}

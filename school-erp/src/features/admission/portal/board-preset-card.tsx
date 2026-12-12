'use client';

import { Check, Loader2, Sparkles, Wand2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { presetFor } from '@/features/admission/portal/board-presets';
import { applyBoardPreset } from '@/features/admission/portal/preset-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * "Start from what our board asks for."
 *
 * ── The problem this solves ────────────────────────────────────────────────
 * A school opening the online form for the first time sees ten questions and a
 * button that adds an eleventh, and is expected to remember unaided that CBSE
 * wants an APAAR number, that the RTE quota needs a category on the form, and
 * that the transfer certificate is what will hold March up. They remember in
 * March.
 *
 * The school has already told us its board, on the profile. So the boards it
 * holds are offered here, and one press writes the questions that board's
 * paperwork actually turns on.
 *
 * ── Why it is a starting point and says so ─────────────────────────────────
 * What gets written is ordinary custom fields and an ordinary arrangement.
 * There is no "CBSE field" afterwards — only fields, editable on the same
 * screen as everything else, in the list directly below this card. That is the
 * whole design: the preset saves the remembering, not the deciding.
 *
 * Nothing is ever removed, and a school's own renames and ordering survive.
 * Pressing it twice is safe and idempotent, which is why the button does not
 * hide itself once it has been used.
 */
export function BoardPresetCard({ boards }: { boards: string[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);

  const offered = boards
    .map((board) => ({ board, preset: presetFor(board) }))
    .filter((entry): entry is { board: string; preset: NonNullable<ReturnType<typeof presetFor>> } =>
      Boolean(entry.preset),
    );

  if (offered.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        Set your board under <strong>Settings → School profile</strong> and this screen will offer
        the questions that board&rsquo;s admission paperwork asks for.
      </div>
    );
  }

  function apply(board: string) {
    setBusy(board);
    start(async () => {
      const result = await applyBoardPreset(board);
      setBusy(null);

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      const { fieldsAdded, fieldsUpdated, sectionsAdded } = result.data;
      toast.success(
        [
          fieldsAdded > 0 && `${fieldsAdded} question${fieldsAdded === 1 ? '' : 's'} added`,
          fieldsUpdated > 0 && `${fieldsUpdated} already there`,
          sectionsAdded > 0 && `${sectionsAdded} new section${sectionsAdded === 1 ? '' : 's'}`,
        ]
          .filter(Boolean)
          .join(' · ') || 'The form already had everything in this set.',
      );
      router.refresh();
    });
  }

  return (
    <section className="overflow-hidden rounded-lg border border-primary/25 bg-primary-subtle/30">
      <header className="flex items-start gap-3 border-b border-primary/20 px-4 py-3">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
          aria-hidden
        >
          <Sparkles className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold tracking-tight">Start from your board&rsquo;s set</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Adds the questions this board&rsquo;s admission paperwork turns on, in sections you can
            rename, reorder and move between the two steps. Nothing is removed, and everything it
            writes is editable below.
          </p>
        </div>
      </header>

      <ul className="divide-y divide-primary/15">
        {offered.map(({ board, preset }) => (
          <li key={board} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{preset.headline}</span>
                <Badge variant="secondary" className="shrink-0">
                  {preset.fields.length} questions
                </Badge>
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                {preset.blurb}
              </span>
            </span>

            <Button
              type="button"
              variant="outline"
              size="sm"
              className={cn('shrink-0 bg-card', busy === board && 'pointer-events-none')}
              disabled={pending}
              onClick={() => apply(board)}
            >
              {busy === board ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Wand2 className="size-4" aria-hidden />
              )}
              Apply
            </Button>
          </li>
        ))}
      </ul>

      <p className="flex items-center gap-2 border-t border-primary/20 px-4 py-2.5 text-xs text-muted-foreground">
        <Check className="size-3.5 shrink-0 text-success-strong" aria-hidden />
        Safe to press more than once. A question already on the form is left exactly as you set it.
      </p>
    </section>
  );
}

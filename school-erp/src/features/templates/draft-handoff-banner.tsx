'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { FileWarning, Loader2 } from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Button } from '@/components/ui/button';
import { discardTemplateDraft } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * The block designer, showing an unpublished HTML draft.
 *
 * ── Why this is a statement now, not a handoff ─────────────────────────────
 * The first cut announced the draft and asked for a click to load it — which
 * from the person's chair was still "the two editors are not syncing". The
 * canvas reads the draft directly now (see the design page), so this banner
 * only has to say what is being shown and what Save design will do with it:
 * compile the canvas — carried draft regions included — into the published
 * card, superseding the draft. Nothing publishes until that press; reading a
 * draft into an editing surface is what the HTML editor itself does.
 */
export function DraftHandoffBanner({ templateId }: { templateId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card border border-info/40 bg-info-subtle/40 px-4 py-3">
      <p className="flex min-w-60 flex-1 items-start gap-2 text-sm">
        <FileWarning className="mt-0.5 size-4 shrink-0 text-info-strong" aria-hidden />
        <span>
          <span className="font-medium">
            Showing the unpublished draft from the HTML editor.
          </span>{' '}
          <span className="text-muted-foreground">
            Families still receive the published card. Pressing{' '}
            <strong className="font-medium text-foreground">Save design</strong> publishes the
            canvas — these edits included — and the draft is folded in.
          </span>
        </span>
      </p>

      <span className="flex flex-wrap items-center gap-2">
        <ConfirmDialog
          trigger={
            <Button size="sm" variant="outline" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Discard the draft
            </Button>
          }
          title="Discard the unpublished draft?"
          description="The hand edits saved in the HTML editor go, and this canvas returns to the published card."
          confirmLabel="Discard draft"
          destructive
          onConfirm={async () => {
            start(async () => {
              const result = await discardTemplateDraft(templateId);
              if (toastResult(result, 'Draft discarded — showing the published card.')) {
                router.refresh();
              }
            });
          }}
        />

        <Button asChild size="sm" variant="ghost">
          <Link href={`/settings/report-card/${templateId}`}>Open the HTML editor</Link>
        </Button>
      </span>
    </div>
  );
}

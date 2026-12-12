'use client';

import { useRouter } from 'next/navigation';

import { Download, Paperclip, Trash2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { deleteTicketFile } from '@/features/helpdesk/actions';
import { fileSizeLabel } from '@/features/helpdesk/storage';
import type { TicketFile } from '@/features/helpdesk/queries';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatDateTime } from '@/lib/format';

/**
 * The files on a ticket — what is here, not how to add one.
 *
 * ── It used to have its own uploader, and that was the wrong shape ─────────
 * Attaching lived here while writing lived in the conversation above, so sending
 * a photograph WITH a reply was two gestures in two places — and the photograph
 * arrived detached from the sentence explaining it, often minutes later, in a
 * panel the other side had already scrolled past.
 *
 * `ThreadComposer` attaches now, beside the words. This panel is the index: what
 * is on the ticket, who put it there, and a way to take one off. A second
 * uploader would be a second answer to a question that now has one.
 */
export function TicketFiles({
  files,
  canDelete = false,
  /** Said in the empty state, which differs by who is reading it. */
  emptyHint = 'Attach one with a reply below.',
}: {
  files: TicketFile[];
  canDelete?: boolean;
  emptyHint?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const remove = (file: TicketFile) => {
    start(async () => {
      const result = await deleteTicketFile(file.id);
      handleActionResult(result, { successMessage: `${file.label} removed.` });
      if (result.ok) router.refresh();
    });
  };

  return (
    <section className="surface-card overflow-hidden">
      <header className="flex items-center gap-3 border-b border-border bg-gradient-to-br from-slate-50/90 to-transparent px-4 py-3 dark:from-slate-500/10">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700 dark:bg-slate-500/20 dark:text-slate-200"
          aria-hidden
        >
          <Paperclip className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold tracking-tight">Attachments</h2>
          <p className="text-xs text-muted-foreground">
            Everything sent with a reply, in one place.
          </p>
        </div>
      </header>

      <div className="space-y-3 p-4">
        {files.length === 0 ? (
          <p className="py-2 text-center text-sm text-muted-foreground">
            Nothing attached yet. {emptyHint}
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {files.map((file) => (
              <li key={file.id} className="flex items-center gap-3 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {file.label}
                    {file.internal && (
                      <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                        internal
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[fileSizeLabel(file.sizeBytes), file.uploadedByName, formatDateTime(file.createdAt)]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>

                {file.url ? (
                  <Button
                    asChild
                    size="sm"
                    variant="ghost"
                    className="size-8 p-0"
                    aria-label={`Download ${file.label}`}
                  >
                    {/* A new tab, not a navigation: leaving the ticket to fetch a
                        file loses the thread somebody was reading, and Back from a
                        rendered PDF does not always come back. */}
                    <a href={file.url} target="_blank" rel="noreferrer">
                      <Download className="size-4" aria-hidden />
                    </a>
                  </Button>
                ) : (
                  // A signed link is refused for a file this reader may not have —
                  // which is the policy working, so the row says so rather than
                  // rendering a link that would 400.
                  <span className="text-xs text-muted-foreground">Not available</span>
                )}

                {canDelete && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="size-8 p-0 text-destructive"
                    onClick={() => remove(file)}
                    disabled={pending}
                    aria-label={`Remove ${file.label}`}
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

      </div>
    </section>
  );
}

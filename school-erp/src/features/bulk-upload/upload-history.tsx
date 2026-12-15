import { Clock, Download, FileSpreadsheet } from '@/components/icon-set';

import { FORM_NOUNS, type BulkForm, type BulkRun } from '@/features/bulk-upload/types';
import { cn } from '@/lib/utils';

/**
 * What has been loaded into this school before, and by whom.
 *
 * ── Why it sits under the workbench and not behind a tab ───────────────────
 * The moment a person wants this is the moment before they press Import: "did
 * somebody already load Grade 6 last week?" A tab answers that question to the
 * people who think to click it, which is nobody in a hurry. Under the three
 * steps, at the bottom of the screen they are already on, it is where a scroll
 * finds it.
 *
 * ── Why the file is a plain link ───────────────────────────────────────────
 * It is a download, so it is an anchor to a GET — which means it works from the
 * browser's download manager, survives a right-click "save as", and needs no
 * JavaScript to have loaded. The route reads the run row first, so the object
 * path is never something a request can name.
 */
export function UploadHistory({ form, runs }: { form: BulkForm; runs: BulkRun[] }) {
  const noun = FORM_NOUNS[form];

  return (
    <section className="overflow-hidden border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-border/70 px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 gap-2.5">
          <span aria-hidden className="mt-[0.2rem] h-4 w-[3px] shrink-0 bg-gold" />
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-[0.9375rem] leading-snug font-semibold text-foreground">
              Previous uploads
            </h2>
            <p className="text-sm text-muted-foreground">
              Every import that wrote something, with the file exactly as it was uploaded.
            </p>
          </div>
        </div>
        {runs.length > 0 && (
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            {runs.length === 1 ? '1 import' : `${runs.length} imports`}
          </span>
        )}
      </header>

      {runs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center sm:px-5">
          <span className="flex size-11 items-center justify-center border border-border bg-surface text-muted-foreground">
            <Clock className="size-5" aria-hidden />
          </span>
          <p className="text-sm font-semibold text-foreground">No uploads yet</p>
          <p className="max-w-sm text-sm text-pretty text-muted-foreground">
            No {noun} has been loaded from a file yet. The first import will appear here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr className="text-left text-[0.78125rem]">
                <th className="h-11 px-4 font-semibold">When</th>
                <th className="h-11 px-4 font-semibold">Who</th>
                <th className="h-11 px-4 font-semibold">File</th>
                <th className="h-11 px-4 font-semibold">What happened</th>
                <th className="h-11 px-4 text-right font-semibold">Copy</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr
                  key={run.id}
                  className="border-b border-border/70 transition-colors last:border-b-0 hover:bg-surface"
                >
                  <td className="px-4 py-3 align-top whitespace-nowrap">
                    <span className="block text-foreground">{when(run.at)}</span>
                    {run.sessionName && (
                      <span className="block text-xs text-muted-foreground">
                        {run.sessionName}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="block truncate text-foreground">
                      {run.uploadedBy || 'Somebody who has since left'}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {run.mode === 'add' ? 'Added new records' : 'Updated existing records'}
                    </span>
                  </td>
                  <td className="max-w-[16rem] px-4 py-3 align-top">
                    <span className="flex items-start gap-1.5">
                      <FileSpreadsheet
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-foreground">{run.fileName}</span>
                        <span className="block text-xs text-muted-foreground">
                          {run.total.toLocaleString()} row{run.total === 1 ? '' : 's'}
                          {run.fileSize > 0 && ` · ${size(run.fileSize)}`}
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span className="flex flex-wrap gap-1.5">
                      {run.created > 0 && <Tag tone="success">{run.created} created</Tag>}
                      {run.updated > 0 && <Tag tone="info">{run.updated} updated</Tag>}
                      {run.skipped + run.failed > 0 && (
                        <Tag tone="danger">{run.skipped + run.failed} not written</Tag>
                      )}
                      {run.flagged > 0 && <Tag tone="warning">{run.flagged} flagged</Tag>}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right align-top whitespace-nowrap">
                    {run.hasFile ? (
                      <a
                        href={`/api/bulk-upload/archive?form=${run.form}&run=${run.id}`}
                        className="inline-flex min-h-8 items-center gap-1.5 border border-border bg-paper px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <Download className="size-3.5" aria-hidden />
                        Download
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not kept</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Tag({
  tone,
  children,
}: {
  tone: 'success' | 'info' | 'danger' | 'warning';
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        tone === 'success' && 'bg-success-subtle text-success-strong',
        tone === 'info' && 'bg-info-subtle text-info-strong',
        tone === 'danger' && 'bg-destructive-subtle text-destructive',
        tone === 'warning' && 'bg-warning-subtle text-warning-strong',
      )}
    >
      {children}
    </span>
  );
}

/**
 * The day and the time, in the reader's own locale.
 *
 * A server component renders this on the server, where the locale is the
 * server's — so it is pinned to `en-IN` rather than left to drift between what
 * the server printed and what the browser would have. One format, everywhere,
 * matching the rest of the product.
 */
function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

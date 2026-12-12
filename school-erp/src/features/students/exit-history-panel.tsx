import { History } from '@/components/icon-set';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDateTime } from '@/lib/format';
import type { ExitHistoryEntry } from '@/features/students/exit-history';

/**
 * What was done to this exit, and by whom.
 *
 * ── Why the summary is the whole entry ────────────────────────────────────
 * Each row was written with its sentence already composed — "Certificate
 * TC0007 cancelled — wrong leaving date entered. The child is back on the
 * roll; re-issuing will take a new number." Re-deriving that here from the
 * before/after pair would be a second opinion about what happened, kept in a
 * different file from the one that did it, and the two would drift the first
 * time either changed. The log is the record; this displays it.
 *
 * ── Why no icons per action ──────────────────────────────────────────────
 * A cancellation and a date correction are both `update` in the log's
 * vocabulary, so an icon keyed on the action would show the same mark for
 * both and imply a distinction the data does not carry. The sentence already
 * says which is which.
 */
export function ExitHistory({ entries }: { entries: ExitHistoryEntry[] }) {
  return (
    <Card className="mt-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="size-4 text-muted-foreground" aria-hidden />
          What has happened to this exit
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-0">
        {entries.map((entry, index) => (
          <div
            key={entry.id}
            className={`flex gap-3 py-3 ${index > 0 ? 'border-t border-border/60' : ''}`}
          >
            {/* The date first and in a fixed column, because a history is read
                down the left edge — "when did this happen" before "what". */}
            <span className="w-36 shrink-0 text-xs tabular-nums text-muted-foreground">
              {formatDateTime(entry.at)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm">{entry.summary ?? entry.action}</p>
              {entry.who && (
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {entry.who}
                  {entry.role ? ` · ${entry.role}` : ''}
                </p>
              )}
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

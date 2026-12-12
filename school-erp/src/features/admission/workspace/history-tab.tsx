'use client';

import {
  BadgeCheck,
  FileText,
  History,
  IndianRupee,
  PencilLine,
  Plus,
  Workflow,
  type AppIcon,
} from '@/components/icon-set';

import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/shared/states';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AdmissionHistoryRow } from '@/types/database';

const EVENT_STYLE: Record<string, { icon: AppIcon; tone: string; label: string }> = {
  created: { icon: Plus, tone: 'bg-primary-subtle text-primary-strong', label: 'Created' },
  updated: { icon: PencilLine, tone: 'bg-muted text-muted-foreground', label: 'Edited' },
  stage_changed: { icon: Workflow, tone: 'bg-info-subtle text-info-strong', label: 'Stage changed' },
  outcome_changed: { icon: Workflow, tone: 'bg-warning-subtle text-warning-strong', label: 'Outcome changed' },
  confirmed: { icon: BadgeCheck, tone: 'bg-success-subtle text-success-strong', label: 'Confirmed' },
  fee_collected: { icon: IndianRupee, tone: 'bg-success-subtle text-success-strong', label: 'Fee collected' },
  fee_deleted: { icon: IndianRupee, tone: 'bg-destructive-subtle text-destructive', label: 'Fee cancelled' },
  document_collected: { icon: FileText, tone: 'bg-success-subtle text-success-strong', label: 'Document collected' },
  document_uploaded: { icon: FileText, tone: 'bg-info-subtle text-info-strong', label: 'Document uploaded' },
  document_updated: { icon: FileText, tone: 'bg-muted text-muted-foreground', label: 'Document updated' },
};

/**
 * The append-only audit trail. Every entry is written by a database trigger, so
 * it reflects what actually happened rather than what the UI thinks happened.
 */
export function HistoryTab({
  history,
  actorNames,
}: {
  history: AdmissionHistoryRow[];
  actorNames: Record<string, string>;
}) {
  if (history.length === 0) {
    return (
      <EmptyState
        icon={History}
        title="No activity yet"
        description="Every change to this record is logged here automatically."
      />
    );
  }

  return (
    <Card>
      <CardContent className="p-0">
        <ol className="divide-y">
          {history.map((entry) => {
            const style = EVENT_STYLE[entry.event] ?? {
              icon: History,
              tone: 'bg-muted text-muted-foreground',
              label: entry.event,
            };
            const Icon = style.icon;

            return (
              <li key={entry.id} className="flex gap-3 px-4 py-3">
                <span
                  className={cn(
                    'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full',
                    style.tone,
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{entry.detail ?? style.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(entry.created_at)}
                    {entry.actor && ` · ${actorNames[entry.actor] ?? 'Unknown user'}`}
                  </p>

                  {entry.changes && Object.keys(entry.changes).length > 0 && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                        {Object.keys(entry.changes).length} field
                        {Object.keys(entry.changes).length === 1 ? '' : 's'} changed
                      </summary>
                      <dl className="mt-1.5 space-y-1 rounded-lg border bg-surface p-2 text-xs">
                        {Object.entries(entry.changes).map(([field, change]) => (
                          <div key={field} className="flex flex-wrap gap-x-2">
                            <dt className="font-medium">{field.replace(/_/g, ' ')}</dt>
                            <dd className="text-muted-foreground">
                              <span className="line-through">{stringify(change.old)}</span>
                              {' → '}
                              <span className="text-foreground">{stringify(change.new)}</span>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}

function stringify(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

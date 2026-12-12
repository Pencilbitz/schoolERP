import { formatDateTime } from '@/lib/format';
import type { InventoryTransferRow } from '@/types/database';

interface TimelineEvent {
  label: string;
  at: string;
  by: string | null;
}

/**
 * Reads the header's own `_at`/`_by` columns, oldest first, skipping any stage
 * the transfer never reached. No separate activity-log table: this document
 * only ever passes through seven stages, and each one already stamps who and
 * when directly on the row (0078) — a second table recording the same seven
 * facts would only be a second place for them to drift.
 */
export function TransferTimeline({
  transfer,
  actorNames,
}: {
  transfer: InventoryTransferRow;
  actorNames: Map<string, string>;
}) {
  const nameOf = (id: string | null) => (id ? (actorNames.get(id) ?? 'Someone') : null);

  const events: TimelineEvent[] = [
    { label: 'Created', at: transfer.created_at, by: nameOf(transfer.created_by) },
    transfer.submitted_at && { label: 'Submitted for approval', at: transfer.submitted_at, by: nameOf(transfer.submitted_by) },
    transfer.approved_at && { label: 'Approved', at: transfer.approved_at, by: nameOf(transfer.approved_by) },
    transfer.rejected_at && { label: 'Rejected', at: transfer.rejected_at, by: nameOf(transfer.rejected_by) },
    transfer.in_transit_at && { label: 'Marked in transit', at: transfer.in_transit_at, by: nameOf(transfer.in_transit_by) },
    transfer.completed_at && { label: 'Completed — inventory updated', at: transfer.completed_at, by: nameOf(transfer.completed_by) },
    transfer.cancelled_at && { label: 'Cancelled', at: transfer.cancelled_at, by: nameOf(transfer.cancelled_by) },
  ].filter((event): event is TimelineEvent => Boolean(event));

  events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  return (
    <ol className="space-y-4">
      {events.map((event, index) => (
        <li key={`${event.label}-${index}`} className="relative flex gap-3 pl-1">
          <div className="flex flex-col items-center">
            <span className="mt-1 size-2 shrink-0 rounded-full bg-primary" aria-hidden />
            {index < events.length - 1 && <span className="w-px flex-1 bg-border" aria-hidden />}
          </div>
          <div className="pb-4">
            <p className="text-sm font-medium text-foreground">{event.label}</p>
            <p className="text-xs text-muted-foreground">
              {formatDateTime(event.at)}
              {event.by && ` — ${event.by}`}
            </p>
            {event.label === 'Rejected' && transfer.rejection_reason && (
              <p className="pt-0.5 text-xs text-muted-foreground">“{transfer.rejection_reason}”</p>
            )}
            {event.label === 'Cancelled' && transfer.cancellation_reason && (
              <p className="pt-0.5 text-xs text-muted-foreground">“{transfer.cancellation_reason}”</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

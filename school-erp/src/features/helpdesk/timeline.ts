import {
  priorityLabel,
  raisedAsLabel,
  statusLabel,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';
import type { Json } from '@/types/database';

/**
 * A line of a ticket's trail, in English.
 *
 * The rows come from `ticket_activity_logs`, which only the 0547 triggers write —
 * so this file's job is purely to READ a stored `action` and its `changes` bag
 * and say what happened. It never decides anything.
 *
 * Statuses are resolved through the configured list so the history reads in
 * today's names; a status that has since been deleted falls back to a tidied-up
 * slug, which is the same fallback `statusLabel` gives everywhere else.
 */

export interface TicketTimelineEntry {
  id: string;
  action: string;
  changes: Json;
  actorName: string | null;
  createdAt: string;
}

export type TimelineTone = 'neutral' | 'progress' | 'good' | 'warn';

export interface TimelineLine {
  title: string;
  detail: string | null;
  tone: TimelineTone;
}

function bag(changes: Json): Record<string, unknown> {
  return changes && typeof changes === 'object' && !Array.isArray(changes)
    ? (changes as Record<string, unknown>)
    : {};
}

export function describeTicketEvent(
  entry: TicketTimelineEntry,
  statuses: readonly TicketStatusOption[] = [],
  /** Resolves an id in a `changes` bag to a name — the page already has the lists. */
  nameFor: (id: string) => string | null = () => null,
): TimelineLine {
  const data = bag(entry.changes);
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : null);
  const num = (key: string) => (typeof data[key] === 'number' ? (data[key] as number) : null);

  switch (entry.action) {
    case 'ticket.created': {
      const raisedAs = text('raised_as');
      const priority = text('priority');
      return {
        title: 'Ticket raised',
        detail: [raisedAs ? raisedAsLabel(raisedAs) : null, priority ? `${priorityLabel(priority)} priority` : null]
          .filter(Boolean)
          .join(' · ') || null,
        tone: 'neutral',
      };
    }

    case 'ticket.status_changed': {
      const from = text('from');
      const to = text('to');
      const target = statuses.find((s) => s.slug === to);
      return {
        title: 'Status changed',
        detail:
          from && to
            ? `${statusLabel(from, statuses)} → ${statusLabel(to, statuses)}`
            : to
              ? statusLabel(to, statuses)
              : null,
        tone: target?.isTerminal ? 'good' : 'progress',
      };
    }

    case 'ticket.progress_changed': {
      const from = num('from');
      const to = num('to');
      return {
        title: 'Progress updated',
        detail: to === null ? null : from === null ? `${to}%` : `${from}% → ${to}%`,
        tone: 'progress',
      };
    }

    case 'ticket.assigned': {
      const to = text('to');
      return {
        title: to ? 'Assigned' : 'Assignment cleared',
        // Falls back to "somebody" rather than printing a uuid: the id is in the
        // bag because the trigger had nothing else to hand, and a raw uuid in a
        // timeline is worse than an honest vagueness.
        detail: to ? (nameFor(to) ?? 'Somebody on the desk') : 'Back to the queue',
        tone: 'progress',
      };
    }

    case 'ticket.queue_changed': {
      const to = text('to');
      return {
        title: 'Moved to another queue',
        detail: to ? nameFor(to) : null,
        tone: 'progress',
      };
    }

    case 'ticket.priority_changed': {
      const from = text('from');
      const to = text('to');
      return {
        title: 'Priority changed',
        detail: from && to ? `${priorityLabel(from)} → ${priorityLabel(to)}` : null,
        tone: to === 'urgent' || to === 'high' ? 'warn' : 'progress',
      };
    }

    case 'ticket.claimed_by_reply': {
      const to = text('to');
      return {
        title: 'Picked up by answering it',
        // Said as a different event from "Reassigned", because it is: nobody
        // handed them this, they took it by replying.
        detail: to ? (nameFor(to) ?? 'The person who replied') : null,
        tone: 'progress',
      };
    }

    case 'ticket.reopened_by_reply':
      return {
        title: 'Reopened by the requester’s reply',
        detail: 'The desk was notified.',
        tone: 'warn',
      };

    case 'ticket.message_posted':
      return { title: 'Replied', detail: null, tone: 'neutral' };

    case 'ticket.note_added':
      return { title: 'Internal note added', detail: 'Not visible to the requester.', tone: 'neutral' };

    case 'ticket.attachment_added':
      return {
        title: 'File attached',
        detail: [text('label'), data.internal === true ? '(internal)' : null].filter(Boolean).join(' '),
        tone: 'neutral',
      };

    default: {
      // A line written by a future trigger still renders as something readable
      // rather than as a dotted key.
      const readable = entry.action.replace(/^ticket\./, '').replace(/[._]/g, ' ');
      return {
        title: readable.charAt(0).toUpperCase() + readable.slice(1),
        detail: null,
        tone: 'neutral',
      };
    }
  }
}

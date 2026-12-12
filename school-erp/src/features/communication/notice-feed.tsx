'use client';

import {
  CalendarClock,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Send,
  Trash2,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { editNotice } from '@/features/communication/actions';
import { NoticeReactions } from '@/features/communication/notice-reactions';
import { COMMUNICATION_AUDIENCE_LABELS } from '@/features/communication/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime, formatRelative } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { CommunicationRow } from '@/types/database';

/** Likes and views per published notice, by id (0651). */
export type FeedEngagement = Record<string, { views: number; likes: number; liked: boolean }>;

/** The school's calendar date for an instant — the clock the same-day rule uses. */
function schoolDay(at: string | Date): string {
  return new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** Two letters for the avatar: "Priya Nair" → "PN". */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function audienceOf(row: CommunicationRow): string {
  if (row.audience === 'class') {
    const where = [row.class_name, row.section].filter(Boolean).join(' ');
    return where ? `Class ${where}` : 'One class';
  }
  return COMMUNICATION_AUDIENCE_LABELS[row.audience] ?? 'Everyone';
}

/** Past this, a post shows its opening and "Show more". */
const PREVIEW_CHARS = 280;

/**
 * The staff Notices folder, as a feed — posts, newest first, the way a social
 * timeline reads, instead of a table of rows.
 *
 * ── Send history ───────────────────────────────────────────────────────────
 * "My posts" is everything this person has put up (and their drafts and
 * scheduled ones), which is the send history they asked for. "Everyone" is the
 * whole school's board, for whoever can see colleagues' notices.
 *
 * ── Edit and delete: the same day only ────────────────────────────────────
 * A notice that is up can be edited (title and body) and deleted by its author
 * on the school day it went up — 0653 enforces it in the database; the menu
 * here only offers what the database will allow. An administrator can still
 * delete any notice (0306's override, kept for notices whose author has left).
 * Drafts and scheduled notices keep the ordinary edit / put-up / delete.
 */
export function NoticeFeed({
  notices,
  senders,
  viewerId,
  seesEveryone,
  canEdit,
  canDeleteAny,
  engagement,
  sendingId,
  onEditDraft,
  onSend,
  onDelete,
}: {
  notices: CommunicationRow[];
  senders: Record<string, string>;
  viewerId: string;
  seesEveryone: boolean;
  canEdit: boolean;
  canDeleteAny: boolean;
  engagement: FeedEngagement;
  sendingId: string | null;
  onEditDraft: (row: CommunicationRow) => void;
  onSend: (row: CommunicationRow) => void;
  onDelete: (row: CommunicationRow) => void;
}) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  // Read once: the clock is not consulted during render.
  const [today] = useState(() => schoolDay(new Date()));
  const [editing, setEditing] = useState<CommunicationRow | null>(null);

  const shown = notices
    .filter((row) => scope === 'all' || row.created_by === viewerId)
    .sort((a, b) => {
      const at = (row: CommunicationRow) => row.sent_at ?? row.scheduled_for ?? row.created_at;
      return at(b).localeCompare(at(a));
    });

  const mineCount = notices.filter((row) => row.created_by === viewerId).length;

  return (
    <div className="space-y-4 bg-muted/20 p-4">
      {/* Whose posts. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-full border border-border bg-card p-0.5 text-sm">
          <button
            type="button"
            onClick={() => setScope('mine')}
            className={`rounded-full px-3.5 py-1.5 font-medium ${
              scope === 'mine' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
            }`}
          >
            My posts <span className="tabular-nums opacity-80">{mineCount}</span>
          </button>
          {seesEveryone && (
            <button
              type="button"
              onClick={() => setScope('all')}
              className={`rounded-full px-3.5 py-1.5 font-medium ${
                scope === 'all' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
              }`}
            >
              Everyone <span className="tabular-nums opacity-80">{notices.length}</span>
            </button>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          You can edit or delete your own notice on the day you put it up.
        </p>
      </div>

      {shown.length === 0 ? (
        <div className="mx-auto max-w-xl rounded-none border border-dashed border-border bg-card px-6 py-10 text-center">
          <p className="text-sm font-medium">
            {scope === 'mine' ? 'You have not put up a notice yet' : 'Nothing on the board'}
          </p>
          {canEdit && (
            <Button size="sm" className="mt-4" asChild>
              <Link href="/communication/compose">
                <Pencil className="size-4" aria-hidden />
                Put up a notice
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="mx-auto max-w-xl space-y-4">
          {shown.map((row) => (
            <FeedPost
              key={row.id}
              row={row}
              author={row.created_by ? (senders[row.created_by] ?? 'A colleague') : 'The school'}
              mine={row.created_by === viewerId}
              today={today}
              canEdit={canEdit}
              canDeleteAny={canDeleteAny}
              engagement={engagement[row.id]}
              sending={sendingId === row.id}
              onEditPost={() => setEditing(row)}
              onEditDraft={() => onEditDraft(row)}
              onSend={() => onSend(row)}
              onDelete={() => onDelete(row)}
            />
          ))}
        </div>
      )}

      <EditNoticeDialog notice={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function FeedPost({
  row,
  author,
  mine,
  today,
  canEdit,
  canDeleteAny,
  engagement,
  sending,
  onEditPost,
  onEditDraft,
  onSend,
  onDelete,
}: {
  row: CommunicationRow;
  author: string;
  mine: boolean;
  today: string;
  canEdit: boolean;
  canDeleteAny: boolean;
  engagement: FeedEngagement[string] | undefined;
  sending: boolean;
  onEditPost: () => void;
  onEditDraft: () => void;
  onSend: () => void;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const up = row.status === 'sent';
  const sameDay = up && row.sent_at !== null && schoolDay(row.sent_at) === today;

  // Only what the database will allow (0653 / 0306).
  const mayEditPost = up && mine && canEdit && sameDay;
  const mayDelete = canEdit && (canDeleteAny || (mine && (!up || sameDay)));
  const isDraft = row.status === 'draft';
  const mayEditDraft = isDraft && canEdit && (mine || canDeleteAny);
  const maySend = isDraft && canEdit && mine;

  const when = row.sent_at ?? row.scheduled_for ?? row.created_at;
  const long = row.body.length > PREVIEW_CHARS;
  const body = long && !expanded ? `${row.body.slice(0, PREVIEW_CHARS).trimEnd()}…` : row.body;

  const statusBadge = up
    ? null
    : row.status === 'draft' && row.scheduled_for
      ? { label: `Scheduled · ${formatDateTime(row.scheduled_for)}`, icon: CalendarClock }
      : row.status === 'draft'
        ? { label: 'Draft', icon: Pencil }
        : { label: row.status.charAt(0).toUpperCase() + row.status.slice(1), icon: null };

  return (
    <article className="overflow-hidden rounded-none border border-border bg-card shadow-[var(--card-shadow)]">
      {/* Who, when, and the post's menu. */}
      <header className="flex items-start gap-3 px-4 pt-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-sm font-semibold text-primary-strong">
          {initials(author)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm">
            <span className="font-semibold">{author}</span>
            {mine && <span className="text-muted-foreground">(you)</span>}
            <span className="text-muted-foreground">·</span>
            <time className="text-muted-foreground" dateTime={when} title={formatDateTime(when)}>
              {up ? formatRelative(when) : formatDateTime(when)}
            </time>
            {row.edited_at && <span className="text-muted-foreground">· Edited</span>}
          </p>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Users className="size-3" aria-hidden />
            {audienceOf(row)}
            {row.tag && <span>· #{row.tag}</span>}
          </p>
        </div>

        {(mayEditPost || mayEditDraft || maySend || mayDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8" aria-label="Post options">
                <MoreHorizontal className="size-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {mayEditPost && (
                <DropdownMenuItem onSelect={onEditPost}>
                  <Pencil className="size-4" aria-hidden />
                  Edit
                </DropdownMenuItem>
              )}
              {mayEditDraft && (
                <DropdownMenuItem onSelect={onEditDraft}>
                  <Pencil className="size-4" aria-hidden />
                  Edit draft
                </DropdownMenuItem>
              )}
              {maySend && (
                <DropdownMenuItem onSelect={onSend} disabled={sending}>
                  <Send className="size-4" aria-hidden />
                  Put it up now
                </DropdownMenuItem>
              )}
              {mayDelete && (
                <DropdownMenuItem onSelect={onDelete} className="text-destructive">
                  <Trash2 className="size-4" aria-hidden />
                  Delete
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>

      <div className="space-y-2.5 px-4 pt-3 pb-1">
        {statusBadge && (
          <Badge variant="secondary" className="gap-1">
            {statusBadge.icon && <statusBadge.icon className="size-3" aria-hidden />}
            {statusBadge.label}
          </Badge>
        )}
        <h3 className="text-base leading-snug font-semibold">
          <Link href={`/communication/message/campaign/${row.id}`} className="hover:underline">
            {row.title}
          </Link>
        </h3>
        <p className="text-sm whitespace-pre-wrap">
          {body}
          {long && (
            <>
              {' '}
              <button
                type="button"
                onClick={() => setExpanded(!expanded)}
                className="font-medium text-primary-strong hover:underline"
              >
                {expanded ? 'Show less' : 'Show more'}
              </button>
            </>
          )}
        </p>

        {row.attachments?.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {row.attachments.map((file) => (
              <Link
                key={file.path}
                href={`/communication/message/campaign/${row.id}`}
                className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs hover:border-primary/40"
              >
                <Paperclip className="size-3.5 text-muted-foreground" aria-hidden />
                <span className="max-w-[14rem] truncate">{file.name}</span>
              </Link>
            ))}
          </div>
        )}

        {mayEditPost && (
          <p className="text-[0.6875rem] text-muted-foreground">
            You can edit or delete this until midnight today.
          </p>
        )}
      </div>

      <div className="px-2 pb-2">
        {up && engagement ? (
          <NoticeReactions
            id={row.id}
            likes={engagement.likes}
            liked={engagement.liked}
            views={engagement.views}
            href={`/communication/message/campaign/${row.id}`}
          />
        ) : (
          <div className="border-t border-border" />
        )}
      </div>
    </article>
  );
}

/** Change the words of one's own notice, the same day. */
function EditNoticeDialog({
  notice,
  onClose,
}: {
  notice: CommunicationRow | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={notice !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {notice && <EditNoticeForm key={notice.id} notice={notice} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditNoticeForm({ notice, onClose }: { notice: CommunicationRow; onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState(notice.title);
  const [body, setBody] = useState(notice.body);
  const [pending, start] = useTransition();

  const save = () =>
    start(async () => {
      const result = await editNotice(notice.id, { title, body });
      if (toastResult(result, 'Notice updated') !== undefined) {
        onClose();
        router.refresh();
      }
    });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Edit notice</DialogTitle>
        <DialogDescription>
          Families see the change the next time they open it, marked as edited. No new
          notification is sent.
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="edit-notice-title">Title</Label>
          <Input
            id="edit-notice-title"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="edit-notice-body">Notice</Label>
          <Textarea
            id="edit-notice-body"
            rows={8}
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={pending}>
          Cancel
        </Button>
        <Button onClick={save} disabled={pending || !title.trim() || !body.trim()}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </>
  );
}

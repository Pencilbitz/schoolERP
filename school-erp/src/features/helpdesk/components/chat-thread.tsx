'use client';

import {
  Check,
  Download,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  Ticket,
} from '@/components/icon-set';
import { useEffect, useRef, type ReactNode } from 'react';

import { fileSizeLabel } from '@/features/helpdesk/storage';
import { cn } from '@/lib/utils';

/**
 * A ticket's conversation, drawn the way the phone app draws it (and the way
 * chat is drawn): the request as the opening bubble, each reply sided by who
 * wrote it, files inline where they were sent, and the composer pinned under
 * the scroll rather than at the bottom of a long page.
 *
 * Presentation only. Who may see what is decided by the queries that built
 * `items`; this never filters anything.
 */

export interface ChatFile {
  label: string;
  url: string | null;
  sizeBytes: number | null;
  mimeType?: string | null;
}

export interface ChatItem {
  id: string;
  kind: 'opening' | 'message' | 'file';
  /** Written by the person reading the page — drawn on the right. */
  mine: boolean;
  who: string | null;
  at: string;
  body?: string;
  /** For `opening`: the one line the ticket is about. */
  subject?: string;
  file?: ChatFile;
}

export function ChatThread({
  items,
  composer,
  empty,
  tone = 'primary',
  className,
}: {
  items: ChatItem[];
  composer?: ReactNode;
  /** Said under the opening bubble when nobody has replied yet. */
  empty?: string;
  /** Amber for the desk's internal notes, so the two can never be confused. */
  tone?: 'primary' | 'amber';
  className?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const sorted = [...items].sort((a, b) =>
    a.kind === 'opening' ? -1 : b.kind === 'opening' ? 1 : a.at.localeCompare(b.at),
  );
  const lastId = sorted.at(-1)?.id;

  // Open at the newest, and follow a new message in — the conversation hangs
  // from the bottom, as it does on the phone.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, sorted.length]);

  const replies = sorted.filter((item) => item.kind !== 'opening').length;

  return (
    <div className={cn('flex min-h-0 flex-col', className)}>
      <div
        ref={scroller}
        className={cn(
          'min-h-[280px] flex-1 overflow-y-auto px-3 py-4 sm:px-5',
          tone === 'amber'
            ? 'bg-amber-50/40 dark:bg-amber-500/5'
            : 'bg-gradient-to-b from-muted/30 to-transparent',
        )}
      >
        <ol className="space-y-1">
          {sorted.map((item, index) => {
            const prev = index > 0 ? sorted[index - 1] : null;
            const newDay = !prev || dayKey(prev.at) !== dayKey(item.at);
            // A run: the same side, the same person, within five minutes — only
            // the first wears the name and the avatar.
            const continues =
              !newDay &&
              prev !== null &&
              prev.kind !== 'opening' &&
              prev.mine === item.mine &&
              prev.who === item.who &&
              Date.parse(item.at) - Date.parse(prev.at) < 5 * 60_000;
            return (
              <li key={item.id}>
                {newDay && (
                  <div className="flex justify-center py-3">
                    <span
                      suppressHydrationWarning
                      className="rounded-full bg-muted px-3 py-0.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase"
                    >
                      {dayLabel(item.at)}
                    </span>
                  </div>
                )}
                <Bubble item={item} showWho={!continues} tone={tone} />
              </li>
            );
          })}
        </ol>

        {replies === 0 && empty && (
          <div className="flex justify-center pt-4">
            <span className="rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
              {empty}
            </span>
          </div>
        )}
      </div>

      {composer && <div className="border-t border-border bg-card px-3 py-3 sm:px-4">{composer}</div>}
    </div>
  );
}

function Bubble({
  item,
  showWho,
  tone,
}: {
  item: ChatItem;
  showWho: boolean;
  tone: 'primary' | 'amber';
}) {
  const mine = item.mine;
  const mineClass =
    tone === 'amber'
      ? 'bg-amber-500 text-white'
      : 'bg-gradient-to-br from-primary to-primary/85 text-primary-foreground';
  const faint = mine ? 'text-white/75' : 'text-muted-foreground';

  return (
    <div
      className={cn(
        'flex items-end gap-2',
        mine ? 'justify-end' : 'justify-start',
        showWho ? 'pt-2' : 'pt-0.5',
      )}
    >
      {!mine && (
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-500 text-[10px] font-bold text-white',
            !showWho && 'invisible',
          )}
          aria-hidden
        >
          {initials(item.who)}
        </span>
      )}

      <div
        className={cn(
          'min-w-0 max-w-[min(80%,34rem)] rounded-2xl px-3.5 pt-2 pb-1.5 shadow-sm',
          mine ? cn(mineClass, 'rounded-br-md') : 'rounded-bl-md border border-border bg-card',
        )}
      >
        {showWho && !mine && item.who && (
          <p className="mb-0.5 truncate text-xs font-bold text-primary-strong">{item.who}</p>
        )}

        {item.kind === 'opening' && (
          <p className={cn('mb-1 flex items-center gap-1 text-[11px] font-semibold', faint)}>
            <Ticket className="size-3" aria-hidden />
            Opened the ticket
          </p>
        )}

        {item.kind === 'file' && item.file ? (
          <FileBody file={item.file} mine={mine} />
        ) : (
          <div className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {item.subject && <p className="font-semibold">{item.subject}</p>}
            {item.subject && item.body && <div className="h-2" />}
            {item.body}
          </div>
        )}

        <p
          suppressHydrationWarning
          className={cn('mt-0.5 flex items-center justify-end gap-1 text-[10.5px]', faint)}
        >
          {clock(item.at)}
          {mine && <Check className="size-3" aria-hidden />}
        </p>
      </div>
    </div>
  );
}

function FileBody({ file, mine }: { file: ChatFile; mine: boolean }) {
  const faint = mine ? 'text-white/75' : 'text-muted-foreground';
  if (isImage(file) && file.url) {
    return (
      <a href={file.url} target="_blank" rel="noreferrer" className="block py-1">
        {/* A signed URL from storage: next/image would need its host allowed and
            would cache a link that expires. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={file.url}
          alt={file.label}
          className="max-h-60 w-60 max-w-full rounded-xl object-cover"
          loading="lazy"
        />
      </a>
    );
  }

  const card = (
    <span
      className={cn(
        'my-1 flex min-w-52 items-center gap-2.5 rounded-xl px-2.5 py-2',
        mine ? 'bg-white/15' : 'bg-muted/60',
      )}
    >
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-lg',
          mine ? 'bg-white/20 text-white' : 'bg-primary-subtle text-primary-subtle-foreground',
        )}
        aria-hidden
      >
        <FileKindIcon file={file} className="size-4.5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{file.label}</span>
        <span className={cn('block text-[11px]', faint)}>
          {file.url ? fileSizeLabel(file.sizeBytes) : 'Not available'}
        </span>
      </span>
      {file.url && <Download className={cn('size-4 shrink-0', faint)} aria-hidden />}
    </span>
  );

  return file.url ? (
    <a
      href={file.url}
      target="_blank"
      rel="noreferrer"
      className="block hover:opacity-90"
      aria-label={`Open ${file.label}`}
    >
      {card}
    </a>
  ) : (
    card
  );
}

/* ── small helpers ───────────────────────────────────────────────────────── */

function extOf(label: string) {
  const dot = label.lastIndexOf('.');
  return dot < 0 ? '' : label.slice(dot + 1).toLowerCase();
}

function isImage(file: ChatFile) {
  if (file.mimeType) return file.mimeType.startsWith('image/') && file.mimeType !== 'image/heic';
  return ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(extOf(file.label));
}

function FileKindIcon({ file, className }: { file: ChatFile; className?: string }) {
  const m = file.mimeType ?? '';
  const ext = extOf(file.label);
  if (m.startsWith('image/') || ['heic', 'heif'].includes(ext))
    return <ImageIcon className={className} />;
  if (m.startsWith('video/') || ['mp4', 'mov', 'webm'].includes(ext))
    return <Film className={className} />;
  if (m.startsWith('audio/') || ['mp3', 'm4a', 'aac', 'wav', 'ogg'].includes(ext))
    return <Music className={className} />;
  if (m.includes('sheet') || m.includes('excel') || ['csv', 'xls', 'xlsx'].includes(ext))
    return <FileSpreadsheet className={className} />;
  if (m.includes('zip') || ['zip', 'rar', '7z'].includes(ext))
    return <FileArchive className={className} />;
  return <FileText className={className} />;
}

function initials(name: string | null) {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return `${parts[0][0]}${parts.at(-1)![0]}`.toUpperCase();
}

function dayKey(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/** "Today", "Yesterday", the weekday this week, then the date — from the local clock. */
function dayLabel(iso: string) {
  const d = new Date(iso);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return d.toLocaleDateString('en-IN', { weekday: 'long' });
  return d.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  });
}

function clock(iso: string) {
  return new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}

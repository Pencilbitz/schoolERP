'use client';

import Link from 'next/link';

import { Megaphone, Paperclip } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { NoticeReactions } from '@/features/communication/notice-reactions';

import type { NoticeItem } from './notice-list';

/** "2.4 MB", "812 KB". A family deciding whether to tap this on mobile data. */
function sizeWords(bytes: number): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
}

/** Past this, the board shows the opening and a "Read more" into the post. */
const PREVIEW_CHARS = 320;


/**
 * One notice, drawn as a feed post: who posted it and when, the words, the
 * files, and the like / views bar underneath.
 *
 * `href` set → the board's card: the title opens the post, and a long body is
 * cut to its opening with "Read more". `href` absent → the post itself, in full.
 */
export function NoticePost({
  notice,
  when,
  href,
  fresh = false,
}: {
  notice: NoticeItem;
  /** "Sent 3 days ago · 5 Dec 2026 · Sent to all parents", built by the caller. */
  when: string;
  href?: string;
  /** Show the "New" badge — it was unread when this visit began. */
  fresh?: boolean;
}) {
  const long = notice.body.length > PREVIEW_CHARS;
  const clipped = href !== undefined && long;
  const body = clipped ? `${notice.body.slice(0, PREVIEW_CHARS).trimEnd()}…` : notice.body;

  return (
    <Card className="overflow-hidden">
      <CardContent className="space-y-3 pt-5">
        {/* Who and when, the way a feed post opens. */}
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary-strong">
            <Megaphone className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              School notice
              {fresh && <Badge variant="secondary">New</Badge>}
            </p>
            <p className="text-xs text-muted-foreground">{when}</p>
          </div>
        </div>

        <h3 className="text-base font-semibold leading-snug">
          {href ? (
            <Link href={href} className="hover:underline">
              {notice.title}
            </Link>
          ) : (
            notice.title
          )}
        </h3>

        <p className="text-sm whitespace-pre-wrap">
          {body}
          {clipped && (
            <>
              {' '}
              <Link href={href} className="font-medium text-primary-strong hover:underline">
                Read more
              </Link>
            </>
          )}
        </p>

        {/* The files. `target="_blank"` so a PDF opens beside the board, and
            `rel="noreferrer"` because the signed URL carries its own authority. */}
        {notice.attachments && notice.attachments.length > 0 && (
          <ul className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
            {notice.attachments.map((file) => {
              const size = sizeWords(file.size);
              return (
                <li key={file.url}>
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2 text-sm font-medium text-primary-strong hover:underline"
                  >
                    <Paperclip className="size-4 shrink-0" aria-hidden />
                    <span className="min-w-0 truncate">{file.name}</span>
                    {size && (
                      <span className="shrink-0 text-xs font-normal text-muted-foreground">
                        {size}
                      </span>
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        )}

        <NoticeReactions
          id={notice.id}
          likes={notice.likes}
          liked={notice.liked}
          views={notice.views}
          href={href}
        />
      </CardContent>
    </Card>
  );
}

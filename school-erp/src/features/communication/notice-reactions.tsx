'use client';

import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

import { Eye, Heart } from '@/components/icons';
import { toggleNoticeLike } from '@/features/communication/notice-actions';
import { useTransition } from '@/hooks/use-transition';

/** "1 view", "1.2k views". */
function countWords(n: number, one: string, many: string): string {
  const figure = n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n);
  return `${figure} ${n === 1 ? one : many}`;
}

/**
 * The bar under a post: a heart that likes and unlikes, and how many people
 * have seen it.
 *
 * Optimistic — the heart turns the moment it is pressed — and then settled to
 * the server's own count, which `toggleNoticeLike` returns. A refusal puts it
 * back and says so.
 */
export function NoticeReactions({
  id,
  likes: initialLikes,
  liked: initialLiked,
  views,
  href,
}: {
  id: string;
  likes: number;
  liked: boolean;
  views: number;
  href?: string;
}) {
  const [liked, setLiked] = useState(initialLiked);
  const [likes, setLikes] = useState(initialLikes);
  const [pending, start] = useTransition();

  const press = () => {
    const was = { liked, likes };
    setLiked(!liked);
    setLikes(Math.max(0, likes + (liked ? -1 : 1)));
    start(async () => {
      const result = await toggleNoticeLike(id);
      if (!result.ok) {
        setLiked(was.liked);
        setLikes(was.likes);
        toast.error('Could not save your like. Try again.');
        return;
      }
      setLiked(result.data.liked);
      setLikes(result.data.likes);
    });
  };

  return (
    <div className="flex items-center gap-1 border-t border-border pt-2 text-sm">
      <button
        type="button"
        onClick={press}
        disabled={pending}
        aria-pressed={liked}
        aria-label={liked ? 'Unlike this notice' : 'Like this notice'}
        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors hover:bg-muted ${
          liked ? 'text-destructive' : 'text-muted-foreground'
        }`}
      >
        <Heart className={`size-4 ${liked ? 'fill-current' : ''}`} aria-hidden />
        {likes > 0 ? countWords(likes, 'like', 'likes') : 'Like'}
      </button>

      <span
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-muted-foreground"
        title="People who have opened this notice"
      >
        <Eye className="size-4" aria-hidden />
        {countWords(views, 'view', 'views')}
      </span>

      {href && (
        <Link
          href={href}
          className="ml-auto rounded-md px-2.5 py-1.5 text-xs font-medium text-primary-strong hover:bg-muted"
        >
          Open
        </Link>
      )}
    </div>
  );
}

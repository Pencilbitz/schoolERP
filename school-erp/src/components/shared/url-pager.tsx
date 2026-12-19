'use client';

import { useId } from 'react';
import { ChevronLeft, ChevronRight } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Page controls for any server-paginated list.
 *
 * The page number lives in the URL for the same reason the filters do: acting
 * on a row navigates away and comes back, and somebody halfway down page 2 of a
 * class should return to page 2 of that class rather than the top of page 1.
 *
 * Started life inside the fee counter. Five screens use it now, which is one
 * more than a component should be borrowed across before it moves.
 */
export function UrlPager({
  page,
  size,
  total,
}: {
  page: number;
  size: number;
  total: number;
}) {
  const router = useRouter();
  const params = useSearchParams();
  /* Five screens borrow this, and a screen may show two of them, so the id
     tying the caption to the trigger has to be per-instance. */
  const sizeId = useId();

  const pages = Math.max(1, Math.ceil(total / size));
  const first = total === 0 ? 0 : (page - 1) * size + 1;
  const last = Math.min(page * size, total);

  function go(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(params.toString());
    mutate(next);
    router.push(`?${next.toString()}`);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 text-sm sm:justify-end">
      <div className="flex items-center gap-2 text-muted-foreground">
        {/* Caption and trigger are SIBLINGS tied by `htmlFor`, never a label
            wrapped round the control — see `Tickable` in `board-atoms`. */}
        <label htmlFor={sizeId} className="cursor-pointer">
          Rows<span className="max-sm:sr-only"> per page</span>
        </label>
        <Select
          value={String(size)}
          onValueChange={(value) =>
            go((next) => {
              next.set('size', value);
              // A larger page makes the current page number meaningless.
              next.delete('page');
            })
          }
        >
          <SelectTrigger id={sizeId} size="sm" className="w-20">
            {/* The size is passed in rather than read back off the selected
                item. Radix fills `SelectValue` when a `SelectItem` mounts, and
                the items are inside `SelectContent`, which stays unmounted
                until the select is opened — so the trigger renders blank on a
                page nobody has touched the pager on. */}
            <SelectValue>{size}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {[15, 25, 50, 100].map((option) => (
              <SelectItem key={option} value={String(option)}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <span className="tabular-nums text-muted-foreground">
        {first}–{last} of {total}
      </span>

      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          disabled={page <= 1}
          onClick={() => go((next) => next.set('page', String(page - 1)))}
        >
          <ChevronLeft className="size-4" aria-hidden />
          <span className="sr-only">Previous page</span>
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          disabled={page >= pages}
          onClick={() => go((next) => next.set('page', String(page + 1)))}
        >
          <ChevronRight className="size-4" aria-hidden />
          <span className="sr-only">Next page</span>
        </Button>
      </div>
    </div>
  );
}

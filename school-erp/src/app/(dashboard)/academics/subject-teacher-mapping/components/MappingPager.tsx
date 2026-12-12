'use client';

import { useId } from 'react';
import { ChevronLeft, ChevronRight } from '@/components/icons';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export const PAGE_SIZES = [25, 50, 100, 200];

/**
 * The footer of a list that is already wholly in the browser.
 *
 * Not `UrlPager`, which puts the page in the query string and costs a round
 * trip — these rows never left. Shared by the two tabs that paginate, because
 * the two hand-written footers they replace had already drifted: one offered
 * 20/50/100 and a page dropdown, the other offered nothing at all.
 */
export function MappingPager({
  page,
  pageSize,
  totalRows,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  totalRows: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  /* Both paginating tabs mount a footer, so the id tying the caption to the
     trigger has to be per-instance rather than a constant. */
  const sizeId = useId();

  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const first = totalRows === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, totalRows);

  return (
    <div className="flex flex-wrap items-center justify-end gap-4 border-t border-border px-4 py-3 text-sm">
      <div className="flex items-center gap-2 text-muted-foreground">
        {/* Caption and trigger are SIBLINGS tied by `htmlFor`, never a label
            wrapped round the control — see `Tickable` in `board-atoms`. */}
        <label htmlFor={sizeId} className="cursor-pointer">
          Rows per page
        </label>
        <Select value={String(pageSize)} onValueChange={(value) => onPageSize(Number(value))}>
          <SelectTrigger id={sizeId} size="sm" className="w-20">
            {/* The value is passed through rather than read off the selected item:
                Radix only fills `SelectValue` once a `SelectItem` has mounted, and
                they live inside `SelectContent`, unmounted until first opened. */}
            <SelectValue>{pageSize}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((size) => (
              <SelectItem key={size} value={String(size)}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <span className="tabular-nums text-muted-foreground">
        {first}–{last} of {totalRows}
      </span>

      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <Button
          variant="outline"
          size="icon-sm"
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

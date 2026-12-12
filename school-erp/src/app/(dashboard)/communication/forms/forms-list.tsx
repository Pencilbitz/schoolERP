'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  ClipboardCheck,
  ClipboardList,
  Download,
  FileSpreadsheet,
  Lock,
  MoreHorizontal,
  PenLine,
  Plus,
  Search,
  Trash2,
  Unlock,
  X,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ParentFormRow, ParentFormStatus } from '@/types/database';
import {
  closeParentForm,
  deleteParentForm,
  reopenParentForm,
} from '@/features/parent-forms/actions';

export interface FormListItem extends ParentFormRow {
  issued: number;
  submitted: number;
  drafted: number;
}

const STATUS_STYLE: Record<
  ParentFormStatus,
  { label: string; className: string; tile: string; icon: typeof ClipboardList }
> = {
  draft: {
    label: 'Draft',
    className: 'bg-muted text-muted-foreground',
    tile: 'bg-muted text-muted-foreground',
    icon: PenLine,
  },
  published: {
    label: 'Open',
    className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200',
    tile: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    icon: ClipboardList,
  },
  closed: {
    label: 'Closed',
    className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
    tile: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: ClipboardCheck,
  },
};

type Lens = 'all' | ParentFormStatus;
type Sort = 'newest' | 'closing' | 'waiting' | 'title';

const LENSES: readonly (readonly [Lens, string])[] = [
  ['all', 'All'],
  ['published', 'Open'],
  ['draft', 'Drafts'],
  ['closed', 'Closed'],
];

const SORTS: readonly (readonly [Sort, string])[] = [
  ['newest', 'Newest first'],
  ['closing', 'Closing soonest'],
  ['waiting', 'Most replies due'],
  ['title', 'Title A–Z'],
];

/** The sort, as a comparator. A form with no closing date sorts after every dated one. */
function compareBy(sort: Sort) {
  return (a: FormListItem, b: FormListItem): number => {
    switch (sort) {
      case 'closing':
        return (a.closes_on ?? '9999').localeCompare(b.closes_on ?? '9999');
      case 'waiting':
        return b.issued - b.submitted - (a.issued - a.submitted);
      case 'title':
        return a.title.localeCompare(b.title);
      default:
        return b.created_at.localeCompare(a.created_at);
    }
  };
}

/**
 * The list.
 *
 * Each row leads with the fraction that answers the only question the office
 * asks this screen — how many have replied — and that fraction is drawn as a
 * bar rather than left as two numbers to subtract. `312 / 400` requires
 * arithmetic; a bar three-quarters full does not.
 */
export function FormsList({
  forms,
  canEdit,
  canExport,
}: {
  forms: FormListItem[];
  canEdit: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmDelete, setConfirmDelete] = useState<FormListItem | null>(null);
  const [lens, setLens] = useState<Lens>('all');
  const [sort, setSort] = useState<Sort>('newest');
  const [query, setQuery] = useState('');

  /*
   * Filtered here rather than in the URL. A school has tens of forms, not
   * thousands, and the page already holds every one of them — a round trip per
   * keystroke would buy nothing but latency.
   */
  const needle = query.trim().toLowerCase();
  const searched = useMemo(
    () =>
      forms.filter(
        (form) =>
          !needle ||
          form.title.toLowerCase().includes(needle) ||
          (form.description ?? '').toLowerCase().includes(needle),
      ),
    [forms, needle],
  );
  const shown = useMemo(
    () => searched.filter((form) => lens === 'all' || form.status === lens).sort(compareBy(sort)),
    [searched, lens, sort],
  );
  const countFor = (key: Lens) =>
    key === 'all' ? searched.length : searched.filter((form) => form.status === key).length;

  function run(action: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        toast.success(success);
        router.refresh();
      } else {
        notifyActionFailure(result, { title: 'That did not work.' });
      }
    });
  }

  if (forms.length === 0) {
    return (
      <EmptyState
        icon={ClipboardList}
        title="No forms yet"
        description="Build a form to ask families a question — a consent slip, a transport declaration, or a request for a document. The replies are collected against each child."
        action={
          canEdit ? (
            <Button asChild>
              <Link href="/communication/forms/new">
                <Plus className="mr-2 size-4" />
                New form
              </Link>
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* ── Search, sort and New form: one row on a desk, stacked on a phone ── */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Search forms"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search forms by title or description"
            className="h-11 rounded-2xl bg-card pr-10 pl-10"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery('')}
              className="absolute top-1/2 right-3 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <Select value={sort} onValueChange={(value) => setSort(value as Sort)}>
            <SelectTrigger aria-label="Sort forms" className="h-11 min-w-0 flex-1 rounded-2xl bg-card sm:w-44 sm:flex-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {canEdit && (
            <Button asChild className="h-11 shrink-0 rounded-2xl">
              <Link href="/communication/forms/new">
                <Plus className="size-4" aria-hidden />
                New form
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* ── The segmented tabs, each with its count — the help desk's row ── */}
      <div className="grid grid-cols-4 gap-1 rounded-2xl bg-muted/60 p-1 sm:max-w-md" role="tablist">
        {LENSES.map(([key, label]) => {
          const active = lens === key;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setLens(key)}
              className={cn(
                'rounded-xl px-2 py-1.5 text-center transition-colors',
                active
                  ? 'border border-border bg-card text-primary-strong shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              <span className="block text-xs font-semibold">{label}</span>
              <span className="block text-[11px] tabular-nums">{countFor(key)}</span>
            </button>
          );
        })}
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed px-4 py-10 text-center">
          <p className="text-sm font-medium">Nothing matches</p>
          <p className="mt-1 text-xs text-muted-foreground">Try another word or another tab.</p>
          {(query || lens !== 'all') && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-3"
              onClick={() => {
                setQuery('');
                setLens('all');
              }}
            >
              Show every form
            </Button>
          )}
        </div>
      ) : (
      <div className="grid gap-3 xl:grid-cols-2">
        {shown.map((form) => {
          const style = STATUS_STYLE[form.status];
          const Tile = style.icon;
          const pct = form.issued > 0 ? Math.round((form.submitted / form.issued) * 100) : 0;
          const href =
            form.status === 'draft'
              ? `/communication/forms/${form.id}`
              : `/communication/forms/${form.id}/responses`;

          return (
            <Card key={form.id} className="min-w-0 overflow-hidden py-0 transition-colors hover:bg-accent/30">
              <CardContent className="flex items-start gap-3 p-4">
                <span
                  className={cn('flex size-11 shrink-0 items-center justify-center rounded-2xl', style.tile)}
                  aria-hidden
                >
                  <Tile className="size-5" />
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <Link
                      href={href}
                      className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere] hover:underline"
                    >
                      {form.title}
                    </Link>
                    <Badge className={cn('shrink-0 border-0', style.className)}>{style.label}</Badge>
                  </div>

                  {form.description && (
                    <p className="mt-0.5 line-clamp-1 text-sm text-muted-foreground">{form.description}</p>
                  )}

                  <p className="mt-1 text-xs text-muted-foreground">
                    {[
                      form.published_at ? `Issued ${formatDate(form.published_at)}` : 'Not issued yet',
                      form.closes_on ? `Closes ${formatDate(form.closes_on)}` : null,
                      form.drafted > 0 ? `${form.drafted} started, not sent` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>

                  {form.status !== 'draft' && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <div
                        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted sm:max-w-64"
                        role="img"
                        aria-label={`${form.submitted} of ${form.issued} replied`}
                      >
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {form.submitted} / {form.issued} replied
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {form.status !== 'draft' && (
                    <Button variant="outline" size="sm" asChild className="hidden rounded-xl sm:inline-flex">
                      <Link href={`/communication/forms/${form.id}/responses`}>Responses</Link>
                    </Button>
                  )}

                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label="More actions">
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {form.status !== 'draft' && (
                        <DropdownMenuItem asChild className="sm:hidden">
                          <Link href={`/communication/forms/${form.id}/responses`}>Responses</Link>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem asChild>
                        <Link href={`/communication/forms/${form.id}`}>
                          {form.status === 'draft' ? 'Edit form' : 'View form'}
                        </Link>
                      </DropdownMenuItem>
                      {canExport && form.status !== 'draft' && (
                        <>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem asChild>
                            <a href={`/api/parent-forms/${form.id}/export`}>
                              <FileSpreadsheet className="mr-2 size-4" />
                              Download Excel
                            </a>
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <a href={`/api/parent-forms/${form.id}/files`}>
                              <Download className="mr-2 size-4" />
                              Download all files
                            </a>
                          </DropdownMenuItem>
                        </>
                      )}

                      {canEdit && (
                        <>
                          <DropdownMenuSeparator />
                          {form.status === 'published' && (
                            <DropdownMenuItem
                              disabled={pending}
                              onSelect={() =>
                                run(() => closeParentForm(form.id), 'Form closed.')
                              }
                            >
                              <Lock className="mr-2 size-4" />
                              Close it
                            </DropdownMenuItem>
                          )}
                          {form.status === 'closed' && (
                            <DropdownMenuItem
                              disabled={pending}
                              onSelect={() =>
                                run(() => reopenParentForm(form.id), 'Form re-opened.')
                              }
                            >
                              <Unlock className="mr-2 size-4" />
                              Re-open it
                            </DropdownMenuItem>
                          )}
                          {form.status === 'draft' && (
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setConfirmDelete(form)}
                            >
                              <Trash2 className="mr-2 size-4" />
                              Delete
                            </DropdownMenuItem>
                          )}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
      )}

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title="Delete this form?"
        description={`“${confirmDelete?.title ?? ''}” has not gone out to anybody, so nothing is lost. This cannot be undone.`}
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          const target = confirmDelete;
          setConfirmDelete(null);
          if (target) run(() => deleteParentForm(target.id), 'Form deleted.');
        }}
      />
    </div>
  );
}

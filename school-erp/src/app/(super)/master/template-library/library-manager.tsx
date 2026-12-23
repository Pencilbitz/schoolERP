'use client';

import { Loader2, Pencil, Plus, Trash2, Users } from '@/components/icon-set';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { EditorHandle } from '@/features/templates/ckeditor-surface';
import { allTokensIn, pageSheet } from '@/features/templates/merge';
import { TemplateSidePanel } from '@/features/templates/template-side-panel';
import { TemplateThumb } from '@/features/templates/template-thumb';
import { paletteFor } from '@/features/templates/variables';
import {
  deleteLibraryTemplate,
  saveLibraryTemplate,
} from '@/features/platform/template-library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { PageSize, TemplateKind, TemplateLibraryRow } from '@/types/database';
import { PAGE_SIZES } from '@/features/templates/schema';

/** What each kind is called on a card, in the words the school-side galleries use. */
const KIND_LABELS: Record<TemplateKind, string> = {
  admission: 'Admission form',
  admission_receipt: 'Admission fee receipt',
  letter: 'Student letter',
  receipt: 'Fee receipt',
  fee_paid_certificate: 'Fee paid certificate',
  fee_due_certificate: 'Fee due certificate',
  fee_challan: 'Fee challan',
  fee_cancellation_note: 'Cancellation note',
  fee_refund_voucher: 'Refund voucher',
  fee_wallet_receipt: 'Wallet deposit receipt',
  transfer_certificate: 'Transfer certificate',
  id_card: 'Identity card',
  report_card: 'Report card',
  staff_letter: 'Staff letter',
  staff_id_card: 'Staff identity card',
};

const KINDS = Object.keys(KIND_LABELS) as TemplateKind[];
/* The page sizes come from `@/features/templates/schema` — 0353's landscape
   ones included. The library is where a starter comes from, and a starter that
   could not be landscape would mean no school ever met them. */

/**
 * CKEditor reaches for `window` and `document` while its modules evaluate, so it
 * cannot be server-rendered. `ssr: false` keeps it out of the server bundle
 * entirely rather than merely deferring it.
 *
 * Loaded on demand for the same reason `features/templates/template-designer.tsx`
 * does it: the editor is ~1.1MB of client JS and this screen renders a GRID of
 * templates first — the surface is only reached once one of them is opened for
 * editing. Imported statically, that megabyte was downloaded by everyone who
 * merely looked at the library.
 */
const CkeditorSurface = dynamic(
  () => import('@/features/templates/ckeditor-surface').then((m) => m.CkeditorSurface),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[26rem] items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" /> Loading the editor…
      </div>
    ),
  },
);

interface Draft {
  id?: string;
  kind: TemplateKind;
  name: string;
  description: string;
  page_size: PageSize;
  html: string;
  is_active: boolean;
  sort_order: number;
}

const BLANK: Draft = {
  kind: 'receipt',
  name: '',
  description: '',
  page_size: 'A4',
  html: '',
  is_active: true,
  sort_order: 0,
};

export function LibraryManager({
  templates,
  adoptions,
  canCreate,
  canEdit,
  canDelete,
}: {
  templates: TemplateLibraryRow[];
  /** Library id → how many schools have taken a copy. */
  adoptions: Record<string, number>;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const [filter, setFilter] = useState<TemplateKind | 'all'>('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirming, setConfirming] = useState<TemplateLibraryRow | null>(null);

  const shown = useMemo(
    () => (filter === 'all' ? templates : templates.filter((row) => row.kind === filter)),
    [templates, filter],
  );

  // Only the kinds that actually have designs, so the filter is not a list of
  // twelve tabs eleven of which are empty.
  const present = useMemo(() => {
    const seen = new Set(templates.map((row) => row.kind));
    return KINDS.filter((kind) => seen.has(kind));
  }, [templates]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs className="min-w-0 max-w-full" value={filter} onValueChange={(next) => setFilter(next as TemplateKind | 'all')}>
          <TabsList variant="line" className="max-w-full justify-start overflow-x-auto">
            <TabsTrigger value="all">All ({templates.length})</TabsTrigger>
            {present.map((kind) => (
              <TabsTrigger key={kind} value={kind}>
                {KIND_LABELS[kind]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>

        {canCreate && (
          <Button onClick={() => setDraft({ ...BLANK })}>
            <Plus className="size-4" aria-hidden />
            New design
          </Button>
        )}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          title="No designs in the library"
          description="Add one and every school will be able to preview it and take a copy into their own gallery."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 xl:grid-cols-4">
          {shown.map((row) => (
            <li key={row.id} className="flex flex-col overflow-hidden rounded-xl border bg-card">
              {/* The design itself, at a fifth of the size — see TemplateThumb
                  for why this is a live render rather than a stored picture. */}
              <TemplateThumb
                kind={row.kind}
                html={row.html}
                pageSize={row.page_size}
                schoolName="Greenwood International School"
                className="h-44 w-full rounded-none border-0 border-b"
              />

              <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {row.name}
                    {!row.is_active && <Badge variant="secondary">Draft</Badge>}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {KIND_LABELS[row.kind]} · {row.page_size}
                  </p>
                  {row.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
                      {row.description}
                    </p>
                  )}
                </div>

                <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                  <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                    <Users className="size-3.5" aria-hidden />
                    {adoptions[row.id] ?? 0} school{(adoptions[row.id] ?? 0) === 1 ? '' : 's'}
                  </span>
                  <span className="flex items-center gap-1">
                    {canEdit && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setDraft({
                            id: row.id,
                            kind: row.kind,
                            name: row.name,
                            description: row.description ?? '',
                            page_size: row.page_size,
                            html: row.html,
                            is_active: row.is_active,
                            sort_order: row.sort_order,
                          })
                        }
                      >
                        <Pencil className="size-4" aria-hidden />
                        Edit
                      </Button>
                    )}
                    {canDelete && (
                      <Button variant="ghost" size="icon-sm" onClick={() => setConfirming(row)}>
                        <Trash2 className="size-4 text-destructive" aria-hidden />
                        <span className="sr-only">Remove {row.name}</span>
                      </Button>
                    )}
                  </span>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draft && <DesignDialog draft={draft} onClose={() => setDraft(null)} />}

      {confirming && (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setConfirming(null)}
          title={`Remove “${confirming.name}” from the library?`}
          // Said plainly, because the opposite is what an operator fears.
          description="Schools that already took a copy keep it and continue printing it. This only stops new copies being made."
          confirmLabel="Remove"
          destructive
          onConfirm={async () => {
            const result = await deleteLibraryTemplate({ id: confirming.id });
            if (result.ok) toast.success('Removed from the library.');
            else notifyActionFailure(result, { title: 'That could not be removed.' });
            setConfirming(null);
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The design, and the six facts about it.
 *
 * The editor is the SAME CKEditor surface the school-side designer uses, not a
 * console-only copy of it: a design written here has to behave identically when
 * a school opens its copy, and two editors with two toolbars is how that stops
 * being true.
 */
function DesignDialog({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState<Draft>(draft);
  const editor = useRef<EditorHandle>(null);

  /* What this kind of document can print, and what the draft already uses —
     the same two questions the school-side panel answers. */
  const fields = paletteFor(values.kind, []);
  const used = allTokensIn(values.html);
  const sheet = pageSheet(values.page_size);

  function save() {
    startTransition(async () => {
      const result = await saveLibraryTemplate({
        ...values,
        html: editor.current?.getData() ?? values.html,
      });
      if (!result.ok) {
        notifyActionFailure(result, { title: 'That design could not be saved.' });
        return;
      }
      toastResult(result, 'Saved.');
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{values.id ? 'Edit design' : 'New library design'}</DialogTitle>
          <DialogDescription>
            Every school sees this once it is published, and takes its own copy to edit.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="lib-name">Name</Label>
            <Input
              id="lib-name"
              value={values.name}
              disabled={pending}
              placeholder="Fee Receipt — Classic"
              onChange={(event) => setValues({ ...values, name: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="lib-kind">Which gallery it appears in</Label>
            <select
              id="lib-kind"
              value={values.kind}
              disabled={pending}
              onChange={(event) =>
                setValues({ ...values, kind: event.target.value as TemplateKind })
              }
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="lib-desc">One line about it</Label>
            <Input
              id="lib-desc"
              value={values.description}
              disabled={pending}
              placeholder="A plain receipt with the school crest and a signature line."
              onChange={(event) => setValues({ ...values, description: event.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="lib-size">Page size</Label>
            <select
              id="lib-size"
              value={values.page_size}
              disabled={pending}
              onChange={(event) =>
                setValues({ ...values, page_size: event.target.value as PageSize })
              }
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <div className="flex w-full items-start gap-3 rounded-lg border p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Published</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {values.is_active
                    ? 'Every school can see and copy it.'
                    : 'Hidden from schools. Still editable here.'}
                </p>
              </div>
              <Switch
                checked={values.is_active}
                disabled={pending}
                onCheckedChange={(next) => setValues({ ...values, is_active: next })}
                aria-label="Published"
              />
            </div>
          </div>
        </div>

        {/*
          The editor and its panel, laid out exactly as the school-side designer
          lays them out — the page on paper of the size this design declares, the
          vocabulary beside it.

          The panel is new here. A platform designer writing the starter that
          every school copies had no list of what a design can print and no way
          to insert a block: they typed `{{student_name}}` from memory, and a
          token spelt wrong in the library is a token spelt wrong in every school
          that adopts it.
        */}
        <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,17rem)]', pending && 'opacity-60')}>
          <div className="template-body min-w-0 overflow-hidden rounded-lg border">
            <CkeditorSurface
              initialData={values.html}
              disabled={pending}
              paper={sheet}
              height="26rem"
              ref={editor}
            />
          </div>

          <TemplateSidePanel
            fields={fields}
            used={used}
            canEdit={!pending}
            onInsertToken={(token) => editor.current?.insertToken(token)}
            onInsertHtml={(html) => editor.current?.insertHtml(html)}
            className="max-h-[32rem]"
          >
            <p className="rounded-md border border-border bg-muted/40 p-2 text-[11px] text-muted-foreground">
              A school&rsquo;s own merge fields are its own list, so only the engine&rsquo;s
              row tokens are shown here. Anything a school has defined works
              in a starter too. It is filled in when the copy is printed.
            </p>
          </TemplateSidePanel>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || values.name.trim().length < 2}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save design
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { Archive, ExternalLink, Plus, RotateCcw, SquarePen } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { DataTable } from '@/components/shared/data-table';
import {
  archiveLibraryDigitalResource,
  createLibraryDigitalResource,
  libraryDigitalResourceLink,
  restoreLibraryDigitalResource,
  updateLibraryDigitalResource,
} from '@/features/library/actions';
import {
  LIBRARY_DIGITAL_AUDIENCE_LABELS,
  LIBRARY_DIGITAL_AUDIENCES,
  LIBRARY_DIGITAL_RESOURCE_TYPE_LABELS,
  LIBRARY_DIGITAL_RESOURCE_TYPES,
} from '@/features/library/schema';
import { useTransition } from '@/hooks/use-transition';
import { classChoices, type ClassYearRow } from '@/lib/class-choices';
import { toastResult } from '@/lib/forms';
import { uploadLibraryDigitalFile } from '@/lib/supabase/storage';
import type { LibraryDigitalResourceRow } from '@/types/database';

type Option = { id: string; title?: string; name?: string };

interface FormState {
  title: string;
  description: string;
  resource_type: (typeof LIBRARY_DIGITAL_RESOURCE_TYPES)[number];
  book_id: string;
  source: 'file' | 'link';
  external_url: string;
  access_scope: 'all' | 'class';
  class_ids: string[];
  audience: (typeof LIBRARY_DIGITAL_AUDIENCES)[number];
  published: boolean;
}

const NONE = '__none__';

function emptyForm(): FormState {
  return {
    title: '',
    description: '',
    resource_type: 'pdf',
    book_id: NONE,
    source: 'file',
    external_url: '',
    access_scope: 'all',
    class_ids: [],
    audience: 'all',
    published: true,
  };
}

function fromRow(row: LibraryDigitalResourceRow): FormState {
  return {
    title: row.title,
    description: row.description ?? '',
    resource_type: row.resource_type,
    book_id: row.book_id ?? NONE,
    source: row.external_url ? 'link' : 'file',
    external_url: row.external_url ?? '',
    access_scope: row.access_scope,
    class_ids: row.class_ids ?? [],
    audience: row.audience,
    published: row.published,
  };
}

export function DigitalManager({
  resources,
  books,
  classes,
  years,
  yearId,
  schoolId,
  canEdit,
}: {
  resources: LibraryDigitalResourceRow[];
  books: Option[];
  /** Every year's: a resource may be shared with a class from any of them. */
  classes: ClassYearRow[];
  years: { id: string; name: string }[];
  yearId: string | null;
  schoolId: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LibraryDigitalResourceRow | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  // Another year's class is named with its year, because sharing with it does
  // not reach this year's children.
  const classNameById = useMemo(
    () =>
      new Map(
        classChoices(classes, { yearId, years, keep: classes.map((c) => c.id) }).map((c) => [
          c.id,
          c.name,
        ]),
      ),
    [classes, years, yearId],
  );
  const offeredClasses = classChoices(classes, { yearId, years, keep: editing?.class_ids });

  function openNew() {
    setEditing(null);
    setForm(emptyForm());
    setFile(null);
    setOpen(true);
  }

  function openEdit(row: LibraryDigitalResourceRow) {
    setEditing(row);
    setForm(fromRow(row));
    setFile(null);
    setOpen(true);
  }

  function toggleClass(id: string) {
    setForm((f) => ({
      ...f,
      class_ids: f.class_ids.includes(id)
        ? f.class_ids.filter((x) => x !== id)
        : [...f.class_ids, id],
    }));
  }

  async function submit() {
    setBusy(true);
    try {
      let filePath = editing?.file_path ?? null;
      let fileName = editing?.file_name ?? null;
      let fileSize: number | null = editing?.file_size ?? null;
      let mimeType = editing?.mime_type ?? null;

      if (form.source === 'file' && file) {
        const uploaded = await uploadLibraryDigitalFile(schoolId, file);
        if (uploaded.error || !uploaded.path) {
          toastResult({ ok: false, error: uploaded.error ?? 'Upload failed.' });
          return;
        }
        filePath = uploaded.path;
        fileName = file.name;
        fileSize = file.size;
        mimeType = file.type || null;
      }

      if (form.source === 'link') {
        filePath = null;
        fileName = null;
        fileSize = null;
        mimeType = null;
      }

      const payload = {
        title: form.title,
        description: form.description,
        resource_type: form.resource_type,
        book_id: form.book_id === NONE ? null : form.book_id,
        file_path: form.source === 'file' ? filePath : null,
        file_name: form.source === 'file' ? fileName : null,
        file_size: form.source === 'file' ? fileSize : null,
        mime_type: form.source === 'file' ? mimeType : null,
        external_url: form.source === 'link' ? form.external_url : null,
        access_scope: form.access_scope,
        class_ids: form.access_scope === 'class' ? form.class_ids : [],
        audience: form.audience,
        published: form.published,
      };

      const result = editing
        ? await updateLibraryDigitalResource(editing.id, payload)
        : await createLibraryDigitalResource(payload);

      if (toastResult(result, editing ? 'Resource updated.' : 'Resource added.') !== undefined) {
        setOpen(false);
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  function openResource(id: string) {
    startTransition(async () => {
      const result = await libraryDigitalResourceLink(id);
      const data = toastResult(result);
      if (data?.url) window.open(data.url, '_blank', 'noopener');
    });
  }

  function setArchived(row: LibraryDigitalResourceRow) {
    startTransition(async () => {
      const result = row.archived_at
        ? await restoreLibraryDigitalResource(row.id)
        : await archiveLibraryDigitalResource(row.id);
      toastResult(result, row.archived_at ? 'Resource restored.' : 'Resource archived.');
      if (result.ok) router.refresh();
    });
  }

  const columns = useMemo<ColumnDef<LibraryDigitalResourceRow, unknown>[]>(
    () => [
      {
        accessorKey: 'title',
        header: 'Resource',
        meta: 'Resource',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">{row.original.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.external_url ?? row.original.file_name ?? '—'}
            </p>
          </div>
        ),
      },
      {
        id: 'type',
        header: 'Type',
        meta: 'Type',
        enableSorting: false,
        cell: ({ row }) => (
          <Badge variant="outline">
            {LIBRARY_DIGITAL_RESOURCE_TYPE_LABELS[row.original.resource_type]}
          </Badge>
        ),
      },
      {
        id: 'access',
        header: 'Shared with',
        meta: 'Shared with',
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          if (r.access_scope === 'all') return <span className="text-sm">Whole school</span>;
          const names = r.class_ids.map((id) => classNameById.get(id) ?? '?');
          return (
            <span className="text-sm text-muted-foreground">
              {names.slice(0, 3).join(', ')}
              {names.length > 3 ? ` +${names.length - 3}` : ''}
            </span>
          );
        },
      },
      {
        id: 'audience',
        header: 'Audience',
        meta: 'Audience',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="text-sm">{LIBRARY_DIGITAL_AUDIENCE_LABELS[row.original.audience]}</span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => {
          const r = row.original;
          if (r.archived_at) return <Badge variant="outline">Archived</Badge>;
          return (
            <Badge variant={r.published ? 'success' : 'secondary'}>
              {r.published ? 'Published' : 'Hidden'}
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => openResource(row.original.id)}
            >
              <ExternalLink className="size-3.5" aria-hidden />
              Open
            </Button>
            {canEdit && (
              <>
                <Button size="sm" variant="ghost" onClick={() => openEdit(row.original)}>
                  <SquarePen className="size-3.5" aria-hidden />
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => setArchived(row.original)}
                >
                  {row.original.archived_at ? (
                    <RotateCcw className="size-3.5" aria-hidden />
                  ) : (
                    <Archive className="size-3.5" aria-hidden />
                  )}
                  {row.original.archived_at ? 'Restore' : 'Archive'}
                </Button>
              </>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pending, canEdit, classNameById],
  );

  return (
    <>
      <DataTable
        columns={columns}
        data={resources}
        getRowId={(row) => row.id}
        searchPlaceholder="Search resources…"
        emptyTitle="No digital resources yet"
        emptyDescription="Add an e-book, a PDF, a video or a link for families to open from the portal."
        toolbar={() =>
          canEdit ? (
            <Button size="sm" onClick={openNew}>
              <Plus className="size-4" aria-hidden />
              New resource
            </Button>
          ) : null
        }
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit resource' : 'New digital resource'}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="dr-title">Title</Label>
              <Input
                id="dr-title"
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="dr-desc">Description</Label>
              <Textarea
                id="dr-desc"
                rows={2}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select
                  value={form.resource_type}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, resource_type: v as FormState['resource_type'] }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LIBRARY_DIGITAL_RESOURCE_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {LIBRARY_DIGITAL_RESOURCE_TYPE_LABELS[t]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Linked book (optional)</Label>
                <Select
                  value={form.book_id}
                  onValueChange={(v) => setForm((f) => ({ ...f, book_id: v }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>None</SelectItem>
                    {books.map((b) => (
                      <SelectItem key={b.id} value={b.id}>
                        {b.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Source</Label>
              <RadioGroup
                className="flex gap-4"
                value={form.source}
                onValueChange={(v) => setForm((f) => ({ ...f, source: v as 'file' | 'link' }))}
              >
                {/* The radio is a SIBLING of its wording, not wrapped by it.
                    Radix renders a RadioGroupItem as a <button>, a button is a
                    labelable element, and a <label> forwards activation to the
                    control it wraps — so the two re-fire at each other until
                    the tab stops answering. */}
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="file" id="dr-source-file" />
                  <Label htmlFor="dr-source-file" className="cursor-pointer font-normal">
                    Upload a file
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="link" id="dr-source-link" />
                  <Label htmlFor="dr-source-link" className="cursor-pointer font-normal">
                    External link
                  </Label>
                </div>
              </RadioGroup>
            </div>

            {form.source === 'file' ? (
              <div className="space-y-1.5">
                <Label htmlFor="dr-file">File</Label>
                <Input
                  id="dr-file"
                  type="file"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
                {editing?.file_name && !file && (
                  <p className="text-xs text-muted-foreground">
                    Current: {editing.file_name} — choose a file to replace it.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="dr-url">URL</Label>
                <Input
                  id="dr-url"
                  type="url"
                  placeholder="https://…"
                  value={form.external_url}
                  onChange={(e) => setForm((f) => ({ ...f, external_url: e.target.value }))}
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Shared with</Label>
              <RadioGroup
                className="flex gap-4"
                value={form.access_scope}
                onValueChange={(v) =>
                  setForm((f) => ({ ...f, access_scope: v as 'all' | 'class' }))
                }
              >
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="all" id="dr-scope-all" />
                  <Label htmlFor="dr-scope-all" className="cursor-pointer font-normal">
                    Whole school
                  </Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="class" id="dr-scope-class" />
                  <Label htmlFor="dr-scope-class" className="cursor-pointer font-normal">
                    Chosen classes
                  </Label>
                </div>
              </RadioGroup>
            </div>

            {form.access_scope === 'class' && (
              <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto rounded-md border p-2">
                {offeredClasses.length === 0 && (
                  <p className="col-span-2 text-xs text-muted-foreground">No classes found.</p>
                )}
                {offeredClasses.map((c) => (
                  <div key={c.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`dr-class-${c.id}`}
                      checked={form.class_ids.includes(c.id)}
                      onCheckedChange={() => toggleClass(c.id)}
                    />
                    <Label
                      htmlFor={`dr-class-${c.id}`}
                      className="min-w-0 flex-1 cursor-pointer font-normal"
                    >
                      {c.name}
                    </Label>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Audience</Label>
                <Select
                  value={form.audience}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, audience: v as FormState['audience'] }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LIBRARY_DIGITAL_AUDIENCES.map((a) => (
                      <SelectItem key={a} value={a}>
                        {LIBRARY_DIGITAL_AUDIENCE_LABELS[a]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-end gap-2 pb-1.5">
                <Switch
                  id="dr-pub"
                  checked={form.published}
                  onCheckedChange={(v) => setForm((f) => ({ ...f, published: v }))}
                />
                <Label htmlFor="dr-pub" className="font-normal">
                  Published
                </Label>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={busy}>
              {busy ? 'Saving…' : editing ? 'Save changes' : 'Add resource'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

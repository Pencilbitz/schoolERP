'use client';

import { useState } from 'react';

import { Trash2, Upload } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  LIBRARY_BOOK_ATTACHMENT_KIND_LABELS,
  LIBRARY_BOOK_ATTACHMENT_KINDS,
} from '@/features/library/schema';
import { toastResult } from '@/lib/forms';
import { uploadLibraryCoverFile } from '@/lib/supabase/storage';
import type { LibraryBookAttachment, LibraryBookAttachmentKind } from '@/types/database';

/**
 * Cover images and documents for a book (brief §5.13) — uploads to the private
 * `library-covers` bucket, keeps `{kind, path, name, size, type}` on the form.
 */
export function BookAttachments({
  schoolId,
  value,
  disabled,
  onChange,
}: {
  schoolId: string;
  value: LibraryBookAttachment[];
  disabled: boolean;
  onChange: (next: LibraryBookAttachment[]) => void;
}) {
  const [kind, setKind] = useState<LibraryBookAttachmentKind>('cover_front');
  const [busy, setBusy] = useState(false);

  async function onFile(file: File | null) {
    if (!file) return;
    setBusy(true);
    try {
      const uploaded = await uploadLibraryCoverFile(schoolId, file);
      if (uploaded.error || !uploaded.path) {
        toastResult({ ok: false, error: uploaded.error ?? 'Upload failed.' });
        return;
      }
      onChange([
        ...value,
        {
          kind,
          path: uploaded.path,
          name: file.name,
          size: file.size,
          type: file.type || null,
        },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {value.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {value.map((att, index) => (
            <li key={att.path} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{att.name}</p>
                <p className="text-xs text-muted-foreground">
                  {LIBRARY_BOOK_ATTACHMENT_KIND_LABELS[att.kind]}
                </p>
              </div>
              {!disabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-destructive"
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                  aria-label="Remove attachment"
                >
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!disabled && (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Type</Label>
            <Select value={kind} onValueChange={(v) => setKind(v as LibraryBookAttachmentKind)}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LIBRARY_BOOK_ATTACHMENT_KINDS.map((k) => (
                  <SelectItem key={k} value={k}>
                    {LIBRARY_BOOK_ATTACHMENT_KIND_LABELS[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button asChild variant="outline" size="sm" disabled={busy}>
            <label className="cursor-pointer">
              <Upload className="size-4" aria-hidden />
              {busy ? 'Uploading…' : 'Add file'}
              <input
                type="file"
                className="sr-only"
                accept="image/png,image/jpeg,image/webp,application/pdf,.doc,.docx"
                disabled={busy}
                onChange={(e) => {
                  void onFile(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
            </label>
          </Button>
        </div>
      )}
    </div>
  );
}

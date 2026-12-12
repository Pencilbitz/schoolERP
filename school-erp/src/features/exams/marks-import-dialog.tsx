'use client';

import { Loader2, Upload } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';

interface Preview {
  ready: number;
  issues: number;
  unknown: number;
  messages: { row: number; message: string }[];
  preview: { student: string; cells: { activity: string; value: string | number }[] }[];
}

/**
 * §4.2 — download a template, fill it in, upload, check, import.
 *
 * ── Why the file is sent again at every step ──────────────────────────────
 * Validate and commit each re-read and re-judge the same workbook on the
 * server. Nothing this component believes about which rows were valid is sent
 * anywhere: it holds the File and posts it again. That removes the entire class
 * of "the preview said 40 rows but 41 were written", and means editing the file
 * and pressing Import behaves the way anyone would expect.
 */
export function MarksImportDialog({
  subjectMapId,
  sectionId,
  disabled,
}: {
  subjectMapId: string;
  sectionId: string | null;
  disabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'template' | 'validate' | 'errors' | 'commit' | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const url = (action: string) => {
    const params = new URLSearchParams({ map: subjectMapId });
    if (sectionId) params.set('section', sectionId);
    return `/api/exams/marks/${action}?${params.toString()}`;
  };

  async function download(action: 'template' | 'errors') {
    setBusy(action);
    try {
      const body = new FormData();
      if (action === 'errors' && file) body.append('file', file);

      const response = await fetch(url(action), { method: 'POST', body });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({ error: 'That did not work.' }));
        notifyActionFailure(detail, { title: 'That did not work.' });
        return;
      }
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download =
        action === 'template' ? 'marks-template.xlsx' : 'marks-with-errors.xlsx';
      link.click();
      URL.revokeObjectURL(href);
    } finally {
      setBusy(null);
    }
  }

  async function post(action: 'validate' | 'commit') {
    if (!file) return;
    setBusy(action);
    try {
      const body = new FormData();
      body.append('file', file);
      const response = await fetch(url(action), { method: 'POST', body });
      const detail = await response.json().catch(() => null);

      if (!response.ok) {
        toast.error(detail?.error ?? 'That file could not be imported.');
        return;
      }

      if (action === 'validate') {
        setPreview(detail as Preview);
        return;
      }

      toast.success(
        `${detail.saved} mark(s) imported` +
          (detail.skipped ? `, ${detail.skipped} row problem(s) skipped` : ''),
      );
      setOpen(false);
      setFile(null);
      setPreview(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setFile(null);
          setPreview(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled}>
          <Upload className="mr-1.5 size-4" aria-hidden />
          Bulk import
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import marks from a spreadsheet</DialogTitle>
          <DialogDescription>
            The template comes pre-filled with this roll and one column per activity. Type a mark,
            or AB, or EX. Re-uploading a corrected file updates the marks rather than adding a
            second set.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => download('template')}
            >
              {busy === 'template' && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              1. Download template
            </Button>

            <input
              ref={input}
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={busy !== null}
              onClick={() => input.current?.click()}
            >
              2. Choose file
            </Button>
            {file && <span className="text-sm text-muted-foreground">{file.name}</span>}

            <Button
              size="sm"
              disabled={busy !== null || !file}
              onClick={() => post('validate')}
            >
              {busy === 'validate' && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              3. Check it
            </Button>
          </div>

          {preview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3 text-sm">
                <span>
                  <strong className="tabular-nums">{preview.ready}</strong> row(s) ready
                </span>
                {preview.issues > 0 && (
                  <span className="text-destructive">
                    <strong className="tabular-nums">{preview.issues}</strong> problem(s) — those
                    rows will be skipped
                  </span>
                )}
                {preview.issues > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                    onClick={() => download('errors')}
                  >
                    {busy === 'errors' && <Loader2 className="mr-1.5 size-4 animate-spin" />}
                    Download the file with the problems marked
                  </Button>
                )}
              </div>

              {preview.messages.length > 0 && (
                <ul className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-destructive/40 bg-destructive-subtle/40 p-3 text-sm">
                  {preview.messages.map((issue) => (
                    <li key={`${issue.row}-${issue.message}`}>
                      Row {issue.row}: {issue.message}
                    </li>
                  ))}
                </ul>
              )}

              {preview.preview.length > 0 && (
                <div className="max-h-56 overflow-auto rounded-md border border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/60 text-left">
                      <tr>
                        <th className="px-3 py-2 font-medium">Student</th>
                        {preview.preview[0].cells.map((cell) => (
                          <th key={cell.activity} className="px-3 py-2 text-right font-medium">
                            {cell.activity}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {preview.preview.map((row) => (
                        <tr key={row.student} className="border-t border-border">
                          <td className="px-3 py-1.5">{row.student}</td>
                          {row.cells.map((cell) => (
                            <td
                              key={cell.activity}
                              className="px-3 py-1.5 text-right tabular-nums"
                            >
                              {cell.value}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            disabled={busy !== null || !file || !preview || preview.ready === 0}
            onClick={() => post('commit')}
          >
            {busy === 'commit' && <Loader2 className="mr-1.5 size-4 animate-spin" />}
            4. Import {preview ? `${preview.ready} row(s)` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

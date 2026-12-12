'use client';

import {
  ClipboardList,
  FilePlus2,
  FileUp,
  GraduationCap,
  Loader2,
  Paperclip,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DOCUMENT_STATUS_LABELS } from '@/features/admission/constants';
import { removeStudentDocument, saveStudentDocument } from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { StoredFileLink } from '@/lib/storage/stored-file-link';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import type { DocumentChecklistKind, DocumentStatus, StudentDocumentRow } from '@/types/database';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ACCEPTED = '.pdf,.png,.jpg,.jpeg,.webp';

export interface ChecklistEntry {
  id: string;
  name: string;
  isRequired: boolean;
  /** Which of the two masters this line came from. See 0253. */
  kind: DocumentChecklistKind;
}

/** How each of the three groups introduces itself. */
const GROUPS: {
  key: DocumentChecklistKind | 'other';
  title: string;
  blurb: string;
  icon: AppIcon;
}[] = [
  {
    key: 'admission',
    title: 'Admission documents',
    blurb: 'What the family handed over before the seat was confirmed.',
    icon: ClipboardList,
  },
  {
    key: 'student',
    title: 'Student documents',
    blurb: 'What this file is expected to contain now the child is enrolled.',
    icon: GraduationCap,
  },
  {
    key: 'other',
    title: 'Also on file',
    blurb: 'Attached against this child alone, on neither checklist.',
    icon: Paperclip,
  },
];

/**
 * The child's paperwork.
 *
 * ── Three lists, said out loud ─────────────────────────────────────────────
 * This screen used to merge everything into one table on the argument that "a
 * clerk looking at a file wants to know what is there and what is missing, and
 * which of two tables a row came from is this code's problem, not theirs".
 *
 * That was wrong in the one way it mattered. A clerk chasing a missing
 * document has to know WHO to ask and under what pretext: a birth certificate
 * absent since admission is a conversation with the family about a promise they
 * made at the counter, and a bus pass undertaking absent is a form to hand out
 * on Monday. Merged, every gap read the same, and the merge also meant a school
 * could only add a line to a child's file by adding it to the admission
 * checklist — where it then flagged every applicant as missing a document
 * nobody had asked them for.
 *
 * So: the admission checklist (Settings → Admission documents), the student
 * checklist (Settings → Student documents, added by 0253), and anything filed
 * against this child that neither anticipated — a court order, a medical
 * exemption, or a document collected under a checklist line since retired.
 *
 * ── Why the missing ones are listed at all ─────────────────────────────────
 * A file that shows only what was collected cannot answer the question a
 * school is actually audited on. "Birth certificate — pending" is the whole
 * point of the screen.
 */
export function StudentDocumentsPanel({
  studentId,
  schoolId,
  checklist,
  documents,
  canEdit,
}: {
  studentId: string;
  schoolId: string;
  checklist: ChecklistEntry[];
  documents: StudentDocumentRow[];
  canEdit: boolean;
}) {
  const byName = useMemo(() => new Map(documents.map((row) => [row.name, row])), [documents]);

  /**
   * Checklist lines first, in the school's own order, then whatever else is on
   * file. An extra document is appended rather than sorted in, so the list a
   * school configured keeps the shape it configured.
   */
  const groups = useMemo(() => {
    const listed = checklist.map((entry) => ({
      key: entry.id,
      kind: entry.kind as DocumentChecklistKind | 'other',
      name: entry.name,
      required: entry.isRequired,
      // Only an ADMISSION line has an id this column can hold: `document_id`
      // is a foreign key onto `admission_documents`, and 0253 deliberately did
      // not add a second one. Student lines are matched by name, which is exact
      // because no name may appear on both lists.
      documentId: entry.kind === 'admission' ? entry.id : '',
      record: byName.get(entry.name) ?? null,
    }));

    const named = new Set(checklist.map((entry) => entry.name));
    const extra = documents
      .filter((row) => !named.has(row.name))
      .map((row) => ({
        key: row.id,
        kind: 'other' as const,
        name: row.name,
        required: false,
        documentId: row.document_id ?? '',
        record: row,
      }));

    const all = [...listed, ...extra];
    return GROUPS.map((group) => ({
      ...group,
      rows: all.filter((row) => row.kind === group.key),
    })).filter((group) => group.rows.length > 0);
  }, [byName, checklist, documents]);

  const rows = groups.flatMap((group) => group.rows);
  const collected = rows.filter((row) => row.record?.status === 'collected').length;
  const outstanding = rows.filter(
    (row) => row.required && row.record?.status !== 'collected',
  ).length;

  if (rows.length === 0) {
    return (
      <div className="space-y-4">
        {canEdit && <AddDocumentDialog studentId={studentId} />}
        <EmptyState
          icon={Paperclip}
          title="Nothing on file"
          description="Set up what this school collects under Settings, then Student documents, or Settings, then Admission documents for what applicants submit. A one-off document can be attached here instead."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant="secondary">
          {collected} of {rows.length} collected
        </Badge>
        {outstanding > 0 && (
          <Badge variant="destructive">{outstanding} required outstanding</Badge>
        )}
        <div className="ml-auto">{canEdit && <AddDocumentDialog studentId={studentId} />}</div>
      </div>

      {groups.map((group) => {
        const groupOutstanding = group.rows.filter(
          (row) => row.required && row.record?.status !== 'collected',
        ).length;

        return (
          <Card key={group.key}>
            <CardContent className="p-0">
              {/* The heading carries the group's own outstanding count. A
                  clerk works one of these lists at a time, and the figure at
                  the top of the screen cannot tell them which one to work. */}
              <div className="flex flex-wrap items-center gap-2.5 border-b px-4 py-3">
                <span
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-md ring-1',
                    groupOutstanding > 0
                      ? 'bg-warning-subtle text-warning-strong ring-warning/30'
                      : 'bg-muted text-muted-foreground ring-border',
                  )}
                  aria-hidden
                >
                  <group.icon className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="font-medium leading-none">{group.title}</p>
                  <p className="mt-1 truncate text-xs text-muted-foreground">{group.blurb}</p>
                </div>
                {groupOutstanding > 0 && (
                  <Badge variant="destructive" className="ml-auto shrink-0">
                    {groupOutstanding} outstanding
                  </Badge>
                )}
              </div>

              <ul className="divide-y">
                {group.rows.map((row) => (
                  <DocumentRow
                    key={row.key}
                    studentId={studentId}
                    schoolId={schoolId}
                    name={row.name}
                    required={row.required}
                    documentId={row.documentId}
                    record={row.record}
                    canEdit={canEdit}
                  />
                ))}
              </ul>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

function DocumentRow({
  studentId,
  schoolId,
  name,
  required,
  documentId,
  record,
  canEdit,
}: {
  studentId: string;
  schoolId: string;
  name: string;
  required: boolean;
  documentId: string;
  record: StudentDocumentRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const status: DocumentStatus = record?.status ?? 'pending';

  // An expiry that has passed is the one thing on this row somebody has to act
  // on, so it is said in words rather than left as a date to compare by eye.
  const expired =
    record?.expires_on != null && record.expires_on < new Date().toISOString().slice(0, 10);

  async function save(next: DocumentStatus, fileUrl?: string | null) {
    setBusy(true);
    try {
      const done = toastResult(
        await saveStudentDocument({
          student_id: studentId,
          document_id: documentId || '',
          name,
          status: next,
          file_url: fileUrl ?? record?.file_url ?? '',
          issued_on: record?.issued_on ?? '',
          expires_on: record?.expires_on ?? '',
          note: record?.note ?? '',
        }),
        `${name} marked ${DOCUMENT_STATUS_LABELS[next].toLowerCase()}.`,
      );
      if (done) router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('Files must be under 10 MB.');
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'pdf';
      const safeName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const path = `${schoolId}/${studentId}/${safeName}-${Date.now()}.${extension}`;

      const { error } = await supabase.storage.from('student-docs').upload(path, file);
      if (error) {
        toast.error(error.message);
        return;
      }

      // A file that has arrived is a soft copy, never "collected": collected
      // means the school is holding the paper, which nobody can tell from an
      // upload.
      await save('soft_copy', path);   // the path, not a URL — see 0394
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium">
          {name}
          {required && (
            <Badge variant="outline" className="shrink-0 text-[0.65rem]">
              Required
            </Badge>
          )}
          {expired && (
            <Badge variant="destructive" className="shrink-0 text-[0.65rem]">
              Expired
            </Badge>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {record?.file_url ? 'File attached' : 'No file'}
          {record?.issued_on && ` · issued ${formatDate(record.issued_on)}`}
          {record?.expires_on && ` · expires ${formatDate(record.expires_on)}`}
          {record?.note && ` · ${record.note}`}
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {record?.file_url && (
          <StoredFileLink bucket="student-docs" path={record.file_url} variant="ghost">
            View
          </StoredFileLink>
        )}

        {canEdit && (
          <>
            <Input
              ref={inputRef}
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload(file);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              aria-label={`Upload ${name}`}
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <FileUp className="size-3.5" aria-hidden />
              )}
              Upload
            </Button>

            <Select
              value={status}
              disabled={busy}
              onValueChange={(value) => save(value as DocumentStatus)}
            >
              <SelectTrigger size="sm" className="w-36" aria-label={`${name} status`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(DOCUMENT_STATUS_LABELS) as DocumentStatus[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {DOCUMENT_STATUS_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {record && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirming(true)}
                  aria-label={`Remove ${name}`}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
                <ConfirmDialog
                  open={confirming}
                  onOpenChange={setConfirming}
                  title={`Remove ${name}?`}
                  description="The row is removed from this child's file. A checklist entry reappears as pending, and anything else disappears from the list."
                  confirmLabel="Remove"
                  destructive
                  onConfirm={async () => {
                    const done = toastResult(
                      await removeStudentDocument(record.id),
                      `${name} removed.`,
                    );
                    if (done) router.refresh();
                  }}
                />
              </>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/**
 * Attaching something neither checklist anticipated.
 *
 * The dates live here rather than on the row because they are typed once and
 * read forever: an issue date and an expiry are properties of the paper, not
 * a status somebody flips weekly.
 */
function AddDocumentDialog({ studentId }: { studentId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  const [name, setName] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [note, setNote] = useState('');

  function reset() {
    setName('');
    setIssuedOn('');
    setExpiresOn('');
    setNote('');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <FilePlus2 className="size-4" aria-hidden />
          Add a document
        </Button>
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a document to this file</DialogTitle>
          <DialogDescription>
            For paperwork that belongs to this child and no other. Anything collected from
            every child belongs on a list instead. Use Settings → Student
            documents, or Settings → Admission documents if it is handed over
            at the counter. Then it appears on every file rather than only
            this one.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="doc-name">
              What is it<span className="text-destructive"> *</span>
            </Label>
            <Input
              id="doc-name"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
              placeholder="Court custody order"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="doc-issued">Issued on</Label>
              <Input
                id="doc-issued"
                type="date"
                value={issuedOn}
                onChange={(event) => setIssuedOn(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="doc-expires">Expires on</Label>
              <Input
                id="doc-expires"
                type="date"
                value={expiresOn}
                onChange={(event) => setExpiresOn(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="doc-note">Note</Label>
            <Input
              id="doc-note"
              value={note}
              maxLength={300}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Original held in the principal’s office."
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || name.trim().length === 0}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await saveStudentDocument({
                    student_id: studentId,
                    name: name.trim(),
                    status: 'pending',
                    issued_on: issuedOn,
                    expires_on: expiresOn,
                    note: note.trim(),
                  }),
                  'Added to the file.',
                );
                if (done) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

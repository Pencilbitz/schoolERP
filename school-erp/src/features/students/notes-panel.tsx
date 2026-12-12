'use client';

import { Loader2, NotebookPen, Send, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { removeStudentNote, saveStudentNote } from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { NoteCategory, StudentNoteRow } from '@/types/database';

const CATEGORIES: Record<NoteCategory, string> = {
  general: 'General',
  academic: 'Academic',
  behaviour: 'Behaviour',
  attendance: 'Attendance',
  fees: 'Fees',
  health: 'Health',
  meeting: 'Meeting',
  phone_call: 'Phone call',
};

export interface NoteWithAuthor extends StudentNoteRow {
  authorName: string | null;
}

/**
 * The child's day book.
 *
 * ── Why this is not the conduct register ───────────────────────────────────
 * "Rang mother about the bus, she will collect him from the gate" belongs in a
 * child's file and does not belong in a disciplinary record that a parent may
 * one day ask to see. Collapsing the two makes every phone call look like a
 * charge sheet, which is how a school stops writing anything down at all.
 *
 * ── Why the composer is at the top and always open ─────────────────────────
 * A note that takes two clicks to start is a note nobody writes. Everything
 * else on this record is behind a dialog because it is a form; this is one
 * box and a button.
 */
export function StudentNotesPanel({
  studentId,
  notes,
  canEdit,
}: {
  studentId: string;
  notes: NoteWithAuthor[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const today = new Date().toISOString().slice(0, 10);
  const [body, setBody] = useState('');
  const [category, setCategory] = useState<NoteCategory>('general');
  const [notedOn, setNotedOn] = useState(today);

  return (
    <div className="space-y-6">
      {canEdit && (
        <section className="space-y-3 rounded-lg border border-border p-4">
          <div className="space-y-1.5">
            <Label htmlFor="note-body">Add a note</Label>
            <Textarea
              id="note-body"
              rows={3}
              maxLength={2000}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder="Rang the mother about the bus. She will collect him at the gate until Diwali."
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="note-category" className="text-xs">
                About
              </Label>
              <Select
                value={category}
                onValueChange={(value) => setCategory(value as NoteCategory)}
              >
                <SelectTrigger id="note-category" size="sm" className="w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(CATEGORIES) as NoteCategory[]).map((key) => (
                    <SelectItem key={key} value={key}>
                      {CATEGORIES[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="note-date" className="text-xs">
                Dated
              </Label>
              <Input
                id="note-date"
                type="date"
                className="h-8 w-40"
                value={notedOn}
                onChange={(event) => setNotedOn(event.target.value)}
              />
            </div>

            <Button
              size="sm"
              className="ml-auto"
              disabled={pending || body.trim().length === 0 || !notedOn}
              onClick={() =>
                startTransition(async () => {
                  const done = toastResult(
                    await saveStudentNote({
                      student_id: studentId,
                      noted_on: notedOn,
                      category,
                      body: body.trim(),
                    }),
                    'Noted.',
                  );
                  if (done) {
                    setBody('');
                    setCategory('general');
                    setNotedOn(today);
                    router.refresh();
                  }
                })
              }
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Send className="size-4" aria-hidden />
              )}
              Save note
            </Button>
          </div>
        </section>
      )}

      {notes.length === 0 ? (
        <EmptyState
          icon={NotebookPen}
          title="No notes yet"
          description="A phone call home, a conversation with a parent, something a teacher wants the next teacher to know."
        />
      ) : (
        <ol className="space-y-3">
          {notes.map((note) => (
            <NoteRow key={note.id} note={note} canEdit={canEdit} />
          ))}
        </ol>
      )}
    </div>
  );
}

function NoteRow({ note, canEdit }: { note: NoteWithAuthor; canEdit: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  return (
    <li className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary" className="text-[0.65rem]">
          {CATEGORIES[note.category]}
        </Badge>
        <span className="text-sm font-medium">{formatDate(note.noted_on)}</span>
        {note.authorName && (
          <span className="text-xs text-muted-foreground">by {note.authorName}</span>
        )}

        {canEdit && (
          <div className="ml-auto">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setConfirming(true)}
              aria-label="Delete this note"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
            <ConfirmDialog
              open={confirming}
              onOpenChange={setConfirming}
              title="Delete this note?"
              description="It is removed from the child's file for everyone."
              confirmLabel="Delete"
              destructive
              onConfirm={async () => {
                const done = toastResult(await removeStudentNote(note.id), 'Note deleted.');
                if (done) router.refresh();
              }}
            />
          </div>
        )}
      </div>

      <p className="mt-2 whitespace-pre-wrap text-sm">{note.body}</p>
    </li>
  );
}

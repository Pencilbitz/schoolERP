'use client';

import { Loader2, Plus } from '@/components/icons';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';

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
import { createCommentField } from '@/features/exams/comment-field-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * A new KIND of remark, made from the board that will collect it.
 *
 * ── What this is, and what it is not ──────────────────────────────────────
 * Not a phrase — that is the bank, and it is the sentences a teacher picks
 * from. This is a new HEADING: a column of its own on the board and a block
 * of its own on the report card. "Things I like", "A glimpse of my family",
 * "Health and growth" — the ones a holistic card is mostly made of.
 *
 * Three exist out of the box and are fixed, because the card vocabulary names
 * them: the subject teacher's, the class teacher's and the principal's.
 * Everything beyond that is the school's own (0367), school-wide since 0370,
 * and printed as `$!cs_<key>`.
 *
 * ── Why it is offered here ────────────────────────────────────────────────
 * The manager is at Settings → Report Card Comments, which is the right place
 * to tidy a list and the wrong place to discover one is missing. A class
 * teacher working down a roll who finds there is nowhere to write what the
 * school asked for is holding the whole context: they know what it should be
 * called and what shape it is. Sending them to a settings screen to find out
 * loses that, and most of them simply will not go.
 *
 * ── The key, which the person does not type ───────────────────────────────
 * `field_key` is a token — it becomes `$!cs_<key>` on a card — and asking a
 * teacher for a lower-case identifier with no spaces is asking them to do a
 * computer's job badly. It is derived from the label, uniquely, and shown so
 * nobody is surprised by what lands in their template.
 */

/** "A glimpse of my family" → `a_glimpse_of_my_family`. */
export function keyFromLabel(label: string, taken: string[] = []): string {
  const base =
    label
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^([0-9])/, 'f$1')
      .slice(0, 50) || 'remark';

  if (!taken.includes(base)) return base;
  /* Two fields called "Health" is a thing a school may well want; two tokens
     called `health` is not something the card can resolve. */
  for (let at = 2; at < 100; at += 1) {
    const next = `${base}_${at}`;
    if (!taken.includes(next)) return next;
  }
  return `${base}_${Date.now()}`;
}

const SHAPES = [
  { value: 'multiline', title: 'A paragraph', hint: 'What a teacher writes about the child.' },
  { value: 'text', title: 'One line', hint: 'A short phrase — a house, a role, a word.' },
  { value: 'number', title: 'A figure', hint: 'A height, a weight, a count.' },
  { value: 'image', title: 'A picture', hint: 'Something the child drew, or a photograph.' },
] as const;

export function RemarkKindDialog({
  takenKeys,
  canEdit,
}: {
  /** Every key already in use, so a derived one cannot collide. */
  takenKeys: string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, start] = useTransition();
  const [label, setLabel] = useState('');
  const [shape, setShape] = useState<(typeof SHAPES)[number]['value']>('multiline');

  if (!canEdit) return null;

  const key = keyFromLabel(label, takenKeys);

  const submit = () =>
    start(async () => {
      const done = toastResult(
        await createCommentField({
          field_key: key,
          label,
          field_type: shape,
          sort_order: takenKeys.length + 1,
          is_active: true,
        }),
        'Added. It is on every class’s board.',
      );
      if (done) {
        setLabel('');
        setOpen(false);
        router.refresh();
      }
    });

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => setOpen(true)}
        title="Add a new heading teachers write under"
      >
        <Plus className="size-4" aria-hidden />
        New remark kind
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>A new kind of remark</DialogTitle>
            <DialogDescription>
              A heading of its own — its own column on this board, and its own block on
              the report card. School-wide: every class collects it.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 px-1">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-muted-foreground">
                What a teacher sees above the box
              </span>
              <Input
                value={label}
                maxLength={80}
                autoFocus
                placeholder="Things I like"
                onChange={(event) => setLabel(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && label.trim().length > 0) {
                    event.preventDefault();
                    submit();
                  }
                }}
              />
              {label.trim().length > 0 && (
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  The card prints it as <code className="font-mono">{`$!cs_${key}`}</code>
                </span>
              )}
            </label>

            <fieldset>
              <legend className="mb-1.5 text-xs font-medium text-muted-foreground">
                What goes in it
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {SHAPES.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setShape(option.value)}
                    aria-pressed={shape === option.value}
                    className={cn(
                      'rounded-lg border px-3 py-2 text-left',
                      shape === option.value
                        ? 'border-primary/60 bg-primary/5'
                        : 'border-border hover:bg-muted/50',
                    )}
                  >
                    <span className="block text-sm font-medium">{option.title}</span>
                    <span className="block text-[11px] text-muted-foreground">
                      {option.hint}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>

            <p className="text-xs text-muted-foreground">
              Renaming, reordering and putting one away is done in{' '}
              <Link
                href="/settings/report-card-comments"
                className="underline underline-offset-2"
              >
                Report Card Comments
              </Link>
              . A kind put away keeps every sentence written under it.
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={saving || label.trim().length === 0}>
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Add the kind
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

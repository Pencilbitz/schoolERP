'use client';

import { PenLine } from '@/components/icon-set';
import { useState } from 'react';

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
import { Input } from '@/components/ui/input';
import { ASK_PREFIX, askSlug, tokenLabel } from '@/features/templates/merge';

/**
 * A line on the form that no field answers — put there on purpose.
 *
 * ── Why the palette was not enough ──────────────────────────────────────────
 * Every other chip in the panel is a question the RECORD answers. A school
 * laying out its own admission form also needs lines that are not fields and
 * never will be: what the interview panel said, the concession agreed at the
 * counter, the date the original certificates were seen, why a late
 * application was accepted. None of those is worth a column — they are about
 * one piece of paper — and all of them have to be typed while the family is
 * standing there.
 *
 * Until now the only way to get one was to write a token name that nothing
 * resolves and hope no field of that name was ever created. That works right
 * up until somebody adds the field, at which point the box silently stops
 * being a box and starts printing another child's data onto the line.
 *
 * ── What this writes ────────────────────────────────────────────────────────
 * `$!{ask_<name>}` — the reserved prefix `isAskToken` recognises. Nothing
 * resolves it, by rule, so it is a typing box on the preview for good, and the
 * answer is filed in `admission_form_answers` beside every other typed line:
 * it survives a reprint, carries across the school's other forms for the same
 * child, and appears on the family's own copy from the portal. Unanswered, it
 * prints as a ruled blank to write on rather than as a gap.
 *
 * ── Why the name is typed once and then offered back ───────────────────────
 * Two boxes with the same name are ONE question — the same answer printed in
 * two places, which is what a form wants when the remark appears on both the
 * office copy and the tear-off slip. Two boxes with names that differ by a
 * typo are two questions, and the clerk is asked the same thing twice. So the
 * boxes already on the design are listed, and re-inserting one is a click.
 */

export function AskBoxDialog({
  onInsert,
  existing,
}: {
  /** Inserts the token at the caret, in the spelling the editor writes. */
  onInsert: (token: string) => void;
  /** The `ask_` tokens this design already carries. */
  existing: string[];
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');

  const slug = askSlug(name);
  const token = `${ASK_PREFIX}${slug}`;
  /* Already on the page. Inserting it again is deliberate and allowed — the
     same answer in two places — so this informs rather than refuses. */
  const repeat = slug.length > 0 && existing.includes(token);

  function insert(chosen: string) {
    onInsert(chosen);
    setName('');
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <PenLine className="size-3.5" aria-hidden />
          Fill-in box
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a fill-in box</DialogTitle>
          <DialogDescription>
            A line the record cannot answer, for the office to type when the form is printed.
            What is typed is kept against the applicant, so reprinting says the same thing.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="ask-box-name">
            What does this line ask for?
          </label>
          <Input
            id="ask-box-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Interview remark"
            autoFocus
            onKeyDown={(event) => {
              if (event.key === 'Enter' && slug) {
                event.preventDefault();
                insert(token);
              }
            }}
          />
          {slug ? (
            <p className="text-xs text-muted-foreground">
              Goes on the page as <span className="font-mono">{`$!{${token}}`}</span>, captioned{' '}
              “{tokenLabel(token)}”.
              {repeat && ' This design already has a box of that name — both will show the same answer.'}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Letters and numbers. The name is how the box is captioned and how its answer is filed.
            </p>
          )}
        </div>

        {existing.length > 0 && (
          <div className="space-y-1.5 border-t border-border pt-3">
            <p className="text-xs text-muted-foreground">Boxes already on this design</p>
            <div className="flex flex-wrap gap-1">
              {existing.map((held) => (
                <button
                  key={held}
                  type="button"
                  onClick={() => insert(held)}
                  className="rounded-md border px-2 py-1 text-xs transition-colors hover:border-primary hover:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {tokenLabel(held)}
                </button>
              ))}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={() => insert(token)} disabled={!slug}>
            Insert
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

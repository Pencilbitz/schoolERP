'use client';

import { MessageSquareQuote } from '@/components/icons';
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
import {
  RemarkPhraseManager,
  type VoiceChoice,
} from '@/features/exams/remark-phrase-manager';
import type { RemarkPhrase } from '@/features/exams/remark-phrases';

/**
 * The whole bank, from the board that uses it.
 *
 * ── Why the full manager and not just an Add button ───────────────────────
 * The first attempt put only ADD here and left the rest in settings, on the
 * reasoning that reordering and retiring are editing jobs rather than writing
 * ones. That reasoning was thin. A teacher who has just picked a phrase and
 * found it badly worded, or picked one that no longer applies to this class,
 * is holding exactly the context needed to fix it — and sending them four
 * clicks into Settings → Examinations → Result Rules → the sixth tab, where
 * they must answer "which class" again, is sending them away from the only
 * screen that knew the answer.
 *
 * So this is the manager itself, opened scoped to the roll already on screen:
 * this class, this voice, and the sentence just typed sitting in the box. The
 * same component is still mounted in settings for somebody doing a tidy-up
 * across classes — one implementation, two doors, which is the arrangement
 * the mark board and the exam-first door already use.
 *
 * ── Why a dialog and not a panel on the page ──────────────────────────────
 * The board below is forty rows a teacher is working down. A panel that
 * pushes it down the page costs every one of them a scroll, for a control
 * used a few times a sitting.
 */
export function RemarkPhraseDialog({
  phrases,
  classes,
  voices,
  canEdit,
  classId,
  remarkType,
  /** Seeded from the box the teacher was last in, where there is one. */
  suggested,
}: {
  phrases: RemarkPhrase[];
  classes: { id: string; name: string }[];
  voices: VoiceChoice[];
  canEdit: boolean;
  classId: string;
  remarkType: string;
  suggested?: string;
}) {
  const [open, setOpen] = useState(false);
  /*
    Remounted on each open so the manager re-seeds — `useState` initialisers
    run once, and a dialog that reopened holding the last sentence typed three
    children ago is offering to keep the wrong one.
  */
  const [opening, setOpening] = useState(0);

  const mine = phrases.filter(
    (phrase) =>
      (phrase.classId === null || phrase.classId === classId) &&
      (phrase.remarkType === null || phrase.remarkType === remarkType),
  );

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          setOpening((at) => at + 1);
          setOpen(true);
        }}
        title="Add, reword or put away the sentences this class is offered"
      >
        <MessageSquareQuote className="size-4" aria-hidden />
        {mine.length > 0 ? `Phrases (${mine.length})` : 'Phrases'}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Phrases this class is offered</DialogTitle>
            <DialogDescription>
              Leave the class on <strong>Every class</strong> for a bank the whole school
              shares, or keep it on this one. The same applies to the voice — a phrase
              with no voice named is offered whoever is writing.
            </DialogDescription>
          </DialogHeader>

          <RemarkPhraseManager
            key={opening}
            phrases={phrases}
            classes={classes}
            voices={voices}
            canEdit={canEdit}
            initialClassId={classId}
            initialVoice={remarkType}
            seedText={suggested?.trim() ?? ''}
            compact
          />

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

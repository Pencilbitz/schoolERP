'use client';

import { Loader2, Plus, Trash2 } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  deleteRemarkPhrase,
  saveRemarkPhrase,
} from '@/features/exams/remark-phrase-actions';
import type { RemarkPhrase } from '@/features/exams/remark-phrases';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The school's remark bank, class by class — 0569.
 *
 * ── Why the class is a filter and not a column ────────────────────────────
 * Because a bank is read one class at a time. A flat table of every phrase in
 * the school with a "Class" column is a list a primary teacher has to search
 * for the four rows that concern them; narrowing to a class and showing that
 * class's own phrases AND the school-wide ones is the same reading the entry
 * screen does, which means what you see here is what a teacher will be
 * offered there.
 *
 * ── Why "every class" is a choice in the same control ─────────────────────
 * The alternative is a separate screen for the school-wide bank, and then two
 * places to look for a phrase somebody cannot find. One control, with "Every
 * class" as its first option, keeps the question "where does this live" to a
 * single answer.
 */

export interface VoiceChoice {
  value: string;
  label: string;
}

export function RemarkPhraseManager({
  phrases,
  classes,
  voices,
  canEdit,
  initialClassId = '',
  initialVoice = '',
  seedText = '',
  compact = false,
}: {
  phrases: RemarkPhrase[];
  classes: { id: string; name: string }[];
  /** The built-in voices plus any commentary field the school defined. */
  voices: VoiceChoice[];
  canEdit: boolean;
  /**
   * Opened from a roll rather than from settings — so the two questions this
   * screen asks are already answered, and the person sees their own class's
   * bank rather than the school's whole list.
   */
  initialClassId?: string;
  initialVoice?: string;
  /** The sentence just typed, ready to keep. */
  seedText?: string;
  /** Inside a dialog: drop the explanatory paragraph, which the dialog says. */
  compact?: boolean;
}) {
  const router = useRouter();
  const [saving, start] = useTransition();
  const [classId, setClassId] = useState(initialClassId);
  const [voice, setVoice] = useState(initialVoice);
  const [text, setText] = useState(seedText);

  /**
   * What a teacher on this class, in this voice, would actually be offered.
   *
   * The same rule `loadPhrasesFor` applies on the entry screen, written here
   * too so the manager is a preview and not a different list: null in either
   * column means "not narrowed", so a phrase shows when its class matches or
   * is blank, and its voice matches or is blank.
   */
  const shown = useMemo(
    () =>
      phrases.filter(
        (phrase) =>
          (phrase.classId === null || phrase.classId === classId || classId === '') &&
          (phrase.remarkType === null || phrase.remarkType === voice || voice === ''),
      ),
    [phrases, classId, voice],
  );

  const add = () => {
    if (text.trim().length === 0) return;
    start(async () => {
      const done = toastResult(
        await saveRemarkPhrase({
          id: '',
          class_id: classId,
          remark_type: voice,
          text,
          sort_order: shown.length + 1,
          is_active: true,
        }),
        'Phrase added.',
      );
      if (done) {
        setText('');
        router.refresh();
      }
    });
  };

  const remove = (id: string) =>
    start(async () => {
      if (toastResult(await deleteRemarkPhrase(id), 'Phrase removed.')) router.refresh();
    });

  const toggle = (phrase: RemarkPhrase) =>
    start(async () => {
      const done = toastResult(
        await saveRemarkPhrase({
          id: phrase.id,
          class_id: phrase.classId ?? '',
          remark_type: phrase.remarkType ?? '',
          text: phrase.text,
          sort_order: phrase.sortOrder,
          is_active: !phrase.isActive,
        }),
        phrase.isActive ? 'Phrase put away.' : 'Phrase back in the bank.',
      );
      if (done) router.refresh();
    });

  const scopeOf = (phrase: RemarkPhrase) => {
    const where = phrase.classId
      ? (classes.find((row) => row.id === phrase.classId)?.name ?? 'a class')
      : 'Every class';
    const who = phrase.remarkType
      ? (voices.find((row) => row.value === phrase.remarkType)?.label ?? phrase.remarkType)
      : 'Every voice';
    return `${where} · ${who}`;
  };

  return (
    <div className="space-y-4">
      {!compact && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          The sentences a teacher may pick from while writing remarks. Leave the class on
          <strong> Every class</strong> for a bank the whole school shares, or name one to
          write a bank for it — what you write about an LKG child is not what you write
          about a Grade 10 one. The same applies to the voice.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">
            Offered to
          </span>
          <select
            value={classId}
            onChange={(event) => setClassId(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">Every class</option>
            {classes.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">
            Written under
          </span>
          <select
            value={voice}
            onChange={(event) => setVoice(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">Every voice</option>
            {voices.map((row) => (
              <option key={row.value} value={row.value}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {canEdit && (
        <div className="flex gap-2">
          <Input
            value={text}
            maxLength={600}
            placeholder="Shows curiosity and asks good questions."
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                add();
              }
            }}
          />
          <Button onClick={add} disabled={saving || text.trim().length === 0}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-4" aria-hidden />
            )}
            Add
          </Button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
          {classId || voice
            ? 'Nothing in this bank yet. A phrase added here is offered to that class, and the school-wide ones are offered beside it.'
            : 'No phrases yet. Add the sentences your teachers write most often.'}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {shown.map((phrase) => (
            <li key={phrase.id} className="flex items-start gap-3 px-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span
                  className={cn(
                    'block text-sm',
                    !phrase.isActive && 'text-muted-foreground line-through',
                  )}
                >
                  {phrase.text}
                </span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  {scopeOf(phrase)}
                </span>
              </span>

              {canEdit && (
                <span className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => toggle(phrase)}
                    title={
                      phrase.isActive
                        ? 'Stop offering it, without losing it'
                        : 'Offer it again'
                    }
                  >
                    {phrase.isActive ? 'Put away' : 'Restore'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={saving}
                    onClick={() => remove(phrase.id)}
                    title="Remove it from the bank. Remarks already written from it are untouched."
                  >
                    <Trash2 className="size-4" aria-hidden />
                    <span className="sr-only">Remove</span>
                  </Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

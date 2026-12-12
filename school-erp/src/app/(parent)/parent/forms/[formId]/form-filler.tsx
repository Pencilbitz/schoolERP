'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { CheckCircle2, FileText, Image, Loader2, Send, Star, Trash2, UploadCloud } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader } from '@/components/shared/page-header';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { acceptsFileName, describeAccept } from '@/features/parent-forms/file-types';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type {
  ParentFormQuestionRow,
  ParentFormRow,
  ParentFormUpload,
} from '@/types/database';
import {
  removeParentFormFile,
  saveParentFormDraft,
  submitParentForm,
  uploadParentFormFile,
} from '@/features/parent-forms/portal-actions';
import {
  YES_NO_OPTIONS,
  missingRequired,
  visibleQuestionIds,
  type AnswerMap,
  type AnswerValue,
} from '@/features/parent-forms/schema';

/**
 * The form, as a parent fills it in.
 *
 * ── Why visibility is recomputed on every keystroke ────────────────────────
 * A conditional question has to appear the instant the answer above it changes,
 * or the parent scrolls past the gap and sends an incomplete form. It is one
 * pure function over the answer map (`visibleQuestionIds`) — the same one the
 * submit action runs server-side — so there is no second opinion to keep in
 * step and no effect to get wrong.
 *
 * ── Why files upload immediately and answers do not ────────────────────────
 * A file is bytes on a phone that may be about to lose signal, and a parent who
 * has attached a photograph considers that done. It goes up as soon as it is
 * chosen. Text answers cost nothing to hold and are written on Save or Send, so
 * a half-typed sentence never lands in the school's export.
 */
export function FormFiller({
  form,
  questions,
  child,
  initialAnswers,
  submitted,
  submittedAt,
  isOpen,
  canSubmit,
}: {
  form: ParentFormRow;
  questions: ParentFormQuestionRow[];
  child: { id: string; firstName: string };
  initialAnswers: AnswerMap;
  submitted: boolean;
  submittedAt: string | null;
  isOpen: boolean;
  canSubmit: boolean;
}) {
  const router = useRouter();
  const [answers, setAnswers] = useState<AnswerMap>(initialAnswers);
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState<string | null>(null);

  // Sent and locked by the school's "final on submit" setting, or simply closed.
  const locked = !isOpen || !canSubmit || (submitted && !form.allow_edit);

  const visible = visibleQuestionIds(questions, answers);
  const missing = missingRequired(questions, answers);

  function set(questionId: string, value: AnswerValue) {
    setAnswers((prev) => ({ ...prev, [questionId]: { ...prev[questionId], ...value } }));
  }

  function save() {
    startTransition(async () => {
      const result = await saveParentFormDraft(form.id, child.id, answers);
      if (result.ok) toast.success('Saved. You can finish this later.');
      else notifyActionFailure(result, { title: 'That did not save.' });
    });
  }

  function send() {
    startTransition(async () => {
      const result = await submitParentForm(form.id, child.id, answers);
      if (result.ok) {
        toast.success('Sent to the school. Thank you.');
        router.refresh();
      } else {
        notifyActionFailure(result, { title: 'That did not send.' });
      }
    });
  }

  /*
   * One file at a time, in order, even when several were dropped together.
   * Each upload returns the question's whole file list, so two in flight at
   * once would race and the later answer could drop the earlier file.
   */
  async function upload(questionId: string, files: File[]) {
    setUploading(questionId);
    let attached = 0;
    for (const file of files) {
      const body = new FormData();
      body.set('formId', form.id);
      body.set('studentId', child.id);
      body.set('questionId', questionId);
      body.set('file', file);

      const result = await uploadParentFormFile(body);
      if (result.ok) {
        set(questionId, { files: result.data.files });
        attached += 1;
      } else {
        notifyActionFailure(result, { title: `${file.name} did not upload.` });
      }
    }
    setUploading(null);
    if (attached > 0) toast.success(attached === 1 ? 'File attached.' : `${attached} files attached.`);
  }

  async function detach(questionId: string, path: string) {
    const result = await removeParentFormFile(form.id, child.id, questionId, path);
    if (result.ok) {
      set(questionId, { files: result.data.files });
      toast.success('File removed.');
    } else {
      notifyActionFailure(result, { title: 'That file could not be removed.' });
    }
  }

  return (
    <>
      <PageHeader
        title={form.title}
        description={`About ${child.firstName}.`}
        breadcrumbs={[{ label: 'Forms', href: '/parent/forms' }, { label: form.title }]}
      />

      {submitted && (
        <Card className="border-emerald-300 bg-emerald-50 py-0 dark:border-emerald-900 dark:bg-emerald-950/40">
          <CardContent className="flex items-start gap-3 p-4">
            <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
            <div>
              <p className="text-sm font-medium">
                Your answer was sent{submittedAt ? ` on ${formatDate(submittedAt)}` : ''}.
              </p>
              <p className="text-xs text-muted-foreground">
                {form.allow_edit && isOpen
                  ? 'You can change your answers while the form is open. Tap Send again after you make a change.'
                  : 'This form can no longer be changed.'}
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {!isOpen && !submitted && (
        <Card className="py-0">
          <CardContent className="p-4">
            <p className="text-sm font-medium">This form is closed.</p>
            <p className="text-xs text-muted-foreground">
              Ask the school office if you still need to reply.
            </p>
          </CardContent>
        </Card>
      )}

      {form.description && (
        <Card className="py-0">
          <CardContent className="p-4">
            <p className="text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{form.description}</p>
          </CardContent>
        </Card>
      )}

      <div className="space-y-3">
        {questions
          .filter((q) => visible.has(q.id))
          .map((question) => {
            if (question.kind === 'section') {
              return (
                <div key={question.id} className="pt-4">
                  <h2 className="text-base font-semibold">{question.label}</h2>
                  {question.help_text && (
                    <p className="mt-0.5 text-sm text-muted-foreground">{question.help_text}</p>
                  )}
                </div>
              );
            }

            const answer = answers[question.id];
            const unanswered = missing.some((m) => m.id === question.id);

            return (
              <Card
                key={question.id}
                className={cn('py-0', unanswered && 'border-destructive/40')}
              >
                <CardContent className="space-y-3 p-4">
                  <div>
                    <Label className="text-sm font-medium">
                      {question.label}
                      {question.is_required && (
                        <span className="ml-1 text-destructive" aria-label="required">
                          *
                        </span>
                      )}
                    </Label>
                    {question.help_text && (
                      <p className="mt-0.5 text-xs text-muted-foreground">{question.help_text}</p>
                    )}
                  </div>

                  <QuestionField
                    question={question}
                    answer={answer}
                    disabled={locked || pending}
                    uploading={uploading === question.id}
                    onChange={(value) => set(question.id, value)}
                    onUpload={(files) => upload(question.id, files)}
                    onDetach={(path) => detach(question.id, path)}
                  />
                </CardContent>
              </Card>
            );
          })}
      </div>

      {!locked && (
        <Card className="sticky bottom-3 z-10 bg-card/95 py-0 backdrop-blur">
          <CardContent className="flex flex-wrap items-center gap-2.5 p-3 sm:px-4">
            <Button onClick={send} disabled={pending || missing.length > 0}>
              {pending ? (
                <Loader2 className="mr-2 size-4 animate-spin" />
              ) : (
                <Send className="mr-2 size-4" />
              )}
              {submitted ? 'Send the change' : 'Send to the school'}
            </Button>
            <Button variant="outline" onClick={save} disabled={pending}>
              Save for later
            </Button>
            {missing.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {missing.length} required question{missing.length === 1 ? '' : 's'} still to answer.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* One field                                                                  */
/* -------------------------------------------------------------------------- */

function QuestionField({
  question,
  answer,
  disabled,
  uploading,
  onChange,
  onUpload,
  onDetach,
}: {
  question: ParentFormQuestionRow;
  answer: AnswerValue | undefined;
  disabled: boolean;
  uploading: boolean;
  onChange: (value: AnswerValue) => void;
  onUpload: (files: File[]) => void;
  onDetach: (path: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  switch (question.kind) {
    case 'long_text':
      return (
        <Textarea
          value={answer?.text ?? ''}
          onChange={(e) => onChange({ text: e.target.value })}
          rows={4}
          disabled={disabled}
        />
      );

    case 'number':
    case 'rating': {
      if (question.kind === 'rating') {
        const scale = question.settings?.scale ?? 5;
        const current = answer?.number ?? 0;
        return (
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: scale }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                disabled={disabled}
                aria-label={`${n} out of ${scale}`}
                onClick={() => onChange({ number: n })}
                className="rounded-md p-1 transition-transform hover:scale-110 disabled:opacity-50"
              >
                <Star
                  className={cn(
                    'size-7',
                    n <= current ? 'fill-amber-400 text-amber-400' : 'text-muted-foreground/40',
                  )}
                />
              </button>
            ))}
          </div>
        );
      }
      return (
        <Input
          type="number"
          inputMode="numeric"
          value={answer?.number ?? ''}
          min={question.settings?.min}
          max={question.settings?.max}
          onChange={(e) =>
            onChange({ number: e.target.value === '' ? null : Number(e.target.value) })
          }
          disabled={disabled}
        />
      );
    }

    case 'date':
      return (
        <Input
          type="date"
          value={answer?.date ?? ''}
          onChange={(e) => onChange({ date: e.target.value })}
          disabled={disabled}
        />
      );

    case 'yes_no':
    case 'single_choice': {
      const choices =
        question.kind === 'yes_no' ? [...YES_NO_OPTIONS] : (question.options ?? []);
      return (
        <RadioGroup
          value={answer?.text ?? ''}
          onValueChange={(v) => onChange({ text: v })}
          disabled={disabled}
          className="gap-2"
        >
          {/*
            The tick and its text are SIBLINGS, paired by `htmlFor`, and not a
            `<label>` wrapped round the control — that shape freezes the tab.
            Radix renders `RadioGroupItem` as a `<button>`, a `<label>` forwards
            activation to the control it wraps, and the two re-fire at each other
            until the main thread stops answering. A parent met this on every
            form with a choice question. See `Tickable` in
            `components/shared/board-atoms` for the long version.
          */}
          {choices.map((choice, index) => {
            const choiceId = `${question.id}-choice-${index}`;
            return (
              <div
                key={choice}
                className="flex items-center gap-2.5 rounded-lg border border-border p-3 text-sm transition-colors hover:bg-accent/40 has-data-[state=checked]:border-primary"
              >
                <RadioGroupItem id={choiceId} value={choice} />
                <label htmlFor={choiceId} className="min-w-0 flex-1 cursor-pointer">
                  {choice}
                </label>
              </div>
            );
          })}
        </RadioGroup>
      );
    }

    case 'multi_choice': {
      const chosen = answer?.options ?? [];
      return (
        <div className="space-y-2">
          {/* Siblings, not nested — same reason as the single-choice case above. */}
          {(question.options ?? []).map((choice, index) => {
            const on = chosen.includes(choice);
            const choiceId = `${question.id}-option-${index}`;
            return (
              <div
                key={choice}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg border p-3 text-sm transition-colors hover:bg-accent/40',
                  on ? 'border-primary' : 'border-border',
                )}
              >
                <Checkbox
                  id={choiceId}
                  checked={on}
                  disabled={disabled}
                  onCheckedChange={(v) =>
                    onChange({
                      options: v === true ? [...chosen, choice] : chosen.filter((c) => c !== choice),
                    })
                  }
                />
                <label htmlFor={choiceId} className="min-w-0 flex-1 cursor-pointer">
                  {choice}
                </label>
              </div>
            );
          })}
        </div>
      );
    }

    case 'dropdown':
      return (
        <Select
          value={answer?.text ?? ''}
          onValueChange={(v) => onChange({ text: v })}
          disabled={disabled}
        >
          <SelectTrigger>
            {/* The label must be passed as children — a bare SelectValue renders
                blank across this app. */}
            <SelectValue>{answer?.text || 'Choose one'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(question.options ?? []).map((choice) => (
              <SelectItem key={choice} value={choice}>
                {choice}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );

    case 'file': {
      const files: ParentFormUpload[] = answer?.files ?? [];
      const maxFiles = question.settings?.maxFiles ?? 1;
      const room = Math.max(0, maxFiles - files.length);
      const accept = (question.settings?.accept ?? []).join(',') || undefined;
      const allowed = question.settings?.accept ?? [];
      const take = (chosen: FileList | null | undefined) => {
        // A dropped file skips the picker's filter, so the type is checked here too.
        const all = Array.from(chosen ?? []);
        const fits = all.filter((file) => acceptsFileName(allowed, file.name));
        if (fits.length < all.length) {
          toast.error(`This question takes ${describeAccept(allowed)} files only.`);
        }
        // More than the question has room for: the first ones, in the order picked.
        const list = fits.slice(0, room);
        if (list.length > 0) onUpload(list);
      };

      return (
        <div className="space-y-2">
          {files.length > 0 && (
            <ul className="divide-y overflow-hidden rounded-xl border">
              {files.map((file) => {
                const Glyph = file.type.startsWith('image/') ? Image : FileText;
                return (
                  <li key={file.path} className="flex items-center gap-3 px-3 py-2.5 text-sm">
                    <span
                      className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary-strong"
                      aria-hidden
                    >
                      <Glyph className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{file.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {file.size >= 1024 * 1024
                          ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
                          : `${Math.max(1, Math.round(file.size / 1024))} KB`}
                      </span>
                    </span>
                    {!disabled && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="shrink-0"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => onDetach(file.path)}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {!disabled && room > 0 && (
            <>
              <input
                ref={fileInput}
                type="file"
                className="sr-only"
                tabIndex={-1}
                multiple={room > 1}
                accept={accept}
                aria-label={`Choose a file for ${question.label}`}
                onChange={(e) => {
                  take(e.target.files);
                  // Reset, so choosing the same file twice in a row still fires.
                  e.target.value = '';
                }}
              />
              {/* A drop zone on a desk; on a phone the same box is one big tap target. */}
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  if (!uploading) take(e.dataTransfer.files);
                }}
                className={cn(
                  'flex w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60',
                  dragging
                    ? 'border-primary bg-primary/10'
                    : 'border-primary/35 bg-primary/[0.03] hover:border-primary/60 hover:bg-primary/5',
                )}
              >
                <span className="flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary-strong">
                  {uploading ? (
                    <Loader2 className="size-5 animate-spin" aria-hidden />
                  ) : (
                    <UploadCloud className="size-5" aria-hidden />
                  )}
                </span>
                <span className="text-sm font-semibold text-primary-strong">
                  {uploading
                    ? 'Uploading…'
                    : files.length > 0
                      ? 'Add another file'
                      : 'Tap to choose a file'}
                </span>
                <span className="hidden text-xs text-muted-foreground sm:block">
                  or drag and drop it here
                </span>
              </button>
              <p className="text-xs text-muted-foreground">
                {allowed.length > 0 ? `${describeAccept(allowed)}, up` : 'Any document, photo or file, up'} to
                10 MB each.
                {maxFiles > 1 ? ` ${files.length} of ${maxFiles} attached.` : ''}
              </p>
            </>
          )}
        </div>
      );
    }

    default:
      return (
        <Input
          value={answer?.text ?? ''}
          onChange={(e) => onChange({ text: e.target.value })}
          disabled={disabled}
        />
      );
  }
}

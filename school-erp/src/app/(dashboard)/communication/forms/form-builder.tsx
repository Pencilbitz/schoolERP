'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  GitBranch,
  Plus,
  Save,
  Send,
  Trash2,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type {
  ParentFormQuestionKind,
  ParentFormQuestionRow,
  ParentFormRow,
} from '@/types/database';
import { publishParentForm, saveParentForm } from '@/features/parent-forms/actions';
import {
  acceptForGroups,
  FILE_TYPE_GROUPS,
  groupsForAccept,
} from '@/features/parent-forms/file-types';
import {
  QUESTION_KINDS,
  QUESTION_KIND_HINTS,
  QUESTION_KIND_LABELS,
  choicesFor,
  isAnswerable,
  isChoiceKind,
  type QuestionInput,
} from '@/features/parent-forms/schema';

/**
 * The builder.
 *
 * ── Why the whole question list is one piece of state ──────────────────────
 * Because position is an array index, not a value to reconcile. Every re-order
 * is a splice, every save rewrites the list, and there is no moment at which
 * two questions can claim the same slot. The server does the same thing (see
 * `replaceQuestions`), which is only safe because a published form's questions
 * are frozen — and this component enforces that visibly rather than by letting
 * a save fail.
 *
 * ── Why ids are carried through unchanged ──────────────────────────────────
 * A condition points at a question id. If the builder minted fresh ids on every
 * render, wiring "show this when that is Yes" would break on the next keystroke.
 * A block that came from the database keeps its id; a new one carries a
 * temporary `key` for React and no id at all, and the database names it on save.
 */

interface Block extends QuestionInput {
  /** Always present — see `blankBlock`. Doubles as the React key. */
  id: string;
}

/**
 * A new block is given its id HERE, in the browser, rather than by the database
 * on save.
 *
 * Without it, conditional logic could not be wired until after a save: a
 * condition points at a question id, and an unsaved question has none. Somebody
 * building a form in one sitting would find "Only show this sometimes" offering
 * an empty list, save, and only then be able to wire it — which reads as a bug
 * and is the sort of thing people work around by saving constantly.
 *
 * `replaceQuestions` inserts the id it is given, so the value the browser mints
 * is the value the row ends up with, and a condition wired before the first
 * save survives it.
 */
function blankBlock(kind: ParentFormQuestionKind = 'short_text'): Block {
  return {
    id: crypto.randomUUID(),
    kind,
    label: '',
    help_text: '',
    is_required: false,
    options: isChoiceKind(kind) && kind !== 'yes_no' ? ['Option 1'] : [],
    settings: kind === 'rating' ? { scale: 5 } : kind === 'file' ? { maxFiles: 1 } : {},
    show_when_question_id: null,
    show_when_values: [],
  };
}

function toBlock(row: ParentFormQuestionRow): Block {
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    help_text: row.help_text ?? '',
    is_required: row.is_required,
    options: row.options ?? [],
    settings: row.settings ?? {},
    show_when_question_id: row.show_when_question_id,
    show_when_values: row.show_when_values ?? [],
  };
}

export function FormBuilder({
  form,
  questions,
  classes,
  canEdit,
}: {
  form: ParentFormRow | null;
  questions: ParentFormQuestionRow[];
  /** Distinct `students.class_name` values — what the publish RPC matches on. */
  classes: string[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const frozen = form !== null && form.status !== 'draft';
  const readOnly = !canEdit || frozen;

  const [title, setTitle] = useState(form?.title ?? '');
  const [description, setDescription] = useState(form?.description ?? '');
  const [opensOn, setOpensOn] = useState(form?.opens_on ?? '');
  const [closesOn, setClosesOn] = useState(form?.closes_on ?? '');
  const [allowEdit, setAllowEdit] = useState(form?.allow_edit ?? true);
  const [blocks, setBlocks] = useState<Block[]>(() =>
    questions.length > 0 ? questions.map(toBlock) : [blankBlock()],
  );

  const [audienceKind, setAudienceKind] = useState<'all' | 'classes'>(
    form?.audience?.kind === 'classes' ? 'classes' : 'all',
  );
  const [chosenClasses, setChosenClasses] = useState<string[]>(
    form?.audience?.kind === 'classes' ? form.audience.classes : [],
  );

  function patch(index: number, changes: Partial<Block>) {
    setBlocks((prev) => prev.map((b, i) => (i === index ? { ...b, ...changes } : b)));
  }

  function move(index: number, delta: number) {
    setBlocks((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];

      /*
       * Moving a block can invert a dependency — the controller ends up BELOW
       * the question it controls, which `formSchema` rejects and
       * `visibleQuestionIds` treats as "always show". Rather than refuse the
       * move or save something that quietly stops working, the now-invalid
       * condition is dropped and the person is told.
       */
      const idAt = new Map(next.map((b, i) => [b.id, i]));
      let broke = 0;
      const cleaned = next.map((b, i) => {
        if (!b.show_when_question_id) return b;
        const at = idAt.get(b.show_when_question_id);
        if (at === undefined || at >= i) {
          broke += 1;
          return { ...b, show_when_question_id: null, show_when_values: [] };
        }
        return b;
      });
      if (broke > 0) {
        toast.warning(
          broke === 1
            ? 'One condition was cleared — a question can only depend on one above it.'
            : `${broke} conditions were cleared — a question can only depend on one above it.`,
        );
      }
      return cleaned;
    });
  }

  function payload() {
    return {
      title,
      description,
      opens_on: opensOn,
      closes_on: closesOn,
      allow_edit: allowEdit,
      questions: blocks,
    };
  }

  function save(then?: (id: string) => void) {
    startTransition(async () => {
      const result = await saveParentForm(form?.id ?? null, payload());
      if (!result.ok) {
        notifyActionFailure(result, { title: 'That did not save.' });
        return;
      }
      toast.success('Saved.');
      if (then) then(result.data.id);
      else {
        router.push(`/communication/forms/${result.data.id}`);
        router.refresh();
      }
    });
  }

  function publish() {
    if (audienceKind === 'classes' && chosenClasses.length === 0) {
      toast.error('Pick at least one class.');
      return;
    }
    const audience =
      audienceKind === 'all' ? { kind: 'all' as const } : { kind: 'classes' as const, classes: chosenClasses };

    save((id) => {
      startTransition(async () => {
        const result = await publishParentForm(id, audience);
        if (!result.ok) {
          notifyActionFailure(result, { title: 'That did not publish.' });
          return;
        }
        toast.success(
          result.data.added === 0
            ? 'Already issued to everybody in that audience.'
            : `Issued to ${result.data.added} ${result.data.added === 1 ? 'child' : 'children'}.`,
        );
        router.push(`/communication/forms/${id}/responses`);
        router.refresh();
      });
    });
  }

  return (
    <div className="space-y-4">
      {frozen && (
        <Card className="border-amber-300 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/40">
          <CardContent className="pt-5">
            <p className="text-sm font-medium">This form has gone out, so its questions are locked.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Answers point at individual questions. Re-ordering or deleting one now would
              move the headings in the export without moving the data
              underneath them. So the wording, the dates and the closing rules
              can still be changed, but the questions cannot. If you need a
              different question, close this form and issue another.
            </p>
          </CardContent>
        </Card>
      )}

      {/* ── The form itself ─────────────────────────────────────────────── */}
      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="space-y-1.5">
            <Label htmlFor="form-title">Title</Label>
            <Input
              id="form-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Bus route change for 2026-27"
              disabled={readOnly && !canEdit}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="form-description">Introduction</Label>
            <Textarea
              id="form-description"
              value={description ?? ''}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this is about, and anything a parent needs to know before starting."
              rows={3}
              disabled={readOnly && !canEdit}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="opens-on">Opens on</Label>
              <Input
                id="opens-on"
                type="date"
                value={opensOn ?? ''}
                onChange={(e) => setOpensOn(e.target.value)}
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground">Leave blank to open as soon as it is issued.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="closes-on">Closes after</Label>
              <Input
                id="closes-on"
                type="date"
                value={closesOn ?? ''}
                onChange={(e) => setClosesOn(e.target.value)}
                disabled={!canEdit}
              />
              <p className="text-xs text-muted-foreground">
                Inclusive, so a form closing on the 12th still accepts answers all day on the 12th.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border border-border p-3">
            <Switch
              id="allow-edit"
              checked={allowEdit}
              onCheckedChange={setAllowEdit}
              disabled={!canEdit}
            />
            <div className="min-w-0">
              <Label htmlFor="allow-edit" className="cursor-pointer">
                Let parents revise their answer
              </Label>
              <p className="text-xs text-muted-foreground">
                On: a family can correct a mistake until the form closes. Off: their answer is
                final the moment they send it. Off is what you want for
                anything they are signing, and what generates a phone call to
                the office for anything they are not.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── The questions ───────────────────────────────────────────────── */}
      <div className="space-y-3">
        {blocks.map((block, index) => (
          <QuestionCard
            key={block.id}
            block={block}
            index={index}
            total={blocks.length}
            earlier={blocks.slice(0, index)}
            readOnly={readOnly}
            onPatch={(changes) => patch(index, changes)}
            onMove={(delta) => move(index, delta)}
            onRemove={() => setBlocks((prev) => prev.filter((_, i) => i !== index))}
          />
        ))}
      </div>

      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setBlocks((prev) => [...prev, blankBlock()])}>
            <Plus className="mr-2 size-4" />
            Add question
          </Button>
          <Button variant="outline" onClick={() => setBlocks((prev) => [...prev, blankBlock('section')])}>
            <Plus className="mr-2 size-4" />
            Add section heading
          </Button>
        </div>
      )}

      {/* ── Who it goes to ──────────────────────────────────────────────── */}
      {canEdit && (
        <Card>
          <CardContent className="space-y-4 pt-5">
            <div>
              <p className="text-sm font-medium">Who gets this form</p>
              <p className="text-xs text-muted-foreground">
                {form?.status === 'draft' || !form
                  ? 'The list is frozen when you issue it, so the reply count does not move as children join and leave. You can re-issue later to include anybody admitted since.'
                  : 'Re-issuing adds anybody newly matching this audience. It never removes a child who has already been asked.'}
              </p>
            </div>

            <Select
              value={audienceKind}
              onValueChange={(v) => setAudienceKind(v as 'all' | 'classes')}
            >
              <SelectTrigger className="sm:w-72">
                <SelectValue>
                  {audienceKind === 'all' ? 'Every child in the school' : 'Chosen classes'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Every child in the school</SelectItem>
                <SelectItem value="classes">Chosen classes</SelectItem>
              </SelectContent>
            </Select>

            {audienceKind === 'classes' && (
              <div className="flex flex-wrap gap-2">
                {classes.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No classes found on the roll.
                  </p>
                )}
                {classes.map((className) => {
                  const on = chosenClasses.includes(className);
                  return (
                    <button
                      key={className}
                      type="button"
                      onClick={() =>
                        setChosenClasses((prev) =>
                          on ? prev.filter((c) => c !== className) : [...prev, className],
                        )
                      }
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs transition-colors',
                        on
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border hover:bg-accent',
                      )}
                    >
                      {className}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap gap-2 border-t border-border pt-4">
              <Button variant="outline" onClick={() => save()} disabled={pending}>
                <Save className="mr-2 size-4" />
                Save draft
              </Button>
              <Button onClick={publish} disabled={pending}>
                <Send className="mr-2 size-4" />
                {form?.status === 'draft' || !form ? 'Issue to families' : 'Re-issue'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* One block                                                                  */
/* -------------------------------------------------------------------------- */

function QuestionCard({
  block,
  index,
  total,
  earlier,
  readOnly,
  onPatch,
  onMove,
  onRemove,
}: {
  block: Block;
  index: number;
  total: number;
  /** The blocks ABOVE this one — the only legal controllers of a condition. */
  earlier: Block[];
  readOnly: boolean;
  onPatch: (changes: Partial<Block>) => void;
  onMove: (delta: number) => void;
  onRemove: () => void;
}) {
  const [showCondition, setShowCondition] = useState(Boolean(block.show_when_question_id));
  const isSection = block.kind === 'section';

  // Only a block with a fixed list of choices can drive a condition — a
  // condition on free text would be a string match nobody can predict.
  const controllers = useMemo(
    () => earlier.filter((b) => isChoiceKind(b.kind) && b.label.trim() !== ''),
    [earlier],
  );

  const controller = controllers.find((b) => b.id === block.show_when_question_id) ?? null;
  const controllerChoices = controller
    ? choicesFor({ kind: controller.kind, options: controller.options ?? [] })
    : [];

  return (
    <Card className={cn(isSection && 'border-l-4 border-l-primary')}>
      <CardContent className="space-y-3 pt-5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="shrink-0 tabular-nums">
                {index + 1}
              </Badge>
              <Select
                value={block.kind}
                onValueChange={(v) => {
                  const kind = v as ParentFormQuestionKind;
                  onPatch({
                    kind,
                    options:
                      isChoiceKind(kind) && kind !== 'yes_no'
                        ? (block.options ?? []).length > 0
                          ? block.options
                          : ['Option 1']
                        : [],
                    settings:
                      kind === 'rating'
                        ? { scale: block.settings?.scale ?? 5 }
                        : kind === 'file'
                          ? {
                              maxFiles: block.settings?.maxFiles ?? 1,
                              accept: block.settings?.accept ?? [],
                            }
                          : {},
                    is_required: isAnswerable(kind) ? block.is_required : false,
                  });
                }}
                disabled={readOnly}
              >
                <SelectTrigger className="w-52">
                  <SelectValue>{QUESTION_KIND_LABELS[block.kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {QUESTION_KINDS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {QUESTION_KIND_LABELS[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {QUESTION_KIND_HINTS[block.kind]}
              </span>
            </div>

            <Input
              value={block.label}
              onChange={(e) => onPatch({ label: e.target.value })}
              placeholder={isSection ? 'Section heading' : 'What are you asking?'}
              disabled={readOnly}
            />

            <Input
              value={block.help_text ?? ''}
              onChange={(e) => onPatch({ help_text: e.target.value })}
              placeholder={isSection ? 'Text under the heading (optional)' : 'Hint under the question (optional)'}
              disabled={readOnly}
            />

            {/* Choices */}
            {isChoiceKind(block.kind) && block.kind !== 'yes_no' && (
              <ChoiceEditor
                options={block.options ?? []}
                readOnly={readOnly}
                onChange={(options) => onPatch({ options })}
              />
            )}

            {/* Per-kind knobs */}
            {block.kind === 'number' && (
              <div className="flex flex-wrap gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Minimum</Label>
                  <Input
                    type="number"
                    className="w-28"
                    value={block.settings?.min ?? ''}
                    onChange={(e) =>
                      onPatch({
                        settings: {
                          ...block.settings,
                          min: e.target.value === '' ? undefined : Number(e.target.value),
                        },
                      })
                    }
                    disabled={readOnly}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Maximum</Label>
                  <Input
                    type="number"
                    className="w-28"
                    value={block.settings?.max ?? ''}
                    onChange={(e) =>
                      onPatch({
                        settings: {
                          ...block.settings,
                          max: e.target.value === '' ? undefined : Number(e.target.value),
                        },
                      })
                    }
                    disabled={readOnly}
                  />
                </div>
              </div>
            )}

            {block.kind === 'rating' && (
              <div className="space-y-1">
                <Label className="text-xs">Top of the scale</Label>
                <Select
                  value={String(block.settings?.scale ?? 5)}
                  onValueChange={(v) => onPatch({ settings: { ...block.settings, scale: Number(v) } })}
                  disabled={readOnly}
                >
                  <SelectTrigger className="w-28">
                    <SelectValue>{`1 – ${block.settings?.scale ?? 5}`}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[3, 4, 5, 7, 10].map((n) => (
                      <SelectItem key={n} value={String(n)}>{`1 – ${n}`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {block.kind === 'file' && (
              <div className="space-y-1">
                <Label className="text-xs">How many files</Label>
                <Select
                  value={String(block.settings?.maxFiles ?? 1)}
                  onValueChange={(v) => onPatch({ settings: { ...block.settings, maxFiles: Number(v) } })}
                  disabled={readOnly}
                >
                  <SelectTrigger className="w-28">
                    <SelectValue>{block.settings?.maxFiles ?? 1}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 5, 10].map((n) => (
                      <SelectItem key={n} value={String(n)}>
                        {n}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Up to 10 MB each. Downloads are renamed after the child automatically.
                </p>
              </div>
            )}

            {block.kind === 'file' && (
              <FileTypePicker
                accept={block.settings?.accept ?? []}
                disabled={readOnly}
                onChange={(accept) => onPatch({ settings: { ...block.settings, accept } })}
              />
            )}

            {/* Required — box and word are SIBLINGS, paired by id, not a
                <label> around the box. Radix renders a Checkbox as a <button>,
                a button is a labelable element, and a <label> forwards
                activation to the control it wraps, so the box's click bubbles
                to the label, the label re-fires it at the box, and the two loop
                until the tab stops answering. */}
            {!isSection && (
              <div className="flex w-fit items-center gap-2 text-sm">
                <Checkbox
                  id={`form-block-${block.id}-required`}
                  checked={block.is_required ?? false}
                  onCheckedChange={(v) => onPatch({ is_required: v === true })}
                  disabled={readOnly}
                />
                <label
                  htmlFor={`form-block-${block.id}-required`}
                  className={cn(!readOnly && 'cursor-pointer')}
                >
                  Required
                </label>
              </div>
            )}

            {/* Conditional display */}
            {!isSection && controllers.length > 0 && (
              <div className="rounded-lg border border-dashed border-border p-3">
                {!showCondition && !block.show_when_question_id ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowCondition(true)}
                    disabled={readOnly}
                  >
                    <GitBranch className="mr-2 size-4" />
                    Only show this sometimes
                  </Button>
                ) : (
                  <div className="space-y-2">
                    <p className="text-xs font-medium">Show this question only when…</p>
                    <Select
                      value={block.show_when_question_id ?? 'none'}
                      onValueChange={(v) =>
                        onPatch({
                          show_when_question_id: v === 'none' ? null : v,
                          show_when_values: [],
                        })
                      }
                      disabled={readOnly}
                    >
                      <SelectTrigger>
                        <SelectValue>
                          {controller ? controller.label || 'Untitled question' : 'Always show'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Always show</SelectItem>
                        {controllers.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            {c.label || 'Untitled question'}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    {controller && (
                      <>
                        <p className="text-xs text-muted-foreground">…is answered with any of:</p>
                        <div className="flex flex-wrap gap-2">
                          {controllerChoices.map((choice) => {
                            const on = (block.show_when_values ?? []).includes(choice);
                            return (
                              <button
                                key={choice}
                                type="button"
                                disabled={readOnly}
                                onClick={() =>
                                  onPatch({
                                    show_when_values: on
                                      ? (block.show_when_values ?? []).filter((v) => v !== choice)
                                      : [...(block.show_when_values ?? []), choice],
                                  })
                                }
                                className={cn(
                                  'rounded-full border px-3 py-1 text-xs transition-colors',
                                  on
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border hover:bg-accent',
                                )}
                              >
                                {choice}
                              </button>
                            );
                          })}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          A hidden question is never required. An answer given before it was hidden is
                          discarded, so the export only ever shows what the
                          parent could actually see.
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {!readOnly && (
            <div className="flex shrink-0 flex-col gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Move up"
                disabled={index === 0}
                onClick={() => onMove(-1)}
              >
                <ArrowUp className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Move down"
                disabled={index === total - 1}
                onClick={() => onMove(1)}
              >
                <ArrowDown className="size-4" />
              </Button>
              <Button variant="ghost" size="icon" aria-label="Remove" onClick={onRemove}>
                <Trash2 className="size-4 text-destructive" />
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ChoiceEditor({
  options,
  readOnly,
  onChange,
}: {
  options: string[];
  readOnly: boolean;
  onChange: (options: string[]) => void;
}) {
  return (
    <div className="space-y-2">
      {options.map((option, i) => (
        <div key={i} className="flex items-center gap-2">
          <ChevronDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <Input
            value={option}
            onChange={(e) => onChange(options.map((o, j) => (j === i ? e.target.value : o)))}
            disabled={readOnly}
          />
          {!readOnly && options.length > 1 && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Remove choice ${i + 1}`}
              onClick={() => onChange(options.filter((_, j) => j !== i))}
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        </div>
      ))}
      {!readOnly && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange([...options, `Option ${options.length + 1}`])}
        >
          <Plus className="mr-2 size-4" />
          Add choice
        </Button>
      )}
    </div>
  );
}

/**
 * Which kinds of file a file question takes, as toggle chips.
 *
 * Nothing ticked is "Any file" — the default, and what every question written
 * before this picker existed already means. Ticking a group narrows the parent's
 * picker and the upload action to it; ticking "Any file" clears them all.
 */
function FileTypePicker({
  accept,
  disabled,
  onChange,
}: {
  accept: string[];
  disabled: boolean;
  onChange: (accept: string[]) => void;
}) {
  const chosen = groupsForAccept(accept);
  const toggle = (key: string) => {
    const next = chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key];
    onChange(acceptForGroups(next));
  };
  const chip = (active: boolean) =>
    cn(
      'rounded-full border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-50',
      active
        ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
        : 'bg-card text-muted-foreground hover:text-foreground',
    );

  return (
    <div className="w-full space-y-1.5">
      <Label className="text-xs">Allowed file types</Label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Allowed file types">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={chosen.length === 0}
          onClick={() => onChange([])}
          className={chip(chosen.length === 0)}
        >
          Any file
        </button>
        {FILE_TYPE_GROUPS.map((group) => (
          <button
            key={group.key}
            type="button"
            disabled={disabled}
            aria-pressed={chosen.includes(group.key)}
            onClick={() => toggle(group.key)}
            className={chip(chosen.includes(group.key))}
            title={group.extensions.join(' ')}
          >
            {group.label}
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {chosen.length === 0
          ? 'Parents can send any document, photo, spreadsheet or file.'
          : `Parents can only choose ${acceptForGroups(chosen).join(' ')} files.`}
      </p>
    </div>
  );
}

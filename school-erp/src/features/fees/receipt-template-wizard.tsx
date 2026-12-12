'use client';

import { Check, ChevronLeft, ChevronRight, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { feePrintableHref } from '@/features/fees/printables';
import { RECEIPT_STARTERS, startersFor } from '@/features/fees/receipt-starters';
import { createReceiptTemplate } from '@/features/templates/actions';
import {
  MAPPING_TYPES,
  axesFor,
  mappingTypeWords,
  type MappingType,
} from '@/features/templates/mapping-type';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { PageSize } from '@/types/database';

const SIZES: PageSize[] = ['A4', 'A5', 'A6'];
const STEPS = ['Select Template', 'Map Template', 'Set Autonumbering'] as const;

export interface WizardClass {
  id: string;
  name: string;
}

/**
 * One tickable row — a SINGLE control, not a `<label>` around a `Checkbox`.
 *
 * ── The defect this exists to fix ──────────────────────────────────────────
 * Every row on this step used to be `<label><Checkbox/><span/></label>`. Radix
 * renders the checkbox as a `<button>`, a button is a labelable element, and a
 * `<label>` forwards activation to the control it wraps — so the button's click
 * bubbled to the label, the label re-fired it at the button, and the two looped
 * until the main thread stopped answering. The first tick on "Map Template"
 * froze the tab, which is why the step's mapping could not be used at all.
 *
 * It does not present as an error: the page paints, then nothing responds. The
 * conversion keeps this screen's own markup and swaps only the control, per the
 * ID-card fix — a `<span className="block">` rather than a `<p>`, because the
 * HTML parser re-parents a paragraph inside a button and breaks `truncate` on a
 * server-rendered page.
 */
function TickRow({
  checked,
  onToggle,
  label,
  hint,
  className,
}: {
  checked: boolean;
  onToggle: () => void;
  label: string;
  hint?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className={cn(
        'flex w-full cursor-pointer items-center gap-3 rounded-md border border-border p-3 text-left text-sm hover:bg-accent/40',
        checked && 'border-primary/40 bg-primary/5',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'flex size-4 shrink-0 items-center justify-center rounded-[4px] border',
          checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
        )}
      >
        {checked && <Check className="size-3" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{label}</span>
        {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
      </span>
    </button>
  );
}

/**
 * Adding a fee receipt template.
 *
 * ── Why a wizard and not one long form ──────────────────────────────────────
 * The three decisions are genuinely sequential and each narrows the next: the
 * page size decides which designs are offered, the design is what a school is
 * looking at while it decides who gets it, and the numbering only makes sense
 * once there is a template to number. A single form would show all of it at
 * once and let somebody map classes to a design they have not chosen.
 *
 * ── Why the preview stays on screen after step one ──────────────────────────
 * Steps two and three are decisions ABOUT a document. Ticking eleven classes
 * without being able to see which receipt they are getting is how a school maps
 * the wrong one and finds out at the counter.
 */
export function ReceiptTemplateWizard({
  classes,
  heads = [],
  existingDesigns = 0,
  numbering,
}: {
  classes: WizardClass[];
  /**
   * The fee heads this book may be issued for — 0132's second axis.
   *
   * Defaulted to empty so the head picker simply does not appear for a school
   * whose year has no heads yet, rather than rendering an empty box under a
   * heading that promises a choice.
   */
  heads?: WizardClass[];
  /**
   * How many live receipt designs the school already has.
   *
   * The first design is the school-wide book and may claim nothing. A second
   * that claims nothing leaves which book a receipt comes from to a ranking
   * nobody chose, so from there on the mapping has to say something.
   */
  existingDesigns?: number;
  /** The school's one receipt counter, as it stands. */
  numbering: { preview: string };
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [size, setSize] = useState<PageSize>('A4');
  const [index, setIndex] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pickedHeads, setPickedHeads] = useState<Set<string>>(new Set());
  /**
   * How the new book is addressed — asked before either list, the same question
   * the mapping dialog asks. Null until the school answers, so step two opens
   * on the decision rather than on two lists whose meaning depends on it.
   */
  const [mappingType, setMappingType] = useState<MappingType | null>(null);
  const [name, setName] = useState('');
  const [pending, startTransition] = useTransition();

  // The designs available at this size. Changing the size can leave the
  // carousel pointing past the end, so the index is clamped rather than trusted.
  const available = useMemo(() => startersFor(size), [size]);
  const starter = available[Math.min(index, available.length - 1)] ?? RECEIPT_STARTERS[0];
  const html = useMemo(() => starter.html(size), [starter, size]);

  const defaultName = `${starter.name} · ${size}`;

  /** A kind with no heads to offer has one axis and therefore no question. */
  const offersHeads = heads.length > 0;
  const axes = offersHeads
    ? mappingType
      ? axesFor(mappingType)
      : { classes: false, heads: false }
    : { classes: true, heads: false };

  /*
    What will be SAVED. The unticked axis is dropped rather than sent, so a
    school that tried head-wise, went back and chose class-wise does not create
    a book quietly addressed by both.
  */
  const claimedClasses = axes.classes ? [...picked] : [];
  const claimedHeads = axes.heads ? [...pickedHeads] : [];

  /** Claims nothing, where the school already has a book that serves everything. */
  const unaddressed =
    existingDesigns > 0 && claimedClasses.length === 0 && claimedHeads.length === 0;

  /** The first design in a school may go unaddressed — it IS the school-wide book. */
  const answerRequired = offersHeads && existingDesigns > 0;

  function chooseSize(next: PageSize) {
    setSize(next);
    setIndex(0);
  }

  function create() {
    startTransition(async () => {
      const result = await createReceiptTemplate({
        name: name.trim() || defaultName,
        page_size: size,
        html,
        classIds: claimedClasses,
        headIds: claimedHeads,
      });
      const data = toastResult(result, 'Template created.');
      // Straight into the designer: a starter is a beginning, and the next
      // thing anybody does is put their own school on it.
      if (data) router.push(`/settings/fee-receipt-templates/${data.id}`);
    });
  }

  return (
    <div className="space-y-6">
      {/* ---- The stepper --------------------------------------------- */}
      <ol className="flex items-center justify-center gap-2 sm:gap-6">
        {STEPS.map((label, i) => (
          <li key={label} className="flex flex-1 items-center gap-2 sm:gap-4">
            <div className="flex flex-col items-center gap-1.5">
              <span
                className={cn(
                  'flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition-colors',
                  i < step
                    ? 'bg-primary text-primary-foreground'
                    : i === step
                      ? 'bg-warning text-warning-foreground'
                      : 'bg-muted text-muted-foreground',
                )}
                aria-current={i === step ? 'step' : undefined}
              >
                {i < step ? <Check className="size-4" aria-hidden /> : i + 1}
              </span>
              <span
                className={cn(
                  'text-center text-xs font-medium sm:text-sm',
                  i === step ? 'text-primary-strong' : 'text-muted-foreground',
                )}
              >
                {label}
              </span>
            </div>
            {i < STEPS.length - 1 && (
              <span
                className={cn('h-px flex-1', i < step ? 'bg-primary' : 'bg-border')}
                aria-hidden
              />
            )}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium">Template Sizes</span>
            {SIZES.map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => chooseSize(option)}
                aria-pressed={size === option}
                className={cn(
                  'flex size-11 items-center justify-center rounded-full text-sm font-semibold transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  size === option
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground hover:bg-accent',
                )}
              >
                {option}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-base font-semibold">
                Template {Math.min(index, available.length - 1) + 1} of {available.length}
              </p>
              <p className="text-sm text-muted-foreground">{starter.summary}</p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="icon"
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                disabled={index === 0}
                aria-label="Previous design"
              >
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setIndex((i) => Math.min(available.length - 1, i + 1))}
                disabled={index >= available.length - 1}
                aria-label="Next design"
              >
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </div>
          </div>

          <Preview html={html} copies={starter.copies} />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <Preview html={html} copies={starter.copies} compact />

          {step === 1 ? (
            <section className="space-y-5 rounded-md border border-border p-5">
              <div className="space-y-2">
                <h2 className="text-lg font-semibold">Map Template</h2>
                {/*
                  The same sentence the gallery's mapping dialog uses, because it
                  is the same decision and a school that learns the rule in one
                  place should not have to learn it again in the other. The step
                  used to say "Map Template by Classes", which named the only
                  axis it offered and made the missing one look deliberate.
                */}
                <p className="text-sm text-muted-foreground">
                  First, how is it addressed? A list left untouched under that answer means “any”.
                </p>
              </div>

              {/* The type, before either list — see `mapping-type`. */}
              {offersHeads && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">How is this design used?</p>

                  <div className="grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
                    {MAPPING_TYPES.map((type) => {
                      const copy = mappingTypeWords(
                        type,
                        { one: 'class', many: 'classes', every: 'every class' },
                        'fee head',
                      );
                      const on = mappingType === type;

                      return (
                        <button
                          key={type}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setMappingType(type)}
                          className={cn(
                            'flex w-full flex-col gap-1 rounded-md border p-3 text-left transition-colors',
                            on ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/40',
                          )}
                        >
                          <span className="text-sm font-medium">{copy.label}</span>
                          <span className="text-xs text-muted-foreground">{copy.hint}</span>
                        </button>
                      );
                    })}
                  </div>

                  {!mappingType && (
                    <p className="text-sm text-muted-foreground">
                      {answerRequired
                        ? 'Choose one to see what there is to tick.'
                        : 'Choose one to see what there is to tick. Or leave it unanswered, and this first design serves every class and every head.'}
                    </p>
                  )}

                  {/*
                    Said here rather than only on the disabled Next, so the
                    reader knows what to do about it while still looking at the
                    lists they have to do it in.
                  */}
                  {unaddressed && mappingType && (
                    <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-strong">
                      This school already has a receipt design that serves everything, so this one
                      has to say what it is for. Tick at least one below.
                    </p>
                  )}
                </div>
              )}

              {axes.classes && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Classes</p>
                <p className="text-sm text-muted-foreground">
                  A receipt taken from a student in one of these classes prints on this design.
                </p>

                {classes.length > 0 && (
                  <TickRow
                    checked={picked.size === classes.length}
                    onToggle={() =>
                      setPicked((current) =>
                        current.size === classes.length
                          ? new Set()
                          : new Set(classes.map((row) => row.id)),
                      )
                    }
                    label="Select All"
                  />
                )}

                <div className="grid gap-2 sm:grid-cols-2">
                  {classes.map((klass) => (
                    <TickRow
                      key={klass.id}
                      checked={picked.has(klass.id)}
                      onToggle={() =>
                        setPicked((current) => {
                          const next = new Set(current);
                          if (next.has(klass.id)) next.delete(klass.id);
                          else next.add(klass.id);
                          return next;
                        })
                      }
                      label={klass.name}
                    />
                  ))}
                </div>

                {classes.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    No classes in this academic year yet. The template can still be created and
                    mapped afterwards.
                  </p>
                )}
              </div>
              )}

              {axes.heads && (
                <div className="space-y-2">
                  <p className="text-sm font-medium">Fee heads</p>
                  <p className="text-sm text-muted-foreground">
                    Tick a head to take its money out of the main receipt book — the Transport
                    series a school reconciles at its own desk. Leave them all unticked and this
                    design serves every head.
                  </p>

                  <div className="grid gap-2 sm:grid-cols-2">
                    {heads.map((head) => (
                      <TickRow
                        key={head.id}
                        checked={pickedHeads.has(head.id)}
                        onToggle={() =>
                          setPickedHeads((current) => {
                            const next = new Set(current);
                            if (next.has(head.id)) next.delete(head.id);
                            else next.add(head.id);
                            return next;
                          })
                        }
                        label={head.name}
                      />
                    ))}
                  </div>

                  {/*
                    The one rule a reader cannot guess, in the same words the
                    gallery's dialog uses: the head is written on the receipt
                    ROW, and it is null when the payment settles more than one.
                  */}
                  <p className="text-xs text-muted-foreground">
                    A receipt that settles more than one head has no single head, so it never
                    reaches a head-mapped design. It falls to the class book
                    or the school-wide book.
                  </p>
                </div>
              )}
            </section>
          ) : (
            <section className="space-y-4 rounded-md border border-border p-5">
              <h2 className="text-lg font-semibold">
                Choose the autonumbering to be associated with this template
              </h2>

              {/* One counter, not a list. Shown as the single option it is,
                  rather than as a radio group with one item pretending to be a
                  choice. */}
              <div className="rounded-md border border-border bg-surface/60 p-4">
                <p className="eyebrow">This school&rsquo;s receipt numbering</p>
                <p className="mt-1 font-mono text-lg font-semibold">{numbering.preview}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Every receipt is numbered from this one counter, whichever template it prints
                  on.{' '}
                  <Link href="/settings/numbering" className="underline">
                    Change the prefix or the next number
                  </Link>
                  .
                </p>
              </div>

              <p className="text-sm text-muted-foreground">
                Named sequences — a different series for each template, class or year — will
                come with the Fee Autonumbering Sequence screen. Until then
                there is one series and this template uses it. That is stated
                here rather than offered as a choice that does nothing.
              </p>

              <div className="space-y-1.5">
                <Label htmlFor="template-name">Template name</Label>
                <Input
                  id="template-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={defaultName}
                />
                <p className="text-xs text-muted-foreground">
                  What the office calls it. Left blank it is named “{defaultName}”.
                </p>
              </div>
            </section>
          )}
        </div>
      )}

      {/* ---- Moving between the steps -------------------------------- */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Button variant="ghost" asChild>
          <Link href={feePrintableHref('receipt')}>Cancel</Link>
        </Button>

        <div className="flex gap-2">
          {step > 0 && (
            <Button variant="outline" onClick={() => setStep((s) => s - 1)} disabled={pending}>
              Back
            </Button>
          )}
          {step < STEPS.length - 1 ? (
            /*
              Step two cannot be left unanswered: with no type chosen there is
              no picker on screen, so "Next" would carry a mapping nobody made.
            */
            <Button
              onClick={() => setStep((s) => s + 1)}
              disabled={step === 1 && ((answerRequired && !mappingType) || unaddressed)}
            >
              Next
            </Button>
          ) : (
            <Button onClick={create} disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Create template
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The design, as it will print.
 *
 * `dangerouslySetInnerHTML` on a module constant from this repository — not on
 * anything a user wrote. The designs a school edits afterwards go through
 * `sanitizeTemplateHtml` on save and again on render; this markup never leaves
 * the build.
 */
function Preview({
  html,
  copies,
  compact,
}: {
  html: string;
  copies: string[];
  compact?: boolean;
}) {
  return (
    <figure className="space-y-2">
      <div
        className={cn(
          'overflow-auto rounded-md border border-border bg-white p-4',
          compact ? 'max-h-[32rem]' : 'max-h-[42rem]',
        )}
      >
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </div>
      <figcaption className="text-xs text-muted-foreground">
        {copies.join(' and ')} on one sheet. The {'{{tokens}}'} are filled in when a receipt
        prints, and the single particulars row repeats once per fee head.
      </figcaption>
    </figure>
  );
}

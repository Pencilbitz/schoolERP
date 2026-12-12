'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';

import { School, Tag, Users } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { saveFeeCategory } from '@/features/fees/actions';
import {
  FEE_RAIL,
  FEE_TILE,
  FEE_WASH,
  displayFeeColour,
  isDerivedFeeColour,
  tileInitials,
} from '@/features/fees/colour';
import { describeCollection, type Collected } from '@/features/fees/collection-lock';
import { feeCategorySchema, type FeeCategoryInput } from '@/features/fees/schema';
import {
  LedgerFooter,
  LedgerNote,
  LedgerRow,
  LedgerSheet,
  LedgerStack,
  LedgerText,
  LedgerTextArea,
  LedgerToggle,
} from '@/features/fees/ui';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { StudentFeeCategoryRow } from '@/types/database';

import { ClassMapPicker, type ClassOption } from './class-map-picker';
import { RetireFeeCategory } from './retire-fee-category';

/**
 * The category editor.
 *
 * Ruled rows rather than the ERP's stacked fields: this is the fee module, and
 * a form that looks like the staff form is a form a reader treats like the
 * staff form. The class picker keeps its own legend and takes a full-width row,
 * because a thirteen-class grid squeezed into a right-hand column is a grid
 * nobody can scan.
 *
 * ── What is no longer asked ────────────────────────────────────────────────
 * The tile colour. Six swatches sat between the name and the classes, and the
 * question they asked — which hue is "RTE" — has no right answer and changes
 * nothing about what anyone is charged. The colour is still used, and still
 * earns its place on the grid; it is derived from the name now. See
 * `autoFeeColour`.
 *
 * ── What is asked instead ──────────────────────────────────────────────────
 * Nothing new, but two things are now said out loud on the way past: how many
 * students are in the category, which is the number that makes narrowing the
 * class map a real decision rather than a tick exercise; and how to take one
 * out of use, which had no control anywhere in the product until now.
 *
 * ── The preview ────────────────────────────────────────────────────────────
 * The colour and the two letters stopped being asked for, which left the form
 * describing them in prose — "left blank, the name's initials are used" — and a
 * reader had to save and go back to the grid to find out what the sentence had
 * meant. The band at the top of the form is the card this will BE, drawn live
 * from the fields as they are typed: the hue the name picks, the initials the
 * code resolves to, the classes ticked so far, and the headcount already in it.
 *
 * It is also the only place the derived colour is visible at all. A hue nobody
 * chose and nobody can see is a hue nobody can trust.
 */
export function FeeCategoryForm({
  category,
  classes,
  sessionId,
  mappedClassIds,
  allocated = 0,
  lockedClassIds = [],
  collectedByClass = {},
  canEdit,
}: {
  category: StudentFeeCategoryRow | null;
  classes: ClassOption[];
  sessionId: string;
  mappedClassIds: string[];
  /** Active students in this category, in the selected session. */
  allocated?: number;
  /**
   * Classes that have already been billed from this category's price lists.
   *
   * Unticking one takes the price list away from families who have already paid
   * from it, so those tiles are held down rather than the save refused three
   * fields later — see `collection-lock.ts`. Every other class stays free.
   */
  lockedClassIds?: string[];
  /** What each of those classes has taken, so the note can quote a figure. */
  collectedByClass?: Record<string, Collected>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<FeeCategoryInput>({
    resolver: zodResolver(feeCategorySchema),
    defaultValues: {
      academic_session_id: sessionId,
      class_ids: mappedClassIds,
      name: category?.name ?? '',
      code: category?.code ?? '',
      is_rte: category?.is_rte ?? false,
      description: category?.description ?? '',
    },
  });

  // The picker's own answer, read back for the sheet's shoulder: "6 of 13" is
  // the fact a reader checks before saving, and counting thirteen ticked tiles
  // by eye is exactly the thing they will get wrong.
  const picked = useWatch({ control: form.control, name: 'class_ids' });
  const pickedCount = Array.isArray(picked) ? picked.length : 0;

  // Watched rather than read from `category`, so the preview is the form's
  // current state and not the row as it was loaded — the point of drawing it
  // is to answer "what will this look like" before the save, not after.
  const name = useWatch({ control: form.control, name: 'name' }) ?? '';
  const code = useWatch({ control: form.control, name: 'code' }) ?? '';
  const isRte = Boolean(useWatch({ control: form.control, name: 'is_rte' }));

  function onSubmit(values: FeeCategoryInput) {
    startTransition(async () => {
      const result = await saveFeeCategory(category?.id ?? null, values);
      if (handleActionResult(form, result, { successMessage: 'Category saved.' })) {
        router.push('/fees/categories');
        router.refresh();
      }
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <LedgerStack>
          <CategoryPreview
            name={name}
            code={code}
            isRte={isRte}
            stored={category?.colour ?? null}
            picked={pickedCount}
            classCount={classes.length}
            allocated={allocated}
            retired={Boolean(category?.archived_at)}
            existing={Boolean(category)}
          />

          <LedgerSheet
            accent="emerald"
            icon={<Tag className="size-4.5" aria-hidden />}
            caption="The category"
            note="The name a bursar picks from, and the two letters it is recognised by on a grid."
            aside={
              category && (
                <Button asChild size="sm" variant="outline">
                  <Link href="/fees/categories/assign">
                    <Users className="size-4" aria-hidden />
                    {formatNumber(allocated)} allocated
                  </Link>
                </Button>
              )
            }
          >
            <LedgerText
              control={form.control}
              name="name"
              label="Category name"
              hint="What the school calls this group of students, such as General, RTE or Staff ward."
              placeholder="Day School Fee"
              required
              disabled={!canEdit}
            />
            <LedgerText
              control={form.control}
              name="code"
              label="Code"
              hint="Two letters shown on the tile. Left blank, the name's initials are used."
              placeholder="DS"
              width="xs"
              disabled={!canEdit}
            />

            {/* Flagged rather than matched on the title: a school calling this
                "RTE Quota" or "Right to Education" still gets the treatment the
                statute requires.

                A switch with the answer spelled out beside it, not a lone
                checkbox: this decides whether a category is the statutory one,
                and a bare tick hard right of a wide row is read by its position
                rather than by what it says. */}
            <LedgerToggle
              control={form.control}
              name="is_rte"
              label="Right to Education"
              hint="Marks this as the official RTE category rather than an ordinary one."
              states={{ on: 'Statutory', off: 'Ordinary' }}
              disabled={!canEdit}
            />

            <LedgerTextArea
              control={form.control}
              name="description"
              label="Description"
              hint="Who belongs in it, in one sentence, read by whoever allocates students next year."
              disabled={!canEdit}
            />
          </LedgerSheet>

          <LedgerSheet
            accent="sky"
            icon={<School className="size-4.5" aria-hidden />}
            caption="Where it applies"
            note="A price list is built for one class and one category. A class left unticked here has no price list to build."
            aside={
              classes.length > 0 && (
                // A pill rather than grey text: this is the one number a reader
                // checks before saving, and at 14px muted it was the smallest
                // thing on a sheet whose whole subject it is. Amber at nought,
                // because a category offered nowhere charges nobody.
                <span
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums',
                    pickedCount === 0
                      ? 'border-warning/50 bg-warning-subtle text-warning-strong'
                      : 'border-border bg-surface text-foreground',
                  )}
                >
                  {pickedCount} of {classes.length} {classes.length === 1 ? 'class' : 'classes'}
                </span>
              )
            }
          >
            {/* Said here rather than in the retire sheet: this is the control
                that takes a price list away from a child who is already in the
                category, and the warning is worth nothing further down. */}
            {category && allocated > 0 && (
              <LedgerNote tone="info">
                <strong>{formatNumber(allocated)}</strong> student
                {allocated === 1 ? ' is' : 's are'} charged under this category. Unticking a class
                leaves anyone in it without a price list until one is built elsewhere.
              </LedgerNote>
            )}

            <LedgerRow full>
              <ClassMapPicker
                control={form.control}
                name="class_ids"
                classes={classes}
                disabled={!canEdit}
                legend="Classes"
                description="Select the classes this category is offered for, in the selected session."
                lockedIds={lockedClassIds}
                lockedTitle="Already collected here — this class cannot be unticked."
                lockedNote={
                  <>
                    <strong className="font-semibold">
                      {lockedClassIds.length === 1
                        ? 'One class has already paid from this category'
                        : `${lockedClassIds.length} classes have already paid from this category`}
                    </strong>{' '}
                    and {lockedClassIds.length === 1 ? 'stays' : 'stay'} ticked —{' '}
                    {lockedClassIds
                      .map((id) => {
                        const name = classes.find((row) => row.id === id)?.name ?? 'a class';
                        const taken = collectedByClass[id];
                        return taken ? `${name} (${describeCollection(taken)})` : name;
                      })
                      .join(', ')}
                    . Unticking {lockedClassIds.length === 1 ? 'it' : 'one'} would remove the price
                    list those families were billed from, leaving their receipts pointing at a
                    charge this school no longer makes there.
                  </>
                }
              />
            </LedgerRow>
          </LedgerSheet>

          <LedgerFooter
            label={category ? 'Save category' : 'Create category'}
            pending={pending}
            canEdit={canEdit}
            secondary={
              <Button
                type="button"
                variant="outline"
                onClick={() => router.push('/fees/categories')}
              >
                Cancel
              </Button>
            }
          />

          {/* After the save row, not before it: retiring is the rarer decision
              of the two on this screen, and putting it above Save would make a
              reader step over it every time they edit a description. */}
          {category && (
            <RetireFeeCategory
              id={category.id}
              name={category.name}
              archived={Boolean(category.archived_at)}
              allocated={allocated}
              canEdit={canEdit}
            />
          )}
        </LedgerStack>
      </form>
    </Form>
  );
}

/**
 * The card this category will be, drawn from the form as it stands.
 *
 * ── Why a preview and not another sheet of fields ──────────────────────────
 * Two of the things that decide how this record READS were taken out of the
 * form on purpose — the colour, because which hue "RTE" is has no right answer,
 * and the tile's letters, because the code already answers it. Both are still
 * real, and both were invisible here: the form described them in prose and the
 * reader found out what it had meant by saving and going back to the grid.
 *
 * So they are shown rather than asked. The hue is what `displayFeeColour` will
 * pick from the name being typed, the letters are what `tileInitials` will
 * resolve the code to, and the foot carries the three facts the grid card
 * carries — reach, headcount, state — so the two screens agree before the save
 * rather than after it.
 *
 * ── Why it sits above the fields ───────────────────────────────────────────
 * It is the answer to "which record am I in", which on the edit screen is a
 * question a reader arrives with. Under the fields it would be a summary
 * nobody scrolls to; above them it is the heading the page never had.
 */
function CategoryPreview({
  name,
  code,
  isRte,
  stored,
  picked,
  classCount,
  allocated,
  retired,
  existing,
}: {
  name: string;
  code: string;
  isRte: boolean;
  /** The saved hue, if any. Null on a new category — the name decides. */
  stored: StudentFeeCategoryRow['colour'] | null;
  picked: number;
  classCount: number;
  allocated: number;
  retired: boolean;
  /** False while creating: there is no headcount and no state to report yet. */
  existing: boolean;
}) {
  const shown = name.trim();
  // An empty form has no name to hash, so the placeholder holds still rather
  // than flickering through the palette on the first keystroke.
  const colour = displayFeeColour(stored, shown || 'category');

  return (
    <section className="relative overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <span className={cn('block h-[3px] w-full', FEE_RAIL[colour])} aria-hidden />

      <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4', FEE_WASH[colour])}>
        <span
          className={cn(
            'flex size-12 shrink-0 items-center justify-center rounded-xl text-base font-semibold tracking-wide',
            FEE_TILE[colour],
          )}
          aria-hidden
        >
          {shown || code.trim() ? tileInitials(code.trim() || null, shown) : '—'}
        </span>

        <div className="min-w-0 flex-1">
          <p className="text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
            {existing ? 'Editing' : 'New category'}
          </p>
          <p
            className={cn(
              'truncate text-lg leading-tight font-semibold tracking-tight',
              !shown && 'text-muted-foreground',
            )}
          >
            {shown || 'Untitled category'}
          </p>
          {/* The same second line the grid card carries, so the two agree. */}
          <p className="truncate text-xs text-muted-foreground">
            {code.trim() ? code.trim().toUpperCase() : 'No code'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {isRte && (
            <span className="rounded-full border border-info/40 bg-info-subtle px-2.5 py-1 text-xs font-medium text-info-strong">
              RTE
            </span>
          )}
          {retired && (
            <span className="rounded-full border border-border bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground">
              Retired
            </span>
          )}
        </div>
      </div>

      {/* The same three facts the grid card states, in the same order, so a
          reader moving between the two is reading one thing twice rather than
          two things once. */}
      <dl className="grid grid-cols-2 divide-x divide-border border-t border-border bg-surface/40 sm:grid-cols-3 2xl:grid-fill-3">
        <Fact
          label="Offered in"
          value={classCount === 0 ? '—' : `${picked} of ${classCount}`}
          note={
            classCount === 0
              ? 'No classes in this academic year'
              : picked === 0
                ? 'Charges nobody yet'
                : picked === 1
                  ? 'class'
                  : 'classes'
          }
          warn={classCount > 0 && picked === 0}
        />
        <Fact
          label="Allocated"
          value={existing ? formatNumber(allocated) : '—'}
          note={
            !existing
              ? 'Allocate once it is saved'
              : allocated === 0
                ? 'Nobody is in it'
                : allocated === 1
                  ? 'student'
                  : 'students'
          }
          warn={existing && allocated === 0}
        />
        <Fact
          className="hidden sm:block"
          label="Tile colour"
          value={colour.charAt(0).toUpperCase() + colour.slice(1)}
          note={isDerivedFeeColour(stored) ? 'Taken from the name' : 'Saved on the record'}
        />
      </dl>
    </section>
  );
}

/** One cell of the preview's foot. */
function Fact({
  label,
  value,
  note,
  warn,
  className,
}: {
  label: string;
  value: string;
  note: string;
  warn?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0 px-5 py-2.5', className)}>
      <dt className="truncate text-[0.65rem] font-semibold tracking-[0.1em] text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate text-sm font-semibold tabular-nums">{value}</dd>
      <dd className={cn('truncate text-xs', warn ? 'text-warning-strong' : 'text-muted-foreground/80')}>
        {note}
      </dd>
    </div>
  );
}

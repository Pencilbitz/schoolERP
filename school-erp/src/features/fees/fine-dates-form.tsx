'use client';

import { CalendarClock, Info } from '@/components/icon-set';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { saveFineDueDates } from '@/features/fees/actions';
import { fineStartsOn } from '@/features/fees/fine-policy';
import {
  FINE_DATE_MODES,
  FINE_DATE_MODE_LABELS,
  type FineDueDateInput,
} from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { FeeFineDueDateRow } from '@/types/database';

/**
 * The date a late fee counts from, head by head.
 *
 * ── Why this is on the settings screen and not on the rule ─────────────────
 * It belongs to the HEAD, not to the fine. "Transport is not chased until month
 * end" is true of transport whichever rule is charging it, and a school with
 * three fine rules would otherwise have to say it three times and keep the
 * three in step.
 *
 * ── Why every head is listed, including the ones with no override ──────────
 * A screen showing only the exceptions cannot be read as an answer to "what
 * happens to tuition?" — the reader has to know that absence means the default,
 * and absence is exactly what a half-finished configuration also looks like.
 * Listed, every head states its own answer.
 *
 * ── The preview is the point ───────────────────────────────────────────────
 * "Offset by 14 days" is not a date, and a bursar setting it is picturing one.
 * Each row shows what its rule resolves to against a real due date, computed by
 * `fineStartsOn` — the same function the engine charges from, so the date shown
 * is the date that will be used.
 *
 * ── Why the state is not held here ─────────────────────────────────────────
 * The live panel beside this form charges a sample student through these rules,
 * so it must read them unsaved. One state, owned by the workbench above, passed
 * down — rather than a copy here and a mirror there, which would eventually
 * show a date this form was no longer offering.
 */

/** A due date to resolve the previews against — mid-month, so a clamp shows. */
const SAMPLE_DUE = '2025-06-10';

export function FineDatesForm({
  heads,
  state,
  onChange,
  canEdit,
  dirty = false,
}: {
  heads: { id: string; name: string }[];
  /** Every head, carrying its rule. `installment` is the one that writes nothing. */
  state: Record<string, FineDueDateInput>;
  onChange: (next: Record<string, FineDueDateInput>) => void;
  canEdit: boolean;
  /**
   * Whether the table differs from what is saved. The state is owned above, so
   * this form cannot work it out for itself — and on a page where the panel
   * beside it already moves with every keystroke, a reader has no other way to
   * tell a previewed date from a saved one.
   */
  dirty?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function set(headId: string, patch: Partial<FineDueDateInput>) {
    onChange({ ...state, [headId]: { ...state[headId], ...patch } });
  }

  /**
   * What one head's rule resolves to, through the engine's own function.
   *
   * Shaped as the row the engine reads rather than passed as loose fields, so
   * a mismatch between what this shows and what a family is charged cannot
   * survive a type check.
   */
  function preview(rule: FineDueDateInput): string {
    if (rule.mode === 'installment') return formatDate(SAMPLE_DUE);

    const shaped = {
      id: 'preview',
      school_id: '',
      fee_type_id: rule.fee_type_id,
      mode: rule.mode as 'offset' | 'day_of_month' | 'fixed',
      offset_days: Number(rule.offset_days) || 0,
      day_of_month: Number(rule.day_of_month) || 1,
      fixed_date: (rule.fixed_date as string) || null,
      created_at: '',
      updated_at: '',
    } satisfies FeeFineDueDateRow;

    const resolved = fineStartsOn(SAMPLE_DUE, shaped);
    return resolved ? formatDate(resolved) : '—';
  }

  const overrides = Object.values(state).filter((rule) => rule.mode !== 'installment').length;

  function save() {
    startTransition(async () => {
      const done = toastResult(
        await saveFineDueDates({ rules: Object.values(state) }),
        'Fine dates saved.',
      );
      if (done) router.refresh();
    });
  }

  if (heads.length === 0) {
    return (
      <Card className="relative gap-4 overflow-hidden">
        <span className="absolute inset-x-0 top-0 h-1 bg-primary" aria-hidden />
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-md border border-primary/35 bg-primary-subtle text-primary-subtle-foreground">
              <CalendarClock className="size-4" aria-hidden />
            </span>
            Which date the fine counts from
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="py-6 text-center text-sm text-muted-foreground">
            This school has no fee heads yet. Add them under Fee types, and each one can then be
            fined from its own date.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="relative gap-4 overflow-hidden">
      {/* Primary, because the rows this card moves are tinted primary too — the
          rail and the moved row are the same fact at two sizes. */}
      <span className="absolute inset-x-0 top-0 h-1 bg-primary" aria-hidden />
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span className="flex size-7 items-center justify-center rounded-md border border-primary/35 bg-primary-subtle text-primary-subtle-foreground">
            <CalendarClock className="size-4" aria-hidden />
          </span>
          Which date the fine counts from
        </CardTitle>
        <CardDescription>
          Per head, because it is a fact about the head rather than about any one rule. It never
          moves the due date itself — only the day the penalty starts.
        </CardDescription>
        <CardAction>
          <span className="flex items-center gap-2">
            {dirty && (
              <span className="rounded-md border border-warning/45 bg-warning-subtle/50 px-1.5 py-0.5 text-xs font-medium text-warning-strong">
                Unsaved
              </span>
            )}
            <span className="text-xs font-medium text-muted-foreground">
              {overrides === 0
                ? 'All on the instalment date'
                : `${overrides} of ${heads.length} moved`}
            </span>
          </span>
        </CardAction>
      </CardHeader>

      <CardContent className="space-y-3">
        <div className="overflow-hidden rounded-lg border border-border">
          {heads.map((head, index) => {
            const rule = state[head.id];
            const moved = rule.mode !== 'installment';

            return (
              <div
                key={head.id}
                className={cn(
                  'grid gap-x-6 gap-y-2 p-3 lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]',
                  index > 0 && 'border-t border-border',
                  moved && 'bg-primary-subtle/25',
                )}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-medium">{head.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {moved
                      ? `Due ${formatDate(SAMPLE_DUE)} → fined from ${preview(rule)}.`
                      : 'Fined from the instalment’s own due date — the default.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    value={rule.mode}
                    disabled={!canEdit}
                    onValueChange={(next) =>
                      set(head.id, { mode: next as FineDueDateInput['mode'] })
                    }
                  >
                    <SelectTrigger
                      className="w-[15rem] bg-background"
                      aria-label={`${head.name} — fine counts from`}
                    >
                      {/* The label is passed rather than left to `SelectValue`
                          to read it off the selected item: with the content
                          unmounted — which it is until the menu is first opened
                          — nothing has registered its text yet, and the trigger
                          renders blank. A row of blank triggers is exactly the
                          half-configured look this screen is written against. */}
                      <SelectValue>{FINE_DATE_MODE_LABELS[rule.mode ?? 'installment']}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {FINE_DATE_MODES.map((mode) => (
                        <SelectItem key={mode} value={mode}>
                          {FINE_DATE_MODE_LABELS[mode]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {rule.mode === 'offset' && (
                    <>
                      <Input
                        aria-label={`${head.name} — days after the due date`}
                        className="w-20 bg-background"
                        inputMode="numeric"
                        value={String(rule.offset_days ?? 0)}
                        disabled={!canEdit}
                        onChange={(event) => set(head.id, { offset_days: event.target.value })}
                      />
                      <span className="text-xs text-muted-foreground">
                        days (negative starts it earlier)
                      </span>
                    </>
                  )}

                  {rule.mode === 'day_of_month' && (
                    <>
                      <Input
                        aria-label={`${head.name} — day of the month`}
                        className="w-20 bg-background"
                        inputMode="numeric"
                        value={String(rule.day_of_month ?? 1)}
                        disabled={!canEdit}
                        onChange={(event) => set(head.id, { day_of_month: event.target.value })}
                      />
                      <span className="text-xs text-muted-foreground">
                        of the month it falls due in
                      </span>
                    </>
                  )}

                  {rule.mode === 'fixed' && (
                    <Input
                      aria-label={`${head.name} — fine starts on`}
                      className="w-44 bg-background"
                      type="date"
                      value={(rule.fixed_date as string) ?? ''}
                      disabled={!canEdit}
                      onChange={(event) => set(head.id, { fixed_date: event.target.value })}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <p className="flex items-start gap-2 rounded-lg border border-info/45 bg-info-subtle/45 p-3 text-sm text-info-strong">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This moves the penalty, never the bill. “Overdue” on the dues register, the
            challan and the fee card all keep counting from the instalment’s
            own due date. That is what the family was told, and what they are
            holding a copy of.
          </span>
        </p>

        {canEdit && (
          <div className="flex items-center justify-end gap-3">
            {dirty && (
              <span className="text-xs text-muted-foreground">
                The panel is showing these dates, but the school is not charging them yet.
              </span>
            )}
            <Button type="button" onClick={save} disabled={pending}>
              {pending ? 'Saving…' : 'Save fine dates'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

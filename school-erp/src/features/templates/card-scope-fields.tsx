'use client';

import { CalendarRange, Check, Layers } from '@/components/icons';
import { Label } from '@/components/ui/label';
import { FILTER_SELECT } from '@/features/exams/grading-ui';
import { cn } from '@/lib/utils';

/**
 * What a report card is for — asked as a level, then as a list.
 *
 * ── Why a level is asked before anything else ─────────────────────────────
 * The dialog used to ask Term and Assessment as two independent dropdowns,
 * each defaulting to "every". That is the shape of the DATA and not the shape
 * of the decision: a school does not think "every term, the Half-Yearly", it
 * thinks "this is my term card" or "this is my card for the two unit tests".
 * Worse, the two-dropdown form let somebody name a term AND an assessment,
 * which is a claim with a redundant half — an assessment already sits in a
 * term — and then wonder why narrowing the term changed nothing.
 *
 * So the level is the first question, and it decides which lists are asked
 * for at all:
 *
 *   Term level        which terms, which classes.
 *   Assessment level  which term (to narrow the list), which assessments
 *                     within it, which classes.
 *
 * ── Why the term is a FILTER at assessment level, not a claim ─────────────
 * Naming the assessments already pins the term — `resolveCard` scores a card
 * that names this assessment at 4 and ignores the term axis entirely. Storing
 * the term as well would be a second claim that can go stale the moment an
 * assessment is moved between terms, and it would show up in the overlap rule
 * as a conflict the person cannot see the cause of. So the dropdown narrows
 * the list on screen and is not saved.
 *
 * ── Why several assessments ───────────────────────────────────────────────
 * 0575. One design across the three unit tests, instead of three copies of it
 * that drift apart the first time somebody fixes a typo in one.
 */

export type ScopeLevel = 'term' | 'assessment';

/**
 * A term and the assessments under it — the minimum the picker needs.
 *
 * Its own type rather than `MappingTerm` from the mapping loader, because two
 * screens feed this: the mapping board (which has the full MappingTerm, and it
 * fits structurally) and the gallery page, which would otherwise have to
 * invent `hasTermCard` flags it has no use for just to satisfy the import.
 */
export interface ScopeTerm {
  id: string;
  name: string;
  assessments: { id: string; name: string }[];
}

export interface CardScope {
  level: ScopeLevel;
  /** Term level: the terms claimed. Empty means every term. */
  termIds: string[];
  /** Assessment level: the assessments claimed. Empty means every one. */
  examIds: string[];
  /** Assessment level only — narrows the list on screen; never saved. */
  termFilter: string;
}

/** What the scope means for the two columns a save writes. */
export const scopeClaim = (scope: CardScope) =>
  scope.level === 'term'
    ? { termIds: scope.termIds, examIds: [] }
    : { termIds: [], examIds: scope.examIds };

/**
 * The scope a stored design is already on.
 *
 * A design naming assessments is at assessment level whatever else it says —
 * that claim is the specific one, and it is what the resolver will score on.
 */
export function scopeOfCard(
  termIds: string[],
  examIds: string[],
  terms: ScopeTerm[],
): CardScope {
  if (examIds.length > 0) {
    const owner = terms.find((term) =>
      term.assessments.some((row) => row.id === examIds[0]),
    );
    return { level: 'assessment', termIds: [], examIds, termFilter: owner?.id ?? '' };
  }
  return { level: 'term', termIds, examIds: [], termFilter: '' };
}

export function CardScopeFields({
  terms,
  scope,
  onChange,
  disabled,
}: {
  terms: ScopeTerm[];
  scope: CardScope;
  onChange: (next: CardScope) => void;
  disabled?: boolean;
}) {
  const filtered =
    scope.termFilter === ''
      ? terms
      : terms.filter((term) => term.id === scope.termFilter);
  const assessments = filtered.flatMap((term) =>
    term.assessments.map((row) => ({ ...row, termName: term.name })),
  );

  const toggle = (list: string[], id: string) =>
    list.includes(id) ? list.filter((value) => value !== id) : [...list, id];

  return (
    <div className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">What is this card for?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {(
            [
              {
                key: 'term' as const,
                icon: CalendarRange,
                title: 'A whole term',
                hint: 'Every assessment in the terms you pick prints this design.',
              },
              {
                key: 'assessment' as const,
                icon: Layers,
                title: 'Particular assessments',
                hint: 'Only the ones you tick, and you may tick more than one.',
              },
            ]
          ).map((option) => {
            const on = scope.level === option.key;
            return (
              <button
                key={option.key}
                type="button"
                disabled={disabled}
                aria-pressed={on}
                onClick={() => {
                  // Re-pressing the level you are on must not wipe the ticks —
                  // a no-op click that empties a claim is how a card quietly
                  // widens to "every assessment" without anybody choosing it.
                  if (option.key === scope.level) return;
                  onChange({ ...scope, level: option.key, termIds: [], examIds: [] });
                }}
                className={cn(
                  'rounded-lg border p-3 text-left transition-all',
                  on
                    ? 'border-2 border-primary bg-primary-subtle/30'
                    : 'border-border hover:border-primary/50',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                <span className="flex items-center gap-2 text-sm font-medium">
                  <option.icon className="size-4 shrink-0 text-primary-strong" aria-hidden />
                  {option.title}
                  {on && <Check className="ml-auto size-4 text-primary-strong" aria-hidden />}
                </span>
                <span className="mt-1 block text-xs leading-snug text-muted-foreground">
                  {option.hint}
                </span>
              </button>
            );
          })}
        </div>
      </fieldset>

      {scope.level === 'term' ? (
        <TickList
          label="Which terms?"
          hint="Tick none and it serves every term."
          empty="No terms in this session yet."
          options={terms.map((term) => ({ id: term.id, label: term.name }))}
          chosen={scope.termIds}
          disabled={disabled}
          onToggle={(id) => onChange({ ...scope, termIds: toggle(scope.termIds, id) })}
        />
      ) : (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="scope-term-filter">Which term are they in?</Label>
            <select
              id="scope-term-filter"
              value={scope.termFilter}
              disabled={disabled}
              onChange={(event) => onChange({ ...scope, termFilter: event.target.value })}
              className={FILTER_SELECT}
            >
              <option value="">Every term — show all assessments</option>
              {terms.map((term) => (
                <option key={term.id} value={term.id}>
                  {term.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Only narrows the list below. The assessments you tick are what is saved — an
              assessment already sits in a term, so the term is not claimed twice.
            </p>
          </div>

          <TickList
            label="Which assessments?"
            hint="Tick as many as share this design. Tick none and it serves every assessment."
            empty={
              scope.termFilter === ''
                ? 'No assessments in this session yet.'
                : 'That term has no assessments yet.'
            }
            options={assessments.map((row) => ({
              id: row.id,
              label: row.name,
              note: scope.termFilter === '' ? row.termName : undefined,
            }))}
            chosen={scope.examIds}
            disabled={disabled}
            onToggle={(id) => onChange({ ...scope, examIds: toggle(scope.examIds, id) })}
          />
        </div>
      )}
    </div>
  );
}

function TickList({
  label,
  hint,
  empty,
  options,
  chosen,
  disabled,
  onToggle,
}: {
  label: string;
  hint: string;
  empty: string;
  options: { id: string; label: string; note?: string }[];
  chosen: string[];
  disabled?: boolean;
  onToggle: (id: string) => void;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <p className="text-xs text-muted-foreground">
        {hint}
        {chosen.length > 0 && (
          <span className="ml-1.5 font-medium text-foreground">
            {chosen.length} ticked.
          </span>
        )}
      </p>

      {options.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <div className="grid max-h-48 gap-1.5 overflow-y-auto rounded-lg border border-border p-2 sm:grid-cols-2">
          {options.map((option) => {
            const on = chosen.includes(option.id);
            return (
              <label
                key={option.id}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm',
                  on ? 'bg-primary-subtle/40' : 'hover:bg-muted',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
              >
                {/*
                  A NATIVE checkbox, deliberately. A `<label>` wrapping a Radix
                  `Checkbox` or `Switch` hangs the tab — those render a
                  `<button>`, the label re-fires activation at it, and the two
                  loop until the main thread stops answering. A native input is
                  the one control a label may legally wrap, so do not "tidy"
                  this into the design-system component without also unwrapping
                  the label.
                */}
                <input
                  type="checkbox"
                  checked={on}
                  disabled={disabled}
                  onChange={() => onToggle(option.id)}
                  className="size-4 shrink-0 accent-primary"
                />
                <span className="min-w-0 flex-1 truncate">{option.label}</span>
                {option.note && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">{option.note}</span>
                )}
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

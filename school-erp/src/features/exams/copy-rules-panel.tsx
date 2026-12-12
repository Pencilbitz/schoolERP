'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, Copy, Info, Loader2 } from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { copyResultRules } from '@/features/exams/masters-actions';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface CopyTarget {
  id: string;
  name: string;
  /** Whether it already states something of its own — a copy overwrites it. */
  hasOwn: boolean;
}

type PartKey = 'scale' | 'pass' | 'rank';

const PARTS: { key: PartKey; label: string; hint: string }[] = [
  { key: 'scale', label: 'Grading scale', hint: 'Which letters it prints, and how it rounds.' },
  /*
    Not "and rounding". Rounding rides on the grading SCALE since 0573/0574, so
    copying a pass rule never carried it — the label was describing the row this
    action writes rather than what the school would get.
  */
  { key: 'pass', label: 'Pass rule', hint: 'Pass mark, grace, compartments, verdict labels.' },
  { key: 'rank', label: 'Rank rule', hint: 'Whether it ranks, and against whom.' },
];

/**
 * "The same rules, for these classes too."
 *
 * ── Why this is on every scope page ───────────────────────────────────────
 * The rules are per-class by design, and a school states them per-school in
 * practice: one pass mark for the primary block, another for the seniors. The
 * honest workflow is therefore "set it once, then say who else". Without this
 * that is fourteen pages of retyping, and the typo lands in the fourteenth.
 *
 * ── Why it says what it will overwrite, by name ───────────────────────────
 * A target that already states its own rule loses it. Naming those targets
 * before the confirmation is the difference between a copy and an accident —
 * and it is the same list the person would otherwise have to check by opening
 * every class.
 */
export function CopyRulesPanel({
  from,
  fromLabel,
  classes,
  exams,
  terms,
  /** A term can only be handed a grading scale — see the action. */
  canEdit,
}: {
  from: { termId?: string | null; classId?: string | null; examId?: string | null };
  fromLabel: string;
  classes: CopyTarget[];
  exams: CopyTarget[];
  terms: CopyTarget[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [parts, setParts] = useState<Record<PartKey, boolean>>({
    scale: true,
    pass: true,
    rank: true,
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);

  const key = (kind: 'class' | 'exam' | 'term', id: string) => `${kind}:${id}`;

  const toggle = (id: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const chosen = useMemo(() => {
    const ids = [...picked];
    return {
      classIds: ids.filter((id) => id.startsWith('class:')).map((id) => id.slice(6)),
      examIds: ids.filter((id) => id.startsWith('exam:')).map((id) => id.slice(5)),
      termIds: ids.filter((id) => id.startsWith('term:')).map((id) => id.slice(5)),
    };
  }, [picked]);

  const total = chosen.classIds.length + chosen.examIds.length + chosen.termIds.length;

  const overwriting = useMemo(() => {
    const named: string[] = [];
    for (const target of classes) if (picked.has(key('class', target.id)) && target.hasOwn) named.push(target.name);
    for (const target of exams) if (picked.has(key('exam', target.id)) && target.hasOwn) named.push(target.name);
    for (const target of terms) if (picked.has(key('term', target.id)) && target.hasOwn) named.push(target.name);
    return named;
  }, [classes, exams, terms, picked]);

  const onlyScale = !parts.pass && !parts.rank;

  async function copy() {
    setPending(true);
    const result = await copyResultRules({
      from,
      targets: chosen,
      parts,
    });

    /*
      The success line names what did NOT travel. A rule the source has never
      saved does not exist to be copied — the engine falls back to its own
      defaults — and reporting a flat "copied" over that is how somebody comes
      to believe fourteen classes carry a pass mark that was never written.
    */
    const skipped = result.ok ? (result.data?.skipped ?? []) : [];
    toastResult(
      result,
      result.ok
        ? skipped.length === 0
          ? `Copied to ${total === 1 ? '1 place' : `${total} places`}.`
          : `Copied to ${total === 1 ? '1 place' : `${total} places`} — but ${skipped.join(' and ')} ${skipped.length === 1 ? 'has' : 'have'} never been saved here, so ${skipped.length === 1 ? 'it' : 'they'} did not travel.`
        : undefined,
    );
    setPending(false);
    if (result.ok) {
      setPicked(new Set());
      setOpen(false);
      router.refresh();
    }
  }

  if (!canEdit) return null;

  return (
    <section className="panel">
      <Crown tone="sky" />
      <PanelHead
        tone="sky"
        icon={Copy}
        title="Use these rules somewhere else"
        hint={`Copy what ${fromLabel} does onto other classes and assessments, instead of typing it again.`}
      />

      <div className="space-y-4 p-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">What to copy</legend>
          <div className="grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
            {PARTS.map((part) => (
              <Tickable
                key={part.key}
                on={parts[part.key]}
                onToggle={() =>
                  setParts((current) => ({ ...current, [part.key]: !current[part.key] }))
                }
                className="items-start p-2.5"
              >
                <span className="min-w-0 text-left">
                  <span className="block font-medium">{part.label}</span>
                  <span className="block text-xs text-muted-foreground">{part.hint}</span>
                </span>
              </Tickable>
            ))}
          </div>
        </fieldset>

        <TargetGroup
          title="Classes"
          targets={classes}
          picked={picked}
          onToggle={(id) => toggle(key('class', id))}
          keyOf={(id) => key('class', id)}
          onAll={(ids, on) =>
            setPicked((current) => {
              const next = new Set(current);
              for (const id of ids) {
                if (on) next.add(key('class', id));
                else next.delete(key('class', id));
              }
              return next;
            })
          }
        />

        <TargetGroup
          title="Assessments"
          targets={exams}
          picked={picked}
          onToggle={(id) => toggle(key('exam', id))}
          keyOf={(id) => key('exam', id)}
          onAll={(ids, on) =>
            setPicked((current) => {
              const next = new Set(current);
              for (const id of ids) {
                if (on) next.add(key('exam', id));
                else next.delete(key('exam', id));
              }
              return next;
            })
          }
        />

        {onlyScale && terms.length > 0 && (
          <TargetGroup
            title="Terms"
            note="A term can be handed a grading scale only, so it appears while nothing else is ticked."
            targets={terms}
            picked={picked}
            onToggle={(id) => toggle(key('term', id))}
            keyOf={(id) => key('term', id)}
            onAll={(ids, on) =>
              setPicked((current) => {
                const next = new Set(current);
                for (const id of ids) {
                  if (on) next.add(key('term', id));
                  else next.delete(key('term', id));
                }
                return next;
              })
            }
          />
        )}

        {overwriting.length > 0 && (
          <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
            <Info className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
            <span>
              <span className="font-medium text-warning-strong">
                {overwriting.length === 1
                  ? 'One of these already has rules of its own'
                  : `${overwriting.length} of these already have rules of their own`}
              </span>{' '}
              — {overwriting.slice(0, 6).join(', ')}
              {overwriting.length > 6 ? ` and ${overwriting.length - 6} more` : ''}. Copying
              replaces what they say now.
            </span>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface/50 px-4 py-3">
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title={`Copy to ${total === 1 ? '1 place' : `${total} places`}?`}
          description={
            <>
              <p>
                Each one gets its own copy of {fromLabel}&rsquo;s rules and stops following the
                rule above — including when that changes later.
              </p>
              {overwriting.length > 0 && (
                <p className="mt-2">
                  {overwriting.length === 1 ? 'One target' : `${overwriting.length} targets`} will
                  lose the rules they state now: {overwriting.slice(0, 6).join(', ')}
                  {overwriting.length > 6 ? '…' : ''}.
                </p>
              )}
            </>
          }
          confirmLabel="Copy the rules"
          onConfirm={copy}
        />

        <Button type="button" size="sm" disabled={total === 0 || pending} onClick={() => setOpen(true)}>
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
          Copy to {total === 0 ? 'selected' : total} {total === 1 ? 'place' : 'places'}
        </Button>

        {total > 0 && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
            Clear
          </Button>
        )}
      </div>
    </section>
  );
}

function TargetGroup({
  title,
  note,
  targets,
  picked,
  keyOf,
  onToggle,
  onAll,
}: {
  title: string;
  note?: string;
  targets: CopyTarget[];
  picked: Set<string>;
  keyOf: (id: string) => string;
  onToggle: (id: string) => void;
  onAll: (ids: string[], on: boolean) => void;
}) {
  if (targets.length === 0) return null;
  const allOn = targets.every((target) => picked.has(keyOf(target.id)));

  return (
    <fieldset className="space-y-2">
      <legend className="flex w-full items-center gap-2 text-sm font-medium">
        {title}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="ml-auto h-7"
          onClick={() => onAll(targets.map((target) => target.id), !allOn)}
        >
          {allOn ? 'None' : 'All'}
        </Button>
      </legend>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}

      <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        {targets.map((target) => {
          const on = picked.has(keyOf(target.id));
          return (
            <Tickable
              key={target.id}
              on={on}
              onToggle={() => onToggle(target.id)}
              className="items-center px-2.5 py-2"
            >
              <span className="min-w-0 flex-1 truncate text-left">{target.name}</span>
              {target.hasOwn && (
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  has its own
                </Badge>
              )}
            </Tickable>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * A tick and its label, as ONE control.
 *
 * ── Why this is not `<label><Checkbox/>…</label>` ─────────────────────────
 * It was, and it froze the page. Radix's `Checkbox` renders a `<button>`, a
 * button is a labelable element, and a label forwards activation to the
 * control it wraps — so the button's own click bubbled to the label, the label
 * re-fired it at the button, and the two of them looped until the main thread
 * stopped answering. Chrome reported it as every subsequent script timing out,
 * which reads exactly like a hung server.
 *
 * One button, drawn with its own box. No nested interactive element, nothing
 * to forward to, and `role="checkbox"` with `aria-checked` keeps it what it
 * says it is for a screen reader.
 */
function Tickable({
  on,
  onToggle,
  className,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      onClick={onToggle}
      className={cn(
        'flex w-full cursor-pointer gap-2 rounded-lg border text-sm transition-colors',
        on ? 'border-sky-500 bg-surface/60' : 'border-border hover:border-sky-400/60',
        className,
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
          on ? 'border-sky-500 bg-sky-500 text-white' : 'border-input',
        )}
        aria-hidden
      >
        {on && <Check className="size-3" />}
      </span>
      {children}
    </button>
  );
}

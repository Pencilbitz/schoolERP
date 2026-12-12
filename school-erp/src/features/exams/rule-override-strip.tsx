import Link from 'next/link';

import { Layers } from '@/components/icons';
import type { ScopeRow } from '@/features/exams/rule-index';
import { cn } from '@/lib/utils';

/**
 * Who does this rule differently — said on the rule's own page.
 *
 * The overview tab answers "where is each rule set" for everything at once;
 * this strip answers the narrower question the rule page raises the moment a
 * scope is being edited: is anyone else off the common rule, and am I looking
 * at one of them? Each chip is a link to that scope ON THIS PAGE, so touring
 * the overrides never leaves the rule being toured.
 */
export function RuleOverrideStrip({
  base,
  what,
  overrides,
  current,
}: {
  base: string;
  what: string;
  overrides: (ScopeRow & { kind: 'class' | 'exam' })[];
  current: { classId?: string | null; examId?: string | null };
}) {
  if (overrides.length === 0) {
    return (
      <p className="rounded-card border border-border bg-surface/60 px-4 py-2.5 text-sm text-muted-foreground">
        Nothing overrides the school&rsquo;s {what} — every class and assessment follows it.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface/60 px-4 py-2.5">
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Layers className="size-4 shrink-0" aria-hidden />
        {overrides.length === 1 ? 'One scope states' : `${overrides.length} scopes state`} a {what}{' '}
        of {overrides.length === 1 ? 'its' : 'their'} own:
      </p>
      {overrides.map((row) => {
        const here =
          (row.kind === 'class' && row.id === current.classId) ||
          (row.kind === 'exam' && row.id === current.examId);
        return (
          <Link
            key={`${row.kind}:${row.id}`}
            href={`${base}?${row.kind}=${row.id}`}
            aria-current={here ? 'page' : undefined}
            className={cn(
              'rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
              here
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {row.name}
          </Link>
        );
      })}
    </div>
  );
}

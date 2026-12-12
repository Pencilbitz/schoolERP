'use client';

import { X } from '@/components/icon-set';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const ANY = '__any__';

/**
 * The class scope, as a control rather than a hand-typed query string.
 *
 * It writes to the URL and lets the server re-render, which is what makes the
 * scope shareable and what keeps the tab strip's links honest: the strip copies
 * `class` and `section` across a tab change, so a nurse who has narrowed to 9-A
 * stays in 9-A when they move from the visit log to the immunization list.
 *
 * Choosing a class clears the section, because "A" means nothing on its own and
 * a section left over from the previous class silently empties the screen.
 */
export function HealthScopeFilter({
  classes,
  sectionsByClass,
  className,
  section,
}: {
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  className: string | null;
  section: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  function apply(next: { className?: string | null; section?: string | null }) {
    const query = new URLSearchParams(params.toString());
    const target = 'className' in next ? next.className : className;
    const targetSection = 'className' in next ? null : next.section;

    if (target) query.set('class', target);
    else query.delete('class');

    if (targetSection) query.set('section', targetSection);
    else query.delete('section');

    const search = query.toString();
    router.push(search ? `${pathname}?${search}` : pathname, { scroll: false });
  }

  const sections = className ? (sectionsByClass[className] ?? []) : [];
  const scoped = Boolean(className || section);

  const cleared = new URLSearchParams(params.toString());
  cleared.delete('class');
  cleared.delete('section');
  const clearedSearch = cleared.toString();

  return (
    <div className="flex flex-wrap items-end gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-3">
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground" htmlFor="health-scope-class">
          Class
        </Label>
        <Select
          value={className ?? ANY}
          onValueChange={(value) => apply({ className: value === ANY ? null : value })}
        >
          <SelectTrigger id="health-scope-class" className="w-44">
            <SelectValue placeholder="Whole school" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>Whole school</SelectItem>
            {classes.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground" htmlFor="health-scope-section">
          Section
        </Label>
        <Select
          value={section ?? ANY}
          disabled={!className || sections.length === 0}
          onValueChange={(value) => apply({ section: value === ANY ? null : value })}
        >
          <SelectTrigger id="health-scope-section" className="w-36">
            <SelectValue placeholder="All sections" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>All sections</SelectItem>
            {sections.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {scoped && (
        <Button asChild size="sm" variant="ghost">
          <Link href={clearedSearch ? `${pathname}?${clearedSearch}` : pathname} scroll={false}>
            <X className="size-4" aria-hidden />
            Clear
          </Link>
        </Button>
      )}
    </div>
  );
}

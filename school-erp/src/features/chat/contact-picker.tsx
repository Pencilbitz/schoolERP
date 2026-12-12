'use client';

import { Check, GraduationCap, Loader2, Search, UserRound, Users, X } from '@/components/icon-set';
import { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import type {
  ChatClassFilterOption,
  ChatContact,
  ChatContactFilters,
  FamilyRelation,
  SearchContactsFn,
} from '@/features/chat/queries';
import { FAMILY_DIRECTORY_LIMIT } from '@/features/chat/schema';
import { cn } from '@/lib/utils';

/** Wait this long after the last keystroke before asking the server. */
const DEBOUNCE_MS = 200;

type Filter = 'all' | 'staff' | 'parent';

/**
 * The buckets, in the order an administrator thinks about them.
 *
 * No "Students": schools hand out parent logins, so a child is reached through
 * their parents — and every parent row below names the child, the class and
 * the roll number, which is how the school actually knows the family.
 */
const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'Everyone' },
  { value: 'staff', label: 'Staff' },
  { value: 'parent', label: 'Parents' },
];

const TILE = {
  staff: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  parent: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
} as const;

const RELATION_LABEL: Record<FamilyRelation, string> = {
  father: 'Father',
  mother: 'Mother',
  guardian: 'Guardian',
};

const RELATION_BADGE: Record<FamilyRelation, string> = {
  father: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  mother: 'bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300',
  guardian: 'bg-muted text-muted-foreground',
};

/** A native select, sized to sit three abreast in the dialog header. */
const FILTER_SELECT =
  'h-8 min-w-0 flex-1 rounded-lg border border-border/80 bg-background px-2 text-[11px] font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50';

/** "Aarav Kumar · Grade 1 - A · Roll 12" — the child a parent row is about. */
export function familyLine(family: NonNullable<ChatContact['family']>): string {
  const parts = [family.studentName, family.classLabel];
  if (family.rollNo !== null) parts.push(`Roll ${family.rollNo}`);
  return parts.join(' · ');
}

/**
 * Shared recipient picker: starting a dm, picking group members, adding a
 * member to an existing group.
 *
 * It opens on a *directory* rather than on an empty search box, and the
 * buckets are the server's: colleagues from `chat_directory` (0300), parents
 * from `chat_family_directory` (0631) — one row per parent per child.
 */
export function ContactPicker({
  open,
  onOpenChange,
  searchContacts,
  onPick,
  onPickMany,
  multiple = false,
  title = 'New conversation',
  description = 'Pick who you want to message.',
  excludeIds,
  curated = false,
  classFilters,
  initialFilter = 'all',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  searchContacts: SearchContactsFn;
  /** Single-pick mode: fires per selection. Ignored when `multiple` is set. */
  onPick?: (contact: ChatContact) => void;
  /** Multi-pick mode: fires once, with everything ticked, when the reader confirms. */
  onPickMany?: (contacts: ChatContact[]) => void;
  /**
   * Tick several people and confirm once. Adding five members used to mean
   * opening this dialog five times and typing five searches, because every
   * pick closed it.
   */
  multiple?: boolean;
  title?: string;
  description?: string;
  /** Already-picked/already-member ids to hide from results. */
  excludeIds?: string[];
  /**
   * The server already decided the buckets, their order and their headings —
   * render them as given and drop the filter chips. The parent portal's
   * directory (`chat_parent_directory`, 0404) is four buckets that mean
   * nothing without the reader's own children in them, so the rows arrive
   * carrying their own `groupLabel` and `detail`.
   */
  curated?: boolean;
  /**
   * The year's classes and sections, for the Parents filters. Absent, the
   * class and section filters are not offered (relation still is).
   */
  classFilters?: ChatClassFilterOption[];
  /** Which bucket the dialog opens on. */
  initialFilter?: Filter;
}) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [relation, setRelation] = useState<FamilyRelation | ''>('');
  const [results, setResults] = useState<ChatContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<ChatContact[]>([]);

  const trimmed = query.trim();
  const parentFilters = !curated && filter === 'parent';

  // No minimum length: an empty query is a browse. `open` is a dependency so
  // re-opening the dialog re-reads the directory rather than showing whoever
  // was on screen when it was last closed.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // The spinner is raised inside the debounce rather than at the top of the
    // effect: every keystroke would otherwise flash the list to a spinner and
    // back, and the lint rule against setState in an effect body is pointing
    // at exactly that.
    const timer = window.setTimeout(() => {
      setLoading(true);
      void (async () => {
        const filters: ChatContactFilters | undefined = parentFilters
          ? {
              classId: classId || undefined,
              sectionId: sectionId || undefined,
              relation: relation || undefined,
            }
          : undefined;
        const result = await searchContacts(trimmed, filter, filters);
        if (cancelled) return;
        setResults(result.ok ? result.data : []);
        setLoading(false);
      })();
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, filter, classId, sectionId, relation, parentFilters, open, searchContacts]);

  const selectedIds = useMemo(() => new Set(selected.map((person) => person.id)), [selected]);

  const visible = useMemo(
    () => results.filter((person) => !excludeIds?.includes(person.id)),
    [results, excludeIds],
  );

  const parentRowCount = useMemo(() => results.filter((p) => p.family).length, [results]);

  /** One per person: a parent of two children is two rows and one recipient. */
  const visiblePeople = useMemo(() => {
    const seen = new Set<string>();
    return visible.filter((person) => (seen.has(person.id) ? false : (seen.add(person.id), true)));
  }, [visible]);

  const unselectedVisible = visiblePeople.filter((person) => !selectedIds.has(person.id));

  const sections = useMemo(() => {
    // Group CONSECUTIVE rows: the server's ordering is the bucket order (and,
    // for parents, class → section → roll), so a run of rows sharing a key is
    // a section. Grouping with a map would re-order what the server decided.
    const out: { key: string; heading: string; tile: string; people: ChatContact[] }[] = [];
    for (const person of visible) {
      let key: string;
      let heading: string;
      let tile: string;
      if (curated) {
        key = person.groupKey;
        heading = person.groupLabel ?? '';
        tile = TILE.staff;
      } else if (person.family) {
        key = `parent:${person.family.classLabel}`;
        heading = `Parents · ${person.family.classLabel}`;
        tile = TILE.parent;
      } else {
        key = 'staff';
        heading = 'Staff';
        tile = TILE.staff;
      }
      const last = out.at(-1);
      if (last && last.key === key) last.people.push(person);
      else out.push({ key, heading, tile, people: [person] });
    }
    return out;
  }, [curated, visible]);

  const sectionsOfClass = classFilters?.find((c) => c.id === classId)?.sections ?? [];
  const anyParentFilter = Boolean(classId || sectionId || relation);

  function reset() {
    setQuery('');
    setFilter(initialFilter);
    setClassId('');
    setSectionId('');
    setRelation('');
    setSelected([]);
    setResults([]);
    // Back to the opening state, spinner included: without this a second
    // opening renders "Nobody to show here" for the length of the debounce
    // before the directory arrives.
    setLoading(true);
  }

  function toggle(person: ChatContact) {
    if (!multiple) {
      onPick?.(person);
      return;
    }
    setSelected((previous) =>
      previous.some((p) => p.id === person.id)
        ? previous.filter((p) => p.id !== person.id)
        : [...previous, person],
    );
  }

  function selectAllShown() {
    setSelected((previous) => [...previous, ...unselectedVisible]);
  }

  function confirm() {
    onPickMany?.(selected);
    reset();
    onOpenChange(false);
  }

  const emptyHint = (() => {
    if (trimmed) return curated ? 'Try fewer letters.' : 'Try fewer letters, or a different group.';
    if (curated) {
      // Almost always this, and it is the school's to fix: staff records
      // without a login cannot be messaged at all.
      return 'Your school has not opened chat to families yet, or your child’s teachers have no portal login. The office can set this up.';
    }
    if (filter === 'parent') {
      return anyParentFilter
        ? 'No parent with a login matches these filters. A parent appears once their login is made and their child is active this year.'
        : 'No parent you can message yet. A parent appears once their login is made and their child is active this year.';
    }
    if (filter === 'staff') return 'No staff you can message.';
    return 'There is no one at your school you can message yet.';
  })();

  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
      title={title}
      description={description}
      className="sm:max-w-lg"
      commandProps={{ shouldFilter: false }}
    >
      {/*
        A visible heading, not just the screen-reader one CommandDialog
        provides: the dialog used to open as a bare search box with no
        statement of what picking somebody would do.
      */}
      <div className="border-b border-border/80 px-4 pt-4 pb-3">
        <p className="text-sm font-extrabold">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        {/* No chips in curated mode: the buckets below ARE the filter. */}
        {!curated && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {FILTERS.map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setFilter(option.value)}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11px] font-bold transition-colors',
                  filter === option.value
                    ? 'border-emerald-500/50 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'border-border/80 text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}

        {parentFilters && (
          <div className="mt-2.5 flex items-center gap-1.5">
            {classFilters && classFilters.length > 0 && (
              <>
                <select
                  aria-label="Class"
                  value={classId}
                  onChange={(event) => {
                    setClassId(event.target.value);
                    setSectionId('');
                  }}
                  className={FILTER_SELECT}
                >
                  <option value="">All classes</option>
                  {classFilters.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Section"
                  value={sectionId}
                  onChange={(event) => setSectionId(event.target.value)}
                  disabled={!classId || sectionsOfClass.length === 0}
                  className={FILTER_SELECT}
                >
                  <option value="">All sections</option>
                  {sectionsOfClass.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <select
              aria-label="Relation"
              value={relation}
              onChange={(event) => setRelation(event.target.value as FamilyRelation | '')}
              className={FILTER_SELECT}
            >
              <option value="">Father & mother</option>
              <option value="father">Fathers</option>
              <option value="mother">Mothers</option>
              <option value="guardian">Guardians</option>
            </select>
            {anyParentFilter && (
              <button
                type="button"
                onClick={() => {
                  setClassId('');
                  setSectionId('');
                  setRelation('');
                }}
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                aria-label="Clear filters"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </div>
        )}
      </div>

      <CommandInput
        placeholder={
          filter === 'staff' || curated
            ? 'Search by name…'
            : 'Search parent or child name, admission or roll no…'
        }
        value={query}
        onValueChange={setQuery}
      />
      <CommandList className="max-h-80">
        {loading && (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
          </div>
        )}

        {!loading && visible.length === 0 && (
          <CommandEmpty className="px-6 py-10 text-center">
            <div className="mx-auto mb-2 flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
              <Search className="size-5" aria-hidden />
            </div>
            <p className="text-sm font-bold">
              {trimmed ? `No one matches “${trimmed}”` : 'Nobody to show here'}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">{emptyHint}</p>
          </CommandEmpty>
        )}

        {!loading && !curated && parentRowCount >= FAMILY_DIRECTORY_LIMIT && (
          <p className="px-4 pt-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
            Showing the first {FAMILY_DIRECTORY_LIMIT} parents.{' '}
            {parentFilters ? 'Pick a class to see the rest.' : 'Open Parents and pick a class to see the rest.'}
          </p>
        )}

        {!loading &&
          sections.map((section) => (
            <CommandGroup key={section.key} heading={`${section.heading} (${section.people.length})`}>
              {section.people.map((person) => {
                const isSelected = selectedIds.has(person.id);
                const family = person.family;
                const rowKey = person.rowKey ?? person.id;
                return (
                  <CommandItem key={rowKey} value={rowKey} onSelect={() => toggle(person)} className="gap-3">
                    <span
                      className={cn(
                        'flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-extrabold',
                        section.tile,
                      )}
                      aria-hidden
                    >
                      {person.fullName.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-bold">{person.fullName}</span>
                        {family && (
                          <span
                            className={cn(
                              'shrink-0 rounded px-1.5 py-px text-[9.5px] font-extrabold tracking-wide uppercase',
                              RELATION_BADGE[family.relation],
                            )}
                          >
                            {RELATION_LABEL[family.relation]}
                          </span>
                        )}
                      </p>
                      {/*
                        A parent row says which child it is about — the name,
                        the class and the roll number the school knows the
                        family by. A staff row says what the person is to this
                        reader, or failing that their role.
                      */}
                      <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                        {family ? (
                          <>
                            <GraduationCap className="size-3 shrink-0" aria-hidden />
                            <span className="truncate">{familyLine(family)}</span>
                          </>
                        ) : (
                          <>
                            {curated ? (
                              <Users className="size-3 shrink-0" aria-hidden />
                            ) : (
                              <UserRound className="size-3 shrink-0" aria-hidden />
                            )}
                            {person.detail ? (
                              <span className="truncate">{person.detail}</span>
                            ) : (
                              <span className="truncate capitalize">{person.role.replace(/_/g, ' ')}</span>
                            )}
                          </>
                        )}
                      </p>
                    </div>
                    {multiple && (
                      <span
                        className={cn(
                          'flex size-5 shrink-0 items-center justify-center rounded-md border transition-colors',
                          isSelected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-background',
                        )}
                        aria-hidden
                      >
                        {isSelected && <Check className="size-3.5" />}
                      </span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}
      </CommandList>

      {multiple && (
        <div className="flex items-center justify-between gap-3 border-t border-border/80 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <p className="text-xs font-semibold text-muted-foreground">
              {selected.length === 0 ? 'Tick everyone you want to add.' : `${selected.length} selected`}
            </p>
            {/* Filter to a class, then take the lot: a group of 1 - A's
                parents is one click, not forty. */}
            {!loading && unselectedVisible.length > 1 && (
              <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={selectAllShown}>
                Select all {unselectedVisible.length}
              </Button>
            )}
          </div>
          <Button type="button" size="sm" onClick={confirm} disabled={selected.length === 0}>
            Add {selected.length > 0 ? selected.length : ''}
          </Button>
        </div>
      )}
    </CommandDialog>
  );
}

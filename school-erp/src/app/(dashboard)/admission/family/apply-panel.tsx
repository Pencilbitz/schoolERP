'use client';

import { Loader2, Plus, Search, Trash2, UserRoundPlus, Users } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { notifyActionFailure } from '@/components/feedback/notice';
import { applyForFamily, searchFamilySources } from '@/features/admission/family/actions';
import type { FamilySource } from '@/features/admission/family/actions';
import type { FamilyKind } from '@/features/family/types';
import { GENDERS } from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * Applying for a child of a family the school already has.
 *
 * ── Why the family is chosen before the child is typed ────────────────────
 * The order is the counter's order. A parent does not arrive saying "I would
 * like to apply"; they arrive saying "my son is in Class VI here and I want to
 * put his sister in". Choosing the family first means the eight fields the
 * school already holds — both parents, the mobile, the email, the address — are
 * never typed again, and never typed DIFFERENTLY, which is the thing that
 * breaks every later attempt to recognise the two children as one family.
 *
 * ── Why one form does both one child and six ──────────────────────────────
 * There is no "bulk mode". The sheet starts with one row, and Add another child
 * makes it two. A separate bulk screen would be the same eight copied fields
 * and the same three typed ones, arranged differently, and the office would
 * have to decide which screen it was on before it knew how many children the
 * family had — which it often does not until the parent says.
 *
 * ── What is deliberately not offered here ─────────────────────────────────
 * Everything else on the admission form. This creates the record at the stage
 * the school starts records at, with the family on it, and hands over: the
 * documents, the fee, the entrance test and the twenty custom questions belong
 * on the record's own workspace, where they already work. A second full
 * admission form maintained here would be a second admission form to keep
 * correct.
 */

interface ChildRow {
  /** Local only — React needs a stable key while rows are added and removed. */
  uid: number;
  student_name: string;
  class_applied: string;
  section: string;
  dob: string;
  gender: string;
}

let nextUid = 1;

function emptyChild(): ChildRow {
  return { uid: nextUid++, student_name: '', class_applied: '', section: '', dob: '', gender: '' };
}

const KIND_WORDS: Record<
  FamilyKind,
  { source: string; placeholder: string; empty: string; noun: string }
> = {
  sibling: {
    source: 'the child already studying here',
    placeholder: 'Name, admission number or a parent’s name',
    empty: 'No enrolled student matches that. Try the admission number, or a parent’s name.',
    noun: 'brother or sister',
  },
  staff_child: {
    source: 'the member of staff',
    placeholder: 'Name or employee number',
    empty: 'No member of staff matches that. Try the employee number.',
    noun: 'child',
  },
};

export function ApplyPanel({
  kind,
  classes,
  sectionsByClass,
  canEdit,
}: {
  kind: FamilyKind;
  classes: string[];
  sectionsByClass: Record<string, string[]>;
  canEdit: boolean;
}) {
  const words = KIND_WORDS[kind];

  const [term, setTerm] = useState('');
  const [results, setResults] = useState<FamilySource[] | null>(null);
  const [source, setSource] = useState<FamilySource | null>(null);
  const [children, setChildren] = useState<ChildRow[]>([emptyChild()]);

  const [searching, startSearch] = useTransition();
  const [saving, startSave] = useTransition();

  function search() {
    startSearch(async () => {
      const result = await searchFamilySources({ kind, term });
      if (!result.ok) {
        notifyActionFailure(result, { title: 'That search could not be run just now.' });
        return;
      }
      setResults(result.data);
    });
  }

  function patch(uid: number, changes: Partial<ChildRow>) {
    setChildren((rows) => rows.map((row) => (row.uid === uid ? { ...row, ...changes } : row)));
  }

  /**
   * A row nobody has typed into is not an error, it is a row nobody has typed
   * into yet — and the sheet always carries a spare. Submitting them would fail
   * the whole request on the name rule and create none of the filled rows,
   * which is exactly what it did before this line existed.
   */
  const filled = children.filter((row) => row.student_name.trim().length > 0);

  function submit() {
    if (!source || filled.length === 0) return;
    startSave(async () => {
      const result = await applyForFamily({
        kind,
        sourceId: source.id,
        children: filled.map(({ student_name, class_applied, section, dob, gender }) => ({
          student_name,
          class_applied,
          section,
          dob,
          gender,
        })),
      });

      if (!result.ok) {
        notifyActionFailure(result, { title: 'Those applications could not be created just now.' });
        return;
      }

      // Named and explained — a bulk write that says "done" while quietly
      // leaving two of six behind is found out a week later.
      for (const row of result.data.blocked) {
        toast.warning(`${row.name} was not added — ${row.reason}.`);
      }

      if (result.data.created > 0) {
        toast.success(
          result.data.created === 1
            ? 'One application created, with the family already on it.'
            : `${result.data.created} applications created, with the family already on each.`,
        );
        setChildren([emptyChild()]);
        setSource(null);
        setResults(null);
        setTerm('');
      }
    });
  }

  const ready = Boolean(source) && filled.length > 0 && canEdit;

  return (
    <div className="space-y-5">
      {/* ---- 1. The family ------------------------------------------------ */}
      <section className="rounded-lg border p-4">
        <div className="flex items-start gap-2">
          <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">
              1. Find {words.source}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              The parents’ names, the mobile, the email and the address are copied from this
              record onto every application below. That way the two children
              are recognised as one family afterwards.
            </p>

            <div className="mt-3 flex flex-wrap gap-2">
              <Input
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    search();
                  }
                }}
                placeholder={words.placeholder}
                className="max-w-sm"
                disabled={!canEdit}
              />
              <Button variant="outline" onClick={search} disabled={searching || !canEdit}>
                {searching ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Search className="size-4" aria-hidden />
                )}
                Search
              </Button>
            </div>

            {source ? (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-info/40 bg-info-subtle/40 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{source.name}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[source.detail, source.ref].filter(Boolean).join(' · ') || '—'}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[
                      source.fatherName && `Father: ${source.fatherName}`,
                      source.motherName && `Mother: ${source.motherName}`,
                      source.phone,
                      source.email,
                    ]
                      .filter(Boolean)
                      .join(' · ') ||
                      // Said rather than left blank: an application copied from
                      // a record that holds nothing will match nothing later,
                      // and the moment to find that out is now.
                      'This record holds no parent name, mobile or email to copy.'}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setSource(null)}>
                  Change
                </Button>
              </div>
            ) : (
              results !== null && (
                <div className="mt-3 space-y-1.5">
                  {results.length === 0 && (
                    <p className="text-xs text-muted-foreground">{words.empty}</p>
                  )}
                  {results.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setSource(row)}
                      className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border bg-background p-2.5 text-left hover:bg-accent"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{row.name}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {[row.detail, row.ref].filter(Boolean).join(' · ') || '—'}
                        </p>
                      </div>
                      <Badge variant="outline">Choose</Badge>
                    </button>
                  ))}
                </div>
              )
            )}
          </div>
        </div>
      </section>

      {/* ---- 2. The children ---------------------------------------------- */}
      <section className={cn('rounded-lg border p-4', !source && 'opacity-60')}>
        <div className="flex items-start gap-2">
          <UserRoundPlus className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">2. Who is applying</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              One row per {words.noun}. Only the name is needed — everything else can be filled in
              on the record afterwards.
            </p>

            <div className="mt-3 space-y-3">
              {children.map((row, index) => {
                const sections = sectionsByClass[row.class_applied] ?? [];
                return (
                  <div
                    key={row.uid}
                    className="grid gap-2 rounded-lg border bg-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-5"
                  >
                    <div className="lg:col-span-2">
                      <Label htmlFor={`name-${row.uid}`} className="text-xs">
                        Child’s name
                      </Label>
                      <Input
                        id={`name-${row.uid}`}
                        value={row.student_name}
                        onChange={(event) => patch(row.uid, { student_name: event.target.value })}
                        placeholder="Full name"
                        disabled={!source || !canEdit}
                      />
                    </div>

                    <div>
                      <Label className="text-xs">Class</Label>
                      <Select
                        value={row.class_applied || undefined}
                        onValueChange={(value) =>
                          // The section belongs to the class. Keeping the old
                          // one would post a section that class does not have.
                          patch(row.uid, { class_applied: value, section: '' })
                        }
                        disabled={!source || !canEdit}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Not decided" />
                        </SelectTrigger>
                        <SelectContent>
                          {classes.map((name) => (
                            <SelectItem key={name} value={name}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <Label className="text-xs">Section</Label>
                      <Select
                        value={row.section || undefined}
                        onValueChange={(value) => patch(row.uid, { section: value })}
                        disabled={!source || !canEdit || sections.length === 0}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={sections.length ? 'Any' : '—'} />
                        </SelectTrigger>
                        <SelectContent>
                          {sections.map((name) => (
                            <SelectItem key={name} value={name}>
                              {name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="flex items-end gap-2">
                      <div className="flex-1">
                        <Label htmlFor={`dob-${row.uid}`} className="text-xs">
                          Date of birth
                        </Label>
                        <Input
                          id={`dob-${row.uid}`}
                          type="date"
                          value={row.dob}
                          onChange={(event) => patch(row.uid, { dob: event.target.value })}
                          disabled={!source || !canEdit}
                        />
                      </div>
                      {children.length > 1 && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove row ${index + 1}`}
                          onClick={() =>
                            setChildren((rows) => rows.filter((item) => item.uid !== row.uid))
                          }
                          disabled={!canEdit}
                        >
                          <Trash2 className="size-4" aria-hidden />
                        </Button>
                      )}
                    </div>

                    <div className="lg:col-span-1">
                      <Label className="text-xs">Gender</Label>
                      <Select
                        value={row.gender || undefined}
                        onValueChange={(value) => patch(row.uid, { gender: value })}
                        disabled={!source || !canEdit}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder="Not said" />
                        </SelectTrigger>
                        <SelectContent>
                          {GENDERS.map((value) => (
                            <SelectItem key={value} value={value}>
                              {value}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setChildren((rows) => [...rows, emptyChild()])}
                disabled={!source || !canEdit || children.length >= 20}
              >
                <Plus className="size-4" aria-hidden />
                Add another child
              </Button>
              <Button onClick={submit} disabled={!ready || saving}>
                {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Create{' '}
                {filled.length <= 1 ? 'the application' : `${filled.length} applications`}
              </Button>
            </div>

            <p className="mt-2 text-xs text-muted-foreground">
              Each record is created at the stage this school starts records at, already confirmed
              as {kind === 'sibling' ? 'a sibling' : 'a staff child'} of the family above. No fee
              concession and no seat is applied — that stays the school’s decision.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

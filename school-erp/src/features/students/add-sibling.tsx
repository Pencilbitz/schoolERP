'use client';

import { Loader2, Search } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { notifyActionFailure } from '@/components/feedback/notice';
import { addExternalSibling, linkSibling, mergeSiblingDetails } from '@/features/students/actions';
import { GENDER_OPTIONS } from '@/features/students/fields';
import { MERGE_ROWS } from '@/features/students/sibling-fields';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface Candidate {
  id: string;
  name: string;
  admissionNo: string | null;
  classSection: string | null;
  details: Record<string, string>;
}

/**
 * Adding a sibling.
 *
 * ── Why linking and merging are one screen ──────────────────────────────────
 * Two children of one family are usually entered by two different people on two
 * different days, and their parents end up spelt two ways with two phone
 * numbers. Linking them is the moment somebody notices — and the only moment
 * they have both versions side by side and can say which is right.
 *
 * ── Why nothing is merged by default ────────────────────────────────────────
 * Neither record is authoritative. The elder child may carry the father's
 * correct mobile and the younger the correct email. So merging is opt-in per
 * field, and the link is written whether or not anything is copied — a family
 * connection is worth recording even when nobody has time to reconcile the
 * spelling.
 */
export function AddSibling({
  studentId,
  studentName,
  current,
  candidates,
  term,
}: {
  studentId: string;
  studentName: string;
  /** This student's own parent details, to compare against. */
  current: Record<string, string>;
  candidates: Candidate[];
  term: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [inSchool, setInSchool] = useState<'yes' | 'no' | null>(null);
  const [search, setSearch] = useState(term);
  const [picked, setPicked] = useState<Candidate | null>(null);

  // Which side each field takes. Unset means "leave this student's value be",
  // which is why the default is an empty map rather than every row pre-chosen.
  const [chosen, setChosen] = useState<Record<string, 'mine' | 'theirs'>>({});
  const [mergeFather, setMergeFather] = useState(true);
  const [mergeMother, setMergeMother] = useState(true);

  const [external, setExternal] = useState({
    name: '',
    gender: '',
    dob: '',
    institution: '',
    course: '',
  });

  function runSearch() {
    const query = new URLSearchParams();
    if (search.trim()) query.set('q', search.trim());
    router.push(`?${query.toString()}`);
  }

  function submitLink() {
    if (!picked) return;

    startTransition(async () => {
      const linked = await linkSibling(studentId, picked.id);
      if (!linked.ok) {
        notifyActionFailure(linked);
        return;
      }

      // Only the rows where the OTHER record was chosen are copied — "keep
      // mine" needs no write, and writing it anyway would touch a field nobody
      // asked to change.
      const values: Record<string, string> = {};
      for (const [key, side] of Object.entries(chosen)) {
        if (side !== 'theirs') continue;
        const who = key.startsWith('father_') ? 'father' : 'mother';
        if (who === 'father' && !mergeFather) continue;
        if (who === 'mother' && !mergeMother) continue;
        values[key] = picked.details[key] ?? '';
      }

      if (Object.keys(values).length > 0) {
        const merged = await mergeSiblingDetails(studentId, values);
        if (!merged.ok) {
          toast.error(`Linked, but the details could not be copied: ${merged.error}`);
          router.push(`/students/${studentId}?tab=siblings`);
          return;
        }
        toast.success(
          `${picked.name} linked, and ${Object.keys(values).length} field${
            Object.keys(values).length === 1 ? '' : 's'
          } copied across.`,
        );
      } else {
        toast.success(`${picked.name} linked.`);
      }

      router.push(`/students/${studentId}?tab=siblings`);
      router.refresh();
    });
  }

  function submitExternal() {
    startTransition(async () => {
      const done = toastResult(
        await addExternalSibling({ student_id: studentId, ...external }),
        'Sibling recorded.',
      );
      if (done) {
        router.push(`/students/${studentId}?tab=siblings`);
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-6">
      <fieldset className="flex flex-wrap items-center gap-6 rounded-lg border border-border bg-surface/60 p-4">
        <legend className="sr-only">Where is the sibling</legend>
        <p className="font-medium">Is the sibling currently studying in this school?</p>
        {(['yes', 'no'] as const).map((value) => (
          <label key={value} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name="in-school"
              checked={inSchool === value}
              onChange={() => setInSchool(value)}
              className="size-4 accent-primary"
            />
            {value === 'yes' ? 'Yes' : 'No'}
          </label>
        ))}
      </fieldset>

      {inSchool === 'yes' && (
        <>
          <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border p-3">
            <div className="min-w-64 flex-1 space-y-1">
              <Label className="text-xs text-muted-foreground">
                Search by student name or admission number
              </Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    runSearch();
                  }}
                  className="h-9 w-full rounded-md border border-input bg-background pl-8 text-sm"
                />
              </div>
            </div>
            <Button type="button" onClick={runSearch} variant="outline">
              Search
            </Button>
          </div>

          {candidates.length > 0 && (
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
              {candidates.map((candidate) => (
                <li key={candidate.id}>
                  <button
                    type="button"
                    onClick={() => setPicked(candidate)}
                    className={cn(
                      'w-full rounded-lg border p-3 text-left transition-colors',
                      picked?.id === candidate.id
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-accent/50',
                    )}
                  >
                    <p className="font-medium">{candidate.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {candidate.admissionNo ?? '—'}
                      {candidate.classSection && ` · ${candidate.classSection}`}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {term && candidates.length === 0 && (
            <p className="rounded-lg border border-border px-4 py-6 text-center text-sm text-muted-foreground">
              Nobody else on the roll matches “{term}”.
            </p>
          )}

          {picked && (
            <>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[46rem] text-sm">
                  <thead>
                    <tr className="bg-muted/60 text-left">
                      <th className="px-4 py-3 font-medium">Parent detail</th>
                      <th className="px-4 py-3 font-medium">
                        {studentName}
                        <span className="block text-xs font-normal text-muted-foreground">
                          this student
                        </span>
                      </th>
                      <th className="px-4 py-3 font-medium">
                        {picked.name}
                        <span className="block text-xs font-normal text-muted-foreground">
                          the sibling being linked
                        </span>
                      </th>
                    </tr>
                  </thead>

                  {(
                    [
                      ['father', 'Father', mergeFather, setMergeFather],
                      ['mother', 'Mother', mergeMother, setMergeMother],
                    ] as const
                  ).map(([who, label, on, setOn]) => (
                    <tbody key={who} className="divide-y divide-border border-t border-border">
                      <tr className="bg-muted/30">
                        <td colSpan={3} className="px-4 py-2.5">
                          {/* Tick and text are SIBLINGS, not nested. Radix
                              renders the Checkbox as a <button>, and a
                              <label> wrapping one forwards every activation
                              back into it until the tab stops answering — see
                              `Tickable` in components/shared/board-atoms. */}
                          <div className="flex items-center gap-2 font-medium">
                            <Checkbox
                              id={`merge-${who}`}
                              checked={on}
                              onCheckedChange={(next) => setOn(next === true)}
                            />
                            <label
                              htmlFor={`merge-${who}`}
                              className="min-w-0 flex-1 cursor-pointer"
                            >
                              Reconcile {label.toLowerCase()}’s details
                            </label>
                          </div>
                        </td>
                      </tr>

                      {on &&
                        MERGE_ROWS.map((row) => {
                          const key = `${who}_${row.key}`;
                          const mine = current[key] ?? '';
                          const theirs = picked.details[key] ?? '';
                          // A row where both sides agree, or where neither has
                          // anything, is nothing to decide. Showing it would
                          // bury the four rows that differ under seventeen that
                          // do not.
                          if (mine === theirs) return null;

                          return (
                            <tr key={key}>
                              <td className="px-4 py-2 text-muted-foreground">{row.label}</td>
                              <Side
                                name={key}
                                value={mine}
                                selected={(chosen[key] ?? 'mine') === 'mine'}
                                onSelect={() => setChosen({ ...chosen, [key]: 'mine' })}
                              />
                              <Side
                                name={key}
                                value={theirs}
                                selected={chosen[key] === 'theirs'}
                                onSelect={() => setChosen({ ...chosen, [key]: 'theirs' })}
                              />
                            </tr>
                          );
                        })}
                    </tbody>
                  ))}
                </table>
              </div>

              <p className="text-xs text-muted-foreground">
                Rows where both records already agree are not shown. Nothing is copied unless you
                pick the other side — and the link is recorded either way.
              </p>
            </>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => router.back()} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submitLink} disabled={pending || !picked}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Link {picked ? picked.name : 'sibling'}
            </Button>
          </div>
        </>
      )}

      {inSchool === 'no' && (
        <>
          <div className="grid gap-4 rounded-lg border border-border p-4 sm:grid-cols-3 2xl:grid-fill-3">
            <Text
              label="Name"
              required
              value={external.name}
              onChange={(value) => setExternal({ ...external, name: value })}
            />
            <div className="space-y-1.5">
              <Label>Gender</Label>
              <Select
                value={external.gender}
                onValueChange={(value) => setExternal({ ...external, gender: value })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Not said" />
                </SelectTrigger>
                <SelectContent>
                  {GENDER_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Text
              label="Date of birth"
              type="date"
              value={external.dob}
              onChange={(value) => setExternal({ ...external, dob: value })}
            />
            <Text
              label="Institution / organisation"
              value={external.institution}
              onChange={(value) => setExternal({ ...external, institution: value })}
            />
            <Text
              label="Course / designation"
              value={external.course}
              onChange={(value) => setExternal({ ...external, course: value })}
            />
          </div>

          <p className="text-xs text-muted-foreground">
            This sibling is not a student here, so there is no record to link to. These
            five fields are all the school will know about them.
          </p>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => router.back()} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={submitExternal} disabled={pending || external.name.trim().length === 0}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function Side({
  name,
  value,
  selected,
  onSelect,
}: {
  name: string;
  value: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <td className={cn('px-4 py-2', selected && 'bg-primary/5')}>
      <label className="flex cursor-pointer items-center gap-2">
        <input
          type="radio"
          name={name}
          checked={selected}
          onChange={onSelect}
          disabled={!value}
          className="size-4 shrink-0 accent-primary"
        />
        <span className={cn(!value && 'text-muted-foreground italic')}>{value || 'blank'}</span>
      </label>
    </td>
  );
}

function Text({
  label,
  value,
  onChange,
  type = 'text',
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label>
        {label}
        {required && <span className="text-destructive"> *</span>}
      </Label>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
      />
    </div>
  );
}

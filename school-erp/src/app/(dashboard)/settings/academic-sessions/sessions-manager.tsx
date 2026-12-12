'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CalendarCheck,
  CheckCircle2,
  Copy,
  DoorOpen,
  Link2,
  Loader2,
  Pencil,
  Plus,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { DateField, SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import {
  activateSession,
  copySessionStructure,
  createAcademicSession,
  updateAcademicSession,
} from '@/features/academics/actions';
import {
  academicSessionSchema,
  copySessionStructureSchema,
  type AcademicSessionInput,
  type CopySessionStructureInput,
} from '@/features/academics/schema';
import { nextSessionDraft, placeSession } from '@/features/academics/session-continuity';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { AcademicSessionRow } from '@/types/database';

/**
 * A session is in one of three states, and each owns a colour: the year the
 * school is running, a year open for admissions, and a year that is neither.
 * The palette is the dashboard's tile palette — emerald for identity, blue for
 * note — so a rail means the same thing on every screen that uses one.
 */
const TONES = {
  active: { rail: 'bg-primary', wash: 'bg-primary-subtle text-primary-subtle-foreground' },
  open: { rail: 'bg-info', wash: 'bg-info-subtle text-info-strong' },
  past: { rail: 'bg-border', wash: 'bg-muted text-muted-foreground' },
} as const;

interface SessionsManagerProps {
  sessions: AcademicSessionRow[];
  classCounts: Record<string, number>;
  canEdit: boolean;
}

export function SessionsManager({ sessions, classCounts, canEdit }: SessionsManagerProps) {
  const router = useRouter();
  const [editing, setEditing] = useState<AcademicSessionRow | null>(null);
  const [copyingInto, setCopyingInto] = useState<AcademicSessionRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const active = sessions.find((row) => row.is_active) ?? null;
  // A session with no classes has nothing to give.
  const donors = sessions.filter((row) => (classCounts[row.id] ?? 0) > 0);

  async function handleActivate(row: AcademicSessionRow) {
    setBusyId(row.id);
    toastResult(await activateSession(row.id), `${row.name} is now the active session.`);
    setBusyId(null);
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex justify-end">
          <Button onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            New session
          </Button>
        </div>
      )}

      {sessions.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title="No academic sessions yet"
          description="Create an academic year such as 2025-2026. Classes, students and admissions all belong to it."
          action={
            canEdit ? (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                Create session
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {sessions.map((row, index) => {
            const tone = TONES[row.is_active ? 'active' : row.admission_enabled ? 'open' : 'past'];

            return (
              <Card
                key={row.id}
                className={cn(
                  'relative overflow-hidden transition-colors',
                  row.is_active ? 'border-primary/45 bg-primary-subtle/35' : 'hover:bg-accent/20',
                )}
                style={{ animationDelay: `${Math.min(index, 8) * 35}ms` }}
              >
                {/* The colour down the left edge is the card's state, readable
                    before a single word is: emerald is this year, blue is a
                    year taking admissions, grey is one that is neither. Same
                    rail the dashboard tiles use, for the same reason. */}
                <span className={cn('absolute inset-y-0 left-0 w-1', tone.rail)} aria-hidden />

                <CardContent className="space-y-3 pl-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span
                        className={cn(
                          'flex size-9 shrink-0 items-center justify-center rounded-md',
                          tone.wash,
                        )}
                        aria-hidden
                      >
                        <CalendarCheck className="size-[1.125rem]" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate font-semibold tracking-tight">{row.name}</p>
                        <p className="truncate text-sm text-muted-foreground tabular-nums">
                          {row.start_date || row.end_date
                            ? `${formatDate(row.start_date)} – ${formatDate(row.end_date)}`
                            : 'No dates set'}
                        </p>
                      </div>
                    </div>
                    {row.is_active && (
                      <Badge className="shrink-0 gap-1">
                        <CheckCircle2 className="size-3" aria-hidden />
                        Active
                      </Badge>
                    )}
                  </div>

                  {/* Ahead of everything else on the card, because switching the
                      year is the one action here with school-wide consequences —
                      and because it is a radio button wearing a button's clothes:
                      turning one on turns the others off. Saying whose place it
                      takes is what makes that legible before the click. */}
                  {canEdit && !row.is_active && (
                    <div className="space-y-1">
                      <Button
                        className="w-full"
                        onClick={() => handleActivate(row)}
                        disabled={busyId === row.id}
                      >
                        {busyId === row.id && (
                          <Loader2 className="size-4 animate-spin" aria-hidden />
                        )}
                        Make active
                      </Button>
                      <p className="text-xs text-muted-foreground">
                        {active
                          ? `Replaces ${active.name}. Only one session is active at a time.`
                          : 'Only one session is active at a time.'}
                      </p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="rounded-full bg-surface px-2 py-0.5 tabular-nums">
                      {classCounts[row.id] ?? 0} classes
                    </span>
                    {row.admission_enabled && (
                      <Badge variant="secondary" className="gap-1">
                        <DoorOpen className="size-3" aria-hidden />
                        Admissions open
                      </Badge>
                    )}
                  </div>

                  {canEdit && (
                    <div className="flex flex-wrap gap-2 border-t pt-3">
                      <Button size="sm" variant="ghost" onClick={() => setEditing(row)}>
                        <Pencil className="size-3.5" aria-hidden />
                        Edit
                      </Button>
                      {/* Only while the session is empty: see `copySessionStructure`
                          for why a second copy over real classes cannot be safe. */}
                      {(classCounts[row.id] ?? 0) === 0 && donors.length > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => setCopyingInto(row)}>
                          <Copy className="size-3.5" aria-hidden />
                          Copy classes in
                        </Button>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Keyed so each opening starts clean: the copy choices below live in
          local state, and a dialog that remembers last time's answers is how a
          school copies a year it did not mean to. */}
      <SessionDialog
        key={editing?.id ?? (creating ? 'new' : 'closed')}
        open={creating || editing !== null}
        session={editing}
        sessions={sessions}
        donors={donors}
        classCounts={classCounts}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />

      <CopyStructureDialog
        target={copyingInto}
        donors={donors}
        classCounts={classCounts}
        onClose={() => setCopyingInto(null)}
      />
    </div>
  );
}

function SessionDialog({
  open,
  session,
  sessions,
  donors,
  classCounts,
  onClose,
}: {
  open: boolean;
  session: AcademicSessionRow | null;
  sessions: AcademicSessionRow[];
  donors: AcademicSessionRow[];
  classCounts: Record<string, number>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Asked here rather than only afterwards, because a session is at its
  // emptiest the moment it is made — which is the only moment copying into it
  // is allowed. These are plain state, not form fields: they describe a second
  // action taken after the session exists, not a column on it.
  const [copyFrom, setCopyFrom] = useState<string | null>(null);
  const [copySections, setCopySections] = useState(true);
  const [copyTerms, setCopyTerms] = useState(true);

  // A new year starts the day after the last one ends, so that is what the
  // form offers. The server holds the same rule; this only saves the typing.
  const draft = session ? null : nextSessionDraft(sessions);

  const form = useForm<AcademicSessionInput>({
    resolver: zodResolver(academicSessionSchema),
    values: {
      name: session?.name ?? draft?.name ?? '',
      start_date: session?.start_date ?? draft?.start_date ?? '',
      end_date: session?.end_date ?? draft?.end_date ?? '',
      is_active: session?.is_active ?? false,
    },
  });

  // `useWatch`, not `form.watch` — the latter hands back a function the React
  // Compiler cannot memoize, so each date bounds the other through this.
  const [start, end] = useWatch({ control: form.control, name: ['start_date', 'end_date'] });

  // Which neighbouring years move with this edit, said before the click that
  // moves them. Errors are left to the server, which returns them on the field.
  const { carried } = placeSession(
    { start_date: start || null, end_date: end || null },
    sessions,
    session,
  );

  function onSubmit(values: AcademicSessionInput) {
    startTransition(async () => {
      const result = session
        ? await updateAcademicSession(session.id, values)
        : await createAcademicSession(values);

      // Branch on `ok`, not on the returned data: an update resolves to null
      // on success, which is indistinguishable from failure by truthiness.
      const created = handleActionResult(form, result, {
        successMessage: session ? 'Session updated.' : 'Session created.',
      });
      if (!result.ok) return;

      if (!session && created && copyFrom) {
        toastResult(
          await copySessionStructure({
            source_session_id: copyFrom,
            target_session_id: created.id,
            include_sections: copySections,
            include_terms: copyTerms,
          }),
          `${values.name} starts from ${donors.find((row) => row.id === copyFrom)?.name}.`,
        );
      }

      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{session ? 'Edit session' : 'New academic session'}</DialogTitle>
          <DialogDescription>
            Academic years run back to back: each one starts the day after the one before it
            ends, with no gap and no overlap. Whether a session accepts admissions is set on{' '}
            <Link href="/settings/admission-setup" className="underline underline-offset-2">
              admission setup
            </Link>
            , alongside the classes it opens.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="name"
              label="Session name"
              placeholder="2025-2026"
              required
            />
            <div className="grid gap-4 sm:grid-cols-2">
              {/* Each bounds the other, so the grid cannot offer a range the
                  schema is about to reject. */}
              <DateField
                control={form.control}
                name="start_date"
                label="Start date"
                max={end || null}
              />
              <DateField
                control={form.control}
                name="end_date"
                label="End date"
                min={start || null}
              />
            </div>

            {draft && (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Link2 className="mt-px size-3.5 shrink-0" aria-hidden />
                Starts the day after {draft.follows} ends, so no day falls between the two years.
              </p>
            )}
            {carried.length > 0 && (
              <ul className="space-y-1 rounded-md bg-info-subtle px-3 py-2 text-xs text-info-strong">
                {carried.map((edge) => (
                  <li key={edge.id} className="flex items-start gap-1.5">
                    <Link2 className="mt-px size-3.5 shrink-0" aria-hidden />
                    {`${edge.name} will now ${edge.field === 'end_date' ? 'end' : 'start'} on ${formatDate(edge.to)}, so the two years stay joined.`}
                  </li>
                ))}
              </ul>
            )}

            <SwitchField
              control={form.control}
              name="is_active"
              label="Active session"
              description="Making this active deactivates the current one."
            />

            {!session && donors.length > 0 && (
              <div className="space-y-3 rounded-lg border border-dashed p-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-medium">Start from an existing session</p>
                  <p className="text-xs text-muted-foreground">
                    Optional, and only offered now — once a session has classes it can no longer
                    be copied into.
                  </p>
                </div>

                <Select
                  value={copyFrom ?? EMPTY_START}
                  onValueChange={(next) => setCopyFrom(next === EMPTY_START ? null : next)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={EMPTY_START}>Start empty</SelectItem>
                    {donors.map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {`${row.name} · ${classCounts[row.id] ?? 0} classes`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {copyFrom && (
                  <div className="flex flex-wrap gap-4">
                    <Toggle checked={copySections} onChange={setCopySections} label="Sections" />
                    <Toggle checked={copyTerms} onChange={setCopyTerms} label="Terms" />
                  </div>
                )}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {session ? 'Save changes' : 'Create session'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Radix forbids an empty option value, so "no copy" needs a name of its own. */
const EMPTY_START = '__empty__';

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  const id = `copy-${label.toLowerCase()}`;
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="cursor-pointer text-sm font-normal">
        {label}
      </Label>
    </div>
  );
}

/** "1 class" / "12 classes"; nothing at all when the count is zero. */
function count(value: number, one: string, many: string): string | null {
  return value === 0 ? null : `${value} ${value === 1 ? one : many}`;
}

/**
 * Bring last year's structure into this one.
 *
 * A new session starts empty, and a school's class list barely changes between
 * years, so the alternative is re-typing every class and section by hand. The
 * copy is additive — anything already here under the same name is left alone —
 * which is what makes it safe to run on a session that was partly set up.
 */
function CopyStructureDialog({
  target,
  donors,
  classCounts,
  onClose,
}: {
  target: AcademicSessionRow | null;
  donors: AcademicSessionRow[];
  classCounts: Record<string, number>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CopySessionStructureInput>({
    resolver: zodResolver(copySessionStructureSchema),
    values: {
      source_session_id: '',
      target_session_id: target?.id ?? '',
      include_sections: true,
      include_terms: true,
    },
  });

  const options = donors
    .filter((row) => row.id !== target?.id)
    .map((row) => ({
      value: row.id,
      label: `${row.name} · ${classCounts[row.id] ?? 0} classes`,
    }));

  function onSubmit(values: CopySessionStructureInput) {
    startTransition(async () => {
      const result = await copySessionStructure(values);
      const summary = handleActionResult(form, result);
      if (!summary) return;

      const parts = [
        count(summary.classes, 'class', 'classes'),
        values.include_sections ? count(summary.sections, 'section', 'sections') : null,
        values.include_terms ? count(summary.terms, 'term', 'terms') : null,
      ].filter((part): part is string => part !== null);

      toastResult(result, `Copied ${parts.join(', ')} into ${target?.name}.`);
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Copy classes into {target?.name}</DialogTitle>
          <DialogDescription>
            {target?.name}
            {' '}is still empty, so last year&apos;s classes and sections can be recreated under
            it. This is offered once — after classes exist, the session is
            edited rather than copied into. Admissions stay closed until you open them.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <SelectField
              control={form.control}
              name="source_session_id"
              label="Copy from"
              placeholder="Pick a session"
              options={options}
              required
            />
            <SwitchField
              control={form.control}
              name="include_sections"
              label="Include sections"
              description="Section names and capacities. Class teachers are not carried over."
            />
            <SwitchField
              control={form.control}
              name="include_terms"
              label="Include terms"
              description="Term names and weightage. The dates move to the new year, keeping the same calendar days, so check them afterwards."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Copy structure
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

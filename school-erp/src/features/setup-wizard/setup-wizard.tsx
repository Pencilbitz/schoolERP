'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { useTransition } from '@/hooks/use-transition';

import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarRange,
  Check,
  CheckCircle2,
  Layers,
  Loader2,
  Plus,
  School,
  Sparkles,
  Trash2,
  UserCog,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { completeSchoolSetup, setupLater } from '@/features/setup-wizard/actions';

type ClassEntry = { key: string; name: string; sections: string };
type TermEntry = { key: string; name: string; start: string; end: string };

export interface WizardSchool {
  name: string;
  code: string | null;
  board: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  website: string;
}

export interface WizardExisting {
  session: { name: string; start: string | null; end: string | null } | null;
  classCount: number;
  termCount: number;
}

const BOARDS = ['CBSE', 'ICSE', 'State board', 'IB', 'Cambridge (IGCSE)', 'Matriculation'];

const CLASS_PRESETS: { label: string; names: string[] }[] = [
  { label: 'Pre-KG to 12', names: ['Pre-KG', 'LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)] },
  { label: 'LKG to 10', names: ['LKG', 'UKG', ...Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`)] },
  { label: 'LKG to 12', names: ['LKG', 'UKG', ...Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`)] },
  { label: '1 to 10', names: Array.from({ length: 10 }, (_, i) => `Class ${i + 1}`) },
  { label: '1 to 12', names: Array.from({ length: 12 }, (_, i) => `Class ${i + 1}`) },
  { label: '1 to 5', names: Array.from({ length: 5 }, (_, i) => `Class ${i + 1}`) },
];

let counter = 0;
const key = () => `k${++counter}`;

function defaultYear(today = new Date()) {
  const start = today.getMonth() >= 2 ? today.getFullYear() : today.getFullYear() - 1;
  return { name: `${start}-${String((start + 1) % 100).padStart(2, '0')}`, start: `${start}-04-01`, end: `${start + 1}-03-31` };
}

function splitTerms(count: number, yearStart: string, yearEnd: string): TermEntry[] {
  const first = new Date(`${yearStart}T00:00:00`);
  const last = new Date(`${yearEnd}T00:00:00`);
  const label = (i: number) => (count === 1 ? 'Annual' : `Term ${i + 1}`);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()) || last <= first) {
    return Array.from({ length: count }, (_, i) => ({ key: key(), name: label(i), start: '', end: '' }));
  }
  const months = (last.getFullYear() - first.getFullYear()) * 12 + (last.getMonth() - first.getMonth()) + 1;
  const per = Math.max(1, Math.round(months / count));
  const iso = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return Array.from({ length: count }, (_, i) => {
    const start = new Date(first.getFullYear(), first.getMonth() + i * per, 1);
    const end = i === count - 1 ? last : new Date(first.getFullYear(), first.getMonth() + (i + 1) * per, 0);
    return { key: key(), name: label(i), start: iso(start), end: iso(end) };
  });
}

function sectionList(text: string): string[] {
  return [...new Set(text.split(/[,\s]+/).map((part) => part.trim().toUpperCase()).filter(Boolean))];
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-medium">{label}</Label>
      {children}
      {hint && <p className="text-muted-foreground text-xs">{hint}</p>}
    </div>
  );
}

function StepHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="space-y-1">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-muted-foreground text-sm">{hint}</p>
    </div>
  );
}

function Already({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * The first-run set-up, inside SchoolRadar.
 *
 * Shown to a school's administrator on sign-in while the school has no
 * academic year, classes or terms. Steps the school already has are shown as
 * done rather than asked again — a school created from the CRM's wizard
 * arrives with them — so this finishes whatever is missing.
 */
export function SchoolSetupWizard({
  school,
  existing,
  modules,
  me,
}: {
  school: WizardSchool;
  existing: WizardExisting;
  /** Optional modules and whether each is on for this school. */
  modules: { key: string; label: string; description: string; on: boolean }[];
  me: { fullName: string; phone: string; email: string | null };
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const steps = useMemo(
    () => [
      { key: 'school', label: 'School details', icon: Building2 },
      { key: 'year', label: 'Academic year', icon: CalendarRange },
      { key: 'classes', label: 'Classes & sections', icon: School },
      { key: 'terms', label: 'Terms', icon: CalendarRange },
      { key: 'modules', label: 'Modules', icon: Layers },
      { key: 'me', label: 'Your details', icon: UserCog },
      { key: 'review', label: 'Finish', icon: Sparkles },
    ],
    [],
  );
  const [step, setStep] = useState(0);
  const [reached, setReached] = useState(0);

  const year0 = defaultYear();
  const [details, setDetails] = useState(school);
  const [yearName, setYearName] = useState(year0.name);
  const [yearStart, setYearStart] = useState(year0.start);
  const [yearEnd, setYearEnd] = useState(year0.end);
  const [classes, setClasses] = useState<ClassEntry[]>(
    CLASS_PRESETS[1].names.map((name) => ({ key: key(), name, sections: 'A' })),
  );
  const [allSections, setAllSections] = useState('A');
  const termSpan = existing.session
    ? { start: existing.session.start ?? year0.start, end: existing.session.end ?? year0.end }
    : { start: yearStart, end: yearEnd };
  const [terms, setTerms] = useState<TermEntry[]>(() => splitTerms(2, termSpan.start, termSpan.end));
  const [fullName, setFullName] = useState(me.fullName);
  const [phone, setPhone] = useState(me.phone);

  const hasYear = Boolean(existing.session);
  const hasClasses = existing.classCount > 0;
  const hasTerms = existing.termCount > 0;
  const sectionCount = classes.reduce((sum, entry) => sum + sectionList(entry.sections).length, 0);
  const set = (field: keyof WizardSchool) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setDetails((current) => ({ ...current, [field]: event.target.value }));

  function problem(index: number): string | null {
    switch (steps[index].key) {
      case 'school':
        if (details.board.trim().length < 2) return 'Which board is the school affiliated to?';
        if (details.address.trim().length < 3) return 'Enter the school address.';
        if (details.phone.trim().length < 6) return 'Enter the school phone number.';
        if (details.pincode && !/^\d{6}$/.test(details.pincode.trim())) return 'A PIN code is six digits.';
        return null;
      case 'year':
        if (hasYear) return null;
        if (yearName.trim().length < 4) return 'Name the academic year.';
        if (!yearStart || !yearEnd || yearEnd <= yearStart) return 'The year has to end after it starts.';
        return null;
      case 'classes': {
        if (hasClasses) return null;
        const named = classes.filter((entry) => entry.name.trim());
        if (!named.length) return 'Add at least one class.';
        const names = named.map((entry) => entry.name.trim().toLowerCase());
        if (new Set(names).size !== names.length) return 'Two classes have the same name.';
        return null;
      }
      case 'terms':
        if (hasTerms) return null;
        if (!terms.some((term) => term.name.trim())) return 'Add at least one term.';
        if (terms.some((term) => term.start && term.end && term.end < term.start)) return 'A term ends before it starts.';
        return null;
      case 'me':
        if (fullName.trim().length < 2) return 'Enter your name.';
        return null;
      default:
        return null;
    }
  }

  function go(next: number) {
    if (next > step) {
      for (let index = step; index < next; index += 1) {
        const issue = problem(index);
        if (issue) {
          setStep(index);
          toast.error(issue);
          return;
        }
      }
    }
    setStep(next);
    setReached((current) => Math.max(current, next));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function finish() {
    for (let index = 0; index < steps.length - 1; index += 1) {
      const issue = problem(index);
      if (issue) {
        setStep(index);
        toast.error(issue);
        return;
      }
    }
    startTransition(async () => {
      const result = await completeSchoolSetup({
        school: details,
        year: hasYear ? undefined : { name: yearName, start: yearStart, end: yearEnd },
        classes: hasClasses
          ? undefined
          : classes
              .filter((entry) => entry.name.trim())
              .map((entry) => ({ name: entry.name.trim(), sections: sectionList(entry.sections) })),
        terms: hasTerms
          ? undefined
          : terms
              .filter((term) => term.name.trim())
              .map((term) => ({ name: term.name.trim(), start: term.start || undefined, end: term.end || undefined })),
        me: { fullName, phone },
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success('Your school is set up.');
      router.push('/dashboard');
      router.refresh();
    });
  }

  function later() {
    startTransition(async () => {
      await setupLater();
      router.push('/dashboard');
      router.refresh();
    });
  }

  const current = steps[step].key;

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[15rem_1fr]">
      <ol className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
        {steps.map((entry, index) => {
          const Icon = entry.icon;
          const done = index < step;
          const here = index === step;
          return (
            <li key={entry.key} className="shrink-0">
              <button
                type="button"
                disabled={index > reached}
                onClick={() => go(index)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
                  here && 'border-primary bg-primary/5 font-medium',
                  done && 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-500/30 dark:bg-emerald-500/10',
                  !here && !done && 'text-muted-foreground',
                  index > reached && 'opacity-50',
                )}
              >
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full text-xs',
                    done ? 'bg-emerald-600 text-white' : here ? 'bg-primary text-primary-foreground' : 'bg-muted',
                  )}
                >
                  {done ? <Check className="size-3.5" /> : <Icon className="size-3.5" />}
                </span>
                <span className="whitespace-nowrap">{entry.label}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="bg-card space-y-6 rounded-none border p-5 shadow-xs sm:p-6">
        {current === 'school' && (
          <>
            <StepHead
              title={`Welcome to SchoolRadar, ${school.name}`}
              hint="A few minutes to set the school up. First, check the school's details — they appear on receipts, certificates and the parent app."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="School name">
                <Input value={school.name} disabled />
              </Field>
              <Field label="School code" hint="Staff type it when they sign in.">
                <Input value={school.code ?? ''} disabled className="font-mono" />
              </Field>
              <Field label="Board *">
                <Input list="setup-boards" value={details.board} onChange={set('board')} />
              </Field>
              <Field label="School phone *">
                <Input type="tel" value={details.phone} onChange={set('phone')} />
              </Field>
            </div>
            <datalist id="setup-boards">
              {BOARDS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <Field label="Address *">
              <Input value={details.address} onChange={set('address')} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="City">
                <Input value={details.city} onChange={set('city')} />
              </Field>
              <Field label="State">
                <Input value={details.state} onChange={set('state')} />
              </Field>
              <Field label="PIN code">
                <Input inputMode="numeric" maxLength={6} value={details.pincode} onChange={set('pincode')} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="School email">
                <Input type="email" value={details.email} onChange={set('email')} />
              </Field>
              <Field label="Website">
                <Input value={details.website} onChange={set('website')} />
              </Field>
            </div>
          </>
        )}

        {current === 'year' && (
          <>
            <StepHead title="Academic year" hint="The year everything else — classes, students, attendance, fees — belongs to." />
            {hasYear ? (
              <Already>
                Already set: <strong>{existing.session?.name}</strong>
                {existing.session?.start ? ` (${existing.session.start} to ${existing.session.end ?? '…'})` : ''}. Later years
                are added in Settings → Academic sessions.
              </Already>
            ) : (
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Academic year *" hint="e.g. 2026-27">
                  <Input value={yearName} onChange={(event) => setYearName(event.target.value)} />
                </Field>
                <Field label="Starts *">
                  <Input type="date" value={yearStart} onChange={(event) => setYearStart(event.target.value)} />
                </Field>
                <Field label="Ends *">
                  <Input type="date" value={yearEnd} onChange={(event) => setYearEnd(event.target.value)} />
                </Field>
              </div>
            )}
          </>
        )}

        {current === 'classes' && (
          <>
            <StepHead title="Classes and sections" hint="Start from a range and adjust. Sections are letters or names, separated by commas." />
            {hasClasses ? (
              <Already>
                Already set: {existing.classCount} classes. Change them in Settings → Classes.
              </Already>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {CLASS_PRESETS.map((preset) => (
                    <Button
                      key={preset.label}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setClasses(preset.names.map((name) => ({ key: key(), name, sections: allSections })))}
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
                  <Field label="Sections for every class">
                    <Input value={allSections} onChange={(event) => setAllSections(event.target.value)} className="w-40" />
                  </Field>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setClasses((list) => list.map((entry) => ({ ...entry, sections: allSections })))}
                  >
                    Apply to all
                  </Button>
                  <span className="text-muted-foreground text-xs">
                    {classes.length} classes · {sectionCount} sections
                  </span>
                </div>
                <ul className="divide-y rounded-lg border">
                  {classes.map((entry, index) => (
                    <li key={entry.key} className="grid grid-cols-[2rem_1fr_1fr_auto] items-center gap-2 px-3 py-2">
                      <span className="text-muted-foreground text-xs tabular-nums">{index + 1}</span>
                      <Input
                        aria-label="Class name"
                        value={entry.name}
                        onChange={(event) =>
                          setClasses((list) => list.map((item) => (item.key === entry.key ? { ...item, name: event.target.value } : item)))
                        }
                      />
                      <Input
                        aria-label="Sections"
                        placeholder="A, B"
                        value={entry.sections}
                        onChange={(event) =>
                          setClasses((list) =>
                            list.map((item) => (item.key === entry.key ? { ...item, sections: event.target.value } : item)),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${entry.name}`}
                        onClick={() => setClasses((list) => list.filter((item) => item.key !== entry.key))}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setClasses((list) => [...list, { key: key(), name: '', sections: allSections }])}
                >
                  <Plus className="size-4" />
                  Add a class
                </Button>
              </>
            )}
          </>
        )}

        {current === 'terms' && (
          <>
            <StepHead title="Terms" hint="How the year is divided for exams and report cards. Dates can be left for later." />
            {hasTerms ? (
              <Already>Already set: {existing.termCount} terms. Change them in Settings → Academic structure.</Already>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: 'Annual (1 term)', count: 1 },
                    { label: '2 terms', count: 2 },
                    { label: '3 terms', count: 3 },
                    { label: '4 quarters', count: 4 },
                  ].map((preset) => (
                    <Button
                      key={preset.count}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setTerms(splitTerms(preset.count, hasYear ? termSpan.start : yearStart, hasYear ? termSpan.end : yearEnd))
                      }
                    >
                      {preset.label}
                    </Button>
                  ))}
                </div>
                <ul className="divide-y rounded-lg border">
                  {terms.map((term) => (
                    <li key={term.key} className="grid grid-cols-1 gap-2 px-3 py-2 sm:grid-cols-[1fr_10rem_10rem_auto] sm:items-center">
                      <Input
                        aria-label="Term name"
                        value={term.name}
                        onChange={(event) =>
                          setTerms((list) => list.map((item) => (item.key === term.key ? { ...item, name: event.target.value } : item)))
                        }
                      />
                      <Input
                        aria-label="Starts"
                        type="date"
                        value={term.start}
                        onChange={(event) =>
                          setTerms((list) => list.map((item) => (item.key === term.key ? { ...item, start: event.target.value } : item)))
                        }
                      />
                      <Input
                        aria-label="Ends"
                        type="date"
                        value={term.end}
                        onChange={(event) =>
                          setTerms((list) => list.map((item) => (item.key === term.key ? { ...item, end: event.target.value } : item)))
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${term.name}`}
                        onClick={() => setTerms((list) => list.filter((item) => item.key !== term.key))}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
                {terms.length < 6 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setTerms((list) => [...list, { key: key(), name: `Term ${list.length + 1}`, start: '', end: '' }])}
                  >
                    <Plus className="size-4" />
                    Add a term
                  </Button>
                )}
              </>
            )}
          </>
        )}

        {current === 'modules' && (
          <>
            <StepHead
              title="Your modules"
              hint="What your school's plan includes. Dashboard, Students, Staff, Academics and Settings are always on."
            />
            <ul className="grid gap-2 sm:grid-cols-2">
              {modules.map((module) => (
                <li
                  key={module.key}
                  className={cn('flex items-start gap-2 rounded-md border px-3 py-2', module.on ? 'border-primary/40 bg-primary/5' : 'opacity-60')}
                >
                  <span
                    className={cn(
                      'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm',
                      module.on ? 'bg-primary text-primary-foreground' : 'bg-muted',
                    )}
                  >
                    {module.on && <Check className="size-3" />}
                  </span>
                  <span>
                    <span className="block text-sm font-medium">{module.label}</span>
                    <span className="text-muted-foreground block text-xs">{module.on ? module.description : 'Not in your plan'}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-xs">To add a module, contact your SchoolRadar account manager.</p>
          </>
        )}

        {current === 'me' && (
          <>
            <StepHead
              title="Your details"
              hint="You are the school's administrator. You add the rest of the staff from Staff once set-up is done."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name *">
                <Input value={fullName} onChange={(event) => setFullName(event.target.value)} />
              </Field>
              <Field label="Your phone">
                <Input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
              </Field>
              <Field label="Sign-in email" hint="Change your password from your profile any time.">
                <Input value={me.email ?? ''} disabled />
              </Field>
            </div>
          </>
        )}

        {current === 'review' && (
          <>
            <StepHead title="All set?" hint="Check what will be saved, then finish. Everything can be changed later in Settings." />
            <dl className="divide-y rounded-lg border text-sm">
              {[
                ['School', `${school.name} · ${details.board} · ${details.phone}`],
                ['Address', [details.address, details.city, details.state, details.pincode].filter(Boolean).join(', ')],
                ['Academic year', hasYear ? `${existing.session?.name} (already set)` : `${yearName} (${yearStart} to ${yearEnd})`],
                [
                  'Classes',
                  hasClasses
                    ? `${existing.classCount} classes (already set)`
                    : `${classes.filter((entry) => entry.name.trim()).length} classes, ${sectionCount} sections`,
                ],
                [
                  'Terms',
                  hasTerms
                    ? `${existing.termCount} terms (already set)`
                    : terms
                        .filter((term) => term.name.trim())
                        .map((term) => term.name)
                        .join(', '),
                ],
                ['Modules', modules.filter((module) => module.on).map((module) => module.label).join(', ') || 'Only the always-on modules'],
                ['You', `${fullName}${phone ? ` · ${phone}` : ''}`],
              ].map(([label, value]) => (
                <div key={label} className="grid grid-cols-1 gap-1 px-4 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          {step === 0 ? (
            <Button type="button" variant="ghost" onClick={later} disabled={pending}>
              Finish later
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => go(step - 1)} disabled={pending}>
              <ArrowLeft className="size-4" />
              Back
            </Button>
          )}
          <span className="text-muted-foreground text-xs">
            Step {step + 1} of {steps.length}
          </span>
          {step < steps.length - 1 ? (
            <Button type="button" onClick={() => go(step + 1)}>
              Next
              <ArrowRight className="size-4" />
            </Button>
          ) : (
            <Button type="button" onClick={finish} disabled={pending}>
              {pending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {pending ? 'Saving…' : 'Finish set-up'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

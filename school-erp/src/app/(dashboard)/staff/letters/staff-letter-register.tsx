'use client';

import { FileText, Loader2, Plus, Search } from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/shared/states';
import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import {
  findStaffCandidates,
  generateStaffLetter,
  reprintStaffLetter,
  staffLetterPreview,
  type StaffCandidate,
} from '@/features/staff/letter-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';

export interface IssuedStaffLetter {
  id: string;
  staffId: string | null;
  staffName: string;
  employeeNo: string | null;
  /** The face on file, so a register of forty is scanned rather than read. */
  photoUrl: string | null;
  department: string | null;
  letterType: string | null;
  letterNo: string | null;
  generatedOn: string;
}

interface TemplateOption {
  id: string;
  name: string;
}

const ALL = '__all__';

/** The answers off a one-page preview — see the students' register. */
function soleAnswers(fields: Record<string, Record<string, string>>): Record<string, string> {
  return Object.values(fields)[0] ?? {};
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/**
 * What the school has issued to its own people.
 *
 * The students' register with the nouns changed, and deliberately so: an office
 * that has learnt one of these screens has learnt the other. Filters in the
 * URL, one row per certificate under its own number, and a reprint that prints
 * what the original said rather than what the record says today.
 */
export function StaffLetterRegister({
  issued,
  templates,
  departments,
  prefill,
  canGenerate,
  canPrint,
}: {
  issued: IssuedStaffLetter[];
  templates: TemplateOption[];
  departments: string[];
  /** Somebody arrived at from their own record — the dialog opens on them. */
  prefill: StaffCandidate | null;
  canGenerate: boolean;
  canPrint: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(Boolean(prefill));

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(params.toString());
    if (value && value !== ALL) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    startTransition(() => router.push(`?${next.toString()}`));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
        {/* Caption and trigger are SIBLINGS paired by id, never a <label>
            wrapped round the control: a Radix trigger is a button, a button is
            a labelable element, and a <label> forwards activation back into
            it — see `Tickable` in `components/shared/board-atoms`. */}
        <div className="text-sm">
          <label htmlFor="staff-letters-type" className="mb-1 block text-xs text-muted-foreground">
            Letter type
          </label>
          <Select
            value={params.get('type') ?? ALL}
            onValueChange={(value) => setParam('type', value)}
          >
            <SelectTrigger id="staff-letters-type" className="w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {templates.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="text-sm">
          <label
            htmlFor="staff-letters-department"
            className="mb-1 block text-xs text-muted-foreground"
          >
            Department
          </label>
          <Select
            value={params.get('department') ?? ALL}
            onValueChange={(value) => setParam('department', value)}
          >
            <SelectTrigger id="staff-letters-department" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {departments.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">From</span>
          <Input
            type="date"
            className="w-40"
            defaultValue={params.get('from') ?? ''}
            onChange={(event) => setParam('from', event.target.value || null)}
          />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">To</span>
          <Input
            type="date"
            className="w-40"
            defaultValue={params.get('to') ?? ''}
            onChange={(event) => setParam('to', event.target.value || null)}
          />
        </label>

        {canGenerate && (
          <Button className="ml-auto" onClick={() => setOpen(true)}>
            <Plus className="size-4" aria-hidden />
            Generate new
          </Button>
        )}
      </div>

      {issued.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No staff letters match these filters"
          description="Nothing has been issued in this date range, or nothing has been issued at all yet. Generate one and it is numbered, saved, and can always be printed from here."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Department</th>
                <th className="px-4 py-3 font-medium">Letter type</th>
                <th className="px-4 py-3 font-medium">Generated on</th>
                <th className="px-4 py-3 font-medium">Certificate no.</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {issued.map((letter) => (
                <LetterRow key={letter.id} letter={letter} canPrint={canPrint} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <GenerateDialog
        open={open}
        onOpenChange={setOpen}
        templates={templates}
        departments={departments}
        prefill={prefill}
        // Only a refresh — the preview closes the flow when the letter in
        // front of the clerk has been printed or saved.
        onIssued={() => router.refresh()}
      />
    </div>
  );
}

function LetterRow({ letter, canPrint }: { letter: IssuedStaffLetter; canPrint: boolean }) {

  return (
    <tr className="transition-colors hover:bg-accent/40">
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <Avatar className="size-9">
            {letter.photoUrl && <AvatarImage src={letter.photoUrl} alt="" />}
            <AvatarFallback className="text-xs">{initials(letter.staffName)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="truncate font-medium">
              {letter.staffId ? (
                <Link href={`/staff/${letter.staffId}`} className="hover:underline">
                  {letter.staffName}
                </Link>
              ) : (
                letter.staffName
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {letter.employeeNo ? `Emp no: ${letter.employeeNo}` : 'No longer on the staff'}
            </p>
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-muted-foreground">{letter.department ?? '—'}</td>
      <td className="px-4 py-3">{letter.letterType ?? '—'}</td>
      <td className="px-4 py-3 text-muted-foreground">{formatDate(letter.generatedOn)}</td>
      <td className="px-4 py-3 font-medium tabular-nums">{letter.letterNo ?? '—'}</td>
      {/* See the students' register: laid out rather than left to inline flow,
          and exactly as wide as its buttons. */}
      <td className="w-px px-4 py-3 whitespace-nowrap">
        <div className="flex items-center justify-end gap-1">
          {canPrint && (
            <DocumentRowActions
              label={letter.letterNo ?? 'this letter'}
              disabled={!letter.staffId}
              disabledReason="This person has been removed, so the letter cannot be remade"
              load={() => reprintStaffLetter(letter.id)}
            />
          )}
        </div>
      </td>
    </tr>
  );
}

/** One person, one design, one number. */
function GenerateDialog({
  open,
  onOpenChange,
  templates,
  departments,
  prefill,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: TemplateOption[];
  departments: string[];
  prefill: StaffCandidate | null;
  onIssued: () => void;
}) {
  const [department, setDepartment] = useState(ALL);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<StaffCandidate[]>([]);
  const [chosen, setChosen] = useState<StaffCandidate | null>(prefill);
  const [templateId, setTemplateId] = useState('');
  const [searching, setSearching] = useState(false);
  const [pending, setPending] = useState(false);
  const [bundle, setBundle] = useState<PreviewBundle | null>(null);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(async () => {
      if (term.trim().length < 2 && department === ALL) {
        setResults([]);
        return;
      }
      setSearching(true);
      const result = await findStaffCandidates({
        q: term.trim(),
        department: department === ALL ? null : department,
      });
      setSearching(false);
      setResults(result.ok ? result.data : []);
      if (!result.ok) notifyActionFailure(result);
    }, 300);

    return () => clearTimeout(timer);
  }, [term, department, open]);

  /** Merge it and show it. Nothing is numbered until the preview is printed. */
  async function preview() {
    if (!chosen || !templateId) return;
    setPreviewing(true);
    setBundle(null);
    const result = await staffLetterPreview({ staffId: chosen.id, templateId });
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setBundle(result.data);
  }

  /** Number it, record it, and hand the markup back to the preview. */
  async function issue(fields: Record<string, Record<string, string>>) {
    if (!chosen || !templateId) return null;
    setPending(true);
    const result = await generateStaffLetter({
      staffId: chosen.id,
      templateId,
      fields: soleAnswers(fields),
    });
    setPending(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return null;
    }
    toast.success(`Issued as ${result.data.letterNo}.`);
    onIssued();
    return result.data;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setTerm('');
          setResults([]);
          // Back to the person this page was opened for, not to an empty box:
          // the search field is hidden while somebody is chosen, so clearing it
          // outright would leave a register opened from a record with no way
          // back to that record's own letter.
          setChosen(prefill);
          setTemplateId('');
          setBundle(null);
          setPreviewing(false);
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate a staff letter</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label>Department</Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger>
                  <SelectValue placeholder="Any" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Any</SelectItem>
                  {departments.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="staff-search">
                Search by name or employee no.<span className="text-destructive"> *</span>
              </Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="staff-search"
                  className="pl-8"
                  value={term}
                  placeholder="Two letters is enough"
                  onChange={(event) => {
                    setTerm(event.target.value);
                    setChosen(null);
                  }}
                />
              </div>
            </div>
          </div>

          {chosen ? (
            <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3">
              <Avatar className="size-9">
                <AvatarFallback className="text-xs">{initials(chosen.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{chosen.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[chosen.employeeNo, chosen.role].filter(Boolean).join(' · ') || '—'}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setChosen(null)}>
                Change
              </Button>
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto rounded-lg border border-border">
              {searching ? (
                <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> Searching…
                </p>
              ) : results.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">
                  {term.trim().length >= 2 || department !== ALL
                    ? 'Nobody on the staff matches.'
                    : 'Type a name or an employee number, or pick a department.'}
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {results.map((person) => (
                    <li key={person.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:bg-accent/40"
                        onClick={() => setChosen(person)}
                      >
                        <Avatar className="size-8">
                          <AvatarFallback className="text-[0.65rem]">
                            {initials(person.name)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">{person.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[person.employeeNo, person.role].filter(Boolean).join(' · ') || '—'}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="space-y-1.5 sm:max-w-sm">
            <Label>
              Certificate type<span className="text-destructive"> *</span>
            </Label>
            <Select value={templateId} onValueChange={setTemplateId}>
              <SelectTrigger>
                <SelectValue placeholder="Pick a design" />
              </SelectTrigger>
              <SelectContent>
                {templates.map((template) => (
                  <SelectItem key={template.id} value={template.id}>
                    {template.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <p className="text-xs text-muted-foreground">
            The next step shows the letter as it will read, with a box on every line the record
            cannot fill. Nothing is numbered until you print it from there.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={preview} disabled={!chosen || !templateId || previewing}>
            {previewing && !bundle && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Preview
          </Button>
        </DialogFooter>
      </DialogContent>

      <DocumentPreviewDialog
        bundle={bundle}
        open={previewing}
        onOpenChange={(next) => {
          setPreviewing(next);
          if (!next) {
            setBundle(null);
            onOpenChange(false);
          }
        }}
        busy={pending}
        confirmLabel="Issue and print"
        note="Either button numbers the letter and records it against the staff member. Print opens the print sheet. Download saves the same document as a file. The number is kept, so it can be printed again from the register without becoming a second certificate."
        onConfirm={issue}
      />
    </Dialog>
  );
}

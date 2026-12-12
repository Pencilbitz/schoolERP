'use client';

import {
  FileText,
  Info,
  Loader2,
  Pencil,
  Plus,
  Search,
  X,
} from '@/components/icons';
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
import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { EmptyState } from '@/components/shared/states';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  findLetterCandidates,
  generateStudentLetter,
  issuedLetterPreview,
  letterPreview,
  reprintStudentLetter,
  updateLetterFields,
  type LetterCandidate,
} from '@/features/students/letter-actions';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import { reprintFeeCertificate } from '@/features/fees/actions';
import { isCertificateKind } from '@/features/fees/certificate-kinds';
import { reprintTransferCertificate } from '@/features/students/actions';
import type { ClassOption } from '@/features/students/student-filters';
import { useTransition } from '@/hooks/use-transition';
import type { StudentCertificateRow } from '@/types/database';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface IssuedLetter {
  id: string;
  /**
   * Which register this row came from. Each is remade by a different path: a
   * transfer certificate carries the exit's dues line, and a fee certificate is
   * rebuilt from the student's fee card rather than from a template alone.
   */
  kind: StudentCertificateRow['kind'];
  studentId: string | null;
  studentName: string;
  admissionNo: string | null;
  photoUrl: string | null;
  classSection: string | null;
  letterType: string | null;
  letterNo: string | null;
  generatedOn: string;
}

interface TemplateOption {
  id: string;
  name: string;
}

const ALL = '__all__';

/**
 * The answers off a one-page preview.
 *
 * The preview files what was typed under the subject's own key, because a run
 * of forty needs to keep forty sets apart. A single letter has exactly one set
 * and no useful name for it, so it is taken by position rather than by
 * re-deriving the key the server chose.
 */
function soleAnswers(fields: Record<string, Record<string, string>>): Record<string, string> {
  return Object.values(fields)[0] ?? {};
}

/** Mirrors the page's own constant: transfer certificates are a type in this
 *  filter without being a design in the template list. */
const TC = 'tc';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}



/**
 * The letters a school has issued, and the door to issuing another.
 *
 * Filters live in the URL, as they do on the roll: acting on a row opens a
 * print window and comes back, and a clerk working through V-B this month
 * should come back to V-B this month.
 */
export function LetterRegister({
  issued,
  templates,
  classes,
  prefill,
  canGenerate,
  canPrint,
}: {
  issued: IssuedLetter[];
  templates: TemplateOption[];
  classes: ClassOption[];
  /** A student arrived at from their own record — the dialog opens on them. */
  prefill: LetterCandidate | null;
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
    if (key === 'class') next.delete('section');
    next.delete('page');
    startTransition(() => router.push(`?${next.toString()}`));
  }

  const className = params.get('class');
  const sections = classes.find((row) => row.name === className)?.sections ?? [];

  return (
    <div className="space-y-4">
      <TcNotice />

      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-surface/60 p-3">
        {/* Caption and trigger are SIBLINGS paired by id, never a <label>
            wrapped round the control: a Radix trigger is a button, a button is
            a labelable element, and a <label> forwards activation back into
            it — see `Tickable` in `components/shared/board-atoms`. */}
        <div className="text-sm">
          <label htmlFor="letters-type" className="mb-1 block text-xs text-muted-foreground">
            Letter type
          </label>
          <Select
            value={params.get('type') ?? ALL}
            onValueChange={(value) => setParam('type', value)}
          >
            <SelectTrigger id="letters-type" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {templates.map((template) => (
                <SelectItem key={template.id} value={template.id}>
                  {template.name}
                </SelectItem>
              ))}
              <SelectItem value={TC}>Transfer Certificate</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="text-sm">
          <label htmlFor="letters-class" className="mb-1 block text-xs text-muted-foreground">
            Class
          </label>
          <Select value={className ?? ALL} onValueChange={(value) => setParam('class', value)}>
            <SelectTrigger id="letters-class" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {classes.map((row) => (
                <SelectItem key={row.id} value={row.name}>
                  {row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="text-sm">
          <label htmlFor="letters-section" className="mb-1 block text-xs text-muted-foreground">
            Section
          </label>
          <Select
            value={params.get('section') ?? ALL}
            onValueChange={(value) => setParam('section', value)}
          >
            <SelectTrigger id="letters-section" className="w-32" disabled={sections.length === 0}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All</SelectItem>
              {sections.map((section) => (
                <SelectItem key={section.id} value={section.name}>
                  {section.name}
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
          title="No letters match these filters"
          description="Nothing has been issued in this date range, or nothing has been issued at all yet. Generate one and it is numbered, saved, and can always be printed from here."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[54rem] text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Student name</th>
                <th className="px-4 py-3 font-medium">Class - Section</th>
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
                <LetterRow
                  key={letter.id}
                  letter={letter}
                  canPrint={canPrint}
                  canEdit={canGenerate}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <GenerateDialog
        open={open}
        onOpenChange={setOpen}
        templates={templates}
        classes={classes}
        prefill={prefill}
        // Only a refresh. Closing is the preview's to do, when the person
        // reading the certificate they just issued is finished with it —
        // pulling the screen out from under them on the click is how a jammed
        // printer becomes a numbered letter nobody can find.
        onIssued={() => router.refresh()}
      />
    </div>
  );
}

function LetterRow({
  letter,
  canPrint,
  canEdit,
}: {
  letter: IssuedLetter;
  canPrint: boolean;
  canEdit: boolean;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <tr className="transition-colors hover:bg-accent/40">
      <td className="px-4 py-3">
        <div className="flex items-center gap-3">
          <Avatar className="size-9">
            {letter.photoUrl && <AvatarImage src={letter.photoUrl} alt="" />}
            <AvatarFallback className="text-xs">{initials(letter.studentName)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className={cn('truncate font-medium', !letter.studentId && 'text-muted-foreground')}>
              {letter.studentId ? (
                <Link href={`/students/${letter.studentId}`} className="hover:underline">
                  {letter.studentName}
                </Link>
              ) : (
                letter.studentName
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              {letter.admissionNo ? `Adm no: ${letter.admissionNo}` : 'No longer on the roll'}
            </p>
          </div>
        </div>
      </td>
      <td className="px-4 py-3 text-muted-foreground">{letter.classSection ?? '—'}</td>
      <td className="px-4 py-3">{letter.letterType ?? '—'}</td>
      <td className="px-4 py-3 text-muted-foreground">{formatDate(letter.generatedOn)}</td>
      <td className="px-4 py-3 font-medium tabular-nums">{letter.letterNo ?? '—'}</td>
      {/*
        Laid out rather than left to inline flow. There are up to three actions
        on a row now — correct, print, save — and as inline-blocks they sat at
        whatever spacing the whitespace between the tags happened to produce,
        which is a different gap on the rows that cannot be corrected. `w-px`
        with `whitespace-nowrap` is the table idiom for a column that should be
        exactly as wide as its buttons and never wrap them onto two lines.
      */}
      <td className="w-px px-4 py-3 whitespace-nowrap">
        <div className="flex items-center justify-end gap-1">
          {/* Only what a person typed can be corrected here, and only on a
              letter: a transfer certificate's lines are edited where its dues
              and its approval live, which is the exit itself. */}
          {canEdit && letter.kind === 'letter' && letter.studentId && (
            <>
              <Button
                variant="ghost"
                // A square, like the two beside it: `sm` is the size a button
                // with words wants, and three lone icons wearing it stretch the
                // last column across every row of the register.
                size="icon-sm"
                title="Change what was typed on this letter, and print it again"
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-4" aria-hidden />
                <span className="sr-only">Edit {letter.letterNo ?? 'letter'}</span>
              </Button>
              <EditFieldsDialog letter={letter} open={editing} onOpenChange={setEditing} />
            </>
          )}
          {canPrint && (
            <DocumentRowActions
              label={letter.letterNo ?? 'this letter'}
              disabled={!letter.studentId}
              disabledReason="The student has been removed, so this letter cannot be remade"
              // Routed by kind. A transfer certificate is remade by the exit
              // process, which is what knows the dues line it has to carry; a
              // fee certificate by the fees module, which is what can read the
              // fee card it is a statement of. All three keep the number the
              // document went out with.
              load={() =>
                letter.kind === 'transfer_certificate'
                  ? reprintTransferCertificate(letter.id)
                  : isCertificateKind(letter.kind)
                    ? reprintFeeCertificate(letter.id)
                    : reprintStudentLetter(letter.id)
              }
            />
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Correcting what was typed, without issuing a second certificate.
 *
 * The number does not change and no new row appears: the family holds a
 * certificate carrying that number, and a second one would put the register at
 * odds with the paper in their hand. A school that genuinely needs a NEW
 * certificate issues one — and then there are two, which is what happened.
 */
function EditFieldsDialog({
  letter,
  open,
  onOpenChange,
}: {
  letter: IssuedLetter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  // Held with the letter it was merged for, so a dialog reopened on a different
  // row shows a wait rather than the previous row's certificate.
  const [loaded, setLoaded] = useState<{ id: string; bundle: PreviewBundle } | null>(null);
  const [pending, setPending] = useState(false);

  const bundle = open && loaded?.id === letter.id ? loaded.bundle : null;

  useEffect(() => {
    if (!open) return;
    const letterId = letter.id;
    let live = true;
    void issuedLetterPreview(letterId).then((result) => {
      if (!live) return;
      if (!result.ok) {
        notifyActionFailure(result);
        onOpenChange(false);
        return;
      }
      setLoaded({ id: letterId, bundle: result.data });
    });
    return () => {
      live = false;
    };
  }, [open, letter.id, onOpenChange]);

  return (
    <DocumentPreviewDialog
      bundle={bundle}
      open={open}
      onOpenChange={onOpenChange}
      busy={pending}
      confirmLabel="Save and print"
      note="The number, and everything the record answers, are read back exactly as they were issued. Correct a name or a class on the child's record rather than here, so the correction also reaches the register and next year's list."
      onConfirm={async (fields) => {
        setPending(true);
        const result = await updateLetterFields(letter.id, soleAnswers(fields));
        setPending(false);
        if (!result.ok) {
          notifyActionFailure(result);
          return null;
        }
        toast.success('Saved with the new details.');
        router.refresh();
        return result.data;
      }}
    />
  );
}

/**
 * Where transfer certificates come from.
 *
 * Said here because this is the screen somebody looks for one on. Dismissible,
 * and the dismissal is remembered: a notice that cannot be turned off is read
 * once and then read past, including on the day it would have mattered.
 */
function TcNotice() {
  // Dismissed for as long as the screen is open, and back on the next visit.
  // Remembering it would mean localStorage read in an effect — a render the
  // server cannot match — for a two-line notice that answers the question this
  // screen is most often opened with by mistake.
  const [shown, setShown] = useState(true);

  if (!shown) return null;

  return (
    <div className="flex items-start gap-3 rounded-lg border border-info/40 bg-info-subtle px-4 py-3 text-sm">
      <Info className="mt-0.5 size-4 shrink-0 text-info-strong" aria-hidden />
      <p className="min-w-0 flex-1">
        Transfer certificates are issued through the{' '}
        <Link href="/students/exits" className="font-medium underline underline-offset-4">
          student exit process
        </Link>
        , which checks what the family still owes and records why one is going out over a debt.
        They are listed there, and can be reprinted there.
      </p>
      <button
        type="button"
        aria-label="Dismiss this notice"
        className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => setShown(false)}
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * Generate a new letter.
 *
 * ── Why the student is searched rather than picked from a list ──────────────
 * The list this replaced held every active student in one dropdown, which is
 * the shape the roll was deliberately moved away from: a school of three
 * thousand cannot be scrolled to. Class and section narrow the search rather
 * than gate it, so "the girl in VII whose surname is Roy" is one query and not
 * two decisions.
 */
function GenerateDialog({
  open,
  onOpenChange,
  templates,
  classes,
  prefill,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: TemplateOption[];
  classes: ClassOption[];
  prefill: LetterCandidate | null;
  onIssued: () => void;
}) {
  const [className, setClassName] = useState<string>(ALL);
  const [section, setSection] = useState<string>(ALL);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<LetterCandidate[]>([]);
  const [chosen, setChosen] = useState<LetterCandidate | null>(prefill);
  const [templateId, setTemplateId] = useState('');
  const [searching, setSearching] = useState(false);
  const [pending, setPending] = useState(false);
  // The merged page, once the server has built it. Null while it is being
  // built, and null again when the preview is closed — a stale bundle shown
  // for the beat before a new one lands is the previous child's certificate.
  const [bundle, setBundle] = useState<PreviewBundle | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const sections = classes.find((row) => row.name === className)?.sections ?? [];

  // Searched as it is typed, a beat behind the typing. A search that fires on
  // every keystroke asks the database eight questions to answer one.
  useEffect(() => {
    if (!open) return;

    // Everything happens inside the timer, including clearing the list: a
    // keystroke that is overtaken 80ms later should cost nothing at all, not a
    // render saying "Searching…" for a query that was never sent.
    const timer = setTimeout(async () => {
      if (term.trim().length < 2 && className === ALL) {
        setResults([]);
        return;
      }
      setSearching(true);
      const result = await findLetterCandidates({
        q: term.trim(),
        className: className === ALL ? null : className,
        section: section === ALL ? null : section,
      });
      setSearching(false);
      setResults(result.ok ? result.data : []);
      if (!result.ok) notifyActionFailure(result);
    }, 300);

    return () => clearTimeout(timer);
  }, [term, className, section, open]);

  /**
   * Merge it and show it, without issuing anything.
   *
   * Nothing is numbered and nothing is written until the preview's own button
   * is pressed. A clerk who opens this to check the wording of a design and
   * closes it again has issued no certificate — which is what lets them open
   * it to check.
   */
  async function preview() {
    if (!chosen || !templateId) return;
    setPreviewing(true);
    setBundle(null);
    const result = await letterPreview({ studentId: chosen.id, templateId });
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setBundle(result.data);
  }

  /**
   * Mint the number, record the letter, and hand the markup back to the preview
   * to print or save.
   *
   * The dialog is deliberately left OPEN afterwards. The letter has been issued
   * by this point, and a screen that vanishes on the click leaves a clerk whose
   * printer jammed with a numbered certificate and no way back to it — the
   * register can reprint it, but only if they know that is where it went. The
   * toast names the number; the same page can print it again.
   */
  async function issue(fields: Record<string, Record<string, string>>) {
    if (!chosen || !templateId) return null;
    setPending(true);
    const result = await generateStudentLetter({
      studentId: chosen.id,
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
    /*
     * Stood down while the preview is up, rather than stacked behind it.
     *
     * Two modals at once is a shape Radix supports and this flow does not need:
     * the picker has done its job by the time the certificate is on screen, and
     * leaving it open puts a second overlay and a second focus trap between the
     * clerk and the buttons they are reaching for. `onOpenChange` is not called
     * when the `open` PROP changes — only when Radix itself dismisses — so
     * standing it down here does not run the reset below.
     */
    <Dialog
      open={open && !previewing}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setTerm('');
          setResults([]);
          setChosen(prefill);
          setTemplateId('');
          setBundle(null);
          setPreviewing(false);
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate a letter</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-[8rem_8rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label>Class</Label>
              <Select
                value={className}
                onValueChange={(value) => {
                  setClassName(value);
                  setSection(ALL);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Any" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Any</SelectItem>
                  {classes.map((row) => (
                    <SelectItem key={row.id} value={row.name}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Section</Label>
              <Select value={section} onValueChange={setSection}>
                <SelectTrigger disabled={sections.length === 0}>
                  <SelectValue placeholder="Any" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Any</SelectItem>
                  {sections.map((row) => (
                    <SelectItem key={row.id} value={row.name}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="letter-student-search">
                Search by name or admission no.<span className="text-destructive"> *</span>
              </Label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  id="letter-student-search"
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
                  {[chosen.admissionNo, chosen.classSection].filter(Boolean).join(' · ') || '—'}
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
                  {term.trim().length >= 2 || className !== ALL
                    ? 'Nobody on this year’s roll matches.'
                    : 'Type a name or an admission number, or pick a class.'}
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {results.map((candidate) => (
                    <li key={candidate.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-3 p-2.5 text-left transition-colors hover:bg-accent/40"
                        onClick={() => setChosen(candidate)}
                      >
                        <Avatar className="size-8">
                          <AvatarFallback className="text-[0.65rem]">
                            {initials(candidate.name)}
                          </AvatarFallback>
                        </Avatar>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">
                            {candidate.name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {[candidate.admissionNo, candidate.classSection]
                              .filter(Boolean)
                              .join(' · ') || '—'}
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
            The next step shows the certificate as it will read, with a box on every line
            the record cannot fill. Nothing is numbered until you print it
            from there. So this is safe to open just to see what a design
            says.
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
            // Done with the certificate is done with the whole flow.
            onOpenChange(false);
          }
        }}
        busy={pending}
        confirmLabel="Issue and print"
        note="Either button numbers the letter and records it against the student. Print opens the print sheet, and Download saves the same document as a file. The number is kept, so it can be printed again from the register without becoming a second certificate."
        onConfirm={issue}
      />
    </Dialog>
  );
}

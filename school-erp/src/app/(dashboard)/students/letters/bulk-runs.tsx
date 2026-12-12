'use client';

import { FileStack, Loader2, Plus } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
  generateLetterBatch,
  letterBatchPreview,
  letterBatchRoll,
  reprintLetterBatch,
  type LetterCandidate,
} from '@/features/students/letter-actions';
import type { ClassOption } from '@/features/students/student-filters';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';

export interface BulkRun {
  id: string;
  scopeLabel: string | null;
  typeName: string | null;
  count: number;
  generatedBy: string | null;
  generatedOn: string;
}

interface TemplateOption {
  id: string;
  name: string;
}

const ALL = '__all__';

/**
 * A class at a time.
 *
 * ── Why the run is a row and not a job ─────────────────────────────────────
 * The reference product draws Queue → In Progress → Generated. That is a
 * picture of a background worker, and merging forty letters takes about as long
 * as loading this page — so the bundle is handed back on the click, and the row
 * records what went together rather than what stage an imaginary job reached.
 * Three lights that all go green in the same tick would be theatre.
 *
 * What the row IS for is handing the bundle over again: forty letters reprinted
 * one at a time is forty print dialogs.
 */
export function BulkRuns({
  runs,
  templates,
  classes,
  canGenerate,
  canPrint,
}: {
  runs: BulkRun[];
  templates: TemplateOption[];
  classes: ClassOption[];
  canGenerate: boolean;
  canPrint: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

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
            it. Same reason the ticks in the dialog below are paired. */}
        <div className="text-sm">
          <label htmlFor="bulk-letters-type" className="mb-1 block text-xs text-muted-foreground">
            Letter type
          </label>
          <Select
            value={params.get('type') ?? ALL}
            onValueChange={(value) => setParam('type', value)}
          >
            <SelectTrigger id="bulk-letters-type" className="w-52">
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
            New bulk run
          </Button>
        )}
      </div>

      {runs.length === 0 ? (
        <EmptyState
          icon={FileStack}
          title="No bulk runs yet"
          description="A run is one design printed for one class as a single bundle. Every letter in it is numbered and is also listed individually under Student-wise."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Class - Section</th>
                <th className="px-4 py-3 font-medium">Letter type</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 font-medium">Generated by</th>
                <th className="px-4 py-3 font-medium">Certificates</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {runs.map((run) => (
                <BulkRow key={run.id} run={run} canPrint={canPrint} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <NewRunDialog
        open={open}
        onOpenChange={setOpen}
        templates={templates}
        classes={classes}
        // Only a refresh — closing is the preview's, once the bundle in front of
        // the clerk has been printed or saved.
        onDone={() => router.refresh()}
      />
    </div>
  );
}

function BulkRow({ run, canPrint }: { run: BulkRun; canPrint: boolean }) {
  return (
    <tr className="transition-colors hover:bg-accent/40">
      <td className="px-4 py-3 font-medium">{run.scopeLabel ?? '—'}</td>
      <td className="px-4 py-3">{run.typeName ?? '—'}</td>
      <td className="px-4 py-3 text-muted-foreground">{formatDate(run.generatedOn)}</td>
      <td className="px-4 py-3 text-muted-foreground">{run.generatedBy ?? '—'}</td>
      <td className="px-4 py-3 tabular-nums">{run.count}</td>
      {/* Exactly as wide as its buttons, and never wrapped onto two lines —
          see the student-wise register for why this is laid out. */}
      <td className="w-px px-4 py-3 whitespace-nowrap">
        <div className="flex items-center justify-end gap-1">
          {canPrint && (
            // The whole run as one document, under the numbers it went out
            // with — printed, or saved as a single file the office can keep.
            <DocumentRowActions
              label={`the ${run.scopeLabel ?? 'bundle'} run`}
              load={() => reprintLetterBatch(run.id)}
            />
          )}
        </div>
      </td>
    </tr>
  );
}

/**
 * Picking a class, then unpicking the two children it does not apply to.
 *
 * Everyone arrives ticked, because a bulk run is normally the whole class and
 * the exceptions are exceptions. The count sits on the button, so nobody
 * discovers they printed thirty-eight when the class has forty.
 */
function NewRunDialog({
  open,
  onOpenChange,
  templates,
  classes,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: TemplateOption[];
  classes: ClassOption[];
  onDone: () => void;
}) {
  const [className, setClassName] = useState('');
  const [sections, setSections] = useState<string[]>([]);
  const [templateId, setTemplateId] = useState('');
  // The roll is held with the class it belongs to, so "still loading" is
  // derived from the two disagreeing rather than tracked as its own flag that
  // something has to remember to turn off.
  const [loaded, setLoaded] = useState<{ key: string; roll: LetterCandidate[] }>({
    key: '',
    roll: [],
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [bundle, setBundle] = useState<PreviewBundle | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const sectionOptions = classes.find((row) => row.name === className)?.sections ?? [];
  const rollKey = className ? `${className}|${sections.join(',')}` : '';
  const roll = loaded.key === rollKey ? loaded.roll : [];
  const loading = Boolean(className) && loaded.key !== rollKey;
  const chosen = roll.filter((student) => picked.has(student.id));

  useEffect(() => {
    if (!open || !className) return;
    let live = true;
    void letterBatchRoll({ className, sections }).then((result) => {
      if (!live) return;
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      // Everyone arrives ticked: a bulk run is normally the whole class, and
      // the two children it does not apply to are the exception.
      setLoaded({ key: `${className}|${sections.join(',')}`, roll: result.data });
      setPicked(new Set(result.data.map((student) => student.id)));
    });
    return () => {
      live = false;
    };
  }, [open, className, sections]);

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /**
   * Merge the whole run and step through it, without issuing anything.
   *
   * Every ticked child is merged, not a sample: the boxes a design asks for
   * depend on the record behind them, so the class where two children have no
   * religion recorded is exactly the class whose preview differs page to page.
   */
  async function preview() {
    if (!templateId || chosen.length === 0) return;
    setPreviewing(true);
    setBundle(null);
    const result = await letterBatchPreview({
      templateId,
      studentIds: chosen.map((student) => student.id),
    });
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setBundle(result.data);
  }

  /**
   * Number every letter in the run, record them, and hand the bundle back to
   * the preview to print or save as one document.
   *
   * The preview stays open afterwards, deliberately — see the single letter's
   * equivalent. Forty numbered certificates and a printer that jammed is the
   * case this protects.
   */
  async function issue(fieldsByStudent: Record<string, Record<string, string>>) {
    if (!templateId || chosen.length === 0) return null;
    setPending(true);
    const result = await generateLetterBatch({
      templateId,
      className,
      sections,
      studentIds: chosen.map((student) => student.id),
      fieldsByStudent,
    });
    setPending(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return null;
    }
    toast.success(
      `${result.data.count} letter${result.data.count === 1 ? '' : 's'} numbered and recorded.`,
    );
    onDone();
    return result.data;
  }

  return (
    // Stood down while the preview is up — see the single letter's dialog.
    <Dialog
      open={open && !previewing}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setClassName('');
          setSections([]);
          setTemplateId('');
          setLoaded({ key: '', roll: [] });
          setPicked(new Set());
          setBundle(null);
          setPreviewing(false);
        }
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Generate for a class</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>
                Class<span className="text-destructive"> *</span>
              </Label>
              <Select
                value={className}
                onValueChange={(value) => {
                  setClassName(value);
                  setSections([]);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Pick a class" />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((row) => (
                    <SelectItem key={row.id} value={row.name}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label>Sections</Label>
              <div className="flex flex-wrap items-center gap-3 rounded-md border border-input px-3 py-2">
                {sectionOptions.length === 0 ? (
                  <span className="text-sm text-muted-foreground">
                    {className
                      ? 'This class has no sections — the whole class is included.'
                      : 'Pick a class first.'}
                  </span>
                ) : (
                  /* Box and text are SIBLINGS, paired by id, never a <label>
                     wrapping the box. Radix renders a Checkbox as a <button>, a
                     button is a labelable element, and a <label> forwards
                     activation to the control it wraps — so the box's click
                     bubbles to the label, the label re-fires it at the box, and
                     the two loop until the tab stops answering. Paired, the
                     label forwards once to a control that is not its
                     descendant, so nothing comes back. */
                  sectionOptions.map((section) => (
                    <div key={section.id} className="flex items-center gap-1.5 text-sm">
                      <Checkbox
                        id={`bulk-letters-section-${section.id}`}
                        checked={sections.includes(section.name)}
                        onCheckedChange={(value) =>
                          setSections((current) =>
                            value === true
                              ? [...current, section.name]
                              : current.filter((name) => name !== section.name),
                          )
                        }
                      />
                      <label
                        htmlFor={`bulk-letters-section-${section.id}`}
                        className="cursor-pointer"
                      >
                        {section.name}
                      </label>
                    </div>
                  ))
                )}
                {sectionOptions.length > 0 && sections.length === 0 && (
                  <span className="text-xs text-muted-foreground">
                    None ticked — every section.
                  </span>
                )}
              </div>
            </div>
          </div>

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

          {className && (
            <div className="rounded-lg border border-border">
              <div className="flex items-center gap-3 border-b border-border p-2.5">
                <div className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id="bulk-letters-everyone"
                    checked={picked.size === roll.length && roll.length > 0}
                    onCheckedChange={(value) =>
                      setPicked(
                        value === true ? new Set(roll.map((student) => student.id)) : new Set(),
                      )
                    }
                  />
                  <label htmlFor="bulk-letters-everyone" className="cursor-pointer">
                    Everyone
                  </label>
                </div>
                <span className="text-sm text-muted-foreground">
                  {loading ? 'Reading the roll…' : `${chosen.length} of ${roll.length} ticked`}
                </span>
              </div>

              <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                {roll.map((student) => (
                  <li key={student.id}>
                    <div className="flex items-center gap-3 p-2.5 hover:bg-accent/40">
                      <Checkbox
                        id={`bulk-letters-roll-${student.id}`}
                        checked={picked.has(student.id)}
                        onCheckedChange={(value) => toggle(student.id, value === true)}
                      />
                      <label
                        htmlFor={`bulk-letters-roll-${student.id}`}
                        className="min-w-0 cursor-pointer"
                      >
                        <span className="block truncate text-sm font-medium">{student.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[student.admissionNo, student.classSection].filter(Boolean).join(' · ')}
                        </span>
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            The next step shows the run one child at a time, so a line like conduct can
            say something different for each of them. What you type is carried
            forward as the starting answer on the next page. Each letter is
            numbered on its own and listed under Student-wise. The run is
            saved too, so the bundle can be printed again as one document.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={preview} disabled={previewing || !templateId || chosen.length === 0}>
            {previewing && !bundle && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Preview {chosen.length > 0 ? chosen.length : ''}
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
        note="Either button numbers every letter in the run and records each one against its student. Print opens the print sheet for the whole bundle, and Download saves it as one file."
        onConfirm={issue}
      />
    </Dialog>
  );
}

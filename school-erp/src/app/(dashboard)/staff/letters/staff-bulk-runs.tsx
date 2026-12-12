'use client';

import { FileStack, Loader2, Plus, Search, Users, X } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { DocumentRowActions } from '@/components/shared/document-row-actions';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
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
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  generateStaffLetterBatch,
  reprintStaffLetterBatch,
  staffBatchRoll,
  staffLetterBatchPreview,
  type StaffCandidate,
} from '@/features/staff/letter-actions';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';

export interface StaffBulkRun {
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
 * A department at a time.
 *
 * ── Why the runs are a register and not a button ────────────────────────────
 * Staff bulk runs existed before this screen did: `generateStaffLetterBatch`
 * has always written a `document_batches` row, and nothing ever read one back.
 * So a school that issued twelve experience certificates to the science
 * department in one go, and was asked for the bundle again a week later, had to
 * reprint twelve rows one at a time through twelve print sheets — with no
 * screen anywhere that could even say the twelve had gone out together.
 *
 * The children's letters have had this half since bulk runs were written. This
 * is that screen with the noun changed, reading the same table underneath, so
 * an office that has learnt one has learnt the other.
 *
 * ── Why the row is a row and not a job ──────────────────────────────────────
 * Merging twelve letters takes about as long as loading this page, so the
 * bundle is handed back on the click and the row records what went together —
 * not what stage an imaginary background worker reached.
 */
export function StaffBulkRuns({
  runs,
  templates,
  departments,
  canGenerate,
  canPrint,
}: {
  runs: StaffBulkRun[];
  templates: TemplateOption[];
  departments: string[];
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
          <label htmlFor="staff-bulk-type" className="mb-1 block text-xs text-muted-foreground">
            Letter type
          </label>
          <Select
            value={params.get('type') ?? ALL}
            onValueChange={(value) => setParam('type', value)}
          >
            <SelectTrigger id="staff-bulk-type" className="w-52">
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
          description="A run is one design printed for one department as a single bundle. Every letter in it is numbered and is also listed individually under Staff-wise."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="bg-muted/60">
              <tr className="text-left">
                <th className="px-4 py-3 font-medium">Department</th>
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
                <tr key={run.id} className="transition-colors hover:bg-accent/40">
                  <td className="px-4 py-3 font-medium">{run.scopeLabel ?? '—'}</td>
                  <td className="px-4 py-3">{run.typeName ?? '—'}</td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {formatDate(run.generatedOn)}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{run.generatedBy ?? '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{run.count}</td>
                  {/* Exactly as wide as its buttons and never wrapped — see the
                      staff-wise register for why this column is laid out. */}
                  <td className="w-px px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1">
                      {canPrint && (
                        <DocumentRowActions
                          label={`this run of ${run.count}`}
                          load={() => reprintStaffLetterBatch(run.id)}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <BatchDialog
        open={open}
        onOpenChange={setOpen}
        templates={templates}
        departments={departments}
        // Only a refresh — closing is the preview's, once the bundle in front of
        // the clerk has been printed or saved.
        onIssued={() => router.refresh()}
      />
    </div>
  );
}

/** A department at a time — one bundle, every letter still numbered on its own. */
function BatchDialog({
  open,
  onOpenChange,
  templates,
  departments,
  onIssued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: TemplateOption[];
  departments: string[];
  onIssued: () => void;
}) {
  const [department, setDepartment] = useState(ALL);
  const [templateId, setTemplateId] = useState('');
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState<{ key: string; roll: StaffCandidate[] }>({
    key: '',
    roll: [],
  });
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [bundle, setBundle] = useState<PreviewBundle | null>(null);
  const [previewing, setPreviewing] = useState(false);

  const rollKey = open ? department : '';
  const loading = open && loaded.key !== rollKey;
  /*
   * The roll for the department currently chosen, or nothing while the next
   * one is still being read.
   *
   * Memoised rather than computed inline so the identity is stable: a fresh `[]`
   * on every render would make the search filter below re-run on every keystroke
   * anywhere in the dialog, and the eslint rule that says so is right.
   */
  const roll = useMemo(
    () => (loaded.key === rollKey ? loaded.roll : []),
    [loaded, rollKey],
  );
  const chosen = roll.filter((person) => picked.has(person.id));

  // Filtered for the eye only: what is TICKED is what is issued, so narrowing
  // the list cannot quietly drop somebody already ticked out of the run.
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return roll;
    return roll.filter(
      (person) =>
        person.name.toLowerCase().includes(needle) ||
        (person.employeeNo ?? '').toLowerCase().includes(needle) ||
        (person.role ?? '').toLowerCase().includes(needle),
    );
  }, [roll, query]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void staffBatchRoll({ department: department === ALL ? null : department }).then((result) => {
      if (!live) return;
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setLoaded({ key: department, roll: result.data });
      setPicked(new Set(result.data.map((person) => person.id)));
    });
    return () => {
      live = false;
    };
  }, [open, department]);

  /**
   * Merge the run and step through it, one person at a time.
   *
   * Everybody ticked is merged rather than a sample of one: whether a design
   * needs a box for `{{qualification}}` depends on whose record is behind it,
   * and a department is not uniform in what it has recorded.
   */
  async function preview() {
    if (!templateId || chosen.length === 0) return;
    setPreviewing(true);
    setBundle(null);
    const result = await staffLetterBatchPreview({
      templateId,
      staffIds: chosen.map((person) => person.id),
    });
    if (!result.ok) {
      setPreviewing(false);
      notifyActionFailure(result);
      return;
    }
    setBundle(result.data);
  }

  async function issue(fieldsByStaff: Record<string, Record<string, string>>) {
    if (!templateId || chosen.length === 0) return null;
    setPending(true);
    const result = await generateStaffLetterBatch({
      templateId,
      department: department === ALL ? null : department,
      staffIds: chosen.map((person) => person.id),
      fieldsByStaff,
    });
    setPending(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return null;
    }
    toast.success(
      `${result.data.count} letter${result.data.count === 1 ? '' : 's'} numbered and recorded.`,
    );
    onIssued();
    return result.data;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setDepartment(ALL);
          setTemplateId('');
          setQuery('');
          setLoaded({ key: '', roll: [] });
          setPicked(new Set());
          setBundle(null);
          setPreviewing(false);
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Generate for a department</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Department</Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All staff</SelectItem>
                  {departments.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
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
          </div>

          <div className="overflow-hidden rounded-lg border border-border">
            <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface/60 p-2.5">
              {/* Box and text are SIBLINGS, paired by id, never a <label>
                  wrapping the box. Radix renders a Checkbox as a <button>, a
                  button is a labelable element, and a <label> forwards
                  activation to the control it wraps — so the box's click
                  bubbles to the label, the label re-fires it at the box, and
                  the two loop until the tab stops answering. Paired, the label
                  forwards once to a control that is not its descendant, so
                  nothing comes back. */}
              <div className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-accent/40">
                <Checkbox
                  id="staff-letters-everyone"
                  checked={picked.size === roll.length && roll.length > 0}
                  onCheckedChange={(value) =>
                    setPicked(value === true ? new Set(roll.map((p) => p.id)) : new Set())
                  }
                />
                <label htmlFor="staff-letters-everyone" className="cursor-pointer">
                  Everyone
                </label>
              </div>

              <Badge variant="secondary">
                <Users aria-hidden />
                {loading ? 'Reading the staff list…' : `${chosen.length} of ${roll.length} ticked`}
              </Badge>

              <div className="relative ml-auto w-full sm:w-48">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Find a name…"
                  className="h-8 pl-8"
                  aria-label="Search this department"
                />
              </div>
            </div>

            {loading ? (
              <p className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the staff list…
              </p>
            ) : shown.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                {query ? `Nobody here matches “${query}”.` : 'Nobody is in this department.'}
              </p>
            ) : (
              <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                {shown.map((person) => (
                  <li key={person.id}>
                    <div className="flex items-center gap-3 p-2.5 hover:bg-accent/40">
                      <Checkbox
                        id={`staff-letters-roll-${person.id}`}
                        checked={picked.has(person.id)}
                        onCheckedChange={(value) =>
                          setPicked((current) => {
                            const next = new Set(current);
                            if (value === true) next.add(person.id);
                            else next.delete(person.id);
                            return next;
                          })
                        }
                      />
                      <label
                        htmlFor={`staff-letters-roll-${person.id}`}
                        className="min-w-0 cursor-pointer"
                      >
                        <span className="block truncate text-sm font-medium">{person.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {[person.employeeNo, person.role].filter(Boolean).join(' · ') || '—'}
                        </span>
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            The next step shows the run one person at a time, so a line can say something
            different about each of them. What you type is carried forward as
            the starting answer on the next page. Each letter is numbered on
            its own, and the run prints — or downloads — as one document.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            <X className="size-4" aria-hidden />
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
        note="Either button numbers every letter in the run and records each one against its member of staff. Print opens the print sheet for the whole bundle, and Download saves it as one file."
        onConfirm={issue}
      />
    </Dialog>
  );
}

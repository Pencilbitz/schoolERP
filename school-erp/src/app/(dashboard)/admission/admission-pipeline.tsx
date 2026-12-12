'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import {
  CalendarClock,
  ChevronDown,
  FileCheck2,
  FileText,
  Globe,
  MoreHorizontal,
  PenLine,
  Plus,
  Send,
  SquareArrowOutUpRight,
  UserRoundCheck,
  Users,
  Wand2,
  Zap,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DataTable } from '@/components/shared/data-table';
import {
  ADMISSION_ENTRY_WORDS,
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_LABELS,
  ADMISSION_STAGES,
} from '@/features/admission/constants';
import {
  EVALUATION_VERDICT,
  describePassRule,
  describeSiblingMatch,
  sourceLabel,
} from '@/features/admission/constants';
import type {
  EnquiryDocumentStatus,
  EnquiryFeeStatus,
  EnquirySiblingMatch,
} from '@/features/admission/queries';
import { composeHandoffQuery } from '@/features/communication/handoff';
import { STAGE_TONE } from '@/features/admission/stage-visuals';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AdmissionEvaluationRow, AdmissionOutcome, AdmissionStage } from '@/types/database';
import {
  ActiveFilterPills,
  NO_FILTERS,
  PipelineFilterButton,
  matchesFilters,
  type FilterContext,
  type PipelineFilters,
} from './pipeline-filters';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  previewAdmissionDocument,
  previewAdmissionDocumentBulk,
  renderAdmissionDocumentBulk,
} from '@/features/admission/print-actions';
import { DocumentPreviewDialog } from '@/components/shared/document-preview-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { documentFileName, downloadPdf, printHtml } from '@/lib/print-frame';
import type { PreviewBundle } from '@/features/templates/fill-preview';
import { SelectionBar, stageWord, type PrintableTemplate } from './selection-bar';

/** Mirrors the `max(200)` on `bulkPrintSchema`, which is the real limit. */
const PRINT_LIMIT = 200;
import { QuickAddDialog } from './quick-add-dialog';
import { SendMessageDialog, type ChannelAvailability } from './send-dialog';
import { StageStepper, type PortalStatus } from './stage-stepper';

export interface EnquiryListItem {
  id: string;
  enquiry_no: string | null;
  application_no: string | null;
  admission_no: string | null;
  student_name: string;
  parent_name: string | null;
  phone: string | null;
  /** Only for knowing whether an email can be addressed here; never displayed. */
  email: string | null;
  class_applied: string | null;
  section: string | null;
  source: string | null;
  status: AdmissionStage;
  outcome: AdmissionOutcome | null;
  follow_up_date: string | null;
  academic_session_id: string | null;
  student_id: string | null;
  /** Set by the public form and by nothing else, so a staff edit to `source`
   *  cannot make a walk-in look like it arrived overnight, or the reverse. */
  submitted_online: boolean;
  created_at: string;
}

/** The stage tabs, plus the two cuts that are not stages. */
type StageFilter = AdmissionStage | 'all' | 'due' | 'online' | 'sibling' | 'passed' | 'unmarked';

// The pill half of STAGE_TONE, which is the copy that must not drift from it.
const STAGE_TONES: Record<AdmissionStage, string> = Object.fromEntries(
  ADMISSION_STAGES.map((stage) => [stage, STAGE_TONE[stage].pill]),
) as Record<AdmissionStage, string>;

export function AdmissionPipeline({
  enquiries,
  today,
  nextFollowup,
  siblings,
  evaluations,
  fees,
  documents,
  templates,
  activeStages,
  entryStages,
  configured,
  portal,
  channels,
  channelsUnavailable,
  schoolName,
  canEdit,
  canPrint,
  canExport,
  canConfigure,
  canCompose,
}: {
  enquiries: EnquiryListItem[];
  /**
   * The school's own day, resolved by the server page.
   *
   * A prop rather than a clock read here, for the reason `schoolToday`'s own
   * docblock gives: a component that reads the clock during its render is
   * impure — the same props produce different output on two consecutive
   * renders — and `react-hooks/purity` refuses it. A `useMemo` factory runs
   * during render too, so it was not a containment. `StaffDayView` takes the
   * same prop from the same helper.
   */
  today: string;
  nextFollowup: Record<string, string>;
  /**
   * Students already enrolled who look like each record's siblings (0228).
   * Keyed by enquiry; absent for the records nothing matched, which is most of
   * them — and empty altogether for a school that has the setting switched off.
   */
  siblings: Record<string, EnquirySiblingMatch[]>;
  /**
   * The entrance-test result per record, from `vw_admission_evaluation` (0232).
   * Records whose class has no papers are absent — there is nothing to say
   * about a test that class does not sit.
   */
  evaluations: Record<string, AdmissionEvaluationRow>;
  /**
   * What each applicant owes and has paid (0233).
   *
   * Empty for a school with no application fee configured, which is why the
   * column is left out altogether rather than filled with dashes — "no fee is
   * charged" and "the fee is unpaid" must not look alike.
   */
  fees: Record<string, EnquiryFeeStatus>;
  /**
   * How far each applicant is through the papers their class must hand in.
   *
   * Same rule as the fees: absent for a school that requires nothing, and for a
   * record still at enquiry, which has not been asked for anything yet.
   */
  documents: Record<string, EnquiryDocumentStatus>;
  templates: PrintableTemplate[];
  /** The stages this school runs, in pipeline order. */
  activeStages: readonly AdmissionStage[];
  /**
   * The stages this school may create a record AT, in pipeline order — always
   * at least the enquiry. Separate from `activeStages` because they answer
   * different questions: a school may run every stage and still want every
   * record to begin at the first of them.
   */
  entryStages: readonly AdmissionStage[];
  /**
   * Whether the school has ever saved its admission setup.
   *
   * Only the empty list uses it, and only to decide which advice is honest —
   * see the note on `emptyDescription` below. Everything else on this screen
   * works the same either way.
   */
  configured: boolean;
  portal: PortalStatus;
  /** Which channels this school can actually send on. See `configuredChannels`. */
  channels: ChannelAvailability;
  /** Why, in a sentence, when none of them can. Composed server-side. */
  channelsUnavailable: string;
  schoolName: string;
  canEdit: boolean;
  canPrint: boolean;
  canExport: boolean;
  canConfigure: boolean;
  /**
   * Whether this user may write in the communication module.
   *
   * The composer is another module's screen with another module's permission
   * on it, so this is asked of `communication` rather than inferred from
   * `canEdit` here — a registrar who may take enquiries is not automatically
   * somebody who may address four hundred families.
   */
  canCompose: boolean;
}) {
  const router = useRouter();
  const [stageFilter, setStageFilter] = useState<StageFilter>('all');
  const [filters, setFilters] = useState<PipelineFilters>(NO_FILTERS);
  const [selection, setSelection] = useState<RowSelectionState>({});
  /**
   * Who the dialogs are about.
   *
   * Null means "whatever is ticked". A row's own menu sets it to that one row,
   * so printing a single hall ticket does not require ticking the box first and
   * clearing it afterwards — and, crucially, does not silently act on the
   * eleven rows somebody ticked ten minutes ago and forgot.
   */
  const [target, setTarget] = useState<EnquiryListItem[] | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [printPending, startPrint] = useTransition();
  /**
   * The one print refusal that is worth a dialog: not a single selected record
   * could fill the fields its form needs. Everything else either prints, or
   * prints and names what it left out in a toast.
   */
  const [printBlocked, setPrintBlocked] = useState<{
    ids: string[];
    templateId: string;
    fields: Record<string, Record<string, string>>;
    reason: string;
    /** What the clerk was reaching for, so "anyway" offers the same thing. */
    action: 'print' | 'download';
  } | null>(null);

  /**
   * The run being looked at before it is printed.
   *
   * `ids` and `templateId` are held alongside the merged bundle because the
   * print is issued from what was ASKED FOR, not from what the preview managed
   * to draw: a record left out of the preview for being at the wrong stage is
   * still worth sending, so the print path can name it in its "not ready" list
   * rather than silently agreeing it never existed.
   */
  const [preview, setPreview] = useState<{
    ids: string[];
    templateId: string;
    bundle: PreviewBundle | null;
  } | null>(null);

  const context = useMemo<FilterContext>(
    () => ({ nextFollowup, siblings, evaluations, fees, documents, today }),
    [nextFollowup, siblings, evaluations, fees, documents, today],
  );

  /**
   * The filters applied, before any quick cut.
   *
   * Everything downstream — the stage counts, the chip counts, the rows —
   * derives from this one list, so a tile reading 12 and a table showing 12 is
   * arithmetic rather than a coincidence two code paths have to maintain. The
   * alternative, counting the season and listing the filtered set, is how a
   * screen ends up claiming 40 applications and showing four.
   */
  const narrowed = useMemo(
    () => enquiries.filter((row) => matchesFilters(row, filters, context)),
    [enquiries, filters, context],
  );

  const counts = useMemo(() => {
    const map: Record<string, number> = {
      all: narrowed.length,
      due: 0,
      online: 0,
      sibling: 0,
      passed: 0,
      unmarked: 0,
    };
    for (const stage of ADMISSION_STAGES) map[stage] = 0;
    for (const enquiry of narrowed) {
      map[enquiry.status] = (map[enquiry.status] ?? 0) + 1;
      if (enquiry.submitted_online) map.online += 1;
      if (siblings[enquiry.id]?.length) map.sibling += 1;

      const verdict = evaluations[enquiry.id]?.verdict;
      if (verdict === 'pass') map.passed += 1;
      if (verdict === 'not_started' || verdict === 'in_progress') map.unmarked += 1;
      const due = nextFollowup[enquiry.id];
      if (due && due <= today && !enquiry.student_id) map.due += 1;
    }
    return map;
  }, [narrowed, nextFollowup, siblings, evaluations, today]);

  const filtered = useMemo(() => {
    if (stageFilter === 'all') return narrowed;
    if (stageFilter === 'online') return narrowed.filter((e) => e.submitted_online);
    if (stageFilter === 'sibling') return narrowed.filter((e) => siblings[e.id]?.length);
    if (stageFilter === 'passed') {
      return narrowed.filter((e) => evaluations[e.id]?.verdict === 'pass');
    }
    if (stageFilter === 'unmarked') {
      return narrowed.filter((e) => {
        const verdict = evaluations[e.id]?.verdict;
        return verdict === 'not_started' || verdict === 'in_progress';
      });
    }
    if (stageFilter === 'due') {
      return narrowed.filter((e) => {
        const due = nextFollowup[e.id];
        return due && due <= today && !e.student_id;
      });
    }
    return narrowed.filter((e) => e.status === stageFilter);
  }, [narrowed, stageFilter, nextFollowup, siblings, evaluations, today]);

  // Resolved against the whole list rather than the filtered one: a row that was
  // ticked and then filtered out of view is still ticked, and the bar keeps
  // saying so rather than quietly dropping it from the count.
  /**
   * Print a named form for these records, straight away.
   *
   * ── Why there is no dialog in front of this ────────────────────────────────
   * There was one, and its whole job was a `<select>` asking which form — a
   * question the menu that called it now answers by showing the forms. What is
   * left is a cap and a refusal, and neither needs a modal on the way IN.
   *
   * ── The window opens first, synchronously ──────────────────────────────────
   * Before the action is awaited, while the click is still on the stack.
   * `window.open` after an `await` has crossed a task boundary and every
   * current browser blocks it as a pop-up; the symptom is a button that
   * intermittently does nothing, depending on how fast the server replied.
   */
  /**
   * Merge the run and show it, a record at a time, before anything prints.
   *
   * Nothing is written by this — an admission form carries no number and the
   * only thing a print files is what the clerk typed on it, which happens when
   * they press the button in the preview. Opening one to see what a design says
   * is free.
   */
  /**
   * Hand these records to the message composer and go there.
   *
   * The other half of `Message`. That dialog is the short form — this text,
   * these families, out now — and this is the door to everything it
   * deliberately refuses to duplicate: a send date, an attached circular, the
   * SMS→WhatsApp cascade, approval before it leaves. Only the ids travel; the
   * composer's page resolves them to names under the sender's own session, and
   * `audience.ts` reads them again before a word goes out. See `handoff.ts`.
   */
  function composeHref(rows: EnquiryListItem[]): string {
    return `/communication/compose?${composeHandoffQuery(
      'applicants',
      rows.map((row) => row.id),
    )}`;
  }

  function openPreview(ids: string[], templateId: string) {
    if (!templateId || ids.length === 0) return;

    if (ids.length > PRINT_LIMIT) {
      toast.error(
        `${ids.length} selected — a single print run takes at most ${PRINT_LIMIT}. ` +
          'Narrow the selection and print in batches.',
      );
      return;
    }

    setPreview({ ids, templateId, bundle: null });

    // One record asks the single-record action, which can say WHICH stage this
    // applicant is at when a form does not apply to them. The bulk one can only
    // say that none of them matched, which is a poor way to describe one.
    const work =
      ids.length === 1
        ? previewAdmissionDocument({ enquiryId: ids[0], templateId })
        : previewAdmissionDocumentBulk({ enquiryIds: ids, templateId });

    void work.then((result) => {
      if (!result.ok) {
        setPreview(null);
        notifyActionFailure(result);
        return;
      }
      setPreview({ ids, templateId, bundle: result.data });
    });
  }

  /**
   * Merge the run for real, keep what was typed on each form, and hand the
   * bundle back to whoever asked — the preview prints or saves it.
   *
   * Null on a refusal, having opened the "nothing was ready" dialog. That
   * dialog offers to print anyway, because a form the record cannot fully fill
   * is sometimes exactly what the office wants.
   */
  async function printForms(
    ids: string[],
    templateId: string,
    fields: Record<string, Record<string, string>>,
    action: 'print' | 'download',
    force = false,
  ): Promise<{ html: string; title: string } | null> {
    if (!templateId || ids.length === 0) return null;

    // `bulkPrintSchema` caps one render at 200. Said before anything is merged,
    // rather than discovered as a validation error behind a spinner.
    if (ids.length > PRINT_LIMIT) {
      toast.error(
        `${ids.length} selected — a single print run takes at most ${PRINT_LIMIT}. ` +
          'Narrow the selection and print in batches.',
      );
      return null;
    }

    const result = await renderAdmissionDocumentBulk({
      enquiryIds: ids,
      templateId,
      force,
      fieldsByEnquiry: fields,
    });

    if (!result.ok) {
      // The action fails only when NOTHING could be rendered, and its message
      // already names why per record.
      setPrintBlocked({ ids, templateId, fields, reason: result.error, action });
      return null;
    }

    setPrintBlocked(null);

    // Every record left out is named. A bulk print that silently drops eleven
    // of forty hall tickets is discovered at the exam hall.
    if (result.data.skipped.length > 0) {
      toast.warning(
        `${action === 'download' ? 'Saved' : 'Printed'} ${result.data.count} of ` +
          `${ids.length}. Not ready: ` +
          result.data.skipped
            .slice(0, 3)
            .map((s) => `${s.name} (${s.reasons.join(', ')})`)
            .join('; ') +
          (result.data.skipped.length > 3 ? `, and ${result.data.skipped.length - 3} more` : ''),
      );
    }
    if (result.data.unresolved.length > 0) {
      toast.warning(
        `${action === 'download' ? 'Saved' : 'Printed'} with ` +
          `${result.data.unresolved.length} unfilled field(s): ` +
          result.data.unresolved.join(', '),
      );
    }

    return {
      html: result.data.html,
      title: `${result.data.templateName} (${result.data.count})`,
    };
  }

  const selectedRows = useMemo(
    () => enquiries.filter((row) => selection[row.id]),
    [enquiries, selection],
  );

  /** What the dialogs act on: one row from its own menu, or the selection. */
  const acting = target ?? selectedRows;

  /**
   * The questions this school's data can actually answer.
   *
   * A filter for an entrance test a school does not run, or a fee it does not
   * charge, is a control that always returns nothing — and a school that tries
   * it once concludes the feature is broken. Same reasoning as the chips, which
   * have hidden their empty cuts since they were written.
   */
  const chargesFees = useMemo(() => Object.values(fees).some((fee) => fee.due > 0), [fees]);
  const requiresDocuments = Object.keys(documents).length > 0;
  const runsEvaluation = Object.keys(evaluations).length > 0;
  const findsSiblings = Object.keys(siblings).length > 0;

  const filterOptions = useMemo(
    () => ({
      // Only the classes and sources the season actually contains. A list of
      // every class the school runs would offer twelve cuts that return nothing.
      classes: [...new Set(enquiries.map((row) => row.class_applied ?? ''))]
        .filter((value) => value !== '')
        .sort(),
      sources: [...new Set(enquiries.map((row) => row.source ?? ''))]
        .filter((value) => value !== '')
        .sort(),
      showFee: chargesFees,
      showDocuments: requiresDocuments,
      showEvaluation: runsEvaluation,
      showSiblings: findsSiblings,
    }),
    [enquiries, chargesFees, requiresDocuments, runsEvaluation, findsSiblings],
  );

  const columns = useMemo<ColumnDef<EnquiryListItem, unknown>[]>(() => {
    const base: ColumnDef<EnquiryListItem, unknown>[] = [
      {
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && 'indeterminate')
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(value === true)}
            aria-label="Select every record on this page"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(value === true)}
            // The row itself opens the record. Without this, ticking a box
            // navigates away from the selection being built.
            onClick={(event) => event.stopPropagation()}
            aria-label={`Select ${row.original.student_name}`}
          />
        ),
      },
      {
        id: 'student',
        header: 'Applicant',
        meta: 'Applicant',
        accessorFn: (row) =>
          [
            row.student_name,
            row.enquiry_no,
            row.application_no,
            row.admission_no,
            row.phone,
            // The parent's name and the class are searched from here too, so
            // one box answers every way a registrar looks a family up rather
            // than only the ways the Applicant column happens to display.
            row.parent_name,
            row.class_applied,
            // Searching a family's surname should find the record whose sibling
            // carries it, which is how a registrar looks a family up.
            ...(siblings[row.id] ?? []).map((match) => match.name),
          ]
            .filter(Boolean)
            .join(' '),
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p className="truncate font-medium">{row.original.student_name}</p>
              {row.original.submitted_online && (
                <span
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-info-subtle px-1.5 py-0.5 text-[0.65rem] font-medium text-info-strong"
                  title="Submitted through the public admission form"
                >
                  <Globe className="size-3" aria-hidden />
                  Online
                </span>
              )}
              <SiblingBadge matches={siblings[row.original.id]} />
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {[row.original.enquiry_no, row.original.application_no].filter(Boolean).join(' · ') ||
                '—'}
            </p>
          </div>
        ),
      },
      {
        id: 'class',
        header: 'Class applied',
        meta: 'Class applied',
        accessorFn: (row) => row.class_applied ?? '',
        cell: ({ row }) => (
          <span className="text-sm">
            {[row.original.class_applied, row.original.section].filter(Boolean).join(' · ') || '—'}
          </span>
        ),
      },
      {
        id: 'contact',
        header: 'Contact',
        meta: 'Contact',
        accessorFn: (row) => `${row.parent_name ?? ''} ${row.phone ?? ''}`,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate text-sm">{row.original.parent_name ?? '—'}</p>
            <p className="truncate text-xs text-muted-foreground">{row.original.phone ?? ''}</p>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Stage',
        meta: 'Stage',
        cell: ({ row }) => (
          <span
            className={cn(
              'inline-flex rounded-md px-2 py-0.5 text-xs font-medium',
              STAGE_TONES[row.original.status],
            )}
          >
            {ADMISSION_STAGE_LABELS[row.original.status]}
          </span>
        ),
      },
    ];

    /**
     * The fee column, only where a fee exists.
     *
     * A school that charges nothing for an application used to get a column of
     * dashes, which reads as "unpaid" at a glance and is a column's width of
     * screen spent saying nothing. Now the question is not asked.
     */
    if (chargesFees) {
      base.push({
        id: 'fee',
        header: 'Application fee',
        meta: 'Application fee',
        accessorFn: (row) => {
          const status = fees[row.id];
          if (!status || status.due === 0) return '';
          return status.paid >= status.due ? 'paid' : 'due';
        },
        cell: ({ row }) => {
          const status = fees[row.original.id];

          // No fee configured for this class is not the same as an unpaid one.
          if (!status || status.due === 0) {
            return <span className="text-muted-foreground">—</span>;
          }

          const settled = status.paid >= status.due;
          const outstanding = Math.max(status.due - status.paid, 0);

          return (
            <span className="inline-flex flex-col gap-0.5">
              <Badge variant={settled ? 'success' : 'warning'} className="w-fit">
                {settled ? 'Paid' : `Due ${formatCurrency(outstanding)}`}
              </Badge>
              {!settled && status.paid > 0 && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatCurrency(status.paid)} of {formatCurrency(status.due)}
                </span>
              )}
            </span>
          );
        },
      });
    }

    /**
     * The papers, said the same way as the fee.
     *
     * "Done or pending" in the list itself, so the office does not have to open
     * forty records to find the eleven still missing a transfer certificate.
     * The fraction is shown beside the verdict because "pending" alone does not
     * distinguish a file missing one paper from one that has handed in nothing.
     */
    if (requiresDocuments) {
      base.push({
        id: 'documents',
        header: 'Documents',
        meta: 'Documents',
        accessorFn: (row) => {
          const status = documents[row.id];
          if (!status) return '';
          return status.provided >= status.required ? 'complete' : 'pending';
        },
        cell: ({ row }) => {
          const status = documents[row.original.id];
          // Not yet asked for: a record still at enquiry, or a class with no
          // requirement of its own.
          if (!status) return <span className="text-muted-foreground">—</span>;

          const complete = status.provided >= status.required;

          return (
            <span className="inline-flex flex-col gap-0.5">
              <Badge variant={complete ? 'success' : 'warning'} className="w-fit">
                {complete ? (
                  <>
                    <FileCheck2 className="size-3" aria-hidden /> Complete
                  </>
                ) : (
                  `${status.required - status.provided} pending`
                )}
              </Badge>
              <span className="text-xs text-muted-foreground tabular-nums">
                {status.provided} of {status.required}
              </span>
            </span>
          );
        },
      });
    }

    if (runsEvaluation) {
      base.push({
        id: 'evaluation',
        header: 'Entrance exam',
        meta: 'Entrance exam',
        accessorFn: (row) => evaluations[row.id]?.verdict ?? '',
        cell: ({ row }) => {
          const result = evaluations[row.original.id];
          // No papers for the class, or a record that has not reached the test:
          // both are "nothing to say", and a dash says it without implying a
          // score of zero.
          if (!result) return <span className="text-muted-foreground">—</span>;

          const verdict = EVALUATION_VERDICT[result.verdict];
          const scored = result.verdict === 'not_started' ? null : `${result.percent}%`;

          return (
            <span
              className="inline-flex flex-col gap-0.5"
              title={describePassRule({
                pass_percent: result.pass_percent,
                require_each_subject: result.require_each_subject,
                total_marks: Number(result.total_marks),
              })}
            >
              <span
                className={cn(
                  'inline-flex w-fit rounded-md px-1.5 py-0.5 text-xs font-medium',
                  verdict.tone,
                )}
              >
                {verdict.short}
              </span>
              {scored && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {result.obtained}/{result.total_marks} · {scored}
                </span>
              )}
            </span>
          );
        },
      });
    }

    base.push(
      {
        accessorKey: 'outcome',
        header: 'Outcome',
        meta: 'Outcome',
        cell: ({ row }) =>
          row.original.outcome ? (
            <Badge
              variant={
                row.original.outcome === 'confirmed'
                  ? 'default'
                  : row.original.outcome === 'rejected'
                    ? 'destructive'
                    : 'secondary'
              }
            >
              {ADMISSION_OUTCOME_LABELS[row.original.outcome]}
            </Badge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: 'followup',
        header: 'Next follow-up',
        meta: 'Next follow-up',
        accessorFn: (row) => nextFollowup[row.id] ?? '',
        cell: ({ row }) => {
          const due = nextFollowup[row.original.id];
          if (!due) return <span className="text-muted-foreground">—</span>;
          const overdue = due <= today && !row.original.student_id;
          return (
            <span
              className={cn(
                'inline-flex items-center gap-1 text-sm',
                overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
              )}
            >
              {overdue && <CalendarClock className="size-3.5" aria-hidden />}
              {formatDate(due)}
            </span>
          );
        },
      },
      {
        accessorKey: 'source',
        header: 'Source',
        meta: 'Source',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {sourceLabel(row.original.source) ?? '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        meta: 'Actions',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowActions
            row={row.original}
            canMessage={canEdit && (channels.sms || channels.email || channels.whatsapp)}
            canCompose={canCompose}
            canPrint={canPrint}
            canConfirm={canEdit}
            templates={templates}
            onMessage={() => {
              setTarget([row.original]);
              setSendOpen(true);
            }}
            composeHref={composeHref([row.original])}
            onPrint={(templateId) => openPreview([row.original.id], templateId)}
          />
        ),
      },
    );

    return base;
  }, [
    nextFollowup,
    siblings,
    evaluations,
    fees,
    documents,
    today,
    chargesFees,
    requiresDocuments,
    runsEvaluation,
    canEdit,
    canPrint,
    canCompose,
    channels,
    channelsUnavailable,
    // The whole list, not just its length: the row menu now renders one entry
    // per form BY NAME, so a renamed or replaced design has to reach it. The
    // count alone was enough while the menu only asked whether any form
    // existed.
    templates,
  ]);

  const chips: { key: StageFilter; label: string }[] = [
    { key: 'all', label: 'All records' },
    { key: 'due', label: 'Follow-up due' },
    { key: 'online', label: 'From the online form' },
    // Only where there is something to cut to: an always-present chip reading
    // zero teaches the office that the feature does not work.
    ...(counts.sibling ? [{ key: 'sibling' as StageFilter, label: 'Sibling already here' }] : []),
    // Both only where the school runs an entrance test at all. "Waiting to be
    // marked" is the one an office works from — it is a to-do list.
    ...(counts.unmarked ? [{ key: 'unmarked' as StageFilter, label: 'Waiting to be marked' }] : []),
    ...(counts.passed ? [{ key: 'passed' as StageFilter, label: 'Passed the test' }] : []),
  ];

  return (
    <div className="space-y-4">
      <StageStepper
        stages={activeStages}
        counts={counts as Record<AdmissionStage, number>}
        // Null whenever the current cut is not a stage, so the stepper shows
        // nothing selected rather than lying about which stage you are in.
        selected={
          activeStages.includes(stageFilter as AdmissionStage)
            ? (stageFilter as AdmissionStage)
            : null
        }
        onSelect={(stage) => setStageFilter((current) => (current === stage ? 'all' : stage))}
        portal={portal}
        canConfigure={canConfigure}
      />

      {/*
        The working surface: the cuts, what is narrowing them, and the rows —
        one panel rather than three floating bands. The chips used to sit on the
        page background between two cards, which read as decoration rather than
        as the control they are.
      */}
      <div className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
        {/*
          One row, two jobs. With nothing ticked it is the stage cuts; with a
          selection live it is what you can do to it.

          Swapped rather than stacked on purpose. Adding a band above the chips
          would push the whole list down on the first tick — the rows would move
          under the cursor that was ticking them, which is what drove the bar to
          the bottom of the viewport in the first place. The two controls are the
          same height, so nothing reflows, and the stage counts remain on the
          stepper immediately above for as long as the chips are away.
        */}
        {selectedRows.length > 0 ? (
          <SelectionBar
            rows={selectedRows}
            templates={templates}
            canEdit={canEdit}
            canPrint={canPrint && templates.length > 0}
            canExport={canExport}
            canMessage={canEdit && (channels.sms || channels.email || channels.whatsapp)}
            canCompose={canCompose}
            onPrint={(templateId) => {
              setTarget(null);
              openPreview(
                selectedRows.map((row) => row.id),
                templateId,
              );
            }}
            onMessage={() => {
              setTarget(null);
              setSendOpen(true);
            }}
            composeHref={composeHref(selectedRows)}
            onClear={() => setSelection({})}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={() => setStageFilter(chip.key)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  stageFilter === chip.key
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-surface hover:bg-muted',
                )}
                aria-pressed={stageFilter === chip.key}
              >
                {chip.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 text-xs font-semibold tabular-nums',
                    stageFilter === chip.key ? 'bg-white/20' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {counts[chip.key] ?? 0}
                </span>
              </button>
            ))}
          </div>
        )}

        <ActiveFilterPills filters={filters} onChange={setFilters} />

        <DataTable
          columns={columns}
          data={filtered}
          searchPlaceholder="Search name, number, phone or parent…"
          getRowId={(row) => row.id}
          rowSelection={selection}
          onRowSelectionChange={setSelection}
          onRowClick={(row) => router.push(`/admission/${row.id}`)}
          /*
           * Two empty lists, two different pieces of advice.
           *
           * A school that has been set up and simply has no records yet is one
           * walk-in away from a pipeline, and the button that takes the walk-in
           * is the right thing to offer.
           *
           * A school that has never saved its admission setup is not. It has no
           * session accepting admissions and no open class, so the enquiry it
           * would type here could not be applied for anything — and "capture a
           * walk-in enquiry" sends it down that road anyway. It gets the
           * walkthrough instead, which is the screen that opens the session, the
           * classes and everything after them, in order.
           */
          emptyTitle={configured ? 'No admission records' : 'Admissions are not set up yet'}
          emptyDescription={
            configured
              ? 'Capture a walk-in enquiry to start the pipeline.'
              : 'Before the first enquiry can be taken, this school needs a session accepting admissions and at least one class open in it. The guided setup asks for those first, then everything that follows.'
          }
          emptyAction={
            !configured ? (
              canConfigure ? (
                <Button asChild>
                  <Link href="/settings/admission-setup/guide">
                    <Wand2 className="size-4" aria-hidden /> Start guided setup
                  </Link>
                </Button>
              ) : undefined
            ) : canEdit ? (
              <AddRecord entryStages={entryStages} viewing={stageFilter} />
            ) : undefined
          }
          toolbar={() => (
            <div className="flex flex-wrap items-center gap-2">
              {/* Beside the full form rather than inside its menu. The two are
                  not the same act at different depths — one is "a parent is on
                  the telephone" and the other is "a completed form is on the
                  desk" — and burying the fast one behind a chevron would leave
                  the office doing the slow one by default, which is the habit
                  this is meant to break. */}
              {canEdit && (
                /* Tinted rather than hairline, and at the full button height:
                   it is one of the two ways a record gets taken, and drawn as
                   an outline button at `sm` it read as another filter control
                   sitting between the search box and Filters. Soft rather than
                   solid keeps the solid one — the full form — the primary. */
                <Button variant="soft" onClick={() => setQuickOpen(true)}>
                  <Zap className="size-4" aria-hidden /> Quick add
                </Button>
              )}
              <PipelineFilterButton
                filters={filters}
                onChange={setFilters}
                options={filterOptions}
                // What the FILTERS admit, against the whole season — not what
                // the quick view on screen happens to show. The panel is about
                // the questions in it, and folding the chip into its count
                // would make Reset appear not to work.
                matching={narrowed.length}
                total={enquiries.length}
              />
              {canEdit && <AddRecord entryStages={entryStages} viewing={stageFilter} />}
            </div>
          )}
        />
      </div>

      {/*
        Both dialogs live here rather than inside the selection bar, because
        both are reachable two ways — from the bar for a selection, and from a
        row's own menu for one record. `target` is what tells them which, and
        clearing it on close is what stops a single-row print from acting on
        the selection the next time the bar's button is pressed.
      */}
      <QuickAddDialog
        open={quickOpen}
        onOpenChange={setQuickOpen}
        // The stage this school starts records at. The same value the full
        // form's primary button falls back to, so a record taken at the counter
        // lands where every other new record lands.
        entryStage={entryStages[0] ?? 'enquiry'}
        canConfigure={canConfigure}
      />

      <SendMessageDialog
        open={sendOpen}
        onOpenChange={(open) => {
          setSendOpen(open);
          if (!open) setTarget(null);
        }}
        rows={acting}
        channels={channels}
        channelsUnavailable={channelsUnavailable}
        schoolName={schoolName}
        onSent={() => setSelection({})}
      />

      <DocumentPreviewDialog
        bundle={preview?.bundle ?? null}
        open={preview !== null}
        onOpenChange={(open) => !open && setPreview(null)}
        busy={printPending}
        confirmLabel="Print"
        primaryAction="download"
        note="Boxes appear only where a record has nothing to print. Anything you type into one stays on that applicant's paperwork. It is not added to their record and does not become a field. It does fill itself in on the next form that asks the same thing. A name or a class should be corrected on the record instead, because that correction also reaches the receipt and the register."
        onConfirm={async (fields, action) =>
          preview ? printForms(preview.ids, preview.templateId, fields, action) : null
        }
      />

      {/*
        The only stop between choosing a form and holding it: not one selected
        record could fill the fields the form cannot go out without.
      */}
      <AlertDialog
        open={printBlocked !== null}
        onOpenChange={(open) => !open && setPrintBlocked(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nothing was ready to print</AlertDialogTitle>
            <AlertDialogDescription>{printBlocked?.reason}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={printPending}>Cancel</AlertDialogCancel>
            {/*
              The same button they pressed, with "anyway" after it — a run the
              office wants as a file is not a run they want to fetch back out
              of the browser's print sheet.
            */}
            <AlertDialogAction
              disabled={printPending}
              onClick={(event) => {
                event.preventDefault();
                if (printBlocked) {
                  const { ids, templateId, fields, action } = printBlocked;
                  startPrint(async () => {
                    const printable = await printForms(ids, templateId, fields, action, true);
                    if (!printable) return;
                    if (action === 'print') {
                      // Printed from this page rather than a pop-up, like the
                      // preview: a blocked window cannot swallow a run the
                      // registrar has now confirmed twice.
                      printHtml(printable.html);
                      return;
                    }
                    const saved = await downloadPdf(
                      printable.html,
                      documentFileName(printable.title),
                    );
                    if (saved) toast.success('Saved to your downloads as a PDF.');
                  });
                }
              }}
            >
              {printBlocked?.action === 'download' ? 'Download anyway' : 'Print anyway'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

    </div>
  );
}

/**
 * What can be done to one record, without ticking it first.
 *
 * The bulk bar answers "these eleven"; this answers "this one", which is the
 * more common act and used to cost a tick, a scroll to the bar, and a tick
 * back. Everything here is also in the bar — nothing is reachable ONLY from a
 * row menu, because a menu behind a glyph is not somewhere a feature can live.
 */
function RowActions({
  row,
  canMessage,
  canCompose,
  canPrint,
  canConfirm,
  templates,
  onMessage,
  composeHref,
  onPrint,
}: {
  row: EnquiryListItem;
  canMessage: boolean;
  canCompose: boolean;
  canPrint: boolean;
  /** May admit. The row itself still decides whether THIS record can be. */
  canConfirm: boolean;
  /**
   * The school's forms, named, as a submenu rather than a dialog.
   *
   * "Print a form" used to open the same modal the selection bar did, with the
   * same `<select>` asking WHICH — one click to open it, one to choose, one to
   * confirm, for a question three names answer on sight.
   */
  templates: PrintableTemplate[];
  onMessage: () => void;
  /** Where "Open in composer" goes, with this record already addressed. */
  composeHref: string;
  onPrint: (templateId: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          // The row navigates. Without this, opening the menu opens the record
          // underneath it.
          onClick={(event) => event.stopPropagation()}
          aria-label={`Actions for ${row.student_name}`}
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="truncate">{row.student_name}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/admission/${row.id}`}>
            <SquareArrowOutUpRight className="size-4" aria-hidden /> Open record
          </Link>
        </DropdownMenuItem>
        {/*
          Admit, from the list.

          A registrar working a morning's shortlist confirms ten children in a
          row, and the way to do it was: open the record, scroll to the rail,
          press Confirm, go back, lose the filter. This is the same act from
          where the work is being done.

          It links rather than opening the dialog here. The dialog needs this
          record's sessions, sections and price lists, and loading three more
          things per row to power a menu item nobody has opened would be paid
          for on every page load of a four-hundred-row list. `?confirm=1` is
          honoured by the record page only where the record really can be
          confirmed, so a stale link lands somewhere sensible.
        */}
        {canConfirm && confirmable(row) && (
          <DropdownMenuItem asChild>
            <Link href={`/admission/${row.id}?confirm=1`}>
              <UserRoundCheck className="size-4" aria-hidden /> Confirm admission
            </Link>
          </DropdownMenuItem>
        )}
        {canMessage && (
          <DropdownMenuItem onSelect={onMessage}>
            <Send className="size-4" aria-hidden /> Send a message
          </DropdownMenuItem>
        )}
        {/* The long way round, for the same one family: a send date, an
            attachment, or a channel cascade this dialog does not offer. */}
        {canCompose && (
          <DropdownMenuItem asChild>
            <Link href={composeHref}>
              <PenLine className="size-4" aria-hidden /> Open in composer
            </Link>
          </DropdownMenuItem>
        )}
        {/*
          The forms listed flat, not behind a submenu.
          
          A submenu would hide them again behind the same "which one?" the
          dialog used to ask, and Radix opens one on hover — which is a gesture
          a touch screen does not have. There are rarely more than three forms;
          three lines is not a menu worth nesting.
        */}
        {canPrint && templates.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              Download a form
            </DropdownMenuLabel>
            {templates.map((template) => (
              <DropdownMenuItem key={template.id} onSelect={() => onPrint(template.id)}>
                <FileText className="size-4 opacity-60" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{template.name}</span>
                <span className="text-xs text-muted-foreground">{stageWord(template.stage)}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Whether this row is one the confirmation dialog could actually finish.
 *
 * The same three facts the record page checks before honouring `?confirm=1`,
 * and the same three `confirm_admission` refuses on: a record short of the
 * confirmation stage, one already converted, and one the school has declined.
 * Offering the item anyway would put a menu entry in front of a registrar whose
 * only possible outcome is an error message.
 */
function confirmable(row: EnquiryListItem): boolean {
  return (
    row.status === 'confirmation' && !row.student_id && row.outcome !== 'rejected'
  );
}

/**
 * "This family is already here", at a glance in the list.
 *
 * The strong matches and the guesses are told apart in the words (0228): a
 * mobile number identifies a household, one parent name in a country of common
 * names does not, and a badge claiming the same certainty for both gets the
 * whole feature ignored. The `title` carries the reason, because a registrar
 * who doubts a badge needs to know what it matched on before trusting the next.
 */
function SiblingBadge({ matches }: { matches?: EnquirySiblingMatch[] }) {
  if (!matches?.length) return null;
  const strong = matches.some((match) => match.confidence === 'strong');

  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[0.65rem] font-medium',
        strong ? 'bg-success-subtle text-success-strong' : 'bg-muted text-muted-foreground',
      )}
      title={matches
        .map(
          (match) =>
            `${match.name}${match.className ? ` (${match.className})` : ''} — ${describeSiblingMatch(match.matchedOn)}`,
        )
        .join('\n')}
    >
      <Users className="size-3" aria-hidden />
      {strong ? 'Sibling here' : 'Possible sibling'}
    </span>
  );
}

/**
 * The button that starts a record, at the stage you are looking at.
 *
 * ── Why the primary button follows the filter ──────────────────────────────
 * A school that starts records at the Application stage does so while working
 * the applications: the form is on the desk, the Application tile is selected,
 * and the button under it should add the thing that is in their hand. Making
 * them open a menu and pick "Application" while the screen already says
 * Application is asking them to state twice what they are doing.
 *
 * When the cut on screen is not a stage — All records, follow-up due, from the
 * online form — there is nothing to follow, so it falls back to the first
 * starting point the school has, which is always the enquiry.
 *
 * ── Why the others stay reachable ─────────────────────────────────────────
 * A walk-in enquiry has to be recordable while the Application tile is
 * selected, or the tile becomes a trap you have to leave before you can take a
 * phone call. So every other starting point is one click away in the menu, and
 * the menu only exists when there is more than one — a school that starts
 * everything as an enquiry sees exactly the button it has always seen.
 */
function AddRecord({
  entryStages,
  viewing,
}: {
  entryStages: readonly AdmissionStage[];
  /** The cut on screen, which is a stage only some of the time. */
  viewing: StageFilter;
}) {
  const primary = entryStages.find((stage) => stage === viewing) ?? entryStages[0] ?? 'enquiry';
  const others = entryStages.filter((stage) => stage !== primary);

  const href = (stage: AdmissionStage) =>
    stage === 'enquiry' ? '/admission/new' : `/admission/new?stage=${stage}`;

  if (others.length === 0) {
    return (
      <Button asChild>
        <Link href={href(primary)}>
          <Plus className="size-4" aria-hidden />
          {ADMISSION_ENTRY_WORDS[primary].button}
        </Link>
      </Button>
    );
  }

  return (
    <div className="flex items-center">
      <Button asChild className="rounded-r-none">
        <Link href={href(primary)}>
          <Plus className="size-4" aria-hidden />
          {ADMISSION_ENTRY_WORDS[primary].button}
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            className="rounded-l-none border-l border-primary-foreground/25 px-2"
            aria-label="Start a record at another stage"
          >
            <ChevronDown className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel>Start a record at</DropdownMenuLabel>
          {others.map((stage) => (
            <DropdownMenuItem key={stage} asChild>
              <Link href={href(stage)} className="flex flex-col items-start gap-0.5">
                <span>{ADMISSION_ENTRY_WORDS[stage].button}</span>
                <span className="text-xs text-muted-foreground">
                  Created already at {ADMISSION_STAGE_LABELS[stage]}
                </span>
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

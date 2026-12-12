'use client';

import {
  ArrowRight,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  PenLine,
  Send,
  Sheet,
  Trash2,
  X,
} from '@/components/icon-set';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';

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
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { advanceEnquiries, deleteEnquiries } from '@/features/admission/bulk-actions';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_LABELS,
  isEnquiryLocked,
  nextStage,
} from '@/features/admission/constants';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import type { BulkOutcome } from '@/features/admission/bulk-actions';
import { formatDate } from '@/lib/format';
import { downloadCsv, toCsv } from '@/lib/csv';
import { cn } from '@/lib/utils';
import type { EnquiryListItem } from './admission-pipeline';

/**
 * The three answers, in the words the single-record dialog uses.
 *
 * Deliberately the same sentences as `decide-dialog.tsx`: a registrar who has
 * learnt what "Waitlisted" does to one candidate should not have to learn it
 * again to do it to forty. Held as a table here rather than imported from that
 * dialog, which is a component and not a vocabulary.
 */
const BULK_DECISIONS: { value: 'shortlist' | 'waitlist' | 'rejected'; what: string }[] = [
  {
    value: 'shortlist',
    what: 'Offer these children a seat. Each admission can then be confirmed.',
  },
  {
    value: 'waitlist',
    what: 'Hold them against a seat falling free. Nothing is offered and nothing is refused.',
  },
  {
    value: 'rejected',
    what: 'Turn the applications down. Each family is told, and none can be confirmed.',
  },
];

/**
 * What you can do to a selection.
 *
 * The bar appears only when something is selected and replaces nothing, so the
 * ordinary toolbar does not shuffle its buttons around as rows are ticked.
 *
 * Every destructive or state-changing action shows the split *before* it runs:
 * how many of the selected records it will actually touch, and by name which
 * ones it will not. The server re-derives that same split from the database
 * rather than trusting this preview — the preview exists so the user is not
 * surprised, not so the server can skip the check.
 *
 * Five actions, all of them backed. Send arrived once `lib/messaging` had real
 * transports behind it: the note that used to stand here said outbound SMS and
 * email had no provider wired up, and that stopped being true — the fee
 * reminders and the portal credentials have gone out over it since. The button
 * is offered only where a school has actually switched a gateway on, which is
 * the same rule with the answer now read from the school rather than assumed.
 *
 * Upload is still not here. Bulk import is its own screen with its own error
 * reporting, and a button that opens a dialog explaining it does nothing is
 * worse than no button.
 *
 * ── Message and Compose, side by side ─────────────────────────────────────
 * They are not the same button at two depths. Message is the short form — this
 * text, these families, out now — and it stays one click because that is the
 * whole reason it exists. Compose carries the same selection into the real
 * composer, which is the only place a message can be scheduled, have a
 * circular attached to it, or be routed down the SMS→WhatsApp cascade.
 *
 * Neither is hidden behind the other. Putting Compose inside a chevron on
 * Message would cost the office a click on the fast path to advertise the slow
 * one; putting Message inside one would make the everyday act the hidden one.
 * Both are here, both say which they are, and the selection reaches the
 * composer intact either way — see `communication/handoff.ts`.
 *
 * ── Where the bar sits, and why it does not shove the list ────────────────
 * At the TOP of the working panel, sticky, so it is the first thing in view
 * once anything is ticked and stays reachable down a long list.
 *
 * The first version was also above the table and was moved to the bottom of the
 * viewport because it PUSHED THE ROWS DOWN the moment a box was ticked — the
 * list moved under the cursor that was ticking it. Moving it back would have
 * reintroduced exactly that, so it does not take a row of its own: the pipeline
 * renders it IN PLACE OF the stage chips, which are the same height and are the
 * wrong control to be reaching for while a selection is live. Nothing reflows,
 * and the stage counts are still on the stepper directly above.
 */

export interface PrintableTemplate {
  id: string;
  name: string;
  stage: string | null;
  page_size: string;
}

/**
 * Which step a form belongs to, in the words the pipeline uses.
 *
 * `both` and null are the same claim — "any record" — and saying "Both" would
 * invite the question "both of what?" from someone who has only ever seen one
 * of the two forms.
 */
export function stageWord(stage: string | null): string {
  if (!stage || stage === 'both') return 'Any step';
  return stage === 'enquiry' ? 'Enquiry' : 'Application';
}

export function SelectionBar({
  rows,
  templates,
  canEdit,
  canPrint,
  canExport,
  canMessage,
  canCompose,
  onPrint,
  onMessage,
  composeHref,
  onClear,
}: {
  rows: EnquiryListItem[];
  /**
   * The school's own forms, so the bar can offer them BY NAME.
   *
   * "Print" told you an action and not an outcome — a school with an enquiry
   * form and an application form had one button for two different pieces of
   * paper, and which one you got was settled inside a dialog after the fact.
   */
  templates: PrintableTemplate[];
  canEdit: boolean;
  /** Already includes "and this school has a form to print". */
  canPrint: boolean;
  canExport: boolean;
  /** Already includes "and this school has a gateway switched on". */
  canMessage: boolean;
  /**
   * Whether this user may write in the communication module at all.
   *
   * A separate desk from admissions, and asked separately: the composer's own
   * page turns a read-only visitor away, so offering the button to somebody it
   * will bounce would be this bar promising something the next screen refuses.
   * No gateway check on this one — the composer states its own reach, and a
   * school setting one up wants the draft written before it does.
   */
  canCompose: boolean;
  /**
   * Print and send are raised rather than owned.
   *
   * Both dialogs are reachable from a row's own menu as well as from here, and
   * two copies of a print dialog is two places for the 200-record cap to drift.
   * The pipeline holds them and decides which records they are about.
   */
  /** Opens the bulk print dialog on a named form. */
  onPrint: (templateId: string) => void;
  onMessage: () => void;
  /**
   * Where Compose goes, with this selection already addressed.
   *
   * A real link rather than a click handler: the ids are on the address, so
   * the composer opens with the chips already drawn server-side, and the
   * office can middle-click it to keep the pipeline open beside the draft.
   */
  composeHref: string;
  onClear: () => void;
}) {
  const [confirm, setConfirm] = useState<'advance' | 'delete' | null>(null);
  const [reason, setReason] = useState('');
  /**
   * Where the records landing on Confirmation stand.
   *
   * Asked here for the same reason the single record asks it on its own rail:
   * Confirmation is the step that HOLDS a decision, and a batch that walked
   * forty candidates into it writing `shortlist` on all forty produced a
   * shortlist that was really a list of everyone who sat the test. It applies
   * only to the records arriving at Confirmation — the server enforces that
   * too — so a mixed selection is not given one word for two different steps.
   */
  const [decision, setDecision] = useState<'shortlist' | 'waitlist' | 'rejected'>('shortlist');
  const [pending, startTransition] = useTransition();

  if (rows.length === 0) return null;

  const movable = rows.filter((row) => !isEnquiryLocked(row) && nextStage(row.status) !== null);
  const deletable = rows.filter((row) => !isEnquiryLocked(row));

  /**
   * Where "forward" actually goes.
   *
   * The pipeline moves each record one step from wherever IT is, so a selection
   * spanning two stages has two destinations — and "Move forward" said neither.
   * When they agree the button names the step; when they do not it says so
   * plainly rather than naming one of them and being wrong about the rest.
   */
  const destinations = [...new Set(movable.map((row) => nextStage(row.status)!))];
  /** The records this move actually walks into Confirmation. */
  const landingOnConfirmation = movable.filter(
    (row) => nextStage(row.status) === 'confirmation',
  );
  const destination = destinations.length === 1 ? destinations[0] : null;
  const moveLabel = destination
    ? `Move to ${ADMISSION_STAGE_LABELS[destination]}`
    : `Move forward (${destinations.length} different steps)`;

  function run(
    action: () => Promise<ActionResult<BulkOutcome>>,
    verb: string,
  ) {
    startTransition(async () => {
      const result = await action();
      setConfirm(null);

      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      setReason('');

      const { affected, blocked, missing } = result.data;
      const tail = [
        blocked.length > 0
          ? `${blocked.length} left alone: ${blocked
              .slice(0, 3)
              .map((b) => `${b.name} (${b.reason})`)
              .join(', ')}${blocked.length > 3 ? `, and ${blocked.length - 3} more` : ''}`
          : null,
        missing > 0 ? `${missing} no longer exist` : null,
      ]
        .filter(Boolean)
        .join('. ');

      if (affected === 0) {
        toast.warning(`Nothing was ${verb}. ${tail}`);
      } else if (tail) {
        toast.warning(`${affected} ${verb}. ${tail}.`);
      } else {
        toast.success(`${affected} ${verb}.`);
      }

      onClear();
    });
  }

  return (
    <>
      <div className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-none border border-primary/30 bg-card/95 px-2.5 py-1.5 shadow-md backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium">
          <span className="inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold tabular-nums text-primary-foreground">
            {rows.length}
          </span>
          selected
        </span>

        <span className="h-5 w-px bg-border" aria-hidden />

        {canMessage && (
          <Button variant="outline" size="sm" onClick={onMessage}>
            <Send className="size-4" aria-hidden /> Message
          </Button>
        )}

        {canCompose && (
          <Button
            asChild
            variant="outline"
            size="sm"
            title="Open these families in the message composer. There you can schedule it, attach a circular, or let the system pick the cheapest channel for each person"
          >
            <Link href={composeHref}>
              <PenLine className="size-4" aria-hidden /> Compose
            </Link>
          </Button>
        )}

        {/*
          One form: a button that says which. Several: a menu that says which,
          each with the step it belongs to.

          The step is a label, not a filter — every admission form is offered on
          every record now, because an office hands out the application form at
          enquiry and prints an enquiry slip long after admission. What the word
          beside the name does is warn: an application form on a record still at
          enquiry will have blank lines, and reading that before pressing is
          better than discovering it at the printer.
        */}
        {canPrint && templates.length === 1 && (
          <Button variant="outline" size="sm" onClick={() => onPrint(templates[0].id)}>
            <FileText className="size-4" aria-hidden /> {templates[0].name}
          </Button>
        )}

        {canPrint && templates.length > 1 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm">
                <Download className="size-4" aria-hidden /> Download a form
                <ChevronDown className="size-3.5 opacity-60" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-64">
              <DropdownMenuLabel>Download as PDF</DropdownMenuLabel>
              {templates.map((template) => (
                <DropdownMenuItem key={template.id} onSelect={() => onPrint(template.id)}>
                  <FileText className="size-4 opacity-60" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{template.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {stageWord(template.stage)}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {canExport && (
          <Button variant="outline" size="sm" onClick={() => exportCsv(rows)}>
            <Sheet className="size-4" aria-hidden /> Excel sheet
          </Button>
        )}

        {canEdit && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirm('advance')}
              disabled={pending || movable.length === 0}
            >
              <ArrowRight className="size-4" aria-hidden /> {moveLabel}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirm('delete')}
              disabled={pending}
              className="text-destructive hover:text-destructive"
            >
              <Trash2 className="size-4" aria-hidden /> Delete
            </Button>
          </>
        )}

        <Button variant="ghost" size="sm" onClick={onClear} className="ml-auto">
          <X className="size-4" aria-hidden /> Clear
        </Button>
      </div>

      <AlertDialog
        open={confirm === 'advance'}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {destination
                ? `Move ${movable.length} record(s) to ${ADMISSION_STAGE_LABELS[destination]}?`
                : `Move ${movable.length} record(s) forward?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {destination ? (
                <>
                  Each one moves from {ADMISSION_STAGE_LABELS[destination]}&apos;s previous step to{' '}
                  <strong>{ADMISSION_STAGE_LABELS[destination]}</strong>.
                </>
              ) : (
                <>
                  These are at different steps, so each moves one step from where it is:{' '}
                  {destinations.map((stage) => ADMISSION_STAGE_LABELS[stage]).join(', ')}.
                </>
              )}{' '}
              The pipeline only moves forward, so this cannot be undone from here.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Split rows={rows} eligible={movable} verb="move" />

          {/*
            The decision, asked only when something is actually landing on
            Confirmation. A batch moving enquiries into Application has no
            decision to record, and offering three radio buttons there would be
            asking a question whose answer is discarded.
          */}
          {landingOnConfirmation.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">
                {landingOnConfirmation.length === 1
                  ? `Where does ${landingOnConfirmation[0].student_name} stand?`
                  : landingOnConfirmation.length === movable.length
                    ? `Where do these ${movable.length} candidates stand?`
                    : `Where do the ${landingOnConfirmation.length} reaching Confirmation stand?`}
              </p>
              <div role="radiogroup" aria-label="Decision" className="space-y-1.5">
                {BULK_DECISIONS.map((option) => {
                  const picked = decision === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={picked}
                      disabled={pending}
                      onClick={() => setDecision(option.value)}
                      className={cn(
                        'flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
                        picked ? 'border-primary bg-primary/5' : 'hover:bg-muted/50',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-1 size-2 shrink-0 rounded-full',
                          picked ? 'bg-primary' : 'bg-muted-foreground/40',
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">
                          {ADMISSION_OUTCOME_LABELS[option.value]}
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                          {option.what}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending || movable.length === 0}
              onClick={(event) => {
                event.preventDefault();
                run(
                  () =>
                    advanceEnquiries({
                      ids: movable.map((row) => row.id),
                      outcome: decision,
                    }),
                  'moved forward',
                );
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {landingOnConfirmation.length > 0 && decision === 'rejected'
                ? 'Move forward & decline'
                : 'Move forward'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={confirm === 'delete'}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
            setReason('');
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deletable.length} record(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes each enquiry along with its follow-ups, documents and stage history. It
              cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <Split rows={rows} eligible={deletable} verb="delete" />

          <div className="space-y-1.5">
            <Label htmlFor="delete-reason">Reason</Label>
            <Textarea
              id="delete-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={2}
              placeholder="Duplicate entries created during the camp on Saturday"
            />
            {/* Not a formality. Everything else about these applicants is about
                to cascade away; the audit row this reason goes onto is the only
                thing that will still say they were here. */}
            <p className="text-xs text-muted-foreground">
              Recorded permanently against each record. Once deleted, this is the only trace of them
              that remains.
            </p>
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending || deletable.length === 0 || reason.trim().length < 10}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                run(
                  () => deleteEnquiries({ ids: deletable.map((row) => row.id), reason }),
                  'deleted',
                );
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * What the selection will and will not do, before it does it.
 *
 * A confirmed admission is finished business — a student record exists and may
 * already carry receipts — so it can be neither moved nor deleted. Saying which
 * records those are, by name, is the difference between a user who understands
 * the count and one who thinks the button half-worked.
 */
function Split({
  rows,
  eligible,
  verb,
}: {
  rows: EnquiryListItem[];
  eligible: EnquiryListItem[];
  verb: string;
}) {
  const ids = new Set(eligible.map((row) => row.id));
  const skipped = rows.filter((row) => !ids.has(row.id));

  if (skipped.length === 0) return null;

  return (
    <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
      <p className="font-medium">
        {skipped.length} of the {rows.length} selected cannot be {verb}d:
      </p>
      <ul className="mt-1.5 max-h-40 space-y-0.5 overflow-y-auto text-muted-foreground">
        {skipped.map((row) => (
          <li key={row.id} className="truncate">
            {row.student_name} —{' '}
            {isEnquiryLocked(row)
              ? row.outcome === 'confirmed'
                ? ADMISSION_OUTCOME_LABELS.confirmed.toLowerCase()
                : 'already a student'
              : `already at ${ADMISSION_STAGE_LABELS[row.status].toLowerCase()}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

function exportCsv(rows: EnquiryListItem[]) {
  const headers = [
    'Enquiry no',
    'Application no',
    'Admission no',
    'Student',
    'Parent',
    'Phone',
    'Class applied',
    'Section',
    'Stage',
    'Outcome',
    'Source',
    'Submitted online',
    'Created',
  ];

  const body = rows.map((row) => [
    row.enquiry_no,
    row.application_no,
    row.admission_no,
    row.student_name,
    row.parent_name,
    row.phone,
    row.class_applied,
    row.section,
    ADMISSION_STAGE_LABELS[row.status],
    row.outcome ? ADMISSION_OUTCOME_LABELS[row.outcome] : '',
    row.source,
    row.submitted_online ? 'Yes' : 'No',
    formatDate(row.created_at),
  ]);

  downloadCsv(
    `admissions-${new Date().toISOString().slice(0, 10)}.csv`,
    toCsv(headers, body),
  );
}

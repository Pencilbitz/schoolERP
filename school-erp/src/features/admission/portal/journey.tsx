'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FilePen,
  FileText,
  FileUp,
  IndianRupee,
  Loader2,
  Lock,
  Milestone,
  Paperclip,
  Phone,
  RotateCcw,
} from '@/components/icon-set';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import {
  DateField,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/shared/form-fields';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGES,
  ADMISSION_STAGE_LABELS,
  GENDERS,
  stageIndex,
} from '@/features/admission/constants';
import {
  loadApplication,
  loadJourney,
  loadPrintable,
  renderPortalDocument,
  submitApplicationStep,
  uploadApplicationDocument,
  type PortalPrintable,
} from '@/features/admission/portal/actions';
import { draftKey, useFormDraft } from '@/features/admission/portal/draft';
import {
  portalContinueSchema,
  type PortalContinueInput,
} from '@/features/admission/portal/schema';
import {
  customFieldsOf,
  parentFacingLayout,
  pathsOf,
  stepsFrom,
} from '@/features/admission/portal/steps';
import {
  PORTAL_CONTROLS,
  PortalActions,
  StepRail,
  revealFirstProblem,
} from '@/features/admission/portal/shell';
import { applicationPath } from '@/features/admission/portal/paths';
import { rememberApplicant } from '@/features/admission/portal/session';
import type { PortalConfig } from '@/features/admission/portal/config';
import { checkCustomFields } from '@/features/custom-fields/check-on-submit';
import { checkRequiredFields } from '@/features/custom-fields/check-required';
import { LayoutFieldGroup } from '@/features/custom-fields/layout-fields';
import { splitPortalStages, type ResolvedField } from '@/features/custom-fields/layout';
import { formatCurrency, formatDate } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import { savePdfFrom, warmPdfRendererAt } from '@/lib/print-frame';

import { cn } from '@/lib/utils';
import type { PortalJourney, PortalJourneyDocument } from '@/types/database';

/**
 * One family's application, and everything they can still do about it.
 *
 * ── The shape of this screen is the shape of the journey ───────────────────
 * Four panels, in the order they actually happen: where the application has
 * got to, the rest of the form, the fee, the documents. A parent who is not
 * confident with forms should be able to answer "what do I have to do now?" by
 * reading downwards and stopping at the first thing that is not ticked.
 *
 * ── The gate ───────────────────────────────────────────────────────────────
 * When the school reviews enquiries first (0045, wired up in 0248), the second
 * half of the form is not shown at all — not shown and disabled, not shown with
 * a message underneath. A form somebody can type into and cannot submit is a
 * worse explanation than a sentence saying the school is looking at it.
 *
 * `can_apply` is decided in the database for exactly this reason: whether a
 * school reviews first is a setting no browser can read, and two places
 * deciding it is two places to disagree.
 */
export function ApplicationJourney({
  config,
  code,
  reference,
  phone,
  schoolPhone,
}: {
  config: PortalConfig;
  code?: string;
  reference: string;
  phone: string;
  schoolPhone: string | null;
}) {
  const [journey, setJourney] = useState<PortalJourney | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  /**
   * Re-read the application.
   *
   * Called after every write on this page — finishing the form, sending a
   * document — because each of those changes what the panels below it should
   * say, and a page that shows a stale stage next to a fresh confirmation is a
   * page nobody trusts.
   */
  const refresh = useCallback(async () => {
    const result = await loadJourney(reference, phone, code);
    if (result.ok) {
      setJourney(result.data);
      setFailed(null);
    } else {
      setFailed(result.error);
    }
  }, [reference, phone, code]);

  useEffect(() => {
    // `alive` rather than a bare call: a parent switching between siblings on
    // one number starts a second read before the first has answered, and
    // without this the slower of the two wins and paints the wrong child.
    let alive = true;

    void (async () => {
      const result = await loadJourney(reference, phone, code);
      if (!alive) return;

      if (result.ok) {
        setJourney(result.data);
        setFailed(null);
      } else {
        setFailed(result.error);
      }
    })();

    return () => {
      alive = false;
    };
  }, [reference, phone, code]);

  /**
   * Whether this school asks anything at all after the enquiry.
   *
   * A school that has moved no section to Step 2 has nothing for the parent to
   * fill, and that is a legitimate arrangement — but it must not render as an
   * empty gap under the stage ladder. A parent who has been told the school
   * will "take this forward" and then finds a blank page concludes the form is
   * broken, which is the one thing this page exists to stop them concluding.
   */
  const hasSecondStep = splitPortalStages(config.layout).application.length > 0;

  /**
   * Which "rest of the form" this parent is offered — and never both, because
   * two panels of remaining questions are two lists that drift apart.
   *
   * The application form is THE form where a school has one: arranged once and
   * rendered by the office and the family alike (0250). So it wins — but only
   * when the school has actually arranged it.
   *
   * That qualification is the fix (0498). The test used to be "does the
   * application form have any fields on it", and an unconfigured form resolves
   * to every field the product ships — so it was true for every school in the
   * deployment and the application form won every time. A school that had gone
   * to Settings → Form fields → Portal, arranged its public form and moved
   * three sections to Step 2 never saw any of it: its parents were handed the
   * office's entire record instead, ninety inputs of it, and the requirements
   * the school had set were on a screen nobody was ever shown.
   *
   * So: the form the school arranged. The application form when they arranged
   * that one, the portal's own Step 2 when they arranged the public form and
   * not the other, and — for a school that has arranged neither, which is the
   * shipped state and by far the commonest — the full form exactly as before.
   */
  const applicationFormWins = config.applicationArranged || !config.portalArranged;
  const hasApplicationForm =
    parentFacingLayout(config.applicationLayout).length > 0 &&
    (applicationFormWins || !hasSecondStep);

  if (failed) {
    return (
      <div className="rounded-lg border border-warning/30 bg-warning-subtle p-4 text-sm">
        <p className="font-medium text-warning-foreground">{failed}</p>
        {schoolPhone && (
          <p className="mt-1 text-muted-foreground">
            The school office can help on {schoolPhone}.
          </p>
        )}
      </div>
    );
  }

  if (!journey) {
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Opening your application…
      </p>
    );
  }

  return (
    <div className="space-y-6">
      <StatusPanel journey={journey} schoolPhone={schoolPhone} />

      {journey.awaiting_approval ? (
        <WaitingPanel schoolPhone={schoolPhone} />
      ) : journey.can_apply && hasApplicationForm ? (
        <ApplicationGate config={config} code={code} reference={reference} phone={phone} />
      ) : journey.can_apply && hasSecondStep ? (
        <ApplicationStep
          config={config}
          code={code}
          reference={reference}
          phone={phone}
          onSaved={refresh}
        />
      ) : (
        <NothingToFillPanel schoolPhone={schoolPhone} />
      )}

      {journey.fee_amount !== null && journey.fee_amount > 0 && (
        <FeePanel journey={journey} schoolPhone={schoolPhone} />
      )}

      {journey.pdf_mode !== 'hidden' && (
        <YourFormPanel
          reference={reference}
          phone={phone}
          code={code}
          mode={journey.pdf_mode}
        />
      )}

      {journey.documents.length > 0 && (
        <DocumentsPanel
          documents={journey.documents}
          reference={reference}
          phone={phone}
          code={code}
          locked={!journey.can_apply}
          onUploaded={refresh}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The chrome every panel below shares                                         */
/* -------------------------------------------------------------------------- */

/**
 * The colour a panel is in, and it is only ever in one.
 *
 * ── What the colours mean here ─────────────────────────────────────────────
 * Not decoration, and not one hue per topic. On this page the tone answers the
 * only question the parent came with — whose turn is it:
 *
 *   amber    yours. Something on this panel is waiting for you to do it.
 *   emerald  done, or nothing needed from you.
 *   sky      the school's. Information, not a task.
 *   violet   a thing you may take away, if you want it.
 *
 * So the fee panel is amber while money is outstanding and emerald once it is
 * not; the documents panel is amber while one paper is missing. A parent can
 * scroll the page without reading it and still know where to stop, which is the
 * whole job of this screen.
 *
 * Held in a record rather than written at each site so a panel can never be
 * striped in one colour and washed in another — the same discipline, and the
 * same four keys, as `TONES` in the fee counter.
 */
type Tone = 'sky' | 'amber' | 'emerald' | 'violet';

const TONES: Record<Tone, { crown: string; chip: string; wash: string; pill: string }> = {
  sky: {
    crown: 'from-sky-500 via-sky-500/60 to-sky-500/5',
    chip: 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200',
    wash: 'from-sky-50/90 dark:from-sky-500/10',
    pill: 'bg-sky-100 text-sky-700 dark:bg-sky-500/25 dark:text-sky-100',
  },
  amber: {
    crown: 'from-amber-400 via-amber-400/60 to-amber-400/5',
    chip: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-200',
    wash: 'from-amber-50/90 dark:from-amber-500/10',
    pill: 'bg-amber-100 text-amber-800 dark:bg-amber-500/25 dark:text-amber-100',
  },
  emerald: {
    crown: 'from-emerald-500 via-emerald-500/60 to-emerald-500/5',
    chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200',
    wash: 'from-emerald-50/90 dark:from-emerald-500/10',
    pill: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/25 dark:text-emerald-100',
  },
  violet: {
    crown: 'from-violet-500 via-violet-500/60 to-violet-500/5',
    chip: 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200',
    wash: 'from-violet-50/90 dark:from-violet-500/10',
    pill: 'bg-violet-100 text-violet-800 dark:bg-violet-500/25 dark:text-violet-100',
  },
};

/**
 * "Your turn", "Done", "₹100 due" — the panel's answer, beside its name.
 *
 * Six words at most. It is read before the paragraph under it and very often
 * instead of it, so it must be the whole answer rather than a category.
 */
function StatusPill({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold',
        TONES[tone].pill,
      )}
    >
      {children}
    </span>
  );
}

/**
 * One panel of the journey.
 *
 * ── Why they are all the same shape now ────────────────────────────────────
 * They were four differently-built cards: one opened with a grey uppercase
 * reference, one with an icon and a bold line, one with a plain sentence, and
 * the headings were three different sizes. Read downwards on a phone that is
 * not a sequence of steps — it is four unrelated boxes, and a parent looking
 * for "what do I have to do now" has to read all of them to find out that the
 * answer was in the fourth.
 *
 * So every panel has the same three things in the same places: a tone down its
 * top edge and behind its icon, a name, and — on the right of the name — the
 * pill that says whether it wants anything. The body is whatever the panel is
 * about.
 *
 * `overflow-clip` and not `hidden`: two of these panels hold a form whose
 * action bar is `position: sticky`, and `hidden` would make this box a scroll
 * container and stop it sticking. See `PortalActions` in `shell.tsx`.
 */
function JourneyPanel({
  tone,
  icon: Icon,
  title,
  hint,
  status,
  action,
  panelRef,
  children,
}: {
  tone: Tone;
  icon: typeof Milestone;
  title: string;
  /** A line under the name. The school's own words where there are any. */
  hint?: ReactNode;
  /** The `StatusPill`, or a `Badge` where the school has decided an outcome. */
  status?: ReactNode;
  /** A control belonging to the panel, pushed to the far right of its head. */
  action?: ReactNode;
  /** For the two panels that scroll themselves back into view between steps. */
  panelRef?: React.Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section
      ref={panelRef}
      className="scroll-mt-4 overflow-clip rounded-xl border border-border bg-card"
    >
      {/* Inside the rounding rather than a `border-top`, which cannot follow a
          radius without squaring both corners off. */}
      <div className={cn('h-[3px] w-full bg-gradient-to-r', TONES[tone].crown)} aria-hidden />

      <div
        className={cn(
          'flex items-start gap-3 border-b border-border/70 bg-gradient-to-br to-transparent px-5 py-4',
          TONES[tone].wash,
        )}
      >
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-lg',
            TONES[tone].chip,
          )}
          aria-hidden
        >
          <Icon className="size-4.5" />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h3 className="text-base leading-tight font-semibold tracking-tight text-balance">
              {title}
            </h3>
            {status}
          </div>
          {hint && (
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{hint}</p>
          )}
        </div>

        {action && <div className="-my-1 shrink-0">{action}</div>}
      </div>

      <div className="p-5">{children}</div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 1. Where it has got to                                                      */
/* -------------------------------------------------------------------------- */

function StatusPanel({
  journey,
  schoolPhone,
}: {
  journey: PortalJourney;
  schoolPhone: string | null;
}) {
  const reached = stageIndex(journey.stage);

  return (
    <JourneyPanel
      tone="sky"
      icon={Milestone}
      title={journey.student_name}
      hint={
        <>
          {journey.class_applied && (
            <span className="font-medium text-foreground">{journey.class_applied}</span>
          )}
          {journey.class_applied && ' · '}
          <span className="font-mono">{journey.reference}</span>
          {journey.submitted_on && ` · applied ${formatDate(journey.submitted_on)}`}
        </>
      }
      status={
        journey.outcome ? (
          <Badge variant={journey.outcome === 'rejected' ? 'destructive' : 'default'}>
            {ADMISSION_OUTCOME_LABELS[journey.outcome]}
          </Badge>
        ) : (
          <StatusPill tone="sky">{ADMISSION_STAGE_LABELS[journey.stage]}</StatusPill>
        )
      }
    >
      {/* The same four stages the school sees, so the two are never telling
          different stories about the same application.

          Drawn on a rail rather than as a bulleted list. Four circles in a
          column with nothing between them is four items; joined, and with the
          travelled part of the line in the colour of the ticks, it is a
          distance — which is what a parent is actually asking about when they
          open this page. */}
      <ol>
        {ADMISSION_STAGES.map((stage, index) => {
          const done = index < reached;
          const here = index === reached;
          const last = index === ADMISSION_STAGES.length - 1;

          return (
            <li key={stage} className="flex gap-3.5">
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold',
                    here
                      ? 'border-primary bg-primary text-primary-foreground'
                      : done
                        ? 'border-success/40 bg-success-subtle text-success-strong'
                        : 'border-border text-muted-foreground',
                  )}
                >
                  {done ? '✓' : index + 1}
                </span>
                {!last && (
                  <span
                    className={cn(
                      'w-0.5 flex-1 rounded-full',
                      done ? 'bg-success-strong/35' : 'bg-border',
                    )}
                    aria-hidden
                  />
                )}
              </div>

              <div className={cn('min-w-0', last ? 'pb-0' : 'pb-4')}>
                <p
                  className={cn(
                    'text-sm leading-7',
                    here
                      ? 'font-semibold text-foreground'
                      : done
                        ? 'text-foreground'
                        : 'text-muted-foreground',
                  )}
                >
                  {ADMISSION_STAGE_LABELS[stage]}
                </p>
                {here && (
                  <p className="text-xs font-medium text-primary">You are here</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {journey.updated_on && (
        <p className="mt-4 border-t pt-3 text-xs text-muted-foreground">
          Last updated {formatDate(journey.updated_on)}.
          {schoolPhone && ` For anything more, please call the school on ${schoolPhone}.`}
        </p>
      )}
    </JourneyPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* 2a. The gate                                                                */
/* -------------------------------------------------------------------------- */

function WaitingPanel({ schoolPhone }: { schoolPhone: string | null }) {
  return (
    <JourneyPanel
      tone="sky"
      icon={Clock3}
      title="The school is looking at your enquiry"
      status={<StatusPill tone="sky">Nothing to do</StatusPill>}
    >
      <p className="text-sm leading-relaxed text-foreground">
        There is nothing for you to do right now. As soon as they accept it, come back to this same
        page with your mobile number and the rest of the form will be waiting for you here.
      </p>
      {schoolPhone && (
        <Button asChild variant="outline" size="sm" className="mt-4">
          <a href={`tel:${schoolPhone}`}>
            <Phone className="size-4" aria-hidden />
            Call the school on {schoolPhone}
          </a>
        </Button>
      )}
    </JourneyPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* 2b. The application form — the same one the office fills in                 */
/* -------------------------------------------------------------------------- */

/**
 * The button, and the form it opens.
 *
 * ── Why a button and a separate screen ─────────────────────────────────────
 * The application form is long — it is the whole record, not a handful of extra
 * questions — and dropping sixty inputs underneath a stage ladder makes a page
 * nobody can find their way down. So the panel states what it is, says how long
 * it will take, and opens the form when the parent decides to start.
 *
 * Closing it does not lose anything: every keystroke is already in the draft
 * (`draft.ts`), and what has been submitted is on the record.
 */
function ApplicationGate({
  config,
  code,
  reference,
  phone,
}: {
  config: PortalConfig;
  code?: string;
  reference: string;
  phone: string;
}) {
  // Counted off the parent's view of the form, not the office's. Promising
  // "40 things" and then showing 26 is a promise broken on the next screen.
  const visible = useMemo(
    () => parentFacingLayout(config.applicationLayout),
    [config.applicationLayout],
  );
  const questions = visible.reduce((count, group) => count + group.fields.length, 0);

  // Remembered before the link is followed, so the form's own page knows whose
  // application it is opening without the reference or the number travelling in
  // the URL. See `session.ts`.
  function go() {
    rememberApplicant(config.schoolId, { reference, phone });
  }

  return (
    <JourneyPanel
      tone="amber"
      icon={FilePen}
      title="Fill in your application"
      status={<StatusPill tone="amber">Your turn</StatusPill>}
      hint={`This is the full admission form — the same one the school office fills in. It asks about ${questions} things across ${visible.length} section${
        visible.length === 1 ? '' : 's'
      }. You can save and come back; nothing you type is lost.`}
    >
      <Button asChild size="lg" className="h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm">
        <Link href={applicationPath(code)} onClick={go}>
          <FileUp className="size-4" aria-hidden />
          Fill application form
        </Link>
      </Button>
    </JourneyPanel>
  );
}

/**
 * The whole application form, section by section.
 *
 * Every field comes from `config.applicationLayout` — the school's own
 * arrangement of `form_key = 'application'`, which is what its staff screens
 * render too. Nothing here decides what to ask.
 *
 * Three fields are drawn as text rather than as inputs: the student's name, the
 * class and the mobile number. The database refuses to change them from this
 * door (0247), and a box that ignores what is typed into it is a lie.
 */
export function FullApplicationForm({
  config,
  code,
  reference,
  phone,
  onSaved,
  onClose,
}: {
  config: PortalConfig;
  code?: string;
  reference: string;
  phone: string;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const [identity, setIdentity] = useState<{ name: string; className: string | null } | null>(null);
  const panel = useRef<HTMLElement>(null);

  const steps = useMemo(
    () => stepsFrom(parentFacingLayout(config.applicationLayout)),
    [config.applicationLayout],
  );
  const [at, setAt] = useState(0);

  const form = useForm<PortalContinueInput>({
    resolver: zodResolver(portalContinueSchema),
    defaultValues: {
      reference,
      phone,
      parent_name: '',
      email: '',
      dob: '',
      gender: '',
      address: '',
      previous_school: '',
      notes: '',
      section: '',
      details: {},
      custom_fields: {},
    },
  });

  const draft = useFormDraft(draftKey(config.schoolId, 'continue'), form, ['reference', 'phone']);

  useEffect(() => {
    let alive = true;

    void (async () => {
      const result = await loadApplication(reference, phone, code);
      if (!alive) return;

      if (result.ok) {
        const row = result.data;
        setIdentity({ name: row.student_name, className: row.class_applied });
        form.reset(
          {
            ...form.getValues(),
            parent_name: row.parent_name ?? '',
            email: row.email ?? '',
            dob: row.dob ?? '',
            gender: row.gender ?? '',
            address: row.address ?? '',
            previous_school: row.previous_school ?? '',
            notes: row.notes ?? '',
            details: (row.details ?? {}) as Record<string, string | number | boolean>,
            custom_fields: row.custom_fields ?? {},
          },
          { keepDefaultValues: true },
        );
      }
      setLoaded(true);
    })();

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, phone, code]);

  const columnFields = useMemo(
    () =>
      new Map<string, ResolvedField>(
        parentFacingLayout(config.applicationLayout)
          .flatMap((group) => group.fields)
          .filter((field) => field.source === 'column')
          .map((field) => [field.key, field]),
      ),
    [config.applicationLayout],
  );

  const col = (key: string, fallback: string) => ({
    control: form.control,
    name: key as Path<PortalContinueInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
  });

  const slots: Record<string, ReactNode> = {
    parent_name: <TextField {...col('parent_name', 'Parent or guardian')} />,
    email: <TextField {...col('email', 'Email')} type="email" />,
    dob: <DateField {...col('dob', 'Date of birth')} />,
    gender: (
      <SelectField
        {...col('gender', 'Gender')}
        options={GENDERS.map((value) => ({ value, label: value }))}
        placeholder="Prefer not to say"
      />
    ),
    address: <TextAreaField {...col('address', 'Address')} rows={2} />,
    previous_school: <TextField {...col('previous_school', 'Present or previous school')} />,
    notes: <TextAreaField {...col('notes', 'Anything the school should know')} rows={2} />,
    section: <TextField {...col('section', 'Preferred section')} />,
    // Not the parent's to change — shown as text above the form instead. A
    // rendered input the database would ignore is worse than no input.
    student_name: null,
    class_applied: null,
    phone: null,
    academic_session_id: null,
    // Office fields. They belong to how the school works the record, not to the
    // family filling it in.
    source: null,
    follow_up_date: null,
    status: null,
  };

  /** Everything wrong with one section, and nothing else. */
  async function sectionIsSound(index: number): Promise<boolean> {
    const step = steps[index];
    const typed = await form.trigger(pathsOf(step) as Path<PortalContinueInput>[]);
    const required = checkRequiredFields(form, step.groups, 'details').ok;
    const custom = checkCustomFields(form, customFieldsOf(step));
    return typed && required && custom;
  }

  /**
   * Move a section, and put its first line where the parent is looking.
   *
   * The panel rather than the page, because on the status page there is a stage
   * ladder above this and scrolling past it on every Next is a page that jumps
   * about. `scroll-mt-4` on the section keeps it off the top edge.
   */
  function goTo(index: number) {
    setAt(index);
    panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /**
   * Checked before it advances, not only at the end.
   *
   * The form used to let a parent walk forward through six sections and refuse
   * the whole thing on the last button, throwing them back to section two with
   * no memory of what they had done wrong. The rules are the same rules; they
   * are simply applied where the mistake was made.
   */
  async function next() {
    if (!(await sectionIsSound(at))) {
      revealFirstProblem(panel.current);
      return;
    }
    goTo(at + 1);
  }

  async function onSubmit(values: PortalContinueInput) {
    for (let index = 0; index < steps.length; index += 1) {
      if (await sectionIsSound(index)) continue;
      goTo(index);
      revealFirstProblem(panel.current);
      return;
    }

    // `application`: this form drew `config.applicationLayout`, so the school's
    // application-form requirements are the ones the parent was shown, and the
    // only ones the database may refuse the save for (0498).
    const result = handleActionResult(
      form,
      await submitApplicationStep(values, code, 'application'),
    );
    if (!result) return;

    draft.clear();
    setSaved(true);
    toast.success('Your application has been sent to the school.');
    await onSaved();
  }

  if (saved) {
    return (
      <JourneyPanel
        tone="emerald"
        icon={CheckCircle2}
        title="Your application is with the school"
        status={<StatusPill tone="emerald">Sent</StatusPill>}
        hint="You can come back to this page with your mobile number at any time to see how it is getting on."
      >
        <Button variant="outline" size="sm" onClick={() => setSaved(false)}>
          <RotateCcw className="size-4" aria-hidden />
          Change something
        </Button>
      </JourneyPanel>
    );
  }

  const step = steps[at];
  const last = at === steps.length - 1;

  return (
    <JourneyPanel
      panelRef={panel}
      tone="amber"
      icon={FilePen}
      title="Application form"
      status={<StatusPill tone="amber">Your turn</StatusPill>}
      // The number is not repeated here. `PortalSignedIn` prints it at the top
      // of this page, grouped and labelled, and a second copy four lines down
      // reads as a rendering fault rather than as emphasis.
      hint={
        identity ? (
          <>
            For <strong className="font-semibold text-foreground">{identity.name}</strong>
            {identity.className && ` · ${identity.className}`}
          </>
        ) : undefined
      }
      action={
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      {steps.length > 1 && (
        <div className="-mx-5 -mt-5 mb-5 border-b border-border/60 bg-surface/40 px-5 py-4">
          <StepRail
            steps={steps.map((entry) => ({ key: entry.key, title: entry.title }))}
            current={at}
            onGoTo={setAt}
          />
        </div>
      )}

      {!loaded ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading what the school already has…
        </p>
      ) : (
        <Form {...form}>
          <form
            // Bound inside the handler rather than handed to `handleSubmit`
            // during render: `onSubmit` reads the panel ref to scroll back to a
            // failed section, and `react-hooks/refs` — rightly — will not have a
            // ref-reading function passed to anything while rendering.
            onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
            className={cn('space-y-5', PORTAL_CONTROLS)}
          >
            {draft.restored && (
              <p className="flex items-center gap-2 rounded-lg border border-info/30 bg-info-subtle px-3 py-2 text-xs text-info-strong">
                <RotateCcw className="size-3.5 shrink-0" aria-hidden />
                We kept what you had already typed here.
              </p>
            )}

            {step?.groups.map((group) => (
              <LayoutFieldGroup
                key={group.key}
                control={form.control}
                group={group}
                slots={slots}
                columns={2}
                detailPrefix="details"
                heading={steps.length === 1}
              />
            ))}

            <PortalActions
              inset="panel"
              onBack={at > 0 ? () => goTo(at - 1) : undefined}
              note={
                last
                  ? 'Nothing is sent to the school until you submit.'
                  : `Section ${at + 1} of ${steps.length}. You can come back to this at any time.`
              }
            >
              {last ? (
                <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting && (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  )}
                  Submit application
                </Button>
              ) : (
                <Button type="button" size="lg" onClick={next}>
                  Next
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              )}
            </PortalActions>
          </form>
        </Form>
      )}
    </JourneyPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* 2c. The portal's own second step (0248)                                     */
/* -------------------------------------------------------------------------- */

/**
 * The second half of the public form, filled in from the same link.
 *
 * Which sections appear here is the school's decision: any section it moved to
 * Step 2 under Settings → Form fields (0248). A school that has moved nothing
 * shows nothing here, and the panel simply does not exist — the enquiry form
 * was the whole form, which is how the product shipped.
 *
 * What is already answered is filled in. A parent coming back to add an address
 * must not be made to retype the child's date of birth, and a form that has
 * forgotten what it was told last week reads as a form that lost it.
 */
function ApplicationStep({
  config,
  code,
  reference,
  phone,
  onSaved,
}: {
  config: PortalConfig;
  code?: string;
  reference: string;
  phone: string;
  onSaved: () => Promise<void>;
}) {
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  const panel = useRef<HTMLElement>(null);

  const steps = useMemo(
    () => stepsFrom(splitPortalStages(config.layout).application),
    [config.layout],
  );
  const [at, setAt] = useState(0);

  const form = useForm<PortalContinueInput>({
    resolver: zodResolver(portalContinueSchema),
    defaultValues: {
      reference,
      phone,
      parent_name: '',
      email: '',
      dob: '',
      gender: '',
      address: '',
      previous_school: '',
      notes: '',
      custom_fields: {},
    },
  });

  // The reference and the phone are not cached: they identify a record, they
  // are already in the page that opened this one, and a draft is a thing that
  // outlives the session it was written in.
  const draft = useFormDraft(draftKey(config.schoolId, 'continue'), form, [
    'reference',
    'phone',
  ]);

  /* ---- What the school already has ------------------------------------- */
  useEffect(() => {
    let alive = true;

    void (async () => {
      const result = await loadApplication(reference, phone, code);
      if (!alive || !result.ok) {
        if (alive) setLoaded(true);
        return;
      }

      const row = result.data;
      // `?? ''` throughout: a null from the database is "not answered", and an
      // input bound to null goes uncontrolled and warns on the first keystroke.
      form.reset(
        {
          ...form.getValues(),
          parent_name: row.parent_name ?? '',
          email: row.email ?? '',
          dob: row.dob ?? '',
          gender: row.gender ?? '',
          address: row.address ?? '',
          previous_school: row.previous_school ?? '',
          notes: row.notes ?? '',
          custom_fields: row.custom_fields ?? {},
        },
        { keepDefaultValues: true },
      );
      setLoaded(true);
    })();

    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reference, phone]);

  const columnFields = useMemo(
    () =>
      new Map<string, ResolvedField>(
        config.layout
          .flatMap((group) => group.fields)
          .filter((field) => field.source === 'column')
          .map((field) => [field.key, field]),
      ),
    [config.layout],
  );

  if (steps.length === 0) return null;

  const col = (key: string, fallback: string) => ({
    control: form.control,
    name: key as Path<PortalContinueInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
  });

  const slots: Record<string, ReactNode> = {
    parent_name: <TextField {...col('parent_name', 'Parent or guardian')} />,
    email: <TextField {...col('email', 'Email')} type="email" />,
    dob: <DateField {...col('dob', 'Date of birth')} />,
    gender: (
      <SelectField
        {...col('gender', 'Gender')}
        options={GENDERS.map((value) => ({ value, label: value }))}
        placeholder="Prefer not to say"
      />
    ),
    address: <TextAreaField {...col('address', 'Address')} rows={2} />,
    previous_school: <TextField {...col('previous_school', 'Present or previous school')} />,
    notes: <TextAreaField {...col('notes', 'Anything the school should know')} rows={2} />,
    // The four the school owns. They are shown as read-only text elsewhere on
    // this page rather than as inputs here, because the database refuses to
    // change them and a box that ignores what is typed into it is a lie.
    student_name: null,
    class_applied: null,
    phone: null,
  };

  /** Everything wrong with one section, and nothing else. See `goTo` above. */
  async function sectionIsSound(index: number): Promise<boolean> {
    const step = steps[index];
    const typed = await form.trigger(pathsOf(step) as Path<PortalContinueInput>[]);
    const required = checkRequiredFields(form, step.groups).ok;
    const custom = checkCustomFields(form, customFieldsOf(step));
    return typed && required && custom;
  }

  function goTo(index: number) {
    setAt(index);
    panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Checked here rather than only on the last button — see the sibling form. */
  async function next() {
    if (!(await sectionIsSound(at))) {
      revealFirstProblem(panel.current);
      return;
    }
    goTo(at + 1);
  }

  async function onSubmit(values: PortalContinueInput) {
    for (let index = 0; index < steps.length; index += 1) {
      if (await sectionIsSound(index)) continue;
      goTo(index);
      revealFirstProblem(panel.current);
      return;
    }

    // `portal`: this panel drew the public form's own Step 2, so the portal
    // form's requirements are the ones on screen (0498).
    const result = handleActionResult(form, await submitApplicationStep(values, code, 'portal'));
    if (!result) return;

    draft.clear();
    setSaved(true);
    toast.success('Your details have been sent to the school.');
    await onSaved();
  }

  const step = steps[at];
  const last = at === steps.length - 1;

  if (saved) {
    return (
      <JourneyPanel
        tone="emerald"
        icon={CheckCircle2}
        title="Your application is with the school"
        status={<StatusPill tone="emerald">Sent</StatusPill>}
        hint="You can come back to this page with your mobile number at any time to see how it is getting on."
      >
        <Button variant="outline" size="sm" onClick={() => setSaved(false)}>
          <RotateCcw className="size-4" aria-hidden />
          Change something
        </Button>
      </JourneyPanel>
    );
  }

  return (
    <JourneyPanel
      panelRef={panel}
      tone="amber"
      icon={FilePen}
      title="Complete your application"
      status={<StatusPill tone="amber">Your turn</StatusPill>}
      hint="The school needs a little more information before they can take this forward. You can save and come back, and nothing you type here is lost."
    >
      {steps.length > 1 && (
        <div className="-mx-5 -mt-5 mb-5 border-b border-border/60 bg-surface/40 px-5 py-4">
          <StepRail
            steps={steps.map((entry) => ({ key: entry.key, title: entry.title }))}
            current={at}
            onGoTo={setAt}
          />
        </div>
      )}

      {!loaded ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          Loading what you have already told us…
        </p>
      ) : (
        <Form {...form}>
          <form
            // Bound inside the handler rather than handed to `handleSubmit`
            // during render: `onSubmit` reads the panel ref to scroll back to a
            // failed section, and `react-hooks/refs` — rightly — will not have a
            // ref-reading function passed to anything while rendering.
            onSubmit={(event) => void form.handleSubmit(onSubmit)(event)}
            className={cn('space-y-5', PORTAL_CONTROLS)}
          >
            {draft.restored && (
              <p className="flex items-center gap-2 rounded-lg border border-info/30 bg-info-subtle px-3 py-2 text-xs text-info-strong">
                <RotateCcw className="size-3.5 shrink-0" aria-hidden />
                We kept what you had already typed here.
              </p>
            )}

            {step?.groups.map((group) => (
              <LayoutFieldGroup
                key={group.key}
                control={form.control}
                group={group}
                slots={slots}
                columns={2}
                heading={steps.length === 1}
              />
            ))}

            <PortalActions
              inset="panel"
              onBack={at > 0 ? () => goTo(at - 1) : undefined}
              note={
                last
                  ? 'Nothing is sent to the school until you send it.'
                  : `Section ${at + 1} of ${steps.length}. You can come back to this at any time.`
              }
            >
              {last ? (
                <Button type="submit" size="lg" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting && (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  )}
                  Send to the school
                </Button>
              ) : (
                <Button type="button" size="lg" onClick={next}>
                  Next
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              )}
            </PortalActions>
          </form>
        </Form>
      )}
    </JourneyPanel>
  );
}

/**
 * What the page says when there is nothing left for the parent to do.
 *
 * Either the school asks everything up front, or the record has gone past the
 * point where a family may edit it. Both are ordinary, and both used to render
 * as nothing at all — a stage ladder floating above a gap, which reads as a
 * page that failed to load the important part.
 *
 * So it says so. "You have given them everything" is an answer; a blank space
 * is a worry.
 */
function NothingToFillPanel({ schoolPhone }: { schoolPhone: string | null }) {
  return (
    <JourneyPanel
      tone="emerald"
      icon={CheckCircle2}
      title="Nothing more is needed from you online"
      status={<StatusPill tone="emerald">All done</StatusPill>}
    >
      <p className="text-sm leading-relaxed text-foreground">
        The school has everything they ask for on this form. They will contact you on
        this mobile number as your application moves along. You can come back
        here any time to see where it has reached.
      </p>
      {schoolPhone && (
        <Button asChild variant="outline" size="sm" className="mt-4">
          <a href={`tel:${schoolPhone}`}>
            <Phone className="size-4" aria-hidden />
            Call the school on {schoolPhone}
          </a>
        </Button>
      )}
    </JourneyPanel>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. The fee                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * What the application costs, and how the school will take it.
 *
 * ── The school decides, not this file ──────────────────────────────────────
 * `fee_mode` is the school's own setting on the fee (0249) and `fee_online` is
 * that setting AND a gateway that is live right now, computed in the database.
 * Both are read rather than inferred, because a page that guesses gets it wrong
 * in one of two directions for every school: offering a payment button to a
 * school that takes cash at the counter, or staying silent for one that has a
 * gateway and wanted to be paid before the parent left.
 *
 * ── Why "Pay online" is not a button yet ───────────────────────────────────
 * `fee_payment_orders` is keyed on a STUDENT (0056) and an applicant does not
 * have one, so no order can be raised for an enquiry until that table learns
 * about enquiries and the settle path learns to write an application-fee
 * receipt. Until then this says the school accepts online payment and how to
 * reach them for it — which is true — rather than drawing a button that would
 * take a parent to a page that cannot charge them.
 *
 * A dead button is worse than an honest sentence. This is the honest sentence.
 */
function FeePanel({
  journey,
  schoolPhone,
}: {
  journey: PortalJourney;
  schoolPhone: string | null;
}) {
  const settled = journey.fee_due <= 0;

  return (
    <JourneyPanel
      tone={settled ? 'emerald' : 'amber'}
      icon={IndianRupee}
      title="Application fee"
      status={
        <StatusPill tone={settled ? 'emerald' : 'amber'}>
          {settled ? 'Paid in full' : `${formatCurrency(journey.fee_due)} due`}
        </StatusPill>
      }
    >
      {/* The amount first and large. It is the one fact on this panel a parent
          may need to carry to somebody else in the house. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-2xl font-bold tracking-tight">
          {formatCurrency(journey.fee_amount ?? 0)}
        </p>
        {journey.fee_paid > 0 && !settled && (
          <p className="text-sm text-muted-foreground">
            {formatCurrency(journey.fee_paid)} received so far
          </p>
        )}
      </div>

      {settled ? (
        <p className="mt-2 flex items-center gap-2 text-sm font-medium text-success-strong">
          <CheckCircle2 className="size-4" aria-hidden />
          Received. Nothing further is due.
        </p>
      ) : (
        <>
          <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
            {journey.fee_online && journey.fee_mode === 'online'
              ? 'This school takes the application fee online. The office will send you a payment link — your application carries on in the meantime.'
              : journey.fee_online
                ? 'You can pay this online or at the office, whichever suits you. The office will send you a payment link if you would rather not come in.'
                : 'The school records this fee at the office. Your application carries on either way — paying is not something you have to do on this page.'}
          </p>

          {schoolPhone && (
            <Button asChild variant="outline" size="sm" className="mt-4">
              <a href={`tel:${schoolPhone}`}>
                <Phone className="size-4" aria-hidden />
                {journey.fee_online ? 'Ask the office for a payment link' : 'Ask the office how to pay'}
              </a>
            </Button>
          )}
        </>
      )}
    </JourneyPanel>
  );
}

/** The door this portal's PDFs come out of. Named once; used three ways. */
const PORTAL_PDF_ENDPOINT = '/api/portal/admission/document';

/**
 * Start the renderer, on the portal's own door.
 *
 * `warmPdfRenderer()` warms the office's `/api/documents/pdf`, which an
 * applicant has no session for — the middleware answers them with a redirect
 * to the sign-in page, so warming it warmed nothing and the first download
 * still paid the browser launch.
 */
function warmPortalRenderer(): void {
  warmPdfRendererAt(PORTAL_PDF_ENDPOINT);
}

/**
 * The family's copy of the form they filled in.
 *
 * Shown only when the school has switched it on, and drawn from what the school
 * chose: `download` gives them a PDF to keep, `preview` opens it read-only on
 * this page. Neither is a security boundary — a page on a screen can be
 * photographed — and the panel does not pretend otherwise. It is the school's
 * stated intention, honoured.
 *
 * ── Why Download now produces a PDF ────────────────────────────────────────
 * Because it did not. It built a `Blob` of the merged HTML and opened it in a
 * tab, under a button labelled Download, which is the thing the rest of this
 * codebase already decided was wrong: "Download meant download everywhere else
 * in the world, and here it meant here are the ingredients" (`print-frame`).
 * A parent on a phone — which is nearly all of them — got a tab their browser
 * usually blocked, and when it did open there was no file at the end of it,
 * no page boundaries, and a "Save page as" they would have to know to find.
 *
 * It goes through `/api/portal/admission/document` now, the same headless
 * renderer every Download button in the office uses. The markup is rebuilt
 * server-side from the reference and phone rather than posted from here, so
 * the route is not a rendering service and cannot be handed a document this
 * family was never entitled to.
 *
 * ── Why the reader is a dialog and not a tab ───────────────────────────────
 * Same reason. `window.open` after an `await` has crossed a task boundary and
 * every current browser treats it as a pop-up; the old code knew, and said so
 * in a toast asking the parent to go and allow pop-ups. A frame on the page
 * they are already looking at cannot be blocked, and the way back is the
 * Close button rather than finding the original tab again.
 *
 * The list of designs comes from the database, filtered to the stage this
 * record has actually reached: printing an application form for an enquiry
 * produces a form with half its fields blank, which is the one thing worse than
 * not offering it.
 */
function YourFormPanel({
  reference,
  phone,
  code,
  mode,
}: {
  reference: string;
  phone: string;
  code?: string;
  mode: 'download' | 'preview';
}) {
  const [printable, setPrintable] = useState<PortalPrintable | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The form being read on screen, once the server has merged it. */
  const [reading, setReading] = useState<{ name: string; html: string } | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const result = await loadPrintable(reference, phone, code);
      if (alive && result.ok) setPrintable(result.data);
    })();
    return () => {
      alive = false;
    };
  }, [reference, phone, code]);

  if (!printable || printable.templates.length === 0) return null;

  /** Save it. The route names the file — the reference number is not ours. */
  async function save(templateId: string) {
    setBusy(templateId);
    try {
      await savePdfFrom({
        endpoint: PORTAL_PDF_ENDPOINT,
        payload: { code, reference, phone, templateId },
        fileName: `admission-form-${reference}.pdf`,
        whenNotPdf:
          'Your form could not be prepared. Please try again, or call the school office.',
      });
    } finally {
      setBusy(null);
    }
  }

  /** Read it here, on this page. Nothing is offered to keep. */
  async function read(templateId: string) {
    setBusy(templateId);
    try {
      const result = await renderPortalDocument(reference, phone, templateId, code);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setReading({ name: result.data.name, html: result.data.html });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <JourneyPanel
        tone="violet"
        icon={FileText}
        title="Your form"
        status={<StatusPill tone="violet">Yours to keep</StatusPill>}
        hint={
          mode === 'download'
            ? 'A copy of the form as the school has it, filled in with your answers. It saves as a PDF you can keep, print or send on.'
            : 'A copy of the form as the school has it, to read on screen.'
        }
      >
        <div className="flex flex-wrap gap-2">
          {printable.templates.map((template) => (
            <Button
              key={template.id}
              type="button"
              variant="outline"
              disabled={busy !== null}
              // The renderer takes about a second and a half to start and a
              // quarter of a second thereafter. Started when the finger is on
              // its way, the wait is spent before the press rather than after.
              onPointerEnter={mode === 'download' ? warmPortalRenderer : undefined}
              onFocus={mode === 'download' ? warmPortalRenderer : undefined}
              onClick={() => (mode === 'download' ? void save(template.id) : void read(template.id))}
            >
              {busy === template.id ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : mode === 'download' ? (
                <Download className="size-4" aria-hidden />
              ) : (
                <Eye className="size-4" aria-hidden />
              )}
              {template.name}
            </Button>
          ))}
        </div>
      </JourneyPanel>

      {/*
        The form, read on the page it was reached from.

        `srcDoc` rather than a blob URL: the markup is already here, and a frame
        that carries its own document needs no object URL to revoke later — the
        old path set a sixty-second timer to do that and leaked the document if
        the parent closed the tab first.

        Sandboxed to nothing at all. The merge has already been through the
        template sanitiser, and this is a second wall rather than the first: a
        school's own design is not a stranger's input, but it IS stored markup,
        and stored markup gets no script and no origin.
      */}
      <Dialog open={reading !== null} onOpenChange={(open) => !open && setReading(null)}>
        <DialogContent className="flex h-[92vh] max-h-[92vh] flex-col gap-0 p-0 sm:max-w-[min(96vw,56rem)]">
          <DialogHeader className="shrink-0 px-5 py-3">
            <DialogTitle className="pr-8 text-base">{reading?.name ?? 'Your form'}</DialogTitle>
          </DialogHeader>
          <iframe
            title={reading?.name ?? 'Your form'}
            srcDoc={reading?.html ?? ''}
            sandbox=""
            className="min-h-0 w-full flex-1 border-0 bg-muted/50"
          />
          <DialogFooter className="shrink-0 items-center gap-3 border-t border-border px-5 py-3 sm:justify-between">
            <p className="text-xs text-muted-foreground">
              This school offers the form to read here. To be given a copy, call the office.
            </p>
            <Button variant="ghost" onClick={() => setReading(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. The documents                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Every paper the school wants for this class, and a way to send a photograph
 * of each one.
 *
 * The whole list is shown, including what has already arrived, because the
 * question a parent has is "what else do you need from me" and a list that
 * hides the answered half cannot be read as an answer to it.
 *
 * An upload is a SOFT COPY and the badge says so. The office marking a document
 * collected is a person having seen the original, and this screen must not be
 * able to claim that on their behalf — `require_documents` counts the office's
 * word, and a photograph is not it.
 */
function DocumentsPanel({
  documents,
  reference,
  phone,
  code,
  locked,
  onUploaded,
}: {
  documents: PortalJourneyDocument[];
  reference: string;
  phone: string;
  code?: string;
  locked: boolean;
  onUploaded: () => Promise<void>;
}) {
  // Counted, not just listed. "Two still to send" is the answer; a list of
  // three rows with two of them ticked is the raw material for the answer, and
  // a parent halfway down a long page should not have to assemble it.
  const outstanding = documents.filter((document) => document.status === 'pending').length;
  const done = outstanding === 0;

  return (
    <JourneyPanel
      tone={locked || done ? 'emerald' : 'amber'}
      icon={Paperclip}
      title="Documents"
      status={
        <StatusPill tone={locked || done ? 'emerald' : 'amber'}>
          {done
            ? 'All received'
            : locked
              ? 'At the office'
              : `${outstanding} still to send`}
        </StatusPill>
      }
      hint={
        locked
          ? 'The school is working on this application, so documents are now collected at the office.'
          : 'A clear photograph from your phone is fine. The office will check the original when you visit.'
      }
    >
      <ul className="divide-y rounded-lg border">
        {documents.map((document) => (
          <DocumentRow
            key={document.id}
            document={document}
            reference={reference}
            phone={phone}
            code={code}
            locked={locked}
            onUploaded={onUploaded}
          />
        ))}
      </ul>
    </JourneyPanel>
  );
}

function DocumentRow({
  document,
  reference,
  phone,
  code,
  locked,
  onUploaded,
}: {
  document: PortalJourneyDocument;
  reference: string;
  phone: string;
  code?: string;
  locked: boolean;
  onUploaded: () => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  async function send(file: File) {
    setBusy(true);
    try {
      const payload = new FormData();
      payload.set('reference', reference);
      payload.set('phone', phone);
      payload.set('document_id', document.id);
      payload.set('file', file);

      const result = await uploadApplicationDocument(payload, code);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }

      toast.success(`${result.data.name} sent to the school.`);
      await onUploaded();
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  const arrived = document.status !== 'pending';

  return (
    // Stacked below `sm`. Side by side, the name shared a 358px row with a
    // "Required" badge and an Upload button, and "Birth certificate" was
    // truncated to "Birth cer…" — a document nobody can name is a document
    // nobody can go and find.
    <li className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-3">
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
          <span className="text-balance">{document.name}</span>
          {document.is_required && (
            <Badge variant="outline" className="shrink-0 text-[0.65rem]">
              Required
            </Badge>
          )}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">
          {document.status === 'collected'
            ? 'The office has seen the original.'
            : document.status === 'soft_copy'
              ? 'Copy received. Bring the original when you visit.'
              : 'Not sent yet.'}
        </span>
      </span>

      {arrived ? (
        <span className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-success-strong">
          <CheckCircle2 className="size-4" aria-hidden />
          Received
        </span>
      ) : locked ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="size-3.5" aria-hidden />
          At the office
        </span>
      ) : (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void send(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-10 w-full shrink-0 sm:h-8 sm:w-auto"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            {busy ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <FileUp className="size-4" aria-hidden />
            )}
            Upload
          </Button>
        </>
      )}
    </li>
  );
}

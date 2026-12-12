'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Copy,
  Loader2,
  RotateCcw,
  Search,
  Smartphone,
  TriangleAlert,
} from '@/components/icon-set';
import Link from 'next/link';
import { useMemo, useState, type ReactNode } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { portalBase } from '@/features/admission/portal/paths';
import { checkRequiredFields } from '@/features/custom-fields/check-required';
import { checkCustomFields } from '@/features/custom-fields/check-on-submit';
import { LayoutFieldGroup } from '@/features/custom-fields/layout-fields';
import { splitPortalStages, type ResolvedField } from '@/features/custom-fields/layout';
import { GENDERS } from '@/features/admission/constants';
import { describeRule, explainAgeProblem } from '@/features/admission/age-rules';
import { DateField } from '@/components/shared/form-fields';
import {
  customFieldsOf,
  pathsOf,
  stepsFrom,
  type FormStep,
} from '@/features/admission/portal/steps';
import { draftKey, useFormDraft } from '@/features/admission/portal/draft';
import {
  PORTAL_CONTROLS,
  PortalActions,
  StepRail,
  revealFirstProblem,
} from '@/features/admission/portal/shell';
import {
  submitApplication,
  type SubmittedApplication,
} from '@/features/admission/portal/actions';
import type { PortalConfig } from '@/features/admission/portal/config';
import {
  portalApplicationSchema,
  type PortalApplicationInput,
} from '@/features/admission/portal/schema';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The form a parent fills in, on a phone, a section at a time.
 *
 * ── Why it is stepped, and who decided how ─────────────────────────────────
 * A step is a section of the form, and the sections are the school's own —
 * arranged, named and now assigned to a step under Settings → Form fields
 * (0248). So the shape of what a parent walks through is a thing the school
 * laid out rather than a thing this file decided, and a school that has never
 * touched the control still gets exactly one screen.
 *
 * Two things follow, and both are the point:
 *
 *   · Only the step in front of the parent is validated. Refusing to advance
 *     from page one because of a required box on page three is a form that
 *     cannot be finished by anybody who does not already know it.
 *
 *   · Nothing is submitted until the last step. The steps are a way of reading
 *     one form, not four forms.
 *
 * ── What survives a reload ─────────────────────────────────────────────────
 * Everything typed, for a week, in this browser only — see `draft.ts`. The
 * interruption this protects against is not rare on the device this is used on;
 * it is the ordinary case.
 *
 * Nothing here is trusted. The same rules run again in `portal_submit_enquiry`,
 * which is what actually protects the data; these run first so the parent is
 * told which field is wrong instead of being handed a database sentence.
 */
export function ApplyForm({ config, code }: { config: PortalConfig; code?: string }) {
  const [receipt, setReceipt] = useState<SubmittedApplication | null>(null);
  const [at, setAt] = useState(0);

  const form = useForm<PortalApplicationInput>({
    resolver: zodResolver(portalApplicationSchema),
    defaultValues: {
      student_name: '',
      parent_name: '',
      phone: '',
      email: '',
      class_applied: config.classes[0]?.name ?? '',
      dob: '',
      gender: '',
      address: '',
      previous_school: '',
      notes: '',
      custom_fields: {},
    },
  });

  const draft = useFormDraft(draftKey(config.schoolId, 'apply'), form);

  /**
   * Only the sections the school asks up front. Anything it has moved to the
   * second step is asked from the same link afterwards — see `journey.tsx` —
   * and demanding it here would be asking for the full application from a
   * stranger who has not decided to apply yet.
   */
  const steps = useMemo(
    () => stepsFrom(splitPortalStages(config.layout).enquiry),
    [config.layout],
  );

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

  /**
   * The class and date of birth, watched, so the age requirement can be shown
   * under the date field as soon as a class is chosen — and the problem named
   * as soon as a date is typed.
   *
   * The school's rule is the trigger's (0081); this is a preview of it, so a
   * parent on a phone is told what would be right rather than losing the form
   * to a database sentence. See `age-rules.ts`.
   */
  const chosenClass = form.watch('class_applied');
  const dob = form.watch('dob');
  const ageRequirement = describeRule(config.agePolicy.byClass[chosenClass], config.agePolicy);
  const ageProblem = explainAgeProblem(dob, chosenClass, config.agePolicy);

  const col = (key: string, fallback: string) => ({
    control: form.control,
    name: key as Path<PortalApplicationInput>,
    label: columnFields.get(key)?.label ?? fallback,
    required: columnFields.get(key)?.required ?? false,
  });

  const slots: Record<string, ReactNode> = {
    student_name: (
      <TextField
        {...col('student_name', "Student's full name")}
        required
        placeholder="As it should appear on records"
      />
    ),
    class_applied: (
      <SelectField
        {...col('class_applied', 'Class applying for')}
        required
        options={config.classes.map((entry) => ({ value: entry.name, label: entry.name }))}
        placeholder="Choose a class"
      />
    ),
    dob: (
      <div className="space-y-1.5">
        <DateField
          {...col('dob', 'Date of birth')}
          description={ageRequirement ?? undefined}
          max={config.agePolicy.byClass[chosenClass]?.dob_to ?? undefined}
          min={config.agePolicy.byClass[chosenClass]?.dob_from ?? undefined}
        />
        {ageProblem && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive-subtle p-2.5 text-xs leading-relaxed text-destructive"
          >
            <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
            {ageProblem}
          </p>
        )}
      </div>
    ),
    gender: (
      <SelectField
        {...col('gender', 'Gender')}
        options={GENDERS.map((value) => ({ value, label: value }))}
        placeholder="Prefer not to say"
      />
    ),
    parent_name: (
      <TextField {...col('parent_name', 'Parent or guardian')} placeholder="Who should we ask for?" />
    ),
    phone: (
      <TextField
        {...col('phone', 'Mobile number')}
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        placeholder="10 digits"
        required
        description="This number is how you check your application later. Nothing else to remember."
      />
    ),
    email: <TextField {...col('email', 'Email')} type="email" placeholder="Optional" />,
    previous_school: (
      <TextField {...col('previous_school', 'Present or previous school')} placeholder="Optional" />
    ),
    address: <TextAreaField {...col('address', 'Address')} rows={2} placeholder="Optional" />,
    notes: (
      <TextAreaField
        {...col('notes', 'Anything the school should know')}
        rows={2}
        placeholder="Optional, such as a sibling already studying here"
      />
    ),
  };

  /** Everything wrong with the step in front of the parent, and nothing else. */
  async function stepIsSound(step: FormStep): Promise<boolean> {
    const typed = await form.trigger(pathsOf(step) as Path<PortalApplicationInput>[]);
    const required = checkRequiredFields(form, step.groups).ok;
    const custom = checkCustomFields(form, customFieldsOf(step));

    // The date is checked against the class rather than against itself, and the
    // class may live on a different step — so this runs wherever the date is.
    let ageOk = true;
    if (step.groups.some((group) => group.fields.some((field) => field.key === 'dob'))) {
      const problem = explainAgeProblem(
        form.getValues('dob'),
        form.getValues('class_applied'),
        config.agePolicy,
      );
      if (problem) {
        form.setError('dob', { type: 'manual', message: problem });
        ageOk = false;
      }
    }

    return typed && required && custom && ageOk;
  }

  async function next() {
    if (!(await stepIsSound(steps[at]))) {
      revealFirstProblem();
      return;
    }
    setAt((index) => Math.min(index + 1, steps.length - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function back() {
    setAt((index) => Math.max(index - 1, 0));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function onSubmit(values: PortalApplicationInput) {
    // The whole form, not just the last step: a parent may have reached the end
    // through a draft restored from last week, and the steps in between were
    // never walked through in this sitting.
    for (let index = 0; index < steps.length; index += 1) {
      if (await stepIsSound(steps[index])) continue;
      setAt(index);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      revealFirstProblem();
      return;
    }

    const acknowledgement = handleActionResult(form, await submitApplication(values, code));
    if (!acknowledgement) return;

    // Cleared on success and not before. A shared phone at a service centre is
    // the ordinary case here, and the next family must not find this one's
    // answers waiting for them.
    draft.clear();
    setReceipt(acknowledgement);
  }

  if (receipt) {
    return <Acknowledgement config={config} receipt={receipt} code={code} />;
  }

  const step = steps[at];
  const last = at === steps.length - 1;
  const many = steps.length > 1;

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className={cn('space-y-6', PORTAL_CONTROLS)}>
        {/* Run out to the card's edges and ruled top and bottom, so the ladder
            reads as a band belonging to the form rather than as the first
            question on it. Not pulled to the very top of the card: the title
            and the school's own introduction are above it. */}
        {many && (
          <div className="-mx-5 border-y border-border/60 bg-surface/40 px-5 py-4 sm:-mx-8 sm:px-8">
            <StepRail
              steps={steps.map((entry) => ({ key: entry.key, title: entry.title }))}
              current={at}
              onGoTo={setAt}
            />
          </div>
        )}

        {draft.restored && (
          <div className="flex flex-col items-start gap-2 rounded-lg border border-info/30 bg-info-subtle px-4 py-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
            <span className="flex items-center gap-2 text-info-strong">
              <RotateCcw className="size-4 shrink-0" aria-hidden />
              We kept what you had already typed.
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                draft.clear();
                form.reset();
                setAt(0);
              }}
            >
              Start with a blank form
            </Button>
          </div>
        )}

        {step ? (
          <section key={step.key} className="space-y-4">
            {step.description && (
              <p className="text-sm text-muted-foreground">{step.description}</p>
            )}
            {step.groups.map((group) => (
              <LayoutFieldGroup
                key={group.key}
                control={form.control}
                group={group}
                slots={slots}
                columns={2}
                // The section title is already the step's name on the rail
                // above; printing it again four lines down reads as a fault.
                heading={!many}
              />
            ))}
          </section>
        ) : (
          <p className="text-sm text-muted-foreground">
            This form is not asking anything at the moment. Please contact the school.
          </p>
        )}

        <PortalActions
          onBack={at > 0 ? back : undefined}
          note={
            last
              ? 'No account is needed. Your mobile number is how you check it afterwards.'
              : 'Nothing is sent to the school until the last step.'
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
  );
}

/* -------------------------------------------------------------------------- */

/**
 * What a parent leaves the form holding.
 *
 * ── The change that matters here ───────────────────────────────────────────
 * The reference number used to be the whole screen, with a sentence warning
 * that it would not be shown again. It is still shown — a school asks for it on
 * the phone, and it is what the acknowledgement is for — but it is no longer
 * the thing the parent has to keep, because checking the application now needs
 * the mobile number and nothing else.
 *
 * So the largest, plainest sentence on this screen is the one that tells them
 * that. A parent who is not confident with forms should leave this page
 * believing they have nothing to lose, because they have not.
 *
 * A second submission from the same parent lands here too, with the reference
 * they already have and a line saying so — better than a silent success that
 * makes them wonder whether they now have two applications in.
 */
function Acknowledgement({
  config,
  receipt,
  code,
}: {
  config: PortalConfig;
  receipt: SubmittedApplication;
  code?: string;
}) {
  const base = portalBase(code);
  const statusHref = `${base}/status`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(receipt.reference);
      toast.success('Reference copied.');
    } catch {
      toast.error('Could not copy. Please write the reference down.');
    }
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex size-16 items-center justify-center rounded-full bg-success-subtle text-success-strong ring-8 ring-success-subtle/40">
          <CheckCircle2 className="size-8" aria-hidden />
        </span>
        <div>
          <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
            {receipt.duplicate ? 'You have already applied' : 'Application received'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-prose text-sm leading-relaxed text-muted-foreground">
            {receipt.duplicate
              ? 'An application is already in progress for this student and mobile number. So we have not created a second one.'
              : `${config.schoolName} has your application${
                  config.sessionName ? ` for ${config.sessionName}` : ''
                }.`}
          </p>
        </div>
      </div>

      {/* ---- The one instruction the parent has to leave with ------------- */}
      <div className="rounded-xl border-2 border-primary/25 bg-primary-subtle/50 p-5 text-center">
        <p className="flex items-center justify-center gap-2 text-base font-semibold text-primary-subtle-foreground">
          <Smartphone className="size-5" aria-hidden />
          To check your application, use your mobile number
        </p>
        <p className="mx-auto mt-2 max-w-prose text-sm leading-relaxed text-foreground">
          Open this same link any time and enter the number you just applied with. There is nothing
          to remember and nothing to keep safe.
        </p>
        <Button asChild size="lg" className="mt-4 h-12 w-full text-base sm:h-10 sm:w-auto sm:text-sm">
          <Link href={statusHref}>
            <Search className="size-4" aria-hidden />
            Check my application
          </Link>
        </Button>
      </div>

      {/* ---- What happens next, in the order it happens ------------------- */}
      <div className="rounded-none border bg-card p-4">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Clock3 className="size-4 text-muted-foreground" aria-hidden />
          What happens next
        </p>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {receipt.requiresApproval
            ? 'The school will look at your enquiry first. Once they accept it, you can come back to this link and fill in the rest of the application, upload documents and pay the fee.'
            : 'You can carry straight on. Open the link above to finish the rest of your application, upload documents and pay the fee whenever it suits you.'}
        </p>
      </div>

      {/* ---- The reference, for the telephone ----------------------------- */}
      <div className="rounded-lg border border-border bg-surface px-5 py-4 text-center">
        <p className="eyebrow">Your reference number</p>
        <p className="mt-1 font-mono text-2xl font-bold tracking-tight break-all">
          {receipt.reference}
        </p>
        <p className="mx-auto mt-2 max-w-prose text-xs text-muted-foreground">
          Useful if you telephone the office. You do not need it to check your application online.
        </p>
        <Button variant="outline" size="sm" onClick={copy} className="mt-3">
          <Copy className="size-4" aria-hidden /> Copy
        </Button>
      </div>

      {config.thankYou && (
        <p className="mx-auto max-w-prose text-center text-sm whitespace-pre-line text-muted-foreground">
          {config.thankYou}
        </p>
      )}

      {config.phone && (
        <div className="flex justify-center border-t pt-5">
          <Button asChild variant="ghost">
            <a href={`tel:${config.phone}`}>Call the school on {config.phone}</a>
          </Button>
        </div>
      )}
    </div>
  );
}

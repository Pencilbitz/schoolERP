'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';

import { Loader2, Save } from '@/components/icons';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { createApplication, updateApplication } from '@/features/platform/onboarding/actions';
import {
  createApplicationSchema,
  type CreateApplicationInput,
} from '@/features/platform/onboarding/schema';
import type { ApplicationDetail } from '@/features/platform/onboarding/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * The school's own details — the record everything downstream is built on.
 *
 * ── One form, two jobs ────────────────────────────────────────────────────
 * Creating and editing are the same fields in the same order, so they are the
 * same component. The only difference is which action it calls and where it
 * goes afterwards, which is two lines rather than a duplicated 200-line form
 * that drifts.
 *
 * ── Saving is permissive; submitting is strict ────────────────────────────
 * Nothing here is marked required except the school's name, because an
 * application is filled in over days from a phone call and a PDF that has not
 * arrived yet. The completeness check happens at SUBMIT, in the database, and
 * names every field that is still missing in one sentence. A form that refuses
 * to save a half-finished record is a form people keep in a spreadsheet
 * instead.
 *
 * ── Why GST state code is asked for separately from the state ─────────────
 * It decides whether the invoice carries CGST+SGST or IGST. Deriving it from
 * the state name means maintaining a lookup of 36 spellings of "Tamil Nadu",
 * and getting it wrong produces a tax-invalid invoice that has to be credited
 * and reissued. Two digits, asked once.
 */

/**
 * Locked, not greyed.
 *
 * `TextField` distinguishes `readOnly` (shown, selectable, copyable) from
 * `disabled` (greyed out and unreachable), and a locked application is the
 * first case: its details are the record of what two people approved, and the
 * commonest thing anybody does with them afterwards is read a GSTIN back down
 * a phone line or copy an address onto an invoice. A greyed-out box is the one
 * thing nobody can do either with.
 *
 * `SelectField`, `DateField` and `TextAreaField` have no `readOnly`, so those
 * stay `disabled` — the inconsistency is in the component kit, not here, and
 * faking it with a `pointer-events: none` wrapper would make them unreachable
 * to a screen reader as well as to a mouse.
 */
const BOARDS = ['CBSE', 'ICSE', 'State Board', 'IB', 'IGCSE', 'NIOS', 'Other'];

export function ApplicationForm({
  application,
  plans,
  readOnly = false,
}: {
  application?: ApplicationDetail;
  plans: { id: string; name: string }[];
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CreateApplicationInput>({
    resolver: zodResolver(createApplicationSchema),
    defaultValues: {
      schoolName: application?.schoolName ?? '',
      proposedCode: application?.proposedCode ?? '',
      board: application?.board ?? '',
      subdomain: application?.subdomain ?? '',
      addressLine1: application?.addressLine1 ?? '',
      addressLine2: application?.addressLine2 ?? '',
      city: application?.city ?? '',
      state: application?.state ?? '',
      stateCode: application?.stateCode ?? '',
      postalCode: application?.postalCode ?? '',
      principalName: application?.principalName ?? '',
      contactName: application?.contactName ?? '',
      contactDesignation: application?.contactDesignation ?? '',
      contactEmail: application?.contactEmail ?? '',
      contactPhone: application?.contactPhone ?? '',
      website: application?.website ?? '',
      legalName: application?.legalName ?? '',
      gstin: application?.gstin ?? '',
      pan: application?.pan ?? '',
      billingEmail: application?.billingEmail ?? '',
      expectedStudents: application?.expectedStudents ?? null,
      expectedStaff: application?.expectedStaff ?? null,
      academicYear: application?.academicYear ?? '',
      planId: application?.planId ?? '',
      notes: application?.notes ?? '',
    },
  });

  function onSubmit(values: CreateApplicationInput) {
    startTransition(async () => {
      if (application) {
        const saved = handleActionResult(form, await updateApplication({ ...values, applicationId: application.id }), {
          successMessage: 'Application saved.',
        });
        if (saved) router.refresh();
        return;
      }

      const created = handleActionResult(form, await createApplication(values), {
        successMessage: 'Application started.',
      });
      if (created) router.push(`/master/onboarding/${created.applicationId}`);
    });
  }

  const planOptions = plans.map((plan) => ({ value: plan.id, label: plan.name }));

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-8" noValidate>
        <FieldGroup
          title="The school"
          description="What it is called, what it teaches, and the code it will sign in with."
        >
          <TextField control={form.control} name="schoolName" label="School name" required readOnly={readOnly} />
          <TextField
            control={form.control}
            name="proposedCode"
            label="School code"
            description="Permanent once the school is created."
            readOnly={readOnly}
          />
          <SelectField
            control={form.control}
            name="board"
            label="Board"
            options={BOARDS.map((b) => ({ value: b, label: b }))}
            allowClear
            clearLabel="Not stated"
            disabled={readOnly}
          />
          <TextField
            control={form.control}
            name="subdomain"
            label="Subdomain"
            placeholder="greenwood"
            description="Optional. Can be set later."
            readOnly={readOnly}
          />
          <TextField control={form.control} name="academicYear" label="Academic year" placeholder="2026-27" readOnly={readOnly} />
          <SelectField
            control={form.control}
            name="planId"
            label="Intended plan"
            options={planOptions}
            allowClear
            clearLabel="Not decided"
            disabled={readOnly}
          />
        </FieldGroup>

        <FieldGroup title="Where it is" description="The address that appears on its invoices.">
          <TextField control={form.control} name="addressLine1" label="Address" readOnly={readOnly} />
          <TextField control={form.control} name="addressLine2" label="Address line 2" readOnly={readOnly} />
          <TextField control={form.control} name="city" label="City" readOnly={readOnly} />
          <TextField control={form.control} name="state" label="State" readOnly={readOnly} />
          <TextField
            control={form.control}
            name="stateCode"
            label="GST state code"
            placeholder="33"
            description="Two digits. Decides CGST+SGST or IGST."
            inputMode="numeric"
            readOnly={readOnly}
          />
          <TextField control={form.control} name="postalCode" label="PIN code" inputMode="numeric" readOnly={readOnly} />
        </FieldGroup>

        <FieldGroup title="Who to talk to">
          <TextField control={form.control} name="contactName" label="Contact name" readOnly={readOnly} />
          <TextField
            control={form.control}
            name="contactDesignation"
            label="Designation"
            placeholder="Correspondent"
            readOnly={readOnly}
          />
          <TextField control={form.control} name="contactPhone" label="Phone" type="tel" readOnly={readOnly} />
          <TextField control={form.control} name="contactEmail" label="Email" type="email" readOnly={readOnly} />
          <TextField control={form.control} name="principalName" label="Principal" readOnly={readOnly} />
          <TextField control={form.control} name="website" label="Website" readOnly={readOnly} />
        </FieldGroup>

        <FieldGroup
          title="Who pays"
          description="The invoice is raised in this name, which is usually the trust rather than the school."
        >
          <TextField control={form.control} name="legalName" label="Billing legal name" readOnly={readOnly} />
          <TextField control={form.control} name="billingEmail" label="Billing email" type="email" readOnly={readOnly} />
          <TextField control={form.control} name="gstin" label="GSTIN" readOnly={readOnly} />
          <TextField control={form.control} name="pan" label="PAN" readOnly={readOnly} />
        </FieldGroup>

        <FieldGroup
          title="How big it is"
          description="What the price is quoted against. The invoice counts the students actually enrolled."
          columns={2}
        >
          <TextField
            control={form.control}
            name="expectedStudents"
            label="Expected students"
            type="number"
            min={0}
            readOnly={readOnly}
          />
          <TextField
            control={form.control}
            name="expectedStaff"
            label="Expected staff"
            type="number"
            min={0}
            readOnly={readOnly}
          />
        </FieldGroup>

        <FieldGroup columns={1}>
          <TextAreaField
            control={form.control}
            name="notes"
            label="Notes"
            rows={3}
            placeholder="Anything the approver should know."
            disabled={readOnly}
          />
        </FieldGroup>

        {!readOnly && (
          <div className="flex justify-end gap-2">
            <Button type="submit" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              {application ? 'Save details' : 'Start application'}
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}

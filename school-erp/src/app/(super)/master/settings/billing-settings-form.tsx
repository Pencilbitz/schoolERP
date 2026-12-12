'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm, useWatch } from 'react-hook-form';

import { Loader2, Save, TriangleAlert } from '@/components/icons';
import { ConsolePanel } from '@/components/console/console-page';
import {
  FieldGroup,
  SelectField,
  SwitchField,
  TextAreaField,
  TextField,
} from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { updatePlatformSettings } from '@/features/platform/settings/actions';
import {
  updatePlatformSettingsSchema,
  type UpdatePlatformSettingsInput,
} from '@/features/platform/settings/schema';
import {
  GST_STATE_CODES,
  taxReadiness,
  type PlatformSettings,
} from '@/features/platform/settings/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';

/**
 * The seller, the tax, and how the platform gets paid.
 *
 * ── Why the home state is first and loudest ───────────────────────────────
 * `home_state_code` is the single value that decides whether an invoice is
 * CGST+SGST or IGST, and it was NULL for the entire life of the product because
 * no screen could write it. Every invoice ever raised was therefore taxed
 * inter-state, including to schools in the platform's own state. That is not a
 * rounding difference — it is the wrong tax, on the wrong return, and it is
 * invisible on the invoice itself because an IGST line looks perfectly normal.
 *
 * So the readiness panel states the consequence in a sentence rather than
 * marking a field required and hoping. The same panel catches the mirror
 * mistake: a GSTIN whose first two digits disagree with the home state, which
 * means one of the two was typed wrong and no arithmetic can tell which.
 *
 * ── The rate here is a FALLBACK ───────────────────────────────────────────
 * Since 0620 the rate that actually applies to an invoice line comes from the
 * service catalogue below, or from the purchase order's override of it. This
 * number is used only where a service names none, which is why it is labelled
 * as a fallback and not as "the GST rate" — a field called that, sitting above
 * a table of per-service rates, invites somebody to change it and wonder why
 * nothing moved.
 */
export function BillingSettingsForm({ settings }: { settings: PlatformSettings }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<UpdatePlatformSettingsInput>({
    resolver: zodResolver(updatePlatformSettingsSchema),
    defaultValues: {
      sellerLegalName: settings.sellerLegalName,
      sellerGstin: settings.sellerGstin ?? '',
      sellerPan: settings.sellerPan ?? '',
      sellerAddressLine1: settings.sellerAddressLine1 ?? '',
      sellerAddressLine2: settings.sellerAddressLine2 ?? '',
      sellerCity: settings.sellerCity ?? '',
      sellerState: settings.sellerState ?? '',
      sellerPostalCode: settings.sellerPostalCode ?? '',
      sellerEmail: settings.sellerEmail ?? '',
      sellerPhone: settings.sellerPhone ?? '',
      sellerWebsite: settings.sellerWebsite ?? '',
      gstEnabled: settings.gstEnabled,
      gstRate: settings.gstRate,
      homeStateCode: settings.homeStateCode ?? '',
      hsnSac: settings.hsnSac,
      invoicePrefix: settings.invoicePrefix,
      paymentTermsDays: settings.paymentTermsDays,
      autoIssue: settings.autoIssue,
      meterUsage: settings.meterUsage,
      upiVpa: settings.upiVpa ?? '',
      upiPayeeName: settings.upiPayeeName ?? '',
      bankName: settings.bankName ?? '',
      bankAccountName: settings.bankAccountName ?? '',
      bankAccountNumber: settings.bankAccountNumber ?? '',
      bankIfsc: settings.bankIfsc ?? '',
      bankBranch: settings.bankBranch ?? '',
      invoiceTerms: settings.invoiceTerms ?? '',
      invoiceNotes: settings.invoiceNotes ?? '',
    },
  });

  const live = useWatch({ control: form.control });

  /*
    Readiness is recomputed from the LIVE form, not from the saved row, so the
    warning clears as the operator fixes it rather than after a round trip. The
    cast is safe: `taxReadiness` reads six fields and the watch always carries
    them, but `useWatch` on a whole form types every field as possibly
    undefined.
  */
  const readiness = taxReadiness({
    ...settings,
    gstEnabled: live.gstEnabled ?? settings.gstEnabled,
    gstRate: live.gstRate ?? settings.gstRate,
    homeStateCode: live.homeStateCode || null,
    sellerGstin: live.sellerGstin || null,
  });

  const gstOn = live.gstEnabled ?? settings.gstEnabled;

  function onSubmit(values: UpdatePlatformSettingsInput) {
    startTransition(async () => {
      const saved = handleActionResult(form, await updatePlatformSettings(values), {
        successMessage: 'Platform settings saved.',
      });
      if (saved !== undefined) router.refresh();
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
        {!readiness.ok && (
          <div className="surface-card border-l-4 border-l-amber-500 p-4">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold">
                  These invoices will carry the wrong tax
                </p>
                <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                  {readiness.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        <ConsolePanel
          title="Who the invoice comes from"
          hint="The legal identity printed at the top of every tax invoice, and the address a school writes to."
          module="settings"
        >
          <FieldGroup columns={3}>
            <TextField
              control={form.control}
              name="sellerLegalName"
              label="Legal name"
              required
              className="sm:col-span-2"
            />
            <TextField
              control={form.control}
              name="sellerGstin"
              label="GSTIN"
              placeholder="33AABCE1234F1Z5"
              description="Printed on the invoice as the supplier's registration."
            />
            <TextField control={form.control} name="sellerPan" label="PAN" placeholder="AABCE1234F" />
            <TextField control={form.control} name="sellerEmail" label="Email" type="email" />
            <TextField control={form.control} name="sellerPhone" label="Phone" type="tel" />
            <TextField
              control={form.control}
              name="sellerAddressLine1"
              label="Address"
              className="sm:col-span-2"
            />
            <TextField control={form.control} name="sellerAddressLine2" label="Address line 2" />
            <TextField control={form.control} name="sellerCity" label="City" />
            <TextField control={form.control} name="sellerState" label="State" />
            <TextField control={form.control} name="sellerPostalCode" label="PIN code" inputMode="numeric" />
            <TextField
              control={form.control}
              name="sellerWebsite"
              label="Website"
              className="sm:col-span-2"
            />
          </FieldGroup>
        </ConsolePanel>

        <ConsolePanel
          title="GST"
          hint="The home state decides CGST+SGST versus IGST on every invoice. The rate here applies only where a service names none."
          module="settings"
        >
          <div className="space-y-4">
            <SwitchField
              control={form.control}
              name="gstEnabled"
              label="Charge GST"
              description="Off means every invoice is raised without tax, whatever the rate card says."
            />
            <FieldGroup columns={3}>
              <SelectField
                control={form.control}
                name="homeStateCode"
                label="Home state (place of supply)"
                required={gstOn}
                disabled={!gstOn}
                allowClear
                clearLabel="Not set"
                options={GST_STATE_CODES.map((s) => ({
                  value: s.code,
                  label: `${s.code} · ${s.name}`,
                }))}
                description="A school in this state is billed CGST+SGST. Everywhere else is IGST."
              />
              <TextField
                control={form.control}
                name="gstRate"
                label="Fallback GST rate (%)"
                type="number"
                step="0.01"
                min={0}
                max={100}
                disabled={!gstOn}
                description="Used only by a service with no rate of its own."
              />
              <TextField
                control={form.control}
                name="hsnSac"
                label="Default HSN/SAC"
                required
                inputMode="numeric"
                description="998314 is IT design and development services."
              />
            </FieldGroup>
          </div>
        </ConsolePanel>

        <ConsolePanel
          title="Invoicing"
          hint="How documents are numbered, when they fall due, and whether metered services are billed at all."
          module="settings"
        >
          <div className="space-y-4">
            <FieldGroup columns={3}>
              <TextField
                control={form.control}
                name="invoicePrefix"
                label="Invoice prefix"
                required
                description="Numbers run INV/2026-27/00001, gapless per financial year."
              />
              <TextField
                control={form.control}
                name="paymentTermsDays"
                label="Payment terms (days)"
                type="number"
                min={0}
                max={180}
              />
            </FieldGroup>
            <div className="grid gap-3 sm:grid-cols-2">
              <SwitchField
                control={form.control}
                name="meterUsage"
                label="Bill metered services"
                description="Off means no SMS, WhatsApp, email, push or storage line is ever added, whatever an order has bought."
              />
              <SwitchField
                control={form.control}
                name="autoIssue"
                label="Issue on generation"
                description="Headcount invoices still wait for approval regardless; this governs the legacy flat-price path."
              />
            </div>
          </div>
        </ConsolePanel>

        <ConsolePanel
          title="How the platform is paid"
          hint="The UPI address becomes the invoice QR code, so a school can scan the invoice and pay it. The bank block is what an accounts department uses for NEFT."
          module="settings"
        >
          <FieldGroup columns={3}>
            <TextField
              control={form.control}
              name="upiVpa"
              label="UPI ID"
              placeholder="eduorbiq@hdfcbank"
              description="Leave blank and the QR carries the invoice reference instead of a payment request."
            />
            <TextField
              control={form.control}
              name="upiPayeeName"
              label="UPI payee name"
              description="Shown in the payer's app. Defaults to the legal name."
            />
            <TextField control={form.control} name="bankName" label="Bank" />
            <TextField control={form.control} name="bankAccountName" label="Account name" />
            <TextField
              control={form.control}
              name="bankAccountNumber"
              label="Account number"
              inputMode="numeric"
            />
            <TextField control={form.control} name="bankIfsc" label="IFSC" placeholder="HDFC0001234" />
            <TextField control={form.control} name="bankBranch" label="Branch" />
          </FieldGroup>
        </ConsolePanel>

        <ConsolePanel
          title="What the invoice says at the bottom"
          hint="Printed under the totals on every invoice. The place for statutory declarations and payment instructions."
          module="settings"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <TextAreaField
              control={form.control}
              name="invoiceTerms"
              label="Terms & conditions"
              rows={5}
              placeholder="Payment due within 15 days. Interest at 18% p.a. on overdue amounts."
            />
            <TextAreaField
              control={form.control}
              name="invoiceNotes"
              label="Notes"
              rows={5}
              placeholder="Cheques payable to EduOrbiq Technologies."
            />
          </div>
        </ConsolePanel>

        <div className="flex items-center justify-end gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            Save settings
          </Button>
        </div>
      </form>
    </Form>
  );
}

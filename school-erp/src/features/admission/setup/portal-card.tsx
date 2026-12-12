'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  TriangleAlert,
  UserCheck,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { DateField, TextAreaField } from '@/components/shared/form-fields';
import { savePortalSettings } from '@/features/admission/settings-actions';
import { portalSettingsSchema, type PortalSettingsInput } from '@/features/admission/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { AdmissionSettingsRow } from '@/types/database';
import { Callout, SaveRow, SetupCard, SetupSection, ToggleRow } from '@/components/shared/setup/shell';

/** So the save button in the card footer can submit a form that ends above it. */
const FORM_ID = 'admission-portal-form';

/**
 * Turning the public form on, and getting the link that goes on the poster.
 *
 * Two settings decide whether anything is published, and they live in different
 * places: this switch, and whether any academic session is flagged for
 * admissions (set on the Sessions & classes tab). Either one alone publishes a
 * closed form, so this screen says which of the two is missing rather than
 * showing a green toggle over a link that does not work.
 *
 * The link is built here, in the browser, from `window.location.origin` and the
 * school's subdomain — so what a school copies is the address it is actually
 * being served on, not an environment variable somebody forgot to change.
 */
export function PortalCard({
  settings,
  schoolCode,
  subdomain,
  admissionSessionName,
  canEdit,
}: {
  settings: AdmissionSettingsRow | null;
  schoolCode: string;
  subdomain: string | null;
  /** The session the public form files into, or null if none is flagged. */
  admissionSessionName: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<PortalSettingsInput>({
    resolver: zodResolver(portalSettingsSchema),
    defaultValues: {
      portal_enabled: settings?.portal_enabled ?? false,
      portal_intro: settings?.portal_intro ?? '',
      portal_thank_you: settings?.portal_thank_you ?? '',
      portal_opens_on: settings?.portal_opens_on ?? '',
      portal_closes_on: settings?.portal_closes_on ?? '',
      portal_requires_approval: settings?.portal_requires_approval ?? false,
      portal_pdf:
        ((settings?.options as Record<string, unknown> | null)?.portal_pdf as
          | 'hidden'
          | 'preview'
          | 'download') ?? 'hidden',
    },
  });

  const enabled = form.watch('portal_enabled');
  const closesOn = form.watch('portal_closes_on');
  const requiresApproval = form.watch('portal_requires_approval');
  const pdfMode = form.watch('portal_pdf');
  const expired = Boolean(closesOn && closesOn < new Date().toISOString().slice(0, 10));

  // Live only when all three hold. Saying "on" while one is missing is how a
  // school finds out from a parent that the link shows a closed form.
  const live = Boolean(settings?.portal_enabled) && admissionSessionName !== null && !expired;

  function onSubmit(values: PortalSettingsInput) {
    startTransition(async () => {
      const result = await savePortalSettings(values);
      // Checked on `ok`, not on the helper's return: this action resolves to
      // `null` on success, which is falsy, so a truthiness test would report
      // every successful save as a failure.
      handleActionResult(form, result);
      if (!result.ok) return;

      toast.success(values.portal_enabled ? 'Online admission is on.' : 'Online admission is off.');
      router.refresh();
    });
  }

  return (
    <SetupCard
      icon={Globe}
      title="Online admission form"
      description="A public form parents can fill in without an account. They receive a reference number and can check the progress of their application."
      badge={
        <Badge variant={live ? 'success' : 'secondary'}>{live ? 'Live' : 'Not published'}</Badge>
      }
      footer={
        canEdit ? (
          <SaveRow
            formId={FORM_ID}
            dirty={form.formState.isDirty}
            pending={pending}
            hint="The form starts using the new settings as soon as you save."
          />
        ) : undefined
      }
    >
      <Form {...form}>
        <form id={FORM_ID} onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
          <ToggleRow
            highlight
            label="Accept applications from the public form"
            description="Off by default, so that no one discovers their form is open only when the first application arrives."
            checked={enabled}
            disabled={!canEdit || pending}
            onCheckedChange={(value) =>
              form.setValue('portal_enabled', value, { shouldDirty: true })
            }
          />

          {enabled && admissionSessionName === null && (
            <Callout tone="warning" icon={TriangleAlert}>
              No academic session is accepting admissions, so the form has nothing to publish. Open
              one on the <strong>Sessions &amp; classes</strong> tab.
            </Callout>
          )}

          {enabled && expired && (
            <Callout tone="warning" icon={TriangleAlert}>
              The last date has passed, so the form is no longer accepting applications. Clear the
              date below or set a later one.
            </Callout>
          )}

          {enabled && admissionSessionName && !expired && (
            <Callout tone="info" icon={Check}>
              Applications will be filed under <strong>{admissionSessionName}</strong>, and only the
              classes you have marked open for admission are offered.
            </Callout>
          )}

          {/* The pair, side by side, because they are one decision. Either end
              may be left empty: a school that opens on a date and closes when it
              is full sets only the first. */}
          <SetupSection
            title="When the form is open"
            description="Both dates are optional. A school that opens on a date and closes when the class is full sets only the first."
          >
            <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
              {/* `DateField`, not `TextField type="date"`: the native control
                  shows a locale-guessed `mm/dd/yyyy` to a school that writes
                  dates the other way round, and cannot be styled to match the
                  form around it. Both take and return `yyyy-MM-dd`, so the
                  schema did not move. */}
              <DateField
                control={form.control}
                name="portal_opens_on"
                label="Applications open on"
                description="The form is not published before this date, so no one has to switch it on manually in the morning."
                disabled={!canEdit || pending}
              />
              <DateField
                control={form.control}
                name="portal_closes_on"
                label="Last date to apply"
                description="After this date the form stops accepting, without anyone having to remember to switch it off."
                disabled={!canEdit || pending}
              />
            </div>
          </SetupSection>

          {/* A different subject from what the form says, so it is fenced off
              rather than sitting between two text areas. */}
          <SetupSection title="After an application arrives">
            <div className="rounded-lg border p-4">
              <ToggleRow
                highlight
                icon={UserCheck}
                className="p-3"
                label="Check each enquiry before the family may go further"
                description={
                  requiresApproval
                    ? 'The parent stops at the enquiry. Your office moves the record on to Application, and that is the approval.'
                    : 'The parent carries straight on and fills in the application themselves.'
                }
                checked={requiresApproval}
                disabled={!canEdit || pending}
                onCheckedChange={(value) =>
                  form.setValue('portal_requires_approval', value, { shouldDirty: true })
                }
              />
            </div>
          </SetupSection>

          {/*
            The family's own copy.

            Three choices rather than a switch, because schools genuinely differ
            and the middle one is the reason: a form carrying a seal or a serial
            can be read on screen without a PDF of it going into circulation
            before the seat is decided. Off by default — putting a school's
            designed document in a stranger's downloads folder is not a thing to
            start doing on their behalf.
          */}
          <SetupSection
            title="The family's copy of their form"
            description="Printed from the same design your office uses, with their own answers merged in."
          >
            <div className="grid gap-2 rounded-lg border p-4 sm:grid-cols-3">
              {(
                [
                  {
                    value: 'hidden' as const,
                    label: 'Do not offer it',
                    hint: 'Parents see no form to open. This is the default.',
                  },
                  {
                    value: 'preview' as const,
                    label: 'Read on screen',
                    hint: 'Opens in a tab. Nothing is offered to save.',
                  },
                  {
                    value: 'download' as const,
                    label: 'Let them keep a copy',
                    hint: 'They can save or print it themselves.',
                  },
                ]
              ).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  disabled={!canEdit || pending}
                  onClick={() =>
                    form.setValue('portal_pdf', option.value, { shouldDirty: true })
                  }
                  className={cn(
                    'rounded-lg border p-3 text-left transition-colors',
                    pdfMode === option.value
                      ? 'border-primary bg-primary-subtle/50'
                      : 'hover:bg-surface',
                    (!canEdit || pending) && 'cursor-not-allowed opacity-60',
                  )}
                >
                  <span className="text-sm font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {option.hint}
                  </span>
                </button>
              ))}
            </div>
          </SetupSection>

          <SetupSection
            title="What parents read"
            description="Leave either blank and the form simply shows nothing there."
          >
            <div className="space-y-4 rounded-lg border p-4">
              <TextAreaField
                control={form.control}
                name="portal_intro"
                label="At the top of the form"
                rows={3}
                placeholder="Admissions for the coming session are open for Nursery to Class V. Please keep the child's birth certificate to hand."
                disabled={!canEdit || pending}
              />

              <TextAreaField
                control={form.control}
                name="portal_thank_you"
                label="After they have applied"
                rows={3}
                placeholder="Thank you. Our admissions office will call you within two working days."
                description="Shown under the reference number. The reference number itself is always shown."
                disabled={!canEdit || pending}
              />
            </div>
          </SetupSection>
        </form>
      </Form>

      <SetupSection
        title="The link to share"
        description={
          <>
            Put this on your website, your poster or your WhatsApp message. Anything sent through
            it reaches this school only.
            {!live && ' It will show a closed form until the settings above are complete.'}
          </>
        }
      >
        <ShareLinks schoolCode={schoolCode} subdomain={subdomain} />
      </SetupSection>
    </SetupCard>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The links, ready to paste.
 *
 * Both are shown when a school has a subdomain: the pretty one for the poster,
 * and the code one as the fallback that works from anywhere. A school without a
 * subdomain gets only the code link, and a line saying where to set one up —
 * rather than a broken pretty link it would have posted before noticing.
 */
function ShareLinks({ schoolCode, subdomain }: { schoolCode: string; subdomain: string | null }) {
  const [copied, setCopied] = useState<string | null>(null);

  // Built at render on the client so the copied address is the one this school
  // is actually being served on.
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const codeLink = `${origin}/admission-login/${schoolCode}`;
  const vanityLink = subdomain && origin ? subdomainLink(origin, subdomain) : null;

  async function copy(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
      toast.success('Link copied.');
      setTimeout(() => setCopied(null), 2000);
    } catch {
      toast.error('Could not copy. Please select the link and copy it manually.');
    }
  }

  return (
    <div className="space-y-2">
      {vanityLink && (
        <LinkRow
          link={vanityLink}
          label="Short link"
          onCopy={copy}
          copied={copied}
          primary
        />
      )}
      <LinkRow
        link={codeLink}
        label={vanityLink ? 'Works everywhere' : 'Your admission link'}
        onCopy={copy}
        copied={copied}
      />

      {!subdomain && (
        <p className="text-xs text-muted-foreground">
          Set a subdomain under <strong>Settings → Branding</strong> to get a shorter link on your
          own address.
        </p>
      )}
    </div>
  );
}

function LinkRow({
  link,
  label,
  onCopy,
  copied,
  primary = false,
}: {
  link: string;
  label: string;
  onCopy: (link: string) => void;
  copied: string | null;
  primary?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-lg border p-2.5',
        primary && 'border-primary/40 bg-primary-subtle/40',
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0">
          <span className="eyebrow block">{label}</span>
          <code className="block truncate font-mono text-sm">{link || '…'}</code>
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="outline" size="sm" onClick={() => onCopy(link)} disabled={!link}>
          {copied === link ? (
            <Check className="size-4 text-success-strong" aria-hidden />
          ) : (
            <Copy className="size-4" aria-hidden />
          )}
          Copy
        </Button>
        <Button asChild variant="ghost" size="sm" disabled={!link}>
          <a href={link} target="_blank" rel="noreferrer">
            <ExternalLink className="size-4" aria-hidden />
            Open
          </a>
        </Button>
      </span>
    </div>
  );
}

/** `https://app.example.com` + `stmarys` → `https://stmarys.example.com/admission`. */
function subdomainLink(origin: string, subdomain: string): string | null {
  try {
    const url = new URL(origin);
    const labels = url.hostname.split('.');
    // Needs a registrable domain to prefix. `localhost` has none, and a school
    // previewing from localhost should be given the code link, not a hostname
    // that will not resolve.
    if (labels.length < 2) return null;
    url.hostname = [subdomain, ...labels.slice(-2)].join('.');
    return `${url.origin}/admission`;
  } catch {
    return null;
  }
}

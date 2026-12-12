'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { KeyRound, Loader2, Mail, MessageCircle, MessageSquare, Trash2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useForm, type DefaultValues, type FieldValues, type Resolver } from 'react-hook-form';
import type { z } from 'zod';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FieldGroup, SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import {
  deleteSharedIntegration,
  saveSharedSms,
  saveSharedWhatsapp,
  type IntegrationView,
  type SharedIntegrations,
} from '@/features/platform/integrations/actions';
import type { MailEstate } from '@/features/platform/integrations/ses-actions';
import { SharedMailPanel } from '@/app/(super)/master/integrations/shared-mail';
import {
  SMS_PROVIDERS,
  WHATSAPP_PROVIDERS,
  smsSchema,
  whatsappSchema,
} from '@/features/integrations/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { ActionResult } from '@/lib/actions/types';

/**
 * The gateway account every school sends on.
 *
 * ── Why this screen exists at all ─────────────────────────────────────────
 * It used to be four screens. `school_integrations` holds a row per tenant and
 * was the only home an API key had, so one Spring Edge key lived in as many
 * copies as there were schools — four edits to rotate, and a school
 * provisioned on a Tuesday silently sending nothing until somebody pasted it a
 * fifth time. 0309 gave the platform its own row; this edits it.
 *
 * ── What is deliberately NOT on this screen ───────────────────────────────
 * The sender. An SMS header and an email from-address are the one genuinely
 * per-school part of a message, and they are asked for on the one screen a
 * school itself can reach — Settings → School profile. Putting them here would
 * make the operator responsible for a decision that is not theirs, and would
 * give the same fact two homes.
 *
 * Nor a test send. Testing needs a school to send AS, and a tester here would
 * exercise a shorter path than any real message takes. The tenant page's tester
 * runs the whole path, including this account when the school falls back to it
 * — which is the thing worth proving.
 */
export function SharedAccounts({
  shared,
  estate,
  schools,
}: {
  shared: SharedIntegrations;
  /** Null when the mail credentials are absent or AWS could not be reached. */
  estate: MailEstate | null;
  schools: { id: string; name: string; email: string | null }[];
}) {
  return (
    <Tabs defaultValue="email" className="space-y-6">
      <TabsList className="flex-wrap">
        {/*
          Email leads, and is the tab that opens. It is the only one of the
          three that was missing entirely, and the one whose absence had a
          consequence: without it a school's mail credentials could only live in
          a per-tenant row, so one Gmail app password existed in as many copies
          as there were schools.
        */}
        <TabsTrigger value="email">
          <Mail className="size-4" aria-hidden />
          Email
          <StatusDot integration={shared.email} />
        </TabsTrigger>
        <TabsTrigger value="sms">
          <MessageSquare className="size-4" aria-hidden />
          SMS
          <StatusDot integration={shared.sms} />
        </TabsTrigger>
        <TabsTrigger value="whatsapp">
          <MessageCircle className="size-4" aria-hidden />
          WhatsApp
          <StatusDot integration={shared.whatsapp} />
        </TabsTrigger>
      </TabsList>

      <TabsContent value="email">
        <SharedMailPanel
          integration={shared.email}
          reach={shared.reach}
          estate={estate}
          schools={schools}
        />
      </TabsContent>

      <TabsContent value="sms">
        <SharedSmsPanel integration={shared.sms} reach={shared.reach} />
      </TabsContent>
      <TabsContent value="whatsapp">
        <SharedWhatsappPanel integration={shared.whatsapp} reach={shared.reach} />
      </TabsContent>
    </Tabs>
  );
}

function StatusDot({ integration }: { integration: IntegrationView | null }) {
  if (!integration) return null;
  return (
    <span
      className={
        'ml-1 size-2 rounded-full ' +
        (integration.is_enabled ? 'bg-success' : 'bg-muted-foreground/40')
      }
      aria-label={integration.is_enabled ? 'Enabled' : 'Set up but turned off'}
    />
  );
}

/**
 * Who a save actually reaches.
 *
 * Rendered above every field, because "Save" on this screen is an edit to every
 * school that has no account of its own — and an operator should be told how
 * many that is BEFORE they make one, not asked to infer it from a table
 * further down the page.
 */
function Reach({ reach }: { reach: SharedIntegrations['reach'] }) {
  return (
    <p className="text-sm text-muted-foreground">
      <span className="font-medium text-foreground">
        {reach.sharing} of {reach.total} school{reach.total === 1 ? '' : 's'}
      </span>{' '}
      send on this account.
      {reach.ownAccount > 0 && (
        <>
          {' '}
          The other {reach.ownAccount} {reach.ownAccount === 1 ? 'has' : 'have'} a gateway of
          their own and {reach.ownAccount === 1 ? 'is' : 'are'} untouched by anything on this
          screen.
        </>
      )}
    </p>
  );
}

/**
 * The chrome, which is `IntegrationPanel` from the tenant screen minus the
 * tenant. Not shared with it: that one takes a school id through every action,
 * every audit row and its delete confirmation, and threading an optional school
 * through all of it would leave one component that behaves differently
 * depending on a prop nobody can see at the call site.
 */
function SharedPanel<TValues extends FieldValues>({
  kind,
  title,
  description,
  integration,
  reach,
  schema,
  defaults,
  action,
  children,
}: {
  kind: 'sms' | 'whatsapp';
  title: string;
  description: string;
  integration: IntegrationView | null;
  reach: SharedIntegrations['reach'];
  schema: z.ZodType<TValues>;
  defaults: DefaultValues<TValues>;
  action: (input: unknown) => Promise<ActionResult<null>>;
  children: (form: ReturnType<typeof useForm<TValues>>) => ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<TValues>({
    // Same cast as the tenant panel, and for the same reason: `z.coerce` makes
    // a schema's input type `unknown`, so a generic `ZodType<TValues>` no
    // longer satisfies zodResolver's overloads.
    resolver: zodResolver(schema as unknown as z.ZodType<TValues, TValues>) as Resolver<TValues>,
    values: defaults as TValues,
  });

  function onSubmit(values: TValues) {
    startTransition(async () => {
      const result = await action(values);
      if (handleActionResult(form, result, { successMessage: `Shared ${title} saved.` })) {
        router.refresh();
      }
    });
  }

  function onDelete() {
    startTransition(async () => {
      if (toastResult(await deleteSharedIntegration(kind), `Shared ${title} removed.`)) {
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>{title}</CardTitle>
            <CardDescription>{description}</CardDescription>
          </div>
          <Badge variant={integration?.is_enabled ? 'default' : 'outline'}>
            {integration ? (integration.is_enabled ? 'Enabled' : 'Off') : 'Not set up'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent>
        {integration?.last_error && (
          <p className="mb-4 rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
            Last attempt failed: {integration.last_error}
          </p>
        )}

        <div className="mb-6">
          <Reach reach={reach} />
        </div>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            {children(form)}

            {integration && integration.secretsSet.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <KeyRound className="size-4 shrink-0" aria-hidden />
                Stored: {integration.secretsSet.join(', ')}. Leave blank to keep unchanged.
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              {integration && (
                <ConfirmDialog
                  title={`Remove the shared ${title}?`}
                  description={`The stored credentials are deleted. All ${reach.sharing} school${
                    reach.sharing === 1 ? '' : 's'
                  } without a gateway of their own stop sending on this channel immediately.`}
                  confirmLabel="Remove"
                  onConfirm={onDelete}
                  trigger={
                    <Button type="button" variant="outline" disabled={pending}>
                      <Trash2 className="size-4" aria-hidden />
                      Remove
                    </Button>
                  }
                />
              )}
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
}

/** Config values arrive as `Json`; read them back as form-friendly primitives. */
function str(view: IntegrationView | null, key: string, fallback = ''): string {
  const value = view?.config?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

function templateId(view: IntegrationView | null, key: string): string {
  const bag = view?.config?.dlt_templates;
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return '';
  const value = (bag as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

function SharedSmsPanel({
  integration,
  reach,
}: {
  integration: IntegrationView | null;
  reach: SharedIntegrations['reach'];
}) {
  return (
    <SharedPanel
      kind="sms"
      title="SMS gateway"
      description="One account serves every school. Every school sends under the default sender header below unless it has its own. Login and OTP messages are sent under ours."
      integration={integration}
      reach={reach}
      schema={smsSchema}
      action={saveSharedSms}
      defaults={{
        provider: integration?.provider ?? 'springedge',
        is_enabled: integration?.is_enabled ?? false,
        // Per school, and asked for on the school's own profile. Sent as an
        // empty string rather than omitted so react-hook-form tracks the field
        // — an untracked field submits `undefined` and any stored value for a
        // school that predates the move would be wiped on the next save.
        sender_id: str(integration, 'sender_id'),
        auth_sender_id: str(integration, 'auth_sender_id'),
        route: str(integration, 'route'),
        dlt_entity_id: str(integration, 'dlt_entity_id'),
        sid: str(integration, 'sid'),
        dlt_templates: {
          fee_dues: templateId(integration, 'fee_dues'),
          parent_login: templateId(integration, 'parent_login'),
          parent_password_reset: templateId(integration, 'parent_password_reset'),
          staff_login: templateId(integration, 'staff_login'),
          staff_password_reset: templateId(integration, 'staff_password_reset'),
          exam_result_published: templateId(integration, 'exam_result_published'),
          exam_result_marks: templateId(integration, 'exam_result_marks'),
          staff_login_otp: templateId(integration, 'staff_login_otp'),
          parent_login_otp: templateId(integration, 'parent_login_otp'),
        },
        api_key: '',
        auth_token: '',
      }}
    >
      {(form) => (
        <>
          <FieldGroup columns={2}>
            <SelectField
              control={form.control}
              name="provider"
              label="Provider"
              options={SMS_PROVIDERS}
              required
            />
            <TextField
              control={form.control}
              name="dlt_entity_id"
              label="DLT entity ID"
              description="The entity that owns this account. Every school's sender header must be registered against it."
            />
            {/*
              The platform's OWN header, and the one field on this screen that
              decides whether a locked-out user at a brand-new school can be
              reached at all. See 0492 and `authSmsRegistration`.
            */}
            {/*
              The company-wide default header (2026-12-02). Every school that has
              not stated its own on Settings → School profile sends under this,
              a school created later included. `smsSenderId` in
              `lib/messaging/send.ts` reads it as `config.sender_id`.
            */}
            <TextField
              control={form.control}
              name="sender_id"
              label="Default sender header — every school"
              description="Used for a school's own messages unless that school sets a different header on Settings → School profile. New schools use it automatically."
            />
            <TextField
              control={form.control}
              name="auth_sender_id"
              label="Sender header — login &amp; OTP messages"
              description="Our own registered header, used by every school for login details, password resets and OTPs. If you leave it blank, those messages fall back to each school's own header, which a new school does not have yet."
            />
            {form.watch('provider') === 'kaleyra' && (
              <TextField
                control={form.control}
                name="sid"
                label="Account SID"
                placeholder="ABCD1234"
                description="Found in your Kaleyra console. It is the {sid} in every API address."
                required
              />
            )}
            <TextField
              control={form.control}
              name="route"
              label="Route"
              placeholder="4 (transactional)"
            />
            <TextField
              control={form.control}
              name="api_key"
              label="API key"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('api_key') ? '••••••••' : ''}
            />
            <TextField
              control={form.control}
              name="auth_token"
              label="Auth token"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('auth_token') ? '••••••••' : ''}
              description="Twilio and Kaleyra only."
            />
            {/*
              Spring Edge's send call carries no template id — it holds the DLT
              registration against the sender ID on its own portal and matches
              on the body text. Rendering these for it would offer four fields
              that change nothing, which is worse than offering none. They are
              platform-wide rather than per school because the registration
              belongs to the ENTITY, and the entity owns this account.
            */}
            {form.watch('provider') !== 'springedge' && (
              <>
                <TextField
                  control={form.control}
                  name="dlt_templates.fee_dues"
                  label="DLT template ID — fee reminder"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.parent_login"
                  label="DLT template ID — parent portal login"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.parent_password_reset"
                  label="DLT template ID — parent password reset"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.staff_login"
                  label="DLT template ID — staff login"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.staff_password_reset"
                  label="DLT template ID — staff password reset"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.exam_result_published"
                  label="DLT template ID — exam result published"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.exam_result_marks"
                  label="DLT template ID — exam result with marks"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.staff_login_otp"
                  label="DLT template ID — staff portal OTP"
                />
                <TextField
                  control={form.control}
                  name="dlt_templates.parent_login_otp"
                  label="DLT template ID — parent portal OTP"
                />
              </>
            )}
          </FieldGroup>

          <div className="rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
            <p className="font-medium">What a school still needs of its own</p>
            <p className="mt-1 text-muted-foreground">
              Nothing, if the <span className="font-medium">default sender header</span> above
              is set: every school sends under it. A school that wants its own header states it
              on Settings → School profile, and it must be registered on the DLT portal against
              the entity above.
            </p>
            <p className="mt-2 text-muted-foreground">
              <span className="font-medium">Not for login messages.</span> Credentials, password resets and OTPs go out on the header above instead. That
              way a school set up this morning can still send somebody a way
              back into their account. A school with its own DLT entity
              overrides this on Settings → School profile, and then its own
              registration is used for those too.
            </p>
            {/*
              0638. The wording approved on the default header is entered once,
              on its own page, and every school on that header can send it. A
              school with its own header registers its own wording, because a
              template approved on one header does not match under another.
            */}
            <p className="mt-2 text-muted-foreground">
              <span className="font-medium">Message templates.</span> Wording approved on the
              default header is added once under{' '}
              <Link
                href="/master/integrations/sms-templates"
                className="font-medium text-foreground underline underline-offset-4"
              >
                Common SMS templates
              </Link>
              , and every school on that header can send it. A school with its own header
              registers its own wording on Communication → Templates. An unregistered body is
              refused or dropped, and nobody is told.
            </p>
          </div>

          {form.watch('provider') === 'springedge' && (
            <div className="rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
              <p className="font-medium">Spring Edge needs one thing here</p>
              <p className="mt-1 text-muted-foreground">
                The API key. Spring Edge holds the DLT templates against each sender ID on
                its own portal and matches them by message text, so there are no template IDs
                to paste anywhere in this application.
              </p>
              <p className="mt-3 text-muted-foreground">
                A body that matches none of the templates approved for the sender ID is
                refused with <span className="font-medium">Invalid Template Match</span> and
                shows as failed in the delivery log, so register the exact text of every
                message before it is sent.
              </p>
            </div>
          )}

          <SwitchField
            control={form.control}
            name="is_enabled"
            label="Send SMS through this account"
            description="The master switch. Schools send under the default header above unless they have their own, and login and OTP messages use the login header above."
          />
        </>
      )}
    </SharedPanel>
  );
}

function SharedWhatsappPanel({
  integration,
  reach,
}: {
  integration: IntegrationView | null;
  reach: SharedIntegrations['reach'];
}) {
  return (
    <SharedPanel
      kind="whatsapp"
      title="WhatsApp"
      description="One WhatsApp account for every school. Each school names its own approved template on its templates screen."
      integration={integration}
      reach={reach}
      schema={whatsappSchema}
      action={saveSharedWhatsapp}
      defaults={{
        provider: integration?.provider ?? 'meta',
        is_enabled: integration?.is_enabled ?? false,
        phone_number_id: str(integration, 'phone_number_id'),
        waba_id: str(integration, 'waba_id'),
        template_name: str(integration, 'template_name'),
        template_language: str(integration, 'template_language'),
        access_token: '',
        webhook_secret: '',
        meta_media_token: '',
      }}
    >
      {(form) => (
        <>
          <FieldGroup columns={2}>
            <SelectField
              control={form.control}
              name="provider"
              label="Provider"
              options={WHATSAPP_PROVIDERS}
              required
            />
            <TextField
              control={form.control}
              name="phone_number_id"
              label="Phone number ID"
              autoComplete="off"
              description="From the Meta app dashboard, or Spring Edge’s WhatsApp page. It is an id, not the phone number itself."
            />
            <TextField
              control={form.control}
              name="waba_id"
              label="Business account ID"
              autoComplete="off"
            />
            <TextField
              control={form.control}
              name="access_token"
              label={form.watch('provider') === 'springedge' ? 'API key' : 'Access token'}
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('access_token') ? '••••••••' : ''}
              description={
                form.watch('provider') === 'springedge'
                  ? 'The same key as Spring Edge SMS. Leave blank to use the SMS gateway’s key.'
                  : undefined
              }
            />
            {form.watch('provider') === 'springedge' && (
              <TextField
                control={form.control}
                name="webhook_secret"
                label="Webhook signing secret"
                type="password"
                autoComplete="off"
                placeholder={integration?.secretsSet.includes('webhook_secret') ? '••••••••' : ''}
                description="From Spring Edge. Point its webhook at /api/messaging/springedge-whatsapp on this site so delivered, read and failed are recorded."
              />
            )}
            {form.watch('provider') === 'springedge' && (
              <TextField
                control={form.control}
                name="meta_media_token"
                label="Meta token for files (optional)"
                type="password"
                autoComplete="off"
                placeholder={integration?.secretsSet.includes('meta_media_token') ? '••••••••' : ''}
                description="A permanent system-user token from Meta Business Settings for this WhatsApp account. Needed to show parents’ photos, voice notes and documents. Saving it fetches files from the last 7 days."
              />
            )}
            <TextField
              control={form.control}
              name="template_name"
              label="Default template name"
              placeholder="school_notice"
              description="Used by any school that has not named one of its own. Approved in WhatsApp Manager."
            />
            <TextField
              control={form.control}
              name="template_language"
              label="Template language"
              placeholder="en"
              description="The language code the default template was approved under."
            />
          </FieldGroup>

          <div className="rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm">
            <p className="font-medium">Every school shares this WhatsApp number</p>
            <p className="mt-1 text-muted-foreground">
              SMS carries a per-school sender header, so a parent sees their own school’s
              name. WhatsApp does not. Meta sends from the number that owns
              this credential, so a parent at any school on this account sees
              the same number and the same business name. A school that needs
              its own number needs its own account, set up on its tenant page.
            </p>
            <p className="mt-2 text-muted-foreground">
              What each school <span className="font-medium">can</span> vary is the approved
              template its messages go out as, named on its own Communication → Templates
              screen. All such templates live under the business account above.
            </p>
          </div>

          <SwitchField
            control={form.control}
            name="is_enabled"
            label="Send WhatsApp messages through this account"
          />
        </>
      )}
    </SharedPanel>
  );
}

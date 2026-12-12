'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreditCard,
  KeyRound,
  Loader2,
  Mail,
  MessageCircle,
  MessageSquare,
  SendHorizontal,
  ShieldCheck,
  Trash2,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { useForm, type DefaultValues, type FieldValues, type Resolver } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FieldGroup, SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import {
  deleteIntegration,
  savePayment,
  saveSms,
  saveSmtp,
  saveWhatsapp,
  testSms,
  testSmtp,
  testWhatsapp,
  type IntegrationView,
} from '@/features/platform/integrations/actions';
import {
  PAYMENT_PROVIDERS,
  SMS_PROVIDERS,
  SMTP_PROVIDERS,
  SMTP_PROVIDER_DEFAULTS,
  WHATSAPP_PROVIDERS,
  paymentSchema,
  smsSchema,
  smtpSchema,
  whatsappSchema,
} from '@/features/integrations/schema';
import {
  RESULT_MARKS_SMS_DLT_TEMPLATE,
  RESULT_SMS_DLT_TEMPLATE,
} from '@/features/exams/sms-template';
import {
  PARENT_OTP_SMS_DLT_TEMPLATE,
  STAFF_OTP_SMS_DLT_TEMPLATE,
} from '@/features/auth/otp-template';
import { DUES_SMS_DLT_TEMPLATE } from '@/features/fees/sms-template';
import {
  PARENT_LOGIN_SMS_DLT_TEMPLATE,
  PARENT_RESET_SMS_DLT_TEMPLATE,
} from '@/features/parents/sms-template';
import {
  STAFF_LOGIN_SMS_DLT_TEMPLATE,
  STAFF_RESET_SMS_DLT_TEMPLATE,
} from '@/features/staff/sms-template';
import { WebhookAddress } from '@/features/integrations/webhook-address';
import { setTenantSmsSender } from '@/features/platform/integrations/sender-actions';
import { SmsSenderChoice, type SmsSenderMode } from '@/features/communication/sms-sender-choice';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { ActionResult } from '@/lib/actions/types';
import type { IntegrationKind } from '@/types/database';

interface WorkspaceProps {
  /**
   * The tenant being configured.
   *
   * Every action below takes it as its first argument. It is not read from the
   * session because the person filling this in has no school of their own — see
   * `features/platform/integrations/actions.ts`.
   */
  schoolId: string;
  smtp: IntegrationView | null;
  sms: IntegrationView | null;
  payment: IntegrationView | null;
  whatsapp: IntegrationView | null;
  canEdit: boolean;
  /** Where the gateway must call. Null only if the host header is missing. */
  webhookUrl: string | null;
  /**
   * Who this school's messages come from, as it states on its own profile.
   *
   * Both panels SHOW it and neither asks for it — the server and the gateway
   * are shared, the sender is not. See `TenantIntegrations.schoolMail`.
   */
  schoolMail: SchoolIdentity;
  /**
   * Channels this school sends on WITHOUT a row of its own (0309).
   *
   * An empty panel means two different things now, and the row alone cannot
   * tell them apart — because in one of the two cases there is no row. This
   * says which: `true` is "already sending, on the platform's account", `false`
   * is "cannot send at all".
   */
  sharedFallback: { sms: boolean; whatsapp: boolean };
  /** Company sender or the school's own, and the templates each brings (0638). */
  smsSender: SmsSenderFacts;
}

interface SmsSenderFacts {
  companyHeader: string | null;
  ownHeader: string | null;
  ownAccount: boolean;
  commonTemplates: number;
  ownTemplates: number;
}

/** The per-school half of "who is this message from". */
interface SchoolIdentity {
  email: string | null;
  name: string;
  smsSenderId: string | null;
  smsSenderIsDefault: boolean;
}

export function IntegrationsWorkspace({
  schoolId,
  smtp,
  sms,
  payment,
  whatsapp,
  canEdit,
  webhookUrl,
  schoolMail,
  sharedFallback,
  smsSender,
}: WorkspaceProps) {
  return (
    <Tabs defaultValue="smtp" className="space-y-6">
      <TabsList className="flex-wrap">
        <TabsTrigger value="smtp">
          <Mail className="size-4" aria-hidden />
          Email
          <StatusDot integration={smtp} />
        </TabsTrigger>
        <TabsTrigger value="sms">
          <MessageSquare className="size-4" aria-hidden />
          SMS
          <StatusDot integration={sms} onShared={sharedFallback.sms} />
        </TabsTrigger>
        <TabsTrigger value="payment">
          <CreditCard className="size-4" aria-hidden />
          Payments
          <StatusDot integration={payment} />
        </TabsTrigger>
        <TabsTrigger value="whatsapp">
          <MessageCircle className="size-4" aria-hidden />
          WhatsApp
          <StatusDot integration={whatsapp} onShared={sharedFallback.whatsapp} />
        </TabsTrigger>
      </TabsList>

      <TabsContent value="smtp">
        <SmtpPanel
          schoolId={schoolId}
          integration={smtp}
          canEdit={canEdit}
          schoolMail={schoolMail}
        />
      </TabsContent>
      <TabsContent value="sms" className="space-y-6">
        <SmsSenderCard schoolId={schoolId} facts={smsSender} canEdit={canEdit} />
        <SmsPanel
          schoolId={schoolId}
          integration={sms}
          canEdit={canEdit}
          schoolMail={schoolMail}
          onShared={sharedFallback.sms}
        />
      </TabsContent>
      <TabsContent value="payment">
        <PaymentPanel schoolId={schoolId} integration={payment} canEdit={canEdit} webhookUrl={webhookUrl} />
      </TabsContent>
      <TabsContent value="whatsapp">
        <WhatsappPanel
          schoolId={schoolId}
          integration={whatsapp}
          canEdit={canEdit}
          onShared={sharedFallback.whatsapp}
        />
      </TabsContent>
    </Tabs>
  );
}

function StatusDot({
  integration,
  onShared = false,
}: {
  integration: IntegrationView | null;
  /** No row of its own, but sending on the platform's account. */
  onShared?: boolean;
}) {
  // Sending is sending. A tab with no dot beside a channel this school is
  // actively sending on would read as "not set up", which is the one thing it
  // is not.
  if (!integration) return onShared ? <span className="ml-1 size-2 rounded-full bg-success" aria-label="Sending on the shared account" /> : null;
  return (
    <span
      className={
        'ml-1 size-2 rounded-full ' + (integration.is_enabled ? 'bg-success' : 'bg-muted-foreground/40')
      }
      aria-label={integration.is_enabled ? 'Enabled' : 'Set up but turned off'}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* Shared panel chrome                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Every integration panel is the same shape: a header with its status, a form,
 * a save button and a remove button. Only the fields differ, so the chrome and
 * the submit plumbing live here once.
 */
function IntegrationPanel<TValues extends FieldValues>({
  schoolId,
  kind,
  title,
  description,
  integration,
  canEdit,
  schema,
  defaults,
  action,
  notice,
  children,
  footer,
}: {
  schoolId: string;
  kind: IntegrationKind;
  title: string;
  description: string;
  integration: IntegrationView | null;
  canEdit: boolean;
  schema: z.ZodType<TValues>;
  defaults: DefaultValues<TValues>;
  action: (input: unknown) => Promise<ActionResult<null>>;
  /** Rendered above the form — the shared-account explanation, when there is one. */
  notice?: ReactNode;
  children: (form: ReturnType<typeof useForm<TValues>>) => ReactNode;
  /**
   * Rendered after the form, not inside it.
   *
   * The email tester has its own text box and its own buttons. Nested inside
   * the form they would submit it — Enter in that box would save the
   * credentials instead of testing them — so the slot is deliberately
   * outside.
   */
  footer?: ReactNode;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<TValues>({
    // `z.coerce` (the SMTP port) makes a schema's input type `unknown`, so a
    // generic `ZodType<TValues>` no longer satisfies zodResolver's overloads.
    // The cast is confined to this line; each panel's schema and defaults are
    // checked against each other at the call site.
    resolver: zodResolver(schema as unknown as z.ZodType<TValues, TValues>) as Resolver<TValues>,
    values: defaults as TValues,
  });

  function onSubmit(values: TValues) {
    startTransition(async () => {
      const result = await action(values);
      if (handleActionResult(form, result, { successMessage: `${title} saved.` })) {
        router.refresh();
      }
    });
  }

  function onDelete() {
    startTransition(async () => {
      if (toastResult(await deleteIntegration(schoolId, kind), `${title} removed.`)) {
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
          <div className="flex items-center gap-2">
            {integration?.is_verified && (
              <Badge variant="secondary" className="gap-1">
                <ShieldCheck className="size-3.5" aria-hidden />
                Verified
              </Badge>
            )}
            <Badge variant={integration?.is_enabled ? 'default' : 'outline'}>
              {integration ? (integration.is_enabled ? 'Enabled' : 'Off') : 'Not set up'}
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {integration?.last_error && (
          <p className="mb-4 rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
            Last attempt failed: {integration.last_error}
          </p>
        )}

        {notice}

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            {children(form)}

            {integration && integration.secretsSet.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <KeyRound className="size-4 shrink-0" aria-hidden />
                Stored: {integration.secretsSet.join(', ')}. Leave blank to keep unchanged.
              </p>
            )}

            {canEdit && (
              <div className="flex flex-wrap justify-end gap-2">
                {integration && (
                  <ConfirmDialog
                    title={`Remove ${title}?`}
                    description="This deletes the saved login details. Anything that uses this connection stops working at once."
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
            )}
          </form>
        </Form>

        {footer}
      </CardContent>
    </Card>
  );
}

/** Config values arrive as `Json`; read them back as form-friendly primitives. */
function str(view: IntegrationView | null, key: string, fallback = ''): string {
  const value = view?.config?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

function num(view: IntegrationView | null, key: string, fallback: number): number {
  const value = view?.config?.[key];
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && value != null ? parsed : fallback;
}

function bool(view: IntegrationView | null, key: string, fallback = false): boolean {
  const value = view?.config?.[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** One registered DLT id out of the `dlt_templates` bag. */
function templateId(view: IntegrationView | null, key: string): string {
  const bag = view?.config?.dlt_templates;
  if (!bag || typeof bag !== 'object' || Array.isArray(bag)) return '';
  const value = (bag as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

/* -------------------------------------------------------------------------- */
/* Panels                                                                      */
/* -------------------------------------------------------------------------- */

function SmtpPanel({
  schoolId,
  integration,
  canEdit,
  schoolMail,
}: {
  schoolId: string;
  integration: IntegrationView | null;
  canEdit: boolean;
  schoolMail: SchoolIdentity;
}) {
  return (
    <IntegrationPanel
      kind="smtp"
      title="Email (SMTP)"
      description="Outgoing email for receipts, letters and notices. It is sent from the school's own address, so a parent's reply reaches the school."
      integration={integration}
      canEdit={canEdit}
      schema={smtpSchema}
      schoolId={schoolId}
      action={(input) => saveSmtp(schoolId, input)}
      footer={
        <SmtpTester schoolId={schoolId} configured={Boolean(integration)} canEdit={canEdit} />
      }
      defaults={{
        provider: integration?.provider ?? 'custom',
        is_enabled: integration?.is_enabled ?? false,
        host: str(integration, 'host'),
        port: num(integration, 'port', 587),
        secure: bool(integration, 'secure', false),
        // The school already stated both of these on its own profile. Offering
        // them rather than an empty box is what stops the two records drifting
        // — and the send path falls back to exactly the same pair, so a
        // blank here is not a broken sender.
        from_name: str(integration, 'from_name') || schoolMail.name,
        from_email: str(integration, 'from_email') || (schoolMail.email ?? ''),
        username: str(integration, 'username'),
        sid: str(integration, 'sid'),
        password: '',
        api_key: '',
      }}
    >
      {(form) => (
        <>
          <FieldGroup columns={2}>
            <SelectField
              control={form.control}
              name="provider"
              label="Provider"
              options={SMTP_PROVIDERS}
              disabled={!canEdit}
              required
              /**
               * Picking a provider fills in what that provider's endpoint is.
               *
               * Only ever OVERWRITES on an explicit change, never on render —
               * a school on a non-standard host or a different SES region has
               * a good reason for it, and a defaults map that reasserted
               * itself every time the form mounted would quietly undo them.
               */
              onValueChange={(value) => {
                const preset = value ? SMTP_PROVIDER_DEFAULTS[value] : undefined;
                if (!preset) return;
                form.setValue('host', preset.host, { shouldDirty: true });
                form.setValue('port', preset.port, { shouldDirty: true });
                form.setValue('secure', preset.secure, { shouldDirty: true });
                if (preset.username) {
                  form.setValue('username', preset.username, { shouldDirty: true });
                }
              }}
            />
            {/* Kaleyra is an HTTP API, not a mail server: it has no host, no
                port and no mailbox to log into. Showing those three anyway
                would ask a school for details it does not have and cannot
                find. */}
            {form.watch('provider') === 'kaleyra' ? (
              <TextField
                control={form.control}
                name="sid"
                label="Account SID"
                placeholder="ABCD1234"
                description="Found in your Kaleyra console. It is the {sid} in every API address."
                disabled={!canEdit}
                required
              />
            ) : (
              <>
                <TextField
                  control={form.control}
                  name="host"
                  label="SMTP host"
                  placeholder="smtp.example.com"
                  disabled={!canEdit}
                  required
                />
                <TextField
                  control={form.control}
                  name="port"
                  label="Port"
                  type="number"
                  description="587 for STARTTLS, 465 for implicit TLS."
                  disabled={!canEdit}
                  required
                />
                <TextField
                  control={form.control}
                  name="username"
                  label="Username"
                  autoComplete="off"
                  disabled={!canEdit}
                />
              </>
            )}
            {/*
              The sender is READ-ONLY here, and deliberately.

              One mail server serves every school, so the operator owns the host
              and the password; the only per-school part of a message is who it
              comes from, and the school states that on its own profile. An
              editable box here would be a second answer to the same question,
              and the wrong one would be the one nobody in the school can see.
            */}
            <ProviderHint provider={form.watch('provider')} />
            <SenderNotice schoolMail={schoolMail} />
            {form.watch('provider') === 'kaleyra' ? (
              <TextField
                control={form.control}
                name="api_key"
                label="API key"
                type="password"
                autoComplete="new-password"
                placeholder={integration?.secretsSet.includes('api_key') ? '••••••••' : ''}
                description="Leave blank to keep the stored key."
                disabled={!canEdit}
              />
            ) : (
              <TextField
                control={form.control}
                name="password"
                label="Password"
                type="password"
                autoComplete="new-password"
                placeholder={integration?.secretsSet.includes('password') ? '••••••••' : ''}
                description="Leave blank to keep the stored password."
                disabled={!canEdit}
              />
            )}
          </FieldGroup>
          <FieldGroup columns={2}>
            <SwitchField
              control={form.control}
              name="secure"
              label="Implicit TLS"
              description="Switch on only for port 465."
              disabled={!canEdit}
            />
            <SwitchField
              control={form.control}
              name="is_enabled"
              label="Send email through this server"
              disabled={!canEdit}
            />
          </FieldGroup>
        </>
      )}
    </IntegrationPanel>
  );
}

/**
 * Ask the mail account whether it works, before a parent has to find out.
 *
 * ── Two buttons, because they prove different things ──────────────────────
 * "Test connection" opens the connection and signs in. That proves the host,
 * the port and the password, and it puts nothing in anybody's inbox — so it is
 * safe to press on a live school at any time.
 *
 * "Send a test message" additionally proves the last mile, which is the part
 * that actually breaks: a provider will authenticate a school happily and then
 * refuse to RELAY as its sender address, because the domain was never verified
 * with them. A connection test calls that configuration good. Only a real
 * message finds it.
 *
 * The address box is not part of the settings form and is never saved. It is
 * where the operator puts their own inbox for one minute.
 */
/**
 * The one thing about this provider that catches people out.
 *
 * Every line in `SMTP_PROVIDER_DEFAULTS.hint` is a real support ticket: the
 * literal username SendGrid demands, the Mailgun credentials that are not the
 * account login, the SES sandbox that silently accepts only verified
 * recipients. Each of them surfaces as an authentication failure or a message
 * that vanishes, and none of them is guessable from the error.
 */
function ProviderHint({ provider }: { provider: string }) {
  const preset = SMTP_PROVIDER_DEFAULTS[provider];
  if (!preset) return null;

  return (
    <p className="sm:col-span-2 rounded-md border border-info/30 bg-info-subtle px-3 py-2 text-sm text-info-strong">
      {preset.hint}
    </p>
  );
}

/**
 * What this school will send as, stated rather than asked.
 *
 * The operator needs to KNOW the sender — it is the first thing to check when a
 * provider refuses a message — without being able to set it. A school that has
 * not filled its profile in gets the blunt version, because "no sender" is the
 * difference between a mail server that is configured and one that cannot send
 * a single message.
 */
function SenderNotice({ schoolMail }: { schoolMail: SchoolIdentity }) {
  return (
    <div className="sm:col-span-2 rounded-lg border bg-muted/30 px-4 py-3">
      <p className="text-sm font-medium">Sends as</p>
      {schoolMail.email ? (
        <>
          <p className="mt-1 text-sm">
            {schoolMail.name} &lt;{schoolMail.email}&gt;
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            The school sets this on its own Settings → School profile.
          </p>
          {/*
            Stated as a warning rather than a footnote, because the failure is
            SILENT. Gmail does not refuse an address it has not verified — it
            rewrites the From header to the account that signed in, so the send
            succeeds, the test goes green, and the only way anyone finds out is
            by opening a delivered message and reading its From line. An
            operator who is not told this will conclude the setting is broken.
          */}
          <p className="mt-2 text-sm text-warning-foreground">
            Your provider has the last word on this. Gmail sends only as the account that
            signed in, or a verified alias. SES sends only as a verified
            domain. Gmail does not refuse an address it has not verified — it
            quietly replaces it. Replies still reach the school either way,
            because Reply-To is never rewritten.
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-destructive">
          This school states no email address on its profile, so it cannot send anything. Ask it to
          fill in Settings → School profile.
        </p>
      )}
    </div>
  );
}

/**
 * The header this school's SMS will carry, stated rather than asked.
 *
 * The blunt line when it is missing is the point: an SMS with no sender ID does
 * not go out at all, and "not configured" is a far commoner cause of a silent
 * school than a wrong API key.
 */
function SenderIdNotice({ schoolMail }: { schoolMail: SchoolIdentity }) {
  return (
    <div className="sm:col-span-2 rounded-lg border bg-muted/30 px-4 py-3">
      <p className="text-sm font-medium">Sends as</p>
      {schoolMail.smsSenderId ? (
        <>
          <p className="mt-1 font-mono text-sm">{schoolMail.smsSenderId}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {schoolMail.smsSenderIsDefault
              ? 'The company sender from Master → Integrations → Shared accounts. Change it for this school under SMS sender above.'
              : 'The school’s own sender, chosen under SMS sender above or on its Settings → School profile.'}{' '}
            It must be registered on the DLT portal against this gateway account&rsquo;s
            entity, or the gateway refuses the message.
          </p>
        </>
      ) : (
        <p className="mt-1 text-sm text-destructive">
          No SMS sender ID: the school states none on its profile, and no company default is
          set on Master → Integrations → Shared accounts. It cannot send any text messages.
        </p>
      )}
    </div>
  );
}

function SmtpTester({
  schoolId,
  configured,
  canEdit,
}: {
  schoolId: string;
  configured: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [to, setTo] = useState('');

  if (!canEdit) return null;

  function run(recipient: string | null) {
    startTransition(async () => {
      const result = await testSmtp(schoolId, { to: recipient ?? '' });
      // The success sentence names the address the mail went out AS, which is
      // the thing being tested — a bare "Success" would not tell the operator
      // whether the sender fell back to the school profile or not.
      const data = toastResult(result);
      if (data) toast.success(data.detail);
      router.refresh();
    });
  }

  return (
    <div className="mt-6 space-y-3 rounded-lg border border-dashed bg-muted/30 p-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">Check this account can send</p>
        <p className="text-sm text-muted-foreground">
          {configured
            ? 'Signing in proves the server and the password. Only a real message proves the provider will send as this school’s address.'
            : 'Save the settings above first — there is nothing stored to test yet.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="email"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          placeholder="you@example.com"
          className="w-full sm:w-64"
          autoComplete="off"
          disabled={!configured || pending}
          aria-label="Send the test message to"
        />
        <Button
          type="button"
          variant="outline"
          disabled={!configured || pending}
          onClick={() => run(null)}
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Test connection
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!configured || pending || to.trim() === ''}
          onClick={() => run(to.trim())}
        >
          <SendHorizontal className="size-4" aria-hidden />
          Send a test message
        </Button>
      </div>
    </div>
  );
}

/**
 * One real message through a saved gateway.
 *
 * ── Why this is not the mail tester with the labels changed ────────────────
 * The mail tester offers a connection check as well as a send, because SMTP has
 * a handshake worth running on its own. Neither of these does: an SMS gateway
 * and the WhatsApp Cloud API are plain HTTP, so the only thing that proves
 * anything is a message. Hence one field, one button, and a number rather than
 * an address.
 *
 * ── Why the wording differs per channel ────────────────────────────────────
 * A WhatsApp pass means the phone will buzz. An SMS pass means the GATEWAY took
 * it — an Indian carrier drops unregistered text downstream and tells nobody,
 * so the same tick is worth less on this channel than on that one. Printing one
 * sentence for both would teach an operator to trust the weaker of the two.
 */
/**
 * "This school has no account of its own — and is sending anyway."
 *
 * ── Why an empty panel needed explaining ──────────────────────────────────
 * Before 0309 a blank SMS panel meant one thing: this school cannot send. Now
 * it usually means the opposite — it sends on the platform's account, which is
 * the normal case and involves no row here at all. Leaving the panel to look
 * exactly as it did would invite an operator to "fix" a school that is working
 * by giving it a second, redundant gateway.
 *
 * So the panel says which it is, and says what filling the form in would DO:
 * take this school off the shared account permanently. That is a real decision
 * — a school row wins whole, including a disabled one — and it should not be
 * something somebody discovers by pressing Save.
 */
function SharedAccountNotice({ channel }: { channel: 'sms' | 'whatsapp' }) {
  return (
    <div className="mb-6 rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
      <p className="font-medium">This school sends on the shared account</p>
      <p className="mt-1 text-muted-foreground">
        {channel === 'sms'
          ? 'The gateway and the API key are the platform’s, set once under Master → Integrations. The header its messages go out under is chosen under SMS sender above.'
          : 'The WhatsApp account is the platform’s, set once under Master → Integrations. This school names its own approved template on Communication → Templates.'}
      </p>
      <p className="mt-2 text-muted-foreground">
        Nothing below is needed. Fill it in only to give this school{' '}
        <span className="font-medium">its own separate account</span> — a school with its own
        row stops using the shared one entirely, including if you later switch it off.
      </p>
    </div>
  );
}

function MessageTester({
  schoolId,
  channel,
  configured,
  canEdit,
}: {
  schoolId: string;
  channel: 'sms' | 'whatsapp';
  configured: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [to, setTo] = useState('');

  if (!canEdit) return null;

  function run() {
    startTransition(async () => {
      const action = channel === 'sms' ? testSms : testWhatsapp;
      const data = toastResult(await action(schoolId, { to: to.trim() }));
      if (data) toast.success(data.detail);
      router.refresh();
    });
  }

  return (
    <div className="mt-6 space-y-3 rounded-lg border border-dashed bg-muted/30 p-4">
      <div className="space-y-1">
        <p className="text-sm font-medium">Send one real message</p>
        <p className="text-sm text-muted-foreground">
          {!configured
            ? 'Nothing to test yet — save an account above, or configure the shared one under Master → Integrations.'
            : channel === 'sms'
              ? 'This proves the key, the account and the sender header. It cannot prove the carrier delivered it — an Indian operator drops unregistered text without telling anybody, so check the handset too.'
              : 'This goes out under the template configured above. Meta refuses what it will not carry and says why, so a pass here means the phone will buzz.'}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="tel"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          placeholder="9876543210"
          className="w-full sm:w-64"
          autoComplete="off"
          disabled={!configured || pending}
          aria-label="Send the test message to"
        />
        <Button
          type="button"
          variant="secondary"
          disabled={!configured || pending || to.trim().length < 10}
          onClick={run}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <SendHorizontal className="size-4" aria-hidden />
          )}
          Send a test message
        </Button>
      </div>
    </div>
  );
}

/**
 * Which header this school sends as: the company's, or its own (0638).
 *
 * Outside the gateway form below on purpose. It writes a different table
 * (`schools`, not `school_integrations`), and an input inside that form would
 * submit the gateway form when somebody pressed Enter in it.
 */
function SmsSenderCard({
  schoolId,
  facts,
  canEdit,
}: {
  schoolId: string;
  facts: SmsSenderFacts;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const savedMode: SmsSenderMode = facts.ownHeader || facts.ownAccount ? 'own' : 'company';
  const [mode, setMode] = useState<SmsSenderMode>(savedMode);
  const [header, setHeader] = useState(facts.ownHeader ?? '');
  const [error, setError] = useState<string | null>(null);

  const changed = mode !== savedMode || (mode === 'own' && header.trim() !== (facts.ownHeader ?? ''));

  function save() {
    setError(null);
    startTransition(async () => {
      const result = await setTenantSmsSender(schoolId, { mode, header });
      if (!result.ok) {
        setError(result.fieldErrors?.header?.[0] ?? null);
        toastResult(result);
        return;
      }
      toast.success(
        mode === 'own'
          ? `This school now sends as ${header.trim()}.`
          : 'This school now sends on the company sender.',
      );
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">SMS sender</CardTitle>
        <CardDescription>
          Which header this school&rsquo;s SMS go out as. The school can also change this on
          Settings → School profile.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <SmsSenderChoice
          companyHeader={facts.companyHeader}
          mode={mode}
          onModeChange={(next) => {
            setMode(next);
            setError(null);
          }}
          header={header}
          onHeaderChange={setHeader}
          headerError={error}
          disabled={!canEdit || pending}
          ownAccount={facts.ownAccount}
          commonTemplates={facts.commonTemplates}
          ownTemplates={facts.ownTemplates}
        />
        {mode === 'own' && facts.ownTemplates === 0 && (
          <p className="text-xs text-warning-foreground">
            On its own sender this school can only send wording registered under that sender.
            Add its approved wording on Communication → Templates (the school can copy a common
            template there to start from), or its SMS will be refused.
          </p>
        )}
        {canEdit && (
          <div className="flex justify-end">
            <Button size="sm" onClick={save} disabled={!changed || pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save sender
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SmsPanel({
  schoolId,
  integration,
  canEdit,
  schoolMail,
  onShared,
}: {
  schoolId: string;
  integration: IntegrationView | null;
  canEdit: boolean;
  schoolMail: SchoolIdentity;
  onShared: boolean;
}) {
  return (
    <IntegrationPanel
      kind="sms"
      title="SMS gateway"
      description={
        onShared
          ? 'Sending on the platform’s gateway. Set up an account here only if this school needs its own.'
          : 'Transactional SMS for attendance alerts, fee reminders and OTP sign-in.'
      }
      integration={integration}
      canEdit={canEdit}
      notice={onShared ? <SharedAccountNotice channel="sms" /> : null}
      schema={smsSchema}
      schoolId={schoolId}
      action={(input) => saveSms(schoolId, input)}
      footer={
        <MessageTester
          schoolId={schoolId}
          channel="sms"
          configured={Boolean(integration) || onShared}
          canEdit={canEdit}
        />
      }
      defaults={{
        provider: integration?.provider ?? 'springedge',
        is_enabled: integration?.is_enabled ?? false,
        sender_id: str(integration, 'sender_id'),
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
              disabled={!canEdit}
              required
            />
            {/*
              Read-only, for the same reason the email sender is: one gateway
              account serves every school, so the API key is the operator's and
              the header is the school's. It is set on Settings → School profile.
            */}
            <SenderIdNotice schoolMail={schoolMail} />
            <TextField
              control={form.control}
              name="route"
              label="Route"
              placeholder="4 (transactional)"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_entity_id"
              label="DLT entity ID"
              description="Required by Indian operators for transactional SMS."
              disabled={!canEdit}
            />
            {form.watch('provider') === 'kaleyra' && (
              <TextField
                control={form.control}
                name="sid"
                label="Account SID"
                placeholder="ABCD1234"
                description="Found in your Kaleyra console. It is the {sid} in every API address."
                disabled={!canEdit}
                required
              />
            )}
            {/*
              Spring Edge's send call carries no template id — it matches the
              registration against the sender ID and the body on its own portal.
              Rendering these for it would offer three fields that change
              nothing, which is worse than offering none.
            */}
            {form.watch('provider') !== 'springedge' && (
              <>
            <TextField
              control={form.control}
              name="dlt_templates.fee_dues"
              label="DLT template ID — fee reminder"
              description="The id DLT returns for the second template printed below."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_templates.parent_login"
              label="DLT template ID — parent portal login"
              description="The id DLT returns for the third template printed below."
              disabled={!canEdit}
            />
            {/*
              A reset is its own registration. It shares no fixed words with the
              login message, so one id cannot cover both — and sending under the
              wrong one is accepted by the gateway, dropped by the carrier, and
              logged as `sent`.
            */}
            <TextField
              control={form.control}
              name="dlt_templates.parent_password_reset"
              label="DLT template ID — parent password reset"
              description="A different registration from the login message. Leave blank until DLT returns it."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_templates.staff_login"
              label="DLT template ID — staff login"
              description="Staff cannot use the parent registration: “Dear Parent” is a fixed word the carrier matches on."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_templates.staff_password_reset"
              label="DLT template ID — staff password reset"
              disabled={!canEdit}
            />
            {/*
              Two templates, not one. The carrier matches on the fixed words,
              and a body carrying marks shares none of its shape with one that
              only says the result is out — so they are two registrations and
              the publish screen sends under whichever it used.
            */}
            <TextField
              control={form.control}
              name="dlt_templates.exam_result_published"
              label="DLT template ID — exam result published"
              description="For the plain “your result is out” message."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_templates.exam_result_marks"
              label="DLT template ID — exam result with marks"
              description="For the version that carries the marks. This is a separate registration."
              disabled={!canEdit}
            />
            {/*
              The messages sent to somebody who is NOT signed in, and the only
              ones whose absence locks people out rather than inconveniencing
              them. One per portal, because that is how the approved text is
              split; sign-in and Forgot password codes share it.
            */}
            <TextField
              control={form.control}
              name="dlt_templates.staff_login_otp"
              label="DLT template ID — staff portal OTP"
              description="For the 6-digit code a member of staff gets to sign in or reset a password. Register the OTP templates first: they are the only messages a locked-out user can receive."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="dlt_templates.parent_login_otp"
              label="DLT template ID — parent portal OTP"
              description="The same code, for a parent. A separate registration: the portal's name is fixed text."
              disabled={!canEdit}
            />
              </>
            )}
            <TextField
              control={form.control}
              name="api_key"
              label="API key"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('api_key') ? '••••••••' : ''}
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="auth_token"
              label="Auth token"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('auth_token') ? '••••••••' : ''}
              description="Twilio and Kaleyra only."
              disabled={!canEdit}
            />
          </FieldGroup>

          {form.watch('provider') === 'springedge' && (
            <div className="rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
              <p className="font-medium">Spring Edge needs two things</p>
              <p className="mt-1 text-muted-foreground">
                The sender ID above and the API key below are all that is used — nothing else
                on this screen. Spring Edge holds your DLT templates against
                the sender ID on its own portal and matches them by message
                text, so there are no template IDs to paste here.
              </p>
              <p className="mt-3 text-muted-foreground">
                A body that matches none of the templates approved for the sender ID is
                refused with <span className="font-medium">Invalid Template Match</span> and
                shows as failed in the delivery log. Register the exact text of each message
                you mean to send first.
              </p>
            </div>
          )}

          {form.watch('provider') === 'kaleyra' && (
            <div className="rounded-lg border border-info/30 bg-info/5 p-4 text-sm">
              <p className="font-medium">Register this exact text on the DLT portal</p>
              <p className="mt-1 text-muted-foreground">
                Indian operators refuse a transactional SMS whose body does not match a
                registered template, character for character outside the variables. Paste
                this in, and put the id it gives back in the field above.
              </p>
              <p className="mt-3 text-xs font-medium">Fee reminder</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {DUES_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the amount outstanding, the student’s name, and the date
                the figure was taken.
              </p>

              <p className="mt-3 text-xs font-medium">Parent portal login</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {PARENT_LOGIN_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the school code, the username and the password. Sent by
                Settings → Parents when logins are created.
              </p>

              <p className="mt-3 text-xs font-medium">Parent password reset</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {PARENT_RESET_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the school code, the username and the NEW password. Sent by
                Settings → Parents → Reset password. Register it separately: a carrier matches
                the fixed words, and this message shares none with the one above.
              </p>

              <p className="mt-3 text-xs font-medium">Staff login</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {STAFF_LOGIN_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the staff member’s name, the school code, the username and
                the password. Sent by Settings → User accounts when logins are created.
              </p>

              <p className="mt-3 text-xs font-medium">Staff password reset</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {STAFF_RESET_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the name, the school code, the username and the NEW password.
                A fourth registration — each of these four messages shares its fixed words with
                none of the others.
              </p>

              <p className="mt-3 text-xs font-medium">Staff portal OTP</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {STAFF_OTP_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the greeting (“Staff,”), the 6-digit code and the school’s
                name. Sent for both sign-in and Forgot password codes. These two are the only
                messages that go to somebody who is not signed in, so register them first.
              </p>

              <p className="mt-3 text-xs font-medium">Parent portal OTP</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {PARENT_OTP_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the greeting (“Parent,”), the 6-digit code and the school’s
                name. “60 minutes” is fixed text, and the code lasts exactly that long.
              </p>

              <p className="mt-3 text-xs font-medium">Exam result published</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {RESULT_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the exam name, the student’s name and the school’s name.
              </p>

              <p className="mt-3 text-xs font-medium">Exam result with marks</p>
              <pre className="mt-1 overflow-x-auto rounded-md border border-border bg-card p-3 font-mono text-xs whitespace-pre-wrap">
                {RESULT_MARKS_SMS_DLT_TEMPLATE}
              </pre>
              <p className="mt-1 text-xs text-muted-foreground">
                Variables in order: the student’s name, the marks, the total, the percentage,
                the grade, the result and the exam name, then the school’s
                name. A DLT variable is capped at thirty characters. So a
                school whose name is longer than that will have these two
                refused — shorten it on the school profile before registering.
              </p>
            </div>
          )}
          <SwitchField
            control={form.control}
            name="is_enabled"
            label="Send SMS through this gateway"
            disabled={!canEdit}
          />
        </>
      )}
    </IntegrationPanel>
  );
}

function PaymentPanel({
  schoolId,
  integration,
  canEdit,
  webhookUrl,
}: {
  schoolId: string;
  integration: IntegrationView | null;
  canEdit: boolean;
  webhookUrl: string | null;
}) {
  return (
    <IntegrationPanel
      kind="payment"
      title="Payment gateway"
      description="Online fee collection. Parents are taken to the gateway's hosted checkout."
      integration={integration}
      canEdit={canEdit}
      schema={paymentSchema}
      schoolId={schoolId}
      action={(input) => savePayment(schoolId, input)}
      defaults={{
        provider: integration?.provider ?? 'razorpay',
        is_enabled: integration?.is_enabled ?? false,
        mode: (str(integration, 'mode', 'test') as 'test' | 'live') ?? 'test',
        key_id: str(integration, 'key_id'),
        display_name: str(integration, 'display_name'),
        key_secret: '',
        webhook_secret: '',
      }}
    >
      {(form) => (
        <>
          <FieldGroup columns={2}>
            <SelectField
              control={form.control}
              name="provider"
              label="Provider"
              options={PAYMENT_PROVIDERS}
              disabled={!canEdit}
              required
            />
            <SelectField
              control={form.control}
              name="mode"
              label="Mode"
              options={[
                { value: 'test', label: 'Test — no real money moves' },
                { value: 'live', label: 'Live — parents are charged' },
              ]}
              disabled={!canEdit}
              required
            />
            <TextField
              control={form.control}
              name="key_id"
              label="Key ID"
              autoComplete="off"
              disabled={!canEdit}
              required
            />
            <TextField
              control={form.control}
              name="display_name"
              label="Checkout name"
              placeholder="Greenwood High School"
              description="Shown to parents on the payment page."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="key_secret"
              label="Key secret"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('key_secret') ? '••••••••' : ''}
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="webhook_secret"
              label="Webhook secret"
              type="password"
              autoComplete="off"
              placeholder={integration?.secretsSet.includes('webhook_secret') ? '••••••••' : ''}
              description="Used to verify that a payment callback really came from the gateway."
              disabled={!canEdit}
            />
          </FieldGroup>
          <SwitchField
            control={form.control}
            name="is_enabled"
            label="Accept online fee payments"
            description="Switch to Live mode before announcing this to parents."
            disabled={!canEdit}
          />

          {webhookUrl && <WebhookAddress url={webhookUrl} />}
        </>
      )}
    </IntegrationPanel>
  );
}

function WhatsappPanel({
  schoolId,
  integration,
  canEdit,
  onShared,
}: {
  schoolId: string;
  integration: IntegrationView | null;
  canEdit: boolean;
  onShared: boolean;
}) {
  return (
    <IntegrationPanel
      kind="whatsapp"
      title="WhatsApp"
      description={
        onShared
          ? 'Sending on the platform’s WhatsApp account. Set one up here only if this school needs its own number.'
          : 'Template messages to parents. Templates must be approved by the provider first.'
      }
      integration={integration}
      canEdit={canEdit}
      notice={onShared ? <SharedAccountNotice channel="whatsapp" /> : null}
      schema={whatsappSchema}
      schoolId={schoolId}
      action={(input) => saveWhatsapp(schoolId, input)}
      footer={
        <MessageTester
          schoolId={schoolId}
          channel="whatsapp"
          configured={Boolean(integration) || onShared}
          canEdit={canEdit}
        />
      }
      defaults={{
        provider: integration?.provider ?? 'meta',
        is_enabled: integration?.is_enabled ?? false,
        phone_number_id: str(integration, 'phone_number_id'),
        waba_id: str(integration, 'waba_id'),
        // Registered here as well as rendered: a field absent from the defaults
        // is one react-hook-form never tracks, so it submits as undefined and
        // the typing quietly disappears.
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
              disabled={!canEdit}
              required
            />
            <TextField
              control={form.control}
              name="phone_number_id"
              label="Phone number ID"
              autoComplete="off"
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="template_name"
              label="Approved template name"
              placeholder="school_notice"
              description="Meta refuses a broadcast without one. Outside a 24-hour window, only an approved template is delivered."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="template_language"
              label="Template language"
              placeholder="en"
              description="The language code the template was approved under."
              disabled={!canEdit}
            />
            <TextField
              control={form.control}
              name="waba_id"
              label="Business account ID"
              autoComplete="off"
              disabled={!canEdit}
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
              disabled={!canEdit}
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
                disabled={!canEdit}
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
                disabled={!canEdit}
              />
            )}
          </FieldGroup>
          <SwitchField
            control={form.control}
            name="is_enabled"
            label="Send WhatsApp messages"
            disabled={!canEdit}
          />
        </>
      )}
    </IntegrationPanel>
  );
}

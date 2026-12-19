'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CreditCard,
  KeyRound,
  Loader2,
  Mail,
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
  saveSmtp,
  testSmtp,
  type IntegrationView,
} from '@/features/platform/integrations/actions';
import {
  PAYMENT_PROVIDERS,
  SMTP_PROVIDERS,
  SMTP_PROVIDER_DEFAULTS,
  paymentSchema,
  smtpSchema,
} from '@/features/integrations/schema';
import { WebhookAddress } from '@/features/integrations/webhook-address';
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
  payment: IntegrationView | null;
  canEdit: boolean;
  /** Where the gateway must call. Null only if the host header is missing. */
  webhookUrl: string | null;
  /**
   * Who this school's mail comes from, as it states on its own profile.
   *
   * The email panel SHOWS it and does not ask for it — the server is shared,
   * the sender is not. See `TenantIntegrations.schoolMail`.
   */
  schoolMail: SchoolIdentity;
}

/** The per-school half of "who is this message from". */
interface SchoolIdentity {
  email: string | null;
  name: string;
}

export function IntegrationsWorkspace({
  schoolId,
  smtp,
  payment,
  canEdit,
  webhookUrl,
  schoolMail,
}: WorkspaceProps) {
  return (
    <Tabs defaultValue="smtp" className="space-y-6">
      <TabsList className="flex-wrap">
        <TabsTrigger value="smtp">
          <Mail className="size-4" aria-hidden />
          Email
          <StatusDot integration={smtp} />
        </TabsTrigger>
        <TabsTrigger value="payment">
          <CreditCard className="size-4" aria-hidden />
          Payments
          <StatusDot integration={payment} />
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
      <TabsContent value="payment">
        <PaymentPanel schoolId={schoolId} integration={payment} canEdit={canEdit} webhookUrl={webhookUrl} />
      </TabsContent>
    </Tabs>
  );
}

function StatusDot({ integration }: { integration: IntegrationView | null }) {
  if (!integration) return null;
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

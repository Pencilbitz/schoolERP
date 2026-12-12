'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  MoveRight,
  Send,
  Trash2,
  TriangleAlert,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FieldGroup, SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import {
  deleteSharedIntegration,
  saveSharedEmail,
  type IntegrationView,
  type SharedIntegrations,
} from '@/features/platform/integrations/actions';
import {
  forgetMailIdentity,
  moveSchoolsToSharedMail,
  refreshMailIdentity,
  registerMailIdentity,
  testSharedMail,
  type MailEstate,
} from '@/features/platform/integrations/ses-actions';
import {
  RESEND_PROVIDER,
  SES_API_PROVIDER,
  SMTP_PROVIDERS,
  smtpSchema,
} from '@/features/integrations/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDateTime, formatNumber, formatRelative } from '@/lib/format';

/**
 * The account every school's mail leaves on — 0412.
 *
 * ── What this screen replaces ──────────────────────────────────────────────
 * Nothing. There has never been one. `platform_integrations` has accepted a
 * mail row since 0309 and the tabs beside this one were built for SMS and
 * WhatsApp only, so the only home a school's mail credentials ever had was a
 * row of its own — which meant one Gmail app password copied into every tenant,
 * a 500-a-day ceiling shared across all of them, and no place in this product
 * where either fact was visible.
 *
 * ── The three things it has to show ────────────────────────────────────────
 * 1. The credentials, like the tabs beside it.
 * 2. The QUOTA. This is the new one, and it is the reason the screen exists:
 *    Gmail's cap could not be queried, so the failure it caused arrived as
 *    silence. SES publishes what it will let through today and how much of it
 *    is already spent, and that number belongs in front of whoever is about to
 *    onboard school number nine.
 * 3. Which schools can actually send AS themselves. A verified domain is the
 *    difference between a fee reminder from the school and one from a stranger,
 *    and it is DNS work somebody outside this building has to do — so it needs
 *    a list, a status and the records to hand over.
 */
export function SharedMailPanel({
  integration,
  reach,
  estate,
  schools,
}: {
  integration: IntegrationView | null;
  reach: SharedIntegrations['reach'];
  estate: MailEstate | null;
  schools: { id: string; name: string; email: string | null }[];
}) {
  return (
    <div className="space-y-6">
      <MailAccountCard integration={integration} reach={reach} estate={estate} />
      {integration?.provider === SES_API_PROVIDER && (
        <>
          <IdentitiesCard estate={estate} schools={schools} />
          <TestCard schools={schools} />
          <CutoverCard reach={reach} integration={integration} />
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The credentials, and the ceiling                                           */
/* -------------------------------------------------------------------------- */

function str(view: IntegrationView | null, key: string, fallback = ''): string {
  const value = view?.config?.[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

function MailAccountCard({
  integration,
  reach,
  estate,
}: {
  integration: IntegrationView | null;
  reach: SharedIntegrations['reach'];
  estate: MailEstate | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm({
    resolver: zodResolver(smtpSchema),
    values: {
      provider: integration?.provider ?? SES_API_PROVIDER,
      is_enabled: integration?.is_enabled ?? false,
      region: str(integration, 'region', 'ap-south-1'),
      mail_domain: str(integration, 'mail_domain'),
      access_key_id: str(integration, 'access_key_id'),
      configuration_set: str(integration, 'configuration_set'),
      host: str(integration, 'host'),
      port: Number(str(integration, 'port', '587')),
      secure: integration?.config?.secure === true,
      username: str(integration, 'username'),
      sid: str(integration, 'sid'),
      from_name: str(integration, 'from_name'),
      from_email: str(integration, 'from_email'),
      password: '',
      api_key: '',
      secret_access_key: '',
    },
  });

  const provider = form.watch('provider');
  const isSes = provider === SES_API_PROVIDER;
  const isResend = provider === RESEND_PROVIDER;
  /*
    Kaleyra is an HTTP API, not a mail server.

    Without this the provider fell into the SMTP branch below and was asked for
    a host, a port and a password it does not have — while `smtpSchema` refused
    to save without a `sid` that had no input anywhere on the form. Picking
    "Kaleyra (API)" here produced an unsavable screen whose error named a field
    the screen did not render. The tenant panel had these fields from the start;
    this one never did.
  */
  const isKaleyra = provider === 'kaleyra';

  function onSubmit(values: Record<string, unknown>) {
    startTransition(async () => {
      const result = await saveSharedEmail(values);
      if (handleActionResult(form, result, { successMessage: 'Shared mail account saved.' })) {
        router.refresh();
      }
    });
  }

  function onDelete() {
    startTransition(async () => {
      if (toastResult(await deleteSharedIntegration('smtp'), 'Shared mail account removed.')) {
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle>Mail account</CardTitle>
            <CardDescription>
              One account for every school. Each school&apos;s mail goes out under its own sender
              address, stated on its own profile.
            </CardDescription>
          </div>
          <Badge variant={integration?.is_enabled ? 'default' : 'outline'}>
            {integration ? (integration.is_enabled ? 'Enabled' : 'Off') : 'Not set up'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {integration?.last_error && (
          <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
            Last attempt failed: {integration.last_error}
          </p>
        )}

        {estate?.accountError && (
          <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
            AWS did not answer: {estate.accountError}
          </p>
        )}

        <Quota estate={estate} />

        <ReputationStrip estate={estate} />

        {/*
          The reach sentence the other tabs show, with the mail-specific number
          that matters more. `ownMail` is how many schools would NOT notice if
          this account were switched on — which is currently all of them.
        */}
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">
            {reach.total - reach.ownMail} of {reach.total} school
            {reach.total === 1 ? '' : 's'}
          </span>{' '}
          send on this account.
          {reach.ownMail > 0 && (
            <>
              {' '}
              The other {reach.ownMail} still {reach.ownMail === 1 ? 'holds' : 'hold'} a copy of
              its own mail credentials and {reach.ownMail === 1 ? 'is' : 'are'} untouched by
              anything on this card.
            </>
          )}
        </p>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
            <FieldGroup columns={2}>
              <SelectField
                control={form.control}
                name="provider"
                label="Provider"
                options={SMTP_PROVIDERS}
                required
              />
              <SwitchField
                control={form.control}
                name="is_enabled"
                label="Enabled"
                description="Off means every school without its own account sends nothing."
              />

              {isResend ? (
                <>
                  <TextField
                    control={form.control}
                    name="api_key"
                    label="API key"
                    type="password"
                    autoComplete="off"
                    placeholder={integration?.secretsSet.includes('api_key') ? '••••••••' : ''}
                    description="The re_ key from Resend, under API Keys. It needs send permission. A read-only key saves without any error but then refuses every message."
                  />
                  <TextField
                    control={form.control}
                    name="mail_domain"
                    label="Platform sending domain"
                    placeholder="mail.example.com"
                    description="This must be a domain you own and have verified in Resend. A school without its own verified domain sends as code@this-domain, and replies go to its office address. A gmail.com or yahoo.com address cannot be used here — no provider is allowed to send as one."
                    required
                  />
                </>
              ) : isKaleyra ? (
                <>
                  <TextField
                    control={form.control}
                    name="sid"
                    label="Account SID"
                    placeholder="ABCD1234"
                    description="Found in your Kaleyra console. It is the {sid} in every API address."
                    required
                  />
                  <TextField
                    control={form.control}
                    name="api_key"
                    label="API key"
                    type="password"
                    autoComplete="new-password"
                    placeholder={integration?.secretsSet.includes('api_key') ? '••••••••' : ''}
                    description="Leave blank to keep the stored key."
                  />
                </>
              ) : isSes ? (
                <>
                  <TextField
                    control={form.control}
                    name="region"
                    label="Region"
                    placeholder="ap-south-1"
                    description="An identity verified in one region is unknown in every other. This is the commonest SES surprise."
                    required
                  />
                  <TextField
                    control={form.control}
                    name="access_key_id"
                    label="Access key ID"
                    placeholder="AKIA…"
                    description="An IAM user with ses:SendEmail and ses:GetEmailIdentity. Not your root key."
                    required
                  />
                  <TextField
                    control={form.control}
                    name="secret_access_key"
                    label="Secret access key"
                    type="password"
                    autoComplete="off"
                    placeholder={
                      integration?.secretsSet.includes('secret_access_key') ? '••••••••' : ''
                    }
                  />
                  <TextField
                    control={form.control}
                    name="mail_domain"
                    label="Platform sending domain"
                    placeholder="mail.example.com"
                    description="Schools without a verified domain of their own send as code@this-domain, with replies going to their office address."
                    required
                  />
                  <TextField
                    control={form.control}
                    name="configuration_set"
                    label="Settings saved"
                    description="Optional. SES reports bounces and complaints against it. Safe to set before anything reads them."
                  />
                </>
              ) : (
                <>
                  <TextField control={form.control} name="host" label="SMTP host" required />
                  <TextField
                    control={form.control}
                    name="port"
                    label="Port"
                    type="number"
                    required
                  />
                  <TextField control={form.control} name="username" label="Username" />
                  <TextField
                    control={form.control}
                    name="password"
                    label="Password"
                    type="password"
                    autoComplete="off"
                    placeholder={integration?.secretsSet.includes('password') ? '••••••••' : ''}
                  />
                  <SwitchField
                    control={form.control}
                    name="secure"
                    label="Implicit TLS"
                    description="True for port 465. Port 587 starts plain and upgrades."
                  />
                </>
              )}
            </FieldGroup>

            {integration && integration.secretsSet.length > 0 && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <KeyRound className="size-4 shrink-0" aria-hidden />
                Stored: {integration.secretsSet.join(', ')}. Leave blank to keep unchanged.
              </p>
            )}

            <div className="flex flex-wrap justify-end gap-2">
              {integration && (
                <ConfirmDialog
                  title="Remove the shared mail account?"
                  description={`The stored credentials are deleted. All ${
                    reach.total - reach.ownMail
                  } school${
                    reach.total - reach.ownMail === 1 ? '' : 's'
                  } without a mail account of their own stop sending email immediately.`}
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

/**
 * The ceiling, and how much of it today has already spent.
 *
 * ── Why this is the most important thing on the screen ─────────────────────
 * The account this replaces relayed 500 messages a day and refused the 501st,
 * for every school at once, with no way to ask how many were left. The failure
 * therefore arrived as silence: the send reported success, the parent got
 * nothing, and the first anybody knew was a phone call. This is that number,
 * made askable.
 *
 * Sandbox is called out separately and loudly because it is a different and
 * much lower ceiling — 200 a day, and only to addresses that have themselves
 * been verified — and an account that looks configured while sandboxed is the
 * exact state in which a launch goes quiet.
 */
function Quota({ estate }: { estate: MailEstate | null }) {
  if (!estate?.account) return null;
  const { account } = estate;

  const used = account.max24Hour > 0 ? account.sentLast24Hours / account.max24Hour : 0;
  const tone =
    used >= 0.9 ? 'destructive' : used >= 0.7 ? 'warning' : ('success' as const);

  return (
    <div className="space-y-3">
      {!account.productionAccess && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            This account is still in the SES <strong>sandbox</strong>: 200 messages a day, and
            only to addresses that have themselves been verified in AWS. Request production
            access before onboarding a school, or its parents receive nothing and the log says
            the message was refused.
          </span>
        </p>
      )}

      {account.enforcementStatus && account.enforcementStatus !== 'HEALTHY' && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            AWS has placed this account under <strong>{account.enforcementStatus}</strong>,
            which happens when bounces or complaints rise. Sending is restricted or stopped
            until it is resolved in the SES console.
          </span>
        </p>
      )}

      <div className="rounded-lg border p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium">Today&apos;s allowance</p>
          <p className="text-sm text-muted-foreground">
            {formatNumber(account.sentLast24Hours)} of {formatNumber(account.max24Hour)} sent in
            the last 24 hours · {account.maxSendRate}/second
          </p>
        </div>
        <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={
              'h-full rounded-full ' +
              (tone === 'destructive'
                ? 'bg-destructive'
                : tone === 'warning'
                  ? 'bg-warning'
                  : 'bg-success')
            }
            style={{ width: `${Math.min(100, Math.round(used * 100))}%` }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The other ceiling — the one that is not a number of messages.
 *
 * ── Why this is beside the quota and not only on the monitoring page ───────
 * They are the same kind of fact: two limits, either of which stops this
 * account sending for every school at once. The quota is the one everybody
 * expects; the bounce rate is the one that actually ends accounts, because it
 * arrives without warning and is measured over sending that already happened.
 * An operator looking at "1,200 of 50,000 sent today" and concluding there is
 * headroom is exactly the reader this strip is for.
 *
 * The per-school breakdown deliberately lives elsewhere. This answers "is the
 * ACCOUNT in trouble"; /master/monitoring → Delivery answers "whose data is
 * dirty", which is a different person's job.
 */
function ReputationStrip({ estate }: { estate: MailEstate | null }) {
  if (!estate) return null;
  const { totals, atRisk } = estate.reputation;

  const bounce = totals.bounceRate;
  const complaint = totals.complaintRate;

  const tone = (rate: number | null, warn: number, review: number) =>
    rate === null
      ? 'text-muted-foreground'
      : rate >= review
        ? 'text-destructive font-medium'
        : rate >= warn
          ? 'text-warning font-medium'
          : 'text-success font-medium';

  return (
    <div className="space-y-3">
      {atRisk && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
        >
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>This account is in AWS&apos;s review territory.</strong> Stop bulk sending
            and clean the address lists. Every further send makes the rolling rate worse, and a
            suspension takes every school down together.
          </span>
        </p>
      )}

      <div className="rounded-lg border p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm font-medium">Reputation — last 7 days</p>
          <Link
            href="/master/monitoring?tab=delivery"
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            Per school →
          </Link>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4 2xl:grid-fill-4">
          <div>
            <dt className="text-xs text-muted-foreground">Bounce rate</dt>
            <dd className={tone(bounce, 0.02, 0.05)}>
              {bounce === null ? '—' : `${(bounce * 100).toFixed(2)}%`}
            </dd>
            <dd className="text-xs text-muted-foreground">AWS reviews above 5%</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Complaint rate</dt>
            <dd className={tone(complaint, 0.0005, 0.001)}>
              {complaint === null ? '—' : `${(complaint * 100).toFixed(3)}%`}
            </dd>
            <dd className="text-xs text-muted-foreground">AWS reviews above 0.1%</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Sent</dt>
            <dd className="tabular-nums">{formatNumber(totals.sent)}</dd>
            <dd className="text-xs text-muted-foreground">
              {formatNumber(totals.hardBounce)} hard bounced
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Suppressed</dt>
            <dd className="tabular-nums">{formatNumber(totals.suppressed)}</dd>
            <dd className="text-xs text-muted-foreground">never written to again</dd>
          </div>
        </dl>

        {totals.sent === 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            Nothing has been sent through SES yet, so there is no rate to show. A dash here is
            not a clean bill of health — and if bounces never appear once sending starts, the
            SNS topic is not pointed at{' '}
            <code className="rounded bg-muted px-1 py-0.5">/api/messaging/ses-events</code>.
          </p>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Sending domains                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Which schools can send as themselves, and what the rest are waiting on.
 *
 * The platform's own domain is the row with no school against it, and it is the
 * one that has to be green before anything else works: every school without DNS
 * of its own falls back to it. A school's own domain overtakes it silently the
 * moment SES confirms the records, which is why the Check button matters — the
 * answer changes outside this application and nothing here is told.
 */
function IdentitiesCard({
  estate,
  schools,
}: {
  estate: MailEstate | null;
  schools: { id: string; name: string; email: string | null }[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [domain, setDomain] = useState('');
  const [owner, setOwner] = useState<string>('platform');

  const identities = estate?.identities ?? [];
  const platformRow = identities.find((row) => row.schoolId === null) ?? null;

  function onRegister() {
    startTransition(async () => {
      const result = await registerMailIdentity(owner === 'platform' ? null : owner, domain);
      if (toastResult(result, `${domain} registered with SES.`)) {
        setDomain('');
        router.refresh();
      }
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Sending domains</CardTitle>
        <CardDescription>
          SES delivers only from a domain it has verified. Register one, publish the three CNAME
          records it hands back, and press Check until it goes green.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {!platformRow && (
          <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              The platform&apos;s own domain is not registered yet. Until it is verified, only a
              school that has verified a domain of its own can send anything at all.
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-end gap-3">
          <div className="grow space-y-1.5">
            <Label htmlFor="mail-domain">Domain</Label>
            <Input
              id="mail-domain"
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="mail.example.com"
              autoComplete="off"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mail-owner">Belongs to</Label>
            <select
              id="mail-owner"
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={owner}
              onChange={(event) => setOwner(event.target.value)}
            >
              <option value="platform">The platform (every school falls back to it)</option>
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={onRegister} disabled={pending || domain.trim() === ''}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Register
          </Button>
        </div>

        {identities.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            No domain has been registered with SES yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="px-4 py-2 font-medium">Domain</th>
                  <th scope="col" className="px-4 py-2 font-medium">Belongs to</th>
                  <th scope="col" className="px-4 py-2 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2 font-medium">Records to publish</th>
                  <th scope="col" className="px-4 py-2" />
                </tr>
              </thead>
              <tbody>
                {identities.map((row) => (
                  <IdentityRow key={row.id} row={row} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function IdentityRow({ row }: { row: MailEstate['identities'][number] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <tr className="border-b align-top last:border-0">
      <td className="px-4 py-2 font-mono text-xs">{row.identity}</td>
      <td className="px-4 py-2">
        {row.schoolName ?? <span className="text-muted-foreground">The platform</span>}
      </td>
      <td className="px-4 py-2">
        {row.verified ? (
          <span className="inline-flex items-center gap-1.5 text-success">
            <CheckCircle2 className="size-4" aria-hidden />
            Verified
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Clock className="size-4" aria-hidden />
            {row.dkimStatus ?? 'Pending'}
          </span>
        )}
        {/*
          The timestamp is not decoration. `verified` is SES's answer CACHED,
          and a green tick with no date beside it is a claim this screen cannot
          make — the domain could have been removed at AWS an hour ago.
        */}
        {row.lastCheckedAt && (
          <div
            className="mt-0.5 text-xs text-muted-foreground"
            title={formatDateTime(row.lastCheckedAt)}
          >
            checked {formatRelative(row.lastCheckedAt)}
          </div>
        )}
        {row.lastError && (
          <div className="mt-0.5 text-xs text-destructive">{row.lastError}</div>
        )}
      </td>
      <td className="px-4 py-2">
        {row.dkimTokens.length === 0 ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <ul className="space-y-0.5 font-mono text-[0.6875rem] leading-relaxed">
            {row.dkimTokens.map((token) => (
              <li key={token} className="break-all">
                {token}._domainkey → {token}.dkim.amazonses.com
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-2 text-right">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              if (toastResult(await refreshMailIdentity(row.id), 'Checked with SES.')) {
                router.refresh();
              }
            })
          }
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Check
        </Button>
        <ConfirmDialog
          title={`Forget ${row.identity}?`}
          description={
            row.schoolName
              ? `${row.schoolName} drops back to the platform's sending domain on its next message. The domain stays verified at AWS.`
              : 'Every school without a domain of its own stops being able to send. The domain stays verified at AWS.'
          }
          confirmLabel="Forget"
          onConfirm={() =>
            startTransition(async () => {
              if (toastResult(await forgetMailIdentity(row.id), 'Removed.')) router.refresh();
            })
          }
          trigger={
            <Button type="button" size="sm" variant="ghost" className="ml-1" disabled={pending}>
              <Trash2 className="size-4" aria-hidden />
              <span className="sr-only">Forget {row.identity}</span>
            </Button>
          }
        />
      </td>
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* One real message                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Proving the last mile, which is the one that breaks.
 *
 * An SES key that authenticates is not an SES account that can send for a given
 * school: the identity behind that school's From address has to be verified
 * too, and it is refused at the envelope if it is not. So the test names a
 * SCHOOL, resolves its sender exactly as a fee reminder would, and reports the
 * address it went out as — because "which address did it use" is the question,
 * and a green tick that does not answer it proves nothing worth knowing.
 */
function TestCard({ schools }: { schools: { id: string; name: string; email: string | null }[] }) {
  const [pending, startTransition] = useTransition();
  const [schoolId, setSchoolId] = useState(schools[0]?.id ?? '');
  const [to, setTo] = useState('');
  const [result, setResult] = useState<{ sentAs: string; replyTo: string | null } | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Send a test</CardTitle>
        <CardDescription>
          One real message down the whole path, as a named school would send it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="test-school">As</Label>
            <select
              id="test-school"
              className="h-9 rounded-md border bg-background px-3 text-sm"
              value={schoolId}
              onChange={(event) => setSchoolId(event.target.value)}
            >
              {schools.map((school) => (
                <option key={school.id} value={school.id}>
                  {school.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grow space-y-1.5">
            <Label htmlFor="test-to">To</Label>
            <Input
              id="test-to"
              type="email"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              placeholder="you@example.com"
              autoComplete="off"
            />
          </div>
          <Button
            type="button"
            disabled={pending || !schoolId || to.trim() === ''}
            onClick={() =>
              startTransition(async () => {
                const outcome = await testSharedMail(schoolId, to);
                if (toastResult(outcome, 'Test message accepted by SES.') && outcome.ok) {
                  setResult({ sentAs: outcome.data.sentAs, replyTo: outcome.data.replyTo });
                }
              })
            }
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            Send test
          </Button>
        </div>

        {result && (
          <p className="rounded-md border border-success/40 bg-success-subtle px-3 py-2 text-sm">
            Sent as <span className="font-mono">{result.sentAs}</span>
            {result.replyTo ? (
              <>
                {' '}
                with replies going to <span className="font-mono">{result.replyTo}</span> — this
                school has no verified domain of its own, so it is using the platform&apos;s.
              </>
            ) : (
              <> — this school&apos;s own domain is verified, so nothing was rewritten.</>
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* The cutover                                                                */
/* -------------------------------------------------------------------------- */

/**
 * The button that actually ends the shared Gmail account.
 *
 * Deliberately last on the screen and deliberately behind a confirmation that
 * names every school: it deletes per-school credentials that nobody has written
 * down, and it is an outage if the account above is not working. The action
 * refuses outright unless that account is both enabled and verified — this card
 * says so rather than letting the button look broken.
 */
function CutoverCard({
  reach,
  integration,
}: {
  reach: SharedIntegrations['reach'];
  integration: IntegrationView | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  if (reach.ownMail === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Per-school mail accounts</CardTitle>
          <CardDescription>
            Every school sends on the shared account. Nothing left to move.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const ready = Boolean(integration?.is_enabled && integration?.is_verified);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Move schools onto this account</CardTitle>
        <CardDescription>
          {reach.ownMail} school{reach.ownMail === 1 ? '' : 's'} still{' '}
          {reach.ownMail === 1 ? 'holds' : 'hold'} mail credentials of{' '}
          {reach.ownMail === 1 ? 'its' : 'their'} own — on this deployment that is a copy of one
          Gmail app password, with a 500-a-day ceiling shared between all of them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Each school keeps the sender address stated on its own profile. Only the account
          behind it changes. The old credentials are deleted and are not recoverable from here.
        </p>

        {!ready && (
          <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {integration?.is_enabled
                ? 'Send a test above first. Moving every school onto an account that has never delivered a message is how a whole platform goes quiet at once.'
                : 'Switch the account on first. Schools moved onto an account that is off stop sending immediately.'}
            </span>
          </p>
        )}

        <ConfirmDialog
          title={`Move ${reach.ownMail} school${reach.ownMail === 1 ? '' : 's'} onto the shared account?`}
          description={`Their own mail credentials are deleted. Every one of them starts sending through this account on its next message, as the address on its own profile. This cannot be undone from this screen.`}
          confirmLabel="Move them"
          onConfirm={() =>
            startTransition(async () => {
              const outcome = await moveSchoolsToSharedMail();
              if (toastResult(outcome, 'Schools moved onto the shared account.')) {
                router.refresh();
              }
            })
          }
          trigger={
            <Button type="button" disabled={pending || !ready}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <MoveRight className="size-4" aria-hidden />
              )}
              Move {reach.ownMail} school{reach.ownMail === 1 ? '' : 's'}
            </Button>
          }
        />
      </CardContent>
    </Card>
  );
}

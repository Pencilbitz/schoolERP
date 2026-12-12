'use client';

import {
  CheckCircle2,
  Clock,
  Copy,
  Loader2,
  Mail,
  RefreshCw,
  Trash2,
  TriangleAlert,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { parseIdentity } from '@/features/integrations/identity';
import {
  refreshSchoolSender,
  registerSchoolSender,
  removeSchoolSender,
  type SchoolSenderView,
} from '@/features/integrations/sender-actions';

/**
 * The school's own sending address, and whatever is standing between it and
 * being able to mail a parent.
 *
 * ── Why the screen is a ladder and not a form ──────────────────────────────
 * There are only three states and they are strictly ordered: nothing
 * registered, registered but not confirmed by Amazon, confirmed. Each one has
 * exactly one next action, and the failure people hit is doing them out of
 * order — pressing Check before opening the email, or waiting for a screen to
 * update itself when the confirmation happens at Amazon and nothing tells us.
 *
 * So the card says which rung the school is on and offers only that rung's
 * button. Everything else is explanation.
 */
export function MailSenderWorkspace({
  initial,
  loadError,
  schoolName,
  canEdit,
}: {
  initial: SchoolSenderView | null;
  loadError: string | null;
  schoolName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [view, setView] = useState<SchoolSenderView | null>(initial);
  const [draft, setDraft] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (loadError) {
    return (
      <Card>
        <CardContent className="py-8 text-sm text-muted-foreground">{loadError}</CardContent>
      </Card>
    );
  }
  if (!view) return null;

  // Parsed as they type, so "that is not a domain" and the Yahoo refusal arrive
  // before a round trip rather than after one.
  const parsed = draft.trim() === '' ? null : parseIdentity(draft);

  function onRegister() {
    startTransition(async () => {
      const next = toastResult(
        await registerSchoolSender(draft),
        'Registered. Amazon has emailed a confirmation link to that address.',
      );
      if (next) {
        setView(next);
        setDraft('');
        router.refresh();
      }
    });
  }

  function onRefresh() {
    startTransition(async () => {
      const next = toastResult(await refreshSchoolSender());
      if (next) {
        setView(next);
        router.refresh();
      }
    });
  }

  function onRemove() {
    startTransition(async () => {
      const next = toastResult(await removeSchoolSender(), 'Sending address removed.');
      if (next) {
        setView(next);
        setConfirmRemove(false);
        router.refresh();
      }
    });
  }

  /* ---- Nothing configured on the platform at all ------------------------- */
  if (!view.accountReady) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <TriangleAlert className="size-4 text-amber-600" />
            Email is not switched on yet
          </CardTitle>
          <CardDescription>
            Your platform administrator has to configure the mail account before {schoolName} can
            verify a sending address. Nothing on this screen will work until they have.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Sending address</CardTitle>
          <CardDescription>
            Mail is sent from an address {schoolName} owns. Amazon confirms the school controls it
            by emailing a link to it — nothing is published anywhere, and no password is shared.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {/* ---- Rung 3: verified -------------------------------------- */}
          {view.identity && view.verified && (
            <div
              className={
                view.coversProfileEmail
                  ? 'rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/30'
                  : 'rounded-lg border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/30'
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                {view.coversProfileEmail ? (
                  <CheckCircle2 className="size-4 text-emerald-600" />
                ) : (
                  <TriangleAlert className="size-4 text-amber-600" />
                )}
                <span className="font-medium">{view.identity}</span>
                <Badge variant="secondary">Verified</Badge>
                {view.kind === 'domain' && <Badge variant="outline">Whole domain</Badge>}
              </div>

              {view.coversProfileEmail ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  {view.kind === 'domain'
                    ? 'Every address on this domain can send, and mail is signed as the school.'
                    : 'This school can now email parents. Replies come back to this address.'}
                </p>
              ) : (
                /*
                  Verified at Amazon, and still cannot send. The school profile
                  names a different address from the one verified here, and the
                  sender goes by the profile — so this is the one state where a
                  green tick would be a lie.
                */
                <div className="mt-2 space-y-2 text-sm">
                  <p className="font-medium text-amber-900 dark:text-amber-200">
                    This school still cannot send email.
                  </p>
                  <p className="text-muted-foreground">
                    Mail goes out as the address on the School profile, which is{' '}
                    <span className="font-medium">{view.profileEmail ?? 'not set'}</span> — and that
                    is not covered by the identity verified here. Either change the School profile
                    to <span className="font-medium">{view.identity}</span>, or remove this and
                    register{' '}
                    <span className="font-medium">{view.profileEmail ?? 'the profile address'}</span>{' '}
                    instead.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ---- Rung 2: registered, waiting on Amazon ----------------- */}
          {view.identity && !view.verified && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 dark:border-amber-900 dark:bg-amber-950/30">
              <div className="flex flex-wrap items-center gap-2">
                <Clock className="size-4 text-amber-600" />
                <span className="font-medium">{view.identity}</span>
                <Badge variant="outline">Waiting for confirmation</Badge>
              </div>

              {view.kind === 'email' ? (
                <p className="mt-2 text-sm text-muted-foreground">
                  Amazon has emailed a confirmation link to{' '}
                  <span className="font-medium">{view.identity}</span>. Open that inbox, click the
                  link, then press Check below. Until then this school cannot send email.
                </p>
              ) : (
                <div className="mt-2 space-y-3 text-sm text-muted-foreground">
                  <p>
                    Publish these three CNAME records in the DNS for{' '}
                    <span className="font-medium">{view.identity}</span>, then press Check. Amazon
                    usually confirms within an hour.
                  </p>
                  {view.dkimTokens.length > 0 && (
                    <div className="space-y-1">
                      {view.dkimTokens.map((token) => (
                        <DnsRow key={token} token={token} domain={view.identity ?? ''} />
                      ))}
                    </div>
                  )}
                  {view.dkimStatus && (
                    <p>
                      Amazon reports DKIM status{' '}
                      <span className="font-medium">{view.dkimStatus}</span>.
                    </p>
                  )}
                </div>
              )}

              {view.lastError && (
                <p className="mt-2 text-sm text-destructive">{view.lastError}</p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button size="sm" onClick={onRefresh} disabled={pending || !canEdit}>
                  {pending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RefreshCw className="size-4" />
                  )}
                  Check with Amazon
                </Button>
                {view.lastCheckedAt && (
                  <span className="text-xs text-muted-foreground">
                    Last checked {new Date(view.lastCheckedAt).toLocaleString()}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* ---- Rung 1: nothing registered ---------------------------- */}
          {!view.identity && (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="sender">Address this school sends from</Label>
                <Input
                  id="sender"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder={view.profileEmail ?? 'office@yourschool.edu.in'}
                  disabled={pending || !canEdit}
                />
                {view.profileEmail && draft.trim() === '' && (
                  <p className="text-xs text-muted-foreground">
                    The school profile states{' '}
                    <button
                      type="button"
                      className="underline underline-offset-2"
                      onClick={() => setDraft(view.profileEmail ?? '')}
                    >
                      {view.profileEmail}
                    </button>
                    . Use that, or the school&apos;s domain to cover every address on it.
                  </p>
                )}
                {parsed && !parsed.ok && (
                  <p className="text-sm text-destructive">{parsed.error}</p>
                )}
                {parsed?.ok && parsed.advisory && (
                  <p className="text-xs text-muted-foreground">{parsed.advisory}</p>
                )}
              </div>

              <Button onClick={onRegister} disabled={pending || !canEdit || !parsed?.ok}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Mail className="size-4" />}
                Register and send confirmation
              </Button>
            </div>
          )}

          {/* ---- Removal, on any rung that has a row -------------------- */}
          {view.identity && canEdit && (
            <div className="border-t pt-4">
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive"
                onClick={() => setConfirmRemove(true)}
                disabled={pending}
              >
                <Trash2 className="size-4" />
                Remove this sending address
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove the sending address?"
        description={`${schoolName} will not be able to send any email until another address is registered and confirmed. The address stays verified at Amazon — this only removes it here.`}
        confirmLabel="Remove"
        onConfirm={onRemove}
      />
    </div>
  );
}

/**
 * One CNAME, with the name Amazon expects rather than the bare token.
 *
 * The token alone is what the API returns and what nobody can use: the record
 * that has to exist is `<token>._domainkey.<domain>` pointing at
 * `<token>.dkim.amazonses.com`, and a school's IT department should not have to
 * know that to publish it.
 */
function DnsRow({ token, domain }: { token: string; domain: string }) {
  const name = `${token}._domainkey.${domain}`;
  const value = `${token}.dkim.amazonses.com`;

  return (
    <div className="flex items-center gap-2 rounded border bg-background/60 px-2 py-1 font-mono text-xs">
      <span className="shrink-0 text-muted-foreground">CNAME</span>
      <span className="min-w-0 flex-1 truncate" title={name}>
        {name}
      </span>
      <span className="shrink-0 text-muted-foreground">→</span>
      <span className="min-w-0 flex-1 truncate" title={value}>
        {value}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="size-6 shrink-0"
        onClick={() => void navigator.clipboard.writeText(`${name}\t${value}`)}
        aria-label={`Copy the record for ${name}`}
      >
        <Copy className="size-3" />
      </Button>
    </div>
  );
}

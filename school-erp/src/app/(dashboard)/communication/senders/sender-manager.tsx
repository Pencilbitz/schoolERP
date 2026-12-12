'use client';

import { useState } from 'react';
import { BadgeCheck, Clock, Globe2, Mail, RefreshCw, Trash2 } from '@/components/icon-set';
import { toast } from 'sonner';

import {
  claimSchoolSender,
  forgetSchoolSender,
  refreshSchoolSender,
  type SchoolSenderView,
} from '@/features/communication/sender-actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTransition } from '@/hooks/use-transition';

/**
 * ── Why the wording is careful about what "added" means ───────────────────
 * Adding an address here does NOT let the school send from it. Amazon mails
 * the owner and the identity stays unusable until somebody opens that mail.
 * A screen that said "Added ✓" and then silently kept sending from the
 * platform domain would be the kind of half-truth support tickets are made of,
 * so the pending state is the loud one and the verified state is the quiet one.
 */
export function SenderManager({
  initial,
  loadError,
  canManage,
  schoolName,
}: {
  initial: SchoolSenderView[];
  loadError: string | null;
  canManage: boolean;
  schoolName: string;
}) {
  const [senders, setSenders] = useState(initial);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const replace = (row: SchoolSenderView) =>
    setSenders((list) => {
      const next = list.filter((item) => item.id !== row.id);
      return [...next, row].sort((a, b) => Number(a.shared) - Number(b.shared) || a.identity.localeCompare(b.identity));
    });

  const add = () => {
    const address = email.trim();
    if (!address) return;
    setBusy('add');
    startTransition(async () => {
      const result = await claimSchoolSender(address);
      setBusy(null);
      if (!result.ok) {
        toast.error('That address was not added', { description: result.error });
        return;
      }
      replace(result.data);
      setEmail('');
      toast.success('Amazon has been asked to verify it', {
        description: `Open the email Amazon sends to ${address}, then press Check.`,
      });
    });
  };

  const refresh = (row: SchoolSenderView) => {
    setBusy(row.id);
    startTransition(async () => {
      const result = await refreshSchoolSender(row.id);
      setBusy(null);
      if (!result.ok) {
        toast.error('Could not check that address', { description: result.error });
        return;
      }
      replace(result.data);
      toast[result.data.verified ? 'success' : 'info'](
        result.data.verified ? 'Verified — this school can send from it now' : 'Still waiting on Amazon',
        {
          description: result.data.verified
            ? undefined
            : 'The verification email has not been opened yet.',
        },
      );
    });
  };

  const forget = (row: SchoolSenderView) => {
    setBusy(row.id);
    startTransition(async () => {
      const result = await forgetSchoolSender(row.id);
      setBusy(null);
      if (!result.ok) {
        toast.error('That address was not removed', { description: result.error });
        return;
      }
      setSenders((list) => list.filter((item) => item.id !== row.id));
    });
  };

  return (
    <div className="space-y-4">
      {canManage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add a sending address</CardTitle>
            <CardDescription>
              Amazon emails the address to confirm the school owns it. Until that email is
              opened, {schoolName} keeps sending from the platform address.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="sender-email">Email address</Label>
                <Input
                  id="sender-email"
                  type="email"
                  autoComplete="off"
                  placeholder="office@yourschool.edu"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') add();
                  }}
                />
              </div>
              <Button onClick={add} disabled={busy === 'add' || email.trim() === ''}>
                {busy === 'add' ? 'Asking Amazon…' : 'Add and verify'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Addresses this school can send from</CardTitle>
          <CardDescription>
            Mail goes out from the first verified address here. Without one, it comes from
            the platform&apos;s own domain.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {loadError && (
            <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
              {loadError}
            </p>
          )}

          {senders.length === 0 && !loadError && (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              No addresses yet. Mail is sent from the platform&apos;s domain.
            </p>
          )}

          {senders.map((row) => (
            <div
              key={row.id}
              className="flex flex-wrap items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-accent/20"
            >
              {row.shared ? (
                <Globe2 className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              )}

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{row.identity}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {row.shared
                    ? 'Provided by the platform — every school may send on it'
                    : row.lastError
                      ? row.lastError
                      : row.verified
                        ? 'Verified by Amazon'
                        : 'Waiting for the verification email to be opened'}
                </p>
              </div>

              {row.verified ? (
                <Badge className="gap-1">
                  <BadgeCheck className="size-3" aria-hidden />
                  Verified
                </Badge>
              ) : (
                <Badge variant="outline" className="gap-1">
                  <Clock className="size-3" aria-hidden />
                  Pending
                </Badge>
              )}

              {canManage && !row.shared && (
                <div className="flex gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => refresh(row)}
                    disabled={busy === row.id}
                  >
                    <RefreshCw className="size-3.5" aria-hidden />
                    Check
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => forget(row)}
                    disabled={busy === row.id}
                    aria-label={`Remove ${row.identity}`}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

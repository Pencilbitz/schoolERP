'use client';

import {
  BellRing,
  ClipboardCopy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MessageSquare,
  Power,
  PowerOff,
  RefreshCw,
  ShieldAlert,
} from '@/components/icon-set';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { revealIssuedPassword } from '@/features/accounts/password-actions';
import { setGuardianLoginsEnabled, setGuardianPassword } from '@/features/parents/actions';
import { setStaffLoginsEnabled, setStaffPassword } from '@/features/staff/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import type { ActionResult } from '@/lib/actions/types';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The pieces both credential desks share on Settings → User accounts (0639).
 *
 * The staff and parent desks are separate screens with separate actions, but
 * "show me the password", "set this one by hand" and "switch these logins off"
 * are the same act on both, and two copies of each is how the two desks would
 * start to disagree.
 */

export type DeskKind = 'staff' | 'parent';

/**
 * What the screen knows about a login's password, without the password.
 *
 * `stored` — the school issued it and the owner has not changed it, so an
 * administrator can reveal it. `otp` — an OTP went out and they are choosing
 * their own. `private` — they chose their own, or the account predates 0639.
 */
export interface PasswordInfo {
  state: 'stored' | 'otp' | 'private';
  mustChange: boolean;
  issuedAt: string | null;
}

/* -------------------------------------------------------------------------- */
/* Revealing                                                                  */
/* -------------------------------------------------------------------------- */

interface RevealState {
  revealed: Record<string, string | null>;
  busy: boolean;
  reveal: (ids: string[]) => Promise<void>;
  hide: (ids?: string[]) => void;
}

const RevealContext = createContext<RevealState | null>(null);

/**
 * Holds the passwords an administrator chose to show, for one desk.
 *
 * In memory only, and only for the rows asked about: the page itself never
 * carries a password, so nothing readable sits in the HTML, the RSC payload or
 * the browser's back-forward cache until somebody presses the eye.
 */
export function RevealProvider({ kind, children }: { kind: DeskKind; children: ReactNode }) {
  const [revealed, setRevealed] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState(false);

  const reveal = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      setBusy(true);
      try {
        const collected: Record<string, string | null> = {};
        for (let at = 0; at < ids.length; at += 1000) {
          const data = toastResult(
            await revealIssuedPassword({ kind, ids: ids.slice(at, at + 1000) }),
          );
          if (!data) return;
          Object.assign(collected, data);
        }
        setRevealed((held) => ({ ...held, ...collected }));
        const missing = Object.values(collected).filter((value) => value === null).length;
        if (missing > 0) {
          toast.info(
            missing === 1
              ? 'One password is no longer readable — it was changed by its owner, or reset it to see a new one.'
              : `${missing} passwords are no longer readable — changed by their owners. Reset them to see new ones.`,
          );
        }
      } finally {
        setBusy(false);
      }
    },
    [kind],
  );

  const hide = useCallback((ids?: string[]) => {
    if (!ids) {
      setRevealed({});
      return;
    }
    setRevealed((held) => {
      const next = { ...held };
      for (const id of ids) delete next[id];
      return next;
    });
  }, []);

  const value = useMemo(() => ({ revealed, busy, reveal, hide }), [revealed, busy, reveal, hide]);
  return <RevealContext.Provider value={value}>{children}</RevealContext.Provider>;
}

function useReveal(): RevealState {
  const value = useContext(RevealContext);
  if (!value) throw new Error('RevealProvider is missing');
  return value;
}

function copy(text: string) {
  navigator.clipboard
    .writeText(text)
    .then(() => toast.success('Copied.'))
    .catch(() => toast.error('Your browser would not let the page copy that.'));
}

/** The password column: masked, an eye to show it, a button to copy it. */
export function PasswordCell({
  id,
  info,
  isAdmin,
}: {
  id: string;
  info: PasswordInfo | null;
  isAdmin: boolean;
}) {
  const { revealed, reveal, hide } = useReveal();
  const [pending, startTransition] = useTransition();

  if (!info) return <span className="text-xs text-muted-foreground">—</span>;

  if (info.state === 'otp') {
    return (
      <span className="text-xs text-muted-foreground" title="An OTP was sent; they are choosing their own">
        Waiting for OTP
      </span>
    );
  }

  if (info.state === 'private') {
    return (
      <span
        className="inline-flex items-center gap-1 text-xs text-muted-foreground"
        title="No password is on file: they chose their own, or the login was made before passwords were kept. Use Set password to give them a new one you can see."
      >
        <Lock className="size-3" aria-hidden />
        Not on file
      </span>
    );
  }

  const shown = id in revealed;
  const value = revealed[id];

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1">
        <code
          className={cn(
            'rounded bg-muted px-1.5 py-0.5 text-xs',
            shown && value ? 'font-semibold' : 'tracking-widest text-muted-foreground',
          )}
        >
          {shown ? (value ?? 'changed') : '••••••••'}
        </code>
        {isAdmin && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            disabled={pending}
            aria-label={shown ? 'Hide password' : 'Show password'}
            onClick={() =>
              shown ? hide([id]) : startTransition(() => reveal([id]))
            }
          >
            {pending ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : shown ? (
              <EyeOff className="size-3" aria-hidden />
            ) : (
              <Eye className="size-3" aria-hidden />
            )}
          </Button>
        )}
        {shown && value && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="Copy password"
            onClick={() => copy(value)}
          >
            <ClipboardCopy className="size-3" aria-hidden />
          </Button>
        )}
      </div>
      {info.mustChange ? (
        <Badge variant="outline" className="gap-1 text-[10px] font-normal">
          <ShieldAlert className="size-3" aria-hidden />
          Must change at sign-in
        </Badge>
      ) : (
        info.issuedAt && (
          <p className="text-[11px] text-muted-foreground">Set by school {formatDate(info.issuedAt)}</p>
        )
      )}
    </div>
  );
}

/** "Show passwords" for every stored one on the desk at once. */
export function RevealAllButton({ ids, isAdmin }: { ids: string[]; isAdmin: boolean }) {
  const { revealed, busy, reveal, hide } = useReveal();
  const allShown = ids.length > 0 && ids.every((id) => id in revealed);

  return (
    <Button
      variant="outline"
      disabled={!isAdmin || busy || ids.length === 0}
      onClick={() => (allShown ? hide() : void reveal(ids))}
    >
      {busy ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : allShown ? (
        <EyeOff className="size-4" aria-hidden />
      ) : (
        <Eye className="size-4" aria-hidden />
      )}
      {allShown ? 'Hide passwords' : `Show passwords (${ids.length})`}
    </Button>
  );
}

/* -------------------------------------------------------------------------- */
/* The two switches the batch dialogs gained                                  */
/* -------------------------------------------------------------------------- */

export function ExtraDeliveryOptions({
  idPrefix,
  forceChange,
  onForceChange,
  sendPush,
  onSendPush,
}: {
  idPrefix: string;
  forceChange: boolean;
  onForceChange: (value: boolean) => void;
  sendPush: boolean;
  onSendPush: (value: boolean) => void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <label htmlFor={`${idPrefix}-push`} className="flex min-w-0 items-start gap-2.5 text-sm">
          <BellRing className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            App notification
            <span className="block text-xs text-muted-foreground">
              A bell entry and a push to their phone or browser. Says the password changed and where
              it was sent — never the password itself. A brand-new login has no device yet.
            </span>
          </span>
        </label>
        <Switch id={`${idPrefix}-push`} checked={sendPush} onCheckedChange={onSendPush} />
      </div>

      <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <label htmlFor={`${idPrefix}-force`} className="flex min-w-0 items-start gap-2.5 text-sm">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            Make them change it at the next sign-in
            <span className="block text-xs text-muted-foreground">
              The website asks for a new password before anything else opens. Once they change it,
              the school can no longer see it.
            </span>
          </span>
        </label>
        <Switch id={`${idPrefix}-force`} checked={forceChange} onCheckedChange={onForceChange} />
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Set one person's password                                                  */
/* -------------------------------------------------------------------------- */

const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';

/** Same shape the server makes up: four letters, four digits, nothing ambiguous. */
function suggestPassword(): string {
  const bytes = new Uint32Array(8);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 4; i += 1) out += LETTERS[bytes[i] % LETTERS.length];
  for (let i = 4; i < 8; i += 1) out += DIGITS[bytes[i] % DIGITS.length];
  return out;
}

export interface SetPasswordTarget {
  id: string;
  name: string;
  username: string | null;
  phone: string | null;
  email: string | null;
}

export interface SetPasswordOutcome {
  username?: string;
  password?: string;
  mustChange?: boolean;
  smsStatus?: 'sent' | 'failed' | 'skipped';
  smsDetail?: string;
  emailStatus?: 'sent' | 'failed' | 'skipped';
  emailDetail?: string;
  pushStatus?: 'sent' | 'failed' | 'skipped';
  pushDetail?: string;
}

/**
 * Type a password for one person (or take the suggested one), and choose how to
 * tell them. The password is visible while it is typed: the administrator is
 * choosing it in order to read it out or send it.
 */
export function SetPasswordDialog({
  kind,
  target,
  onClose,
  onDone,
}: {
  kind: DeskKind;
  target: SetPasswordTarget | null;
  onClose: () => void;
  onDone: (outcome: SetPasswordOutcome) => void;
}) {
  const [password, setPassword] = useState(() => suggestPassword());
  const [forceChange, setForceChange] = useState(true);
  const [sendSms, setSendSms] = useState(false);
  const [sendEmail, setSendEmail] = useState(false);
  const [sendPush, setSendPush] = useState(false);
  const [pending, startTransition] = useTransition();

  const trimmed = password.trim();
  const valid = trimmed.length >= 8 && trimmed.length <= 72;

  function run() {
    if (!target) return;
    startTransition(async () => {
      const input = { id: target.id, password: trimmed, forceChange, sendSms, sendEmail, sendPush };
      // Both desks answer with the same delivery fields; only those are read here.
      const result: ActionResult<SetPasswordOutcome> =
        kind === 'staff' ? await setStaffPassword(input) : await setGuardianPassword(input);
      const data = toastResult(result, `Password set for ${target.name}.`);
      if (data) {
        onDone(data);
        onClose();
      }
    });
  }

  return (
    <Dialog open={Boolean(target)} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-4 text-primary-strong" aria-hidden />
            Set password for {target?.name}
          </DialogTitle>
          <DialogDescription>
            {target?.username ? (
              <>
                Username <code className="text-foreground">{target.username}</code>. The old password
                stops working as soon as you save.
              </>
            ) : (
              'The old password stops working as soon as you save.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="set-password-value">New password</Label>
            <div className="flex gap-2">
              <Input
                id="set-password-value"
                type="text"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Suggest another password"
                onClick={() => setPassword(suggestPassword())}
              >
                <RefreshCw className="size-4" aria-hidden />
              </Button>
            </div>
            {!valid && (
              <p className="text-xs text-destructive">Use between 8 and 72 characters.</p>
            )}
          </div>

          <div className="space-y-2">
            <Label>Tell them</Label>
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="set-password-sms" className="flex min-w-0 items-start gap-2.5 text-sm">
                <MessageSquare className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  By SMS
                  <span className="block text-xs text-muted-foreground">
                    {target?.phone ? `To ${target.phone}` : 'No mobile number on file'} — with their
                    name, username, password and the sign-in link.
                  </span>
                </span>
              </label>
              <Switch
                id="set-password-sms"
                checked={sendSms}
                onCheckedChange={setSendSms}
                disabled={!target?.phone}
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <label htmlFor="set-password-email" className="flex min-w-0 items-start gap-2.5 text-sm">
                <Mail className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0">
                  By email
                  <span className="block text-xs text-muted-foreground">
                    {target?.email ? `To ${target.email}` : 'No email address on file'}
                  </span>
                </span>
              </label>
              <Switch
                id="set-password-email"
                checked={sendEmail}
                onCheckedChange={setSendEmail}
                disabled={!target?.email}
              />
            </div>
            <ExtraDeliveryOptions
              idPrefix="set-password"
              forceChange={forceChange}
              onForceChange={setForceChange}
              sendPush={sendPush}
              onSendPush={setSendPush}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={run} disabled={!valid || pending}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {sendSms || sendEmail || sendPush ? 'Save & send' : 'Save password'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Logins on and off, for a selection                                         */
/* -------------------------------------------------------------------------- */

/**
 * "Enable login" and "Disable login" for every ticked row that has one.
 *
 * Disabling asks first: it signs those people out everywhere, the phone app
 * included, on their next request.
 */
export function BulkLoginButtons({
  kind,
  ids,
  onDone,
  disabled,
}: {
  kind: DeskKind;
  /** The ticked rows that have a login — the only ones the switch reaches. */
  ids: string[];
  onDone: () => void;
  disabled?: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [confirmOff, setConfirmOff] = useState(false);

  async function run(enabled: boolean) {
    const input = { ids, enabled };
    const result =
      kind === 'staff' ? await setStaffLoginsEnabled(input) : await setGuardianLoginsEnabled(input);
    const data = toastResult(result);
    if (!data) return;
    toast.success(
      `${data.updated} login${data.updated === 1 ? '' : 's'} ${enabled ? 'enabled' : 'disabled'}` +
        (data.skipped > 0 ? ` · ${data.skipped} skipped` : '') +
        ('self' in data && data.self ? ' (not your own)' : ''),
    );
    onDone();
  }

  return (
    <>
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={`Disable ${ids.length} login${ids.length === 1 ? '' : 's'}?`}
        description="They are signed out on their next request, on every device and in the phone app, and cannot sign in until a login is enabled again. Nothing is deleted."
        confirmLabel="Disable logins"
        destructive
        onConfirm={async () => {
          await run(false);
          setConfirmOff(false);
        }}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || pending || ids.length === 0}
        onClick={() => startTransition(() => run(true))}
      >
        {pending ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Power className="size-4" aria-hidden />
        )}
        Enable login ({ids.length})
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || pending || ids.length === 0}
        onClick={() => setConfirmOff(true)}
      >
        <PowerOff className="size-4" aria-hidden />
        Disable login ({ids.length})
      </Button>
    </>
  );
}

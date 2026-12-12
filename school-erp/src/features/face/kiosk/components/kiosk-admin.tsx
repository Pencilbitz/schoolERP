'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  Monitor,
  Pencil,
  Plus,
  Power,
  RefreshCw,
} from '@/components/icon-set';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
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
import {
  copyFaceKioskLink,
  createFaceKiosk,
  resetFaceKioskLink,
  switchOffFaceKiosk,
  updateFaceKiosk,
} from '@/features/face/kiosk/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/** The full link, on whatever address the office is using now — the school's own. */
function kioskLink(token: string): string {
  return `${window.location.origin}/kiosk/${token}`;
}

/**
 * The link, with Copy and Open. It can be shown again later from the kiosk's
 * "Copy link", so closing this loses nothing.
 */
function LinkReveal({
  token,
  kioskName,
  onClose,
}: {
  token: string | null;
  kioskName: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const link = token ? kioskLink(token) : '';

  return (
    <Dialog
      open={token !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader icon={Link2}>
          <DialogTitle>{kioskName} — kiosk link</DialogTitle>
          <DialogDescription>
            Open this link on the tablet or computer at the gate and leave it on. Need it again
            later? Press “Copy link” on the kiosk in the list. Keep it inside the school — anyone
            with the link can open the kiosk.
          </DialogDescription>
        </DialogHeader>

        <div className="rounded-lg border bg-muted/60 p-3 font-mono text-xs break-all select-all">
          {link}
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Open the link on the tablet at the gate and allow the camera.</li>
          <li>
            Each member of staff looks at the screen — it finds their name. IN and OUT take turns:
            the first look of the day punches IN, the next OUT, the next IN again. A look within 10
            seconds of the last punch only says “Already in” or “Already out”.
          </li>
          <li>
            An OUT well before the shift ends is asked first — “Punch OUT now?” — and saved only
            when they press Yes. Turn this off with Edit.
          </li>
          <li>
            Each punch lands in the staff attendance register, beside the wall devices’ punches,
            with the photo the kiosk took.
          </li>
        </ol>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            onClick={() => window.open(link, '_blank', 'noopener,noreferrer')}
          >
            <ExternalLink className="size-4" aria-hidden />
            Open kiosk
          </Button>
          <Button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(link);
                setCopied(true);
                toast.success('Link copied.');
              } catch {
                toast.error('Could not copy — select the link and copy it by hand.');
              }
            }}
          >
            {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** "Set up a kiosk": a name, and then its link — shown at once. */
export function NewKioskButton() {
  const router = useRouter();
  const nameId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [reveal, setReveal] = useState<{ token: string; name: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const create = () => {
    const wanted = name.trim();
    startTransition(async () => {
      const made = toastResult(await createFaceKiosk({ name: wanted }));
      if (!made) return;
      setOpen(false);
      setName('');
      setReveal({ token: made.token, name: wanted || 'Kiosk' });
      router.refresh();
    });
  };

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        Set up a kiosk
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              create();
            }}
          >
            <DialogHeader icon={Monitor}>
              <DialogTitle>Set up a face kiosk</DialogTitle>
              <DialogDescription>
                A screen at the school gate or the staffroom door that punches staff in and out by
                their face. Nobody signs in on it.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-1.5">
              <Label htmlFor={nameId}>Name</Label>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Main gate"
                maxLength={60}
                required
                autoFocus
              />
              <p className="text-xs text-muted-foreground">
                Shown on the screen and in the scan log, so staff and the office know which one it
                is.
              </p>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || name.trim() === ''}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Create link
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <LinkReveal
        token={reveal?.token ?? null}
        kioskName={reveal?.name ?? ''}
        onClose={() => setReveal(null)}
      />
    </>
  );
}

/**
 * "Edit": the kiosk's name, and whether it asks before an early OUT. The link
 * stays the same, so nobody has to walk to the tablet.
 */
function EditKiosk({
  kioskId,
  kioskName,
  askBeforeOut,
}: {
  kioskId: string;
  kioskName: string;
  askBeforeOut: boolean;
}) {
  const router = useRouter();
  const nameId = useId();
  const askId = useId();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(kioskName);
  const [ask, setAsk] = useState(askBeforeOut);
  const [pending, startTransition] = useTransition();

  const save = () => {
    startTransition(async () => {
      const result = await updateFaceKiosk({ kioskId, name: name.trim(), askBeforeOut: ask });
      if (result.ok) {
        setOpen(false);
        router.refresh();
      }
      toastResult(result, 'Kiosk saved.');
    });
  };

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setName(kioskName);
          setAsk(askBeforeOut);
          setOpen(true);
        }}
      >
        <Pencil className="size-4" aria-hidden />
        Edit
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <DialogHeader icon={Pencil}>
              <DialogTitle>Edit kiosk</DialogTitle>
              <DialogDescription>
                The link stays the same, so the screen at the gate keeps working.
              </DialogDescription>
            </DialogHeader>

            <div className="grid gap-1.5">
              <Label htmlFor={nameId}>Name</Label>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={60}
                required
              />
            </div>

            <div className="flex items-start gap-3 rounded-lg border p-3">
              <Switch id={askId} checked={ask} onCheckedChange={setAsk} className="mt-0.5" />
              <div className="grid gap-0.5">
                <Label htmlFor={askId} className="text-sm font-medium">
                  Ask before an early OUT
                </Label>
                <p className="text-xs text-muted-foreground">
                  More than 10 minutes before their shift ends — or within half an hour of punching
                  in, for staff with no shift — the screen asks “Punch OUT now?” and saves nothing
                  until they press Yes. Never asked on a leave day.
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || name.trim() === ''}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** "Copy link", "Edit", "New link" and "Switch off" for one kiosk. */
export function KioskRowActions({
  kioskId,
  kioskName,
  askBeforeOut,
  active,
}: {
  kioskId: string;
  kioskName: string;
  askBeforeOut: boolean;
  active: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [doing, setDoing] = useState<'copy' | 'reset' | 'off' | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const spinner = <Loader2 className="size-4 animate-spin" aria-hidden />;

  // The link again. Opens the same dialog, with Copy and Open, and tries the
  // clipboard straight away so one press is usually enough.
  const copyAgain = () => {
    setDoing('copy');
    startTransition(async () => {
      const got = toastResult(await copyFaceKioskLink(kioskId));
      if (got) {
        setToken(got.token);
        try {
          await navigator.clipboard.writeText(kioskLink(got.token));
          toast.success('Link copied.');
        } catch {
          // The dialog has its own Copy button for browsers that want a fresh tap.
        }
      }
      setDoing(null);
    });
  };

  // Called by the confirmation's own button, which keeps its own pending state.
  // `finally`, because an action that never answers (the connection dropped)
  // rejects rather than returning — the action watchdog says so — and the row
  // must not be left with a spinner that never stops.
  const reset = async () => {
    setDoing('reset');
    try {
      const got = toastResult(await resetFaceKioskLink(kioskId));
      if (got) {
        setToken(got.token);
        router.refresh();
      }
    } finally {
      setDoing(null);
    }
  };

  const switchOff = async () => {
    setDoing('off');
    try {
      const result = await switchOffFaceKiosk(kioskId);
      if (result.ok) router.refresh();
      toastResult(result, 'Kiosk switched off. Its link no longer works.');
    } finally {
      setDoing(null);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {active && (
        <Button type="button" size="sm" onClick={copyAgain} disabled={pending}>
          {pending && doing === 'copy' ? spinner : <Copy className="size-4" aria-hidden />}
          Copy link
        </Button>
      )}
      <EditKiosk kioskId={kioskId} kioskName={kioskName} askBeforeOut={askBeforeOut} />
      <ConfirmDialog
        trigger={
          <Button type="button" size="sm" variant="outline" disabled={doing !== null}>
            {doing === 'reset' ? spinner : <RefreshCw className="size-4" aria-hidden />}
            {active ? 'New link' : 'Turn on'}
          </Button>
        }
        title={active ? `Make a new link for “${kioskName}”?` : `Turn “${kioskName}” back on?`}
        description={
          active
            ? 'The old link stops working at once. Open the new one on the tablet at the gate.'
            : 'It gets a new link. Open it on the tablet at the gate.'
        }
        confirmLabel={active ? 'Make a new link' : 'Turn on'}
        icon={RefreshCw}
        onConfirm={reset}
      />
      {active && (
        <ConfirmDialog
          trigger={
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={doing !== null}
              className="text-destructive"
            >
              {doing === 'off' ? spinner : <Power className="size-4" aria-hidden />}
              Switch off
            </Button>
          }
          title={`Switch off “${kioskName}”?`}
          description="Its link stops working at once. Its scan log stays. You can turn it back on later with a new link."
          confirmLabel="Switch off"
          destructive
          icon={Power}
          onConfirm={switchOff}
        />
      )}
      <LinkReveal token={token} kioskName={kioskName} onClose={() => setToken(null)} />
    </div>
  );
}

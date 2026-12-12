'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Ban, CircleSlash, KeyRound, Loader2, Play, Plus, Save, TriangleAlert } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Meter } from '@/components/shared/board-atoms';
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
import { Form } from '@/components/ui/form';
import {
  addLicenseNote,
  changeLicenseStatus,
  issueLicense,
  updateLicense,
} from '@/features/platform/licenses/actions';
import {
  changeLicenseStatusSchema,
  issueLicenseSchema,
  updateLicenseSchema,
  type ChangeLicenseStatusInput,
  type IssueLicenseInput,
  type UpdateLicenseInput,
} from '@/features/platform/licenses/schema';
import {
  LICENSE_EVENT_LABELS,
  LICENSE_STATUS_LABELS,
  PHASE_HINTS,
  PHASE_LABELS,
  needsAttention,
  type License,
} from '@/features/platform/licenses/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';

/**
 * Licences, and where each one stands today.
 *
 * ── A licence is not a subscription ───────────────────────────────────────
 * The subscription is what a school PAYS; the licence is what it is ENTITLED
 * to. They come apart the moment somebody is given sixty days' grace or twenty
 * extra seats for a term, and a console that conflates them cannot express
 * either of those without lying about the other.
 *
 * ── Seats are shown against the real roll ─────────────────────────────────
 * Not against what was sold. "200 seats" is a fact about a contract; "207 of
 * 200 used" is a fact about today, and it is the one that produces a phone
 * call. The bar is a comparison, not a judgement, until it goes over.
 */
export function LicensesBoard({
  licenses,
  unlicensed,
  canEdit,
}: {
  licenses: License[];
  unlicensed: { id: string; label: string }[];
  canEdit: boolean;
}) {
  const [issuing, setIssuing] = useState(false);
  const [editing, setEditing] = useState<License | null>(null);
  const [changing, setChanging] = useState<{ license: License; action: 'suspend' | 'resume' | 'revoke' } | null>(null);
  const [viewing, setViewing] = useState<License | null>(null);

  const attention = licenses.filter((l) => needsAttention(l));

  return (
    <>
      {attention.length > 0 && (
        <div className="surface-card border-l-4 border-l-amber-500 p-4">
          <div className="flex items-start gap-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {attention.length === 1
                  ? 'One licence needs attention'
                  : `${attention.length} licences need attention`}
              </p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {attention.map((l) => (
                  <li key={l.id}>
                    <span className="font-medium text-foreground">{l.schoolName}</span> —{' '}
                    {needsAttention(l)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <ConsolePanel
        title="Licences"
        hint="One live licence per school. A revoked or expired one is kept for the record."
        module="licenses"
        flush
        action={
          canEdit && unlicensed.length > 0 ? (
            <Button size="sm" onClick={() => setIssuing(true)}>
              <Plus className="size-4" />
              Issue licence
            </Button>
          ) : undefined
        }
      >
        {licenses.length === 0 ? (
          <div className="p-5">
            <ConsoleEmpty
              icon={KeyRound}
              title="No licences issued"
              description="A licence records what a school is entitled to — seats, an expiry and a grace period. What it pays is a separate matter."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {licenses.map((license) => {
              const over = license.overBy > 0;
              const dead = license.status === 'revoked' || license.status === 'expired';
              return (
                <li key={license.id} className={`p-4 sm:px-5 ${dead ? 'opacity-60' : ''}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/master/tenants/${license.schoolId}`}
                          className="font-medium underline underline-offset-2"
                        >
                          {license.schoolName}
                        </Link>
                        <Badge variant={license.status === 'active' ? 'default' : 'outline'}>
                          {LICENSE_STATUS_LABELS[license.status]}
                        </Badge>
                        <Badge
                          variant={
                            license.phase === 'lapsed' || license.phase === 'grace'
                              ? 'destructive'
                              : license.phase === 'expiring'
                                ? 'secondary'
                                : 'outline'
                          }
                          title={PHASE_HINTS[license.phase]}
                        >
                          {PHASE_LABELS[license.phase] ?? license.phase}
                        </Badge>
                        {over && (
                          <Badge variant="destructive">
                            {license.overBy} over
                            {license.overSeatPolicy === 'block' ? ' · blocking' : ''}
                          </Badge>
                        )}
                      </div>

                      <p className="mt-0.5 font-mono text-xs tracking-wider text-muted-foreground">
                        {license.licenseKey}
                      </p>

                      <div className="mt-2 flex items-center gap-3">
                        <Meter
                          done={Math.min(license.seatsUsed, license.seats)}
                          total={Math.max(license.seats, 1)}
                          tone={over ? 'auto' : 'primary'}
                        />
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatNumber(license.seatsUsed)} of {formatNumber(license.seats)} seats
                        </span>
                      </div>

                      <p className="mt-1.5 text-xs text-muted-foreground">
                        Issued {formatDate(license.issuedOn)}
                        {license.expiresOn
                          ? ` · expires ${formatDate(license.expiresOn)}${
                              license.graceDays ? ` + ${license.graceDays} days grace` : ''
                            }`
                          : ' · no expiry'}
                        {license.events.length > 0 && ` · ${license.events.length} events`}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setViewing(license)}>
                        History
                      </Button>
                      {canEdit && license.status !== 'revoked' && (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => setEditing(license)}>
                            Edit
                          </Button>
                          {license.status === 'active' ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setChanging({ license, action: 'suspend' })}
                            >
                              <CircleSlash className="size-4" />
                              Suspend
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setChanging({ license, action: 'resume' })}
                            >
                              <Play className="size-4" />
                              Resume
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setChanging({ license, action: 'revoke' })}
                          >
                            <Ban className="size-4" />
                            Revoke
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </ConsolePanel>

      {issuing && <IssueDialog schools={unlicensed} onClose={() => setIssuing(false)} />}
      {editing && <EditDialog license={editing} onClose={() => setEditing(null)} />}
      {changing && (
        <StatusDialog
          license={changing.license}
          action={changing.action}
          onClose={() => setChanging(null)}
        />
      )}
      {viewing && (
        <HistoryDialog license={viewing} canEdit={canEdit} onClose={() => setViewing(null)} />
      )}
    </>
  );
}

function IssueDialog({
  schools,
  onClose,
}: {
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [issued, setIssued] = useState<string | null>(null);

  const form = useForm<IssueLicenseInput>({
    resolver: zodResolver(issueLicenseSchema),
    defaultValues: {
      schoolId: schools[0]?.id ?? '',
      seats: 100,
      overSeatPolicy: 'warn',
      expiresOn: '',
      graceDays: 14,
      notes: '',
    },
  });

  function onSubmit(values: IssueLicenseInput) {
    start(async () => {
      const created = handleActionResult(form, await issueLicense(values), {
        successMessage: 'Licence issued.',
      });
      if (created) {
        // Shown once, because the key is the thing somebody reads down a phone.
        setIssued(created.key);
        router.refresh();
      }
    });
  }

  if (issued) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Licence issued</DialogTitle>
            <DialogDescription>
              The key uses no character that is misread aloud — no I, L, O or U. So it can
              be read down a phone line without spelling it out.
            </DialogDescription>
          </DialogHeader>
          <p className="rounded-md border bg-muted/40 px-4 py-3 text-center font-mono text-lg tracking-widest">
            {issued}
          </p>
          <DialogFooter>
            <Button onClick={onClose}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Issue a licence</DialogTitle>
          <DialogDescription>
            What the school is entitled to, as against what it pays. One live licence per school.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <SelectField
              control={form.control}
              name="schoolId"
              label="School"
              required
              options={schools.map((s) => ({ value: s.id, label: s.label }))}
            />
            <FieldGroup columns={2}>
              <TextField control={form.control} name="seats" label="Seats" type="number" min={0} required />
              <SelectField
                control={form.control}
                name="overSeatPolicy"
                label="If they go over"
                required
                options={[
                  { value: 'warn', label: 'Warn — keep working' },
                  { value: 'block', label: 'Block — refuse new enrolments' },
                ]}
              />
              <TextField
                control={form.control}
                name="expiresOn"
                label="Expires"
                type="date"
                description="Leave blank for a perpetual licence."
              />
              <TextField
                control={form.control}
                name="graceDays"
                label="Grace (days)"
                type="number"
                min={0}
                max={365}
                description="How long it keeps working past expiry."
              />
            </FieldGroup>
            <TextAreaField control={form.control} name="notes" label="Notes" rows={2} />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                Issue
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ license, onClose }: { license: License; onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<UpdateLicenseInput>({
    resolver: zodResolver(updateLicenseSchema),
    defaultValues: {
      id: license.id,
      seats: license.seats,
      overSeatPolicy: license.overSeatPolicy,
      expiresOn: license.expiresOn ?? '',
      graceDays: license.graceDays,
      notes: license.notes ?? '',
    },
  });

  function onSubmit(values: UpdateLicenseInput) {
    start(async () => {
      const saved = handleActionResult(form, await updateLicense(values), {
        successMessage: 'Licence saved.',
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{license.schoolName}</DialogTitle>
          <DialogDescription>
            Changing the seats or the expiry writes an event, so the history says what moved and
            when.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="seats"
                label="Seats"
                type="number"
                min={0}
                required
                description={`${formatNumber(license.seatsUsed)} in use right now.`}
              />
              <SelectField
                control={form.control}
                name="overSeatPolicy"
                label="If they go over"
                required
                options={[
                  { value: 'warn', label: 'Warn — keep working' },
                  { value: 'block', label: 'Block — refuse new enrolments' },
                ]}
              />
              <TextField control={form.control} name="expiresOn" label="Expires" type="date" />
              <TextField
                control={form.control}
                name="graceDays"
                label="Grace (days)"
                type="number"
                min={0}
                max={365}
              />
            </FieldGroup>
            <TextAreaField control={form.control} name="notes" label="Notes" rows={2} />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function StatusDialog({
  license,
  action,
  onClose,
}: {
  license: License;
  action: 'suspend' | 'resume' | 'revoke';
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<ChangeLicenseStatusInput>({
    resolver: zodResolver(changeLicenseStatusSchema),
    defaultValues: { id: license.id, action, reason: '' },
  });

  const copy = {
    suspend: {
      title: `Suspend ${license.schoolName}'s licence?`,
      body: 'It stops counting as live, and can be resumed. The key is not withdrawn.',
    },
    resume: {
      title: `Resume ${license.schoolName}'s licence?`,
      body: 'It becomes active again from now, on its existing seats and expiry.',
    },
    revoke: {
      title: `Revoke ${license.schoolName}'s licence?`,
      body:
        'This cannot be undone — only one live licence may exist per school, so continuing with this customer means issuing a new one. Six months from now, the reason typed here is the only record of why.',
    },
  }[action];

  function onSubmit(values: ChangeLicenseStatusInput) {
    start(async () => {
      const saved = handleActionResult(form, await changeLicenseStatus(values), {
        successMessage: `Licence ${action === 'resume' ? 'resumed' : `${action}d`}.`,
      });
      if (saved !== undefined) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription>{copy.body}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <TextAreaField
              control={form.control}
              name="reason"
              label="Reason"
              rows={2}
              required={action === 'revoke'}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={action === 'revoke' ? 'destructive' : 'default'}
                disabled={pending}
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                {action === 'suspend' ? 'Suspend' : action === 'resume' ? 'Resume' : 'Revoke'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({
  license,
  canEdit,
  onClose,
}: {
  license: License;
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{license.schoolName}</DialogTitle>
          <DialogDescription>
            Every change to this licence, newest first. {PHASE_HINTS[license.phase]}
          </DialogDescription>
        </DialogHeader>

        {license.events.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
        ) : (
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {license.events.map((e) => (
              <li key={e.id} className="flex gap-3 border-b border-border pb-2 last:border-0">
                <Badge variant="outline" className="h-fit shrink-0">
                  {LICENSE_EVENT_LABELS[e.kind]}
                </Badge>
                <div className="min-w-0 flex-1">
                  {e.detail && <p className="text-sm">{e.detail}</p>}
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(e.createdAt)}
                    {e.actorName ? ` · ${e.actorName}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}

        {canEdit && (
          <div className="space-y-2 border-t border-border pt-3">
            <textarea
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              rows={2}
              placeholder="Add a note to this licence's history…"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button
              size="sm"
              disabled={pending || note.trim().length < 3}
              onClick={() =>
                start(async () => {
                  const result = await addLicenseNote({ id: license.id, note });
                  toastResult(result, 'Note added.');
                  if (result.ok) {
                    setNote('');
                    router.refresh();
                    onClose();
                  }
                })
              }
            >
              {pending && <Loader2 className="size-4 animate-spin" />}
              Add note
            </Button>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

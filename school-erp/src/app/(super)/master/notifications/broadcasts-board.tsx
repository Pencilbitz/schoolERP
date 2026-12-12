'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Bell, Loader2, Plus, Save, Send, TriangleAlert, X } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import {
  cancelBroadcast,
  countBroadcastAudience,
  saveBroadcast,
  sendBroadcast,
} from '@/features/platform/notifications/actions';
import {
  saveBroadcastSchema,
  type SaveBroadcastInput,
} from '@/features/platform/notifications/schema';
import {
  AUDIENCE_LABELS,
  BROADCAST_STATUS_LABELS,
  estimateCost,
  isFrozen,
  type Broadcast,
} from '@/features/platform/notifications/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDateTime, formatNumber, formatRupees } from '@/lib/format';

/**
 * Messages to many schools at once.
 *
 * ── The count is shown before the button is pressed, from the same query ──
 * `countBroadcastAudience` calls `resolve_broadcast_audience` with
 * `p_commit => false` — the identical function the send runs with `true`. A
 * preview computed by a different query than the send is a preview that can be
 * wrong, and the one moment that matters is the dialog where somebody decides.
 *
 * The send then re-counts and refuses if the number moved. A school
 * provisioned in the minute somebody spent reading the dialog is harmless in a
 * newsletter and not harmless in an SMS blast whose cost was approved.
 */
export function BroadcastsBoard({
  broadcasts,
  plans,
  schools,
  canEdit,
  canSend,
}: {
  broadcasts: Broadcast[];
  plans: { code: string; name: string }[];
  schools: { id: string; label: string }[];
  canEdit: boolean;
  canSend: boolean;
}) {
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<Broadcast | null>(null);
  const [sending, setSending] = useState<Broadcast | null>(null);
  const [viewing, setViewing] = useState<Broadcast | null>(null);

  return (
    <>
      <ConsolePanel
        title="Broadcasts"
        hint="Written here, aimed at an audience, and recorded per school. Delivery is the platform's existing dispatcher."
        module="notifications"
        flush
        action={
          canEdit ? (
            <Button size="sm" onClick={() => setComposing(true)}>
              <Plus className="size-4" />
              Compose
            </Button>
          ) : undefined
        }
      >
        {broadcasts.length === 0 ? (
          <div className="p-5">
            <ConsoleEmpty
              icon={Bell}
              title="Nothing sent yet"
              description="A broadcast reaches many schools at once — a maintenance window, a price change, a new feature."
            />
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {broadcasts.map((b) => (
              <li key={b.id} className="p-4 sm:px-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{b.subject}</span>
                      <Badge
                        variant={
                          b.status === 'sent'
                            ? 'default'
                            : b.status === 'failed' || b.status === 'cancelled'
                              ? 'destructive'
                              : 'secondary'
                        }
                      >
                        {BROADCAST_STATUS_LABELS[b.status]}
                      </Badge>
                      <Badge variant="outline">{b.channel}</Badge>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{b.body}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {AUDIENCE_LABELS[b.audience]}
                      {b.audiencePlan ? ` · ${b.audiencePlan}` : ''}
                      {b.sentAt ? ` · sent ${formatDateTime(b.sentAt)}` : ''}
                      {b.counts.total > 0 &&
                        ` · ${formatNumber(b.counts.total)} recipients` +
                          (b.counts.skipped ? `, ${b.counts.skipped} with no address` : '')}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {b.counts.total > 0 && (
                      <Button size="sm" variant="ghost" onClick={() => setViewing(b)}>
                        Recipients
                      </Button>
                    )}
                    {canEdit && !isFrozen(b) && (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(b)}>
                        Edit
                      </Button>
                    )}
                    {canSend && (b.status === 'draft' || b.status === 'scheduled') && (
                      <Button size="sm" onClick={() => setSending(b)}>
                        <Send className="size-4" />
                        Send
                      </Button>
                    )}
                    {canEdit && (b.status === 'draft' || b.status === 'scheduled') && (
                      <CancelButton id={b.id} />
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </ConsolePanel>

      {composing && (
        <ComposeDialog plans={plans} schools={schools} onClose={() => setComposing(false)} />
      )}
      {editing && (
        <ComposeDialog
          broadcast={editing}
          plans={plans}
          schools={schools}
          onClose={() => setEditing(null)}
        />
      )}
      {sending && <SendDialog broadcast={sending} onClose={() => setSending(null)} />}
      {viewing && <RecipientsDialog broadcast={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function CancelButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await cancelBroadcast({ id });
          toastResult(result, 'Broadcast cancelled.');
          if (result.ok) router.refresh();
        })
      }
    >
      <X className="size-4" />
    </Button>
  );
}

function ComposeDialog({
  broadcast,
  plans,
  schools,
  onClose,
}: {
  broadcast?: Broadcast;
  plans: { code: string; name: string }[];
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<SaveBroadcastInput>({
    resolver: zodResolver(saveBroadcastSchema),
    defaultValues: {
      id: broadcast?.id ?? null,
      subject: broadcast?.subject ?? '',
      body: broadcast?.body ?? '',
      channel: broadcast?.channel ?? 'email',
      audience: broadcast?.audience ?? 'all',
      audiencePlan: broadcast?.audiencePlan ?? '',
      audienceSchools: broadcast?.audienceSchools ?? [],
      scheduledFor: broadcast?.scheduledFor ?? '',
    },
  });

  const channel = useWatch({ control: form.control, name: 'channel' });
  const audience = useWatch({ control: form.control, name: 'audience' });
  const body = useWatch({ control: form.control, name: 'body' }) ?? '';
  const picked = useWatch({ control: form.control, name: 'audienceSchools' }) ?? [];

  function onSubmit(values: SaveBroadcastInput) {
    start(async () => {
      const saved = handleActionResult(form, await saveBroadcast(values), {
        successMessage: broadcast ? 'Broadcast saved.' : 'Draft created.',
      });
      if (saved) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{broadcast ? 'Edit broadcast' : 'Compose a broadcast'}</DialogTitle>
          <DialogDescription>
            Saved as a draft. Nothing reaches anybody until it is sent, and the audience is
            resolved at that moment.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="subject"
                label="Subject"
                required
                className="sm:col-span-2"
              />
              <SelectField
                control={form.control}
                name="channel"
                label="Channel"
                required
                options={[
                  { value: 'email', label: 'Email' },
                  { value: 'sms', label: 'SMS — charged per message' },
                  { value: 'in_app', label: 'In-app notice' },
                ]}
              />
              <SelectField
                control={form.control}
                name="audience"
                label="Audience"
                required
                options={Object.entries(AUDIENCE_LABELS).map(([value, label]) => ({
                  value,
                  label,
                }))}
              />
              {audience === 'plan' && (
                <SelectField
                  control={form.control}
                  name="audiencePlan"
                  label="Which plan"
                  required
                  options={plans.map((p) => ({ value: p.code, label: p.name }))}
                />
              )}
            </FieldGroup>

            {audience === 'selected' && (
              /*
                The named-list picker.
                
                Offering "a named list" in the audience dropdown without a way
                to name the list is a path that validates, saves, and then
                resolves to nobody — the worst of the three possible failures,
                because it looks like it worked.
              */
              <div className="space-y-2">
                <Label>
                  Which schools{' '}
                  <span className="font-normal text-muted-foreground">
                    ({picked.length} selected)
                  </span>
                </Label>
                <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-md border p-3">
                  {schools.length === 0 && (
                    <p className="text-xs text-muted-foreground">No live schools.</p>
                  )}
                  {schools.map((school) => (
                    <label key={school.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={picked.includes(school.id)}
                        onCheckedChange={(checked) =>
                          form.setValue(
                            'audienceSchools',
                            checked
                              ? [...picked, school.id]
                              : picked.filter((id) => id !== school.id),
                            { shouldDirty: true },
                          )
                        }
                      />
                      {school.label}
                    </label>
                  ))}
                </div>
              </div>
            )}

            <TextAreaField
              control={form.control}
              name="body"
              label="Message"
              rows={channel === 'sms' ? 3 : 6}
              required
              description={
                channel === 'sms'
                  ? `${body.length}/160 characters — one SMS segment. Over 160 is billed as several.`
                  : undefined
              }
            />

            {channel === 'sms' && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <p className="text-xs text-muted-foreground">
                  SMS is charged per message. The send dialog shows the recipient count and the
                  estimated cost before anything goes out.
                </p>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                Save draft
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/** Count first, from the send's own query; then confirm against that number. */
function SendDialog({ broadcast, onClose }: { broadcast: Broadcast; onClose: () => void }) {
  const router = useRouter();
  const [count, setCount] = useState<number | null>(null);
  const [counting, startCounting] = useTransition();
  const [sending, startSending] = useTransition();

  function ask() {
    startCounting(async () => {
      const result = await countBroadcastAudience({ id: broadcast.id });
      if (result.ok) setCount(result.data.count);
      else toastResult(result);
    });
  }

  const cost = count === null ? 0 : estimateCost(broadcast.channel, count);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Send &ldquo;{broadcast.subject}&rdquo;?</DialogTitle>
          <DialogDescription>
            {AUDIENCE_LABELS[broadcast.audience]}, by {broadcast.channel}. Check the count first —
            it is read from the same query the send uses.
          </DialogDescription>
        </DialogHeader>

        {count === null ? (
          <Button onClick={ask} disabled={counting}>
            {counting && <Loader2 className="size-4 animate-spin" />}
            How many does this reach?
          </Button>
        ) : (
          <div className="space-y-2 rounded-md border p-3">
            <p className="text-sm">
              Reaches <strong>{formatNumber(count)}</strong> school{count === 1 ? '' : 's'}.
            </p>
            {cost > 0 && (
              <p className="text-sm text-amber-700 dark:text-amber-500">
                Estimated cost <strong>{formatRupees(cost)}</strong> at ₹0.20 a message.
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              Recipients are recorded per school. A school with no address on file is marked
              skipped rather than attempted.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button
            disabled={count === null || sending}
            onClick={() =>
              startSending(async () => {
                const result = await sendBroadcast({ id: broadcast.id, confirmCount: count ?? 0 });
                toastResult(result, 'Broadcast sent.');
                if (result.ok) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {sending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
            Send to {count === null ? '…' : formatNumber(count)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecipientsDialog({ broadcast, onClose }: { broadcast: Broadcast; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{broadcast.subject}</DialogTitle>
          <DialogDescription>
            {formatNumber(broadcast.counts.total)} recipients —{' '}
            {broadcast.counts.sent} sent, {broadcast.counts.queued} queued,{' '}
            {broadcast.counts.failed} failed, {broadcast.counts.skipped} skipped. Skipped means
            there was nobody to write to, which is a setup gap rather than a failure.
          </DialogDescription>
        </DialogHeader>

        <ul className="max-h-80 divide-y divide-border overflow-y-auto">
          {broadcast.recipients.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm">{r.schoolName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {r.address ?? 'no address on file'}
                  {r.error ? ` — ${r.error}` : ''}
                </p>
              </div>
              <Badge
                variant={
                  r.status === 'sent'
                    ? 'default'
                    : r.status === 'failed'
                      ? 'destructive'
                      : 'outline'
                }
              >
                {r.status}
              </Badge>
            </li>
          ))}
        </ul>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  CalendarClock,
  FileEdit,
  Loader2,
  Pencil,
  Send,
  Smartphone,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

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
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { PageHeader } from '@/components/shared/page-header';
import {
  createCommunication,
  deleteCommunication,
  sendCommunication,
  updateCommunication,
} from '@/features/communication/actions';
import {
  communicationSchema,
  type CommunicationInput,
} from '@/features/communication/schema';
import { Mailbox } from '@/features/communication/mailbox';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type {
  CommunicationAudience,
  CommunicationChannel,
  CommunicationRow,
  MessageLogRow,
  NotificationRow,
} from '@/types/database';

const CHANNEL_OPTIONS: { label: string; value: CommunicationChannel }[] = [
  { label: 'Push notification', value: 'push' },
  { label: 'Notice board', value: 'notice' },
  { label: 'SMS', value: 'sms' },
  { label: 'Email', value: 'email' },
];

const AUDIENCE_OPTIONS: { label: string; value: CommunicationAudience }[] = [
  { label: 'Everyone', value: 'all' },
  { label: 'Students', value: 'students' },
  { label: 'Parents', value: 'parents' },
  { label: 'Staff', value: 'staff' },
  { label: 'A specific class', value: 'class' },
];

export function CommunicationWorkspace({
  messages,
  classes,
  templates,
  alerts,
  alertsTotal,
  bell,
  addressed,
  senders,
  engagement,
  deviceCount,
  accountCount,
  seesEveryone,
  viewerId,
  canEdit,
  canDeleteAny,
}: {
  messages: CommunicationRow[];
  /** Notice id → likes and views (0651), for the notices that are up. */
  engagement: Record<string, { views: number; likes: number; liked: boolean }>;
  classes: { id: string; name: string; sections: { id: string; name: string }[] }[];
  templates: {
    id: string;
    name: string;
    title: string;
    body: string;
    channel: string;
    audience: string;
    dlt_template_id: string | null;
  }[];
  alerts: MessageLogRow[];
  /** How many automatic messages the year holds — `alerts` may be the newest of them. */
  alertsTotal: number;
  /** This person's own notification centre — the Inbox folder's first source. */
  bell: NotificationRow[];
  /** What this system sent to their own number or address — its second. */
  addressed: MessageLogRow[];
  /** profile id → display name, resolved by the page. */
  senders: Record<string, string>;
  deviceCount: number;
  /** People who can be reached IN the app — anyone who can sign in (0012 bell). */
  accountCount: number;
  /** Whether this person may read colleagues' campaigns, not just their own. */
  seesEveryone: boolean;
  /** Their profile id, so the filter can offer "Me" first. */
  viewerId: string;
  canEdit: boolean;
  /** Administrators only — everyone else may delete only what they wrote. */
  canDeleteAny: boolean;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<{ open: boolean; record: CommunicationRow | null }>({
    open: false,
    record: null,
  });
  const [sendingId, setSendingId] = useState<string | null>(null);
  // The card list confirmed in place, with a dialog per row. A table cannot —
  // one dialog is driven by whichever row asked for it.
  const [pendingSend, setPendingSend] = useState<CommunicationRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CommunicationRow | null>(null);

  /**
   * Whether a campaign is a NOTICE rather than a message.
   *
   * The same rule `Mailbox.isNotice` applies, because the figures up here and
   * the folders down there have to agree about what a notice is: a campaign
   * carrying only `notice` is a page the school put up, and one that is also
   * texted is a message that happens to stand on the board too.
   */
  const isNotice = (m: CommunicationRow) => {
    const channels = m.channels?.length ? m.channels : [m.channel];
    return channels.length > 0 && channels.every((channel) => channel === 'notice');
  };

  const sent = messages.filter((m) => m.status === 'sent');
  const delivered = sent.reduce((sum, m) => sum + m.delivered_count, 0);
  // A draft with a date on it is waiting to go out on its own; a draft without
  // one is waiting for somebody. They are counted apart because only one of
  // them is a thing anybody has to come back and do.
  //
  // And notices are counted apart from both, because Notices is a folder of
  // its own now: a tile reading "3 drafts" over a Drafts folder holding one is
  // the headline disagreeing with the list underneath it, which is the way
  // somebody stops trusting both.
  const drafts = messages.filter(
    (m) => m.status === 'draft' && !m.scheduled_for && !isNotice(m),
  ).length;
  const scheduled = messages.filter(
    (m) => m.status === 'draft' && m.scheduled_for && !isNotice(m),
  ).length;
  const noticesWaiting = messages.filter(
    (m) => m.status === 'draft' && isNotice(m),
  ).length;

  async function send(message: CommunicationRow) {
    setSendingId(message.id);
    const result = await sendCommunication(message.id);
    if (result.ok) {
      // A message held for approval has been delivered to nobody, and saying
      // "Sent to 0 devices" would read as a failure of the thing that just
      // worked. `outgoing` is how many were written down — the drain sends them
      // within about thirty seconds — so it does not claim delivery either.
      toastResult(
        result,
        result.data.queued
          ? 'Sent for approval. It goes out once somebody signs it off.'
          : `${result.data.outgoing} on their way.`,
      );
      // Over to Sent, where the message now is. This send is fired from a row
      // in Drafts, and refreshing alone made the row disappear out from under
      // the person who pressed the button — the message HAD gone out, but the
      // folder they were looking at is the one folder that can no longer show
      // it. A queued one is still a draft, so that stays put.
      //
      // A NOTICE does not move: Notices holds every state of one, so the row
      // the person is looking at simply changes its pill. Pushing them to Sent
      // would take them to a folder that deliberately excludes it.
      const notice =
        (message.channels?.length ? message.channels : [message.channel]).every(
          (channel) => channel === 'notice',
        );
      if (!result.data.queued && !notice) router.push('/communication?folder=sent');
    } else {
      toastResult(result);
    }
    setSendingId(null);
    router.refresh();
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* ── The page's own chrome ────────────────────────────────────────
          Compose lives HERE, top right, where every application in the world
          puts "new". It used to be a card in a left rail below four stat
          tiles: the page is called Compose & Send and its one verb was the
          sixth thing on it. */}
      <PageHeader
        title="SMS & Notices"
        description="Notices and campaigns to students, parents and staff."
        actions={
          canEdit ? (
            <Button asChild size="lg" className="h-12 gap-2.5 px-7 text-base font-semibold shadow-md">
              <Link href="/communication/compose">
                <Pencil className="size-5" aria-hidden />
                New message
              </Link>
            </Button>
          ) : undefined
        }
      />

      {/* ── What this school has sent ─────────────────────────────────────
          Three figures, not four. The folder tabs below already count the
          campaigns, the drafts and the scheduled, so repeating them up here
          was the same number twice on one screen; what the tabs cannot say is
          how many PEOPLE were reached, which is the only figure on the page
          that is about the outcome rather than the paperwork. */}
      <section aria-label="Communication summary">
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            {
              label: 'Delivered',
              value: delivered,
              icon: Send,
              // A hue each, not the module's pink three times: a row of
              // identical tiles is read as one block, and the eye has to
              // start at the label every time to tell them apart.
              chip: 'nav-chip [--nav-h:152]',
              hint: `Across ${sent.length} sent campaign${sent.length === 1 ? '' : 's'}`,
            },
            {
              label: 'Waiting to go out',
              value: drafts + scheduled + noticesWaiting,
              icon: scheduled > 0 ? CalendarClock : FileEdit,
              chip: 'nav-chip [--nav-h:38]',
              // Each part named only where it has something in it, and each
              // part naming the folder that holds it. A fixed three-clause
              // sentence would print "0 notices" on most screens in the
              // estate, which is noise standing where a fact should be.
              hint:
                drafts + scheduled + noticesWaiting > 0
                  ? [
                      drafts > 0 && `${drafts} draft${drafts === 1 ? '' : 's'}`,
                      scheduled > 0 && `${scheduled} scheduled`,
                      noticesWaiting > 0 &&
                        `${noticesWaiting} notice${noticesWaiting === 1 ? '' : 's'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Nothing left unsent',
            },
            {
              /**
               * ── What this tile used to say, and why it was wrong ────────
               *
               * It read "Registered devices — Nobody has the app yet, every
               * send costs", and on a school whose entire staff holds accounts
               * it reported ZERO. Both halves were misleading.
               *
               * A registered device is what takes a PUSH: a ping on a phone,
               * which needs that person to have granted their browser
               * permission. An ACCOUNT is what takes the in-app copy, and
               * since a campaign began writing `notifications` for every
               * recipient with a login, anybody who can sign in can open the
               * app and read what was sent — free, no device, nothing to
               * install. "Every send costs" stopped being true then.
               *
               * So the number is the people who can be reached, and the hint
               * is how many of them will also get a ping on a device.
               */
              label: 'Can be notified',
              value: accountCount,
              icon: Smartphone,
              chip: 'nav-chip [--nav-h:292]',
              hint:
                accountCount === 0
                  ? 'No accounts yet — create logins to notify people in the app'
                  : deviceCount > 0
                    ? `In the app, free · ${deviceCount} device${deviceCount === 1 ? '' : 's'} also get a push`
                    : 'In the app, free · no devices registered for push yet',
            },
          ].map((tile) => (
            <div
              key={tile.label}
              className="flex min-w-0 items-start gap-3 rounded-none border border-card-border bg-card p-4 shadow-xs sm:flex-col sm:p-5 xl:flex-row"
            >
              <span
                className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${tile.chip}`}
              >
                <tile.icon className="size-[1.125rem]" aria-hidden />
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-muted-foreground">{tile.label}</p>
                <p className="text-3xl leading-none font-semibold tracking-tight tabular-nums">
                  {tile.value}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">{tile.hint}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <Mailbox
        messages={messages}
        alerts={alerts}
        alertsTotal={alertsTotal}
        bell={bell}
        addressed={addressed}
        senders={senders}
        engagement={engagement}
        seesEveryone={seesEveryone}
        viewerId={viewerId}
        canEdit={canEdit}
        canDeleteAny={canDeleteAny}
        sendingId={sendingId}
        onEdit={(message) => setDialog({ open: true, record: message })}
        onSend={setPendingSend}
        onDelete={setPendingDelete}
      />

      <ConfirmDialog
        open={pendingSend !== null}
        onOpenChange={(next) => !next && setPendingSend(null)}
        title={pendingSend ? `Send \u201c${pendingSend.title}\u201d?` : 'Send?'}
        description="Once sent, the message cannot be edited or recalled."
        confirmLabel="Send now"
        onConfirm={async () => {
          if (pendingSend) await send(pendingSend);
          setPendingSend(null);
        }}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => !next && setPendingDelete(null)}
        title={pendingDelete ? `Delete \u201c${pendingDelete.title}\u201d?` : 'Delete?'}
        description="It is removed from the log. Messages already delivered are not recalled."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (pendingDelete) {
            toastResult(await deleteCommunication(pendingDelete.id), 'Message deleted.');
            router.refresh();
          }
          setPendingDelete(null);
        }}
      />

      <MessageDialog
        open={dialog.open}
        record={dialog.record}
        classes={classes}
        templates={templates}
        onClose={() => setDialog({ open: false, record: null })}
      />
    </div>
  );
}

function MessageDialog({
  open,
  record,
  classes,
  templates,
  onClose,
}: {
  open: boolean;
  record: CommunicationRow | null;
  classes: { id: string; name: string; sections: { id: string; name: string }[] }[];
  templates: {
    id: string;
    name: string;
    title: string;
    body: string;
    channel: string;
    audience: string;
  }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<CommunicationInput>({
    resolver: zodResolver(communicationSchema),
    values: {
      title: record?.title ?? '',
      body: record?.body ?? '',
      /**
       * The quick composer sends ONE channel through `deliverCampaign`, which
       * carries SMS, email and notice only — WhatsApp arrived in 0144 and is
       * routed by the segment cascade instead. A WhatsApp campaign therefore
       * has no representation in this form; opening one here falls back to
       * push rather than offering a channel this dialog cannot actually send.
       * It is unreachable in practice — WhatsApp campaigns are always composed
       * in the wizard, which owns its own editor — but the narrowing is
       * explicit rather than cast away.
       */
      channel: record && record.channel !== 'whatsapp' ? record.channel : 'push',
      audience: record?.audience ?? 'all',
      class_id: record?.class_id ?? '',
      section_id: record?.section_id ?? '',
      class_name: record?.class_name ?? '',
      section: record?.section ?? '',
    },
  });

  // `useWatch`, not `form.watch` — the latter returns a function React Compiler
  // cannot memoise, so the whole component drops out of memoisation.
  const audience = useWatch({ control: form.control, name: 'audience' });
  const chosenClass = useWatch({ control: form.control, name: 'class_id' });

  /** Whether this draft was written in the composer rather than in here. */
  const composed = Array.isArray(record?.segments) && record.segments.length > 0;

  function onSubmit(values: CommunicationInput) {
    startTransition(async () => {
      const result = record
        ? await updateCommunication(record.id, values)
        : await createCommunication(values);
      if (handleActionResult(form, result, { successMessage: 'Message saved as a draft.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit message' : 'New message'}</DialogTitle>
          <DialogDescription>
            Saved as a draft first, so you can review it before anything is delivered.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="title"
              label="Title"
              placeholder="Parent-teacher meeting"
              required
            />
            <TextAreaField
              control={form.control}
              name="body"
              label="Message"
              rows={5}
              required
              placeholder="The PTM is scheduled for Saturday, 10 AM in the main hall."
            />
            {/* ── Composed in the wizard? Then these two do nothing ──────
                `sendCommunication` reads `segments` and `channels` for any
                campaign that has them and never looks at `channel` or
                `audience` — so offering the old pair here is two controls
                that appear to redirect a message and cannot. Now that the
                composer can save drafts, that is a trap somebody will walk
                into. The wording stays editable, which is the thing a draft
                is usually reopened for; the audience is changed by opening
                it in the composer. */}
            {composed ? (
              <div className="rounded-lg border border-border bg-surface/50 p-3">
                <p className="text-sm font-medium">Goes out as it was composed</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  This message carries the groups and the delivery route chosen in the
                  composer, and they are what it will be sent on. Only the wording is
                  edited here.
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-1.5">
                  {(record?.channels?.length ? record.channels : [record?.channel]).map(
                    (entry) =>
                      entry ? (
                        <Badge key={entry} variant="secondary">
                          {CHANNEL_OPTIONS.find((option) => option.value === entry)?.label ??
                            entry}
                        </Badge>
                      ) : null,
                  )}
                  {record?.mode === 'smart' && <Badge variant="info">Cheapest first</Badge>}
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  control={form.control}
                  name="channel"
                  label="Channel"
                  options={CHANNEL_OPTIONS}
                  required
                />
                <SelectField
                  control={form.control}
                  name="audience"
                  label="Audience"
                  options={AUDIENCE_OPTIONS}
                  required
                />
              </div>
            )}

            {/* Start from a saved notice rather than retyping it — which is
                where a wrong date gets sent to four hundred families. Picking
                one fills the boxes and leaves them editable: the body that is
                SENT is the one on screen, so an edited template is an edited
                message and not a silent mismatch with its DLT registration. */}
            {templates.length > 0 && (
              <div className="rounded-lg border border-border p-3">
                <p className="text-sm font-medium">Start from a template</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {templates.map((template) => (
                    <button
                      key={template.id}
                      type="button"
                      className="rounded-md border border-input px-2.5 py-1 text-xs hover:bg-muted"
                      onClick={() => {
                        form.setValue('title', template.title);
                        form.setValue('body', template.body);
                        // A composed draft is sent on its own segments and
                        // channels; writing the template's single channel and
                        // audience onto it would leave the row disagreeing
                        // with itself about where the message is going.
                        if (composed) return;
                        form.setValue('channel', template.channel as CommunicationInput['channel']);
                        form.setValue(
                          'audience',
                          template.audience as CommunicationInput['audience'],
                        );
                      }}
                    >
                      {template.name}
                    </button>
                  ))}
                </div>
              </div>
            )}


            {/* Addressed by id, not by name: renaming a class must not make
                every campaign to it quietly address nobody. The names travel
                alongside so the sent record still reads years later. */}
            {!composed && audience === 'class' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  control={form.control}
                  name="class_id"
                  label="Class"
                  options={classes.map((row) => ({ label: row.name, value: row.id }))}
                  required
                  onValueChange={(value) => {
                    form.setValue(
                      'class_name',
                      classes.find((row) => row.id === value)?.name ?? '',
                    );
                    // A section belongs to a class; changing the class cannot
                    // leave last class's section selected.
                    form.setValue('section_id', '');
                    form.setValue('section', '');
                  }}
                />
                <SelectField
                  control={form.control}
                  name="section_id"
                  label="Section"
                  options={(classes.find((row) => row.id === chosenClass)?.sections ?? []).map(
                    (row) => ({ label: row.name, value: row.id }),
                  )}
                  allowClear
                  clearLabel="Every section"
                  onValueChange={(value) => {
                    const found = classes
                      .find((row) => row.id === chosenClass)
                      ?.sections.find((row) => row.id === value);
                    form.setValue('section', found?.name ?? '');
                  }}
                />
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save draft
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

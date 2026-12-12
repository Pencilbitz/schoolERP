'use client';

import { Loader2 } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ReportCardButton } from '@/features/exams/report-card-button';
import { notifyResults, publishResults } from '@/features/exams/publish-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';

export interface PublishTarget {
  key: string;
  classId: string;
  sectionId: string | null;
  label: string;
  /** How many children are on this roll, and how many have a result. */
  roll: number;
  withResults: number;
  status: 'published' | 'unpublished' | null;
  publishedAt: string | null;
  unpublishedAt: string | null;
  reason: string | null;
  /** §6's notification — when the families were last told, if ever. */
  notifiedAt: string | null;
  /** When the card becomes visible. Null means it already is (0140). */
  releaseAt: string | null;
  /** Which design was stamped on the release. */
  templateId: string | null;
  /** A message queued but not yet sent, so nobody sends a second copy. */
  queuedFor: string | null;
  /**
   * True when this section is covered by a WHOLE-CLASS publication rather than
   * one of its own — see `publish-targets.ts`.
   *
   * It is not the same state as "released", and the difference is the whole
   * reason it is a flag: a class-wide row cannot be withdrawn for one section,
   * and publishing this section on top of it writes a second row that wins the
   * database's own ordering and silently supersedes the first.
   */
  viaWholeClass: boolean;
}

const CHANNELS = [
  {
    id: 'sms' as const,
    label: 'SMS',
    hint: 'To the guardian number on the parent record, or the number on the child.',
  },
  {
    id: 'email' as const,
    label: 'Email',
    hint: 'Can carry the report card itself.',
  },
  {
    id: 'app' as const,
    label: 'Parent portal',
    hint: 'The bell inside the app. Costs nothing and cannot bounce.',
  },
];

/** `datetime-local` wants a local wall clock, not an ISO instant. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  const offset = at.getTimezoneOffset() * 60_000;
  return new Date(at.getTime() - offset).toISOString().slice(0, 16);
}

function isFuture(iso: string | null): boolean {
  return Boolean(iso && Date.parse(iso) > Date.now());
}

/**
 * Releasing results, class-section by class-section — §6.
 *
 * ── Why the counts are shown next to the button ───────────────────────────
 * "Publish 5A" is irreversible in the only sense that matters: the families
 * have seen it. The one thing that stops a school releasing a half-entered
 * class is knowing it is half-entered, so the roll and the number of children
 * who actually have a result sit next to the button rather than on another
 * screen.
 *
 * ── Why releasing and telling are two buttons and two dialogs ─────────────
 * They are two decisions with different costs. A release is free and reversible
 * within a minute; four hundred text messages are neither. Folding them into
 * one button would mean either sending without asking or releasing without
 * sending, and schools do both on purpose.
 */
export function PublishPanel({
  examId,
  targets,
  canPublish,
  publishableKeys = null,
  examClosed,
  templates,
}: {
  examId: string;
  targets: PublishTarget[];
  /** True when the `exams:approve` grant covers every class in the school. */
  canPublish: boolean;
  /**
   * The class-sections this person may release when the grant alone does not
   * say so — a class teacher's own, under 0578's `class_teacher` mode. `null`
   * means `canPublish` already answered; an empty array means none.
   */
  publishableKeys?: string[] | null;
  examClosed: boolean;
  templates: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  /**
   * May this class-section be released by the person looking at it? (0578)
   *
   * Asked per row rather than once for the screen, so a class teacher is
   * offered their own class and nothing else — never a button their own
   * server will refuse.
   */
  const allowedKeys = useMemo(
    () => (publishableKeys ? new Set(publishableKeys) : null),
    [publishableKeys],
  );
  const mayRelease = useCallback(
    (target: PublishTarget) => canPublish || Boolean(allowedKeys?.has(target.key)),
    [canPublish, allowedKeys],
  );

  const [withdrawing, setWithdrawing] = useState<PublishTarget | null>(null);
  const [reason, setReason] = useState('');

  const [releasing, setReleasing] = useState<PublishTarget | null>(null);
  const [design, setDesign] = useState('auto');
  const [releaseAt, setReleaseAt] = useState('');
  /**
   * §6's notification, folded into the release.
   *
   * Releasing and telling were two buttons, and a school that pressed only the
   * first got a card sitting in a portal nobody had been told to open. The
   * separation exists for the case where it is genuinely wanted — a card put up
   * quietly, families told at assembly — so it stays available as its own
   * button. It is simply no longer the DEFAULT to forget.
   */
  const [tellOnRelease, setTellOnRelease] = useState(true);

  const [telling, setTelling] = useState<PublishTarget | null>(null);
  const [channels, setChannels] = useState<('sms' | 'email' | 'app')[]>(['sms', 'app']);
  const [includeMarks, setIncludeMarks] = useState(false);
  const [attachCard, setAttachCard] = useState(false);
  const [sendAt, setSendAt] = useState('');

  const openRelease = (target: PublishTarget) => {
    setDesign(target.templateId ?? 'auto');
    setReleaseAt(toLocalInput(target.releaseAt));
    // Already told? Then this is a re-release, and telling again is a decision
    // rather than a default — it puts a second message on every family's phone.
    setTellOnRelease(!target.notifiedAt);
    setReleasing(target);
  };

  const openTell = (target: PublishTarget) => {
    setChannels(['sms', 'app']);
    setIncludeMarks(false);
    setAttachCard(false);
    // A card scheduled for Monday defaults its message to Monday, because
    // telling a family before they can look is the mistake this prevents.
    setSendAt(isFuture(target.releaseAt) ? toLocalInput(target.releaseAt) : '');
    setTelling(target);
  };

  const toggle = (id: 'sms' | 'email' | 'app') =>
    setChannels((current) =>
      current.includes(id) ? current.filter((row) => row !== id) : [...current, id],
    );

  const release = (target: PublishTarget) =>
    start(async () => {
      const scheduled = releaseAt.length > 0;
      const done = toastResult(
        await publishResults({
          exam_id: examId,
          class_id: target.classId,
          section_id: target.sectionId,
          publish: true,
          reason: '',
          template_id: design === 'auto' ? null : design,
          release_at: releaseAt || null,
        }),
        scheduled
          ? `${target.label} will be released on ${new Date(releaseAt).toLocaleString()}.`
          : `${target.label} released.`,
      );

      if (!done) return;

      /**
       * The message goes out only once the release has actually landed, and
       * it carries the SAME instant — a family told at nine about a card that
       * appears at noon opens the portal to nothing and rings the office.
       *
       * A failure here is reported and does not undo the release: the results
       * are out, which is true and useful, and "Tell the families" is still on
       * the row to try again. Withdrawing a correct release because an SMS
       * gateway was down would be the worse of the two.
       */
      if (tellOnRelease) {
        const told = await notifyResults({
          exam_id: examId,
          class_id: target.classId,
          section_id: target.sectionId,
          resend: Boolean(target.notifiedAt),
          channels: ['sms', 'app'],
          include_marks: false,
          attach_card: false,
          schedule_for: releaseAt || null,
        });

        toastResult(
          told,
          told.ok
            ? told.data.queued
              ? `${told.data.families} ${told.data.families === 1 ? 'family' : 'families'} will be told when it opens.`
              : `${told.data.sent} message${told.data.sent === 1 ? '' : 's'} sent to ${told.data.families} ${told.data.families === 1 ? 'family' : 'families'}.`
            : undefined,
        );
      }

      setReleasing(null);
      router.refresh();
    });

  const tell = (target: PublishTarget) =>
    start(async () => {
      const result = await notifyResults({
        exam_id: examId,
        class_id: target.classId,
        section_id: target.sectionId,
        resend: Boolean(target.notifiedAt),
        channels,
        include_marks: includeMarks,
        attach_card: attachCard,
        schedule_for: sendAt || null,
      });
      toastResult(
        result,
        result.ok
          ? result.data.queued
            ? `Queued for ${result.data.families} ${result.data.families === 1 ? 'family' : 'families'} on ${new Date(sendAt).toLocaleString()}.`
            : `${target.label}: ${result.data.sent} message${result.data.sent === 1 ? '' : 's'} sent to ${result.data.families} ${result.data.families === 1 ? 'family' : 'families'}` +
              (result.data.failed ? `, ${result.data.failed} failed` : '') +
              (result.data.skipped ? `, ${result.data.skipped} skipped` : '')
          : undefined,
      );
      if (result.ok) {
        setTelling(null);
        router.refresh();
      }
    });

  const withdraw = (target: PublishTarget, why: string) =>
    start(async () => {
      const done = toastResult(
        await publishResults({
          exam_id: examId,
          class_id: target.classId,
          section_id: target.sectionId,
          publish: false,
          reason: why,
        }),
        `${target.label} withdrawn.`,
      );
      if (done) {
        setWithdrawing(null);
        setReason('');
        router.refresh();
      }
    });

  return (
    <>
      {!examClosed && (
        <p className="rounded-lg border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
          Marks are still open for this assessment. Close entry before releasing anything — a card
          printed from an open exam hands a family a number a teacher may change that afternoon.
        </p>
      )}

      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Class</th>
              <th className="px-3 py-2 font-medium">Results ready</th>
              <th className="px-3 py-2 font-medium">Portal</th>
              <th className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {targets.map((target) => {
              const scheduled = target.status === 'published' && isFuture(target.releaseAt);
              return (
                <tr key={target.key} className="border-t border-border">
                  <td className="px-3 py-2 font-medium">{target.label}</td>
                  <td className="px-3 py-2">
                    <span className="tabular-nums">
                      {target.withResults} of {target.roll}
                    </span>
                    {target.withResults < target.roll && (
                      <span className="ml-2 text-xs text-warning-strong">
                        {target.roll - target.withResults} without a result
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {scheduled ? (
                      <div>
                        <Badge variant="outline">Scheduled</Badge>
                        <span className="ml-2 text-xs text-muted-foreground">
                          visible {formatDateTime(target.releaseAt!)}
                        </span>
                        {target.queuedFor && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            · message queued {formatDateTime(target.queuedFor)}
                          </span>
                        )}
                      </div>
                    ) : target.status === 'published' ? (
                      <div>
                        {/*
                          A section covered by its CLASS's publication is
                          released — `exam_result_published()` answers true for
                          every child in it — but it has no row of its own, so
                          it cannot be withdrawn or re-told on its own either.
                          Saying "Published" flat would invite both.
                        */}
                        <Badge variant="secondary">
                          {target.viaWholeClass ? 'Released with the class' : 'Published'}
                        </Badge>
                        {target.publishedAt && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            {formatDateTime(target.publishedAt)}
                          </span>
                        )}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {target.notifiedAt
                            ? `· families told ${formatDateTime(target.notifiedAt)}`
                            : target.queuedFor
                              ? `· message queued ${formatDateTime(target.queuedFor)}`
                              : '· families not told yet'}
                        </span>
                      </div>
                    ) : target.status === 'unpublished' ? (
                      <div>
                        <Badge variant="outline">Withdrawn</Badge>
                        {target.reason && (
                          <span className="ml-2 text-xs text-muted-foreground">
                            {target.reason}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">Not released</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-2">
                      {examClosed && (
                        <ReportCardButton
                          examId={examId}
                          classId={target.classId}
                          sectionId={target.sectionId}
                        />
                      )}
                      {/*
                        Every act below works on the publication ROW. A section
                        covered by its class's row owns none, so telling,
                        re-dating or withdrawing from here would act on the
                        whole class while reading as if it acted on one
                        section. Those belong to the class, and the class line
                        is where they are offered.
                      */}
                      {mayRelease(target) && target.status === 'published' && !target.viaWholeClass && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending}
                          onClick={() => openTell(target)}
                          title="Choose how the families are told, and whether the message carries the marks."
                        >
                          {target.notifiedAt ? 'Tell again' : 'Tell the families'}
                        </Button>
                      )}
                      {mayRelease(target) && target.viaWholeClass && (
                        <span className="text-xs text-muted-foreground">
                          Withdraw or re-tell from the whole class
                        </span>
                      )}

                      {mayRelease(target) &&
                        !target.viaWholeClass &&
                        (target.status === 'published' ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => openRelease(target)}
                            >
                              {scheduled ? 'Reschedule' : 'Change design'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={pending}
                              onClick={() => setWithdrawing(target)}
                            >
                              Withdraw
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            disabled={pending || !examClosed || target.withResults === 0}
                            /*
                              A disabled button with no reason is the screen
                              somebody files a bug about. Both refusals are
                              stated, and "no results" is the one that used to
                              be wrong as well as unexplained — a class examined
                              wholly on graded subjects read 0 of 38 with all 38
                              keyed, because the count only ever looked at the
                              numeric roll-up. See `publish-targets.ts`.
                            */
                            title={
                              !examClosed
                                ? 'Close entry for this assessment before releasing anything.'
                                : target.withResults === 0
                                  ? 'No child in this class has a result yet — key and save the marks first.'
                                  : undefined
                            }
                            onClick={() => openRelease(target)}
                          >
                            Publish
                          </Button>
                        ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Releasing — which design, and from when                            */}
      {/* ------------------------------------------------------------------ */}
      <Dialog open={releasing !== null} onOpenChange={(open) => !open && setReleasing(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Release {releasing?.label}</DialogTitle>
            <DialogDescription>
              The card the family sees is the design chosen here, kept as it is even if the
              templates are edited afterwards.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Report card design</Label>
              <Select value={design} onValueChange={setDesign}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="auto">Choose automatically</SelectItem>
                  {templates.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                Automatic picks the most specific design for this assessment and class — the one
                the print button already uses.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="release-at">Visible to families from</Label>
              <Input
                id="release-at"
                type="datetime-local"
                value={releaseAt}
                onChange={(event) => setReleaseAt(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Leave empty to release now. A time in the future keeps the cards hidden until then
                — nothing has to run at that moment for them to appear.
              </p>
            </div>

            {templates.length === 0 && (
              <p className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
                No report card has been designed yet. The results will be released, but the portal
                will show a plain list until a card exists under Settings → Report Card.
              </p>
            )}

            {/*
              The tick and its words are siblings paired by `htmlFor`, not a
              `<label>` wrapping the tick: Radix renders a button, a label
              forwards activation to the control it wraps, and the two loop
              until the tab stops answering. See `board-atoms.tsx`.
            */}
            <div className="flex items-start gap-3 rounded-md border border-border px-3 py-3">
              <Checkbox
                id="release-tell"
                checked={tellOnRelease}
                onCheckedChange={(value) => setTellOnRelease(value === true)}
              />
              <label htmlFor="release-tell" className="cursor-pointer">
                <span className="text-sm font-medium">
                  Tell the families straight away
                </span>
                <span className="block text-xs text-muted-foreground">
                  One message per child, by SMS and in the app, at the moment the card opens.
                  Without the marks — turn those on from &ldquo;Tell the families&rdquo; if the
                  school wants them in the message itself.
                </span>
              </label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setReleasing(null)}>
              Cancel
            </Button>
            <Button disabled={pending} onClick={() => releasing && release(releasing)}>
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {releaseAt
                ? tellOnRelease
                  ? 'Schedule and tell the families'
                  : 'Schedule'
                : tellOnRelease
                  ? 'Release and tell the families'
                  : 'Release now'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------------ */}
      {/* Telling the families — by which route, carrying what               */}
      {/* ------------------------------------------------------------------ */}
      <Dialog open={telling !== null} onOpenChange={(open) => !open && setTelling(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Tell the families — {telling?.label}</DialogTitle>
            <DialogDescription>
              One message per child, to that child&apos;s own guardian. Nobody is sent anybody
              else&apos;s result.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label>How to send it</Label>
              {CHANNELS.map((channel) => (
                <div
                  key={channel.id}
                  className="flex items-start gap-3 rounded-md border border-border px-3 py-2"
                >
                  <Checkbox
                    id={`send-channel-${channel.id}`}
                    checked={channels.includes(channel.id)}
                    onCheckedChange={() => toggle(channel.id)}
                  />
                  <label htmlFor={`send-channel-${channel.id}`} className="cursor-pointer">
                    <span className="text-sm font-medium">{channel.label}</span>
                    <span className="block text-xs text-muted-foreground">{channel.hint}</span>
                  </label>
                </div>
              ))}
            </div>

            <div className="space-y-2 rounded-md border border-border px-3 py-3">
              <div className="flex items-start gap-3">
                <Checkbox
                  id="send-marks"
                  checked={includeMarks}
                  onCheckedChange={(value) => setIncludeMarks(value === true)}
                />
                <label htmlFor="send-marks" className="cursor-pointer">
                  <span className="text-sm font-medium">Put the marks in the message</span>
                  <span className="block text-xs text-muted-foreground">
                    Reaches a parent with no smartphone — and also whoever is holding the phone.
                    Off by default for that reason.
                  </span>
                </label>
              </div>

              <div className="flex items-start gap-3">
                <Checkbox
                  id="send-card"
                  checked={attachCard}
                  disabled={!channels.includes('email')}
                  onCheckedChange={(value) => setAttachCard(value === true)}
                />
                <label htmlFor="send-card" className="cursor-pointer">
                  <span className="text-sm font-medium">Email the report card itself</span>
                  <span className="block text-xs text-muted-foreground">
                    The released design, with this one child&apos;s marks merged into it.
                  </span>
                </label>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="send-at">Send at</Label>
              <Input
                id="send-at"
                type="datetime-local"
                value={sendAt}
                onChange={(event) => setSendAt(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Leave empty to send now.
                {isFuture(telling?.releaseAt ?? null) &&
                  ' These cards are not visible until ' +
                    formatDateTime(telling!.releaseAt!) +
                    ', so a message sent before then would point at nothing.'}
              </p>
            </div>

            {telling?.notifiedAt && (
              <p className="rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-xs">
                These families were already told {formatDateTime(telling.notifiedAt)}. Sending
                again delivers a second copy.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setTelling(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending || channels.length === 0}
              onClick={() => telling && tell(telling)}
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              {sendAt ? 'Queue it' : 'Send now'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------------------ */}
      {/* Withdrawing                                                        */}
      {/* ------------------------------------------------------------------ */}
      <Dialog open={withdrawing !== null} onOpenChange={(open) => !open && setWithdrawing(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Withdraw {withdrawing?.label}</DialogTitle>
            <DialogDescription>
              The card disappears from the parent portal until it is released again. Families who
              have already looked will have seen it, so say what was wrong — the reason is kept.
            </DialogDescription>
          </DialogHeader>

          <Textarea
            rows={3}
            value={reason}
            placeholder="What needs correcting?"
            onChange={(event) => setReason(event.target.value)}
          />

          <DialogFooter>
            <Button variant="ghost" onClick={() => setWithdrawing(null)}>
              Cancel
            </Button>
            <Button
              disabled={pending || reason.trim().length < 3}
              onClick={() => withdrawing && withdraw(withdrawing, reason)}
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Withdraw
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

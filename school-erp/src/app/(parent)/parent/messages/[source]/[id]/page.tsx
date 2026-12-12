import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import {
  ArrowLeft,
  Bell,
  CircleCheck,
  CircleSlash,
  Mail,
  MessageCircle,
  MessageSquare,
  TriangleAlert,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { PortalPanel, type PanelTone } from '@/features/parents/portal-panel';
import { MessageOpened } from '@/features/parents/message-opened';
import {
  findMessage,
  type PortalMessage,
  type PortalMessageChannel,
  type PortalMessageState,
} from '@/features/parents/message-history';
import { formatSchoolDateTime } from '@/features/parents/portal-clock';
import { requireParentPage } from '@/lib/auth/parent-session';
import { cn } from '@/lib/utils';

interface Props {
  params: Promise<{ source: string; id: string }>;
}

export const metadata: Metadata = { title: 'Message' };

/**
 * One message, opened.
 *
 * ── Why the list navigates here instead of expanding ──────────────────────
 * The same answer the staff reader reached, for the same reasons. A message is
 * a thing a family COMES BACK TO: read out to the office on the phone when a
 * due date is disputed, opened again in March, sent to the other parent. An
 * expander inside a list can do none of that — it has no address, so it cannot
 * be bookmarked or linked, and it is trapped inside whichever filter happened
 * to reveal it. Every mail client in the world settles this the same way.
 *
 * It also fixes the register. A row that printed four paragraphs made every row
 * a different height and nothing in the list lined up; now the row says which
 * message it is and this page says what it said.
 *
 * ── Why one route for both tables ─────────────────────────────────────────
 * `source` says which. A delivery attempt and a bell item are stored apart
 * because they ARE different — one has an address and a gateway's verdict, one
 * has an owner and a read receipt — but the act of READING them is identical,
 * and two routes would be two layouts drifting apart.
 */

const CHANNELS: Record<
  PortalMessageChannel,
  {
    label: string;
    icon: typeof Mail;
    chip: string;
    tone: PanelTone;
    sentTo: string;
  }
> = {
  app: {
    label: 'App notification',
    icon: Bell,
    chip: 'nav-chip [--nav-h:292]',
    tone: 'violet',
    sentTo: 'Shown in the portal',
  },
  sms: {
    label: 'Text message',
    icon: MessageSquare,
    chip: 'nav-chip [--nav-h:38]',
    tone: 'amber',
    sentTo: 'Sent to your number',
  },
  email: {
    label: 'Email',
    icon: Mail,
    chip: 'nav-chip [--nav-h:228]',
    tone: 'sky',
    sentTo: 'Sent to your address',
  },
  whatsapp: {
    label: 'WhatsApp',
    icon: MessageCircle,
    chip: 'nav-chip [--nav-h:152]',
    tone: 'emerald',
    sentTo: 'Sent to your number',
  },
};

/**
 * The verdict, said in full.
 *
 * Longer than the list's badge on purpose. A badge has to fit a column and a
 * family reading it in a list only needs to know whether to worry; somebody who
 * has opened the message is asking the next question, and the next question is
 * always "so was I told or not".
 */
const STATES: Record<
  PortalMessageState,
  { label: string; chip: string; icon: typeof Mail; says: string }
> = {
  received: {
    label: 'In your app',
    chip: 'bg-info-subtle text-info-strong',
    icon: Bell,
    says: 'The school posted this to your portal. Nothing was sent to your phone or your mailbox for it.',
  },
  accepted: {
    label: 'Sent',
    chip: 'bg-success-subtle text-success-strong',
    icon: CircleCheck,
    says: 'Your network or mail provider accepted this message. That is as far as the school can see — it is not proof the message was opened.',
  },
  failed: {
    label: 'Did not reach you',
    chip: 'bg-destructive-subtle text-destructive',
    icon: TriangleAlert,
    says: 'This message was refused and did not get to you. The school has the same record, so the office can be asked about it.',
  },
  not_sent: {
    label: 'Not sent',
    chip: 'bg-warning-subtle text-warning-strong',
    icon: CircleSlash,
    says: 'Nothing was attempted on this channel, so there was nothing for you to receive.',
  },
};

/**
 * One fact, as a label over its value.
 *
 * A definition list rather than a table: the facts differ per message — a bell
 * item has no address and an alert has no child — and a table with blank cells
 * reads as missing data rather than as a question that does not arise here.
 */
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  );
}

export default async function ParentMessagePage({ params }: Props) {
  await requireParentPage('parent_messages');
  const { source, id } = await params;

  const message: PortalMessage | null = await findMessage(source, id);

  /*
   * 404, not 403, and the same answer for three different misses — a message
   * belonging to another family, a message older than the window, and a uuid
   * somebody typed. "That exists but is not yours" is itself a disclosure, and
   * `findMessage` is built so this page cannot tell the three apart either.
   */
  if (!message) notFound();

  const channel = CHANNELS[message.channel];
  const state = STATES[message.state];
  const StateGlyph = state.icon;

  return (
    <>
      {/* A bell item is read once it has been opened — which is here, and not
          when the list prefetched the page. */}
      {message.source === 'app' && message.unread && <MessageOpened id={message.id} />}

      <PageHeader
        title={message.title}
        /*
          The school's clock, not the server's.

          This said `formatDateTime`, which is date-fns `format` — the RUNTIME's
          zone — and this page is a server component. Nothing sets `TZ` here, so
          on Vercel every time on it was UTC: a reminder sent at 8:52 am IST read
          "3:22 AM", and anything sent after 18:30 IST was dated the day before.
          The list this page was opened from is a client component and said 8:52
          am, so the two halves of one screen disagreed about the only fact a
          family comes here to settle. See `formatSchoolDateTime`.
        */
        description={`${channel.label} · ${formatSchoolDateTime(message.at)}`}
        badge={
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold',
              state.chip,
            )}
          >
            <StateGlyph className="size-3.5" aria-hidden />
            {state.label}
          </span>
        }
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/parent/messages">
              <ArrowLeft className="size-4" aria-hidden />
              All messages
            </Link>
          </Button>
        }
      />

      {/* Stacked, not columned.
          The obvious layout is the message beside its facts, and it was tried:
          most of these messages are one sentence, so the left column finished
          two lines in while the right ran four panels deep, and the page read
          as a column of facts with an accident beside it. Top to bottom is also
          the order the questions arrive in — what did it say, did it reach me,
          and then the particulars — so the message takes the full width and the
          two reference panels share the row beneath it. */}
      <div className="space-y-4">
        <PortalPanel
          tone={channel.tone}
          icon={channel.icon}
          title="The message"
          hint={
            message.attempts > 1
              ? `The school tried to send this ${message.attempts} times that day.`
              : channel.sentTo
          }
        >
          {message.body ? (
            // `whitespace-pre-line` because the body is plain text that was
            // composed with its own line breaks — an SMS signs off on its own
            // line, and reflowing it would be rewriting what was sent.
            <p className="text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
              {message.body}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {/* The withheld ones — see `familyVisibleBody`.

                  This comment used to say a passcode never enters the log at
                  all, which was false: `message_log.preview` holds the whole
                  credential SMS for every such row written before `send.ts`
                  started dropping it, so the suppression is what keeps a
                  working password off this page rather than a nicety about
                  register. The SENTENCE is kept as it was, because it is the
                  one a family should read — what the school can still show
                  them is what the message was for and when it went. */}
              The school keeps the reason and date for this message. The message text is missing
              from the record.
            </p>
          )}
        </PortalPanel>

        <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
          <PortalPanel
            tone={message.state === 'failed' ? 'rose' : 'slate'}
            icon={state.icon}
            title="What happened to it"
            hint={state.label}
          >
            <p className="text-sm text-muted-foreground">{state.says}</p>

            {/* No reason box. A family only ever sees post that reached them
                (see `loadMessageHistory`); why a delivery failed is the
                sender's record, on the campaign's recipient list. */}
          </PortalPanel>

          <PortalPanel tone="slate" icon={channel.icon} title="Details">
            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-2">
              <Fact label="Channel">{channel.label}</Fact>
              <Fact label="When">{formatSchoolDateTime(message.at)}</Fact>
              {message.to && <Fact label="Sent to">{message.to}</Fact>}
              {message.about && <Fact label="About">{message.about}</Fact>}
              {/*
                Who sent it and what it was filed under.

                `my_message_history` has returned both since 0589/0590 and this
                page showed neither, so a family who opened an unexpected
                circular could not tell whether the school had composed it or
                the system had sent itself — which is the first thing anybody
                asks of a message they did not expect. Absent on an automatic
                alert, which nobody filed and nobody wrote, and absent on every
                campaign sent before the composer grew its tag chips, so both
                are conditional rather than printed as a dash.
              */}
              {message.sender && <Fact label="Sent by">{message.sender}</Fact>}
              {message.tag && <Fact label="Filed under">{message.tag}</Fact>}
              {message.attempts > 1 && (
                <Fact label="Attempts">
                  <span className="tabular-nums">{message.attempts}</span> that day
                </Fact>
              )}
            </dl>
          </PortalPanel>
        </div>
      </div>
    </>
  );
}

import Link from 'next/link';

import {
  AlertTriangle,
  IndianRupee,
  Mail,
  MessageSquare,
  MessagesSquare,
  UserRoundX,
} from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { Badge } from '@/components/ui/badge';
import { classifyFailure } from '@/features/communication/failure';
import { can } from '@/features/platform/permissions';
import {
  LOG_CHANNELS,
  LOG_OUTCOMES,
  MESSAGE_PAGE_SIZE,
  PURPOSE_GROUPS,
  listMessageLog,
  listSchools,
  parseWindow,
  readSchoolCounts,
  type ChannelCount,
  type LogChannel,
  type LogOutcome,
  type LoggedMessage,
  type SchoolCount,
} from '@/features/platform/messages/queries';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatDateTime, formatNumber, formatRupees } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { cn } from '@/lib/utils';

import { LogFilterBar, WindowPicker } from './message-filters';

export const metadata = { title: 'Message log' };

type Params = Awaited<PageProps<'/master/messages'>['searchParams']>;

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const CHANNEL_LABEL: Record<LogChannel, string> = {
  sms: 'SMS',
  email: 'Email',
  whatsapp: 'WhatsApp',
  push: 'App',
};

/**
 * Every message the platform sent, one row each, and what each school sent in
 * total — 0633.
 *
 * ── The two questions, and the two views ──────────────────────────────────
 * "Did this OTP go to this parent, and if not, why?" is the LOG: when, which
 * school, to whom, what it said, and what the gateway or the mobile operator
 * said back, in a sentence and in the provider's own words.
 *
 * "How many SMS and emails did each school send this month, and what does
 * that come to?" is BY SCHOOL: the SMS credits each school used, which are
 * what its invoice charges (0636) and what the gateway charges the platform.
 *
 * ── Who sees whose details ────────────────────────────────────────────────
 * The page is `monitoring`, like Health & errors. Names, phone numbers, email
 * addresses and message text are a school's own user data, so they are shown
 * only to an operator who also holds `tenant_pii`; anyone else sees the same
 * rows with the person and the text withheld. The counts are not personal and
 * are shown to everybody who can open the page.
 */
export default async function MessagesPage({ searchParams }: PageProps<'/master/messages'>) {
  const operator = await requireModule('monitoring', 'view');
  const seesPeople = can({ role: operator.role }, 'tenant_pii', 'view');
  const params = await searchParams;

  const view = one(params.view) === 'schools' ? 'schools' : 'log';
  const window = parseWindow(one(params.from), one(params.to));
  const today = schoolToday();
  const page = Math.max(1, Number(one(params.page)) || 1);

  const channel = LOG_CHANNELS.find((value) => value === one(params.channel));
  const outcome = LOG_OUTCOMES.find((value) => value === one(params.outcome));
  const schoolId = one(params.school) || undefined;
  const purpose = one(params.purpose) || undefined;
  const q = one(params.q) || undefined;

  const schools = await listSchools();

  const [counts, log] = await Promise.all([
    readSchoolCounts(window, schools),
    view === 'log'
      ? listMessageLog(
          { schoolId, channel, outcome, purpose, q, page, from: window.from, to: window.to },
          schools,
        )
      : null,
  ]);

  const { totals } = counts;
  const notSent = LOG_CHANNELS.reduce((sum, key) => sum + totals[key].skipped, 0);

  const stats: StatItem[] = [
    {
      key: 'sms',
      label: 'SMS sent',
      value: formatNumber(totals.sms.sent),
      hint:
        `${formatNumber(totals.sms.credits)} SMS credits` +
        (totals.sms.delivered ? ` · ${formatNumber(totals.sms.delivered)} confirmed delivered` : ''),
      icon: MessageSquare,
      tone: 'primary',
    },
    {
      key: 'sms-failed',
      label: 'SMS failed',
      value: formatNumber(totals.sms.failed),
      hint: totals.sms.failedCredits
        ? `${formatNumber(totals.sms.failedCredits)} credits — the gateway may still charge for these`
        : 'Refused by the gateway, or not delivered by the operator',
      icon: AlertTriangle,
      tone: 'destructive',
      invertDelta: true,
    },
    {
      key: 'email',
      label: 'Emails sent',
      value: formatNumber(totals.email.sent),
      hint: totals.email.failed ? `${formatNumber(totals.email.failed)} failed` : undefined,
      icon: Mail,
      tone: 'info',
    },
    {
      key: 'skipped',
      label: 'Not sent',
      value: formatNumber(notSent),
      hint: 'No number or address, or the channel was not set up',
      icon: UserRoundX,
      tone: 'warning',
      invertDelta: true,
    },
    {
      key: 'charge',
      label: 'SMS charge',
      value: formatRupees(totals.smsCharge),
      hint: "SMS credits × each school's rate, before free allowance and GST",
      icon: IndianRupee,
      tone: 'success',
    },
  ];

  const keep = { from: window.from, to: window.to };

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="monitoring"
        icon={MessagesSquare}
        title="Message log"
        description="Every OTP, login message, alert, reminder and campaign sent by a school: when, to whom, what it said, and why it failed. Also SMS and email totals for each school."
      />

      <nav className="flex flex-wrap gap-1 rounded-lg border p-1" aria-label="Message views">
        {(
          [
            ['log', 'Every message'],
            ['schools', 'By school'],
          ] as const
        ).map(([key, label]) => (
          <Link
            key={key}
            href={hrefFor({ ...keep, view: key === 'log' ? undefined : key })}
            aria-current={view === key ? 'page' : undefined}
            className={cn(
              'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              view === key
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {label}
          </Link>
        ))}
      </nav>

      <WindowPicker from={window.from} to={window.to} today={today} />

      {counts.error && (
        <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm">
          The totals could not be read: {counts.error}. If this mentions{' '}
          <code className="font-mono text-xs">ops_message_counts</code>, migration 0633 has not been
          applied to the database yet.
        </p>
      )}

      <StatStrip items={stats} module="monitoring" />

      {view === 'log' && log ? (
        <LogView
          log={log}
          page={page}
          params={params}
          seesPeople={seesPeople}
          schoolOptions={schools.map((school) => ({ value: school.id, label: school.name }))}
          purposeOptions={[
            ...Object.entries(PURPOSE_GROUPS).map(([key, group]) => ({
              value: `group:${key}`,
              label: group.label,
            })),
            ...counts.purposes.map((entry) => ({
              value: entry.purpose,
              label: entry.label,
              count: entry.sent + entry.failed + entry.skipped,
            })),
          ]}
        />
      ) : (
        <SchoolsView counts={counts} keep={keep} />
      )}

      <footer className="space-y-1.5 border-t pt-4 text-xs text-muted-foreground">
        <p>
          <strong className="font-medium text-foreground">Sent</strong> means the SMS or email
          provider accepted the message. <strong className="font-medium text-foreground">Delivered</strong>{' '}
          means the mobile operator confirmed it reached the phone (Spring Edge reports this).
          A sent message with no confirmation may still have arrived.
        </p>
        <p>
          <strong className="font-medium text-foreground">SMS credits:</strong> one SMS holds 160
          characters, or 70 when it has any non-English character. A longer message uses 2 or more
          credits. The gateway charges per credit, and so do school invoices, at each school&rsquo;s own
          rate. Failed and not-sent messages are not invoiced. A message logged before credits were
          recorded counts as 1 credit, because its length is not known.
        </p>
        <p>
          OTPs and login messages are stored with the code, password and links removed. Nobody can
          read a working code from this page.
        </p>
      </footer>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Links                                                                      */
/* -------------------------------------------------------------------------- */

function hrefFor(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value) query.set(key, value);
  }
  const text = query.toString();
  return text ? `/master/messages?${text}` : '/master/messages';
}

function currentParams(params: Params): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(params).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]),
  );
}

/* -------------------------------------------------------------------------- */
/* Every message                                                              */
/* -------------------------------------------------------------------------- */

function LogView({
  log,
  page,
  params,
  seesPeople,
  schoolOptions,
  purposeOptions,
}: {
  log: { rows: LoggedMessage[]; total: number; error: string | null };
  page: number;
  params: Params;
  seesPeople: boolean;
  schoolOptions: { value: string; label: string }[];
  purposeOptions: { value: string; label: string; count?: number }[];
}) {
  const first = log.total === 0 ? 0 : (page - 1) * MESSAGE_PAGE_SIZE + 1;
  const last = Math.min(log.total, page * MESSAGE_PAGE_SIZE);
  const pages = Math.max(1, Math.ceil(log.total / MESSAGE_PAGE_SIZE));
  const here = currentParams(params);

  return (
    <div className="space-y-4">
      <LogFilterBar schools={schoolOptions} purposes={purposeOptions} />

      {!seesPeople && (
        <p className="rounded-md border px-3 py-2 text-sm text-muted-foreground">
          Names, numbers and message text are hidden, because your role does not include a
          school&rsquo;s own user data. Times, results and failure reasons are shown in full.
        </p>
      )}

      {log.error && (
        <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm">
          The log could not be read: {log.error}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" className="px-4 py-2 font-medium">When</th>
              <th scope="col" className="px-4 py-2 font-medium">School</th>
              <th scope="col" className="px-4 py-2 font-medium">To</th>
              <th scope="col" className="min-w-[18rem] px-4 py-2 font-medium">Message</th>
              <th scope="col" className="min-w-[16rem] px-4 py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {log.rows.length === 0 && !log.error && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  No messages match these filters in this date range.
                </td>
              </tr>
            )}
            {log.rows.map((row) => (
              <LogRow key={row.id} row={row} seesPeople={seesPeople} here={here} />
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          {log.total === 0
            ? 'No messages'
            : `Showing ${formatNumber(first)}–${formatNumber(last)} of ${formatNumber(log.total)}`}
        </span>
        {pages > 1 && (
          <div className="flex items-center gap-2">
            {page > 1 ? (
              <Link
                href={hrefFor({ ...here, page: page - 1 > 1 ? String(page - 1) : undefined })}
                className="rounded-md border px-3 py-1 hover:bg-accent"
              >
                Newer
              </Link>
            ) : null}
            <span>
              Page {formatNumber(page)} of {formatNumber(pages)}
            </span>
            {page < pages ? (
              <Link
                href={hrefFor({ ...here, page: String(page + 1) })}
                className="rounded-md border px-3 py-1 hover:bg-accent"
              >
                Older
              </Link>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** "98••••••17", "an••••@gmail.com" — enough to tell two apart, not to dial. */
function maskAddress(address: string): string {
  if (address === '—') return address;
  if (address.includes('@')) {
    const [local, domain] = address.split('@');
    return `${local.slice(0, 2)}••••@${domain}`;
  }
  const digits = address.replace(/\D/g, '');
  return digits.length > 4 ? `${digits.slice(0, 2)}••••••${digits.slice(-2)}` : '••••';
}

function resultPill(row: LoggedMessage): {
  label: string;
  variant: 'success' | 'info' | 'warning' | 'destructive';
} {
  if (row.status === 'failed') return { label: 'Failed', variant: 'destructive' };
  if (row.status === 'skipped') return { label: 'Not sent', variant: 'warning' };
  if (row.deliveredAt) return { label: 'Delivered', variant: 'success' };
  return { label: 'Sent', variant: 'info' };
}

function LogRow({
  row,
  seesPeople,
  here,
}: {
  row: LoggedMessage;
  seesPeople: boolean;
  here: Record<string, string | undefined>;
}) {
  const failure = classifyFailure(row.status, row.error);
  const pill = resultPill(row);
  const long = (row.preview?.length ?? 0) > 180;

  return (
    <tr className="border-b align-top last:border-0">
      <td className="px-4 py-2.5 whitespace-nowrap">
        <div className="tabular-nums">{formatDateTime(row.at)}</div>
      </td>

      <td className="px-4 py-2.5">
        <Link
          href={hrefFor({ ...here, school: row.schoolId, page: undefined })}
          className="font-medium hover:underline"
          title="Show only this school"
        >
          {row.schoolName}
        </Link>
        <div className="text-xs text-muted-foreground">{row.schoolCode}</div>
      </td>

      <td className="px-4 py-2.5">
        {seesPeople ? (
          row.person ? (
            <>
              <div className="font-medium">{row.person.name}</div>
              <div className="text-xs text-muted-foreground">{row.person.kind}</div>
            </>
          ) : (
            <div className="text-xs text-muted-foreground">Name not on file</div>
          )
        ) : null}
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary">{CHANNEL_LABEL[row.channel]}</Badge>
          <span className="font-mono text-xs break-all">
            {seesPeople ? row.recipient : maskAddress(row.recipient)}
          </span>
        </div>
      </td>

      <td className="px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-medium">{row.purposeLabel}</span>
          {row.smsCredits !== null && row.channel === 'sms' && (
            <Badge variant="outline" title="SMS credits this message used">
              {row.smsCredits} {row.smsCredits === 1 ? 'credit' : 'credits'}
            </Badge>
          )}
          {row.secret && (
            <Badge variant="outline" title="The code, password and links were removed before saving">
              Code hidden
            </Badge>
          )}
        </div>
        {seesPeople ? (
          row.preview ? (
            long ? (
              <details className="mt-1">
                <summary className="cursor-pointer text-muted-foreground">
                  <span className="whitespace-pre-line">{row.preview.slice(0, 180)}…</span>
                </summary>
                <p className="mt-1 whitespace-pre-line">{row.preview}</p>
              </details>
            ) : (
              <p className="mt-1 whitespace-pre-line text-muted-foreground">{row.preview}</p>
            )
          ) : (
            <p className="mt-1 text-xs text-muted-foreground">
              The text was not saved for this message.
            </p>
          )
        ) : null}
        <div className="mt-1 text-xs text-muted-foreground">
          <Link
            href={hrefFor({ ...here, purpose: row.purpose, page: undefined })}
            className="hover:underline"
            title="Show only this type"
          >
            {row.purpose}
          </Link>
        </div>
      </td>

      <td className="px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant={pill.variant}>{pill.label}</Badge>
          {row.deliveredAt && (
            <span className="text-xs text-muted-foreground">
              {formatDateTime(row.deliveredAt)}
            </span>
          )}
        </div>
        {failure && (
          <div className="mt-1.5 space-y-1">
            <p
              className={cn(
                'font-medium',
                failure.tone === 'destructive' && 'text-destructive',
                failure.tone === 'warning' && 'text-warning-foreground',
              )}
            >
              {failure.label}
            </p>
            {failure.hint && <p className="text-xs text-muted-foreground">{failure.hint}</p>}
          </div>
        )}
        {row.error && (
          <p className="mt-1 font-mono text-[11px] break-words text-muted-foreground">
            {row.error}
          </p>
        )}
        {(row.provider || row.providerRef) && (
          <p className="mt-1 text-xs text-muted-foreground">
            {row.provider}
            {row.providerRef && (
              <>
                {' · '}
                <span className="font-mono text-[11px]" title="What the provider's support asks for">
                  {row.providerRef}
                </span>
              </>
            )}
          </p>
        )}
      </td>
    </tr>
  );
}

/* -------------------------------------------------------------------------- */
/* By school                                                                  */
/* -------------------------------------------------------------------------- */

function SchoolsView({
  counts,
  keep,
}: {
  counts: Awaited<ReturnType<typeof readSchoolCounts>>;
  keep: { from: string; to: string };
}) {
  const { totals } = counts;

  return (
    <div className="space-y-6">
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-xs uppercase tracking-wide text-muted-foreground">
              <th scope="col" rowSpan={2} className="px-4 py-2 text-left align-bottom font-medium">
                School
              </th>
              <th scope="colgroup" colSpan={6} className="border-l px-4 pt-2 text-center font-medium">
                SMS
              </th>
              <th scope="colgroup" colSpan={3} className="border-l px-4 pt-2 text-center font-medium">
                Email
              </th>
              <th scope="col" rowSpan={2} className="border-l px-4 py-2 text-right align-bottom font-medium">
                App / WhatsApp sent
              </th>
            </tr>
            <tr className="border-b text-xs text-muted-foreground">
              <Th first>Sent</Th>
              <Th>Credits</Th>
              <Th>Failed</Th>
              <Th>Not sent</Th>
              <Th>Rate / credit</Th>
              <Th>Charge</Th>
              <Th first>Sent</Th>
              <Th>Failed</Th>
              <Th>Not sent</Th>
            </tr>
          </thead>
          <tbody>
            {counts.schools.length === 0 && (
              <tr>
                <td colSpan={11} className="px-4 py-10 text-center text-muted-foreground">
                  No school on this deployment.
                </td>
              </tr>
            )}
            {counts.schools.map((school) => (
              <SchoolRow key={school.schoolId} school={school} keep={keep} />
            ))}
          </tbody>
          {counts.schools.length > 1 && (
            <tfoot>
              <tr className="border-t bg-muted/40 font-medium">
                <td className="px-4 py-2.5">All schools</td>
                <Num value={totals.sms.sent} first />
                <Num value={totals.sms.credits} />
                <Num value={totals.sms.failed} tone="destructive" />
                <Num value={totals.sms.skipped} tone="warning" />
                <td className="px-3 py-2.5" />
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {formatRupees(totals.smsCharge)}
                </td>
                <Num value={totals.email.sent} first />
                <Num value={totals.email.failed} tone="destructive" />
                <Num value={totals.email.skipped} tone="warning" />
                <Num value={totals.push.sent + totals.whatsapp.sent} first />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">By type of message</h2>
        <p className="text-xs text-muted-foreground">
          Every school, every channel, {formatDate(keep.from)} to {formatDate(keep.to)}.
        </p>
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">Type</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Sent</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Failed</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Not sent</th>
              </tr>
            </thead>
            <tbody>
              {counts.purposes.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">
                    Nothing was sent in this date range.
                  </td>
                </tr>
              )}
              {counts.purposes.map((entry) => (
                <tr key={entry.purpose} className="border-b last:border-0">
                  <td className="px-4 py-2">
                    <Link
                      href={hrefFor({ ...keep, purpose: entry.purpose })}
                      className="font-medium hover:underline"
                    >
                      {entry.label}
                    </Link>
                    <div className="font-mono text-[11px] text-muted-foreground">{entry.purpose}</div>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatNumber(entry.sent)}</td>
                  <td
                    className={cn(
                      'px-4 py-2 text-right tabular-nums',
                      entry.failed > 0 && 'font-medium text-destructive',
                    )}
                  >
                    {entry.failed > 0 ? (
                      <Link
                        href={hrefFor({ ...keep, purpose: entry.purpose, outcome: 'failed' })}
                        className="hover:underline"
                      >
                        {formatNumber(entry.failed)}
                      </Link>
                    ) : (
                      formatNumber(entry.failed)
                    )}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatNumber(entry.skipped)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Th({ children, first }: { children: React.ReactNode; first?: boolean }) {
  return (
    <th scope="col" className={cn('px-3 pb-2 text-right font-medium', first && 'border-l')}>
      {children}
    </th>
  );
}

function Num({
  value,
  first,
  tone,
  href,
}: {
  value: number;
  first?: boolean;
  tone?: 'destructive' | 'warning';
  href?: string;
}) {
  const shown = formatNumber(value);
  return (
    <td
      className={cn(
        'px-3 py-2.5 text-right tabular-nums',
        first && 'border-l',
        value > 0 && tone === 'destructive' && 'font-medium text-destructive',
        value > 0 && tone === 'warning' && 'text-warning-foreground',
        value === 0 && 'text-muted-foreground',
      )}
    >
      {href && value > 0 ? (
        <Link href={href} className="hover:underline">
          {shown}
        </Link>
      ) : (
        shown
      )}
    </td>
  );
}

/**
 * A per-credit SMS rate, to as many places as it was agreed in: "₹0.20", "₹0.145".
 *
 * Bulk SMS is priced in fractions of a paisa (0620 widened the column to four
 * places for exactly this), so rounding to two would show a school a price it
 * did not sign for.
 */
function formatRate(rate: number): string {
  return `₹${rate.toFixed(4).replace(/0{1,2}$/, '')}`;
}

function SchoolRow({ school, keep }: { school: SchoolCount; keep: { from: string; to: string } }) {
  const sms: ChannelCount = school.channels.sms;
  const email: ChannelCount = school.channels.email;
  const link = (channel: LogChannel, outcome?: LogOutcome) =>
    hrefFor({ ...keep, school: school.schoolId, channel, outcome });

  return (
    <tr className="border-b last:border-0">
      <td className="px-4 py-2.5">
        <Link href={`/master/tenants/${school.schoolId}`} className="font-medium hover:underline">
          {school.schoolName}
        </Link>
        <div className="text-xs text-muted-foreground">{school.schoolCode}</div>
      </td>
      <Num value={sms.sent} first href={link('sms', 'sent')} />
      <Num value={sms.credits} />
      <Num value={sms.failed} tone="destructive" href={link('sms', 'failed')} />
      <Num value={sms.skipped} tone="warning" href={link('sms', 'skipped')} />
      <td className="px-3 py-2.5 text-right text-xs whitespace-nowrap">
        {school.price ? (
          <>
            <span className="tabular-nums">{formatRate(school.price.rate)}</span>
            <div className="text-muted-foreground">
              {school.price.source === 'order' ? 'on order' : 'rate card · no order'}
              {school.price.includedFree > 0 &&
                ` · ${formatNumber(school.price.includedFree)} free`}
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">No rate</span>
        )}
      </td>
      <td
        className={cn(
          'px-3 py-2.5 text-right tabular-nums',
          school.price?.source !== 'order' && 'text-muted-foreground',
        )}
        title={
          school.price?.source === 'order'
            ? 'SMS credits × the rate on the school’s order, before free allowance and GST'
            : 'What it would come to at the rate card. This school’s order does not include SMS, so it is not invoiced'
        }
      >
        {school.smsCharge === null ? '—' : formatRupees(school.smsCharge)}
      </td>
      <Num value={email.sent} first href={link('email', 'sent')} />
      <Num value={email.failed} tone="destructive" href={link('email', 'failed')} />
      <Num value={email.skipped} tone="warning" href={link('email', 'skipped')} />
      <Num value={school.channels.push.sent + school.channels.whatsapp.sent} first />
    </tr>
  );
}

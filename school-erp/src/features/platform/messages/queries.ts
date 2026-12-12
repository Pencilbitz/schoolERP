import 'server-only';

import { describePurpose } from '@/features/communication/purpose';
import { likeOperand } from '@/lib/db/filter-text';
import { schoolToday } from '@/lib/school-time';
import { createAdminClient } from '@/lib/supabase/server';
import type { MessageLogRow } from '@/types/database';

/**
 * Every message the platform sent, across every school — 0633.
 *
 * ── Why this exists beside Health & errors ─────────────────────────────────
 * The Delivery tab there answers "how many, and how many failed". It cannot
 * answer the question a school actually rings with — "my OTP never came" —
 * because that is about ONE message: when it went, to whom, what it said, and
 * what the gateway or the operator said back. This module reads single rows,
 * and the per-school counts the platform charges by.
 *
 * ── Why the service role ───────────────────────────────────────────────────
 * The same boundary as every console module: a cross-tenant read that no
 * tenant policy permits, and the route has run `requireModule('monitoring')`
 * before anything here is called. Whether the operator may also see names,
 * numbers and message text is decided on the route (`tenant_pii`), not here.
 *
 * ── Days ───────────────────────────────────────────────────────────────────
 * A date range is handed to Postgres as plain dates on both reads — the log's
 * `created_at >= '2026-12-01'` and the counts' `p_from::timestamptz` — so both
 * are cut at the same instant, and it is the same instant
 * `platform_service_usage` bills by. The count beside a school and the rows
 * behind it, and the invoice for the month, are therefore one number.
 */

export const MESSAGE_PAGE_SIZE = 50;

export type LogChannel = MessageLogRow['channel'];
export const LOG_CHANNELS: readonly LogChannel[] = ['sms', 'email', 'whatsapp', 'push'];

/**
 * The outcomes a row can be filtered by.
 *
 * `delivered` and `unconfirmed` split `sent` by `delivered_at`: the operator
 * confirmed it, or nobody has said anything since the gateway took it.
 */
export type LogOutcome = 'sent' | 'delivered' | 'unconfirmed' | 'failed' | 'skipped';
export const LOG_OUTCOMES: readonly LogOutcome[] = [
  'sent',
  'delivered',
  'unconfirmed',
  'failed',
  'skipped',
];

/**
 * Groups of purposes an operator asks about by name.
 *
 * A purpose filter is either one of these (`group:otp`) or one exact purpose
 * key, as the counts list them.
 */
export const PURPOSE_GROUPS: Record<string, { label: string; purposes?: string[]; prefix?: string }> = {
  otp: { label: 'All OTPs', purposes: ['auth.sign_in_code', 'auth.password_reset_code'] },
  logins: {
    label: 'All login details',
    purposes: [
      'parent.login',
      'parent.password_reset',
      'student.login',
      'staff.login',
      'staff.password_reset',
      'admission.login',
      'admission.credentials',
    ],
  },
  alerts: { label: 'All automatic alerts', prefix: 'alert.' },
};

export interface MessageLogFilters {
  schoolId?: string;
  channel?: LogChannel;
  outcome?: LogOutcome;
  /** `group:<key>` from `PURPOSE_GROUPS`, or one exact purpose. */
  purpose?: string;
  /** Inclusive, `yyyy-MM-dd`. */
  from: string;
  to: string;
  q?: string;
  page: number;
}

export interface LoggedMessage {
  id: string;
  at: string;
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  channel: LogChannel;
  purpose: string;
  purposeLabel: string;
  /** The address the gateway was handed. */
  recipient: string;
  /** Who that address belongs to, where it can be told. */
  person: { name: string; kind: string } | null;
  status: MessageLogRow['status'];
  deliveredAt: string | null;
  provider: string | null;
  providerRef: string | null;
  error: string | null;
  preview: string | null;
  smsCredits: number | null;
  /** True when the text was masked at write time (an OTP, login details). */
  secret: boolean;
}

/* -------------------------------------------------------------------------- */
/* Dates                                                                      */
/* -------------------------------------------------------------------------- */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * The window a URL asked for, or this month so far.
 *
 * A bad or reversed date falls back rather than erroring: it arrives from a URL
 * a person can edit, and a blank screen is a worse answer than this month.
 */
export function parseWindow(from?: string, to?: string): { from: string; to: string } {
  const today = schoolToday();
  const monthStart = `${today.slice(0, 8)}01`;
  const start = from && ISO_DAY.test(from) ? from : monthStart;
  const end = to && ISO_DAY.test(to) ? to : today;
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

/** The first and last day of the month a `yyyy-MM` names. */
export function monthWindow(month: string): { from: string; to: string } {
  const start = `${month}-01`;
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return { from: start, to: date.toISOString().slice(0, 10) };
}

/* -------------------------------------------------------------------------- */
/* Schools                                                                    */
/* -------------------------------------------------------------------------- */

export interface SchoolOption {
  id: string;
  name: string;
  code: string;
}

export async function listSchools(): Promise<SchoolOption[]> {
  const { data } = await createAdminClient()
    .from('schools')
    .select('id, name, code')
    .order('name');
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, code: row.code }));
}

/* -------------------------------------------------------------------------- */
/* The log                                                                    */
/* -------------------------------------------------------------------------- */

const SECRET = new Set([...PURPOSE_GROUPS.otp.purposes!, ...PURPOSE_GROUPS.logins.purposes!]);

export async function listMessageLog(
  filters: MessageLogFilters,
  schools: SchoolOption[],
): Promise<{ rows: LoggedMessage[]; total: number; error: string | null }> {
  const supabase = createAdminClient();
  const offset = (Math.max(1, filters.page) - 1) * MESSAGE_PAGE_SIZE;

  let query = supabase
    .from('message_log')
    // `*` rather than a column list: 0633's columns are read when they exist,
    // and a database that has not had it applied still shows its log.
    .select('*', { count: 'exact' })
    .gte('created_at', filters.from)
    .lt('created_at', nextDay(filters.to));

  if (filters.schoolId) query = query.eq('school_id', filters.schoolId);
  if (filters.channel) query = query.eq('channel', filters.channel);

  switch (filters.outcome) {
    case 'sent':
    case 'failed':
    case 'skipped':
      query = query.eq('status', filters.outcome);
      break;
    case 'delivered':
      query = query.eq('status', 'sent').not('delivered_at', 'is', null);
      break;
    case 'unconfirmed':
      query = query.eq('status', 'sent').is('delivered_at', null);
      break;
  }

  if (filters.purpose?.startsWith('group:')) {
    const group = PURPOSE_GROUPS[filters.purpose.slice(6)];
    if (group?.purposes) query = query.in('purpose', group.purposes);
    if (group?.prefix) query = query.like('purpose', `${group.prefix}%`);
  } else if (filters.purpose) {
    query = query.eq('purpose', filters.purpose);
  }

  const q = filters.q?.trim();
  if (q) {
    const operand = likeOperand(q);
    query = query.or(
      `recipient.ilike.${operand},preview.ilike.${operand},provider_ref.ilike.${operand},error.ilike.${operand}`,
    );
  }

  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .range(offset, offset + MESSAGE_PAGE_SIZE - 1);

  if (error) return { rows: [], total: 0, error: error.message };

  const list = (data ?? []) as MessageLogRow[];
  const people = await resolvePeople(list);
  const bySchool = new Map(schools.map((school) => [school.id, school]));

  return {
    total: count ?? list.length,
    error: null,
    rows: list.map((row) => {
      const school = bySchool.get(row.school_id);
      return {
        id: row.id,
        at: row.created_at,
        schoolId: row.school_id,
        schoolName: school?.name ?? 'Unknown school',
        schoolCode: school?.code ?? '',
        channel: row.channel,
        purpose: row.purpose,
        purposeLabel: describePurpose(row.purpose),
        recipient: row.recipient,
        person: people.get(row.id) ?? null,
        status: row.status,
        deliveredAt: row.delivered_at ?? null,
        provider: row.provider,
        providerRef: row.provider_ref,
        error: row.error,
        preview: row.preview,
        smsCredits: row.sms_credits ?? null,
        secret: SECRET.has(row.purpose),
      };
    }),
  };
}

/* -------------------------------------------------------------------------- */
/* Who an address belongs to                                                  */
/* -------------------------------------------------------------------------- */

/** The last ten digits of a phone number: India's number without its prefix. */
function phoneKey(value: string): string {
  return value.replace(/D/g, '').slice(-10);
}

/** One spelling per address: an email lowercased, a phone by its last ten digits. */
function addressKey(value: string): string {
  const text = value.trim().toLowerCase();
  return text.includes('@') ? text : phoneKey(text);
}

const KIND_LABEL: Record<string, string> = {
  staff: 'Staff',
  guardian: 'Parent',
  student: 'Student',
  applicant: 'Applicant',
  other: 'Other',
};

/**
 * Names for one page of rows.
 *
 * ── The order, and why ─────────────────────────────────────────────────────
 * A row that recorded WHO it was for (0517) is named from that profile. The
 * rest — every row from before 0517, and every message to somebody with no
 * login, which is most parents — are named by matching the address against the
 * SAME SCHOOL's staff, guardians and students: the records the sender resolved
 * the address from in the first place, so the stored number matches exactly.
 *
 * Scoped by school because a number is not unique across schools, and naming a
 * parent at one school after a teacher at another would be worse than no name.
 *
 * Seven small reads for fifty rows, at most, whatever the volume of the log —
 * a page is the unit, never the table.
 */
async function resolvePeople(
  rows: MessageLogRow[],
): Promise<Map<string, { name: string; kind: string }>> {
  const result = new Map<string, { name: string; kind: string }>();
  if (rows.length === 0) return result;

  const supabase = createAdminClient();

  const profileIds = [
    ...new Set(rows.map((row) => row.recipient_profile_id).filter((id): id is string => !!id)),
  ];
  const unnamed = rows.filter((row) => !row.recipient_profile_id && row.recipient !== '—');
  const schoolIds = [...new Set(unnamed.map((row) => row.school_id))];
  const addresses = [...new Set(unnamed.map((row) => row.recipient.trim()).filter(Boolean))];
  const emails = addresses.filter((value) => value.includes('@'));
  /*
   * Every spelling a number is likely stored under. The log keeps what was
   * DIALLED, and a code asked for on the sign-in screen is dialled as typed —
   * `918015355674` — while the staff record says `8015355674`. So the lookup
   * asks for the bare ten digits and the usual prefixes, and matching below is
   * on the last ten digits.
   */
  const phones = [
    ...new Set(
      addresses
        .filter((value) => !value.includes('@'))
        .flatMap((value) => {
          const ten = phoneKey(value);
          return ten.length === 10 ? [value, ten, `91${ten}`, `+91${ten}`] : [value];
        }),
    ),
  ];

  const none = Promise.resolve({ data: [] as never[] });
  const someone = schoolIds.length > 0;

  const [profiles, staffByPhone, staffByEmail, guardiansByPhone, guardiansByEmail, studentsByPhone] =
    await Promise.all([
      profileIds.length
        ? supabase.from('profiles').select('id, full_name').in('id', profileIds)
        : none,
      someone && phones.length
        ? supabase
            .from('staff')
            .select('school_id, first_name, last_name, phone, email')
            .in('school_id', schoolIds)
            .in('phone', phones)
        : none,
      someone && emails.length
        ? supabase
            .from('staff')
            .select('school_id, first_name, last_name, phone, email')
            .in('school_id', schoolIds)
            .in('email', emails)
        : none,
      someone && phones.length
        ? supabase
            .from('guardians')
            .select('school_id, full_name, relation, phone, email')
            .in('school_id', schoolIds)
            .in('phone', phones)
        : none,
      someone && emails.length
        ? supabase
            .from('guardians')
            .select('school_id, full_name, relation, phone, email')
            .in('school_id', schoolIds)
            .in('email', emails)
        : none,
      someone && phones.length
        ? supabase
            .from('students')
            .select('school_id, first_name, last_name, phone, email')
            .in('school_id', schoolIds)
            .in('phone', phones)
        : none,
    ]);

  const profileName = new Map(
    (profiles.data ?? []).map((row: { id: string; full_name: string | null }) => [
      row.id,
      row.full_name,
    ]),
  );

  // school|address → person. Staff first, then a parent, then a student: when
  // one number is on several records, a staff name is the one an operator is
  // most likely to be asked about.
  const byAddress = new Map<string, { name: string; kind: string }>();
  const remember = (
    school: string,
    address: string | null,
    name: string,
    kind: string,
  ) => {
    const key = `${school}|${addressKey(address ?? '')}`;
    if (address && name.trim() && !byAddress.has(key)) byAddress.set(key, { name: name.trim(), kind });
  };

  type StaffLike = {
    school_id: string;
    first_name: string;
    last_name: string | null;
    phone: string | null;
    email: string | null;
  };
  type GuardianLike = {
    school_id: string;
    full_name: string;
    relation: string | null;
    phone: string | null;
    email: string | null;
  };

  for (const row of [...(staffByPhone.data ?? []), ...(staffByEmail.data ?? [])] as StaffLike[]) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
    remember(row.school_id, row.phone, name, 'Staff');
    remember(row.school_id, row.email, name, 'Staff');
  }
  for (const row of [
    ...(guardiansByPhone.data ?? []),
    ...(guardiansByEmail.data ?? []),
  ] as GuardianLike[]) {
    const kind = row.relation ? `Parent (${row.relation})` : 'Parent';
    remember(row.school_id, row.phone, row.full_name, kind);
    remember(row.school_id, row.email, row.full_name, kind);
  }
  for (const row of (studentsByPhone.data ?? []) as StaffLike[]) {
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ');
    remember(row.school_id, row.phone, name, 'Student');
  }

  for (const row of rows) {
    if (row.recipient_profile_id) {
      const name = profileName.get(row.recipient_profile_id);
      if (name) {
        result.set(row.id, {
          name,
          kind: row.recipient_kind ? (KIND_LABEL[row.recipient_kind] ?? 'Account') : 'Account',
        });
        continue;
      }
    }
    const found = byAddress.get(`${row.school_id}|${addressKey(row.recipient)}`);
    if (found) result.set(row.id, found);
  }

  return result;
}

/* -------------------------------------------------------------------------- */
/* Counts per school                                                          */
/* -------------------------------------------------------------------------- */

export interface ChannelCount {
  sent: number;
  failed: number;
  skipped: number;
  /** Sent AND confirmed by the operator. */
  delivered: number;
  /** SMS only: credits used by the messages counted in `sent`. */
  credits: number;
  /** SMS only: credits used by the ones that failed — the gateway may still charge these. */
  failedCredits: number;
}

export interface SmsPrice {
  /** Rupees per SMS credit, as the invoice charges it (0636). */
  rate: number;
  /** SMS credits included free each billing period. */
  includedFree: number;
  /** Where the rate came from: the school's approved order, or the rate card. */
  source: 'order' | 'rate card';
}

export interface SchoolCount {
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  channels: Record<LogChannel, ChannelCount>;
  price: SmsPrice | null;
  /** `channels.sms.sent × price.rate`, before any free allowance and before GST. */
  smsCharge: number | null;
}

export interface PurposeCount {
  purpose: string;
  label: string;
  sent: number;
  failed: number;
  skipped: number;
}

const blank = (): ChannelCount => ({
  sent: 0,
  failed: 0,
  skipped: 0,
  delivered: 0,
  credits: 0,
  failedCredits: 0,
});

export async function readSchoolCounts(
  window: { from: string; to: string },
  schools: SchoolOption[],
): Promise<{
  schools: SchoolCount[];
  totals: Record<LogChannel, ChannelCount> & { smsCharge: number };
  purposes: PurposeCount[];
  error: string | null;
}> {
  const supabase = createAdminClient();

  const [{ data, error }, prices] = await Promise.all([
    supabase.rpc('ops_message_counts', { p_from: window.from, p_to: window.to }),
    readSmsPrices(),
  ]);

  const entries = new Map<string, SchoolCount>(
    schools.map((school) => [
      school.id,
      {
        schoolId: school.id,
        schoolName: school.name,
        schoolCode: school.code,
        channels: { sms: blank(), email: blank(), whatsapp: blank(), push: blank() },
        price: prices.get(school.id) ?? prices.get('*') ?? null,
        smsCharge: null,
      },
    ]),
  );

  const purposes = new Map<string, PurposeCount>();

  for (const row of data ?? []) {
    const entry = entries.get(row.school_id);
    if (!entry) continue;
    const channel = entry.channels[row.channel] ?? (entry.channels[row.channel] = blank());
    const messages = Number(row.messages);

    if (row.status === 'sent') {
      channel.sent += messages;
      channel.delivered += Number(row.delivered);
      channel.credits += Number(row.sms_credits);
    } else if (row.status === 'failed') {
      channel.failed += messages;
      channel.failedCredits += Number(row.sms_credits);
    } else {
      channel.skipped += messages;
    }

    const purpose =
      purposes.get(row.purpose) ??
      { purpose: row.purpose, label: describePurpose(row.purpose), sent: 0, failed: 0, skipped: 0 };
    if (row.status === 'sent') purpose.sent += messages;
    else if (row.status === 'failed') purpose.failed += messages;
    else purpose.skipped += messages;
    purposes.set(row.purpose, purpose);
  }

  const list = [...entries.values()];
  for (const entry of list) {
    entry.smsCharge = entry.price ? entry.channels.sms.credits * entry.price.rate : null;
  }

  // The schools that sent most first: this list is read to bill and to chase.
  list.sort(
    (a, b) =>
      b.channels.sms.sent - a.channels.sms.sent ||
      b.channels.email.sent - a.channels.email.sent ||
      a.schoolName.localeCompare(b.schoolName),
  );

  const totals = {
    sms: blank(),
    email: blank(),
    whatsapp: blank(),
    push: blank(),
    smsCharge: 0,
  };
  for (const entry of list) {
    for (const channel of LOG_CHANNELS) {
      const from = entry.channels[channel];
      const into = totals[channel];
      into.sent += from.sent;
      into.failed += from.failed;
      into.skipped += from.skipped;
      into.delivered += from.delivered;
      into.credits += from.credits;
      into.failedCredits += from.failedCredits;
    }
    totals.smsCharge += entry.smsCharge ?? 0;
  }

  return {
    schools: list,
    totals,
    purposes: [...purposes.values()].sort(
      (a, b) => b.sent + b.failed + b.skipped - (a.sent + a.failed + a.skipped),
    ),
    error: error ? error.message : null,
  };
}

/**
 * What each school pays for an SMS.
 *
 * The school's own approved purchase order first — that is the price it signed
 * for, and the price the invoice generator reads (0620). A school with no
 * order, or an order that does not buy SMS, is shown the rate card's default
 * under the key `*`, labelled as such: it is what an order WOULD charge, not
 * what anybody agreed.
 *
 * Several approved orders for one school (a renewal beside the original) take
 * the most recently approved one that prices SMS.
 */
async function readSmsPrices(): Promise<Map<string, SmsPrice>> {
  const supabase = createAdminClient();
  const prices = new Map<string, SmsPrice>();

  const [{ data: orders }, { data: card }] = await Promise.all([
    supabase
      .from('platform_purchase_orders')
      .select('id, school_id, approved_at')
      .eq('status', 'approved')
      .not('school_id', 'is', null),
    supabase
      .from('platform_service_rates')
      .select('default_rate, included_free, is_active')
      .eq('code', 'sms')
      .maybeSingle(),
  ]);

  if (card?.is_active) {
    prices.set('*', {
      rate: Number(card.default_rate),
      includedFree: Number(card.included_free),
      source: 'rate card',
    });
  }

  const orderList = orders ?? [];
  if (orderList.length === 0) return prices;

  const { data: services } = await supabase
    .from('platform_purchase_order_services')
    .select('purchase_order_id, rate, included_free')
    .eq('service_code', 'sms')
    .in(
      'purchase_order_id',
      orderList.map((order) => order.id),
    );

  const byOrder = new Map((services ?? []).map((row) => [row.purchase_order_id, row]));

  const newestFirst = [...orderList].sort((a, b) =>
    (b.approved_at ?? '').localeCompare(a.approved_at ?? ''),
  );
  for (const order of newestFirst) {
    const service = byOrder.get(order.id);
    if (!order.school_id || !service || prices.has(order.school_id)) continue;
    prices.set(order.school_id, {
      rate: Number(service.rate),
      includedFree: Number(service.included_free),
      source: 'order',
    });
  }

  return prices;
}

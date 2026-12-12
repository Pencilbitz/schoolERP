import 'server-only';

import { mapWithLimit } from '@/lib/db/map-with-limit';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient } from '@/lib/supabase/server';
import { attachmentKey } from '@/features/communication/attachment-key';
import { loadForEmail } from '@/features/communication/attachments';
import { sendEmail, sendPush, sendSms, sendWhatsapp } from '@/lib/messaging/send';
import { SPRINGEDGE_TEMPLATE_MISMATCH } from '@/lib/messaging/springedge';
import { isUnreachableRefusal } from '@/features/communication/routing';
import type { MessageOutboxRow } from '@/types/database';

/**
 * The worker that empties the outbox.
 *
 * ── The shape, and why it is this one ─────────────────────────────────────
 *   1. Bring back anything a dead worker was holding.
 *   2. Ask which schools have something waiting.
 *   3. Claim, send and close — per school, several schools at once.
 *
 * Step 2 is what keeps rule 3 ("no school waits behind another") without a
 * queue per tenant. A single `claim 500 and send them` would hand the whole run
 * to whichever school queued first: one school's forty-thousand-message fee run
 * would be the entire drain, every drain, for an hour, and four hundred other
 * schools would watch nothing happen. Asking who is waiting and then claiming
 * per school costs one extra round trip and makes starvation impossible.
 *
 * ── Why claim → send → close, and not send → mark ─────────────────────────
 * The claim is committed before a single provider is called. Two workers
 * running at once therefore cannot both be sending the same message: the second
 * cannot see it. A worker that dies after claiming leaves rows marked `sending`
 * with a lease, and step 1 of the next run brings them back — which is why the
 * lease (five minutes) must be comfortably longer than any real send and
 * comfortably shorter than the gap between runs.
 *
 * ── The window that is real, and how narrow it now is ─────────────────────
 * Between "the gateway accepted it" and "we committed that it did". A worker
 * killed inside that window has delivered a message it has no record of
 * delivering.
 *
 * Most of that window is closed by 0435: every delivery now writes the outbox
 * row's id into `message_log`, and a message coming round a second time is
 * asked about before it is sent again. What remains is a worker killed between
 * the gateway accepting and that log row committing — one round trip wide, and
 * unclosable without the provider's help, which no SES or Kaleyra send offers.
 *
 * Measured before 0435: killing the worker during a 600-message run stranded
 * 200 rows on a lease and duplicated 28 of them. After: none.
 */

/* -------------------------------------------------------------------------- */
/* What a delivery attempt answers with                                       */
/* -------------------------------------------------------------------------- */

export interface DeliveryVerdict {
  /**
   * sent        — a provider accepted it. Terminal.
   * failed      — it may work later. Backed off and retried until attempts run out.
   * skipped     — there is no way to send it at all: no gateway switched on, no
   *               number on file. Terminal, because retrying a setup gap sixteen
   *               times over an hour changes nothing and buries the failures a
   *               retry would have fixed.
   * unreachable — this CHANNEL cannot carry this message to this RECIPIENT, and
   *               waiting will not change that: the number has no WhatsApp
   *               account. Goes to the row's fallback immediately (0441) rather
   *               than spending an hour of backoff first, and is remembered so
   *               the next message is addressed correctly to begin with. With no
   *               fallback set it lands as skipped, which is what it means when
   *               there is no other address.
   */
  status: 'sent' | 'failed' | 'skipped' | 'unreachable';
  provider?: string | null;
  providerRef?: string | null;
  error?: string | null;
}

export type Deliver = (row: MessageOutboxRow) => Promise<DeliveryVerdict>;

/* -------------------------------------------------------------------------- */
/* The real one                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Hand one queued message to `lib/messaging`, which is still the only place
 * that talks to a provider and still the only place that writes `message_log`.
 *
 * Nothing about the delivery record changes with this session: the same row,
 * with the same purpose and the same entity, written by the same function. What
 * changed is which process writes it — a drain worker rather than the request
 * that caused it — and the outbox is what carries the intention between the two.
 */
/**
 * One download per file set per drain pass, not one per recipient.
 *
 * `features/communication/attachments.ts` says it plainly: a 2 MB circular going
 * to four hundred parents is one download and four hundred attachments from
 * memory, rather than eight hundred megabytes pulled out of storage. That
 * arithmetic was written for the inline sender, which held the campaign in one
 * function; the drain sees the same campaign as four hundred independent rows, so
 * without this it would be the eight hundred megabytes.
 *
 * Kept small on purpose. It is cleared at the end of every pass — a worker lives
 * for one drain — and refuses to grow past `CACHE_BYTES`, after which a set is
 * re-downloaded rather than remembered. A queue holding one campaign of 2 MB and
 * another of 20 MB must not decide the second one's size for the process.
 */
const loadedFiles = new Map<string, { filename: string; content: Buffer }[]>();
let loadedBytes = 0;
const CACHE_BYTES = 24 * 1024 * 1024;

/** Called at the end of each pass. A drain does not outlive its own files. */
export function forgetLoadedAttachments(): void {
  loadedFiles.clear();
  loadedBytes = 0;
}

/**
 * The files for one email row, or `undefined` when it carries none.
 *
 * A file that cannot be read is DROPPED and reported, never fatal — the same
 * rule `loadForEmail` states: three hundred and ninety-nine parents getting the
 * message without the attachment beats nobody getting anything.
 */
async function filesFor(row: MessageOutboxRow): Promise<{ filename: string; content: Buffer }[] | undefined> {
  const attachments = row.attachments ?? [];
  if (attachments.length === 0) return undefined;

  const key = attachmentKey(attachments);
  const remembered = loadedFiles.get(key);
  if (remembered) return remembered;

  const { files, skipped } = await loadForEmail(attachments);
  if (skipped.length > 0) {
    console.error(
      `outbox ${row.id}: ${skipped.length} attachment(s) could not be read and were dropped`,
      skipped.join(', '),
    );
  }
  if (files.length === 0) return undefined;

  const bytes = files.reduce((sum, file) => sum + file.content.byteLength, 0);
  if (loadedBytes + bytes <= CACHE_BYTES) {
    loadedFiles.set(key, files);
    loadedBytes += bytes;
  }

  return files;
}

export const deliverForReal: Deliver = async (row) => {
  const target = {
    schoolId: row.school_id,
    actorId: row.created_by,
    purpose: row.purpose,
    entityType: row.entity_type,
    entityId: row.entity_id,
    // What makes the delivery record point back at the queued message (0435),
    // and therefore what lets `alreadyDelivered` below stop a duplicate.
    outboxId: row.id,
    // Who it was for, carried from whoever queued it (0517). The drain cannot
    // work this out for itself — by the time it sends, all it has is an
    // address, and an address is shared by several people on this database.
    recipientProfileId: row.recipient_profile_id,
    recipientKind: row.recipient_kind,
  };

  if (row.channel === 'sms') {
    const outcome = await sendSms(target, row.recipient, row.body, { id: row.dlt_id });

    /**
     * Refused for its WORDING — terminal at the first answer.
     *
     * The gateway matched the text against every template approved on the
     * header and found none, so the next five attempts would be refused for the
     * same reason (see `SPRINGEDGE_TEMPLATE_MISMATCH`). `skipped` is the
     * queue's only terminal verdict short of exhausting the attempts, and it is
     * the honest one: there is no way to send this text until somebody
     * registers it. It still counts as a failure where it matters — the one
     * `message_log` row says `failed` with the gateway's reason, and a
     * campaign's failed count includes skipped rows (0481).
     *
     * Not `unreachable`: that would record the PARENT's number as unable to
     * take SMS, and the next, correctly worded message would be routed away
     * from it.
     */
    if (outcome.status === 'failed' && outcome.code === SPRINGEDGE_TEMPLATE_MISMATCH) {
      return { status: 'skipped', provider: 'springedge', error: outcome.detail };
    }

    return { status: outcome.status, error: outcome.status === 'sent' ? null : outcome.detail };
  }

  if (row.channel === 'whatsapp') {
    const outcome = await sendWhatsapp(target, row.recipient, row.body, {
      name: row.template_id,
    });

    /**
     * A refusal about the RECIPIENT, not about the moment.
     *
     * Meta answers "this number has no WhatsApp account" and "we are busy" with
     * the same HTTP status and a sentence that reads much the same. The
     * difference is the whole of the fallback: one changes channel now, the
     * other waits. `isUnreachableRefusal` matches Meta's numeric code first and
     * its English only as a second line — see the honesty note there about
     * which codes have and have not been checked against a live account.
     */
    if (
      outcome.status === 'failed' &&
      isUnreachableRefusal('whatsapp', outcome.code, outcome.detail)
    ) {
      return { status: 'unreachable', provider: 'meta', error: outcome.detail };
    }

    return { status: outcome.status, error: outcome.status === 'sent' ? null : outcome.detail };
  }

  if (row.channel === 'email') {
    const outcome = await sendEmail(
      target,
      row.recipient,
      row.subject ?? '',
      // A message queued without markup is sent as the plain text it is. The
      // alternative — wrapping it in a minimal document here — would put a
      // second renderer in the worker, out of sight of the one the composer
      // uses, and the two would drift on the first change to either.
      row.html ?? row.body,
      row.body,
      // 0480. Only this branch reads them: an SMS or WhatsApp row queued with a
      // file list gets the link its body was built with instead.
      await filesFor(row),
    );
    return { status: outcome.status, error: outcome.status === 'sent' ? null : outcome.detail };
  }

  if (row.channel === 'push') {
    /**
     * ── `recipient` holds a PROFILE ID here, not an address ────────────────
     *
     * The other three channels queue the thing they will dial: a number, an
     * address. Push cannot, because the thing it dials does not keep. Between
     * the queue and the drain a parent may reinstall the app, add a tablet, or
     * clear a browser — so a token captured at queue time is a guess, while a
     * profile id is a fact, and resolving the tokens at send time is what lets
     * one queued row reach a phone bought after the row was written.
     *
     * `sendPush` does that resolution, scoped by school as well as by person,
     * and prunes whatever FCM says is dead.
     */
    /**
     * What the app needs to route the tap, and nothing invented.
     *
     * There is no `link` column on the outbox, and making one up here would put
     * a second opinion about this product's URLs inside the worker. The row does
     * carry what the thing IS — its purpose and the record behind it — so those
     * go across as data and the app decides where they lead. Values are strings
     * because FCM refuses a data payload containing anything else.
     */
    const data: Record<string, string> = { purpose: row.purpose ?? 'communication' };
    if (row.entity_type) data.entity_type = row.entity_type;
    if (row.entity_id) data.entity_id = row.entity_id;

    const outcome = await sendPush(
      target,
      row.recipient,
      row.subject ?? row.body,
      row.body,
      { data },
    );

    /**
     * A person with no device is UNREACHABLE, not failed.
     *
     * That distinction is the whole of smart mode: `unreachable` is what tells
     * the queue to try this person's fallback channel — an SMS — rather than
     * retrying a push to a phone that does not exist until the attempt limit
     * runs out. `sendPush` returns `skipped` for it, which is the right word
     * for the LOG (nothing was attempted) and the wrong one for the queue.
     */
    if (outcome.status === 'skipped' && outcome.code !== 'not-configured') {
      return { status: 'unreachable', provider: 'fcm', error: outcome.detail };
    }

    return {
      status: outcome.status,
      provider: 'fcm',
      error: outcome.status === 'sent' ? null : outcome.detail,
    };
  }

  /**
   * A channel this worker does not know.
   *
   * Reachable only if `message_outbox_channel_check` gains a value and this
   * function is not taught about it — so it names the channel rather than
   * pretending to have tried.
   */
  return {
    status: 'skipped',
    error: `The drain has no sender for the "${row.channel}" channel.`,
  };
};

/* -------------------------------------------------------------------------- */
/* Pace — and why it is not here                                              */
/* -------------------------------------------------------------------------- */

/**
 * How fast this worker may speak to a gateway is NOT decided in this file.
 *
 * It was, briefly, and it was in the wrong place. A rate limit is a fact about
 * the gateway ACCOUNT, not about the drain: the campaign sender, the admission
 * credentials and the Test connection button all reach the same Spring Edge
 * key, and a limiter that only the drain respected would be a limiter the
 * gateway never saw the benefit of. It lives in `lib/messaging/rate-limit.ts`,
 * beside the adapters, keyed on the provider rather than on the channel — which
 * is the right key, since two schools on different providers share nothing.
 *
 * ── What SCALE-PLAN assumed about batching, and what is actually there ─────
 * The plan costs Session G's batching as the difference between possible and
 * impossible: "SMS bulk 1,000+ numbers/call → 2M messages = ~2,000 calls". That
 * arithmetic does not survive contact with the providers this codebase speaks
 * to. WhatsApp's Cloud API takes one message per request and has no batch
 * endpoint at all. FCM v1 is one request per token — and is not a channel on
 * this deployment (see `routing.ts`). SES has `SendBulkEmail`, but it sends a
 * TEMPLATE with per-destination substitutions, and this product renders its own
 * bodies.
 *
 * And underneath all of that: every message this system sends is personalised.
 * "Aditya Iyengar was marked absent" is not one body sent to many numbers, and
 * a bulk endpoint carries exactly one body. Bulk helps a campaign with
 * identical text; it does not help an alert run, which is most of the traffic.
 *
 * Spring Edge is the one place where a batch is available and worth taking —
 * `sendSpringEdgeSmsBatch` — and it belongs to the adapter for the same reason
 * the limiter does.
 */

/* -------------------------------------------------------------------------- */
/* The one that sends nothing                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A delivery that writes the log row and calls no provider.
 *
 * This exists for one thing: Session E's acceptance test queues ten thousand
 * messages, kills the worker mid-run, restarts it and has to be able to count
 * what came out. Ten thousand real emails is not a test anybody runs twice, and
 * the question being asked — was anything sent twice, was anything lost — is a
 * question about the claim machinery, not about SMTP.
 *
 * ── Why it refuses to exist in production ─────────────────────────────────
 * A drain that could be told to stop sending and report success is a worse
 * failure than one that cannot be tested: it would look exactly like a healthy
 * queue while every message in it evaporated. So the refusal is not a flag, a
 * header or an environment variable somebody could set — it throws on a
 * production build, and the route that offers it answers 400 before it gets
 * here.
 */
export const deliverToSink: Deliver = async (row) => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('The outbox sink is a load-test fixture and cannot run on a production build.');
  }

  const supabase = createAdminClient();

  await supabase.from('message_log').insert({
    school_id: row.school_id,
    channel: row.channel,
    purpose: row.purpose,
    recipient: row.recipient,
    status: 'sent',
    provider: 'sink',
    provider_ref: `sink:${row.id}`,
    error: null,
    preview: row.body.slice(0, 160),
    // The OUTBOX row's own id, so "was anything sent twice" is a question one
    // count answers. The real senders record the business entity here; this
    // records the queue row, which is what the test counts.
    entity_type: 'message_outbox',
    entity_id: row.id,
    outbox_id: row.id,
    created_by: row.created_by,
  });

  return { status: 'sent', provider: 'sink', providerRef: `sink:${row.id}` };
};

/* -------------------------------------------------------------------------- */
/* The drain                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Of these reclaimed messages, which ones already went out?
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * A worker killed between handing a message to a gateway and committing that
 * it had leaves the row on a lease. The lease expires, another worker claims
 * it, and — before 0435 — sent it again. Measured: killing the worker during a
 * 600-message run stranded 200 rows, and 28 of them had already been delivered.
 *
 * So a row coming round for a second time is asked about first. One query per
 * batch, on an index, and only for rows that have actually been tried before:
 * a first attempt cannot have a delivery record, and asking about it would put
 * a round trip in front of every message this system sends.
 *
 * ── Why the one query is now up to three ──────────────────────────────────
 * `batch` is a caller's number — the drain route takes it from a request body
 * and the load harness has run it at 500 — and the question went out as a
 * single `.in(…)` of every retried id. At 500 that is an 18 KB URL, and the
 * answer was capped at the 1,000 rows PostgREST returns without saying so.
 * Both ends of that are the bug `select-all.ts` exists for: a short answer
 * here reads as "not delivered yet", which is the one reading that sends a
 * message twice. `selectAllIn` chunks the ids and pages the rows, so for the
 * default batch of 100 it is the same single request it always was.
 */
async function alreadyDelivered(
  supabase: ReturnType<typeof createAdminClient>,
  rows: MessageOutboxRow[],
): Promise<Set<string>> {
  // `attempts` is incremented at claim time, so 1 means "this is the first
  // attempt" — nothing to ask about.
  const retried = rows.filter((row) => row.attempts > 1).map((row) => row.id);
  if (retried.length === 0) return new Set();

  let logs: { outbox_id: string | null }[];
  try {
    logs = await selectAllIn<{ outbox_id: string | null }>(
      retried,
      (chunk) =>
        supabase
          .from('message_log')
          .select('outbox_id')
          .in('outbox_id', chunk)
          .eq('status', 'sent') as never,
      { label: 'message_log/already-delivered' },
    );
  } catch (error) {
    /**
     * Asked and not answered.
     *
     * The message is sent, because the alternative is dropping a message that
     * may never have gone out at all — a duplicate is a nuisance and a silence
     * is the bug this whole session exists to remove. Said out loud, because a
     * drain that cannot ask this question will duplicate on every recovery.
     *
     * Reached by a throw rather than by an `error` field now, which is the same
     * event: `selectAllIn` turns a failed page into an exception, and a failure
     * on the second chunk discards the first — the same empty answer, and the
     * same conservative direction, as the single read it replaces.
     */
    console.error(
      'outbox drain: could not check for earlier deliveries',
      error instanceof Error ? error.message : String(error),
    );
    return new Set();
  }

  return new Set(logs.map((log) => log.outbox_id).filter((id): id is string => Boolean(id)));
}

export interface DrainOptions {
  /** How many messages one claim takes, per school. */
  batch?: number;
  /** The most one school may have sent for it in a single run. */
  perSchool?: number;
  /** The most schools one run will visit. Anything beyond is logged, not dropped silently. */
  maxSchools?: number;
  /** How many schools are drained at once. */
  concurrency?: number;
  /** How many messages of one school are in flight at once. */
  perSchoolConcurrency?: number;
  /** Stop claiming after this long, so the run ends before its host kills it. */
  budgetMs?: number;
  /**
   * How long a claim is honoured before another worker may take the message.
   *
   * The default lives in SQL (five minutes) and is right for production: it has
   * to be comfortably longer than any real send and comfortably shorter than
   * the gap between runs. It is settable because recovery time is a property of
   * the deployment, not of the schema — and because an acceptance test that had
   * to sit through five real minutes to prove a kill is survivable is a test
   * nobody runs twice.
   */
  leaseSeconds?: number;
  /** Who is holding the lease — appears in `claimed_by` and in the requeue message. */
  worker?: string;
  /** Swapped out by the load test. Production never passes this. */
  deliver?: Deliver;
  /**
   * Drain ONE school and nobody else.
   *
   * ── Why this exists ────────────────────────────────────────────────────
   * The load harness runs this same function in a process of its own, usually
   * with `--sink`, which marks everything it claims as sent without sending
   * it. Unscoped, that worker claims whatever is pending ANYWHERE in the
   * database — and on 2026-09-17 a real tenant queued six messages at noon
   * while exactly such a run was in progress. A test must not be able to
   * swallow a school's messages, and the claim function has taken a school
   * since it was written; only the harness never passed one.
   *
   * Production never sets this: a drain that serves one school is not a drain.
   */
  onlySchool?: string;
}

export interface DrainReport {
  requeued: number;
  schools: number;
  /** Schools with messages waiting that this run did not reach. See `maxSchools`. */
  schoolsLeft: number;
  claimed: number;
  sent: number;
  failed: number;
  skipped: number;
  retried: number;
  /** Moved to their fallback channel — a number with no WhatsApp, and an SMS instead. */
  fellback: number;
  /** True when the run stopped on its own clock rather than because the queue was empty. */
  outOfTime: boolean;
  /**
   * True when the per-school ordering could not be read and this run drained
   * without it. Messages still went out; no school was guaranteed its share.
   */
  unfair: boolean;
  /**
   * Why a run did less than it looks like it did.
   *
   * Every failure named here is recoverable by design — the claim is not made,
   * the batch is not closed, the next run tries again — and every one of them
   * used to leave nothing behind but a `console.error` on a host nobody reads.
   * A claim that is REFUSED and a queue that is EMPTY both arrive as
   * `claimed: 0`, which is how a queue that has never delivered a message can
   * report success every five minutes for a week.
   *
   * Bounded and de-duplicated: one broken credential fails once per school, and
   * a hundred identical sentences would bury the one that is different.
   */
  errors: string[];
  ms: number;
}

const DEFAULTS = {
  batch: 100,
  perSchool: 500,
  maxSchools: 100,
  concurrency: 6,
  perSchoolConcurrency: 8,
  /**
   * Four minutes against a `maxDuration` of five. The margin is for the last
   * batch in flight when the clock runs out: a run that stops claiming at 4:00
   * still has to finish and close what it holds, and a run killed mid-close
   * leaves rows on a lease for the next one to pick up.
   */
  budgetMs: 240_000,
};

/** Run `work` over `items`, `limit` at a time, in order of readiness. */
async function pool<T, R>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = next++;
      if (index >= items.length) return;
      results[index] = await work(items[index]);
    }
  });

  await Promise.all(runners);
  return results;
}

/**
 * What one full run can plausibly hand to the gateways before `budgetMs` stops
 * it: four minutes at the ~80/sec a provider allows is a little under twenty
 * thousand messages.
 *
 * It is an estimate and it is only ever used to DIVIDE — see `perSchool` below.
 * Nothing is sent because this number says so; `budgetMs` and the rate limiter
 * are what actually stop a run. Being wrong here makes the fairness share too
 * generous or too mean, not the run too long.
 */
const RUN_CAPACITY = 20_000;

/** At most this many distinct failures are carried back in one report. */
const MAX_REPORTED_ERRORS = 10;

/** Record a failure on the report as well as on the console. See `DrainReport.errors`. */
function note(report: DrainReport, where: string, message: string): void {
  const line = `${where}: ${message}`;
  if (report.errors.length >= MAX_REPORTED_ERRORS || report.errors.includes(line)) return;
  report.errors.push(line);
}

export async function drainOutbox(options: DrainOptions = {}): Promise<DrainReport> {
  /**
   * Read one key at a time, NOT `{ ...DEFAULTS, ...options }`.
   *
   * A spread does not skip a key whose value is `undefined` — it copies the
   * `undefined` over the default. Every caller that builds its options from an
   * optional request body therefore erased all six of these:
   *
   *     drainOutbox({ batch: body.batch, perSchool: body.perSchool, … })
   *
   * With an empty body that is `perSchool: undefined`, `while (done < undefined)`
   * is false on the first test, and the claim loop never runs once. The drain
   * answers `{"schools":2,"claimed":0,"errors":[]}` — it found the schools, it
   * reported no failure, and it never asked for a single message. That is what
   * `/api/communication/outbox-drain` sent on every call it has ever served, and
   * it is why the outbox had delivered nothing: not a credential, not a lease,
   * not the gateway. A loop that never started.
   */
  const settings = {
    batch: options.batch ?? DEFAULTS.batch,
    maxSchools: options.maxSchools ?? DEFAULTS.maxSchools,
    concurrency: options.concurrency ?? DEFAULTS.concurrency,
    perSchoolConcurrency: options.perSchoolConcurrency ?? DEFAULTS.perSchoolConcurrency,
    budgetMs: options.budgetMs ?? DEFAULTS.budgetMs,
  };
  const deliver = options.deliver ?? deliverForReal;
  const worker = options.worker ?? `drain-${process.env.VERCEL_REGION ?? 'local'}-${process.pid}`;
  const started = Date.now();
  const supabase = createAdminClient();

  const report: DrainReport = {
    requeued: 0,
    schools: 0,
    schoolsLeft: 0,
    claimed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    retried: 0,
    fellback: 0,
    outOfTime: false,
    unfair: false,
    errors: [],
    ms: 0,
  };

  /* ── 1. What the last worker was holding when it stopped ───────────────── */
  //
  // Before anything else, because those messages are the oldest thing in the
  // queue and because a deploy in the middle of a run is the normal way this
  // happens, not an exotic one.
  const { data: requeued, error: requeueError } = await supabase.rpc(
    'requeue_stale_outbox_claims',
    options.leaseSeconds === undefined
      ? {}
      : { p_lease: `${Math.max(options.leaseSeconds, 0)} seconds` },
  );
  if (requeueError) {
    console.error('requeue_stale_outbox_claims failed', requeueError.message);
    note(report, 'requeue', requeueError.message);
  }
  report.requeued = requeued ?? 0;

  /* ── 2. Who is waiting ─────────────────────────────────────────────────── */
  //
  // One more than the cap, so the report can say whether the cap bit (rule 6:
  // a truncation that does not say what it dropped reads as "we did it all").
  //
  // Skipped entirely for a single-school run: there is nothing to be fair
  // about, and the scan this does is the most expensive statement in the drain.
  const { data: waiting, error: waitingError } = options.onlySchool
    ? { data: null, error: null }
    : await supabase.rpc('outbox_pending_schools', {
        p_limit: settings.maxSchools + 1,
      });

  /**
   * Fairness is an optimisation. Delivery is the requirement.
   *
   * This query groups over every pending row to answer "who is waiting, most
   * urgent first" — 105ms at 50,000 rows measured, but it is a full scan of the
   * backlog and it is the first thing here that will time out under a busy
   * database. It did, during this session's own load test, and the drain
   * answered by returning with NOTHING SENT. That is the wrong trade by a long
   * way: a run that sends every school's messages in an arbitrary order is
   * worth a great deal more than a run that sends none of them in a fair one.
   *
   * So a failure here falls through to one school-less claim loop. It has no
   * fairness — a tenant with forty thousand queued messages can take the whole
   * run — but it moves, it is bounded by `perSchool`, and the next run gets the
   * ordered list back as soon as the database is calm.
   */
  if (waitingError) {
    console.error(
      `outbox_pending_schools failed (${waitingError.message}) — draining without fairness this run`,
    );
    report.unfair = true;
    note(report, 'pending_schools', waitingError.message);
  }

  const queues = options.onlySchool
    ? [{ school_id: options.onlySchool as string | null, pending: 0, top_priority: 5, oldest: '' }]
    : waitingError
      ? [{ school_id: null as string | null, pending: 0, top_priority: 5, oldest: '' }]
      : (waiting ?? []);
  const visiting = queues.slice(0, settings.maxSchools);
  report.schools = visiting.length;
  report.schoolsLeft = Math.max(queues.length - visiting.length, 0);

  /**
   * The fairness share, worked out once it is known who is actually waiting.
   *
   * `perSchool` exists so that one tenant's forty-thousand-message fee run
   * cannot become the whole drain while four hundred other schools watch
   * nothing happen. That is the right rule when four hundred schools are
   * waiting. When ONE is, there is nobody to be fair to, and a flat 500 meant
   * that school took 500 messages and the run then ended with almost all of its
   * four minutes unspent — 40,000 messages needed eighty runs and six and a
   * half hours, for work the gateway would have taken in eight minutes.
   *
   * So the share is the run's capacity split between the schools in front of
   * us, and never below the flat figure it replaces:
   *
   *     1 school waiting     20,000 each   (in practice: until `budgetMs`)
   *     10 schools            2,000 each
   *     40 or more              500 each   (the floor, unchanged)
   *
   * A caller that names its own `perSchool` still wins — the kick in
   * `outbox.ts` asks for one batch on purpose and must keep getting one.
   */
  const perSchool =
    options.perSchool ??
    Math.max(DEFAULTS.perSchool, Math.ceil(RUN_CAPACITY / Math.max(visiting.length, 1)));

  if (report.schoolsLeft > 0) {
    console.warn(
      `outbox drain: ${report.schoolsLeft}+ school(s) with messages waiting were not reached this run ` +
        `(maxSchools=${settings.maxSchools}) — they go first next run, which is ordered by urgency then age.`,
    );
  }

  /* ── 3. Claim, send, close — per school ────────────────────────────────── */

  const outOfTime = () => Date.now() - started > settings.budgetMs;

  await pool(visiting, settings.concurrency, async (queue) => {
    let done = 0;

    while (done < perSchool) {
      if (outOfTime()) {
        report.outOfTime = true;
        return;
      }

      const { data: claimed, error: claimError } = await supabase.rpc('claim_outbox_batch', {
        p_limit: Math.min(settings.batch, perSchool - done),
        p_worker: worker,
        // Null when the fairness query could not answer: claim from whoever is
        // next in the ladder, across every school. See above.
        p_school: queue.school_id,
      });

      if (claimError) {
        console.error(`claim_outbox_batch failed for ${queue.school_id}`, claimError.message);
        note(report, `claim (${queue.school_id ?? 'every school'})`, claimError.message);
        return;
      }

      const rows = (claimed ?? []) as MessageOutboxRow[];
      if (rows.length === 0) return;

      report.claimed += rows.length;
      done += rows.length;

      const sentBefore = await alreadyDelivered(supabase, rows);

      const verdicts = await pool(rows, settings.perSchoolConcurrency, async (row) => {
        /**
         * Delivered by the worker that died holding it. Closed, not re-sent.
         *
         * Counted as sent because it WAS sent — the row in `message_log` says
         * so, and it is the same row the school reads in its delivery history.
         */
        if (sentBefore.has(row.id)) {
          return {
            row,
            verdict: {
              status: 'sent' as const,
              provider: 'recovered',
              error: null,
            },
          };
        }

        try {
          return { row, verdict: await deliver(row) };
        } catch (error) {
          /**
           * A sender that threw.
           *
           * Nothing in `lib/messaging` is supposed to — every function there
           * returns an outcome — but a worker that trusts that and is wrong
           * loses the whole batch and leaves it on a lease. Caught here, the
           * message is merely retried.
           */
          return {
            row,
            verdict: {
              status: 'failed' as const,
              error: error instanceof Error ? error.message : 'The sender threw.',
            },
          };
        }
      });

      const { data: closed, error: finishError } = await supabase.rpc('finish_outbox_batch', {
        p_results: verdicts.map(({ row, verdict }) => ({
          id: row.id,
          created_at: row.created_at,
          status: verdict.status,
          provider: verdict.provider ?? null,
          provider_ref: verdict.providerRef ?? null,
          error: verdict.error ?? null,
        })),
      });

      if (finishError) {
        /**
         * The batch was sent and could not be written down.
         *
         * Nothing is marked, so the lease expires and the next run sends them
         * again — the duplicate this design admits to. Loud, because a drain
         * that cannot close its batches will duplicate everything it touches
         * and the counts alone would look like a healthy busy queue.
         */
        console.error('finish_outbox_batch failed — the batch will be retried', finishError.message);
        note(report, 'finish', finishError.message);
        return;
      }

      const summary = closed?.[0];
      report.sent += summary?.sent ?? 0;
      report.retried += summary?.retried ?? 0;
      report.failed += summary?.failed ?? 0;
      report.skipped += summary?.skipped ?? 0;

      /**
       * A campaign's own counts, now that this batch has closed (0481).
       *
       * `deliver.ts` used to fill `delivered_count` in the request that sent the
       * campaign, from what the providers had just accepted. It queues now, so
       * that number has to arrive from here — and it arrives per BATCH, one
       * statement for every campaign the batch touched, never one per message.
       *
       * Distinct ids, because a batch of a hundred is very often a hundred rows
       * of the SAME campaign: that is one call, not a hundred updates fighting
       * over one row.
       *
       * Not fatal. The messages are delivered and recorded; what a failure here
       * costs is a stale number on a screen, which the next batch — or the next
       * pass over the same campaign — puts right.
       */
      const campaigns = [
        ...new Set(
          verdicts
            .filter(({ row }) => row.entity_type === 'communications' && row.entity_id)
            .map(({ row }) => row.entity_id as string),
        ),
      ];

      if (campaigns.length > 0) {
        const { error: rollupError } = await supabase.rpc('refresh_campaign_delivery', {
          p_ids: campaigns,
        });
        if (rollupError) {
          console.error('refresh_campaign_delivery failed', rollupError.message);
          note(report, 'rollup', rollupError.message);
        }
      }
      report.fellback += summary?.fellback ?? 0;

      /**
       * Remember the numbers that refused, so tomorrow's message is addressed
       * right the first time.
       *
       * After the close, never before: a worker that died between learning this
       * and closing the batch would otherwise have taught the platform that a
       * number has no WhatsApp on the strength of a send it never finished.
       *
       * One call per DISTINCT number, and only for the handful in a batch that
       * were refused — an audience of four hundred where two parents have no
       * WhatsApp costs two round trips, not four hundred.
       */
      const discovered = new Map<string, string>();
      for (const { row, verdict } of verdicts) {
        if (verdict.status === 'unreachable') {
          discovered.set(`${row.channel}\u0000${row.recipient}`, verdict.error ?? '');
        }
      }

      if (discovered.size > 0) {
        /**
         * A few at a time, not all at once.
         *
         * One RPC per distinct refused number is unavoidable — it is a write,
         * keyed on the number, with no batch form — but the fan-out was a bare
         * `Promise.all`. A batch is `settings.batch` rows (100 by default, and a
         * caller may ask for more), so a WhatsApp run against a school where
         * nobody has the app would fire a hundred concurrent writes at a
         * database whose whole connection budget is sixty — while the other five
         * schools in this run did the same. `mapWithLimit` makes the same calls,
         * over the same distinct numbers, eight in flight. Nothing reads the
         * result and each call is independent, so the order they land in has
         * never mattered; what mattered is that they all land, and they do.
         */
        await mapWithLimit([...discovered], async ([key, detail]) => {
          const [channel, recipient] = key.split('\u0000');
          const { error } = await supabase.rpc('note_channel_unreachable', {
            p_channel: channel,
            p_recipient: recipient,
            p_reason: 'not_registered',
            p_detail: detail || null,
          });
          // Not fatal: the message has already been moved to its fallback and
          // the parent will be reached. All that is lost is the shortcut next
          // time, which costs one wasted API call.
          if (error) console.error('note_channel_unreachable failed', error.message);
        });
      }
    }
  });

  // Whatever the pass did, it does not hand its megabytes to the next one.
  forgetLoadedAttachments();

  report.ms = Date.now() - started;
  return report;
}

import 'server-only';

/**
 * How fast this process is allowed to speak to each gateway.
 *
 * ── The failure this exists to prevent ─────────────────────────────────────
 * Session E gave the drain a concurrency pool: six schools at once, eight
 * messages in flight per school. That is up to forty-eight simultaneous
 * requests to the same gateway account, and nothing anywhere asked whether the
 * gateway would take them at that speed.
 *
 * A gateway's answer to "too fast" is not a slower response. Spring Edge and
 * Kaleyra refuse; SES answers 429; Meta throttles the number. Every one of
 * those comes back through `lib/messaging` as a FAILED message, which the
 * outbox then retries — so the first thing an overloaded gateway produces is
 * more traffic, and the second is a school's alert marked failed for a reason
 * that had nothing to do with the school, the parent or the message.
 *
 * ── Why even spacing rather than a token bucket ────────────────────────────
 * A bucket lets a burst through and then throttles. Bursts are precisely what
 * a gateway's window counter notices: forty-eight requests in one tenth of a
 * second followed by nine tenths of silence is, to a limiter counting per
 * second, indistinguishable from a flood, and it is the shape most likely to
 * trip a per-second cap even when the per-minute average is far below it.
 *
 * So admission is evenly spaced: at ten a second, callers are let through one
 * every hundred milliseconds. It is also strictly first-come-first-served,
 * which a bucket is not — a bucket wakes every waiter at once to race for the
 * same token, and at forty-eight waiters that is forty-seven wasted wake-ups
 * per token and an arrival order that depends on the scheduler.
 *
 * ── What this does NOT do, and it matters ──────────────────────────────────
 * It is PER PROCESS. `fly.toml` runs two machines and Vercel may run many
 * functions at once, so the real ceiling at the gateway is this number times
 * however many processes are sending. A cross-process limit needs shared state
 * — a Postgres advisory lock or a counter row — and that is a round trip per
 * message, which is the shape SCALE-PLAN exists to remove.
 *
 * The honest way to use this is therefore: set it to the gateway's limit
 * DIVIDED BY the number of sending processes. Two Fly machines and a documented
 * 20/sec means 10 here. That is stated in the settings table below rather than
 * left for somebody to work out after the first refusal.
 *
 * ── Every default here is an assumption ────────────────────────────────────
 * SCALE-PLAN → SESSION G says: "CONFIRM the real batch size and per-second
 * limit with the provider before coding; if unknown, make both configurable and
 * state the assumption in code comments." None of these has been confirmed with
 * a provider — there is no support contact on file for Spring Edge or Kaleyra,
 * and the SES account does not exist yet. They are therefore deliberately
 * CONSERVATIVE: too slow costs wall-clock on a drain that runs every five
 * minutes, too fast costs refused messages and a reputation with the gateway.
 *
 * Each is overridable by environment variable, and the variable is the thing to
 * change once somebody has an answer in writing. Do not raise a default here on
 * the strength of a number read on a forum.
 */

/* -------------------------------------------------------------------------- */
/* The settings                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Messages per second, per process, per provider.
 *
 * | provider     | default | where the number comes from                        |
 * |--------------|---------|----------------------------------------------------|
 * | `springedge` |       4 | Spring Edge documents 300 send requests a minute   |
 * |              |         | per API key (5/sec) and answers 429 above it. 4 is  |
 * |              |         | 80% of that, the same margin as SES. Was 10 —       |
 * |              |         | twice the documented ceiling — until 2026-12-02.    |
 * |              |         | Divide by the number of sending processes.          |
 * | `kaleyra`    |      10 | UNCONFIRMED. Same.                                  |
 * | `ses_api`    |      11 | SES starts new accounts at ~14/sec and answers 429  |
 * |              |         | above it. 11 is 80% of that, leaving room for the   |
 * |              |         | fact that SES measures its own window, not ours.    |
 * |              |         | Raise it when the rate-increase ticket is granted   |
 * |              |         | (SES-SETUP.md step 2) — and divide by the number of |
 * |              |         | sending processes first.                            |
 * | `resend`     |       8 | Resend allows 2/sec on its free plan and 10/sec on  |
 * |              |         | the paid ones. 8 is 80% of the paid figure — leave  |
 * |              |         | it there while any free key is in use and it will   |
 * |              |         | simply queue, which is the harmless direction.      |
 * | `meta`       |      20 | UNCONFIRMED. Meta publishes a per-number throughput |
 * |              |         | that varies with quality rating, so there is no one |
 * |              |         | correct figure to hard-code.                         |
 *
 * Anything not listed gets `DEFAULT_RATE`, which is slow on purpose: an unknown
 * gateway is one whose limit nobody has looked up.
 */
const DEFAULT_RATE = 5;

const RATES: Record<string, number> = {
  springedge: 4,
  kaleyra: 10,
  ses_api: 11,
  resend: 8,
  meta: 20,
  /**
   * Two orders of magnitude above the others, and deliberately.
   *
   * Every rate above it is a metered gateway that bills per message and refuses
   * when pushed. FCM is neither: it is free, it publishes no per-project send
   * ceiling for the v1 endpoint, and the real constraint is this process's own
   * sockets. Left on the default, a campaign to a million devices would have
   * been paced at a rate that takes days — the limiter would have become the
   * outage it exists to prevent.
   *
   * 500/s is one million devices in about thirty-three minutes per sending
   * process, and `MESSAGING_RATE_FCM` moves it without a rebuild. Raise it only
   * together with the drain's concurrency: spacing admission faster than the
   * pool can make requests changes nothing.
   */
  fcm: 500,
};

/**
 * `MESSAGING_RATE_SPRINGEDGE=25` and so on. Read per call rather than captured
 * at import, so a worker restarted with a new value picks it up without a
 * rebuild, and so a test can set one.
 *
 * Not in `lib/env.ts`: that module is reached from `lib/supabase/client.ts` and
 * therefore lands in the client chunk of every route, and the file says in its
 * own header to put server-only settings behind a server-only module instead.
 */
function configured(provider: string): number | null {
  const key = `MESSAGING_RATE_${provider.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return null;

  const value = Number(raw);
  // A nonsense value is ignored rather than obeyed. `MESSAGING_RATE_SES_API=0`
  // would otherwise stop the platform sending and look like an outage.
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`${key}="${raw}" is not a positive number — ignoring it.`);
    return null;
  }
  return value;
}

export function ratePerSecond(provider: string): number {
  return configured(provider) ?? RATES[provider] ?? DEFAULT_RATE;
}

/* -------------------------------------------------------------------------- */
/* The gate                                                                   */
/* -------------------------------------------------------------------------- */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The next moment each provider is allowed to be spoken to.
 *
 * One number per provider, held for the life of the process. It is deliberately
 * not a queue of waiters: each caller claims its slot synchronously — the line
 * `slots.set(...)` below happens with no `await` before it — and then sleeps
 * until that slot arrives. Two callers therefore cannot be given the same slot,
 * and the order they claim in is the order they send in.
 */
const slots = new Map<string, number>();

/**
 * Wait until this process may send one more message through `provider`.
 *
 * Call it immediately before the request and never around anything else: a slot
 * is claimed the moment this is called, so wrapping retries or logging inside
 * the gate spends a slot on work that is not a message.
 */
export async function takeSendSlot(provider: string): Promise<void> {
  const rate = ratePerSecond(provider);
  const gap = 1000 / rate;

  const now = Date.now();
  /*
    `Math.max(now, …)` is what stops an idle provider banking credit. Without
    it, a queue that has been quiet for an hour would have a slot value an hour
    in the past, and the next thousand messages would all compute a wait of zero
    and leave at once — which is the burst this module exists to avoid, arriving
    at exactly the moment a drain wakes up to a full queue.
  */
  const at = Math.max(now, slots.get(provider) ?? 0);
  slots.set(provider, at + gap);

  const wait = at - now;
  if (wait > 0) await sleep(wait);
}

/**
 * For tests and for a worker that wants a clean slate between runs. Not called
 * in production: the spacing is supposed to survive across drains within one
 * process, or a run ending and another starting immediately would be two bursts
 * back to back.
 */
export function resetSendSlots(): void {
  slots.clear();
}

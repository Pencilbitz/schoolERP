import { runAssistantTurn, type AssistantEvent } from '@/features/assistant/agent';
import { assistantReady } from '@/features/assistant/config';
import {
  assistantSettingsFor,
  isRefusal,
  resolveAssistantCaller,
} from '@/features/assistant/context';
import { askSchema } from '@/features/assistant/schema';
import { recordActivity } from '@/lib/audit';

/**
 * The assistant's one door.
 *
 * ── Why a route handler and not a server action ────────────────────────────
 * The answer is streamed. A reader watching a panel fill in is looking at a
 * different product from one watching a spinner for eight seconds, and a server
 * action returns once.
 *
 * ── The middleware line this route needs ───────────────────────────────────
 * `PORTAL_API_PREFIXES` in `src/lib/supabase/middleware.ts` lists this path.
 * Without it a parent's fetch is answered with a 307 to `/parent`, the browser
 * follows it, and the panel receives the portal's HTML at 200 — the exact
 * failure that broke every Download button in both portals (see that file's
 * header). It is listed there on its own terms: it requires a session, its
 * tools read only what that session's own grants admit, and the only rows it
 * writes are the assistant's own transcript and notes.
 *
 * ── Cross-site POSTs ──────────────────────────────────────────────────────
 * Refused before this file runs. `src/proxy.ts` rejects any `/api/` request
 * carrying an `Origin` that is not this host, which is what stops another site
 * spending a school's token allowance with a signed-in administrator's cookie.
 */

/** Node, not edge: the agent reads cookies and talks to Postgres through them. */
export const runtime = 'nodejs';

/**
 * A long answer with five tool rounds behind it can take most of a minute.
 * 60s is the ceiling this deployment's plan allows; past it the stream is cut
 * and the panel shows what arrived, which the transcript also holds.
 */
export const maxDuration = 60;

const NDJSON = 'application/x-ndjson; charset=utf-8';

function refuse(message: string, status: number): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function POST(request: Request): Promise<Response> {
  if (!assistantReady()) {
    return refuse('The assistant is not configured on this deployment.', 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refuse('That request could not be read.', 400);
  }

  const parsed = askSchema.safeParse(body);
  if (!parsed.success) {
    return refuse(parsed.error.issues[0]?.message ?? 'That question could not be read.', 400);
  }

  const { question, threadId, audience, pagePath } = parsed.data;

  const caller = await resolveAssistantCaller(audience);
  if (isRefusal(caller)) return refuse(caller.refused, 403);

  const settings = await assistantSettingsFor(caller.schoolId);
  if (!settings.is_enabled) {
    return refuse('Your school has switched the assistant off.', 403);
  }

  /*
    Logged, not awaited, and the QUESTION is the detail.

    Same discipline as `globalSearch`: an audit trail of what people asked is
    how you find out that one account interrogated the fee ledger on a Sunday
    night. The answer is not logged here — it is in `assistant_messages`, which
    is the record, and duplicating it into the activity log would double every
    transcript for no new fact.
  */
  if (caller.audience !== 'operator') {
    void recordActivity({
      action: 'assistant_ask',
      detail: question.slice(0, 200),
      meta: { audience, page: pagePath ?? null },
    });
  }

  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: AssistantEvent) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        for await (const event of runAssistantTurn({
          caller,
          settings,
          question,
          threadId: threadId ?? null,
          pagePath: pagePath ?? null,
          audience,
        })) {
          send(event);
        }
      } catch (error) {
        /*
          The generator handles its own failures and yields an `error` event, so
          reaching here means something further out broke — a closed connection,
          most often. Enqueueing into a controller the client has already
          abandoned throws again, hence the inner catch: a disconnected reader
          must not surface as an unhandled rejection in the server log.
        */
        console.error('[assistant] stream failed:', error);
        try {
          send({ t: 'error', v: 'The assistant stopped unexpectedly. Please try again.' });
        } catch {
          /* The reader has gone. Nothing to tell. */
        }
      } finally {
        try {
          controller.close();
        } catch {
          /* Already closed by the disconnect. */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': NDJSON,
      'cache-control': 'no-store, no-transform',
      /* Nginx and some corporate proxies buffer a response until it completes,
         which turns a stream back into a spinner. This asks them not to. */
      'x-accel-buffering': 'no',
    },
  });
}

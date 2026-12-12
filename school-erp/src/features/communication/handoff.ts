import { SEGMENT_KINDS, type SegmentKind } from './schema';

/**
 * Carrying a selection made somewhere else into the composer.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * A screen with rows and tick boxes — the admissions pipeline, and any list
 * after it — is where a school decides WHO a message is for. The composer is
 * where it decides what the message says, and it is the only place that can
 * schedule one, attach a circular to it, route it down the SMS→WhatsApp
 * cascade, or put it through approval. The two were unreachable from each
 * other: having ticked eleven applicants, the only way to reach the real
 * composer was to open it from the menu and find those eleven people again by
 * name in its picker.
 *
 * So the selection travels, in the address. `composeHandoffQuery` is called by
 * the screen holding the rows; `parseComposeHandoff` by the composer's page,
 * which resolves the ids to names on the server and hands them to the wizard
 * as ordinary props.
 *
 * ── Why the address and not session storage ───────────────────────────────
 * Storage would carry more and shorten the URL, and it was written that way
 * first. It has to be read on the client, though, which means the composer
 * paints once with no recipients and again with twelve — the same
 * seed-state-from-an-effect shape the send dialog's own header argues against,
 * and which React's lint now refuses outright. Props from a server component
 * are on screen in the first paint, which is what a sender needs to see.
 *
 * It also makes the handoff a real link: middle-clickable, back-button-safe,
 * and reproducible from the address bar when somebody reports that the wrong
 * people came across.
 *
 * ── What is NOT trusted here ──────────────────────────────────────────────
 * The ids. They are the browser's word for what was ticked. The names shown
 * are read back from the database under the sender's own session, so an id
 * belonging to another school resolves to nothing and never becomes a chip —
 * and `audience.ts` re-reads every one of them again at send time.
 */

/**
 * The most people one handoff carries.
 *
 * Not a send limit: the composer addresses whole classes and knows nothing of
 * this number. It is what an ADDRESS can carry. A UUID costs 37 characters
 * here, and this request also carries the session cookies — a few hundred ids
 * would put the whole request within reach of Node's 16 KB header ceiling,
 * whose failure mode is a refused request rather than a short recipient list.
 *
 * A hundred hand-picked families is already well past the point where the
 * composer's own filters — a stage, a class, a bus route — are the better
 * tool. Whatever the cap cuts is reported rather than dropped quietly: the
 * true count travels beside the ids and the composer says both numbers.
 */
export const COMPOSE_HANDOFF_LIMIT = 100;

export interface ComposeHandoff {
  /** Which of the composer's groups these ids belong to. */
  kind: SegmentKind;
  ids: string[];
  /** How many were ticked, before the cap. Equal to `ids.length` normally. */
  selected: number;
}

/**
 * The query string that carries a selection to `/communication/compose`.
 *
 * Returned without the leading `?` so the caller writes the path itself —
 * which keeps the route literal visible at the call site, where the app's
 * route types can see it.
 */
export function composeHandoffQuery(kind: SegmentKind, ids: string[]): string {
  const unique = [...new Set(ids.filter(Boolean))];

  const params = new URLSearchParams({
    to: kind,
    ids: unique.slice(0, COMPOSE_HANDOFF_LIMIT).join(','),
  });

  // Only when it differs from what came across, so the ordinary link stays
  // readable and the composer only has something extra to say when there is
  // something extra to say.
  if (unique.length > COMPOSE_HANDOFF_LIMIT) params.set('n', String(unique.length));

  return params.toString();
}

/**
 * What the composer was asked to address, off its own search params.
 *
 * Null for an ordinary visit, which is most of them. Nothing here is trusted
 * beyond its shape — the ids are looked up under the sender's session before
 * any of them becomes a recipient.
 */
export function parseComposeHandoff(
  params: Record<string, string | string[] | undefined>,
): ComposeHandoff | null {
  const kind = one(params.to);
  if (!kind || !(SEGMENT_KINDS as readonly string[]).includes(kind)) return null;

  const ids = [
    ...new Set(
      (one(params.ids) ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  ].slice(0, COMPOSE_HANDOFF_LIMIT);

  if (ids.length === 0) return null;

  const claimed = Number(one(params.n));

  return {
    kind: kind as SegmentKind,
    ids,
    // A hand-edited `n` must not be able to claim FEWER were selected than
    // arrived, which would have the composer reporting a cap that never bit.
    selected: Number.isFinite(claimed) && claimed > ids.length ? Math.floor(claimed) : ids.length,
  };
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

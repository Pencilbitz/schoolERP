import 'server-only';

/**
 * WhatsApp templates on a Spring Edge account (2026-12-09).
 *
 *   GET /api/whatsapp/v1/<WABA_ID>/message_templates   the only route offered
 *
 * Spring Edge's API reads templates and nothing more: POST and DELETE on the
 * same route answer 405 "Supported methods: GET, HEAD" (checked 2026-12-10).
 * Templates are created and deleted in Spring Edge's own portal; this reads
 * the list back so the console shows Meta's status as of the page load.
 *
 * Meta, not Spring Edge, approves a template: a new one is PENDING for minutes
 * to a day, then APPROVED or REJECTED with a reason.
 */

const BASE = 'https://web.springedge.com/api/whatsapp/v1';
const TIMEOUT_MS = 15_000;

export type TemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';

export interface WhatsappTemplate {
  id: string | null;
  name: string;
  language: string;
  status: string;
  category: string;
  /** Meta's reason, when REJECTED. `NONE` is dropped. */
  rejectedReason: string | null;
  header: string | null;
  body: string | null;
  footer: string | null;
  buttons: string[];
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

/** `{{1}}`, `{{2}}`… in a body, as the numbers used. */
export function templateVariables(body: string): number[] {
  return [...new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
}

async function call(
  method: 'GET',
  url: string,
  apiKey: string,
): Promise<Result<Raw>> {
  try {
    const response = await fetch(url, {
      method,
      headers: {
        apikey: apiKey,
        accept: 'application/json',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
    const raw = await response.text();
    let parsed: Raw | null = null;
    try {
      parsed = obj(JSON.parse(raw));
    } catch {
      parsed = null;
    }
    const error = obj(parsed?.error);
    if (!response.ok || error || !parsed) {
      const said =
        str(error?.error_user_msg) ??
        str(error?.message) ??
        str(parsed?.message) ??
        (raw.trim().slice(0, 200) || 'no explanation');
      return { ok: false, error: `Spring Edge refused it (HTTP ${response.status}): ${said}` };
    }
    return { ok: true, data: parsed };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Network error';
    return { ok: false, error: `Could not reach Spring Edge — ${message}` };
  }
}

function toTemplate(raw: Raw): WhatsappTemplate {
  const components = Array.isArray(raw.components) ? raw.components.map(obj).filter(Boolean) as Raw[] : [];
  const part = (type: string) =>
    components.find((c) => String(c.type).toUpperCase() === type) ?? null;
  const buttons = obj(part('BUTTONS'));
  const reason = str(raw.rejected_reason);
  return {
    id: str(raw.id),
    name: str(raw.name) ?? '(unnamed)',
    language: str(raw.language) ?? '',
    status: (str(raw.status) ?? 'UNKNOWN').toUpperCase(),
    category: (str(raw.category) ?? '').toUpperCase(),
    rejectedReason: reason && reason.toUpperCase() !== 'NONE' ? reason : null,
    header: str(part('HEADER')?.text),
    body: str(part('BODY')?.text),
    footer: str(part('FOOTER')?.text),
    buttons: Array.isArray(buttons?.buttons)
      ? (buttons.buttons as unknown[]).map((b) => str(obj(b)?.text)).filter((t): t is string => Boolean(t))
      : [],
  };
}

/** Every template on the account, newest pages followed up to 500. */
export async function listWhatsappTemplates(
  wabaId: string,
  apiKey: string,
): Promise<Result<WhatsappTemplate[]>> {
  const templates: WhatsappTemplate[] = [];
  let url: string | null = `${BASE}/${encodeURIComponent(wabaId)}/message_templates?limit=100`;
  for (let page = 0; url && page < 5; page += 1) {
    const answer: Result<Raw> = await call('GET', url, apiKey);
    if (!answer.ok) return answer;
    const data = Array.isArray(answer.data.data) ? answer.data.data : [];
    for (const row of data) {
      const raw = obj(row);
      if (raw) templates.push(toTemplate(raw));
    }
    const next: string | null = str(obj(answer.data.paging)?.next);
    // Follow only Spring Edge's own pages: a `next` elsewhere would carry our key there.
    url = next && next.startsWith(`${BASE}/`) ? next : null;
  }
  return { ok: true, data: templates };
}

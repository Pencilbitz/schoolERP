import 'server-only';

import { lookup } from 'node:dns/promises';
import { isIPv4 } from 'node:net';

/**
 * Fetches a URL's `og:` metadata for a chat link preview. Best-effort only —
 * every failure path returns `null` rather than throwing, since a broken or
 * slow link must never stop the message it was sent in from sending (see
 * `insertMessage` in actions.ts, same spirit as the push-notification call).
 *
 * The URL comes from a user-typed message body, so this is an SSRF-shaped
 * problem: a caller could paste `http://169.254.169.254/latest/meta-data/` or
 * `http://localhost:5432` and get the server to fetch it on their behalf.
 * Mitigated by resolving the hostname before fetching and rejecting anything
 * private/loopback/link-local, and by following redirects manually (never
 * `redirect: 'follow'`) so a validated public host can't hand back a 302 to
 * an internal one and have it silently honoured.
 */

const FETCH_TIMEOUT_MS = 4000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 2;

export interface LinkPreviewData {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

function isPrivateIpv4(address: string): boolean {
  const parts = address.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast/reserved
  return false;
}

function isPrivateIpv6(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7
  if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // fe80::/10
  }
  if (normalized.startsWith('::ffff:')) return isPrivateIpv4(normalized.slice(7));
  return false;
}

async function isSafeHost(hostname: string): Promise<boolean> {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) return false;

  try {
    const { address } = await lookup(hostname);
    return isIPv4(address) ? !isPrivateIpv4(address) : !isPrivateIpv6(address);
  } catch {
    return false;
  }
}

function extractMeta(html: string, property: string): string | null {
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${property}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1].trim() || null;
  }
  return null;
}

async function fetchOnce(url: string): Promise<{ html: string } | { redirectTo: string } | null> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!(await isSafeHost(parsed.hostname))) return null;

  const response = await fetch(parsed.toString(), {
    redirect: 'manual',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SchoolERP-LinkPreview/1.0)' },
  });

  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (!location) return null;
    return { redirectTo: new URL(location, parsed).toString() };
  }

  if (!response.ok) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html')) return null;

  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let html = '';
  let bytes = 0;
  while (bytes < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    html += decoder.decode(value, { stream: true });
  }
  await reader.cancel().catch(() => {});
  return { html };
}

export async function fetchLinkPreview(url: string): Promise<LinkPreviewData | null> {
  try {
    let target = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const result = await fetchOnce(target);
      if (!result) return null;
      if ('redirectTo' in result) {
        target = result.redirectTo;
        continue;
      }

      const { html } = result;
      const title = extractMeta(html, 'og:title') ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? null;
      const description = extractMeta(html, 'og:description');
      const imageUrl = extractMeta(html, 'og:image');
      const siteName = extractMeta(html, 'og:site_name');

      if (!title && !description && !imageUrl) return null;
      return { title, description, imageUrl, siteName };
    }
    return null;
  } catch {
    return null;
  }
}

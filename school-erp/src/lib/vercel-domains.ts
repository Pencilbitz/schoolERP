import 'server-only';

/**
 * Telling Vercel that a school's host belongs to this deployment.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `schools.subdomain` decides which school a request is FOR (see
 * `lib/tenant-host.ts`), but only once the request has arrived. Vercel only
 * routes a hostname to this project, and only issues it a certificate, when the
 * project lists that hostname among its domains. Before this module, every new
 * school's `code.schoolradar.in` had to be added by hand in the Vercel
 * dashboard. Until somebody did, it answered with Vercel's own 404.
 *
 * ── DNS is still a one-time job ────────────────────────────────────────────
 * This adds the host to the PROJECT. The name still has to resolve to Vercel.
 * Either the domain uses Vercel's nameservers, or the registrar has a wildcard
 * record `* CNAME cname.vercel-dns.com`. Both are set up once for the whole
 * domain, not per school.
 *
 * ── Never a reason to fail provisioning ───────────────────────────────────
 * Every call returns a result instead of throwing. A school whose host has not
 * yet been registered can still sign in from its code at the apex, and the
 * host can be registered again from the Domains screen. Refusing to create the
 * school because Vercel was slow would be the wrong way round.
 *
 * Unconfigured (no token or project id, which is every laptop) means
 * `skipped`, and nothing is sent anywhere.
 */

import { TENANT_DOMAIN } from '@/lib/tenant-host';

export type VercelDomainResult =
  | { status: 'added' | 'removed' | 'unchanged' }
  | { status: 'skipped'; reason: string }
  | { status: 'failed'; error: string };

const API = 'https://api.vercel.com';
const TIMEOUT_MS = 10_000;

function config() {
  const token = process.env.VERCEL_API_TOKEN?.trim();
  const projectId = process.env.VERCEL_PROJECT_ID?.trim();
  const teamId = process.env.VERCEL_TEAM_ID?.trim();
  if (!token || !projectId) return null;
  return { token, projectId, teamId };
}

/** The full host for a school's subdomain label. */
export function tenantHostFor(subdomain: string): string {
  return `${subdomain.toLowerCase()}.${TENANT_DOMAIN}`;
}

async function call(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<{ status: number; json: { error?: { code?: string; message?: string } } | null }> {
  const cfg = config()!;
  const url = new URL(path, API);
  if (cfg.teamId) url.searchParams.set('teamId', cfg.teamId);

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}

/** Add `<subdomain>.<TENANT_DOMAIN>` to the Vercel project. Idempotent. */
export async function addTenantDomain(subdomain: string): Promise<VercelDomainResult> {
  const cfg = config();
  if (!cfg) return { status: 'skipped', reason: 'VERCEL_API_TOKEN / VERCEL_PROJECT_ID not set' };

  const host = tenantHostFor(subdomain);
  const project = encodeURIComponent(cfg.projectId);

  try {
    const added = await call('POST', `/v10/projects/${project}/domains`, { name: host });
    if (added.status >= 200 && added.status < 300) return { status: 'added' };

    // A 409 can mean "already on THIS project", which is success, or "on some
    // other project", which is not. Asking the project settles which it is.
    if (added.status === 409) {
      const existing = await call(
        'GET',
        `/v9/projects/${project}/domains/${encodeURIComponent(host)}`,
      );
      if (existing.status === 200) return { status: 'unchanged' };
    }

    return {
      status: 'failed',
      error: added.json?.error?.message ?? `Vercel answered ${added.status}`,
    };
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}

/** Remove `<subdomain>.<TENANT_DOMAIN>` from the Vercel project. Idempotent. */
export async function removeTenantDomain(subdomain: string): Promise<VercelDomainResult> {
  const cfg = config();
  if (!cfg) return { status: 'skipped', reason: 'VERCEL_API_TOKEN / VERCEL_PROJECT_ID not set' };

  const host = tenantHostFor(subdomain);
  const project = encodeURIComponent(cfg.projectId);

  try {
    const removed = await call(
      'DELETE',
      `/v9/projects/${project}/domains/${encodeURIComponent(host)}`,
    );
    if (removed.status >= 200 && removed.status < 300) return { status: 'removed' };
    if (removed.status === 404) return { status: 'unchanged' };
    return {
      status: 'failed',
      error: removed.json?.error?.message ?? `Vercel answered ${removed.status}`,
    };
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}

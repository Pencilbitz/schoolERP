/**
 * Which school a request was addressed to, read off the Host header.
 *
 * `schools.subdomain` has been settable since branding was built, and the
 * settings screen promises what it buys: a sign-in address with the school's
 * own logo and name already on it. This is the half that reads it back.
 *
 * ── Why the exclusions are a list and not a regex ──────────────────────────
 * Almost every host this app is reached at has three labels and looks exactly
 * like a tenant address. `school-erp-git-main-x.vercel.app` is a preview
 * deploy. `www.schoolradar.in` is the marketing front. `10.202.116.72:3001` is
 * a laptop on the school Wi-Fi being shown to somebody in the room — the very
 * case `next.config.ts` bends over backwards to support.
 *
 * Guessing wrong is not a cosmetic failure. It means one school's name and
 * crest on another school's sign-in page, or on a preview build handed to a
 * prospect. So the rule is deliberately conservative: everything is NOT a
 * tenant until it clearly is, and anything unrecognised falls back to the plain
 * page, which is always correct and never wrong about whose school it is.
 *
 * ── Why the apex is configurable, and why the default is not decoration ────
 * The deployment serves tenants at `schoolradar.in`, so that is the default. A
 * deployment on another domain sets `NEXT_PUBLIC_TENANT_DOMAIN` rather than
 * having its tenants silently stop resolving.
 *
 * "Silently" is the word. When this constant does not match the host the app is
 * actually reached at, `labelFromHost` returns null for every tenant address
 * and nothing anywhere reports a fault — the sign-in page draws its plain self,
 * `hostVerdict` sees `neutral` and enforces nothing, and `signIn` narrows the
 * door list to nothing, so a person with doors at several schools is asked to
 * choose at an address that already named one. That is exactly how it read for
 * the whole time this said `schoolerp.app` while production answered on
 * `schoolradar.in`. If tenant addresses stop behaving like tenants, compare
 * this value with the Host header before looking anywhere else.
 */

import { MASTER_SUBDOMAIN } from '@/lib/auth/master-code';

/** The address tenants live under. `greenwood.schoolradar.in` → `greenwood`. */
export const TENANT_DOMAIN = process.env.NEXT_PUBLIC_TENANT_DOMAIN?.trim() || 'schoolradar.in';

/**
 * The platform's own door, as a whole address.
 *
 * `MASTER_SUBDOMAIN` is the label; this is the host a redirect can actually be
 * pointed at. Derived rather than configured, so it cannot drift from the label
 * that `isMasterHost` matches on.
 */
export const MASTER_HOST = `${MASTER_SUBDOMAIN}.${TENANT_DOMAIN}`;

/**
 * The address that belongs to no tenant — where somebody who is signed in but
 * standing at the wrong door is sent.
 *
 * The apex, by default — and that is a DNS decision, not a naming one. The
 * obvious choice is `app.<domain>`: `app` is in `RESERVED` below, so no school
 * can ever take it. But it needs a record of its own, and a deployment that has
 * not added one sends everybody bounced off a tenant address to a hostname that
 * does not resolve — and a redirect pointed at a host nobody serves is worse
 * than no redirect at all. The apex is the one host a deployment certainly
 * answers on, and `clean === TENANT_DOMAIN` below makes it resolve to no
 * tenant, which is exactly what this is for.
 *
 * Still configurable: a deployment that does serve `app.` or prefers `www.`
 * sets `NEXT_PUBLIC_APP_HOST` and gets it.
 */
export const APP_HOST = process.env.NEXT_PUBLIC_APP_HOST?.trim() || TENANT_DOMAIN;

/**
 * Labels that are the product, not a school.
 *
 * `app` and `www` are the obvious ones. `admin` and `api` are reserved so a
 * school cannot claim them later and start intercepting something structural.
 *
 * Deliberately the same list as `RESERVED_SUBDOMAINS` in
 * `@/features/platform/tenants/schema`, and as the `schools_subdomain_format`
 * check constraint. Not imported from either: this module is the one that reads
 * a hostname on every request, and it must not pull a feature module — or a
 * database round trip — in behind it. If you add a name, add it in all three, or
 * the platform will refuse a subdomain that this file would happily resolve.
 */
const RESERVED = new Set([
  'www',
  'api',
  'app',
  'admin',
  'super',
  'auth',
  'static',
  'assets',
  'mail',
  'console',
  // The ERP's own sign-in address. Without it `erp.<domain>` was read as a
  // school nobody had registered, and answered "No school at this address".
  'erp',
  MASTER_SUBDOMAIN,
]);

/** Hosts that are never a tenant, however many labels they have. */
function isInfrastructureHost(host: string): boolean {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.vercel.app') ||
    // Bare IPv4, and the bracketed IPv6 form a Host header uses.
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.startsWith('[')
  );
}

/**
 * The tenant subdomain in `host`, or null when the request was not addressed to
 * one.
 *
 * Null is the ordinary answer, not an error: every developer machine, preview
 * deploy and apex visit produces it, and the caller is expected to render the
 * unbranded page rather than treat it as a failure.
 */
export function subdomainFromHost(host: string | null | undefined): string | null {
  const label = labelFromHost(host);
  if (!label || RESERVED.has(label)) return null;
  return label;
}

/**
 * The subdomain a school gets by default: its code, lowercased.
 *
 * `GREENWOOD` → `greenwood`, so the school is at `greenwood.schoolradar.in`
 * without anybody having to choose a name. Null when the code cannot be a
 * hostname label (a two-letter code, a leading or trailing hyphen, or a reserved
 * word). In that case the school signs in from its code at the apex, as it
 * always could, and a subdomain can be set later from the Domains screen.
 *
 * Same pattern as the `schools_subdomain_format` constraint and the schema's
 * subdomain regex.
 */
export function subdomainFromCode(code: string | null | undefined): string | null {
  const label = (code ?? '').trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$/.test(label)) return null;
  if (RESERVED.has(label)) return null;
  return label;
}

/**
 * Is this the platform's own door?
 *
 * `MASTER` began as a code typed into the login form, because that form asked
 * for one. It no longer does — see `login-form` — so the door has to be
 * somewhere an operator can simply go, and an address is the only thing left
 * that identifies a door before anybody has typed anything.
 *
 * `master` is reserved in three places already: this file's `RESERVED`, the
 * platform's `RESERVED_SUBDOMAINS`, and the `schools_subdomain_format` check
 * constraint. So no tenant can take it, and it can only ever mean this.
 *
 * Deliberately checked BEFORE the reserved filter — `subdomainFromHost` returns
 * null here, correctly, because this is not a school.
 */
export function isMasterHost(host: string | null | undefined): boolean {
  return labelFromHost(host) === MASTER_SUBDOMAIN;
}

/**
 * The single label sitting directly beneath the deployment domain, whatever it
 * turns out to mean — a tenant, the platform's own door, or something reserved.
 *
 * Split out because "which label is this?" and "is that label a school?" are
 * two questions, and folding them together is what made the master door
 * unreachable by address: it is a real label that is deliberately not a school.
 */
function labelFromHost(host: string | null | undefined): string | null {
  if (!host) return null;

  // Strip the port, lowercase, and drop a trailing dot (a fully-qualified name
  // ends in one, and `a.b.c.` would otherwise split into four labels).
  const clean = host.split(':')[0].trim().toLowerCase().replace(/\.$/, '');
  if (!clean || isInfrastructureHost(clean)) return null;

  // When the deployment domain is known, only accept a name directly beneath
  // it. This is the check that stops a look-alike host resolving a tenant.
  if (clean === TENANT_DOMAIN) return null;
  if (!clean.endsWith(`.${TENANT_DOMAIN}`)) return null;

  const label = clean.slice(0, -(TENANT_DOMAIN.length + 1));
  // `a.b.schoolradar.in` is one label beneath the domain, or nothing.
  if (!label || label.includes('.')) return null;
  return label;
}

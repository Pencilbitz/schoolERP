# 15 — Security

Edu Orbiq holds the personal data of minors — names, photos, addresses, guardian phone numbers,
health notes, fee records. The regulatory frame is India's DPDP Act 2023 (children's data
requires verifiable parental consent and forbids tracking/behavioural advertising) plus GDPR-style
expectations for international schools. Security here is a product requirement, not a checklist.

## 15.1 Threat model

| Threat | Likelihood | Impact | Primary control |
|---|---|---|---|
| Cross-tenant data access | medium | catastrophic | RLS on every table + automated leak test |
| Over-privileged staff reading all students | high | high | scope engine (§04.6) |
| Credential stuffing on parent accounts | high | medium | rate limit + lockout + OTP |
| Mass export of student data | medium | high | export permission + tripwire alert (§11.14) |
| Leaked service-role key | low | catastrophic | 4 call sites, server-only, rotation, no client exposure |
| SMTP/SMS credentials read by staff | medium | high | admin-only RLS ✅ + encryption at rest |
| Stored XSS via notice/rich text | medium | high | sanitise on write and on render |
| SQL injection via report builder / search | medium | catastrophic | no user string ever becomes SQL; bound parameters only |
| Malicious file upload | medium | medium | MIME sniffing, SVG rejection, virus scan, private buckets |
| Session hijack on a shared office machine | high | medium | idle timeout, device registry ✅, sign-out everywhere |
| Insider tampering with marks or fees | medium | high | immutable audit (§10) + approve permission |
| Payment webhook forgery | low | high | signature verification + idempotency |
| Denial of wallet (SMS credits burned) | medium | medium | quota enforcement + rate limits + cost preview |

## 15.2 Authentication & session security

Covered in §03. Security-relevant summary: `getUser()` (server-validated) rather than
`getSession()` in middleware ✅ · httpOnly, Secure, SameSite=Lax cookies via `@supabase/ssr` ✅ ·
`sessions_valid_from` for instant revocation ➕ · lockout and progressive delay ➕ · MFA for
privileged roles ➕ · device registry with remote revoke ✅ · no tokens in localStorage, ever.

## 15.3 Authorisation — defence in depth

Four layers, each independently sufficient to deny:

1. **Middleware** — route contract by role ✅.
2. **Route guard** — `requirePage(page, action)` ✅ before any render.
3. **Action guard** — `guardedAction` re-checks on every mutation ✅ (never trusts that the UI
   was hidden).
4. **RLS** — the real boundary: `school_id = current_school_id() and can_do(page, action)` and,
   after §04, the scope predicate ✅/➕.

The invariant that makes this work: **the client never supplies `school_id`** (I3). Every write
stamps it from the server session ✅. A payload field named `school_id` is stripped by the Zod
schema, not merely ignored.

## 15.4 Row Level Security

Every tenant table: `alter table … enable row level security` plus `force row level security` so
even the table owner is subject to it. Policy template:

```sql
create policy <t>_select on public.<t> for select to authenticated using (
  school_id = (select public.current_school_id())
  and (select public.can_do('<page>','view'))
  and deleted_at is null
  and (<scope predicate>)
);
create policy <t>_write on public.<t> for all to authenticated
  using  (school_id = (select public.current_school_id()) and (select public.can_do('<page>','edit')))
  with check (school_id = (select public.current_school_id()) and (select public.can_do('<page>','edit')));
```

`with check` is as important as `using`: without it, a user could *update* a row's `school_id` and
move it into another tenant. Every write policy in the codebase must carry both.

**`security definer` discipline.** Helpers are `security definer` so policies do not recurse ✅,
and every one sets `search_path = public` ✅ — without that, a caller-controlled `search_path` can
hijack the function. This is already the house convention; it is now a review gate.

**Verification:** `scripts/check-rls.mjs` asserts that every table in `public` (excluding a small
allow-list) has RLS enabled, has at least one policy per operation, and that every write policy
has a `with check`. It runs in CI.

## 15.5 Input validation & injection

* Zod at every boundary: server actions ✅, route handlers, webhooks, imports, and the report
  builder config.
* PostgREST and `supabase-js` parameterise everything — but `execute format(...)` inside
  `security definer` functions is the exception, so `soft_delete`/`restore_record` (§10) whitelist
  their table argument against a fixed list rather than relying on `%I` alone.
* The report builder and advanced search compile **keys from a registry** into queries; user text
  is only ever a bound value (§11.7, §12.10).
* File names, folder paths and export filenames sanitised against traversal.
* Search input length-capped ✅ and trigram-matched, never concatenated.

## 15.6 XSS & content safety

Output is escaped by React by default. The exceptions are audited individually:
rich-text notices, email/letter templates, and merge-field previews. Each renders through
`<RichTextView>` which sanitises with DOMPurify on a strict allow-list (no `script`, `iframe`,
`object`, `on*` attributes, no `javascript:` URLs, no inline styles beyond a safe subset).
Templates are sanitised **on write as well as on render** — defence in depth, because a stored
payload also reaches email clients and PDFs where React is not in the path.

CSP (set in `next.config.ts` headers):

```
default-src 'self';
script-src 'self' 'nonce-{n}' 'strict-dynamic';
style-src 'self' 'unsafe-inline';           /* Tailwind injects inline styles */
img-src 'self' data: blob: https://*.supabase.co;
connect-src 'self' https://*.supabase.co wss://*.supabase.co;
frame-ancestors 'none'; base-uri 'self'; form-action 'self';
object-src 'none'; upgrade-insecure-requests;
```

Plus `Strict-Transport-Security` (2 years, preload), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` denying camera,
microphone and geolocation except where the transport module needs them.

## 15.7 CSRF

Next.js server actions carry an origin check and are POST-only with an unguessable action id,
which covers the common case. Additionally: `SameSite=Lax` session cookies ✅, an explicit
`Origin`/`Host` comparison in middleware for state-changing requests, and a signed double-submit
token on the `api/v1` surface (which is token-authenticated and therefore not cookie-vulnerable).
Webhooks are exempt from CSRF but require provider signature verification.

## 15.8 Secrets & encryption

| Secret | Where | Protection |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel env, server-only ✅ | never in a client bundle; 4 call sites; rotated quarterly |
| Tenant SMTP/SMS/gateway credentials | `school_integrations.secrets` ✅ | **currently plaintext behind RLS — gap.** Fix: `pgsodium`/Supabase Vault, encrypt at write, decrypt only inside the `security definer` sender function so the worker never selects plaintext through PostgREST |
| Payment webhook secrets | same | same |
| Password hashes | `auth.users` (Supabase, bcrypt) | never touched by app code |
| MFA recovery codes | `mfa_recovery_codes` ➕ | hashed, single-use |
| API tokens | `api_tokens.token_hash` ➕ | sha256; plaintext shown once |
| Signed URLs | ephemeral | 15 minutes ✅ |

At rest: Supabase/Postgres disk encryption (AES-256). In transit: TLS 1.2+ everywhere, HSTS
preload. Backups are encrypted and access-logged.

**Secret hygiene rules:** no secret in a log line, an error message, an audit diff (§05.10), an
export, or a client component. `serverEnv()` ✅ already fails fast on a missing service key —
extend the same pattern to every secret so a misconfiguration is a boot failure, not a silent
degradation.

## 15.9 Rate limiting

```sql
create table if not exists public.rate_limit_buckets (
  id         uuid primary key default gen_random_uuid(),
  bucket_key text not null,             -- 'login:ip:1.2.3.4' | 'sms:school:{id}' | 'api:token:{id}'
  window_start timestamptz not null,
  count      integer not null default 0,
  unique (bucket_key, window_start)
);
create index if not exists idx_rate_limit_window
  on public.rate_limit_buckets(window_start);

create or replace function public.consume_rate_limit(
  p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_start timestamptz := date_trunc('second', now())
          - make_interval(secs => extract(epoch from now())::bigint % p_window_seconds);
        v_count integer;
begin
  insert into public.rate_limit_buckets (bucket_key, window_start, count)
  values (p_key, v_start, 1)
  on conflict (bucket_key, window_start) do update set count = rate_limit_buckets.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end $$;
```

| Surface | Limit |
|---|---|
| Login (per IP) | 10 / 15 min |
| Login (per account) | 5 / 15 min → lockout |
| OTP request | 3 / 15 min per phone |
| Password reset | 3 / hour per email |
| Global search | 60 / min per user |
| Server actions (write) | 120 / min per user |
| Export/report run | 10 / hour per user |
| File upload | 100 / hour per user |
| API token | 1,000 / hour per token |
| SMS send | plan quota ✅ + 5,000 / hour per tenant |
| Webhooks | 600 / min per provider IP |

Enforced in middleware (cheap, per-IP) and in the action layer (per-user). The counter table is
swept hourly. A Redis/Upstash backend is the drop-in upgrade if Postgres contention appears.

## 15.10 Privacy & compliance (DPDP / GDPR)

* **Data minimisation** — collect only what a school needs; optional fields are genuinely optional.
* **Purpose limitation** — no behavioural advertising, no tracking of minors, no third-party
  analytics inside the parent/student portal.
* **Consent** — guardian consent captured at admission with a timestamp and version of the notice;
  re-consent when the notice changes.
* **Access & portability** — a guardian can request their child's record; `exportSettings` and the
  portability backup (§02) produce it.
* **Erasure** — an erasure request soft-deletes and then purges after the statutory retention for
  school records expires; financial records are exempt and retained for 8 years.
* **Retention** — audit: tenant lifetime · activity: 12 months · messages: 90 days then metadata ·
  files: per document type · login history: 12 months · alumni: configurable.
* **Breach process** — detect (alerts §15.11) → contain (revoke tokens/sessions) → assess → notify
  the Data Protection Board and affected guardians within 72 hours → post-incident review.
* **Sub-processors** — Supabase, Vercel, SMS/email/payment providers listed per tenant in the DPA;
  a tenant using its own credentials keeps that data flow under its own contract.
* **Children's data** — never used to train models; the AI settings (§05) require explicit opt-in
  and default to off, with no student PII in prompts unless the tenant enables it in writing.

## 15.11 Monitoring & alerting

Alert admins (in-app + email) on: 5 failed logins for one account, login from a new country,
mass export (> 500 personal records), permission escalation attempt, virus-infected upload,
service-role key used from an unexpected code path, RLS denial spike (a sign of a broken deploy or
an attack), webhook signature failures, and quota exhaustion. Vendor-level alerts additionally
cover cross-tenant query attempts and unusual super-admin activity.

## 15.12 Secure SDLC

Dependabot + `npm audit` in CI (fail on high) · secret scanning on push · CodeQL/semgrep for
`dangerouslySetInnerHTML`, `execute format`, missing `with check`, and service-key imports ·
`scripts/check-rls.mjs` and `check-invariants.mjs` in CI · the tenant leak test in CI ·
`/security-review` on every PR touching auth, RLS or actions · annual third-party penetration
test · a documented key-rotation runbook.

## 15.13 Edge cases

| Case | Handling |
|---|---|
| A new table ships without RLS | CI fails; the table is unreachable in production because the app role has no default grant |
| A `security definer` function without `search_path` | CI fails |
| Super admin needs to debug a tenant | explicit, time-boxed impersonation with a banner and an audit trail — never a silent service-key query |
| A school demands its own encryption keys | BYOK is out of scope; documented as an enterprise roadmap item |
| Shared office computer | idle timeout (default 8 h, configurable ✅ per tenant), "sign out everywhere", and a visible session list |
| Parent forwards a signed document URL | 15-minute expiry; confidential documents watermarked and every access logged |
| Staff member leaves | deactivation revokes sessions immediately ➕, files and audit rows retain their denormalised name ✅ |
| Webhook replayed | idempotent on `provider_ref` ✅ (unique partial index) |

## 15.14 Acceptance criteria

- [ ] Every table in `public` has RLS enabled with `force`, at least one policy per operation, and `with check` on all write policies — asserted in CI.
- [ ] The cross-tenant leak test passes for all 63+ tables.
- [ ] A scope test proves a teacher cannot read a student outside their sections at the SQL level.
- [ ] The service-role key appears in zero client bundles (build-output grep) and in exactly four server modules.
- [ ] Integration secrets are encrypted at rest and unreadable through PostgREST even by a school admin.
- [ ] CSP is enforced in production with no `unsafe-inline` script and no reported violations on the top 20 screens.
- [ ] Rate limits are enforced for every surface in §15.9, verified by test.
- [ ] A stored-XSS payload in a notice, a letter template and a student name renders inert in the app, in a generated PDF and in an email.
- [ ] Payment and SMS webhooks reject an unsigned or replayed request.
- [ ] An erasure request removes personal data within the documented window while retaining statutory financial records.

## 15.15 Future enhancements

BYOK / customer-managed encryption keys · field-level encryption for health and salary data ·
SIEM streaming · anomaly detection on access patterns · bug bounty · SOC 2 Type II ·
ISO 27001 · signed audit hash chain (§10.15) · hardware-key (WebAuthn) enforcement for
super-admin accounts.

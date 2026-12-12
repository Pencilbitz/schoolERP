# M15 — Platform Security

The console can read, bill, suspend and delete every school on the platform. Its blast radius is
the whole business. This module is where that power is contained.

## M15.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Platform data is unreachable from the tenant application, by construction — not by a policy that could be mis-written (ADR-P1). |
| BR-2 | Every console request is authenticated, MFA-backed, authorised, rate-limited and audited. |
| BR-3 | Secrets are encrypted at rest and readable only by the worker that needs them — never by an operator, an API response, a log, an export or an audit diff. |
| BR-4 | API keys are hashed, scoped, expiring, revocable and rate-limited per key. |
| BR-5 | Every surface has a rate limit; brute force against operator login is stopped before it reaches the auth server. |
| BR-6 | Access from unexpected networks or geographies is detectable and, for privileged roles, blockable. |
| BR-7 | A compromised operator account can be contained in one action, and the damage is fully reconstructable. |
| BR-8 | Security controls are verified continuously in CI, not asserted in a document. |

## M15.2 Threat model

| # | Threat | Likelihood | Impact | Primary control |
|---|---|---|---|---|
| T1 | Tenant reaches platform data | low | catastrophic | separate `platform` schema, no grant to `authenticated`, RLS on every table |
| T2 | Operator account compromised (phishing) | medium | catastrophic | mandatory MFA, step-up on high actions, IP allow-list for owner/billing, anomaly alerts, one-click containment |
| T3 | Insider exfiltration of tenant data | medium | severe | access logs on every cross-tenant read, export thresholds with alerts, least privilege, quarterly review |
| T4 | Service-role key leaked | low | catastrophic | key in 4 server modules, never in a bundle, quarterly rotation, usage anomaly alerts |
| T5 | Provider credentials stolen | medium | severe | Vault-backed secrets, worker-only decryption, rotation, no reveal |
| T6 | Fraudulent refund / write-off | medium | high | step-up MFA, approval limits, second approver above threshold, immutable ledger, daily settlement reconciliation |
| T7 | Impersonation abuse | medium | severe | reason + ticket required, time-boxed, tenant-visible banner, owner notified every time, killable |
| T8 | Brute force on operator login | high | high | per-IP and per-account limits, lockout, generic errors, constant-time responses |
| T9 | Webhook forgery (payment marked paid) | low | high | signature verification, idempotency, amount reconciliation against the gateway |
| T10 | Malicious file via support attachment | medium | medium | MIME sniffing, virus scan, private bucket, no execution path |
| T11 | Destructive mistake (wrong tenant purged) | medium | catastrophic | delayed jobs, typed confirmation, second approver, preview, cancel window |
| T12 | Supply-chain compromise (npm) | low | severe | lockfile, Dependabot, provenance checks, no postinstall scripts in CI |
| T13 | Denial of wallet (SMS/broadcast spend) | medium | medium | cost preview, approval thresholds, per-tenant and platform rate limits |
| T14 | Log/PII leakage into third-party tools | medium | high | PII scrubbing before error ingestion, no tenant data in analytics |

## M15.3 Isolation architecture (ADR-P1 in practice)

```sql
create schema if not exists platform;

-- The tenant app's roles never get near it.
revoke all on schema platform from public, anon, authenticated;
grant usage on schema platform to platform_operator, platform_worker;

alter default privileges in schema platform
  revoke all on tables from public, anon, authenticated;

-- Belt and braces: RLS on every platform table anyway.
-- (A future mistake that grants the schema still finds every table locked.)
create or replace function platform.is_operator()
returns boolean language sql stable security definer set search_path = platform as $$
  select exists (
    select 1 from platform.operators
     where id = auth.uid() and status = 'active'
  )
$$;

create or replace function platform.is_worker()
returns boolean language sql stable security definer set search_path = platform as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'platform_worker'
$$;

-- Applied to every platform table:
alter table platform.<t> enable row level security;
alter table platform.<t> force row level security;
create policy <t>_read on platform.<t> for select to authenticated
  using ((select platform.is_operator()) and (select platform.can_do('<module>','view')));
create policy <t>_write on platform.<t> for all to authenticated
  using ((select platform.is_operator()) and (select platform.can_do('<module>','edit')))
  with check ((select platform.is_operator()) and (select platform.can_do('<module>','edit')));
```

Three independent barriers stand between a tenant user and platform data: PostgREST does not
expose the schema; the `authenticated` role has no `usage` grant on it; and every table's RLS
requires an active operator row. Any one of them alone would be sufficient — which is the point.

`force row level security` matters: without it the table owner bypasses policies, and migrations
run as the owner.

## M15.4 Authentication & session security

Covered operationally in §M14. Security-relevant summary: MFA mandatory for all operators ·
step-up (fresh MFA) for money, secrets, impersonation-with-write and role changes · absolute
session lifetime ≤ 12 hours, idle ≤ 60 minutes · `sessions_valid_from` for instant global
revocation · session tokens hashed at rest · httpOnly + Secure + SameSite=Lax cookies ·
no token in localStorage · generic, constant-time login failures · per-account and per-IP lockout.

## M15.5 Authorisation — defence in depth

Four independent layers, each sufficient to deny:

1. **Middleware** — the `(super)` route group requires an operator session; anything else redirects.
2. **Route guard** — `requireOperator(module, action)` before any render.
3. **Action guard** — every mutation re-checks, plus step-up classification, and never trusts that the UI hid a button.
4. **RLS** — `platform.is_operator() and platform.can_do(module, action)` on every table.

Plus the invariant that makes it hold: **the console never accepts an operator id, a role, or a
permission from the client**. All three come from the server session.

## M15.6 API keys

```sql
create table if not exists platform.api_keys (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  key_prefix   text not null,               -- 'eo_live_7f3a' — shown in lists, safe to display
  key_hash     text not null unique,        -- sha256 of the full key
  kind         text not null default 'platform'
                 check (kind in ('platform','tenant','partner','internal')),
  school_id    uuid references public.schools(id) on delete cascade,   -- for tenant-scoped keys
  scopes       text[] not null default '{}', -- ['tenants:read','invoices:read']
  role         text,                         -- operator role the key acts as, for platform keys
  rate_limit_per_hour integer not null default 1000,
  ip_allowlist inet[] not null default '{}',
  environment  text not null default 'live' check (environment in ('test','live')),
  last_used_at timestamptz, last_used_ip inet, use_count bigint not null default 0,
  expires_at   timestamptz not null,
  revoked_at   timestamptz, revoked_by uuid references platform.operators(id) on delete set null,
  revoke_reason text,
  created_by   uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_api_keys_active
  on platform.api_keys(key_hash) where revoked_at is null;
create index if not exists idx_api_keys_expiring
  on platform.api_keys(expires_at) where revoked_at is null;

create table if not exists platform.api_key_usage (
  id         bigint generated always as identity primary key,
  api_key_id uuid not null references platform.api_keys(id) on delete cascade,
  endpoint   text not null, method text not null, status_code smallint,
  duration_ms integer, ip_address inet,
  occurred_at timestamptz not null default now()
);
create index if not exists idx_api_key_usage_key
  on platform.api_key_usage(api_key_id, occurred_at desc);
```

The plaintext key is shown **once**, at creation. Lookup is by `key_hash`; the `key_prefix` exists
so a list can identify a key without ever storing anything usable. Keys expire (≤ 365 days),
are scoped, are rate-limited individually, and can carry an IP allow-list.

## M15.7 Rate limiting

```sql
create table if not exists platform.rate_limit_buckets (
  bucket_key   text not null,
  window_start timestamptz not null,
  count        integer not null default 0,
  primary key (bucket_key, window_start)
);
create index if not exists idx_rate_limit_window on platform.rate_limit_buckets(window_start);

create or replace function platform.consume_rate_limit(
  p_key text, p_limit integer, p_window_seconds integer)
returns boolean language plpgsql security definer set search_path = platform as $$
declare
  v_start timestamptz := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  insert into platform.rate_limit_buckets (bucket_key, window_start, count)
  values (p_key, v_start, 1)
  on conflict (bucket_key, window_start)
    do update set count = platform.rate_limit_buckets.count + 1
  returning count into v_count;
  return v_count <= p_limit;
end $$;
```

| Surface | Limit | Key |
|---|---|---|
| Operator login (per IP) | 10 / 15 min | `login:ip:<addr>` |
| Operator login (per account) | 5 / 15 min → lockout | `login:op:<email>` |
| MFA verification | 5 / 15 min | `mfa:<operator>` |
| Console reads | 600 / min | `read:<operator>` |
| Console writes | 120 / min | `write:<operator>` |
| Tenant detail views | 100 / hour | `tenant_view:<operator>` (also an exfiltration signal) |
| Exports / report runs | 20 / hour | `export:<operator>` |
| Impersonation starts | 10 / day | `imp:<operator>` |
| Broadcast sends | 5 / hour | `broadcast:<operator>` |
| API key | per-key `rate_limit_per_hour` | `apikey:<id>` |
| Webhooks (per provider IP) | 600 / min | `wh:<provider>:<ip>` |
| Public status page | 300 / min / IP | `status:<ip>` |

Enforced in middleware (cheap, per-IP) and again in the action wrapper (per-operator). Buckets are
swept hourly. Redis/Upstash is the drop-in upgrade if Postgres contention appears.

## M15.8 Secrets management

| Secret | Storage | Access |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` | Vercel env, server-only | 4 modules (tenant provisioning, workers, report renderer, backup); never in a client bundle; rotated quarterly |
| Provider credentials (§M8) | Supabase Vault, `secret_ref` in `platform.providers` | `platform.provider_secret()`, gated by `platform.is_worker()` |
| Tenant integration secrets | Vault (foundation §15 fix) | tenant worker only |
| Payment webhook secrets | Vault | webhook handler only |
| Operator password hashes | `auth.users` (Supabase bcrypt) | never touched by app code |
| MFA recovery codes | hashed, single use | never retrievable |
| API keys | sha256 hash only | plaintext shown once |
| License signing key | Vault | `platform.mint_license_token()` only |
| Session tokens | hashed in `platform.sessions` | comparison only |

**Rules:** no secret in a log line, an error message, an audit diff, an export, a client
component, or a support attachment. `serverEnv()` ✅ already fails fast on a missing service key —
that pattern extends to every platform secret so misconfiguration is a boot failure, not a silent
degradation.

```sql
create table if not exists platform.secret_rotations (
  id          uuid primary key default gen_random_uuid(),
  secret_ref  text not null,
  kind        text not null,
  rotated_by  uuid references platform.operators(id) on delete set null,
  reason      text,
  previous_expires_at timestamptz,     -- overlap window for zero-downtime rotation
  rotated_at  timestamptz not null default now()
);
```

## M15.9 Network controls

```sql
create table if not exists platform.ip_rules (
  id          uuid primary key default gen_random_uuid(),
  cidr        cidr not null,
  action      text not null check (action in ('allow','deny')),
  applies_to  text not null default 'console'
                check (applies_to in ('console','api','webhook','all')),
  roles       text[] not null default '{}',      -- empty = all roles
  label       text not null,
  expires_at  timestamptz,
  created_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_ip_rules_active
  on platform.ip_rules(applies_to) where expires_at is null or expires_at > now();
```

Deny rules evaluate first. `owner` is **never** subject to an allow-list (T2 containment must not
be blocked by the control it needs to fix). Geo-blocking is advisory only — it raises an alert and
requires step-up rather than hard-blocking, because operators travel and a hard block during an
incident is its own outage.

## M15.10 Application security

**Headers** (`next.config.ts`, applied to the console route group):

```
Content-Security-Policy: default-src 'self';
  script-src 'self' 'nonce-{n}' 'strict-dynamic';
  style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob: https://*.supabase.co;
  connect-src 'self' https://*.supabase.co wss://*.supabase.co;
  frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none';
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
Cross-Origin-Opener-Policy: same-origin
```

**Injection** — Zod at every boundary (actions, route handlers, webhooks, report params) ·
parameterised queries throughout · the report builder and audience builder compile *registry keys*
into queries and bind user values, never concatenate (§M12, §M13) · `execute format(%I)` inside
`security definer` functions is always paired with a table whitelist, never used alone.

**XSS** — React escapes by default; the exceptions (ticket messages, KB articles, broadcast
content, templates) render through a sanitiser with a strict allow-list and are sanitised **on
write as well as on render**, because those payloads also reach email clients and PDFs where React
is not in the path.

**CSRF** — server actions are POST-only with origin checks and unguessable ids · SameSite=Lax
cookies · explicit Origin/Host comparison in middleware for state-changing requests · webhooks are
CSRF-exempt but signature-verified.

**Files** — support attachments and report artefacts live in private buckets with path-prefix
policies, 15-minute signed URLs, MIME sniffing, SVG rejection, and virus scanning (foundation §13).

## M15.11 Incident containment

One action, `containOperator(id, reason)`, performs the whole T2 playbook atomically:

1. `sessions_valid_from = now()` — every session dies on the next request.
2. Revoke all their API keys.
3. Kill any active impersonation sessions.
4. Set status `suspended`.
5. Remove from the on-call rota; reassign open tickets.
6. Snapshot their last 30 days of audit and access logs into an investigation record.
7. Notify all owners plus the security channel.
8. Write a `critical` audit entry.

Two-person rule: containment can be executed by any owner or admin **immediately** (speed matters
more than ceremony during a compromise); reversing it requires a second owner.

```sql
create table if not exists platform.investigations (
  id           uuid primary key default gen_random_uuid(),
  subject_operator_id uuid references platform.operators(id) on delete set null,
  reason       text not null,
  status       text not null default 'open' check (status in ('open','closed','escalated')),
  snapshot     jsonb not null default '{}'::jsonb,
  findings     text,
  opened_by    uuid references platform.operators(id) on delete set null,
  opened_at    timestamptz not null default now(),
  closed_at    timestamptz
);
```

## M15.12 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View security dashboard | ✓ | ✓ | — | — | — | ✓ | — | ✓ |
| Create API key | ✓ | ✓ | — | — | — | ✓ | — | — |
| Revoke API key | ✓ | ✓ | — | — | ▲ own | ✓ | — | — |
| View key usage | ✓ | ✓ | — | — | ✓ | ✓ | — | ✓ |
| Edit IP rules | ✓ | ▲ propose | — | — | — | ✓ | — | — |
| Edit rate limits | ✓ | — | — | — | — | ✓ | — | — |
| Rotate secrets | ✓ MFA | ▲ MFA | ▲ payment, MFA | — | — | ▲ MFA | — | — |
| Contain an operator | ✓ | ✓ | — | — | — | ✓ | — | — |
| Reverse containment | ✓ + 2nd owner | — | — | — | — | — | — | — |
| Open / close investigation | ✓ | ✓ | — | — | — | ✓ | — | ▲ view |
| View security alerts | ✓ | ✓ | — | — | — | ✓ | — | ✓ |

## M15.13 Notifications

Immediate to owners and the security channel: containment executed · secret rotated · service-role
key used from an unexpected code path · new API key created · API key used from a new IP or
country · 5 failed logins for one operator · login from a new country · impersonation started
(always) · mass export (> 10,000 rows or > 500 personal records) · privilege escalation attempt
blocked · RLS denial spike (broken deploy or probing) · webhook signature failures · rate-limit
breach sustained for 5 minutes · dependency vulnerability of high severity · audit chain integrity
failure (§M10).

## M15.14 Automation rules

| Trigger | Action |
|---|---|
| Every request | rate-limit consume; IP rules; session validity vs `sessions_valid_from` |
| Hourly | anomaly rules (tenant-view volume, export volume, off-hours, impossible travel) |
| Daily | API key expiry sweep (notify at 30/7/1 days), secret age check against the rotation policy |
| Daily | dependency audit (`npm audit`, Dependabot), fail the build on high severity |
| Daily | verify no secret pattern appears in the previous day's logs (automated scan) |
| Nightly | RLS coverage check across `platform.*` and `public.*`; alert on any table without policies |
| Nightly | audit chain verification (§M10) |
| Weekly | permission drift report (`can()` vs `can_do()`), least-privilege candidates |
| Quarterly | force service-role key rotation; open the access review (§M14) |
| On 3 consecutive webhook signature failures | disable that endpoint and alert |
| On containment | snapshot logs, notify, open an investigation |

## M15.15 Reports & dashboard widgets

**Reports:** access report per tenant (who from the vendor touched this school, when, why — the
artefact a customer's compliance team asks for) · operator privileged-action log · API key
inventory and usage · rate-limit breach history · failed-login analysis · secret rotation
compliance · vulnerability posture over time · security incident log · RLS/permission drift.

**Widgets:** `kpi.failed_logins_24h` `kpi.active_api_keys` `kpi.keys_expiring` `kpi.open_security_alerts`
`kpi.secrets_due_rotation` · `list.security_alerts` `list.recent_privileged_actions`
`list.new_ip_logins` · `panel.rls_coverage` (green only when 100%).

## M15.16 Edge cases

| Case | Handling |
|---|---|
| New platform table ships without RLS | CI fails; and because `authenticated` has no schema grant, it is unreachable in production regardless |
| `security definer` function without `search_path` | CI fails (this is a privilege-escalation vector, not a style issue) |
| Owner locked out by their own IP rule | `owner` is exempt from allow-lists by design |
| Operator travelling abroad | alert + step-up, never a hard block |
| Rate limit hit during a legitimate bulk operation | bulk work runs as a job (§M2), which is exempt from the interactive limits — the limit protects the request path, not the platform's own workers |
| Service-role key needed in a new place | a code-owner review is required for any import of `lib/supabase/admin.ts`; the module throws outside a server context |
| Webhook replayed | idempotent on `provider_ref` (§M4) |
| A vulnerability with no patch | documented compensating control + a tracked exception with an expiry date, never an untracked ignore |
| Console reachable from a tenant subdomain | the console is served only on its own host; middleware rejects the route group on any other |
| Backup restored over the database | audit chain break is detected and recorded (§M10) rather than hidden |
| Break-glass access needed (all owners unavailable) | documented procedure via the cloud-provider account holder, itself audited, with mandatory post-incident review |

## M15.17 Error handling

| Code | Cause | Behaviour |
|---|---|---|
| `EO_RATE_LIMITED` | limit exceeded | 429 with `Retry-After`; console shows a friendly wait state |
| `EO_IP_BLOCKED` | deny rule / not allow-listed | generic message; reason to login history + alert |
| `EO_STEP_UP_REQUIRED` | stale MFA | re-auth dialog, action resumes |
| `EO_SECRET_FORBIDDEN` | non-worker secret access | hard failure + security alert |
| `EO_API_KEY_INVALID` / `_EXPIRED` / `_REVOKED` | key check | 401 JSON, generic, logged |
| `EO_SIGNATURE_INVALID` | webhook | 401, logged, counted toward endpoint disabling |
| `42501` | RLS denial | generic permission message; spikes alert |
| `EO_CONTAINED` | contained operator signing in | explanatory screen, security contact |

## M15.18 Acceptance criteria

- [ ] A tenant-authenticated session cannot read any `platform.*` table through PostgREST, an RPC, or a crafted query — verified by an adversarial test as an ordinary school user and as a school admin.
- [ ] Every `platform.*` table has RLS enabled **and forced**, with a policy per operation and `with check` on writes — asserted in CI.
- [ ] Every `security definer` function sets `search_path` — asserted in CI.
- [ ] The service-role key appears in zero client bundles (build-output grep) and in exactly four server modules.
- [ ] No secret is retrievable through the API, an export, a log, or an audit diff, as any operator role.
- [ ] MFA is enforced for every operator; high-assurance actions require fresh MFA within 15 minutes.
- [ ] Rate limits hold for every surface in §M15.7, verified by test, and bulk jobs are correctly exempt.
- [ ] `containOperator` revokes sessions, keys and impersonations within one request cycle and opens an investigation with a log snapshot.
- [ ] A stored-XSS payload in a ticket message, a KB article and a broadcast renders inert in the console, in a generated PDF and in an email.
- [ ] Payment and SMS webhooks reject unsigned and replayed requests.
- [ ] The security dashboard's RLS coverage panel reads 100% and turns red the moment a table is added without policies.

## M15.19 Future enhancements

SIEM streaming with correlation rules · SOC 2 Type II and ISO 27001 programmes · bug bounty ·
hardware-key enforcement for owners · confidential-computing / customer-managed keys · runtime
application self-protection · automated pen-testing in CI · zero-trust device posture checks
before console access · secrets scanning across support attachments · formal red-team exercises
against the impersonation and billing paths.

## M15.20 Folder structure

```
src/app/(super)/security/
├── page.tsx                     security dashboard (alerts, coverage, posture)
├── api-keys/ page.tsx new/page.tsx [keyId]/page.tsx
├── ip-rules/page.tsx
├── rate-limits/page.tsx
├── secrets/page.tsx             rotation status only — never values
├── alerts/page.tsx
└── investigations/ page.tsx [id]/page.tsx

src/features/platform/security/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     alerts, key inventory, usage, rate-limit stats, RLS coverage
├── actions.ts     createKey, revokeKey, ipRules, rotateSecret, containOperator, investigations
├── keys.ts        generation, hashing, prefixing, scope validation
├── rate-limit.ts  consume + middleware integration
├── anomaly.ts     detection rules
├── contain.ts     the one-action containment playbook
├── widgets.ts
└── components/
    ├── security-dashboard.tsx alert-table.tsx rls-coverage-panel.tsx posture-cards.tsx
    ├── api-key-table.tsx create-key-dialog.tsx one-time-key-reveal.tsx key-usage-chart.tsx
    ├── ip-rule-editor.tsx rate-limit-table.tsx
    ├── secret-rotation-table.tsx rotate-dialog.tsx
    └── contain-operator-dialog.tsx investigation-detail.tsx

src/lib/platform/{rate-limit.ts,secrets.ts,api-key.ts,headers.ts}
scripts/{check-platform-rls.mjs,check-secrets.mjs,check-search-path.mjs,check-bundle-secrets.mjs}
supabase/migrations/0046_platform_security.sql
```

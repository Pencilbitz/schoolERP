# M5 — Domain Management

## M5.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every tenant gets `<slug>.eduorbiq.com` at provisioning, working immediately with valid HTTPS. |
| BR-2 | A school may attach its own domain (`erp.dpsvasant.edu.in`) with guided DNS instructions and automatic SSL. |
| BR-3 | Domain state is observable: DNS resolution, ownership verification, certificate issuance and expiry, each with a timestamp and a last-checked age. |
| BR-4 | A domain change never orphans a tenant — the old host keeps redirecting. |
| BR-5 | Reserved and hijack-prone hostnames can never be claimed. |
| BR-6 | An operator can diagnose "the school says the site doesn't load" without leaving the console. |
| BR-7 | Certificates renew automatically and alert before expiry. |

## M5.2 Functional requirements

Subdomain assignment and change (with redirect) · custom domain add / verify / set primary /
remove · DNS record instructions with copy buttons and a live checker · ownership verification by
TXT or CNAME token · SSL issuance, status and expiry monitoring · HTTP→HTTPS and apex→www
redirect policy · preview URL for a tenant before go-live · bulk domain health view across all
tenants · a diagnostics panel (resolve, trace, certificate chain, response code).

## M5.3 User stories

| As a | I want | So that |
|---|---|---|
| Onboarding operator | to add a school's custom domain and see exactly which DNS records they must create | I can send instructions without asking engineering |
| Support | a red/amber/green domain health list | I spot a broken tenant before the school calls |
| SRE | certificate expiry alerts 30 days ahead | no outage from a lapsed cert |
| Owner | reserved hostnames blocked | nobody registers `admin.eduorbiq.com` as a tenant |
| School (indirect) | my old subdomain to keep working after we move to our own domain | bookmarks and saved links do not break |

## M5.4 UI wireframe description

**Global domains list**

```
Stat strip: 1,284 subdomains · 212 custom · 8 pending verification · 3 SSL failing
Filters: [Type ▾] [Status ▾] [SSL ▾] [Last checked ▾]
Columns: Domain | Tenant | Type | DNS | Verified | SSL | Expires | Last checked | ⋯
Row: erp.dpsvasant.edu.in │ DPS Vasant │ Custom │ ●OK │ ✓ 12 Mar │ ●Issued │ 04 Nov │ 2m ago
Bulk: Re-check · Re-issue certificate · Export
```

**Tenant → Domains tab**

```
┌ Primary domain ─────────────────────────────────────────────────┐
│ erp.dpsvasant.edu.in         ●Live · SSL valid until 04 Nov 2026 │
│ [Open ↗] [Re-check] [Make secondary] [Remove]                    │
├ Platform subdomain ─────────────────────────────────────────────┤
│ dpsvk.eduorbiq.com           ●Live · redirects to primary        │
│ [Change subdomain]                                               │
├ Add a custom domain ────────────────────────────────────────────┤
│ Domain [ erp.school.edu.in            ]  [Add]                   │
│                                                                  │
│ Step 1 — Prove ownership                                         │
│   TXT  _eduorbiq-verify.erp.school.edu.in                        │
│        eo-verify-7f3a9c21…                              [Copy]   │
│   ● Not found yet — checked 30 seconds ago      [Check now]      │
│ Step 2 — Point the domain at us                                  │
│   CNAME erp.school.edu.in → tenants.eduorbiq.com        [Copy]   │
│   ○ Waiting                                                      │
│ Step 3 — Certificate issues automatically (usually < 2 minutes)  │
└──────────────────────────────────────────────────────────────────┘
```

Progressive disclosure: step 2 unlocks only after step 1 passes, so a school cannot get stuck
half-configured with a confusing error.

## M5.5 Navigation flow

```
/domains ──── row → /tenants/[id]/domains  (single source of truth per tenant)
/tenants/[id]/domains
   ├ Add domain → validation → verification card (polling every 30 s, backing off to 5 min)
   ├ Check now → immediate DNS + HTTP probe → inline result
   ├ Make primary → confirm (explains the redirect) → old primary becomes a 301 source
   ├ Change subdomain → confirm (old kept as redirect for 90 days) → job
   ├ Remove → confirm (blocked if primary and no alternative)
   └ Diagnostics → drawer: A/CNAME/TXT records, resolver used, cert chain, HTTP status, TTFB
```

## M5.6 Database tables

```sql
create table if not exists platform.domains (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  domain         text not null,
  kind           text not null default 'custom' check (kind in ('subdomain','custom','preview')),
  is_primary     boolean not null default false,
  status         text not null default 'pending'
                   check (status in ('pending','verifying','verified','live','failed','disabled','redirecting')),
  verify_method  text not null default 'txt' check (verify_method in ('txt','cname','file')),
  verify_token   text not null default 'eo-verify-' || encode(gen_random_bytes(12),'hex'),
  verified_at    timestamptz,
  dns_status     text not null default 'unknown'
                   check (dns_status in ('unknown','ok','missing','misconfigured','propagating')),
  dns_checked_at timestamptz,
  dns_observed   jsonb not null default '{}'::jsonb,   -- what we actually resolved
  ssl_status     text not null default 'pending'
                   check (ssl_status in ('pending','issuing','issued','failed','expired')),
  ssl_issued_at  timestamptz,
  ssl_expires_at timestamptz,
  ssl_issuer     text,
  provider       text,                                  -- 'vercel' | 'cloudflare'
  provider_ref   text,
  redirect_to_id uuid references platform.domains(id) on delete set null,
  http_status    smallint,
  last_error     text,
  retire_after   timestamptz,                           -- when a redirect stops being served
  created_by     uuid references platform.operators(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists idx_domains_domain on platform.domains(lower(domain));
create unique index if not exists idx_domains_primary
  on platform.domains(school_id) where is_primary and status in ('live','verified');
create index if not exists idx_domains_school on platform.domains(school_id);
create index if not exists idx_domains_recheck
  on platform.domains(dns_checked_at) where status in ('pending','verifying','failed');
create index if not exists idx_domains_ssl_expiry
  on platform.domains(ssl_expires_at) where ssl_status = 'issued';

create table if not exists platform.domain_events (
  id         uuid primary key default gen_random_uuid(),
  domain_id  uuid not null references platform.domains(id) on delete cascade,
  kind       text not null check (kind in
               ('created','verify_attempt','verified','dns_ok','dns_failed','ssl_requested',
                'ssl_issued','ssl_failed','ssl_renewed','made_primary','disabled','removed','probe')),
  detail     jsonb not null default '{}'::jsonb,
  operator_id uuid references platform.operators(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_domain_events_domain
  on platform.domain_events(domain_id, created_at desc);

-- Hostnames that may never become a tenant domain.
create table if not exists platform.reserved_hosts (
  host       text primary key,
  reason     text not null,
  created_at timestamptz not null default now()
);
-- Seeded with: www, api, app, admin, super, auth, static, assets, mail, cdn, status,
-- docs, help, support, billing, id, sso, login, mx, ns1, ns2, smtp, imap, autodiscover,
-- and every existing platform hostname.
```

The tenant-side `schools.subdomain` column and its format constraint ✅ stay as the fast lookup
path (`school_by_subdomain()` ✅ is used by the unauthenticated login screen); `platform.domains`
is the authoritative registry and keeps them in sync by trigger.

## M5.7 Relationships

`public.schools 1──N platform.domains` (cascade) · `platform.domains 1──N platform.domain_events`
(cascade) · `platform.domains 1──1 platform.domains` via `redirect_to_id` (self-reference for the
old-host redirect chain) · `platform.reserved_hosts` is a standalone guard table consulted at
insert.

Invariant enforced by a partial unique index: **at most one live primary domain per tenant**.

## M5.8 Indexes

Inline. The three that matter: `idx_domains_domain` (unique, lower) — the host→tenant lookup on
every request, so it must be index-only; `idx_domains_recheck` (partial) — the verification
worker's claim query; `idx_domains_ssl_expiry` (partial) — the expiry sweep. Host resolution at
the edge is additionally cached in memory for 60 seconds keyed on the hostname, because it runs
before every single request.

## M5.9 API design

```ts
listDomains(filter, page): Promise<Paged<DomainRow>>
getDomainsForTenant(schoolId): Promise<DomainDetail[]>
addDomain(schoolId, domain): ActionResult<{ id; verifyToken; instructions: DnsInstruction[] }>
verifyDomain(id): ActionResult<{ status; dns; ssl }>          // immediate probe
recheckDomain(id): ActionResult<DomainDetail>
setPrimaryDomain(id): ActionResult<void>
removeDomain(id, { keepRedirect: boolean }): ActionResult<void>
changeSubdomain(schoolId, newSubdomain, { keepRedirectDays }): ActionResult<{ jobId }>
reissueCertificate(id): ActionResult<void>
diagnoseDomain(id): Promise<DomainDiagnostics>                // records, chain, status, timings
bulkRecheck(ids): ActionResult<{ jobId }>
```

Postgres / Edge:

```sql
platform.claim_domain_checks(p_limit int) returns setof platform.domains  -- for update skip locked
platform.record_domain_event(p_domain_id uuid, p_kind text, p_detail jsonb) returns void
platform.resolve_host(p_host text) returns table (school_id uuid, redirect_to text)
```

`resolve_host()` is what middleware calls. It returns either the tenant or a redirect target, in
one indexed lookup, and is `security definer` so the unauthenticated edge can call it.

The DNS probe itself runs in the `platform-domains` Edge Function (Deno has DNS APIs; Next.js
middleware does not and must stay fast). Certificate issuance is delegated to the hosting
provider's API (`services/platform/vercel.ts` / `cloudflare.ts`) — we never manage ACME ourselves.

## M5.10 Validation rules

| Rule |
|---|
| Valid FQDN, ≤ 253 chars, each label ≤ 63, lowercase, no trailing dot, no wildcard |
| Not in `platform.reserved_hosts`; not any label matching the platform's own apex |
| Not already claimed by another tenant (unique index, case-insensitive) |
| Custom domain may not end in `.eduorbiq.com` — that is the subdomain path |
| Subdomain: existing DB constraint ✅ (`^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$` + reserved list) |
| Subdomain change: allowed once per 30 days without owner approval; the old host is retained as a redirect for 90 days minimum |
| Cannot remove the primary domain unless another verified domain is promoted first |
| Cannot make a domain primary before `status='live'` |
| Verification token is single-purpose and rotates if verification is abandoned for 14 days |
| Punycode/IDN domains normalised to ASCII before storage and compared normalised (homograph defence) |

## M5.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View domains | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Add custom domain | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Verify / re-check | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | — |
| Set primary | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Remove domain | ✓ | ✓ | — | — | ▲ non-primary | ✓ | — | — |
| Change subdomain | ✓ | ✓ | — | — | ▲ approval | ✓ | — | — |
| Re-issue certificate | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Edit reserved hosts | ✓ | — | — | — | — | ✓ | — | — |
| Diagnostics | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | ✓ |

## M5.12 Notifications

**Tenant:** domain verified · certificate issued (you're live) · verification still pending after
24 h (with the exact records again) · DNS broke after being live (urgent) · certificate expiring
in 14 days without auto-renewal · subdomain changed with the retirement date of the old host.

**Operators:** verification failed 5 times (support) · certificate issuance failed (SRE) · a live
domain's DNS stopped resolving (SRE, critical — the school is down) · certificate expiring in 30
days (SRE) · a domain was claimed that matches a known brand pattern (owner, anti-abuse) ·
subdomain change requested (owner).

## M5.13 Automation rules

| Trigger | Action |
|---|---|
| Domain added | create provider entry, start verification polling: every 30 s for 10 min, then 5 min for 24 h, then hourly for 14 days, then give up with a notification |
| Verification succeeds | request certificate; on issue set `status='live'` |
| Every 6 hours | re-check DNS and HTTP for all `live` domains; on failure → `failed` + alert |
| Daily | certificate expiry sweep; trigger renewal at 30 days; alert at 14 and 7 |
| Tenant provisioned | subdomain domain row created automatically |
| Primary changed | previous primary → `redirecting` with `redirect_to_id` and a `retire_after` |
| `retire_after` reached | redirect stops; domain → `disabled`; hostname released after a further 90 days |
| Tenant purged | all domains released; the hostname enters a 90-day quarantine before reuse |

## M5.14 Reports

Domain inventory with status and certificate expiry · verification funnel (added → verified →
live) and average time to live · failure reasons histogram · custom-domain adoption by plan ·
certificate renewal log · domains at risk (expiring, failing, unverified > 7 days).

## M5.15 Dashboard widgets

`kpi.custom_domains` `kpi.domains_pending` `kpi.ssl_failing` · `list.domain_issues` (any tenant
whose primary domain is not `live` — this is an outage list, ranked by tenant size) ·
`list.certs_expiring`.

## M5.16 Edge cases

| Case | Handling |
|---|---|
| School creates the CNAME but keeps Cloudflare proxy on | probe detects a proxy; instructions add "set the record to DNS only (grey cloud)" |
| Apex domain with a CNAME (not allowed by DNS) | detected; instructions switch to A/ALIAS records with our IPs |
| DNS propagation delay | status `propagating`, never `failed`, for the first 60 minutes |
| Domain verified then the school deletes the TXT record | ownership already established; we do not re-require it, but a live-DNS failure still alerts |
| Two tenants claim the same domain | unique index refuses the second with a support-contact message |
| IDN / punycode homograph | normalised and compared in ASCII; visually-confusable claims are flagged for manual review |
| Certificate issuance rate limits at the provider | queued with backoff; status `issuing` with an ETA, never a hard failure |
| Tenant suspended | domain keeps resolving but serves the suspension page, so the school's link still works and explains itself |
| Subdomain changed while parents have bookmarks | 301 from the old host for at least 90 days; the tenant is told the exact retirement date |
| A removed domain's hostname re-registered by another customer | 90-day quarantine plus a fresh verification requirement prevents inheriting cached sessions |
| Wildcard subdomain request | not supported; explained, with the multi-domain alternative |
| Preview URL for a tenant not yet live | `preview` kind, noindex headers, expires with the trial |

## M5.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_DOMAIN_TAKEN` | already claimed | field error + support link |
| `EO_DOMAIN_RESERVED` | reserved host | field error naming the policy |
| `EO_DOMAIN_INVALID` | malformed / wildcard / own apex | field error with the rule |
| `EO_DNS_NOT_FOUND` | record missing | the verification card stays on step 1 with what we actually saw |
| `EO_DNS_MISCONFIGURED` | wrong target / proxied | shows expected vs observed side by side |
| `EO_SSL_FAILED` | provider error | retry button + the provider's message + SRE alert |
| `EO_PRIMARY_REQUIRED` | removing the only primary | blocks with "promote another domain first" |
| `EO_PROVIDER_UNAVAILABLE` | Vercel/Cloudflare API down | queued, degraded banner, no data loss |

## M5.18 Acceptance criteria

- [ ] A tenant provisioned at 10:00 is reachable on its subdomain over HTTPS by 10:01, with correct branding on the login screen before authentication.
- [ ] Adding a custom domain shows the exact DNS records, detects them within 60 seconds of creation, and issues a certificate automatically.
- [ ] The verification UI never advances a step that is not actually satisfied, and always shows observed vs expected.
- [ ] Promoting a new primary keeps the old host redirecting with a 301 for the configured window.
- [ ] A reserved hostname cannot be claimed through the UI or the API.
- [ ] A live domain whose DNS breaks raises an SRE alert within 6 hours and appears on the dashboard issue list.
- [ ] Certificates renew automatically; an induced renewal failure alerts 30/14/7 days out.
- [ ] `resolve_host()` answers in under 5 ms at 5,000 domains and is exercised on every request without measurable overhead.
- [ ] Purging a tenant releases its hostnames only after the quarantine window.

## M5.19 Future enhancements

Vanity domains per campus · automatic DNS configuration via registrar APIs (GoDaddy, Cloudflare,
Route 53) so the school clicks "authorise" instead of copying records · CAA record checking ·
DNSSEC validation · custom email sending domains with SPF/DKIM/DMARC guidance (ties into §M8) ·
per-tenant CDN configuration · geo-routing for multi-region tenants · a public status page per
custom domain.

## M5.20 Folder structure

```
src/app/(super)/domains/page.tsx                 global domain health list
src/app/(super)/tenants/[tenantId]/domains/page.tsx

src/features/platform/domains/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listDomains, getDomainsForTenant, diagnostics
├── actions.ts     add, verify, recheck, setPrimary, remove, changeSubdomain, reissue
├── verification.ts  token generation, expected-record computation
├── probe.ts         DNS + HTTP probe client (calls the edge function)
├── widgets.ts
└── components/
    ├── domain-table.tsx domain-status-pill.tsx
    ├── add-domain-card.tsx dns-instruction.tsx (copy buttons, observed vs expected)
    ├── verification-stepper.tsx ssl-badge.tsx
    ├── diagnostics-drawer.tsx change-subdomain-dialog.tsx
    └── reserved-hosts-editor.tsx

src/services/platform/{vercel.ts,cloudflare.ts}
supabase/functions/platform-domains/    DNS probes, verification polling, cert lifecycle
supabase/migrations/0036_platform_domains.sql
```

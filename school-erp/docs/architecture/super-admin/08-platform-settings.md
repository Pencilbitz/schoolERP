# M8 — Platform Settings

Vendor-level configuration. Distinct from tenant settings (foundation §05): these values apply to
the *platform itself* and are the defaults every tenant inherits when it has not configured its own.

## M8.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | The platform's own identity (name, logo, colours, legal entity, support contacts) is configurable, so the product can be white-labelled or rebranded without a deploy. |
| BR-2 | Every outbound provider (email, SMS, push, payments, storage, maps, AI) is configured once at platform level and inherited by tenants that have not brought their own. |
| BR-3 | Provider credentials are encrypted at rest and never rendered, logged, exported or returned to the client. |
| BR-4 | Every provider is testable from the UI with a real round trip, and its health is monitored. |
| BR-5 | Maintenance mode can take the platform, one region, or a single tenant read-only, with a custom message and an allow-list of operators. |
| BR-6 | Platform-level templates (email, SMS, notification) are the defaults every tenant template overrides. |
| BR-7 | Supported languages, currencies, timezones and date formats are curated lists, not free text. |
| BR-8 | Changing a setting takes effect immediately and is fully audited with before/after. |

## M8.2 Functional requirements

**Identity** — platform name, legal entity, logo/favicon/email header, brand colours, support
email/phone/hours, terms and privacy URLs, company address and tax identity.
**Providers** — SMTP/Resend/SES, MSG91/Twilio, FCM, Razorpay/Stripe, Supabase Storage/S3,
Cloudflare/CDN, Google Maps, AI provider. Each with credentials, environment (test/live),
enable toggle, test action, health status and per-provider rate/cost limits.
**Templates** — platform email, SMS and notification templates with merge fields, versioning,
preview and multi-locale variants.
**Localisation** — supported locales, default locale, currency list with symbols and rounding,
timezone list, date/number formats, translation coverage report.
**Security defaults** — the platform's password policy, session timeouts, MFA requirements and
tenant-default auth policy.
**Maintenance** — scope (platform/region/tenant), window, message, allow-list, banner lead time.
**API keys** — platform-level integration keys and rotation (details in §M15).
**Feature defaults** — the default `school_settings.features` for new tenants.

## M8.3 User stories

| As a | I want | So that |
|---|---|---|
| Owner | to change the platform logo and colours | rebranding does not need a release |
| SRE | to switch the email provider from SES to Resend in one screen | a provider outage is a 60-second fix |
| SRE | to enable maintenance mode with a message and an operator allow-list | I can do a migration without users seeing errors |
| Billing | to configure Razorpay live keys with a test transaction | I know payments work before go-live |
| Support | platform-default templates I can edit | tenants without their own templates still get good emails |
| Security officer | credentials encrypted and unreadable even to most operators | a console compromise does not leak provider keys |
| Product | to curate supported currencies and locales | tenants cannot select something we do not actually support |

## M8.4 UI wireframe description

```
Settings                                              [Search all settings…]
┌ Identity ──────────┐┌ Providers ─────────┐┌ Templates ─────────┐
│ Name, logo, brand  ││ Email · SMS · Push ││ Email · SMS · Push │
│ Legal & tax        ││ Payments · Storage ││ 24 templates       │
│ Support contacts   ││ Maps · AI · CDN    ││ 3 need review      │
└────────────────────┘└────────────────────┘└────────────────────┘
┌ Localisation ──────┐┌ Security ──────────┐┌ Maintenance ───────┐
│ 4 locales, 3 cur.  ││ Password, MFA, IP  ││ ● Off              │
│ Default en-IN      ││ Session 8 h        ││ Schedule window    │
└────────────────────┘└────────────────────┘└────────────────────┘
```

**Provider card**

```
┌ Email — Resend                                   ●Healthy · 99.7% 24h ┐
│ Environment  ( ) Test   (•) Live                                       │
│ API key      ••••••••••••••••3f2a         [Reveal (MFA)] [Rotate]      │
│ From         Edu Orbiq <no-reply@eduorbiq.com>                         │
│ Reply-to     support@eduorbiq.com                                      │
│ Daily cap    50,000        Sent today 12,481                           │
│ Fallback     SES (used 0 times in 30 days)                             │
│ [Send test email]  Last test: 2 h ago ✓ 412 ms          [Disable]      │
└────────────────────────────────────────────────────────────────────────┘
```

**Maintenance mode** — a deliberately alarming red panel: scope selector, start/end datetime,
message editor with a live preview of what users will see, allow-list of operator IPs and roles,
and a countdown banner that appears platform-wide 30 minutes before the window.

## M8.5 Navigation flow

```
/settings ──┬ /platform      identity, branding, legal, support contacts
            ├ /providers ──── card → drawer (credentials, test, health, fallback, rotate)
            ├ /templates ──── list → editor (merge fields, preview, versions, locales)
            ├ /localisation   locales, currencies, timezones, formats, translation coverage
            ├ /security       platform auth policy + tenant defaults (→ M14/M15)
            ├ /maintenance    schedule, scope, message, allow-list, history
            ├ /api-keys       → M15
            └ /defaults       default features + settings for new tenants
```

## M8.6 Database tables

```sql
-- Typed-by-registry key/value, same pattern as tenant settings (foundation §05).
create table if not exists platform.settings (
  key         text primary key,           -- 'identity.name' | 'localisation.default_locale'
  value       jsonb not null,
  domain      text not null,              -- 'identity'|'localisation'|'security'|'defaults'
  is_secret   boolean not null default false,
  updated_by  uuid references platform.operators(id) on delete set null,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
create index if not exists idx_platform_settings_domain on platform.settings(domain);

-- Providers: one row per provider per kind, with an ordered fallback chain.
create table if not exists platform.providers (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in
                  ('email','sms','push','whatsapp','payment','storage','cdn','maps','ai','analytics')),
  provider      text not null,             -- 'resend' | 'ses' | 'msg91' | 'razorpay' | …
  label         text not null,
  environment   text not null default 'live' check (environment in ('test','live')),
  is_enabled    boolean not null default false,
  is_primary    boolean not null default false,
  fallback_order smallint not null default 0,
  config        jsonb not null default '{}'::jsonb,   -- non-secret: from address, sender id, region
  secret_ref    text,                       -- Vault key name; NEVER the value itself
  daily_cap     integer,
  cost_per_unit numeric(10,4),
  health        text not null default 'unknown'
                  check (health in ('unknown','healthy','degraded','failing','disabled')),
  health_checked_at timestamptz,
  last_test_at  timestamptz, last_test_ok boolean, last_test_detail text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (kind, provider, environment)
);
create unique index if not exists idx_providers_primary
  on platform.providers(kind, environment) where is_primary;
create index if not exists idx_providers_enabled on platform.providers(kind) where is_enabled;

-- Platform-default message templates (tenants override these — §M13 / foundation §09).
create table if not exists platform.templates (
  id          uuid primary key default gen_random_uuid(),
  event_key   text not null,
  channel     text not null check (channel in ('email','sms','push','in_app','whatsapp')),
  locale      text not null default 'en',
  name        text not null,
  subject     text,
  body        text not null,
  html_body   text,
  version     integer not null default 1,
  is_active   boolean not null default true,
  reviewed_at timestamptz, reviewed_by uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (event_key, channel, locale, version)
);
create index if not exists idx_platform_templates_lookup
  on platform.templates(event_key, channel, locale) where is_active;

-- Curated localisation catalogues.
create table if not exists platform.locales (
  code        text primary key,           -- 'en-IN'
  name        text not null,
  native_name text,
  direction   text not null default 'ltr' check (direction in ('ltr','rtl')),
  is_enabled  boolean not null default true,
  is_default  boolean not null default false,
  translation_coverage numeric(5,2) not null default 0,
  sort_order  integer not null default 0
);
create table if not exists platform.currencies (
  code            char(3) primary key,
  name            text not null,
  symbol          text not null,
  decimal_places  smallint not null default 2,
  grouping        text not null default 'western' check (grouping in ('western','indian')),
  is_enabled      boolean not null default true,
  is_base         boolean not null default false
);
create unique index if not exists idx_currencies_base on platform.currencies(is_base) where is_base;
create table if not exists platform.fx_rates (
  id         uuid primary key default gen_random_uuid(),
  base       char(3) not null, quote char(3) not null,
  rate       numeric(18,8) not null,
  as_of      date not null,
  source     text not null default 'manual',
  created_at timestamptz not null default now(),
  unique (base, quote, as_of)
);

-- Maintenance windows.
create table if not exists platform.maintenance_windows (
  id           uuid primary key default gen_random_uuid(),
  scope        text not null default 'platform' check (scope in ('platform','region','tenant')),
  scope_value  text,                      -- region code or school_id
  mode         text not null default 'read_only' check (mode in ('banner','read_only','offline')),
  title        text not null,
  message      text not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  announce_before_minutes integer not null default 60,
  allow_operator_roles text[] not null default '{owner,sre}',
  allow_ips    inet[] not null default '{}',
  status       text not null default 'scheduled'
                 check (status in ('scheduled','active','completed','cancelled')),
  created_by   uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_maintenance_active
  on platform.maintenance_windows(starts_at, ends_at) where status in ('scheduled','active');
```

### Secret handling

`platform.providers.secret_ref` holds a **name**, never a value. The actual credential lives in
Supabase Vault (`vault.secrets`), readable only by a `security definer` function that the sending
worker calls — so no operator query, no PostgREST response, no export and no audit diff can ever
contain it. This is the same fix §15 of the foundation prescribes for tenant integration secrets,
applied here first because platform credentials have the largest blast radius.

```sql
create or replace function platform.provider_secret(p_provider_id uuid)
returns text language plpgsql security definer set search_path = platform, vault as $$
declare v_ref text;
begin
  if not platform.is_worker() then
    raise exception 'EO_SECRET_FORBIDDEN';
  end if;
  select secret_ref into v_ref from platform.providers where id = p_provider_id;
  return (select decrypted_secret from vault.decrypted_secrets where name = v_ref);
end $$;
revoke all on function platform.provider_secret(uuid) from public, authenticated;
```

## M8.7 Relationships

`platform.providers` → Vault secret (by name, not FK) · `platform.templates` → `notification_events`
(foundation §09, by `event_key`) · `platform.locales`/`currencies` are referenced by
`school_settings.locale`/`currency` ✅ and validated on tenant write · `platform.fx_rates` is
consumed by §M4 invoicing to book `fx_rate` at issue · `maintenance_windows.scope_value` → a
school id when `scope='tenant'` (soft reference so a purged tenant's history survives).

## M8.8 Indexes

Inline. Hot paths: `idx_providers_primary` (the sender resolves its provider on every send — one
partial-unique index hit), `idx_platform_templates_lookup` (template resolution per message),
`idx_maintenance_active` (checked by middleware on every request, cached for 30 seconds).
`platform.settings` is small enough to be loaded whole and cached for 60 seconds.

## M8.9 API design

```ts
getPlatformSettings(): Promise<ResolvedPlatformSettings>      // cached per request
updatePlatformSettings(domain, patch): ActionResult<void>
listProviders(kind?): Promise<ProviderRow[]>
upsertProvider(input): ActionResult<{ id }>
setProviderSecret(id, secret): ActionResult<void>             // writes to Vault, never to a column
revealProviderSecret(id, mfaToken): ActionResult<{ masked: string }>  // masked even on reveal
rotateProviderSecret(id, newSecret): ActionResult<void>
testProvider(id): ActionResult<{ ok; latencyMs; detail }>
setPrimaryProvider(kind, id): ActionResult<void>
listTemplates(filter) / upsertTemplate / previewTemplate(id, sample) / publishTemplate(id)
listLocales / setLocaleEnabled / setDefaultLocale
listCurrencies / setCurrencyEnabled / setBaseCurrency / importFxRates(date)
scheduleMaintenance(input) / startMaintenance(id) / endMaintenance(id) / cancelMaintenance(id)
getMaintenanceStatus(): Promise<MaintenanceStatus>            // called by middleware
exportPlatformSettings(): ActionResult<Blob>                  // secrets redacted
```

## M8.10 Validation rules

| Rule |
|---|
| Setting keys must exist in `PLATFORM_SETTINGS_REGISTRY` (type, default, Zod schema, label, permission, secret flag) |
| Exactly one primary provider per (kind, environment); disabling the primary requires promoting another first |
| A provider cannot be enabled without a secret set and a successful test within the last 24 hours |
| Live payment providers require a successful ₹1 authorise-and-void test before `environment='live'` |
| From-address domain must have verified SPF/DKIM (checked via the provider API) |
| Default locale must be enabled; a locale cannot be disabled while tenants use it (count shown) |
| Base currency is immutable once any invoice exists |
| FX rate required for every non-base currency in use before an invoice can be issued in it |
| Maintenance: `ends_at > starts_at`, duration ≤ 12 hours without owner approval, `announce_before_minutes` ≤ 1440 |
| Maintenance allow-list must always include `owner` |
| Template merge fields validated against the event's declared fields; unknown field = save error |
| Platform name 2–60 chars; logo ≤ 2 MB, PNG/SVG (SVG sanitised) |

## M8.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View settings (non-secret) | ✓ | ✓ | ✓ | ▲ | ✓ | ✓ | ▲ | ✓ |
| Edit identity / branding | ✓ | ✓ | — | — | — | — | — | — |
| View providers | ✓ | ✓ | ▲ payment | — | ✓ | ✓ | — | ✓ |
| Edit provider config | ✓ | ✓ | ▲ payment | — | — | ✓ | — | — |
| Set / rotate secrets | ✓ | ▲ MFA | ▲ payment, MFA | — | — | ▲ MFA | — | — |
| Reveal secret (masked) | ✓ MFA | — | — | — | — | — | — | — |
| Test provider | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — |
| Edit templates | ✓ | ✓ | — | — | ✓ | — | — | — |
| Localisation catalogues | ✓ | ✓ | ▲ currencies | — | — | — | — | — |
| Security defaults | ✓ | — | — | — | — | ▲ propose | — | — |
| Maintenance mode | ✓ | ✓ | — | — | — | ✓ | — | — |
| Export settings | ✓ | ✓ | — | — | — | ✓ | — | ✓ |

## M8.12 Notifications

**Operators:** provider health degraded or failing (SRE + owner) · provider test failed ·
secret rotated (owner, always) · payment provider switched to live (owner + billing) ·
maintenance scheduled / starting in 30 min / started / ended (all operators) · daily cap reached
on a provider (SRE) · FX rates missing for an active currency (billing) · a template edited
without review (owner).
**Tenants:** maintenance announcement (banner + email, lead time configurable) · maintenance
ended · a platform-default template change that affects their messages (only for material changes).

## M8.13 Automation rules

| Trigger | Action |
|---|---|
| Every 5 minutes | provider health probe → update `health`, alert on transition |
| Provider `failing` for 3 consecutive probes | automatic failover to the next in `fallback_order`, owner notified |
| Daily 05:00 | import FX rates for every enabled currency; alert if any missing |
| `maintenance_windows.starts_at − announce_before_minutes` | platform-wide banner appears |
| `starts_at` | mode applied by middleware; `status='active'` |
| `ends_at` | mode lifted; `status='completed'`; confirmation notification |
| Daily | secret age check — anything older than the rotation policy raises a task |
| Settings change | audit row with before/after (secrets as `***`), cache invalidated via Realtime |
| New tenant | inherits `defaults.*` settings and the platform feature defaults |

## M8.14 Reports

Provider usage and cost by month (email/SMS/push volume × unit cost, per provider) · provider
reliability (success rate, latency p95, failover count) · maintenance history with duration and
affected tenants · settings change log · translation coverage per locale · currency exposure
(revenue by currency) · secret age and rotation compliance.

## M8.15 Dashboard widgets

`panel.provider_health` (one pill per provider kind, colour + last check age) ·
`kpi.email_sent_today` `kpi.sms_sent_today` `kpi.provider_cost_mtd` ·
`banner.maintenance_scheduled` (appears platform-wide) · `list.settings_changes` ·
`kpi.secrets_due_rotation`.

## M8.16 Edge cases

| Case | Handling |
|---|---|
| Primary provider deleted | blocked; promote another first |
| Both primary and fallback failing | messages queue in the outbox (§M13) rather than being lost; SRE paged |
| Secret rotated while messages are in flight | the worker reads the secret per batch, so in-flight batches finish on the old key only if the provider still accepts it; otherwise they retry and pick up the new one |
| Maintenance mode with an active bulk job | jobs pause at a safe checkpoint and resume after; no partial writes |
| Operator locked out by an IP allow-list | `owner` role is always exempt; a break-glass path is documented in §M15 |
| Base currency change attempted after invoicing | blocked with an explanation |
| Locale disabled while 40 tenants use it | blocked, count and tenant list shown |
| Template edited with a broken merge field | save rejected; preview shows the resolved output against a sample before publishing |
| Two operators edit the same provider | optimistic concurrency; secrets never merged — the second must re-enter |
| Test provider in `live` environment sends a real message | test recipients are the operator's own address / a designated test number only |
| Platform settings cache stale after change | Realtime broadcast invalidates immediately; the 60-second TTL is only the fallback |

## M8.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_SETTING_UNKNOWN` | key not in the registry | save rejected, key named |
| `EO_PROVIDER_UNTESTED` | enabling without a passing test | blocks with a "Send test" action |
| `EO_PROVIDER_PRIMARY_REQUIRED` | disabling the only primary | blocks, offers promotion |
| `EO_SECRET_FORBIDDEN` | non-worker reading a secret | hard failure, security alert |
| `EO_MFA_REQUIRED` | secret write/reveal | step-up dialog |
| `EO_CURRENCY_IMMUTABLE` | base currency change | explains and links to the affected invoices |
| `EO_LOCALE_IN_USE` | disabling a used locale | tenant count and list |
| `EO_MAINTENANCE_ACTIVE` | writes during read-only | friendly page with the end time |
| `EO_TEMPLATE_FIELD_UNKNOWN` | bad merge field | inline in the editor, names the field |

## M8.18 Acceptance criteria

- [ ] Changing the platform name and logo updates the console, tenant login screens, emails and PDFs without a deploy.
- [ ] No provider secret is retrievable through the API, an export, a log line or an audit diff — verified by an adversarial test as each operator role.
- [ ] Disabling the primary email provider fails over to the fallback with zero message loss.
- [ ] "Send test" performs a real round trip for every provider kind and records the result.
- [ ] Maintenance mode makes the platform read-only within one request cycle, shows the configured message, exempts the allow-list, and lifts automatically at `ends_at`.
- [ ] A tenant created after a defaults change inherits the new defaults; existing tenants are unaffected.
- [ ] Every setting key has a registry entry with a default, a schema and a permission; CI fails otherwise.
- [ ] Settings changes are audited with before/after and take effect within 5 seconds platform-wide.
- [ ] An invoice cannot be issued in a currency with no FX rate for its issue date.

## M8.19 Future enhancements

Multi-region provider selection (send Indian SMS via MSG91, international via Twilio,
automatically) · cost-optimised routing across providers · settings versioning with one-click
rollback · a staging/production settings diff tool · per-environment provider sandboxes ·
self-service white-label packs for resellers · translation management integration (Crowdin/Lokalise)
· automated SPF/DKIM/DMARC verification with guided fixes.

## M8.20 Folder structure

```
src/app/(super)/settings/
├── page.tsx                       launcher with cross-setting search
├── platform/page.tsx              identity, branding, legal, support
├── providers/ page.tsx [kind]/page.tsx
├── templates/ page.tsx [templateId]/page.tsx
├── localisation/ page.tsx locales/ currencies/ fx/
├── security/page.tsx              → M14/M15
├── maintenance/ page.tsx history/
├── defaults/page.tsx              new-tenant defaults
└── api-keys/page.tsx              → M15

src/features/platform/settings/
├── registry.ts     PLATFORM_SETTINGS_REGISTRY (single source of truth)
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts      getPlatformSettings, listProviders, listTemplates
├── actions.ts      update, provider CRUD + test + rotate, maintenance, locales
├── providers.ts    provider adapter registry + health probes
├── maintenance.ts  status resolution used by middleware
├── widgets.ts
└── components/
    ├── settings-launcher.tsx settings-search.tsx setting-field.tsx
    ├── provider-card.tsx provider-drawer.tsx secret-field.tsx test-button.tsx
    ├── template-editor.tsx template-preview.tsx merge-field-picker.tsx
    ├── locale-table.tsx currency-table.tsx fx-rate-table.tsx
    └── maintenance-panel.tsx maintenance-banner.tsx

src/lib/platform/secrets.ts        Vault client (server-only, worker-gated)
src/services/platform/*            resend, ses, msg91, twilio, fcm, razorpay, stripe,
                                   cloudflare, vercel, maps, ai
supabase/migrations/0039_platform_settings.sql
```

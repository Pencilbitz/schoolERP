# Credential register

Every key, secret and connection string SchoolDemo uses, in one place: what it
is, where it must be set, and what breaks when it is missing.

> **Secret values have been removed from this file.** It records what each
> variable *is*, where it must be set, and what breaks when it is missing — not
> its value. The names, routes, cadences and rotation order below are all still
> authoritative.

### Where the values live

Read them from the system that owns them, never from a file in this repo:

| Secret | Source of truth |
|--------|-----------------|
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase dashboard → Project Settings → API |
| `*_DISPATCH_SECRET`, `OUTBOX_DRAIN_SECRET` | `vercel env pull`, and the matching GitHub Actions secret |
| Everything else | the table that describes it, below |

> **The previously committed values are still in git history** and must be
> treated as compromised until rotated. Redacting this file removes them from
> `HEAD` only; `git log -p` still yields them for every earlier commit. Rotation
> is therefore required, not optional — and **§8 must be read first**, because
> `AUTH_VAULT_SECRET` falls back to the service-role key and rotating in the
> wrong order re-keys the account vault beyond recovery.

- **Repo:** `github.com/eduorbiqtech-max/SchoolRadar` (private)
- **Last reconciled:** 2026-09-18

---

## Contents

| # | Section | What it covers |
|---|---------|----------------|
| 1 | [Where secrets live](#1-where-secrets-live) | The four stores, and which is authoritative |
| 2 | [Supabase](#2-supabase) | Database, auth, storage |
| 3 | [Scheduled dispatch](#3-scheduled-dispatch-secrets) | The six sweeper secrets |
| 4 | [Vercel](#4-vercel) | Project identity and the OIDC token |
| 5 | [Firebase](#5-firebase-cloud-messaging) | Push notifications — currently unset |
| 6 | [Application settings](#6-application-settings) | Non-secret env vars with real effects |
| 7 | [Per-school credentials](#7-per-school-credentials-in-database) | SMS, mail and payment keys held in the DB |
| 8 | [Rotation](#8-rotation) | How to change any of the above safely |

---

## 1. Where secrets live

Four stores. They do **not** sync — a key changed in one is still stale in the
other three, and the memory note *"dispatch secrets live in TWO places"* is
exactly this trap.

| Store | Set with | Covers | Authoritative for |
|-------|----------|--------|-------------------|
| `.env.local` | edit the file | local `next dev`, all `scripts/*.mjs` | nothing — it is a copy |
| Vercel project env | `vercel env add <NAME> production` | the deployed app | the running site |
| GitHub Actions secrets | `gh secret set <NAME>` | scheduled sweep workflows | CI only |
| Supabase Edge Function secrets | `supabase secrets set <NAME>=...` | `send-notification`, `send-chat-notification` | the two edge functions |

A dispatch secret must match in **Vercel** *and* **GitHub** or the sweep gets a
401. A `503` instead means the Vercel half is missing; a `401` means GitHub's
copy disagrees.

`.env.local` is gitignored (`.env*` in [.gitignore](../../.gitignore)) and stays
that way — this document is the committed record, not the env file.

---

## 2. Supabase

### 2.1 Live project — `edu-erp` (Mumbai, `ap-south-1`)

| Variable | Value |
|----------|-------|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://qyjgjphpeghjnsqvmqzj.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_XByvJoT7x3C91nJQIv1_2g_L9r__LBD` |
| `SUPABASE_SERVICE_ROLE_KEY` | *(redacted — see “Where the values live” above)* |

- Project ref: `qyjgjphpeghjnsqvmqzj`
- Service-role key expires **2036-09** (`exp` 2104408739)

**The anon key is public by design** — it ships in the browser bundle and is
safe there, because every table is behind RLS.

**The service-role key bypasses RLS entirely.** It is server-only. It must never
appear in a `NEXT_PUBLIC_*` variable, a client component, or a response body.
It is the single most damaging value in this file: it reads and writes every
tenant's data with no policy check.

Because `db query --linked` is dead and `psql` is not installed on this machine,
the service-role key via a JS client is the **only** way to run DDL or bulk
reads. That is why it is on the dev machine at all.

### 2.2 Superseded project — Sydney (`ap-southeast-2`)

Kept in `.env.local.sydney-backup` for reference. The project was migrated to
Mumbai on 2026-08-xx (414ms → 96ms round trip). **Nothing should read these.**

| Variable | Value |
|----------|-------|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://rrneclaoyisuawnbklqi.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `sb_publishable_0kN61SbR87XxBx2BLbiG5w_6pa7Ded5` |
| `SUPABASE_SERVICE_ROLE_KEY` | *(redacted — see “Where the values live” above)* |

There is also a third project, `School_ERP_Dev`, which **the Vercel deployment
historically read from**. Seeding data locally does not make it visible on the
live site unless the deployed env points at `edu-erp`. Confirm with
`vercel env ls` before debugging "my data isn't there".

### 2.3 Edge Function secrets

Set separately with `supabase secrets set` — the Vercel env does not reach them.

| Name | Used by | Note |
|------|---------|------|
| `SUPABASE_URL` | both functions | injected by the platform |
| `SUPABASE_SERVICE_ROLE_KEY` | both functions | injected by the platform |
| `FIREBASE_SERVICE_ACCOUNT` | `send-notification` | full service-account JSON, single-quoted. **Not currently set** — see §5 |

---

## 3. Scheduled dispatch secrets

Six sweeper routes. Each one **refuses every request** unless its own secret is
set — an unconfigured sweeper that accepted anonymous calls could spend a
school's SMS balance. The caller signs a unix timestamp with the secret;
[scripts/dispatch-sweep.mjs](../../scripts/dispatch-sweep.mjs) does that.

| Variable | Route | Cadence | Value |
|----------|-------|---------|-------|
| `ALERTS_DISPATCH_SECRET` | `/api/communication/alerts-dispatch` | hourly | *(redacted — see “Where the values live” above)* |
| `COMMUNICATION_DISPATCH_SECRET` | `/api/communication/dispatch` | hourly | *(redacted — see “Where the values live” above)* |
| `LIBRARY_NOTIFICATIONS_DISPATCH_SECRET` | `/api/library/notifications-dispatch` | hourly | *(redacted — see “Where the values live” above)* |
| `ATTENDANCE_REPORT_DISPATCH_SECRET` | `/api/attendance/report-dispatch` | monthly | *(redacted — see “Where the values live” above)* |
| `CHAT_SCHEDULED_DISPATCH_SECRET` | `/api/chat/scheduled-dispatch` | **every 5 min** | *(redacted — see “Where the values live” above)* |
| `OUTBOX_DRAIN_SECRET` | outbox drain (migration 0430) | every 5 min | *(redacted — see “Where the values live” above)* |
| `BILLING_INVOICE_DISPATCH_SECRET` | `/api/billing/invoice-sweep` | *optional* — see note | **not set** |

> `BILLING_INVOICE_DISPATCH_SECRET` is **optional**. Subscription-invoice
> generation (migration 0582) is driven by the **pg_cron** job
> `billing-generate-invoices`, which calls `generate_due_invoices()` directly in
> the database every day at 02:20 — no HTTP, no signature. The
> `/api/billing/invoice-sweep` route exists only as an external/manual lever and
> stays dormant (503) until this secret is set in both Vercel and GitHub, exactly
> like the sweepers above it. Operators can always generate on demand from
> **/master/billing → Generate due invoices**, which needs no secret.

`CHAT_SCHEDULED_DISPATCH_SECRET` runs on a five-minute clock, not hourly — a
message scheduled for 8:00 should not go out at 08:59.

All six are set in **Vercel (production)** and **GitHub Actions**. Change one,
change it in all three places including `.env.local`.

Generate a replacement with:

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 3.1 Other secrets

| Variable | Value | What it does |
|----------|-------|--------------|
| `AUTH_VAULT_SECRET` | *(unset)* | derives the account-vault key ([account-vault.ts:80](../../src/lib/auth/account-vault.ts#L80)). Falls back to `SUPABASE_SERVICE_ROLE_KEY` when unset — which means **rotating the service-role key re-keys the vault and orphans everything already sealed.** Set this explicitly before the first rotation. |

---

## 4. Vercel

| Field | Value |
|-------|-------|
| Project name | `school-radar` |
| Project ID | `prj_r22xa8X8jHac8zGJUgeBenV3RfaF` |
| Org / team ID | `team_1gV0FLHFm0VqSbaSPxKgrp4C` |
| Plan | hobby |

Stored in `.vercel/project.json` (gitignored). Identifiers, not
secrets — they are useless without an authenticated CLI session.

### `VERCEL_OIDC_TOKEN`

Written into `.env.local` automatically by `vercel dev` / `vercel env pull`.
It is a **~12-hour token that is regenerated on every CLI run**, so the copy in
`.env.local` is stale within the day and there is nothing to track here. Do not
copy it anywhere or treat it as a managed credential — if something needs it,
run the Vercel CLI and let it mint a fresh one.

### What is set in production

Confirmed via `vercel env ls` on 2026-09-18 — ten variables, all encrypted:

`OUTBOX_DRAIN_SECRET`, `MESSAGING_RATE_SPRINGEDGE`,
`CHAT_SCHEDULED_DISPATCH_SECRET`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `ALERTS_DISPATCH_SECRET`,
`COMMUNICATION_DISPATCH_SECRET`, `LIBRARY_NOTIFICATIONS_DISPATCH_SECRET`,
`ATTENDANCE_REPORT_DISPATCH_SECRET`, `NEXT_PUBLIC_SUPABASE_URL`.

### What is set in GitHub Actions

Confirmed via `gh secret list` — seven: the six dispatch secrets above plus
`DISPATCH_BASE_URL`.

---

## 5. Firebase Cloud Messaging

**Entirely unset.** Push notifications are off; in-app notices still work, so
this is optional rather than broken. Project config lives in
[.firebaserc](../../.firebaserc) and [firebase.json](../../firebase.json).

| Variable | Value |
|----------|-------|
| `NEXT_PUBLIC_FIREBASE_API_KEY` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | *(empty)* |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | *(empty)* |

The matching server half, `FIREBASE_SERVICE_ACCOUNT`, is a Supabase Edge
Function secret, not an env var here — see §2.3.

---

## 6. Application settings

Not secrets, but they change behaviour and belong in the same register.

### 6.1 Hosts

| Variable | Default | Effect |
|----------|---------|--------|
| `NEXT_PUBLIC_TENANT_DOMAIN` | `schooldemo.com` | root domain tenant subdomains hang off ([tenant-host.ts:30](../../src/lib/tenant-host.ts#L30)) |
| `NEXT_PUBLIC_APP_HOST` | `${TENANT_DOMAIN}` (the apex) | the non-tenant app host ([tenant-host.ts](../../src/lib/tenant-host.ts)) |
| `DISPATCH_BASE_URL` | `http://localhost:3000` | where the sweeper calls. **Set in GitHub Actions** — an unset value points a production sweep at localhost and it silently does nothing |

**Both host values must match the domain the deployment actually answers on,
and neither fails loudly.** If `NEXT_PUBLIC_TENANT_DOMAIN` does not match the
Host header, every tenant address resolves to *no school*: the sign-in page
drops its crest, the host boundary in `tenant-scope` stops enforcing anything,
and `signIn` offers the school chooser at an address that already named the
school. Nothing is logged — it reads as "subdomains were never built". That was
live on the platform's first domain until 2026-09-19, while this said `schoolerp.app`.

`NEXT_PUBLIC_APP_HOST` has to be a hostname that **resolves and is aliased to
this project** — the middleware redirects a session standing at the wrong
tenant to it. It defaults to the apex for that reason: `app.<domain>` reads
better but needs a DNS record somebody has to remember to add.

Tenant addresses need the same record. `<name>.<domain>` resolves only if DNS
and the Vercel project both know it, so either add a wildcard (`*.schooldemo.com`)
once, or add each subdomain as it is provisioned — a school whose `subdomain`
column is set but whose hostname was never added does not fail in the app, it
fails in the browser's address bar.

### 6.2 Messaging throughput

Messages per second, **per process, per provider**
([rate-limit.ts](../../src/lib/messaging/rate-limit.ts)). `fly.toml` runs two
machines and Vercel runs many functions at once, so the real ceiling at the
gateway is the value here **times the number of sending processes**. Set each to
*provider limit ÷ process count*.

| Variable | Default | Basis |
|----------|---------|-------|
| `MESSAGING_RATE_SPRINGEDGE` | 10 | **unconfirmed** — no published figure, no support reply |
| `MESSAGING_RATE_KALEYRA` | 10 | **unconfirmed** |
| `MESSAGING_RATE_SES_API` | 11 | 80% of the ~14/sec new-account SES limit |
| `MESSAGING_RATE_META` | 20 | **unconfirmed** — varies with number quality rating |
| *(anything else)* | 5 | deliberately slow: an unknown gateway is one nobody looked up |
| `MESSAGING_BATCH_SPRINGEDGE` | *(off)* | batch size; turn on only with a figure in writing ([springedge.ts:239](../../src/lib/messaging/springedge.ts#L239)) |

`MESSAGING_RATE_FASTGW` / `SLOWGW` / `IDLEGW` / `RACEGW` / `TESTGW` are **test
fixtures only** — they exist so the suite can drive the limiter, and mean
nothing in production.

A non-positive or non-numeric value is logged and **ignored**, not obeyed:
`MESSAGING_RATE_SES_API=0` would otherwise stop all sending and look like an
outage.

### 6.3 Behaviour switches

| Variable | Default | Effect |
|----------|---------|--------|
| `IAM_SHADOW_MODE` | on | IAM shadow logging. Set to exactly `off` to disable ([shadow.ts:35](../../src/lib/auth/shadow.ts#L35)) |
| `CHROME_EXECUTABLE_PATH` | bundled Chromium | headless browser for every PDF/Download path ([pdf.ts:62](../../src/lib/documents/pdf.ts#L62)). The dev-vs-Vercel browser split only breaks on deploy |

---

## 7. Per-school credentials (in database)

SMS, mail, WhatsApp and payment-gateway credentials are **not** environment
variables. They are per-tenant rows in `public.school_integrations`
([0010_tenant_settings.sql:90](../../supabase/migrations/0010_tenant_settings.sql#L90)),
because each school brings its own provider account.

```
school_integrations
  school_id    uuid    → schools(id)
  kind         text    → 'smtp' | 'sms' | 'payment' | 'whatsapp' | 'storage'
  provider     text    → 'ses' | 'springedge' | 'kaleyra' | 'razorpay' | 'cashfree' | 'meta'
  config       jsonb   → safe to display (host, port, sender id, key id)
  secrets      jsonb   → passwords and API secrets — admin-only via RLS
  unique (school_id, kind)
```

`secrets` is behind **hand-written RLS** rather than `apply_tenant_rls`: the
caller must be an admin, because a page grant is not enough for a credentials
table. The redacted status view never selects it.

**Values are deliberately not reproduced in this file.** They are tenant data,
they differ per school, and they are rotated through the master console at
`/master/tenants/[tenantId]/integrations` rather than by us. To read them, query the table with
the service-role key.

Current state, for orientation:

| Provider | Kind | State |
|----------|------|-------|
| **Amazon SES** | `smtp` | replaced Gmail 2026-09-17. **Still sandboxed** — only `deepakvj1810@gmail.com` is verified, so no parent can actually be mailed. Unsandboxing steps in [SES-SETUP.md](../../SES-SETUP.md) |
| **Spring Edge** | `sms` | **live on DEMO** via a trial account carrying one template |
| **Razorpay** | `payment` | real **test-mode** keys on the DEMO merchant. Orders reach Razorpay, but no webhook is configured, so no receipt comes back |
| **Cashfree** | `payment` | code path exists; not configured |
| **Meta / WhatsApp** | `whatsapp` | **unconfigured** |

---

## 8. Rotation

Order matters. Doing these in the wrong order causes an outage or silently
orphans data.

### Any dispatch secret

1. Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. `vercel env rm <NAME> production` then `vercel env add <NAME> production`
3. `gh secret set <NAME>`
4. Update `.env.local`
5. Update this file
6. Redeploy — Vercel env changes do **not** apply to the running deployment until you do

A `503` after rotating means step 2 did not take. A `401` means step 3 did not.

### `SUPABASE_SERVICE_ROLE_KEY`

**Read §3.1 first.** `AUTH_VAULT_SECRET` falls back to this key, so rotating it
without first pinning `AUTH_VAULT_SECRET` to the *old* value re-keys the account
vault and makes everything already sealed unreadable.

1. Set `AUTH_VAULT_SECRET` to the current service-role key, everywhere, first
2. Verify the vault still reads
3. Rotate in the Supabase dashboard
4. Update Vercel, `.env.local`, and this file
5. Redeploy

### `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Public by design and safe in the bundle. Rotate only if the project is rotated
wholesale; it requires a redeploy because it is inlined at build time.

### After any rotation

The old value **remains in this repository's history**. Rotation limits future
damage; it does not undo past exposure. If a key is believed to have leaked
outside this private repo, rotate it *and* treat the old value as burned.

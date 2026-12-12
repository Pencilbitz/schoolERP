# M6 — License Management

## M6.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Enterprise and on-premise-style customers buy a **license**, not just a subscription: a key, a term, an entitlement set and a seat count. |
| BR-2 | A license is verifiable offline-ish — the tenant app validates it without a round trip on every request, but cannot be forged. |
| BR-3 | Seats are counted, enforced and reportable: which named users consume a seat, and what happens at the limit. |
| BR-4 | Expiry is graceful: warn, then read-only, then locked — never an abrupt blank screen mid-term. |
| BR-5 | Feature lock follows the license, so a lapsed customer keeps their data and loses only capability. |
| BR-6 | Every activation, deactivation and transfer is auditable, and a leaked key can be revoked instantly. |
| BR-7 | Usage against the license (seats, activations, feature calls) is monitored by the vendor and visible to the customer. |

**Why licenses and subscriptions both exist:** a subscription is *how they pay*; a license is
*what they are entitled to and for how long*. Most SaaS tenants only need the subscription. Large
trusts, government tenders and resellers require an issued license document with a key, a term and
a seat count — and often pay outside the gateway. Modelling them separately keeps billing clean
and makes offline/PO-based sales possible.

## M6.2 Functional requirements

Issue a license (from a plan or bespoke) · generate and re-generate keys · activate against a
tenant · set term (start/end), seats, entitlements and hard/soft limits · suspend, revoke,
reinstate · renew and extend · transfer between tenants (a school group restructure) · seat
management (assign, release, view consumption, over-allocation policy) · activation history per
device/host · feature lock matrix · expiry lifecycle automation · license certificate PDF for
procurement.

## M6.3 User stories

| As a | I want | So that |
|---|---|---|
| Sales | to issue a 3-year, 5,000-seat license against a signed PO | a government tender is fulfilled without a credit card |
| Billing | licenses and subscriptions to reconcile to one revenue number | reporting has a single truth |
| Owner | a leaked key revocable in one click | a shared key cannot be used indefinitely |
| SRE | licenses validated without a network call on every request | validation never becomes a latency or availability dependency |
| CSM | seat consumption per license | I know when to propose an expansion |
| School (indirect) | 30 days of warnings before my license lapses | I renew before anyone is locked out |

## M6.4 UI wireframe description

**License list**

```
Stat strip: 142 active · 12 expiring 30d · 3 over-seat · 2 revoked
Filters: [Status ▾] [Plan ▾] [Expiry ▾] [Seat usage ▾]
Columns: Key (masked) | Tenant | Plan | Seats used/total | Term | Status | Expires | ⋯
Row: EO-PRO-••••-4F2A │ DPS Group │ Enterprise │ 4,280 / 5,000 │ 3 yr │ ●Active │ 31 Mar 2028
Bulk: Extend · Export · Send renewal notice
```

**License detail**

```
┌ EO-ENT-9K2M-4F2A-8B1C          [●Active]   expires 31 Mar 2028 (612 days)  ┐
│ DPS Education Trust · Enterprise · 5,000 seats · issued 01 Apr 2025        │
│              [Reveal key] [Renew] [Add seats] [Transfer] [Revoke] [PDF]    │
├ Entitlements ─────────────────┬ Seat usage ───────────────────────────────┤
│ ☑ All modules                 │ ████████░░ 4,280 / 5,000 (86%)            │
│ ☑ AI assistant (5,000 credits)│ Staff 340 · Students 3,940                │
│ ☑ API access (unlimited)      │ Trend ▁▂▃▄▅▆ (+120 this month)            │
│ ☐ White-label mobile app      │ Projected full: 12 Feb 2027               │
├───────────────────────────────┴───────────────────────────────────────────┤
│ Activation history                                                        │
│ 01 Apr 2025  Activated   DPS Vasant (primary)      operator: Priya        │
│ 14 Jun 2025  Seats +500  PO-2025-118                                      │
│ 02 Jan 2026  Validated   host dpsvk.eduorbiq.com   (last 24 h: 1,204)     │
└───────────────────────────────────────────────────────────────────────────┘
```

The key is masked by default and revealing it requires step-up MFA and writes an audit row.

## M6.5 Navigation flow

```
/licenses ──┬ row → /licenses/[licenseId]
            ├ [+ Issue license] → wizard: tenant → plan/bespoke → term → seats → entitlements → review
            └ bulk → extend / notice / export

/licenses/[id]
   ├ Reveal key → step-up MFA → shown for 30 s, audited
   ├ Renew → new term + price → invoice (§M4) → new activation record
   ├ Add seats → quantity → proration (§M3) → invoice
   ├ Transfer → target tenant → confirm → both tenants' timelines updated
   ├ Revoke → reason + immediate/at-term → tenant enters lock lifecycle
   └ Seats tab → assigned users, release, over-allocation policy

/tenants/[id] → License card in the Subscription tab links here
```

## M6.6 Database tables

```sql
create table if not exists platform.licenses (
  id              uuid primary key default gen_random_uuid(),
  license_key     text not null unique,            -- 'EO-ENT-9K2M-4F2A-8B1C' (display form)
  key_hash        text not null,                   -- sha256 of the canonical key; lookups use this
  school_id       uuid references public.schools(id) on delete set null,
  group_id        uuid references platform.tenant_groups(id) on delete set null,
  plan_id         uuid references public.subscription_plans(id) on delete set null,
  kind            text not null default 'subscription'
                    check (kind in ('subscription','enterprise','perpetual','trial','internal','reseller')),
  status          text not null default 'issued'
                    check (status in ('issued','active','expiring','expired','suspended','revoked','transferred')),
  seats_total     integer,                         -- null = unlimited
  seats_used      integer not null default 0,
  seat_policy     text not null default 'soft'
                    check (seat_policy in ('soft','hard')),  -- soft = warn + overage bill; hard = block
  starts_on       date not null default current_date,
  expires_on      date,                            -- null = perpetual
  grace_days      smallint not null default 14,
  entitlements    jsonb not null default '{}'::jsonb,  -- { "features": [...], "limits": {...} }
  po_reference    text,
  contract_value  numeric(14,2),
  currency        char(3) not null default 'INR',
  issued_by       uuid references platform.operators(id) on delete set null,
  issued_at       timestamptz not null default now(),
  activated_at    timestamptz,
  revoked_at      timestamptz, revoke_reason text,
  transferred_to  uuid references platform.licenses(id) on delete set null,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_licenses_school on platform.licenses(school_id);
create index if not exists idx_licenses_status on platform.licenses(status, expires_on);
create index if not exists idx_licenses_expiring
  on platform.licenses(expires_on) where status in ('active','expiring');
create unique index if not exists idx_licenses_key_hash on platform.licenses(key_hash);

-- One row per user occupying a seat.
create table if not exists platform.license_seats (
  id          uuid primary key default gen_random_uuid(),
  license_id  uuid not null references platform.licenses(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  profile_id  uuid,                               -- public.profiles.id (soft ref across schemas)
  seat_kind   text not null default 'staff'
                check (seat_kind in ('staff','student','parent','api','device')),
  assigned_at timestamptz not null default now(),
  released_at timestamptz,
  released_reason text,
  unique (license_id, profile_id)
);
create index if not exists idx_license_seats_active
  on platform.license_seats(license_id) where released_at is null;

-- Every activation / validation event.
create table if not exists platform.license_activations (
  id           uuid primary key default gen_random_uuid(),
  license_id   uuid not null references platform.licenses(id) on delete cascade,
  school_id    uuid references public.schools(id) on delete set null,
  kind         text not null check (kind in ('activate','validate','deactivate','renew','transfer','revoke')),
  host         text,
  ip_address   inet,
  result       text not null default 'ok' check (result in ('ok','expired','revoked','seat_exceeded','invalid')),
  detail       jsonb not null default '{}'::jsonb,
  operator_id  uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_license_activations_license
  on platform.license_activations(license_id, created_at desc);

-- Which capability each license state permits (the feature-lock ladder).
create table if not exists platform.license_lock_policies (
  status      text primary key,     -- 'expired' | 'suspended' | 'revoked' | 'over_seat'
  can_read    boolean not null default true,
  can_write   boolean not null default false,
  can_export  boolean not null default true,
  can_login   boolean not null default true,
  banner_key  text,
  created_at  timestamptz not null default now()
);
-- Seeded: expired → read+export+login, no write · suspended → read+login only
--         revoked → login only (to see the notice) · over_seat(hard) → no new seat assignment
```

### Key format and verification

Display form `EO-<TIER>-XXXX-XXXX-XXXX` (Crockford base-32, ambiguity-free). The canonical form is
signed: the stored `key_hash` is `sha256(canonical)`, and the tenant app receives a short-lived
**license token** — a JWT signed by the platform containing `school_id`, `entitlements`,
`seats_total`, `expires_on` and `nbf/exp` of 24 hours. The tenant app verifies the JWT locally
(fast, no round trip, BR-2) and refreshes it daily; revocation therefore takes effect within 24
hours, or immediately if the tenant hits any online endpoint (which it does constantly).

**Never store or transmit the raw key in the tenant app** — the tenant holds only the daily token.

## M6.7 Relationships

```
public.schools        1──N platform.licenses            set null (history survives)
platform.tenant_groups1──N platform.licenses            set null
subscription_plans    1──N platform.licenses            set null
platform.licenses     1──N platform.license_seats       cascade
platform.licenses     1──N platform.license_activations cascade
platform.licenses     1──1 platform.licenses            transferred_to (chain)
platform.licenses     ──→ platform.invoices (§M4)       via po_reference / invoice line ref
```

A tenant may hold **at most one active license** at a time (partial unique index), but the
history chain via `transferred_to` preserves the lineage across renewals and transfers.

```sql
create unique index if not exists idx_licenses_one_active
  on platform.licenses(school_id) where status in ('active','expiring');
```

## M6.8 Indexes

Inline. Hot paths: `idx_licenses_key_hash` (activation lookup, unique), `idx_licenses_expiring`
(the daily expiry sweep, partial), `idx_license_seats_active` (seat count — and the seat counter
is maintained by trigger on `license_seats` rather than counted per request), and
`idx_license_activations_license` for the history tab. Seat counting by trigger is the difference
between a 2 ms and a 200 ms check on every user creation in a 5,000-seat tenant.

## M6.9 API design

```ts
listLicenses(filter, page): Promise<Paged<LicenseRow>>
getLicense(id): Promise<LicenseDetail>
issueLicense(input: IssueLicenseInput): ActionResult<{ id; key: string }>   // key shown once
revealLicenseKey(id, mfaToken): ActionResult<{ key: string }>               // audited, 30 s
regenerateKey(id, reason): ActionResult<{ key: string }>                    // invalidates the old
activateLicense(key, schoolId): ActionResult<LicenseToken>
renewLicense(id, { expiresOn, seats?, price? }): ActionResult<{ invoiceId? }>
addSeats(id, quantity, reason): ActionResult<{ invoiceId? }>
setSeatPolicy(id, policy): ActionResult<void>
transferLicense(id, toSchoolId, reason): ActionResult<{ newLicenseId }>
suspendLicense(id, reason) / reinstateLicense(id): ActionResult<void>
revokeLicense(id, { reason; immediate }): ActionResult<void>
listSeats(id, page): Promise<Paged<SeatRow>>
releaseSeat(seatId, reason): ActionResult<void>
licenseCertificatePdf(id): ActionResult<{ path }>
```

Tenant-facing (called by the tenant app, not the console):

```sql
platform.mint_license_token(p_school_id uuid) returns text   -- daily JWT
platform.validate_license(p_key_hash text, p_school_id uuid)
  returns table (valid boolean, status text, reason text, entitlements jsonb)
platform.assign_seat(p_school_id uuid, p_profile_id uuid, p_kind text) returns boolean
platform.release_seat(p_school_id uuid, p_profile_id uuid) returns void
```

`assign_seat()` is called by the tenant app's user-provisioning path and returns false (or raises,
for `hard` policy) when the seat cap is reached — this is where seat enforcement actually bites.

## M6.10 Validation rules

| Rule |
|---|
| Key format `EO-[A-Z]{3,4}(-[0-9A-HJKMNP-TV-Z]{4}){3}`; Crockford base-32 excludes I, L, O, U |
| `expires_on > starts_on`; perpetual licenses must be `kind='perpetual'` and have `expires_on` null |
| `seats_total` > current `seats_used` when reducing seats — reduction below usage is refused with the count |
| Only one active license per tenant (DB partial unique index) |
| Entitlements must reference known feature keys (§M7) — an unknown key is a validation error, not a silent no-op |
| Transfer target must be an active tenant with no active license |
| Revoke requires a reason ≥ 10 chars; `immediate` requires owner |
| Reveal / regenerate key requires MFA within 5 minutes |
| `contract_value` requires `po_reference` for `kind='enterprise'` |
| Grace days 0–90 |
| Renewal cannot shorten an already-paid term |

## M6.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View licenses (masked key) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Reveal key | ✓ | ✓ | ▲ MFA | — | — | — | — | — |
| Issue license | ✓ | ✓ | ✓ | — | — | — | ▲ ≤1 yr, ≤500 seats | — |
| Renew / extend | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| Add seats | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| Change seat policy | ✓ | ✓ | — | — | — | — | — | — |
| Transfer | ✓ | ✓ | — | — | ▲ approval | — | — | — |
| Suspend / reinstate | ✓ | ✓ | ✓ | — | — | — | — | — |
| Revoke | ✓ | — | — | — | — | — | — | — |
| Regenerate key | ✓ | ✓ | — | — | — | ✓ | — | — |
| Release a seat | ✓ | ✓ | — | — | ✓ | — | — | — |
| Download certificate | ✓ | ✓ | ✓ | — | ✓ | — | ✓ | ✓ |

## M6.12 Notifications

**Tenant:** license activated (with the certificate) · expiring in 60/30/14/7/1 days · entered
grace period (read-only date stated) · expired (what still works, what does not) · suspended /
reinstated · revoked (with the reason and a contact) · seats at 80% / 95% / 100% · seat request
blocked (hard policy) · seats added.

**Operators:** license issued (owner + billing) · expiring in 60 days without a renewal invoice
(sales + CSM) · seat usage at 90% (CSM — the expansion signal) · validation failures spiking for
one license (SRE — possible key sharing) · key revealed (owner, always) · key regenerated (owner)
· revocation executed (owner).

## M6.13 Automation rules

| Trigger | Action |
|---|---|
| Daily 00:30 | expiry sweep: `active` → `expiring` at 30 days; → `expired` past `expires_on + grace_days` |
| Status change | apply `license_lock_policies` to the tenant's effective entitlements immediately |
| Renewal invoice paid (§M4) | extend `expires_on`, status → `active`, new activation record |
| Seat assigned / released | trigger maintains `seats_used`; crossing 80/95/100% raises notifications |
| Validation with `result != 'ok'` | recorded; 10 failures in an hour alerts SRE |
| License token minted | daily per tenant, cached; revocation invalidates within 24 h |
| Transfer completed | source → `transferred`, target license created, both timelines updated |
| Tenant purged | license → `revoked` with reason `tenant_purged`; the record itself is retained |
| 90 days before a multi-year expiry | renewal opportunity created for sales |

## M6.14 Reports

License inventory with term, seats and value · expiring in 30/60/90 days · seat utilisation
distribution (under-used = churn risk; over-used = upsell) · activation and validation logs ·
revocation history with reasons · license revenue vs subscription revenue reconciliation ·
contract value by segment and region · time-to-renewal funnel.

## M6.15 Dashboard widgets

`kpi.active_licenses` `kpi.licensed_seats` `kpi.seat_utilisation` `kpi.expiring_30d`
`kpi.license_contract_value` · `chart.seat_growth` · `list.expiring_licenses`
`list.over_seat_tenants` `list.recent_activations`.

## M6.16 Edge cases

| Case | Handling |
|---|---|
| Key shared across two tenants | activation binds the key to one `school_id`; a second activation fails with `EO_LICENSE_BOUND` and alerts the owner |
| Tenant on both a subscription and a license | the license wins for entitlements; billing reconciles so the customer is not charged twice (an explicit `billing_mode` on the license) |
| Seats exceeded with `soft` policy | allowed, overage line added to the next invoice, admin warned |
| Seats exceeded with `hard` policy | new user creation blocked in the tenant app with a clear message and a "request more seats" action |
| A seat holder is deactivated in the tenant | seat released automatically after a 7-day hold (so a mistaken deactivation does not immediately free a seat that gets taken) |
| Clock skew / offline validation | the daily token has a 24-hour window and a 6-hour clock-skew tolerance; expiry never depends on the client's clock alone |
| License expires mid-exam-season | grace period is configurable per license precisely for this; the lock ladder never blocks reads |
| Perpetual license with support term | `expires_on` null but `entitlements.support_until` set; support expiry limits tickets, not the app |
| Key regenerated while tenants hold a valid token | old tokens expire within 24 h; an immediate revoke additionally bumps a `token_epoch` the tenant checks on any online call |
| Transfer during an active term | remaining term carries over; a fresh key is issued and the old one revoked in the same transaction |
| Reseller license covering N tenants | `group_id` set instead of `school_id`; seats pool across the group |

## M6.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_LICENSE_INVALID` | unknown key or hash mismatch | activation screen, generic (no oracle for key guessing) |
| `EO_LICENSE_BOUND` | key already activated elsewhere | contact-support message + owner alert |
| `EO_LICENSE_EXPIRED` | past term + grace | tenant sees the lock banner with the renewal contact |
| `EO_LICENSE_REVOKED` | revoked | login allowed, notice shown, reason if shareable |
| `EO_SEATS_EXCEEDED` | hard policy at cap | blocks with current/total and a request action |
| `EO_SEAT_REDUCTION_BLOCKED` | reducing below usage | names the count that must be released first |
| `EO_MFA_REQUIRED` | reveal/regenerate | step-up dialog |
| `EO_ENTITLEMENT_UNKNOWN` | bad feature key | validation error naming the key |

## M6.18 Acceptance criteria

- [ ] Issuing a license produces a key exactly once; the plaintext is never retrievable without MFA and an audit row.
- [ ] The tenant app validates entitlements from a locally-verified daily token with zero network calls on the request path.
- [ ] Revoking a license takes effect immediately on the next online call and within 24 hours regardless.
- [ ] Seat counting is exact under concurrent user creation (race-tested) and `hard` policy blocks the (N+1)th seat.
- [ ] Expiry follows the ladder: warn → grace → read-only → locked, with no abrupt loss of access and no data deletion.
- [ ] A license transferred between tenants preserves the remaining term and invalidates the old key atomically.
- [ ] Attempting to activate one key on two tenants fails and alerts.
- [ ] License and subscription revenue reconcile without double counting.
- [ ] The certificate PDF contains key (masked), term, seats and entitlements, and regenerates identically.

## M6.19 Future enhancements

Offline activation files for air-gapped deployments · hardware/device binding for kiosk installs ·
concurrent-user (floating) seats rather than named seats · usage-based license true-up at renewal
· reseller portal for partners to issue sub-licenses · automated PO ingestion · license
marketplace entitlements (third-party modules) · cryptographic key rotation with dual-key overlap.

## M6.20 Folder structure

```
src/app/(super)/licenses/
├── page.tsx  new/page.tsx
└── [licenseId]/ layout.tsx page.tsx seats/ activations/ entitlements/ audit/

src/features/platform/licenses/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listLicenses, getLicense, listSeats, activationHistory
├── actions.ts     issue, reveal (MFA), regenerate, renew, addSeats, transfer,
│                  suspend, revoke, releaseSeat
├── key.ts         key generation, canonicalisation, hashing, formatting
├── token.ts       daily license-token minting + verification contract
├── lock.ts        the feature-lock ladder
├── widgets.ts
└── components/
    ├── license-table.tsx license-header.tsx masked-key.tsx reveal-key-dialog.tsx
    ├── issue-license-wizard.tsx entitlement-editor.tsx seat-usage-meter.tsx
    ├── seat-table.tsx activation-timeline.tsx transfer-dialog.tsx revoke-dialog.tsx
    └── license-certificate-preview.tsx

src/lib/platform/licenses.ts        validate/assign/release helpers used by the tenant app
supabase/functions/platform-licenses/   expiry sweep, token minting, validation endpoint
supabase/migrations/0037_platform_licenses.sql
```

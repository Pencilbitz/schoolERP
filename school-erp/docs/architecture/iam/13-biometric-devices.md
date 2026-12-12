# M13 — Biometric & Device Mapping

> **Cut-line.** This module owns the **device registry, the identity mapping and the ingestion
> contract** — which physical readers exist, which employee each credential belongs to, how raw
> events arrive, and whether a device is healthy. Turning those events into attendance marks is
> Phase 4. The boundary is deliberate and load-bearing: an ERP that couples device polling to
> attendance calculation cannot change either without risking the other.
>
> | Built here | Deferred to Phase 4 |
> |---|---|
> | Device inventory, health, sync logs | Punch → attendance mark derivation |
> | Employee ↔ biometric/RFID/face credential mapping | Late/absent computation |
> | Raw event ingestion, dedup, replay | Attendance dashboards and registers |
> | Enrolment lifecycle, credential revocation | Regularisation workflow |

---

## 1. Business Objective

Make physical identity — a finger, a face, a card — a governed credential with the same lifecycle
rigour as a password: issued, mapped to exactly one person, revocable, auditable, and disposable.

**What exists:** nothing. There is no device table, no credential mapping, no ingestion path. M1
proposes `staff.biometric_id` and `staff.rfid_code` as columns; this module is what makes them mean
something.

**Why it belongs in an IAM phase rather than in Attendance:** a biometric template is a credential
that identifies a person to a system. It is subject to India's DPDP Act as sensitive personal data,
it must be revocable when someone leaves, and a mis-mapped card means one employee's presence is
recorded as another's. Those are identity concerns, not attendance concerns.

**Value:** physical credentials that can be audited and revoked, and a device fleet whose silence is
noticed.

---

## 2. Functional Requirements

**FR-1 Device inventory.** Serial, model, vendor, kind (`fingerprint · face · rfid · gps ·
mobile_geo · qr`), firmware, placement (org unit + a free-text location), purpose (`attendance ·
access_control · both`), IP/host, timezone, and status.

**FR-2 Credential mapping.** An employee may hold several credentials of different kinds; each
credential belongs to exactly one employee at a time, with an issue and revocation history.

**FR-3 Enrolment.** Enrol on a device, verify with a test punch, then activate — three states, so a
credential that was registered but never verified is visible rather than assumed working.

**FR-4 Template governance.** Biometric templates are stored on the device where possible, and where
a central copy is unavoidable it is encrypted, access-logged, never exported, and purged on
revocation. Consent is recorded per employee with a legal basis and a withdrawal path.

**FR-5 Ingestion.** Two directions, both supported: device **push** to a signed webhook, and platform
**pull** for devices that only expose a polling API. Events are deduplicated, buffered, and
replayable.

**FR-6 Idempotent raw events.** Every punch lands in an append-only table keyed so the same punch
arriving twice is one row. Phase 4 consumes this table and never talks to a device.

**FR-7 Health monitoring.** Last-seen, clock drift, buffer depth, firmware, error rate — with alerts
on silence, drift beyond tolerance, and repeated failures.

**FR-8 Clock discipline.** Device clocks drift. Drift is measured on every sync, corrected where the
device supports it, and recorded on the event so Phase 4 can compensate rather than mis-mark.

**FR-9 Offline tolerance.** Devices buffer during a network outage and flush on reconnect;
out-of-order and late-arriving events are accepted and stamped with both device time and receive
time.

**FR-10 Revocation.** Relieving, suspending or blocking an employee revokes every credential and
pushes the removal to devices, with confirmation and retry.

**FR-11 GPS and mobile.** Geofenced mobile check-in as a device kind, with accuracy thresholds, mock-
location detection and an explicit privacy notice — treated as a *lower-assurance* credential and
labelled as such.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | IT admin | to register a device with its location | punches are attributable to a gate | Device record with org unit and location |
| US-2 | HR officer | to enrol a fingerprint and verify it | enrolment that never worked is caught | Enrol → verify → active, with the middle state visible |
| US-3 | HR officer | to issue an RFID card | staff can badge in | Card mapped, uniqueness enforced |
| US-4 | IT admin | to reassign a lost card | a lost card is not an open door | Old mapping closed with reason, new one opened |
| US-5 | IT admin | to be alerted when a device goes quiet | a dead reader is not discovered at payroll | Alert after N minutes of silence |
| US-6 | IT admin | to see sync logs | I can diagnose a gap | Per-device log with counts, errors and drift |
| US-7 | HR manager | credentials revoked when someone leaves | ex-staff cannot enter | Revocation on relieving, pushed and confirmed |
| US-8 | DPO | biometric consent recorded | we comply with DPDP | Consent with basis, timestamp and withdrawal |
| US-9 | Teacher | to check in from my phone at school | field staff are covered | Geofenced check-in with accuracy floor |
| US-10 | Phase-4 engineer | a clean event stream | attendance is derivable | Append-only, deduplicated, replayable table |

---

## 4. UI/UX Wireframe Description

**Devices** (`/settings/devices`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Devices                                     [Sync all] [+ Device]         │
│ ┌────────┬────────┬────────┬────────┬────────┐                            │
│ │ Total  │ Online │ Offline│ Drift  │ Errors │                            │
│ │   14   │   12   │   2 ⚠  │  1 ⚠   │   0 ✓  │                            │
│ └────────┴────────┴────────┴────────┴────────┘                            │
├───────────────────────────────────────────────────────────────────────────┤
│ Device            Kind    Location          Last seen  Enrolled  Status   │
│ ● Main Gate 1     Finger  Main Campus/Gate  12 s ago      248    Online   │
│ ● Main Gate 2     Face    Main Campus/Gate  8 s ago       231    Online   │
│ ⚠ Staff Room      RFID    Academic Block    2 h ago       248    Offline  │
│                   ⚠ No events since 11:42 · buffer unknown                │
│ ⚠ North Gate      Finger  North Campus      40 s ago      64     Drift +94s│
│ ● Mobile check-in GPS     —                 live          38     Online   │
└───────────────────────────────────────────────────────────────────────────┘
```

Offline and drift rows carry their diagnosis inline. "Offline" without "since when" produces a phone
call every time.

**Device detail** — tabs: `Overview · Enrolled users · Sync log · Events · Settings`.
Overview shows a 24-hour event sparkline, clock drift trend, firmware and a Test connection button.

**Enrolment** (`/hr/employees/[id]/assets` → Biometric) — pick device → capture on the device →
"verify with one punch" → active. The verify step shows a live countdown and the received event when
it lands, so the operator sees proof rather than a success toast.

**Credential list per employee** — kind, identifier (masked for biometric), device(s), enrolled on,
verified on, status, with issue/revoke history.

**Consent panel** — what is stored, where, for how long, the legal basis, and a withdraw button that
actually revokes and purges.

---

## 5. Navigation Flow

```
/settings/devices
 ├── (index)             fleet
 ├── /[id]
 │    ├── (index)        overview + health
 │    ├── /users         enrolled credentials
 │    ├── /sync-log      sync history
 │    ├── /events        raw event stream
 │    └── /settings      device configuration
 ├── /events             fleet-wide raw events
 └── /health             health dashboard
/hr/employees/[id]/assets    enrolment and credentials (M1 tab)
/settings/devices/consent    biometric consent register
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Device fleet | `/settings/devices` | `devices.list` |
| S-2 | Device overview | `…/[id]` | `devices.detail` |
| S-3 | Enrolled users | `…/[id]/users` | `devices.detail.users` |
| S-4 | Sync log | `…/[id]/sync-log` | `devices.detail.sync` |
| S-5 | Raw events | `…/[id]/events` | `devices.events` |
| S-6 | Device settings | `…/[id]/settings` | `devices.edit` |
| S-7 | Health dashboard | `…/health` | `devices.health` |
| S-8 | Enrolment wizard | `/hr/employees/[id]/assets` | `employees.detail.assets` |
| S-9 | Credential revoke dialog | modal | `devices.revoke` |
| S-10 | Consent register | `…/consent` | `devices.consent` |

---

## 7. Database Tables

```sql
create table public.devices (
  id, school_id, code text not null, name text not null,
  kind text not null,                    -- fingerprint|face|rfid|gps|mobile_geo|qr
  vendor text, model text, serial_no text, firmware text,
  purpose text not null default 'attendance',  -- attendance|access_control|both
  org_unit_id uuid references iam.org_units(id),
  location_label text,
  ip_address inet, hostname text, port integer,
  timezone text not null default 'Asia/Kolkata',
  connection_mode text not null,         -- push|pull
  auth_secret_encrypted bytea,           -- Vault-encrypted webhook/pull secret
  poll_interval_seconds integer,
  direction text,                        -- in|out|both  (gate semantics)
  status text not null default 'active', -- active|inactive|maintenance|decommissioned
  last_seen_at timestamptz, last_sync_at timestamptz,
  clock_drift_seconds integer, drift_measured_at timestamptz,
  enrolled_count integer not null default 0,
  is_active boolean not null default true,
  installed_on date, decommissioned_on date,
  meta jsonb not null default '{}'::jsonb,
  unique (school_id, code)
);

create table public.staff_credentials (
  id, school_id, staff_id uuid not null references public.staff(id) on delete cascade,
  kind text not null,                    -- fingerprint|face|rfid|qr|mobile
  identifier text,                       -- card number / device user id; masked for biometric
  identifier_hash text not null,         -- uniqueness without storing the value
  template_location text not null default 'device',   -- device|central|none
  template_encrypted bytea,              -- only when template_location='central'
  finger_position smallint,              -- for multi-finger enrolment
  enrolled_on_device_id uuid references public.devices(id),
  status text not null default 'enrolled',   -- enrolled|verified|active|suspended|revoked
  enrolled_at, verified_at, activated_at, revoked_at, revoked_by, revoke_reason text,
  consent_id uuid,
  created_by, created_at
);

create table public.device_enrolments (      -- which credential is pushed to which device
  device_id uuid not null, credential_id uuid not null,
  device_user_id text,                       -- the device's own numbering
  pushed_at, confirmed_at, removed_at, last_error text,
  primary key (device_id, credential_id)
);

create table public.device_events (          -- append-only raw stream; Phase 4 consumes this
  id bigserial primary key,
  school_id uuid not null, device_id uuid not null,
  device_user_id text, credential_id uuid, staff_id uuid,
  event_type text not null,                  -- punch|door_open|denied|tamper|enrol|health
  direction text,                            -- in|out|unknown
  device_time timestamptz not null,          -- as reported by the device
  received_at timestamptz not null default now(),
  drift_seconds integer,                     -- device_time vs server at receipt
  verify_mode text,                          -- finger|face|card|pin|mobile
  score smallint,                            -- match confidence where reported
  latitude numeric(9,6), longitude numeric(9,6), accuracy_m smallint,  -- gps
  is_mock_location boolean,
  raw jsonb not null,
  dedupe_key text not null,
  processed_at timestamptz,                  -- set by Phase 4; this module never writes it
  unique (dedupe_key)
);

create table public.device_sync_logs (
  id, school_id, device_id, started_at, finished_at,
  direction text,                            -- pull|push|config_push
  events_received integer, events_accepted integer, events_duplicate integer,
  errors integer, error_detail text, drift_seconds integer
);

create table public.biometric_consents (
  id, school_id, staff_id uuid not null,
  purpose text not null, legal_basis text not null,
  storage_location text not null, retention_months integer,
  granted_at timestamptz, granted_ip inet,
  withdrawn_at timestamptz, withdrawn_reason text,
  document_id uuid                            -- signed consent form (M9)
);
```

---

## 8. Relationships

```
schools 1───* devices ───1 iam.org_units
staff   1───* staff_credentials ───* device_enrolments ───1 devices
devices 1───* device_events · device_sync_logs
staff_credentials 1───? biometric_consents
device_events ──consumed by──→ Phase 4 attendance (processed_at)
staff_credentials ←──revoked by── M1 lifecycle, M2 suspension, M8 blocks
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `devices_code_uq` | `unique (school_id, code)` | |
| `devices_health_idx` | `(school_id, last_seen_at) where is_active` | Health sweep and dashboard |
| `credentials_hash_uq` | `unique (school_id, kind, identifier_hash) where revoked_at is null` | One card, one person |
| `credentials_staff_idx` | `(staff_id) where revoked_at is null` | Employee's credentials |
| `device_events_dedupe_uq` | `unique (dedupe_key)` | **Idempotent ingestion** |
| `device_events_unprocessed_idx` | `(school_id, device_time) where processed_at is null` | Phase 4's queue |
| `device_events_staff_idx` | `(staff_id, device_time desc)` | Per-employee stream |
| `device_events_device_idx` | `(device_id, device_time desc)` | Device event tab |
| `sync_logs_device_idx` | `(device_id, started_at desc)` | Sync history |
| `enrolments_device_idx` | `(device_id) where removed_at is null` | Push reconciliation |

`device_events` is partitioned monthly. At 250 staff × 4 punches × 250 days it is a quarter of a
million rows a year per tenant, and it is append-only forever.

---

## 10. Constraints

- `devices.connection_mode='pull'` requires `ip_address`/`hostname` and `poll_interval_seconds`.
- `staff_credentials`: unique active `identifier_hash` per `(school_id, kind)` — one card cannot map to two people.
- Status transitions `enrolled → verified → active`, and any state → `suspended|revoked`; enforced by trigger.
- `template_location='central'` requires a non-null `template_encrypted` **and** a granted consent.
- A credential may not be `active` without a `verified_at` — FR-3's whole point.
- `device_events` is append-only: no update except `processed_at` (granted only to the Phase 4 role), no delete.
- `dedupe_key` is `sha256(device_id || device_user_id || device_time || event_type)`; uniqueness makes replay safe.
- `biometric_consents`: withdrawal sets `withdrawn_at` and cascades to revoke every credential with `template_location='central'`.
- Deleting a device with events is refused; decommission instead.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET/POST/PATCH` | `/api/v1/devices` | Inventory |
| `POST` | `/api/v1/devices/{id}/test` | Connectivity + drift measurement |
| `POST` | `/api/v1/devices/{id}/sync` | Trigger a pull |
| `GET` | `/api/v1/devices/{id}/sync-log` · `/events` | |
| `GET` | `/api/v1/devices/health` | Fleet health |
| `POST` | `/api/v1/devices/{id}/push-enrolments` | Reconcile credentials to the device |
| **`POST`** | **`/api/v1/ingest/devices/{code}/events`** | **Webhook.** HMAC-signed, idempotent, ≤ 500 events/batch |
| `GET/POST` | `/api/v1/staff/{id}/credentials` | Enrol |
| `POST` | `/api/v1/credentials/{id}/verify` · `/revoke` · `/suspend` | |
| `GET/POST` | `/api/v1/staff/{id}/consent` | Grant / withdraw |
| `POST` | `/api/v1/mobile/check-in` | GPS check-in `{lat, lng, accuracy, mock}` |

The ingest endpoint is the contract that matters. It authenticates by HMAC over the body with a
per-device secret, replies `202` with per-event accepted/duplicate counts, and **never** blocks on
downstream processing.

---

## 12. Server Actions

```
features/devices/actions.ts
  createDevice · updateDevice · decommissionDevice
  testDevice · syncDevice · pushEnrolments
  enrolCredential · verifyCredential · activateCredential
  suspendCredential · revokeCredential · reassignCredential
  grantConsent · withdrawConsent
  replayEvents(input)          // re-emit a device's window for reprocessing
```

`revokeCredential` writes the revocation, enqueues removal on every device holding it, and — for
central templates — purges the template in the same transaction. Purge-on-revoke is not a cleanup
job; it is the promise made in the consent notice.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| device `code` | 2–20, unique per tenant |
| `ip_address` | private ranges warned when `connection_mode='push'` (a device that cannot be reached is fine; one that cannot reach us is not) |
| `poll_interval_seconds` | 30–3600 |
| RFID `identifier` | 4–32 hex/alphanumeric; unique active per tenant |
| finger position | 1–10 |
| consent | required before central template storage; legal basis from an enumerated list |
| GPS check-in | accuracy ≤ 100 m; inside a geofence of the assigned unit; `is_mock_location` rejects |
| webhook batch | ≤ 500 events; `device_time` within ±48 h of receipt, else quarantined |
| HMAC | required; timestamp within 5 minutes; replay window enforced |

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | HR Manager | HOD | Employee | DPO |
|---|---|---|---|---|---|---|---|
| `devices.list` | ✓ | ✓ | ✓ | ✓ | ▲ own unit | — | ✓ view |
| `devices.edit` | ✓ | ▲ | ✓ | — | — | — | — |
| `devices.sync` | ✓ | ▲ | ✓ | ▲ | — | — | — |
| `devices.detail.users` | ✓ | ✓ | ✓ | ✓ | ▲ | ✓ own | ✓ view |
| `devices.events` | ✓ | ✓ | ✓ | ✓ | ▲ unit | ✓ own | ✓ view |
| `devices.enrol` | ✓ | ▲ | ✓ | ✓ | — | — | — |
| `devices.revoke` | ✓ | ▲ | ✓ | ✓ | — | — | ▲ |
| `devices.consent` | ✓ | ▲ | — | ✓ | — | ✓ own | ✓ |
| `devices.health` | ✓ | ✓ | ✓ | ▲ | — | — | — |

Employees can always see their own credentials and their own event stream. Being unable to see when
your own finger opened a door is not a defensible position under a data-protection regime.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `device.offline` | IT admin, HR | in-app, email after N minutes |
| `device.recovered` | IT admin | in-app |
| `device.clock_drift` | IT admin | in-app, email beyond tolerance |
| `device.tamper` | IT admin, security | in-app, email, push — immediate |
| `device.sync_failed` | IT admin | in-app after 3 consecutive failures |
| `device.decommissioned` | IT admin, HR | in-app |
| `credential.enrolled` / `.verified` | employee, HR | in-app |
| `credential.revoked` | employee, HR, security | in-app, email |
| `credential.duplicate_detected` | HR, security | in-app, email |
| `consent.withdrawn` | DPO, HR | in-app, email |
| `mobile.mock_location_detected` | security, HR | in-app |
| `events.quarantined` | IT admin | in-app with counts |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Health sweep | every minute | `last_seen_at` older than the device's threshold → offline + alert |
| Drift measurement | every sync | Compare device clock to server; record; correct where supported; alert beyond tolerance |
| Pull loop | per `poll_interval_seconds` | Fetch new events; dedupe; log the sync |
| Enrolment reconciliation | hourly | Compare device roster to `device_enrolments`; push adds and removes; report drift |
| Revocation push | on revoke | Enqueue removal on every device; retry with backoff; alert on failure |
| Employee relieved / suspended / blocked | M1, M2, M8 | Revoke every credential; push removal |
| Consent withdrawn | on withdrawal | Revoke central-template credentials; purge templates; confirm to the DPO |
| Duplicate detection | on enrol | Same `identifier_hash` active elsewhere → refuse and alert |
| Quarantine | on ingest | Events outside the ±48 h window held for review rather than dropped |
| Event retention | monthly | Partitions older than 3 years archived; never deleted while an audit is open |
| Buffer flush handling | on reconnect | Accept out-of-order events; stamp `received_at`; Phase 4 sorts by `device_time` |

---

## 17. Reports

Device inventory with placement and status · Device uptime and availability by month · Sync success
rate and error breakdown · Clock-drift history · Events per device per day (the gap-detection
report) · Enrolment coverage — staff with no credential, by unit · Credential inventory by kind ·
Revoked credentials with reasons · Duplicate-identifier incidents · Consent register and withdrawal
log · Quarantined events · Mobile check-ins with accuracy and geofence outcomes · Access events at
`access_control` devices (who opened which door, when).

---

## 18. Dashboard Widgets

`devices_online` (KPI, x of y) · `devices_offline` (alert list) · `clock_drift_outliers` (list) ·
`events_today` (sparkline per device) · `sync_failures_24h` (KPI) · `staff_without_credential`
(KPI + drill-through) · `enrolment_coverage` (gauge) · `quarantined_events` (KPI) ·
`tamper_alerts` (alert card) · `mobile_checkins_today` (KPI).

---

## 19. Audit Logs

Devices, credentials, enrolments, consents and revocations are audited via `withAudit()`.

`device_events` is **not** audited — it *is* the record, append-only and immutable. Auditing it would
double the largest table in the module for no gain. What is audited is anything that *changes the
meaning* of the stream: a device's timezone, its org unit, a credential remapping, a replay.

Central biometric templates are never written to any log, exported, or included in any report — only
their existence, hash and access events.

---

## 20. Activity Timeline

Per device: installed → synced → offline → recovered → firmware updated → drift corrected →
decommissioned. Per credential: enrolled → verified → activated → pushed to devices → suspended →
revoked → purged. Per employee, credential events merge into the M1 assets timeline.

---

## 21. Edge Cases

1. **Same card presented to two employees** — refused at enrolment by the unique active hash, both named to HR.
2. **Device clock hours wrong** — drift recorded per event; Phase 4 compensates using `drift_seconds`; beyond ±48 h events are quarantined rather than trusted.
3. **Device buffers 6 hours offline then floods** — accepted in batches, deduped, ordered by `device_time`; ingest never rejects for lateness inside the window.
4. **Duplicate webhook delivery** — `dedupe_key` unique index makes it a no-op returning "duplicate".
5. **Event for an unknown `device_user_id`** — stored with `staff_id` null and flagged; it is evidence of an enrolment drift, not garbage to discard.
6. **Employee relieved but card still on the device** — revocation push retries; until confirmed, the device is flagged as holding a stale credential and the report shows it.
7. **Device replaced with the same code** — new serial detected; the operator must confirm the swap, which resets enrolments and forces a re-push.
8. **Firmware upgrade changing template format** — templates stored on-device are unaffected; central ones are marked as needing re-enrolment rather than silently failing.
9. **Consent withdrawn while the employee is active** — credentials revoked; the employee falls back to card or manual attendance, and HR is told to arrange it.
10. **GPS check-in from a spoofed location** — `is_mock_location` rejects and raises a security signal (M8).
11. **GPS accuracy 500 m in a basement** — rejected with the accuracy shown, and a suggestion to use a reader instead.
12. **Two campuses, one timezone field wrong** — drift and event times diverge visibly; the device detail shows both device-local and tenant-local time side by side.
13. **Network appliance rewriting the webhook body** — HMAC fails; the event is rejected and the failure is alerted rather than silently accepted.
14. **Replay requested for a corrected window** — `replayEvents` re-emits with a new `dedupe_key` namespace so Phase 4 can reprocess without violating idempotency.
15. **Tamper switch triggered at 02:00** — immediate push and email to security; the event is retained regardless of retention policy.
16. **Device decommissioned with unprocessed events** — events remain and stay consumable; the device row is retained.
17. **Tenant with no devices** — every screen renders an empty state explaining manual attendance; nothing errors.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Bad HMAC | 401 | Generic; the failure is alerted internally with detail |
| Stale timestamp | 401 | "Request timestamp outside the accepted window." |
| Duplicate event | 202 | Counted as duplicate, not an error |
| Event outside ±48 h | 202 | Accepted into quarantine with a reason |
| Unknown device code | 404 | Generic — an ingest endpoint must not confirm which codes exist |
| Batch too large | 413 | "Send at most 500 events per request." |
| Duplicate credential | 409 | "Card 0A3F21 is assigned to Neha Iyer." |
| Activate without verify | 409 | "Verify this credential with a test punch first." |
| Central template without consent | 403 | "Consent has not been recorded for central storage." |
| Device unreachable on test | 502 | Names the failure (timeout, refused, auth) |
| Mock location | 422 | "Location could not be verified." |

---

## 23. Acceptance Criteria

- [ ] Ingest is idempotent: the same batch posted 10 times produces one row per event.
- [ ] HMAC verification rejects a tampered body and a replayed timestamp.
- [ ] One card cannot map to two active employees, enforced in SQL.
- [ ] A credential cannot become `active` without verification.
- [ ] Revoking an employee (relieve, suspend, block) revokes every credential and enqueues device removal, verified for all three triggers.
- [ ] Consent withdrawal purges central templates in the same transaction as revocation.
- [ ] Central templates never appear in any export, report or log — verified by scanning generated artefacts.
- [ ] Clock drift is recorded per event and surfaced per device.
- [ ] A 6-hour offline buffer flush of 4,000 events is ingested, deduped and ordered correctly.
- [ ] Out-of-order events are accepted; `device_time` ordering is preserved for consumers.
- [ ] Offline detection alerts within the configured threshold.
- [ ] Enrolment reconciliation detects a credential present on a device but absent locally, and vice versa.
- [ ] `device_events` cannot be updated (except `processed_at`) or deleted by any role.
- [ ] Ingest sustains 50 events/second per tenant with p95 < 100 ms.
- [ ] **No attendance derivation ships here** — the cut-line holds.

---

## 24. Future Enhancements

Liveness detection and anti-spoofing metrics surfaced per event · multi-modal fusion (face + card)
for high-security doors · visitor and contractor credentials with expiry · student credentials for
library and canteen · door-access rules by shift and role (the `access_control` purpose fully
realised) · BLE beacon proximity check-in · vendor SDK adapters (ZKTeco, eSSL, Matrix, Hikvision) as
pluggable drivers rather than bespoke integrations · template migration between devices · edge
buffering appliance for sites with poor connectivity · privacy-preserving template hashing.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/devices/
│   ├── page.tsx  devices-table.tsx
│   ├── [id]/
│   │   ├── layout.tsx  page.tsx  health-panel.tsx
│   │   ├── users/page.tsx  sync-log/page.tsx  events/page.tsx  settings/page.tsx
│   ├── health/page.tsx
│   ├── events/page.tsx          fleet-wide stream
│   └── consent/page.tsx
├── app/api/v1/ingest/devices/[code]/events/route.ts    webhook (edge runtime)
├── features/devices/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── ingest.ts        HMAC, dedupe, quarantine
│   ├── drivers/         vendor adapters behind one interface
│   ├── health.ts        offline/drift detection
│   ├── enrolment.ts     reconciliation and push
│   └── components/
└── supabase/functions/device-poller/      pull-mode devices + health sweep
```

The ingest route is the only API route in this phase written as a raw Route Handler rather than a
Server Action: it is machine-to-machine, HMAC-authenticated, and must not carry a session.

---

## 26. Supabase RLS Policies

```sql
create policy devices_select on public.devices
for select to authenticated
using (school_id = (select public.current_school_id()) and (select iam.can('devices.list')));

create policy device_events_select on public.device_events
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and (
    staff_id = (select public.my_staff_id())
    or (select iam.can('devices.events'))
  )
);

-- Append-only for everyone; only the ingest function inserts.
revoke insert, update, delete on public.device_events from authenticated, anon;
create trigger device_events_immutable before update or delete on public.device_events
  for each row execute function public.raise_immutable_except_processed();
```

`staff_credentials.template_encrypted` is revoked from `authenticated` at the **column** level; only
`iam.get_template()` (definer, consent-checked, access-logged) can read it. The ingest endpoint runs
with a service role scoped to inserting into `device_events` and nothing else — a compromised device
secret must not become a database.

---

## 27. Performance Optimizations

Ingest writes only to `device_events` with an `on conflict do nothing` on `dedupe_key` — one indexed
insert, no reads, no joins, so a flood of buffered events costs almost nothing · the endpoint runs on
the edge runtime and returns `202` before any processing · monthly partitions keep the hot partition
small and make archival a detach · Phase 4 consumes via the partial index on `processed_at is null`,
so the queue never scans history · health sweep is one indexed query over `last_seen_at` · sync logs
are summaries, not per-event rows · fleet dashboard aggregates are materialised every minute rather
than computed per view · enrolment reconciliation diffs sets rather than iterating.

---

## 28. Mobile App API Requirements

`POST /api/v1/mobile/check-in` with `{lat, lng, accuracy_m, is_mock, device_id}` — server-side
geofence evaluation against the employee's assigned unit; the client never decides whether it is
inside. Rejections state the reason and the measured distance.

Location is requested **only at the moment of check-in**, never in the background, and the app must
show a plain-language notice of what is recorded — this is a DPDP obligation and a trust one.
Check-ins are queued offline with an idempotency key and the *capture* timestamp preserved, so a
late upload is still an on-time check-in.

`GET /api/v1/me/credentials` lists the caller's own credentials and their status. `GET /me/events`
returns their own punch history — the transparency that makes biometric collection defensible.

QR-based check-in (a rotating code displayed at the gate) is supported as a lower-cost device kind
for small schools, with the rotation window short enough that a photographed code is useless.

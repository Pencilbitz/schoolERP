# 05 — Global Settings

## 5.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every school-specific behaviour is configurable without a deploy. |
| BR-2 | Settings resolve in a fixed order: **branch → campus → school → plan → platform default**. A value set nowhere still has a safe default. |
| BR-3 | A settings read must cost nothing on a hot path — one cached fetch per request, not one per consumer. |
| BR-4 | Changes are audited with before/after and take effect immediately (no restart, no cache-bust ritual). |
| BR-5 | Secrets are never rendered, logged, exported or returned to a non-admin. |
| BR-6 | Feature toggles gate the sidebar, routes, actions and API in one place. |
| BR-7 | Settings screens are searchable — 30+ screens is unnavigable without one. |

## 5.2 Storage model (ADR-07)

| Kind | Store | Why |
|---|---|---|
| Hot, constrained, queried | typed columns in `school_settings` ✅ | check constraints, defaults, index-able |
| Long tail per domain | `setting_values` (key/value JSONB) ➕ | new setting = a row, not a migration |
| Secrets | `school_integrations.secrets` ✅ + Vault ➕ | admin-only RLS + encryption |
| Structural masters | own tables (`classes`, `fee_types`, `holidays`, `periods` …) ✅ | they have relations |
| Plan-level | `subscription_plans.modules` ✅ | ceiling the tenant cannot exceed |

```sql
create table if not exists public.setting_values (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  scope_kind text not null default 'school'
               check (scope_kind in ('school','campus','branch')),
  scope_id   uuid,                                   -- null for scope_kind='school'
  domain     text not null,                          -- 'attendance' | 'fees' | 'exam' | …
  key        text not null,                          -- 'late_mark_after_minutes'
  value      jsonb not null,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists idx_setting_values_unique
  on public.setting_values (school_id, domain, key, scope_kind, coalesce(scope_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists idx_setting_values_lookup
  on public.setting_values (school_id, domain);
```

Resolution in SQL (used by triggers and RPCs) and in TypeScript (used by the app):

```sql
create or replace function public.setting(p_domain text, p_key text, p_default jsonb default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(
    (select value from public.setting_values
      where school_id = public.current_school_id()
        and domain = p_domain and key = p_key
      order by case scope_kind when 'branch' then 1 when 'campus' then 2 else 3 end
      limit 1),
    p_default)
$$;
```

```ts
// src/lib/settings.ts — one fetch per request, typed and defaulted.
export const getSettings = cache(async (): Promise<ResolvedSettings> => { … });
export function setting<K extends SettingKey>(s: ResolvedSettings, key: K): SettingValue<K>;
```

`SETTINGS_REGISTRY` is a single TypeScript object declaring every key: domain, type, default,
Zod schema, label, help text, permission, and whether it is a secret. **The settings UI is
generated from the registry** — adding a setting means adding one registry entry and one
optional migration default, not building a form.

## 5.3 The 24 domains

| Domain | Key settings | Storage | State |
|---|---|---|---|
| **General** | school name, code, board, affiliation no, address, phone, email, website, principal name | `schools` | ✅ |
| **School profile** | logo, seal, signature images, motto, established year | `schools` + `branding` | ✅ |
| **Academic** | session start month ✅, term structure, class naming, roll-number policy, promotion rules, grading system | `school_settings` + `terms` ✅ | ✅ |
| **Attendance** | mode (daily/period/biometric), cut-off time, late threshold, half-day rule, auto-absent, SMS on absent, min % for exam eligibility | `setting_values` | ➕ |
| **Fees** | receipt prefix & numbering, due day, fine rule (flat/slab/daily), part-payment allowed, concession approval required, carry-forward | `fee_settings` ✅ + `setting_values` | 🟡 |
| **Exam** | grading scale, pass mark, weightage, result publish policy, re-eval window, report-card template | `setting_values` + Phase 6 tables | ➕ |
| **Transport** | fee mode (distance/slab/flat), GPS provider, stop radius, trip windows, SMS on board/alight | `setting_values` | ➕ |
| **Library** | loan period, max books per member class, fine per day, reservation window, barcode format | `setting_values` | ➕ |
| **Inventory** | valuation method, low-stock threshold, issue approval, canteen wallet limits | `setting_values` | ➕ |
| **Communication** | default channel per event, quiet hours, sender name, opt-out honouring, per-event recipients | `setting_values` + §09 | ➕ |
| **Email** | provider, SMTP host/port/user/pass/TLS, from name/address, reply-to, footer | `school_integrations` ✅ | ✅ |
| **SMS** | provider, sender ID, DLT template IDs (India), API key, unicode, credits alert | `school_integrations` ✅ | ✅ |
| **Notification** | per-event channel matrix, digest frequency, in-app retention | `setting_values` | ➕ |
| **Security** | password policy, MFA required roles, session timeouts, IP allow-list, OAuth domains | `auth_policies` ➕ (§03) | ➕ |
| **Backup** | schedule, retention days, include files, notify on completion | `setting_values` + `tenant_backups` ➕ | ➕ |
| **Branding** | primary/accent colour, radius, mode, favicon, login banner, report header/footer, email header | `school_settings.theme`/`.branding` ✅ | ✅ |
| **Theme** | light/dark/system default, density (comfortable/compact), sidebar collapsed default | `school_settings.theme` ✅ | ✅ |
| **Localisation** | timezone ✅, locale ✅, date format ✅, currency + symbol ✅, week start ✅, number grouping (lakh/million), academic date format, RTL | `school_settings` ✅ | ✅ |
| **Holiday** | holiday calendar with types, per-campus overrides | `holidays` ✅ | ✅ |
| **Working hours** | working days ✅, periods ✅, shift timings, half-day Saturdays, break slots | `working_days` ✅, `periods` ✅ | ✅ |
| **Payment gateway** | provider, key id/secret, webhook secret, capture mode, convenience fee, refund policy | `school_integrations` ✅ | ✅ |
| **Storage** | provider, quota ✅, max upload size, allowed MIME types, retention | `school_settings` ✅ + `setting_values` | 🟡 |
| **Mobile app** | app name, icon, splash, force-update version, feature visibility, deep-link scheme | `setting_values` | ➕ |
| **AI** | provider + key, enabled features (report-card remarks, timetable suggestion, fee-default prediction, chat assistant), token budget, data-sharing consent | `school_integrations` + `setting_values` | ➕ |

## 5.4 API design

```ts
getSettings()                                       // cached per request, resolved + typed
updateSettings(domain, patch)      : ActionResult<void>   // partial, validated by registry
resetSetting(domain, key)          : ActionResult<void>   // fall back to the inherited value
testIntegration(kind)              : ActionResult<{ ok; message; latencyMs }>
setFeatureToggle(key, enabled)     : ActionResult<void>   // refused if the plan forbids it
exportSettings()                   : ActionResult<Blob>   // JSON, secrets redacted
importSettings(file)               : ActionResult<{ applied; skipped }>   // dry-run first
```

`testIntegration` is what makes credentials trustworthy: SMTP sends to the admin, SMS sends one
message, the gateway performs a ₹1 authorise-and-void, and the result updates
`school_integrations.is_verified`/`verified_at` ✅.

## 5.5 Feature toggles

```ts
// src/lib/features.ts
const effective = intersect(plan.modules, schoolSettings.features);
export function isFeatureEnabled(key: FeatureKey): boolean;   // server
export function useFeature(key: FeatureKey): boolean;         // client, from the session mirror
```

Consumed by: sidebar filtering (`navigation.ts` gains `feature?: FeatureKey`), route guards
(`requirePage` also checks the feature), server actions (`guardedAction` short-circuits with
`EO_FEATURE_DISABLED`), and the API layer. **A disabled module's data is retained, not deleted** —
re-enabling restores the module intact.

## 5.6 UI layout

`/settings` ✅ is a **grouped launcher** (`menu-grid.tsx` ✅) with a search box that filters
across every setting key, not just screen titles ("late mark" jumps to Attendance). Each screen
follows one shell:

```
Page header ─ title, description, "Learn more" link
Tabs (if the domain has facets)
┌ Form (max-w-3xl) ────────────────┬ Preview / Help panel ─────────┐
│ grouped Card sections            │ live preview (branding,       │
│ inline validation                │ localisation) or contextual   │
│ inherited-value hints            │ help + related settings       │
└──────────────────────────────────┴───────────────────────────────┘
Sticky footer: [Reset to default] ····· [Discard] [Save changes]
```

Rules: no auto-save on settings (an accidental keystroke must not change fee policy); a dirty
form blocks navigation; every field shows its inherited source when unset ("Inherited from
school: 15 minutes"); destructive settings (numbering reset, data retention) sit in a red
"Danger zone" card with typed confirmation.

## 5.7 Component breakdown

`SettingsLauncher` ✅ · `SettingsSearch` ➕ · `SettingsShell` · `SettingSection` ·
`SettingField` (registry-driven) · `InheritedHint` · `SecretField` (masked, reveal-on-reauth,
copy-never) · `IntegrationTestButton` · `FeatureToggleList` · `LivePreviewPane` ·
`DangerZoneCard` · `UnsavedChangesGuard` · `SettingsDiffDialog` · `ImportSettingsWizard`.

## 5.8 Validation

Registry-driven: every key carries a Zod schema, so client, server action and import path share
one validator. Cross-field rules live in the domain's schema — e.g. attendance cut-off must be
inside working hours; fee due day ≤ 28; fine slabs must be contiguous and ascending; session
start month must not orphan an open session; storage quota cannot be set below current usage.

## 5.9 Permissions

Read: any role with `settings` view (plus the domain's own page key where one exists).
Write: `settings` edit. Secrets: `integrations` edit **and** `is_school_admin()` (RLS ✅).
Security policy: `settings` edit + admin. Subscription: `subscription` edit + admin.
Plan-level toggles: super admin only.

## 5.10 Notifications & audit

Every settings change writes `audit_logs` with `entity_type='school_settings'` (or the domain)
and a key-level diff; secret values are recorded as `***`. Admins are notified in-app for:
security policy changes, integration credential changes, feature toggle changes, and quota
changes. Integration test failures notify admins so a broken SMTP is discovered before a
parent complains.

## 5.11 Automation

`seed_tenant_settings()` ✅ on tenant creation · `touch_updated_at` ✅ · nightly integration
health check (test SMTP/SMS silently, flag failures) · SMS/email credit-low alerts · settings
snapshot into `tenant_backups` nightly so a bad change is recoverable · registry drift check in
CI (every registry key has a default; every stored key exists in the registry).

## 5.12 Edge cases & error handling

| Case | Handling |
|---|---|
| Setting exists in DB but not in the registry (rolled-back deploy) | ignored at read time, reported by the drift check |
| Two admins editing the same screen | optimistic concurrency on `updated_at`; the loser sees a diff and chooses |
| Timezone changed mid-day | scheduled jobs re-computed on next tick; already-sent messages unaffected; a warning explains the impact before saving |
| Currency changed after transactions exist | blocked; requires a vendor-assisted migration |
| Fee receipt prefix changed mid-year | allowed, but the numbering series continues (never resets silently); a confirmation explains |
| Feature disabled while a user is on its page | next request redirects with `EO_FEATURE_DISABLED` |
| Plan downgrade removes a module that is toggled on | toggle forced off, data retained, admin notified |
| Import file from another tenant | secrets stripped, tenant-specific IDs rejected, dry-run diff shown before apply |

## 5.13 Acceptance criteria

- [ ] `getSettings()` issues at most one query per request regardless of how many components read settings.
- [ ] Every registry key has a default, a Zod schema and a label; CI fails otherwise.
- [ ] A branch-level override wins over campus, which wins over school, which wins over the default — proven by test.
- [ ] Secrets never appear in an API response, an export, a log line or an audit diff.
- [ ] Disabling a module hides it from the sidebar, blocks its routes and refuses its actions within one request.
- [ ] Changing timezone/locale/currency changes rendering everywhere, including PDF exports and scheduled messages.
- [ ] Every settings screen is reachable from the launcher's search by a *field* name, not just a screen name.

## 5.14 Future enhancements

Settings versioning with one-click rollback · per-role setting visibility · scheduled setting
changes ("switch to next session's fee policy on 1 April") · a tenant-level "policy pack"
marketplace (CBSE/ICSE/IB presets) · config-as-code export for multi-school groups.

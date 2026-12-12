# M7 — Feature Management (Flags, Rollout & Entitlements)

## M7.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Any module or capability can be turned on or off for the whole platform, a plan, a cohort, or a single tenant — without a deploy. |
| BR-2 | Three orthogonal concepts must not be confused: **entitlement** (has the customer bought it?), **release state** (is it finished?), and **operational kill switch** (is it safe to run right now?). A capability is available only when all three say yes. |
| BR-3 | Flag evaluation is fast and safe: cached, defaulting to *off* on any error, never a request-path dependency on a remote service. |
| BR-4 | Beta and experimental features are opt-in per tenant with an explicit acknowledgement, and are visibly labelled in the tenant UI. |
| BR-5 | A rollout is progressive and reversible: 1% → 10% → 50% → 100%, with an instant kill switch. |
| BR-6 | Hidden/internal features exist for vendor use and never appear to tenants. |
| BR-7 | Every flag change is audited, and the evaluation history explains *why* a tenant saw a feature. |

## M7.2 The three-layer model

```
availability(feature, tenant) =
      entitled(feature, tenant)         ← plan_features (§M3) + license entitlements (§M6) + per-tenant grant
  AND released(feature, tenant)         ← flag state + targeting rules + rollout percentage
  AND enabled_operationally(feature)    ← global kill switch (SRE)
  AND enabled_by_school(feature)        ← the tenant's own toggle (school_settings.features ✅)
```

This resolves the ambiguity in most flag systems. Concretely:

* A school on Starter has not **bought** Transport → not entitled, invisible, upsell shown.
* A school on Pro has bought LMS but it is in **beta** → visible only if they opted in.
* LMS is causing errors → SRE flips the **kill switch** → nobody gets it, entitlement untouched,
  no billing implication.
* A Pro school simply does not use Library → they toggle it **off** themselves ✅ (existing
  `school_settings.features` column), and it stops cluttering their sidebar.

Only the vendor controls layers 1–3; the school controls layer 4.

## M7.3 Functional requirements

Flag registry (key, name, description, type, owner, default) · per-flag targeting rules (plan,
region, tenant list, tenant size, created-after, tag) · percentage rollout with a stable hash ·
kill switch · dependencies between flags · scheduled enable/disable · per-tenant override with
reason and expiry · beta programme enrolment · evaluation explainer ("why does tenant X see Y?")
· flag lifecycle (draft → beta → GA → deprecated → removed) · stale-flag report · bulk apply
across a cohort · impact preview (how many tenants/users would change).

## M7.4 User stories

| As a | I want | So that |
|---|---|---|
| Product manager | to release LMS to 10% of Pro tenants | I validate at small scale before a full launch |
| SRE | one kill switch for a misbehaving module | I stop an incident in seconds without a deploy |
| Support L2 | to enable a beta for a specific school that asked for it | I serve a customer without a release |
| Sales | to demo a premium feature on a trial tenant for 14 days | prospects see the value, and it expires by itself |
| Engineer | flag evaluation to default off and never throw | a flag-service problem cannot take the app down |
| Compliance | to know exactly who had which feature on a given date | disputes about capability are resolvable |
| Owner | a report of flags stale for 90 days | the codebase does not accumulate dead branches |

## M7.5 UI wireframe description

**Flags list**

```
Stat strip: 84 flags · 12 beta · 5 experimental · 3 killed · 9 stale (>90d at 100%)
Filters: [State ▾] [Type ▾] [Owner ▾] [Lifecycle ▾] [Stale ▾]
Columns: Flag | Type | Lifecycle | Rollout | Tenants on | Kill | Owner | Last changed | ⋯
Row: lms.online_classes │ Module │ Beta │ ███░░ 34% │ 268 │ ○ │ Ravi │ 2 days ago
Row: fees.upi_autopay   │ Feature│ GA   │ █████100% │ 1,284│ ○ │ Priya│ 41 days ago
Row: ai.remarks         │ Premium│ Beta │ ██░░░ 12% │ 96   │ ⏻ KILLED │ Anita │ 1 h ago
```

**Flag detail** — tabs: *Overview* (description, owner, lifecycle, dependencies, code references)
· *Targeting* (rule builder) · *Rollout* (percentage slider with an impact preview) ·
*Tenants* (who has it and why) · *Schedule* · *Audit*.

**Rule builder**

```
Serve ON when ALL of:
  [Plan        ] [is one of ▾] [Pro, Enterprise]              ✕
  [Tenant size ] [≥          ] [500 students]                 ✕
  [Region      ] [is         ] [IN]                           ✕
  [+ Add condition]
Then roll out to [██████░░░░ 60%] of matching tenants   (stable hash on school_id)
Always ON for:  [DPS Vasant ✕] [Sunrise Public ✕]  [+ tenant]
Always OFF for: [Demo Tenant ✕]
─────────────────────────────────────────────────────────────
Impact preview: 412 tenants would gain this · 0 would lose it · 96,400 users affected
                                          [Preview] [Save] [Save & roll out]
```

**Tenant → Features tab** — the same matrix scoped to one school, showing for each feature:
entitled? released? killed? school-enabled? and the **effective** answer, with a one-line reason.

## M7.6 Navigation flow

```
/features ──┬ row → /features/[flagKey]
            ├ [+ New flag] → key, name, type, default, owner
            └ bulk → enable/disable for a cohort → impact preview → confirm

/features/[flagKey]
   ├ Targeting → rule builder → impact preview → save (audited)
   ├ Rollout → slider → preview → save
   ├ Kill → confirm (immediate, no rollout math) → red banner platform-wide
   ├ Schedule → enable at / disable at → job
   └ Tenants → per-tenant override (reason + expiry)

/tenants/[id]/features
   ├ per-feature effective state + explainer popover
   └ Grant override → reason + expiry → audited
```

## M7.7 Database tables

```sql
create table if not exists platform.feature_flags (
  key            text primary key,            -- 'lms.online_classes'
  name           text not null,
  description    text,
  type           text not null default 'feature'
                   check (type in ('module','feature','premium','beta','experimental','internal','ops')),
  lifecycle      text not null default 'draft'
                   check (lifecycle in ('draft','beta','ga','deprecated','removed')),
  default_state  boolean not null default false,
  is_killed      boolean not null default false,    -- the operational kill switch
  killed_reason  text, killed_at timestamptz,
  killed_by      uuid references platform.operators(id) on delete set null,
  rollout_percent smallint not null default 0 check (rollout_percent between 0 and 100),
  requires_optin boolean not null default false,    -- beta acknowledgement
  depends_on     text[] not null default '{}',      -- other flag keys
  owner_operator_id uuid references platform.operators(id) on delete set null,
  module         text,                              -- for grouping in the UI
  code_refs      text[] not null default '{}',      -- where it is read, kept by a CI scan
  ga_at          timestamptz,                       -- when it reached 100%
  last_evaluated_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists idx_feature_flags_type on platform.feature_flags(type, lifecycle);
create index if not exists idx_feature_flags_stale
  on platform.feature_flags(ga_at) where lifecycle = 'ga' and rollout_percent = 100;

-- Targeting rules, evaluated in priority order.
create table if not exists platform.flag_rules (
  id          uuid primary key default gen_random_uuid(),
  flag_key    text not null references platform.feature_flags(key) on delete cascade,
  priority    smallint not null default 100,
  -- { "all": [ {"attr":"plan_code","op":"in","value":["pro","enterprise"]},
  --            {"attr":"student_count","op":"gte","value":500} ] }
  conditions  jsonb not null default '{}'::jsonb,
  serve       boolean not null,
  rollout_percent smallint check (rollout_percent between 0 and 100),
  note        text,
  created_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_flag_rules_flag on platform.flag_rules(flag_key, priority);

-- Explicit per-tenant overrides beat every rule.
create table if not exists platform.flag_overrides (
  id          uuid primary key default gen_random_uuid(),
  flag_key    text not null references platform.feature_flags(key) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  state       boolean not null,
  reason      text not null,
  opted_in_at timestamptz,                   -- beta acknowledgement by the school
  expires_at  timestamptz,
  created_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (flag_key, school_id)
);
create index if not exists idx_flag_overrides_school on platform.flag_overrides(school_id);
create index if not exists idx_flag_overrides_expiring
  on platform.flag_overrides(expires_at) where expires_at is not null;

-- Scheduled changes.
create table if not exists platform.flag_schedules (
  id         uuid primary key default gen_random_uuid(),
  flag_key   text not null references platform.feature_flags(key) on delete cascade,
  action     text not null check (action in ('enable','disable','rollout','kill','unkill')),
  value      smallint,                        -- for 'rollout'
  run_at     timestamptz not null,
  status     text not null default 'pending' check (status in ('pending','done','failed','cancelled')),
  created_by uuid references platform.operators(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_flag_schedules_due
  on platform.flag_schedules(run_at) where status = 'pending';

-- Sampled evaluation log — the "why did they see it?" evidence, and the staleness signal.
create table if not exists platform.flag_evaluations (
  id         uuid primary key default gen_random_uuid(),
  flag_key   text not null,
  school_id  uuid,
  result     boolean not null,
  reason     text not null,      -- 'override' | 'rule:3' | 'rollout' | 'default' | 'killed' | 'not_entitled'
  evaluated_at timestamptz not null default now()
);
create index if not exists idx_flag_evaluations_flag
  on platform.flag_evaluations(flag_key, evaluated_at desc);
```

Evaluations are **sampled** (1% plus 100% of `false` results caused by `killed`/`not_entitled`) —
logging every evaluation of every flag on every request would out-write the rest of the platform
combined.

## M7.8 Relationships

```
platform.feature_flags 1──N platform.flag_rules       cascade
platform.feature_flags 1──N platform.flag_overrides   cascade
platform.feature_flags 1──N platform.flag_schedules   cascade
platform.feature_flags N──N platform.plan_features (§M3)  by feature_key (soft, validated)
platform.feature_flags N──N platform.licenses (§M6)       via entitlements.features[]
platform.feature_flags 1──N platform.feature_flags        depends_on (soft, cycle-checked)
public.schools 1──N platform.flag_overrides           cascade
public.school_settings.features ✅                    the school's own layer-4 toggle
```

`plan_features.feature_key` and `licenses.entitlements.features[]` are validated against
`feature_flags.key` on write — an entitlement naming a non-existent flag is a validation error,
which is what stops the classic "we sold a feature that does not exist" bug.

## M7.9 Indexes

Inline. The evaluation path is designed to touch **zero indexes at request time**: the entire flag
set (≈100 rows with rules) is loaded once per instance, cached for 60 seconds, and evaluated in
memory; per-tenant overrides are loaded with the tenant's settings in the same cached call
(§05 of the foundation). `idx_flag_overrides_school` serves that one join.

## M7.10 API design

```ts
// Console
listFlags(filter): Promise<FlagRow[]>
getFlag(key): Promise<FlagDetail>
createFlag(input) / updateFlag(key, patch) / archiveFlag(key)
setFlagRules(key, rules: RuleInput[]): ActionResult<void>
setRollout(key, percent): ActionResult<{ affected: number }>
killFlag(key, reason) / unkillFlag(key): ActionResult<void>
setTenantOverride(key, schoolId, state, reason, expiresAt): ActionResult<void>
removeTenantOverride(key, schoolId): ActionResult<void>
scheduleFlagChange(key, action, value, runAt): ActionResult<{ id }>
previewImpact(key, rules, percent): Promise<{ gaining; losing; tenants; users }>
explainFlag(key, schoolId): Promise<{ result; reason; trace: string[] }>
bulkSetOverride(key, schoolIds, state, reason): ActionResult<{ jobId }>
staleFlagsReport(): Promise<StaleFlag[]>

// Tenant app (read path)
isFeatureEnabled(key: FeatureKey): boolean          // server, from cached resolution
useFeature(key: FeatureKey): boolean                // client, from the session mirror
```

Postgres:

```sql
platform.evaluate_flag(p_key text, p_school_id uuid) returns table (result boolean, reason text)
platform.tenant_features(p_school_id uuid) returns jsonb   -- the whole resolved map, one call
platform.flag_impact(p_key text, p_rules jsonb, p_percent smallint)
  returns table (gaining int, losing int)
```

`tenant_features()` returns the entire effective map in one call and is what the tenant app's
session resolver caches — one query per request, not one per flag.

**Rollout hashing:** `(hashtext(flag_key || ':' || school_id::text) & 2147483647) % 100 < percent`.
Stable, so raising the percentage only ever *adds* tenants — a tenant never flickers out of a
rollout, which is the property that makes progressive delivery safe.

## M7.11 Validation rules

| Rule |
|---|
| `key`: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`, ≤ 60 chars, immutable once created |
| Keys are **never** renamed or reused — deprecate instead (a reused key silently changes who has what) |
| `depends_on` must reference existing keys and must not form a cycle (checked on write) |
| A flag cannot go GA while a dependency is still beta |
| Rollout 0–100 integer |
| Rule conditions: known attributes only (`plan_code`, `student_count`, `region`, `country`, `tenant_tag`, `created_before/after`, `license_kind`) with type-correct operators |
| Override requires a reason ≥ 10 chars; beta overrides require `opted_in_at` |
| Override expiry ≤ 365 days |
| `internal` flags cannot be granted to a tenant at all |
| Killing a flag requires a reason and notifies the owner |
| Deleting a flag is blocked while `code_refs` is non-empty (CI keeps it current) |
| Entitlement references (plan/license) validated against existing keys |

## M7.12 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View flags | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create / edit flag | ✓ | ✓ | — | — | — | ▲ ops flags | — | — |
| Set targeting rules | ✓ | ✓ | — | — | — | — | — | — |
| Set rollout % | ✓ | ✓ | — | — | — | ▲ decrease only | — | — |
| Kill switch | ✓ | ✓ | — | — | — | ✓ | — | — |
| Un-kill | ✓ | ✓ | — | — | — | ▲ with owner ack | — | — |
| Tenant override (on) | ✓ | ✓ | — | — | ✓ | — | ▲ trial demos ≤14d | — |
| Tenant override (off) | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Bulk cohort change | ✓ | ✓ | — | — | — | — | — | — |
| Schedule change | ✓ | ✓ | — | — | — | ✓ | — | — |
| Explain evaluation | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

The kill switch is deliberately available to SRE without owner approval — an incident cannot wait
for a signature. Un-killing requires acknowledgement, because that is the direction that causes harm.

## M7.13 Notifications

**Tenant:** a new feature became available (with a what's-new link) · beta invitation with the
opt-in acknowledgement · beta feature graduating to GA · a feature will be removed in 30 days
(deprecation) · a trial-demo feature expiring in 3 days · a feature disabled due to plan change
(with the upsell).

**Operators:** flag killed (owner + the flag's owner + SRE, immediately) · rollout advanced past
50% and past 100% (owner) · a flag stale at 100% for 90 days (owner — clean up the code) · an
override expiring in 7 days (its creator) · an entitlement references a missing flag (whoever
saved it, blocking) · dependency violation attempted.

## M7.14 Automation rules

| Trigger | Action |
|---|---|
| `flag_schedules.run_at` reached | apply the action, write audit, notify the owner |
| Override `expires_at` reached | remove the override, recompute, notify the tenant 7 days ahead |
| Flag at 100% and GA for 90 days | stale report entry + owner notification to remove the branch |
| CI scan of the codebase | refresh `code_refs`; a flag with zero refs and 100% rollout is proposed for removal |
| Plan changed for a tenant | recompute entitlements; features lost are reported to the tenant in the change summary |
| License expired (§M6) | entitlements drop to the lock policy; features become unavailable but data is retained |
| Kill switch flipped | invalidate flag caches immediately via a Realtime broadcast, not on the 60-second timer |
| Error rate for a feature exceeds a threshold | propose an auto-kill to SRE (suggested, not automatic — auto-killing on a metric blip is worse than the blip) |

## M7.15 Reports

Feature adoption per flag (tenants and users, over time) · rollout timeline per flag · entitlement
vs usage gap (bought but never used — churn signal; used but not bought — leak) · beta programme
participation and feedback · stale flags · kill-switch history and incident correlation ·
per-tenant capability snapshot on a given date (compliance evidence).

## M7.16 Dashboard widgets

`kpi.flags_total` `kpi.flags_beta` `kpi.flags_killed` `kpi.stale_flags` ·
`chart.rollout_progress` (per active rollout) · `list.recent_flag_changes`
`list.expiring_overrides` `list.killed_flags` (with a prominent red state — a killed flag is an
ongoing degradation and must not be forgotten).

## M7.17 Edge cases

| Case | Handling |
|---|---|
| Flag service unreachable / cache empty | evaluate to `default_state`, which for every new flag is `false`; log once per instance, never per request |
| Rollout percentage lowered | tenants already inside are **not** removed unless "shrink" is explicitly confirmed — otherwise a slider slip revokes a live feature from thousands |
| Tenant on the boundary of a size rule | evaluated per request from cached settings; a growing school gains the feature naturally; a shrinking one keeps it for the rest of the billing period (documented, deliberate) |
| Conflicting rules | first match by `priority` wins; the explainer names the winning rule |
| Override on a killed flag | kill wins always; the explainer says so |
| Dependency disabled after dependants went GA | write blocked; the error names the dependants |
| Beta feature that a school never opted into | not served even if targeted, when `requires_optin` |
| Feature removed from a plan the tenant is on | grandfathered until renewal by default; an explicit "revoke now" exists with a notification |
| Flag key typo in code | the TypeScript `FeatureKey` union is generated from the registry, so an unknown key is a compile error |
| 100 flags × 5,000 tenants | evaluation is in-memory over ~100 rules; the resolved map per tenant is cached with the settings |
| Two operators edit rules simultaneously | optimistic concurrency on `updated_at` with a rule-level diff |
| Internal flag accidentally targeted at tenants | `type='internal'` is rejected by the override and rule validators |

## M7.18 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_FLAG_KEY_INVALID` / `_EXISTS` | bad or duplicate key | field error |
| `EO_FLAG_DEPENDENCY` | cycle or unmet dependency | names the offending chain |
| `EO_FLAG_KILLED` | attempting to enable a killed flag | explains and offers un-kill (if permitted) |
| `EO_FLAG_INTERNAL` | granting an internal flag | refused with the reason |
| `EO_ROLLOUT_SHRINK` | lowering % without confirmation | dialog showing how many tenants would lose it |
| `EO_ENTITLEMENT_UNKNOWN` | plan/license references a missing flag | blocks the save, names the key |
| evaluation failure | — | defaults to off, logged, alerted if sustained; the user simply does not see the feature |

## M7.19 Acceptance criteria

- [ ] A feature is enabled for 10% of Pro tenants and the same tenants stay in the bucket across restarts and percentage increases (stable-hash test).
- [ ] The kill switch removes a feature from every tenant within 5 seconds (Realtime cache invalidation), regardless of the normal cache TTL.
- [ ] Flag evaluation never throws and never blocks a request: with the database unreachable, every flag resolves to its default and the app still renders.
- [ ] `explainFlag` returns a human-readable trace naming override / rule / rollout / default for any tenant-flag pair.
- [ ] A plan or license referencing an unknown feature key is rejected at save time.
- [ ] Entitlement, release state, kill switch and school toggle combine exactly as specified in §M7.2, proven by a truth-table test over all 16 combinations.
- [ ] Lowering a rollout percentage requires explicit confirmation and reports the affected count first.
- [ ] The stale-flag report identifies flags at 100% GA for 90+ days with zero code references.
- [ ] Per-tenant capability on a past date is reconstructable from the audit trail.

## M7.20 Future enhancements

Client-side experiment framework with metrics and significance testing (A/B) · automatic rollback
on error-rate regression · flag-level analytics (adoption funnel per feature) · self-serve beta
programme sign-up inside the tenant app · feature request voting board feeding the registry ·
targeting on behavioural attributes (tenants using module X) · scheduled staged rollouts with
soak times between stages · SDK for third-party modules to declare their own flags.

## M7.20b Folder structure

```
src/app/(super)/features/
├── page.tsx  new/page.tsx
└── [flagKey]/ layout.tsx page.tsx targeting/ rollout/ tenants/ schedule/ audit/
src/app/(super)/tenants/[tenantId]/features/page.tsx

src/features/platform/features/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listFlags, getFlag, previewImpact, explainFlag, staleFlags
├── actions.ts     create, update, rules, rollout, kill, override, schedule, bulk
├── evaluate.ts    the pure evaluation engine (unit-tested truth table)
├── hash.ts        stable rollout bucketing
├── registry.ts    generated FeatureKey union (CI keeps it in sync with the DB)
├── widgets.ts
└── components/
    ├── flag-table.tsx flag-header.tsx lifecycle-badge.tsx kill-switch.tsx
    ├── rule-builder.tsx condition-row.tsx rollout-slider.tsx impact-preview.tsx
    ├── tenant-flag-matrix.tsx explain-popover.tsx override-dialog.tsx
    └── schedule-form.tsx stale-flags-panel.tsx

src/lib/platform/flags.ts       server-side resolution + cache + Realtime invalidation
src/lib/features.ts             tenant-app read API (isFeatureEnabled / useFeature)
supabase/migrations/0038_platform_features.sql
```

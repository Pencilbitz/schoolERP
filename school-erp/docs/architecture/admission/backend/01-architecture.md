# 01 — Layered Architecture

---

## 1.1 Folder structure

Extends `../10-folder-structure.md` with the layers the backend brief names. Deviations from the
brief's proposed tree are argued in §1.2.

```
src/features/admission/
│
├── constants/                    no directive — importable from both runtimes
│   ├── stages.ts                 STAGE_CATEGORIES · CATEGORY_LABELS · TRANSITION_KINDS
│   ├── quotas.ts                 QUOTA_CODES · QUOTA_LABELS
│   ├── documents.ts              DOCUMENT_STATUSES · REJECT_REASON_CODES
│   ├── fields.ts                 the reference field catalogue (§13.4)
│   ├── merge-keys.ts             the 5 merge categories (§14.3)
│   ├── events.ts                 ADMISSION_EVENTS — the typed event catalogue
│   ├── errors.ts                 AdmissionErrorCode union
│   └── index.ts
│
├── types/                        domain types only; no runtime values
│   ├── lead.ts · application.ts · document.ts · seat.ts · offer.ts
│   ├── payment.ts · assessment.ts · pipeline.ts · rule.ts
│   ├── shared.ts                 ActionResult · Page · Cursor · Ctx
│   └── index.ts
│
├── schemas/                      ALL Zod. Never inside actions/ (§0.6)
│   ├── lead.schema.ts · application.schema.ts · wizard.schema.ts
│   ├── document.schema.ts · seat.schema.ts · decision.schema.ts
│   ├── payment.schema.ts · assessment.schema.ts · settings.schema.ts
│   ├── query.schema.ts           list/filter/sort/cursor params
│   └── index.ts
│
├── permissions/
│   ├── resources.ts              admission.* resource paths
│   ├── verbs.ts                  the 13 verbs
│   ├── guards.ts                 requireAdmission(resource, verb) helpers
│   └── index.ts
│
├── repositories/                 'server-only' — the ONLY place queries are written
│   ├── lead.repo.ts · application.repo.ts · document.repo.ts
│   ├── assessment.repo.ts · seat.repo.ts · decision.repo.ts
│   ├── payment.repo.ts · settings.repo.ts · audit.repo.ts
│   └── index.ts
│
├── services/                     'server-only' — the business layer, framework-free
│   ├── admission.service.ts      the façade: create, submit, transition, withdraw
│   ├── pipeline.service.ts       stage graph, guards, effects
│   ├── rule.service.ts           evaluate · explain · test
│   ├── eligibility.service.ts    age, quota, sibling, income
│   ├── validation.service.ts     cross-field and cross-entity checks
│   ├── dedupe.service.ts         score · candidates · merge
│   ├── document.service.ts       upload, verify, reject, waive
│   ├── assessment.service.ts     sittings, marks, merit, interviews
│   ├── seat.service.ts           allocate, release, promote, project
│   ├── decision.service.ts       approvals, offers
│   ├── payment.service.ts        record, reconcile, refund
│   ├── completion.service.ts     the saga (ADR-A8)
│   ├── student-factory.service.ts  application → student payload
│   ├── numbering.service.ts      wraps next_admission_number()
│   ├── template.service.ts       render, merge, print          (§14)
│   ├── report.service.ts         definitions → data
│   └── index.ts
│
├── actions/                      'use server' — async functions ONLY
│   ├── lead.actions.ts · application.actions.ts · transition.actions.ts
│   ├── document.actions.ts · engagement.actions.ts · assessment.actions.ts
│   ├── seat.actions.ts · decision.actions.ts · payment.actions.ts
│   ├── completion.actions.ts · settings.actions.ts · bulk.actions.ts
│   └── index.ts
│
├── queries/                      'server-only' — read paths for server components
│   ├── lead.queries.ts · application.queries.ts · document.queries.ts
│   ├── assessment.queries.ts · seat.queries.ts · decision.queries.ts
│   ├── dashboard.queries.ts · settings.queries.ts
│   └── index.ts
│
├── events/
│   ├── catalogue.ts              every event, typed
│   ├── emitter.ts                emit inside the producer's transaction
│   ├── handlers/                 one file per subscriber
│   └── index.ts
│
├── notifications/
│   ├── events.ts                 event → channel → template → recipient
│   ├── templates/                per-channel bodies
│   └── index.ts
│
├── emails/ · sms/ · whatsapp/    channel adapters (blocked on F5)
├── reports/                      report definitions (IAM M16)
├── imports/                      parse · map · validate · commit · rollback
├── exports/                      csv · xlsx · pdf · print
├── utils/                        pure helpers: amountInWords, age, phone, merge
├── hooks/                        'use client'
└── components/ · wizard/ · settings/ · portal/     (see ../ux/)
```

---

## 1.2 Deviations from the brief's proposed tree

| Brief | Here | Why |
|---|---|---|
| `validators/` **and** `schemas/` | `schemas/` only | Zod schemas *are* the validators. Two directories for one concern guarantees drift, and a schema in `actions/` crashes the client (§0.6) |
| `emails/` `sms/` `whatsapp/` as peers of `notifications/` | Kept, but as **adapters under** the notification layer | The routing decision (who, which channel, which template) is one thing; rendering and sending are three. Merging them means the SMS path re-implements recipient resolution |
| Repositories as generic CRUD interfaces | Named query modules | §0.2 |
| `services/` containing `EmailService`, `PDFService`, `QRCodeService`, `BarcodeService` | Adapters, not services | They have no business logic. A "service" here owns rules; a thing that turns bytes into a PDF is an adapter and lives in `utils/` or `exports/` |
| `hooks/` in the backend set | Listed, owned by the UX set | Client state is not backend architecture |

---

## 1.3 Dependency rules

Enforced by ESLint `no-restricted-imports` and checked in CI.

```
components  →  actions, queries, types, constants, schemas
actions     →  services, schemas, permissions, types, constants
queries     →  repositories, permissions, types
services    →  repositories, services, events, types, constants, utils
repositories→  types, constants, lib/supabase
events      →  types, constants
```

**Forbidden, and why each one matters:**

| Rule | Violation looks like | Consequence |
|---|---|---|
| `services` must not import `actions` | A service calling an action | Circular, and drags `revalidatePath` into testable code |
| `repositories` must not import `services` | A repo calling the rule engine | Rules run twice, or not at all under a different caller |
| `repositories` must not check permission | `if (!can(...))` in a repo | Called with service-role one day, silently returns everything |
| Anything outside `repositories` must not import `@supabase/*` | A query in an action | Column drift, N+1s invisible, no single place to fix |
| `services` must not import `next/*` | `revalidatePath` in a service | Untestable without a request context |
| `constants`/`types` must not have a directive | `'use client'` on `constants` | Server components get a proxy — the outage in §0.6 |

**One-way only.** A lower layer never imports an upper one. If a service needs something an action
knows, the action passes it in.

---

## 1.4 The context object

Every service method takes a `Ctx` as its first argument. This is what makes services pure of the
framework.

```ts
export interface Ctx {
  db: Db;                       // Supabase client carrying the caller's identity
  userId: string | null;        // null for system/job callers
  schoolId: string;
  orgUnitId: string | null;
  sessionId: string;            // academic session in view
  role: string;
  actorKind: 'user' | 'system' | 'job' | 'applicant';
  requestId: string;            // correlates logs, audit and events
  ip?: string;
  userAgent?: string;
  now: Date;                    // injected, never Date.now() inside a service
}
```

**`now` is injected.** A service that reads the clock cannot be tested at a date boundary — and this
module is full of date boundaries: age at the 1 April cut-off, offer expiry, SLA breach, admission
window close. Every one of those is a bug that only appears on a specific day.

**`db` is injected**, so a service can be run inside a transaction, against a test double, or with a
job's client. A service that imports its own client cannot be composed.

---

## 1.5 The `Db` handle and transactions

```ts
export type Db = SupabaseClient<Database>;
```

Supabase's JS client speaks PostgREST, which has **no multi-statement transaction**. This is the
single most important constraint on the backend design, and pretending otherwise is how data
corruption happens.

**Three ways to get atomicity, in order of preference:**

**1. A database function.** Anything that must be all-or-nothing is one RPC. Seat allocation, stage
transition with effects, admission confirmation, payment recording, merge, waiting-list promotion.

```ts
const { data, error } = await ctx.db.rpc('allocate_seat', {
  p_application_id: id, p_quota_code: quota, p_hold_hours: hours,
});
```

**2. An idempotent, resumable saga.** Where the work genuinely spans systems — student creation calls
Auth, the welcome email calls a provider — a single transaction is impossible. `completion_steps`
makes each step retryable and the whole thing observable (ADR-A8).

**3. Compensation.** Where neither applies, the service records what it did and can undo it. Used in
exactly one place: bulk import rollback.

**What is explicitly forbidden:**

```ts
// ✗ NEVER. Two round trips, no atomicity. If the second fails the seat is
//   held forever and no offer exists.
await db.from('seat_allocations').insert(...);
await db.from('offers').insert(...);
```

A CI check greps for consecutive `await db.from(...).insert/update/delete` in one service function
and fails the build with a pointer to this section.

---

## 1.6 The action template

Every one of the 40 actions is this shape. Deviations are bugs.

```ts
'use server';

export async function allocateSeat(input: unknown): Promise<ActionResult<SeatAllocation>> {
  // 1. Session — throws to the login redirect, which is correct here
  const ctx = await requireAdmissionCtx();

  // 2. Validate. Never trust the client, even for internal calls.
  const parsed = allocateSeatSchema.safeParse(input);
  if (!parsed.success) return fail('VALIDATION', flattenZod(parsed.error));

  // 3. Permission. Explicit, at the boundary, even though RLS also enforces it.
  const denied = await requirePermission(ctx, 'admission.seats', 'approve');
  if (denied) return denied;

  // 4. One service call. All the thinking happens in there.
  try {
    const result = await seatService.allocate(ctx, parsed.data);
    // 5. Cache
    revalidatePath('/admission/seats');
    revalidateTag(`application:${parsed.data.applicationId}`);
    return ok(result);
  } catch (e) {
    // 6. Translate. Never leak a raw error across the boundary.
    return toActionError(e);
  }
}
```

**Permission is checked here even though RLS enforces it.** Two reasons: RLS returning zero rows is
indistinguishable from "no data", which produces "nothing happened" instead of "you may not do
this"; and an action that writes would otherwise fail with a constraint error rather than a
permission error.

---

## 1.7 `ActionResult`

```ts
export type ActionResult<T> =
  | { ok: true;  data: T }
  | { ok: false; code: AdmissionErrorCode; message: string;
      fields?: Record<string, string[]>; details?: unknown; retryable?: boolean };
```

**Never throws across the boundary** (P-6). A thrown error in a server action becomes an opaque
digest in production; the user sees "An unexpected error occurred" and support sees a hash.

`fields` carries per-field messages so a form can render them inline without re-deriving.
`retryable` tells the client whether to offer "Try again" — a network timeout is retryable, a
validation failure is not.

---

## 1.8 Server components vs actions

| | Reads | Writes |
|---|---|---|
| Path | Server component → `queries/` → `repositories/` | Client → action → `services/` → `repositories/` |
| Auth | `requirePage(resource, verb)` — redirects | `requireAdmissionCtx()` + explicit permission check |
| Failure | Redirect or an error boundary | `ActionResult` with a code |
| Caching | `unstable_cache` with tags | `revalidateTag` / `revalidatePath` |

**Reads do not go through actions.** A server component calling a server action is a round trip the
framework already made. `queries/` exists so reads have a home that is not `actions/`.

---

## 1.9 Testing seams

The layering earns its keep by what it makes testable without a browser or a database.

| Layer | Test | Needs a DB? |
|---|---|---|
| `utils/` | Unit — `amountInWords` boundaries, age at cut-off, phone normalisation, merge rendering | No |
| `services/rule` | Unit — every rule in the default pack against fixtures | No |
| `services/dedupe` | Unit — scoring against known pairs | No |
| `services/pipeline` | Unit — graph validation, guard evaluation | No |
| `services/completion` | Unit — saga ordering, retry, compensation, with a fake repo | No |
| `services/seat` | **Integration** — concurrency is the point | Yes |
| `repositories/` | Integration — against a seeded database | Yes |
| `actions/` | Integration — permission denial, validation shape, error mapping | Yes |
| RLS | Integration — the ten assertions in `../db/06` §6.8 | Yes |

**The five unit-testable services are where the actual logic lives**, which is the point of keeping
them free of `next/*` and of their own Supabase client.

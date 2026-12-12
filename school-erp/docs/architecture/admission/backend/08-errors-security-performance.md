# 08 — Errors, Security, Performance, Acceptance

---

## 8.1 Error taxonomy

```ts
export type AdmissionErrorCode =
  // validation
  | 'VALIDATION' | 'INVALID_STATE' | 'MISSING_CONFIG'
  // permission
  | 'UNAUTHENTICATED' | 'FORBIDDEN' | 'SCOPE_DENIED' | 'SESSION_READ_ONLY'
  // business
  | 'RULE_BLOCKED' | 'DUPLICATE_SUSPECTED' | 'SEAT_UNAVAILABLE' | 'QUOTA_FULL'
  | 'TRANSITION_NOT_ALLOWED' | 'APPROVAL_REQUIRED' | 'OFFER_EXPIRED'
  | 'PAYMENT_INSUFFICIENT' | 'DOCUMENTS_INCOMPLETE' | 'ALREADY_ADMITTED'
  // concurrency
  | 'CONFLICT' | 'LOCKED'
  // infrastructure
  | 'NOT_FOUND' | 'DB_ERROR' | 'STORAGE_ERROR' | 'SCAN_PENDING' | 'SCAN_FAILED'
  | 'PROVIDER_ERROR' | 'RATE_LIMITED' | 'DEPENDENCY_UNAVAILABLE' | 'UNKNOWN';
```

```ts
export class AdmissionError extends Error {
  constructor(
    readonly code: AdmissionErrorCode,
    message: string,
    readonly opts: {
      fields?: Record<string, string[]>;
      details?: unknown;          // candidates, verdicts, per-record results
      retryable?: boolean;
      cause?: unknown;
    } = {},
  ) { super(message); }
}
```

**Typed at the source, translated once** (`00-README.md` §P-7). `SEAT_UNAVAILABLE` is raised where it
is known and mapped to a sentence in one place, so the same failure reads identically in the UI, the
logs and the API.

### Database → application mapping

```ts
const PG_MAP: Record<string, AdmissionErrorCode> = {
  '23505': 'CONFLICT',            // unique_violation
  '23503': 'NOT_FOUND',           // foreign_key_violation
  '23514': 'RULE_BLOCKED',        // check_violation
  '40001': 'CONFLICT',            // serialization_failure — optimistic lock
  '40P01': 'CONFLICT',            // deadlock_detected
  '42501': 'FORBIDDEN',           // insufficient_privilege — including RLS
  '55P03': 'LOCKED',              // lock_not_available
  'P0001': 'INVALID_STATE',       // raise_exception from our functions
  'P0002': 'NOT_FOUND',           // no_data_found
  '57014': 'DB_ERROR',            // statement_timeout
};
```

**Constraint names are mapped to sentences**, because a user must never see `uq_allocation_seat`:

```ts
const CONSTRAINT_MESSAGES: Record<string, string> = {
  uq_allocation_seat:
    'That seat was just taken. The applicant has been placed at the top of the waiting list.',
  uq_allocation_live_application:
    'This applicant already holds a seat.',
  uq_application_admission_no:
    'That admission number is already in use for this session.',
  uq_offer_live:
    'A live offer already exists for this applicant.',
  uq_payment_gateway:
    'This payment has already been recorded.',
  ck_review_reason:
    'A rejection needs a reason — it is sent to the parent.',
};
```

### Message style

Every message is **what happened · why · what to do**
(`../ux/07-interaction-patterns.md` §7.13). Never an error code, a stack, a table name, or "an error
occurred".

Never shown to a user: SQL, constraint identifiers, provider payloads, internal ids without context.

### Recovery

| Class | Recovery |
|---|---|
| `VALIDATION` | Inline at the field; nothing is lost |
| `RULE_BLOCKED` | Verdicts with fixes; override where permitted |
| `DUPLICATE_SUSPECTED` | Candidates with link/not-a-match actions |
| `SEAT_UNAVAILABLE` | Auto-waitlist and say so — not a dead end |
| `CONFLICT` | Diff dialog: keep mine / take theirs |
| `SCAN_PENDING` | Poll and auto-refresh |
| `PROVIDER_ERROR` | Retry with backoff; queue if idempotent |
| `RATE_LIMITED` | Respect `Retry-After` |
| `DEPENDENCY_UNAVAILABLE` | Degrade — the saga marks the step `blocked` with a reason, never `failed` |

**The last one matters.** F4 and F5 being absent must produce *"ID card — file storage not
configured"* on a checklist, not a red failure that looks like a bug.

### Logging

| Level | When | Contains |
|---|---|---|
| `error` | Unexpected, 5xx | `requestId`, code, stack, tenant, user, entity |
| `warn` | Expected-but-notable: rule blocks, conflicts, permanent delivery failures | Same, no stack |
| `info` | State changes | Event key, entity |
| `debug` | Off in production | |

**Never logged:** OTPs, tokens, gateway signatures, encrypted columns, document contents, full
notification bodies. Every log line carries `requestId`, which is the same id on the audit row and
the event, so one identifier traces a request end to end.

---

## 8.2 Security checklist

Every action, in order. Missing any one is a review blocker.

| # | Check | Where |
|---|---|---|
| 1 | Authenticated | `requireAdmissionCtx()` |
| 2 | Tenant resolved from the session, **never from input** | `ctx.schoolId` |
| 3 | Input parsed by Zod | Action |
| 4 | Permission on the resource and verb | `requirePermission()` |
| 5 | Scope — own / org / all | `iam.scope_of()` + RLS |
| 6 | Session writable (archived years read-only) | Service + RLS |
| 7 | Ownership where the verb is scoped | RLS |
| 8 | Rate limit | Edge + DB for public paths |
| 9 | Audited | `withAudit()` |
| 10 | RLS enforces it independently | Database |

**`school_id` never comes from input.** Every write derives it from `ctx`. A `school_id` in a request
body is a cross-tenant write waiting for a missing check — and the RLS `with check` clause makes it
fail, but the action must not send it at all.

### Injection

| Vector | Control |
|---|---|
| SQL | Parameterised throughout; no string concatenation. Dynamic `order by` is whitelisted, never client text |
| XSS in templates | Sanitise on save **and** on render; merge values HTML-escaped (`../14-form-designer.md` §14.9) |
| XSS in comments | Rendered as text, or sanitised markdown — never raw HTML |
| Path traversal | Storage paths are server-derived; tenant id is the first segment |
| SSRF | No user-supplied URLs are fetched. Template images upload to the tenant bucket; no remote `<img src>` |
| CSV injection | Cells beginning `= + - @` are prefixed with `'` on export — otherwise a crafted applicant name executes in the registrar's Excel |
| Rule injection | Closed subject and operator vocabulary; no user SQL |

**CSV injection is the one most often missed**, and admission is the perfect vector: applicant names
are attacker-controlled free text that gets exported and opened in Excel by an administrator.

### CSRF and headers

Server actions carry Next's built-in CSRF protection; the origin check is not disabled. The webhook
endpoint is exempt by necessity and compensates with signature verification, an IP allow-list, a
timestamp window and idempotency.

`Content-Security-Policy` forbids inline script except the single injected `window.print()` in the
print window. `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin` on every response.

### The public surface

Three endpoints reachable by a stranger, each hardened:

| Endpoint | Controls |
|---|---|
| Public enquiry form | `security definer` function, captcha, 5/hour per IP, 20/hour per school, **identical response for a bad school code and a rate-limit hit** (no tenant enumeration) |
| Portal OTP | 5/hour per phone, 60-second resend cooldown, 6-digit code, 10-minute expiry, 3 attempts, constant-time compare |
| Gateway webhook | HMAC signature, IP allow-list, timestamp window, idempotent on `gateway_payment_id` |

### Secrets

Gateway keys, provider credentials and DLT ids live in `school_integrations.secrets`, which is
**plaintext today** (IAM M8, open gap F9). Until encryption lands, no admission code logs, exports,
audits or returns them in an error — stated here because the gap is real and the mitigation is
discipline until it is fixed.

---

## 8.3 Performance

Query budgets in `../db/08-performance-and-scale.md` §8.7; interaction budgets in
`../ux/07-interaction-patterns.md` §7.12. Application-layer techniques:

| Technique | Applied to |
|---|---|
| Server components | Lists and detail shells — no client fetch waterfall |
| `<Suspense>` per region | Dashboard tiles, workspace tabs |
| Prefetch on hover/focus | Row → quick view; next queue item |
| Optimistic updates | Transitions, inline edits, comments, marks, verification. **Never** seats, payments, approvals, student creation |
| `unstable_cache` + tags | Config: stages, rules, classes, document types, templates |
| React Query | Interactive grids, 30 s stale |
| Cursor pagination | Every list |
| Virtualisation | Above 200 rows |
| Batch loading | `byIdWithRelations(include[])` — the N+1 control point |
| Batched writes | Bulk chunked at 500 |
| Background jobs | Anything over 5 s |

**Optimistic where failure is rare and recoverable; never where the user would act on a false
state.** Showing a seat as held and taking it back is worse than a 400 ms wait.

**Config caching is aggressive because it is read constantly and changes rarely** — pipeline stages
on every board render, document types on every checklist, merge fields on every print. Tag-based
invalidation on write keeps it correct.

**Never cached:** seat counts, approval queues, payment state, permission checks.

---

## 8.4 Acceptance criteria

Demonstrated with the test named, not "implemented".

### Architecture

- [ ] No Supabase query outside `repositories/`  *(lint rule)*
- [ ] No `next/*` import inside `services/`  *(lint rule)*
- [ ] No Zod schema exported from a `'use server'` module  *(guard G2)*
- [ ] No runtime value imported from a `'use client'` module by a server component  *(G2)*
- [ ] No repository checks permission or writes audit  *(review + lint)*
- [ ] No consecutive `await db.from(...).insert/update` in one service function  *(CI grep)*
- [ ] Every action follows the six-step template  *(review)*
- [ ] Every service method takes `Ctx` first, with `now` injected  *(types)*

### Correctness

- [ ] 50 concurrent `allocateSeat` against 10 seats → exactly 10 allocations, 40 waitlisted, zero over-allocation  *(G9)*
- [ ] Σ quota > capacity rejected by the deferred constraint trigger
- [ ] Optimistic-lock conflict returns `CONFLICT`, never a silent overwrite
- [ ] A transition absent from the pinned pipeline version is refused
- [ ] Self-approval is refused by the database, not only the UI
- [ ] A write against an archived session is refused by RLS
- [ ] Gateway webhook delivered twice records one payment
- [ ] `startCompletion` twice produces one saga
- [ ] A failed saga step retries ×3 then surfaces; nothing is silently stuck
- [ ] A blocked step carries a reason naming the missing dependency

### Validation and rules

- [ ] Every action validates server-side even when the client did
- [ ] `saveDraft` persists invalid input; `submit` does not
- [ ] All 18 default rules fire on a fixture that should trip them
- [ ] `warn` and `require_approval` do not block; `block` does
- [ ] `impactOf` reports how many open applications a rule change would newly block
- [ ] Every stored `subject` is in the closed vocabulary  *(G10)*
- [ ] Age is computed at the session cut-off, tested at the boundary, on 29 February, and across a year change

### Events and notifications

- [ ] No event is delivered for a rolled-back transaction
- [ ] Every handler is idempotent under double delivery
- [ ] A failing handler does not block its siblings
- [ ] Per-entity ordering holds under concurrent workers
- [ ] Every mandatory event has a rule, a template per channel and a recipient  *(build-time assertion)*
- [ ] Every SMS template has a DLT id; one without is rejected before dispatch  *(build-time assertion)*
- [ ] Suppression wins over mandatory, and is logged as `suppressed`
- [ ] `sent` and `delivered` are tracked separately

### Search, import, export

- [ ] Phone search matches across formats and on the last 6 digits
- [ ] Empty results offer a trigram suggestion
- [ ] Recent records appear before typing
- [ ] Import validates in one pass, not per row
- [ ] Import errors are editable in the grid
- [ ] Rollback soft-deletes only rows not since acted on, and reports the rest
- [ ] Export requires `:export`, is audited with row count and filters, excludes PII columns
- [ ] Export above 50,000 rows is refused, never truncated
- [ ] CSV cells beginning `= + - @` are neutralised
- [ ] CSV is UTF-8 with BOM

### Security

- [ ] Every action passes all ten checks in §8.2
- [ ] `school_id` is never read from input
- [ ] Public enquiry: bad school code and rate limit are indistinguishable
- [ ] OTP is rate-limited, expiring, attempt-capped, constant-time compared
- [ ] Webhook verifies signature, origin, timestamp and idempotency
- [ ] No secret, OTP, token or document content appears in logs, audit or errors
- [ ] Template HTML is sanitised on save and on render, and removals are reported

### Performance

- [ ] Board at 50 k applications p95 < 800 ms
- [ ] List with filters p95 < 500 ms
- [ ] Verification queue p95 < 400 ms; next item prefetched
- [ ] Marks autosave < 200 ms, never loses a keystroke on a dropped connection
- [ ] Seat allocation < 100 ms under contention
- [ ] Permission check < 5 ms
- [ ] No N+1 in any list path  *(query-count assertion in integration tests)*

---

## 8.5 Future scalability

Ordered by when it becomes necessary, and each is possible **because** of a decision made now.

**1. Read replicas for reports and exports.** Possible because reports read materialised views, not
live joins.

**2. Extract the notification worker.** `notification_outbox` and `delivery_log` have no foreign keys
into business tables, so the delivery pipeline can move to its own service or its own database
without touching admission.

**3. Extract the rule engine.** `evaluate` is already a pure function over a resolved subject map
with all I/O in one place. Turning it into a service is a transport change, not a rewrite.

**4. Per-tenant sharding.** `school_id` is on every table, in every policy and in every `Ctx`. A
tenant is extractable without a schema change — the escape hatch that
`school_id`-on-everything buys.

**5. Event streaming.** The outbox pattern already separates emission from delivery; replacing the
worker with a durable log is a swap of the delivery half.

**What would require a rewrite, and is therefore designed in now:** the tenant column, the `Ctx`
seam, injected `now` and `db`, the pure rule and dedupe services, the outbox, and the saga.
Retrofitting any of them onto a live module is a rebuild, which is why they are load-bearing from
the first migration rather than added when they hurt.

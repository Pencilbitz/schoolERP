# 03 — Repositories and Services

---

## 3.1 Repositories

Nine. Query modules, not an ORM (`00-README.md` §0.2). Each method is named for a use case, takes
`Db` as its first argument, and returns domain types.

### Shape

```ts
// repositories/application.repo.ts
import 'server-only';

export const applicationRepo = {
  /* reads */
  byId,                    // (db, id) → Application | null
  byIdWithRelations,       // (db, id, include[]) → ApplicationDetail | null
  listForBoard,            // (db, q) → Page<BoardCard>
  listForTable,            // (db, q) → Page<TableRow>
  countsByCategory,        // (db, sessionId) → Record<StageCategory, number>
  findDuplicateCandidates, // (db, probe) → Candidate[]
  findBySiblingPhone,      // (db, phoneE164) → SiblingHit[]
  idsMatching,             // (db, q) → string[]         for bulk operations
  /* writes */
  insert,                  // (db, input) → Application
  patch,                   // (db, id, patch, version) → Application
  softDelete,              // (db, id, reason) → void
  restore,                 // (db, id) → Application
} as const;
```

**`idsMatching` exists because bulk actions need the whole matching set, not a page.** Without it,
"select all 312" either re-runs the filter in the action (drift) or ships 312 ids to the client and
back (waste, and a race).

**`byIdWithRelations(db, id, include)`** takes an explicit include list. This is the N+1 control
point: a caller asks for `['parties','documents','payments']` and gets one round trip with embedded
selects, rather than four repository calls that each look innocent.

### The nine

| Repository | Owns | Notable methods |
|---|---|---|
| `lead.repo` | `leads`, `lead_activities`, `lead_merges`, `tasks` | `worklist`, `followUpsDue(filter)`, `activityTimeline` |
| `application.repo` | `applications` + 6 child tables | above |
| `document.repo` | `application_documents`, `document_files`, `document_reviews` | `verificationQueue`, `checklistFor`, `reviewHistory` |
| `assessment.repo` | sittings, candidates, marks, panels, interviews, scores | `meritList`, `marksGrid`, `panelCalendar` |
| `seat.repo` | capacity, quotas, allocations, waiting list | `matrix`, `bucketUsage`, `nextInLine`, `expiringHolds` |
| `decision.repo` | approvals, steps, offers | `approvalQueue`, `routeFor`, `expiringOffers` |
| `payment.repo` | payments, fee heads, application fees | `ledgerFor`, `configuredFee`, `unreconciled` |
| `settings.repo` | pipelines, rules, wizard, templates, merge fields, document types, numbering | `activePipeline`, `ruleSet`, `templateForStage` |
| `audit.repo` | reads `iam.audit_log` | `timelineFor`, `changesFor` |

**`audit.repo` reads only.** Writing audit is the `withAudit()` wrapper's job (IAM I-1); a repository
that writes audit cannot be composed inside a transaction without double-writing
(`00-README.md` §0.2).

### Rules

1. Never check permission — RLS filters (§0.2).
2. Never write audit or emit events — services do.
3. Never import a service.
4. Always take `db`; never import a client.
5. Return domain types. A `PostgrestFilterBuilder` escaping a repository defeats the point.
6. Explicit column lists. `select('*')` on `applications` ships 40 columns to render a board card.
7. One place per aggregate. If two repositories query `applications`, one of them is wrong.

---

## 3.2 Services

Sixteen. The business layer, framework-free, `Ctx`-first.

### `admission.service` — the façade

The only service an action normally calls for the core lifecycle. It orchestrates the others so that
a rule change or an event addition happens in one place rather than in forty actions.

```ts
export const admissionService = {
  createLead,          // dedupe → insert → assign → event
  convertLead,         // eligibility → create application → link → event
  createApplication,
  saveDraft,           // no validation, by design
  submitApplication,   // validate → rules → dedupe → number → transition → events
  transition,          // pipeline.canTransition → RPC → events
  withdraw,            // release seat → promote list → events
  requestAmendment,
  decideAmendment,
};
```

`submitApplication` is the representative case:

```ts
async function submitApplication(ctx: Ctx, input: SubmitInput): Promise<Application> {
  const app = await applicationRepo.byIdWithRelations(ctx.db, input.id, ['parties','documents']);
  if (!app) throw new AdmissionError('NOT_FOUND', 'Application not found');
  if (app.status !== 'draft') throw new AdmissionError('INVALID_STATE',
    'This application has already been submitted.');

  // 1. Shape
  const values = wizardSchema.parse(app);                 // throws → VALIDATION

  // 2. Configurable rules
  const verdicts = await ruleService.evaluate(ctx, app, 'submit');
  const blocking = verdicts.filter(v => !v.passed && v.effect === 'block');
  if (blocking.length) throw new RuleBlockedError(blocking);

  // 3. Duplicates
  const dupes = await dedupeService.candidates(ctx, app);
  if (dupes.some(d => d.score >= ctx.settings.duplicateBlockScore) && !input.acknowledgedDuplicate) {
    throw new DuplicateSuspectedError(dupes);
  }

  // 4. Commit — ONE rpc: number, status, stage, history, effects, events
  const updated = await applicationRepo.submit(ctx.db, app.id, {
    approvalsNeeded: verdicts.filter(v => v.effect === 'require_approval').map(v => v.ruleId),
  });

  // 5. Post-commit
  await events.emit(ctx, 'admission.application.submitted', { applicationId: app.id });
  return updated;
}
```

**Rules → duplicates → commit → emit, in that order, always.** Emitting before the commit sends an
acknowledgement for an application that then fails to save.

### The rest

| Service | Owns | Unit-testable |
|---|---|:--:|
| `pipeline.service` | Graph resolution, `canTransition`, guard evaluation, effect application, publish validation | ✅ |
| `rule.service` | `evaluate` · `explain` · `test` · `impactOf` (how many open records a change would newly block) | ✅ |
| `eligibility.service` | Age at cut-off, quota eligibility, sibling verification, income ceiling, distance band | ✅ |
| `validation.service` | Cross-field and cross-entity checks the schema cannot express | ✅ |
| `dedupe.service` | Scoring, candidates, sibling proposal, merge planning | ✅ |
| `document.service` | Upload URLs, scan callbacks, verify/reject/waive, checklist instantiation, expiry | |
| `assessment.service` | Sittings, candidate allocation, marks, totals, merit ranking, cut-off, interviews, composites | ✅ (ranking) |
| `seat.service` | Allocate (RPC), release, promote, project fill, quota reconciliation | integration |
| `decision.service` | Approval routing, offers, expiry | |
| `payment.service` | Record, gateway, webhook reconciliation, refunds, receipts | |
| `completion.service` | The saga: plan, run, retry, compensate, resume | ✅ |
| `student-factory.service` | Application → student payload, field-by-field | ✅ |
| `numbering.service` | Wraps `next_admission_number()`; preview | |
| `template.service` | Merge values, render, sanitise, print, versions | ✅ (rendering) |
| `report.service` | Definition → parameters → data → export | |

**Eight of sixteen are unit-testable without a database**, and they are the eight containing the logic
that is expensive to get wrong: age arithmetic at a cut-off boundary, rule evaluation, duplicate
scoring, merit ranking, saga ordering, student mapping, template rendering, graph validation.

---

## 3.3 The services worth specifying in detail

### `rule.service`

```ts
export interface RuleVerdict {
  ruleId: string;
  passed: boolean;
  effect: 'block' | 'warn' | 'require_approval' | 'allow';
  severity: 'info' | 'warn' | 'error';
  message: string;                 // a sentence with a fix
  subject: string;
  actual: unknown;
  expected: unknown;
  approvalRuleId?: string;
}

evaluate(ctx, entity, phase): Promise<RuleVerdict[]>
explain(ctx, entity, ruleId): Promise<RuleVerdict>
test(ctx, draftRule, applicationId): Promise<RuleVerdict>
impactOf(ctx, draftRule): Promise<{ wouldBlock: number; sample: Application[] }>
```

**`impactOf` is what stops an accident.** Publishing a stricter age rule in February and discovering
it has blocked 40 in-flight applications is a bad afternoon; the rule editor calls this before
publish (`ux/05-screens-admin.md` S15).

Evaluation is a pure function over a resolved subject map — no I/O inside the loop:

```ts
const subjects = await resolveSubjects(ctx, entity);   // one pass, all I/O here
return rules.map(r => applyOperator(r, subjects[r.subject]));   // pure, testable
```

### `eligibility.service` — the age function

The single most error-prone calculation in the module.

```ts
export function ageInMonthsAtCutoff(
  dob: Date, session: { startsOn: Date }, cutoff: { month: number; day: number }
): number {
  const cutoffDate = new Date(Date.UTC(session.startsOn.getUTCFullYear(), cutoff.month - 1, cutoff.day));
  let months = (cutoffDate.getUTCFullYear() - dob.getUTCFullYear()) * 12
             + (cutoffDate.getUTCMonth() - dob.getUTCMonth());
  if (cutoffDate.getUTCDate() < dob.getUTCDate()) months -= 1;
  return months;
}
```

**Against the session cut-off, not today, not the application date.** Defaults to 1 April
(`../db/04-schema-decision-money.md` §4.12). Everything is UTC internally to avoid a DST-free
timezone still shifting a date by one across a boundary.

Tested at: exactly the cut-off, one day either side, 29 February births, and a session starting in a
different calendar year.

### `completion.service` — the saga

```ts
export const completionService = {
  plan,     // (ctx, applicationId) → Step[]   — from config + what modules exist
  run,      // (ctx, applicationId) → Step[]   — commit point, then compensable steps
  runStep,  // (ctx, stepId) → Step
  retry,    // (ctx, stepId) → Step
  resume,   // (ctx, applicationId) → Step[]   — after a crash
  compensate,
};
```

Ten steps in order, `create_student` first and transactional; the rest individually retryable
(ADR-A8). Steps blocked by a missing module are marked `blocked` **with a reason on the row**, not
skipped silently — *"ID card — file storage not configured"* is actionable, a missing row is a
complaint in three weeks.

`plan` is a pure function of configuration and capability, so it is unit-testable: given "transport
module absent, F4 absent", it must produce two `blocked` steps and eight runnable ones.

### `student-factory.service`

Maps an application to a student payload, field by field, from the reference's
`confirm_admission()` logic plus the wizard config's `maps_to`.

```ts
export function toStudentPayload(app: ApplicationDetail, cfg: WizardConfig): NewStudent
```

**Pure and unit-tested**, because it is the boundary where a mistake becomes permanent: a student
record created with the parent's name in the child's field is discovered weeks later by a teacher.

Name splitting follows the reference exactly: prefer structured `first_name`/`last_name` from the
form, fall back to splitting the free-text `student_name` on the first space.

### `template.service`

```ts
render(ctx, templateId, entity): Promise<{ html: string; pageSize: PageSize }>
mergeValues(ctx, entity): Promise<Record<string, string>>
sanitise(html): string
```

`mergeValues` builds the substitution map from the five built-in categories plus the tenant's custom
merge fields (§14.3–14.4). `render` does `{{token}}` replacement where **an unknown token renders as
itself**, and HTML-escapes every value — a student named `<script>` must never become markup.

`sanitise` runs on save **and** on render (§14.9), and reports what it removed rather than silently
stripping.

---

## 3.4 Adapters, not services

Things the brief lists as services that have no business logic. They live in `utils/` or `exports/`
and are injected where needed.

| Adapter | Does |
|---|---|
| `pdf` | HTML → PDF at a page size |
| `qr` · `barcode` | Encode a string to SVG |
| `xlsx` · `csv` | Parse and generate |
| `storage` | Signed URLs, upload, delete |
| `email` · `sms` · `whatsapp` | Provider transport (blocked on F5) |
| `captcha` | Verify a token |

**The distinction is not pedantry.** A service owns a rule and is mocked in tests by a fake that
implements the rule differently; an adapter owns a mechanism and is mocked by a no-op. Calling the
PDF renderer a service invites business logic into it, which is how "the offer letter has different
wording in the emailed version" happens.

---

## 3.5 Naming and testing conventions

| Concern | Rule |
|---|---|
| File | `<aggregate>.repo.ts` · `<aggregate>.service.ts` · `<aggregate>.actions.ts` |
| Export | A single frozen object per module (`applicationRepo`, `seatService`) — greppable, mockable |
| Method | Verb-first (`allocate`, `promoteFromWaitingList`), never `handle*` or `process*` |
| Errors | Throw typed `AdmissionError` inside services; actions translate |
| Async | Everything that touches I/O; no sync database wrappers |
| Tests | `*.test.ts` beside the module; integration tests in `tests/integration/` |

**Test fixtures are shared and realistic.** One seeded tenant with 3 classes, 4 quotas, 40
applications spread across every stage, 2 sibling pairs, 1 duplicate pair, 1 rejected document, 1
expired offer, 1 failed saga step. Every integration test runs against it, so a fixture that stops
representing reality breaks many tests at once rather than hiding.

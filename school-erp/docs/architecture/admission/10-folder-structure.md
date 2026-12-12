# D10 — Folder Structure

> Follows the conventions this codebase already uses, and the two module-boundary rules that
> produced live 500s when broken (`docs/architecture/iam/00-README.md` §0.6, enforced by CI guard
> G2). The brief's proposed layout is followed where it fits and corrected where it would break
> Next.js.

---

## 10.1 Two rules that shape everything below

**A `'use server'` module may export only async functions.** A Zod schema exported from `actions.ts`
arrives at the client as `undefined` and `zodResolver(undefined)` throws when the form opens. This
has already happened twice in this repo, in seven features, across 23 schemas. Therefore: schemas
live in `schema.ts`, never in `actions.ts`.

**A server component must not import a runtime value from a `'use client'` module.** It receives a
client-reference proxy. Therefore: constants, types and pure helpers live in modules with no
directive at all, importable from both sides.

Both are checked by `npm run ci:boundaries`.

---

## 10.2 The feature

```
src/features/admission/
│
├── constants.ts              no directive — shared by both runtimes
│     STAGE_CATEGORIES · CATEGORY_LABELS · STAGE_COLOURS · TRANSITION_KINDS
│     QUOTA_CODES · DOCUMENT_STATUSES · APPLICATION_STATUSES · SOURCES
│     stageCategoryOrder() · isTerminal() · slaState()
│
├── types.ts                  domain types; no runtime values
│     Lead · Application · Stage · Transition · SeatBucket · Offer
│     ApplicationWithRelations · PipelineGraph · RuleResult
│
├── schema.ts                 ALL Zod schemas — never in actions.ts
│     leadSchema · applicationSchema · wizardStepSchemas[]
│     transitionSchema · allocateSeatSchema · offerSchema
│     documentReviewSchema · marksEntrySchema · ruleSchema
│
├── actions/                  'use server' — async functions only
│   ├── leads.ts              createLead · updateLead · assignOwner · mergeLeads · convertToApplication
│   ├── applications.ts       createApplication · saveWizardStep · submitApplication
│   │                         withdrawApplication · requestAmendment
│   ├── transitions.ts        transition · bulkTransition · skipStage · revert
│   ├── documents.ts          uploadDocument · reviewDocument · waiveDocument · bulkVerify
│   ├── engagement.ts         logActivity · scheduleCounselling · bookVisit · checkInVisit
│   ├── assessment.ts         createSitting · allocateCandidates · saveMarks
│   │                         publishMerit · scheduleInterview · submitScores
│   ├── seats.ts              allocateSeat · releaseSeat · promoteFromWaitingList · setCapacity
│   ├── decisions.ts          requestApproval · approve · reject · issueOffer · acceptOffer
│   ├── payments.ts           recordPayment · initiateGatewayPayment · reconcileWebhook
│   ├── completion.ts         startCompletion · retryStep · skipStep · revertAdmission
│   └── settings.ts           savePipeline · publishPipeline · saveRule · saveQuota · saveWizard
│
├── queries/                  'server-only' — read paths
│   ├── leads.ts              listLeads · leadDetail · myWorklist · duplicateCandidates
│   ├── applications.ts       listApplications · applicationDetail · pipelineBoard
│   ├── documents.ts          verificationQueue · documentDetail
│   ├── assessment.ts         sittings · candidateRoster · meritList · interviewCalendar
│   ├── seats.ts              seatMatrix · quotaFill · waitingList · allocations
│   ├── decisions.ts          approvalQueue · offers
│   ├── completion.ts         completionQueue · failedSteps
│   ├── dashboard.ts          widget data resolvers
│   └── settings.ts           pipelines · rules · wizardConfig
│
├── services/                 'server-only' — the engines. No HTTP, no React.
│   ├── pipeline-engine.ts    resolveGraph · validateGraph · canTransition · applyEffects
│   ├── rule-engine.ts        evaluate · explain · test          ← ADR-A6
│   ├── seat-engine.ts        allocate · release · promote · project
│   ├── dedupe.ts             score · candidates · merge          ← §2.7
│   ├── completion-saga.ts    run · resume · compensate           ← ADR-A8
│   ├── numbering.ts          wraps the existing next_admission_number()
│   ├── merit.ts              rank · cutOff · composite
│   ├── student-factory.ts    application → student payload mapping
│   └── events.ts             emit('student.admitted', …)         ← ADR-A12
│
├── hooks/                    'use client'
│   ├── use-wizard.ts         step state, autosave, draft, conflict
│   ├── use-pipeline-board.ts drag, optimistic move, rollback
│   ├── use-marks-grid.ts     per-row autosave, keyboard grid
│   ├── use-document-queue.ts J/K/V/R navigation
│   └── use-saved-views.ts
│
├── components/               'use client' unless noted
│   ├── stage-badge.tsx · stage-stepper.tsx · next-action-card.tsx
│   ├── pipeline-board.tsx · pipeline-card.tsx · quick-view-drawer.tsx
│   ├── seat-matrix-grid.tsx · quota-bar.tsx
│   ├── document-viewer.tsx · field-comparison.tsx
│   ├── marks-grid.tsx · scoring-sheet.tsx
│   ├── transition-graph.tsx · rule-builder.tsx · rule-tester.tsx
│   ├── completion-checklist.tsx · approval-timeline.tsx
│   ├── activity-timeline.tsx · slot-picker.tsx
│   ├── duplicate-candidates.tsx
│   └── charts/ funnel.tsx · source-table.tsx · ageing-histogram.tsx
│
├── wizard/
│   ├── wizard-shell.tsx      stepper, progress, autosave indicator
│   ├── steps/                01-basic … 12-submit  (one file per step)
│   └── field-renderer.tsx    wizard_fields → controls, with conditions
│
├── reports/                  IAM M16 report definitions — data, not pages
│   ├── funnel.ts · sources.ts · registers.ts · seats.ts
│   ├── documents.ts · assessment.ts · finance.ts · statutory.ts
│   └── index.ts              ADMISSION_REPORTS registry
│
├── notifications/
│   ├── events.ts             ADMISSION_EVENTS — the typed catalogue (§2.6)
│   └── templates/            offer · admission-letter · hall-ticket · rejection · welcome
│
├── emails/                   React Email templates, when F5 lands
│   └── offer.tsx · acknowledgement.tsx · document-rejected.tsx · welcome.tsx
│
├── settings/
│   ├── pipeline-editor.tsx · wizard-editor.tsx · rule-editor.tsx
│   ├── quota-editor.tsx · approval-matrix.tsx · public-form-builder.tsx
│   └── schema.ts             settings-specific Zod
│
├── portal/                   the applicant-facing surface (ADR-A9)
│   ├── components/           tracker · document-upload · offer-card · payment
│   └── queries.ts            narrow, own-row-only reads
│
└── audit.ts                  registered event keys for the IAM withAudit() wrapper
```

---

## 10.3 Deviations from the brief's proposed layout, and why

| Brief | Here | Reason |
|---|---|---|
| `actions/` and `validators/` as siblings | `actions/` + a single `schema.ts` | Zod schemas *are* the validators. Two directories for one concern guarantees drift, and a schema in `actions/` is the crash described in §10.1 |
| `mobile/` directory | No such directory | Next.js App Router has one component tree. Responsive behaviour is CSS and layout choices (`06-ui-layouts.md` §6.9), not a parallel implementation. A `mobile/` folder is two codebases that diverge in a month |
| `shared/` inside the feature | `constants.ts` + `types.ts` at the root | A `shared/` folder inside a single feature is a folder named "miscellaneous". The two things genuinely shared across runtimes are constants and types; naming them exactly is better than a catch-all |
| `emails/` and `notifications/` merged | Kept separate | `notifications/` is the event catalogue and routing (works today, in-app). `emails/` is rendering, and is dead code until F5. Separating them means the blocked half is visibly blocked |
| `reports/` as pages | `reports/` as definitions | The IAM M16 engine renders reports from definitions. A report here is ~40 lines of config, not a route |

---

## 10.4 Routes

```
src/app/(dashboard)/admission/
├── page.tsx                            dashboard
├── pipeline/page.tsx                   + pipeline-view.tsx
├── leads/
│   ├── page.tsx · leads-table.tsx
│   ├── [id]/page.tsx
│   └── import/page.tsx
├── applications/
│   ├── page.tsx · applications-table.tsx
│   ├── new/page.tsx                    walk-in quick capture
│   └── [id]/
│       ├── layout.tsx                  header + tabs (shared shell)
│       ├── page.tsx                    → overview
│       ├── form/page.tsx
│       ├── documents/page.tsx
│       ├── assessment/page.tsx
│       ├── fees/page.tsx
│       ├── timeline/page.tsx
│       ├── audit/page.tsx
│       └── edit/page.tsx               the wizard
├── engagement/{followups,counselling,visits}/page.tsx
├── documents/verification/page.tsx
├── assessment/
│   ├── tests/page.tsx · tests/[id]/{page,marks,merit,hall-tickets}.tsx
│   ├── interviews/page.tsx · interviews/[id]/page.tsx
│   └── panels/page.tsx
├── seats/{page,quotas,allocations,waiting-list}.tsx
├── decisions/{approvals,offers,rejections}/page.tsx
├── fees/payments/page.tsx
├── onboarding/{page,failed}/page.tsx · [id]/{page,preview,letter,id-card}.tsx
├── reports/page.tsx · [key]/page.tsx
└── settings/{pipelines,rules,documents,capacity,exam,approvals,
             numbering,templates,notifications,public-form,
             custom-fields,sources}/page.tsx

src/app/(public)/apply/[schoolCode]/
├── page.tsx · thanks/page.tsx · status/page.tsx

src/app/(portal)/portal/
├── layout.tsx                          applicant shell — different chrome, different auth
├── page.tsx
└── [id]/{page,form,documents,payments,offer}/page.tsx
```

**`applications/[id]/layout.tsx` holds the header and tabs**, so the identity block, stage badge,
blocker and primary action render once and the tab routes fetch only their own data (NR-3).

**Three route groups, three shells.** `(dashboard)` is staff. `(public)` is anonymous and must not
load the dashboard chrome or any tenant context. `(portal)` is an authenticated applicant with its
own navigation and its own middleware — ADR-A9 in file-system form.

---

## 10.5 Supporting locations

```
src/types/database.ts        adm.* row types + RPC signatures (hand-maintained, as today)
src/lib/admission/           nothing. If it is admission logic it lives in the feature.

supabase/migrations/         0022_adm_schema.sql … 0033_adm_portal.sql   (§12.4)
supabase/functions/
├── admission-payment-webhook/    gateway callback; idempotent on gateway_payment_id
├── admission-seat-reaper/        expire holds, promote waiting list  (A-10, A-12, A-13)
└── admission-sla-sweep/          flag breaches, escalate             (A-2, A-3)

scripts/ci/
└── admission-pipeline-check.mjs  validates every seeded pipeline template's graph

docs/architecture/admission/       this set
```

---

## 10.6 Conventions

| Concern | Rule |
|---|---|
| Server actions | Return `ActionResult<T>`, never throw across the boundary. Use `auditedAction()` with a registered event (IAM ADR-I8) |
| Queries | `import 'server-only'`; call `requirePage()` first; return plain data, never a Supabase builder |
| Services | Pure of HTTP and React. Take a client, return data. Testable without a request |
| Schemas | One `schema.ts` per feature, imported by both the form and the action. One declaration, two enforcement points |
| Components | `'use client'` only where interactivity requires it. Lists and detail shells stay server components |
| Naming | Files kebab-case, components PascalCase, hooks `use-*`, actions verb-first (`allocateSeat`) |
| Tests | `services/*.test.ts` for the engines — pipeline, rules, seats, dedupe, merit. These five have real logic and no UI, so they are where unit tests pay |
| Errors | Typed codes (`SEAT_UNAVAILABLE`, `RULE_BLOCKED`, `TRANSITION_NOT_ALLOWED`) mapped to sentences in one place |

---

## 10.7 What is deliberately not here

| Absent | Why |
|---|---|
| `transport/`, `library/` | Not this module's job (ADR-A12). Admission emits an event |
| A second audit trail | IAM's, via `withAudit()` (ADR-A11) |
| A second permission system | `iam.can()` |
| A charting library | Small SVG components in `components/charts/` |
| A workflow-engine dependency | The pipeline engine is ~400 lines and closed-vocabulary. A general workflow engine is a much larger surface for a much smaller need |
| A state-management library | Server components plus URL state plus TanStack Query for the interactive grids |

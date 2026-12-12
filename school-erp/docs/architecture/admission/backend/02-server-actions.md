# 02 — Server Actions and API Contracts

Forty actions. Every one follows the template in `01-architecture.md` §1.6 — session, validate,
permit, one service call, revalidate, translate. What varies is the contract, so that is what is
specified.

Notation: `resource:verb` is the IAM permission required. All return `ActionResult<T>`.

---

## 2.1 Leads

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `createLead` | `LeadInput` | `Lead` | `admission.leads:create` | Runs dedupe; blocks at score ≥ 60 with candidates in `details` |
| `updateLead` | `{id, patch, version}` | `Lead` | `admission.leads:edit` | Optimistic-lock conflict → `CONFLICT` |
| `deleteLead` | `{id, reason}` | `void` | `admission.leads:delete` | Soft delete |
| `restoreLead` | `{id}` | `Lead` | `admission.leads:restore` | Within the retention window |
| `assignLead` | `{ids[], ownerId}` | `{updated}` | `admission.leads:edit` | Bulk-capable |
| `mergeLeads` | `{survivorId, mergedId, fieldChoices}` | `MergeResult` | `admission.leads:delete` | RPC; carries activities, documents, payments |
| `linkSibling` | `{leadId, studentId}` | `Lead` | `admission.leads:edit` | Prefills family data |
| `convertLead` | `{leadId, classId, sessionId, quota}` | `Application` | `admission.applications:create` | The lead survives (ADR-A2) |
| `logActivity` | `ActivityInput` | `Activity` | `admission.engagement:create` | Call, note, email, meeting |
| `setFollowUp` | `{ids[], date \| null}` | `{updated}` | `admission.engagement:edit` | **`null` is valid** — reference parity §13.9 |

**`createLead` returns candidates rather than throwing.** A duplicate is an expected outcome that
needs a decision, not an error:

```ts
{ ok: false, code: 'DUPLICATE_SUSPECTED', message: 'Rohan Sharma has the same phone number…',
  details: { candidates: [{ id, name, phone, stage, ageDays, score, signals }] } }
```

---

## 2.2 Applications

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `createApplication` | `ApplicationInput` | `Application` | `admission.applications:create` | Status `draft` |
| `saveDraft` | `{id, step, values, version}` | `{savedAt, version}` | `admission.applications:edit` | **Bypasses validation** — a half-typed phone must save |
| `submitApplication` | `{id}` | `Application` | `admission.applications:edit` | Full validation + rules + dedupe; assigns `application_no` |
| `updateApplication` | `{id, patch, version}` | `Application` | `admission.applications:edit` | Post-submit critical fields route via `requestAmendment` |
| `requestAmendment` | `{id, fieldPath, newValue, reason}` | `Amendment` | `admission.applications.amend:create` | Critical fields need approval |
| `decideAmendment` | `{id, decision, comment}` | `Amendment` | `admission.applications.amend:approve` | Re-runs affected rules |
| `withdrawApplication` | `{id, reason}` | `Application` | `admission.applications:delete` | Releases the seat, promotes the list |
| `archiveApplication` | `{id, reason}` | `void` | `admission.applications:delete` | Soft delete |
| `restoreApplication` | `{id}` | `Application` | `admission.applications:restore` | |
| `cloneApplication` | `{id, forSibling?}` | `Application` | `admission.applications:create` | Copies family, address, previous school — not the child |
| `assignOwner` | `{ids[], ownerId}` | `{updated}` | `admission.applications:edit` | |

**`saveDraft` returns `{savedAt, version}`, not the row.** The wizard autosaves on every field blur;
returning a 40-field object each time is bandwidth for nothing. The version is needed for conflict
detection.

**`cloneApplication({forSibling: true})` is the reference's biggest data-entry saving** — the sibling
case where a parent otherwise types everything twice.

---

## 2.3 Transitions

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `transition` | `{applicationId, toStageId, reason?}` | `Application` | per-transition | RPC; guards, effects, history, events in one transaction |
| `bulkTransition` | `{ids[], toStageId, reason?}` | `BulkResult` | per-transition | **Per-record results** |
| `skipStage` | `{applicationId, stageId, reason}` | `Application` | `admission.applications:approve` | Only where `allow_skip`; audited |
| `revertDecision` | `{applicationId, toStageId, reason}` | `Application` | `admission.decisions:restore` | From a terminal state; needs approval |

**The permission is per-transition**, read from `pipeline_transitions.permission` — the pipeline is
data (ADR-A1), so its permissions are too. The action resolves the transition first, then checks
what that transition requires.

```ts
export interface BulkResult {
  succeeded: number;
  failed: number;
  results: Array<{ id: string; ok: boolean; code?: string; message?: string }>;
}
```

**Never "some records failed".** `ux/03-screens-core.md` S2 requires *"14 moved. 4 could not: 2
missing documents, 2 lack permission."* — which needs a per-record array, so the contract carries it.

---

## 2.4 Documents

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `requestUploadUrl` | `{applicationDocumentId, fileName, mimeType, sizeBytes}` | `{url, path, fileId}` | `admission.documents:edit` | Validates type and size **before** issuing |
| `confirmUpload` | `{fileId, checksum}` | `Document` | `admission.documents:edit` | Creates the row, queues the scan |
| `verifyDocument` | `{documentId, fileId, findings?}` | `Document` | `admission.documents:approve` | |
| `rejectDocument` | `{documentId, reasonCode, reason, notify}` | `Document` | `admission.documents:reject` | Reason is **mandatory**, sent verbatim |
| `requestReupload` | `{documentId, reason}` | `Document` | `admission.documents:reject` | Rejection variant, keeps it open |
| `waiveDocument` | `{documentId, reason}` | `Document` | `admission.documents:approve` | Routes for approval |
| `bulkVerify` | `{documentIds[]}` | `BulkResult` | `admission.documents:approve` | One confirmation listing all |
| `bulkReject` | `{documentIds[], reasonCode, reason}` | `BulkResult` | `admission.documents:reject` | Each notification names its own document |
| `markPhysicalReceipt` | `{documentId, originalSeen}` | `Document` | `admission.documents:edit` | Counter submission, no file |

**`requestUploadUrl` validates before issuing.** A signed URL handed out for a 40 MB `.exe` is a
wasted round trip and an upload that fails after the parent waited for it.

---

## 2.5 Engagement and assessment

| Action | Input | Returns | Permission |
|---|---|---|---|
| `scheduleCounselling` | `{applicationId?, leadId?, counsellorId, at, mode}` | `Session` | `admission.engagement:create` |
| `completeCounselling` | `{id, outcome, concerns[], notes, nextActionOn?}` | `Session` | `admission.engagement:edit` |
| `bookVisit` | `{applicationId?, leadId?, slotId, partySize}` | `Visit` | `admission.engagement:create` |
| `checkInVisit` | `{id}` | `Visit` | `admission.engagement:edit` |
| `createSitting` | `SittingInput` | `Sitting` | `admission.assessment:create` |
| `allocateCandidates` | `{sittingId, applicationIds[]}` | `BulkResult` | `admission.assessment:edit` |
| `saveMarks` | `{candidateId, marks: Record<subjectId, number\|null>, absent?}` | `{savedAt, total, percent}` | `admission.assessment:edit` |
| `publishMerit` | `{sittingId, cutOffPercent}` | `{ranked, qualified}` | `admission.assessment:approve` |
| `scheduleInterview` | `{applicationId, panelId, at, venue}` | `Interview` | `admission.assessment:create` |
| `submitScores` | `{interviewId, scores, recommendation, remarks}` | `Interview` | `admission.assessment:edit` |

**`saveMarks` is per candidate, not per sitting**, and returns the recomputed total. That is what
makes per-row autosave possible in the marks grid (`ux/04-screens-process.md` S6) — a panel losing an
hour of scores is unrecoverable, so the write granularity has to match the UI's save granularity.

**`publishMerit` takes the cut-off as an argument** rather than reading settings, so the published
list records the cut-off that applied at publication (`../db/03-schema-process.md` §3.7).

---

## 2.6 Seats and decisions

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `allocateSeat` | `{applicationId, quotaCode, holdHours?}` | `Allocation \| WaitlistEntry` | `admission.seats:approve` | Returns either — waitlisting is not an error |
| `releaseSeat` | `{allocationId, reason}` | `void` | `admission.seats:edit` | Triggers promotion |
| `promoteFromWaitingList` | `{waitingListId, reason?}` | `Allocation` | `admission.seats:approve` | Out-of-rank needs a reason + approval |
| `setCapacity` | `{sessionId, classId, totalSeats, buffer}` | `Capacity` | `admission.seats:configure` | Warns below current allocations |
| `setQuotas` | `{capacityId, quotas[]}` | `Quota[]` | `admission.seats:configure` | Deferred constraint permits redistribution |
| `requestApproval` | `{entityType, entityId, ruleId?, reason}` | `Request` | contextual | |
| `approve` | `{requestId, comment?, signature?}` | `Request` | `admission.decisions:approve` | Self-approval blocked in DB |
| `reject` | `{requestId, comment}` | `Request` | `admission.decisions:reject` | Comment ≥ 10 chars |
| `delegateApproval` | `{requestId, toProfileId, until}` | `Request` | `admission.decisions:share` | Time-boxed |
| `issueOffer` | `{applicationId, amountDue, respondBy, concession?}` | `Offer` | `admission.decisions:approve` | Renders the letter |
| `acceptOffer` | `{offerId}` | `Offer` | applicant or staff | |
| `declineOffer` | `{offerId, reason}` | `Offer` | applicant or staff | Releases the seat |

**`allocateSeat` returns a union, not an error, when full.** The allocator returns null in that case
(`../db/04-schema-decision-money.md` §4.3); the action turns it into a waiting-list entry and a
message. Forcing the caller to catch an exception for the normal "class is full" case produces code
that catches too much.

---

## 2.7 Money and completion

| Action | Input | Returns | Permission | Notes |
|---|---|---|---|---|
| `recordPayment` | `{applicationId, kind, amount?, mode, reference?, bank?}` | `Payment` | `admission.fees:create` | **`amount` is optional and ignored** unless overriding |
| `overrideFeeAmount` | `{applicationId, amount, reason}` | `void` | `admission.fees:configure` | Reference parity §13.9 |
| `initiateGatewayPayment` | `{applicationId, kind}` | `{orderId, gatewayPayload}` | `admission.fees:create` | |
| `reconcileWebhook` | provider payload | `void` | none — signature-verified | Idempotent on `gateway_payment_id` |
| `markChequeCleared` | `{paymentId, clearedAt}` | `Payment` | `admission.fees:approve` | Confirms the seat |
| `deletePayment` | `{paymentId, reason}` | `void` | `admission.fees:delete` | Soft; red audit event |
| `refundPayment` | `{paymentId, amount, reason}` | `Payment` | `admission.fees:approve` | A new row, never an edit |
| `generateReceipt` | `{paymentId, templateId?}` | `{documentId, url}` | `admission.fees:print` | Falls back to the seeded receipt |
| `startCompletion` | `{applicationId}` | `Step[]` | `admission.onboarding:approve` | Creates the saga |
| `retryStep` | `{stepId}` | `Step` | `admission.onboarding:edit` | |
| `skipStep` | `{stepId, reason}` | `Step` | `admission.onboarding:approve` | Optional steps only |
| `revertAdmission` | `{applicationId, reason}` | `Application` | `admission.onboarding:restore` | Principal approval; critical audit |

**`recordPayment` ignores a client-supplied amount by default.** The configured fee is authoritative
(reference parity §13.9); a clerk cannot collect ₹2,000 where the fee is ₹2,500. Overriding is a
separate, permissioned action with a reason.

**`reconcileWebhook` takes no session.** It is called by the gateway, verified by signature, and
idempotent on `gateway_payment_id`. It is the only action in the module without an authenticated
caller, and it is therefore the one with the most careful input handling (§08.4).

---

## 2.8 Settings and bulk

| Action | Input | Returns | Permission |
|---|---|---|---|
| `savePipeline` | `PipelineDraft` | `Version` | `admission.settings:configure` |
| `publishPipeline` | `{versionId}` | `Version` | `admission.settings:configure` |
| `saveRule` | `RuleInput` | `Rule` | `admission.settings:configure` |
| `testRule` | `{rule, applicationId}` | `RuleTestResult` | `admission.settings:view` |
| `saveTemplate` | `TemplateInput` | `Template` | `admission.settings:configure` |
| `restoreTemplateVersion` | `{templateId, version}` | `{html, pageSize}` | `admission.settings:configure` |
| `saveMergeField` | `MergeFieldInput` | `MergeField` | `admission.settings:configure` |
| `saveWizardConfig` | `WizardConfig` | `WizardConfig` | `admission.settings:configure` |
| `saveDocumentType` | `DocumentTypeInput` | `DocumentType` | `admission.settings:configure` |
| `saveNumbering` | `NumberingInput` | `Settings` | `admission.settings:configure` |
| `bulkImport` | `{batchId, mapping, duplicatePolicy}` | `ImportResult` | `admission.leads:import` |
| `rollbackImport` | `{batchId, reason}` | `{reverted}` | `admission.leads:import` |
| `bulkExport` | `{scope, filters, format, columns}` | `{jobId} \| {url}` | `*:export` |

**`publishPipeline` refuses on a bad graph** and names the consequence: *"14 applications are in
Counselling. Move them, or keep the stage."* (`ux/05-screens-admin.md` S14).

**`restoreTemplateVersion` returns HTML rather than writing.** The designer loads it into the editor;
the user must still save. That is what makes a restore reversible by simply not saving (§14.7).

---

## 2.9 Query contracts

Reads go through `queries/`, not actions (§1.8), but their parameter shapes are part of the API.

```ts
export interface ListQuery {
  // filter
  sessionId: string;
  stageIds?: string[];
  categories?: StageCategory[];
  classIds?: string[];
  quotaCodes?: string[];
  sourceIds?: string[];
  ownerIds?: string[];
  statuses?: ApplicationStatus[];
  tagIds?: string[];
  followUp?: 'all' | 'today' | 'overdue' | 'upcoming' | 'on';   // §13.9
  followUpOn?: string;                                          // when followUp = 'on'
  createdFrom?: string; createdTo?: string;
  search?: string;
  // sort
  sort?: 'stage_entered_at' | 'created_at' | 'submitted_at' | 'name' | 'days_in_stage' | 'sla_due_at';
  dir?: 'asc' | 'desc';
  // page — cursor OR offset, never both
  cursor?: string;
  page?: number;
  perPage?: 10 | 25 | 50 | 100;
}

export interface Page<T> {
  rows: T[];
  nextCursor: string | null;
  total: number | null;       // null when estimated
  totalIsEstimate: boolean;
  appliedFilters: Record<string, unknown>;   // echoed back for the chip row and for print
}
```

**`appliedFilters` is echoed back deliberately.** The filter chips render from it, and the print
header states it (`ux/01-design-system.md` §1.11) — a printout without its filters is a picture of
some numbers.

**`totalIsEstimate`** so the UI can show `~12,400` rather than a wrong precise number
(`../db/08-performance-and-scale.md` §8.1).

**Cursor and offset are mutually exclusive**, validated by the schema. Accepting both invites a
caller to send a cursor and a page and get a silently wrong result.

---

## 2.10 Idempotency

Actions that can be double-submitted carry an idempotency key.

```ts
export interface Idempotent { idempotencyKey?: string; }
```

| Action | Key | Window |
|---|---|---|
| `submitApplication` | `application_id` | Permanent — status guard |
| `recordPayment` | Client-supplied UUID | 24 h |
| `reconcileWebhook` | `gateway_payment_id` | Permanent — unique index |
| `allocateSeat` | `application_id` | Permanent — partial unique index |
| `startCompletion` | `application_id` | Permanent — unique step rows |
| `issueOffer` | `application_id` | Permanent — one live offer |
| `bulkImport` | `batch_id` | Permanent |

**Most are enforced by a database constraint rather than a key**, which is stronger — a key is a
convention the client must remember, an index is a fact. The client-supplied key is used only where
no natural constraint exists, which is a counter payment that could legitimately repeat.

---

## 2.11 Rate limits

| Action group | Limit | Scope |
|---|---|---|
| Public enquiry submit | 5/hour, 20/hour | IP, school |
| Portal document upload | 30/hour | Applicant |
| Portal OTP request | 5/hour | Phone |
| Search | 60/min | User |
| Export | 10/hour | User |
| Bulk operations | 20/hour | User |
| Gateway webhook | 1000/min | Provider IP allow-list |
| Everything else | 300/min | User |

Enforced at the edge and again in the database for the public paths, because the edge is bypassable
if a URL leaks.

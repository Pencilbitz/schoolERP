# 05 — Events, Automations, and the Workflow

---

## 5.1 Why events at all

The alternative is that `submitApplication` sends the acknowledgement email, creates the document
checklist, starts the SLA clock, writes the audit row and updates the dashboard counter — inline.
Then `importLeads` needs four of those five, `submitViaPortal` needs all five plus one more, and the
three implementations drift.

Events give one publisher and many subscribers, so adding "notify the counsellor" is a new handler
rather than an edit to five call sites.

**The rule that keeps this from becoming untraceable** (IAM ADR-I11): an event is **emitted inside
the producer's transaction** and **delivered outside it**. An SMTP outage can never fail an
admission; a rolled-back transaction can never send an email for something that did not happen.

```
service → tx { write rows; insert into event_outbox } → commit
                                                          ↓
                                          worker → handlers → side effects
```

---

## 5.2 The event catalogue

Typed, exhaustive, and the single source for notifications, audit and realtime.

```ts
export const ADMISSION_EVENTS = {
  // lead
  'admission.lead.created':            {} as { leadId: string; sourceId?: string },
  'admission.lead.assigned':           {} as { leadId: string; ownerId: string; byId: string },
  'admission.lead.merged':             {} as { survivorId: string; mergedId: string },
  'admission.lead.converted':          {} as { leadId: string; applicationId: string },
  'admission.lead.lapsed':             {} as { leadId: string; days: number },
  // application
  'admission.application.created':     {} as { applicationId: string; via: AppliedVia },
  'admission.application.submitted':   {} as { applicationId: string; applicationNo: string },
  'admission.application.stage_changed': {} as {
     applicationId: string; from: string; to: string; category: StageCategory; reason?: string },
  'admission.application.withdrawn':   {} as { applicationId: string; reason: string },
  'admission.application.amended':     {} as { applicationId: string; field: string; critical: boolean },
  'admission.application.sla_breached':{} as { applicationId: string; stage: string; overdueHours: number },
  // documents
  'admission.document.uploaded':       {} as { documentId: string; fileId: string },
  'admission.document.verified':       {} as { documentId: string; byId: string },
  'admission.document.rejected':       {} as { documentId: string; reasonCode: string; reason: string },
  'admission.document.all_verified':   {} as { applicationId: string },
  'admission.document.expiring':       {} as { documentId: string; expiresOn: string },
  // assessment
  'admission.exam.scheduled':          {} as { candidateId: string; sittingId: string },
  'admission.exam.marks_entered':      {} as { candidateId: string; percent: number },
  'admission.exam.published':          {} as { sittingId: string; qualified: number; cutOff: number },
  'admission.interview.scheduled':     {} as { interviewId: string; at: string },
  'admission.interview.completed':     {} as { interviewId: string; recommendation: string },
  // seats
  'admission.seat.allocated':          {} as { allocationId: string; applicationId: string; quota: string },
  'admission.seat.released':           {} as { allocationId: string; reason: string },
  'admission.seat.hold_expired':       {} as { allocationId: string },
  'admission.waitlist.added':          {} as { applicationId: string; rank: number; quota: string },
  'admission.waitlist.promoted':       {} as { applicationId: string; fromRank: number },
  'admission.quota.filled':            {} as { capacityId: string; quota: string },
  'admission.class.near_capacity':     {} as { classId: string; fillPercent: number },
  // decision
  'admission.approval.requested':      {} as { requestId: string; entityType: string },
  'admission.approval.approved':       {} as { requestId: string; stepNo: number },
  'admission.approval.rejected':       {} as { requestId: string; reason: string },
  'admission.approval.escalated':      {} as { requestId: string; toRoleId: string },
  'admission.offer.issued':            {} as { offerId: string; respondBy: string; amount: number },
  'admission.offer.viewed':            {} as { offerId: string },
  'admission.offer.accepted':          {} as { offerId: string },
  'admission.offer.declined':          {} as { offerId: string; reason: string },
  'admission.offer.expiring':          {} as { offerId: string; hoursLeft: number },
  'admission.offer.expired':           {} as { offerId: string },
  // money
  'admission.payment.recorded':        {} as { paymentId: string; amount: number; kind: string },
  'admission.payment.failed':          {} as { paymentId: string; reason: string },
  'admission.payment.refunded':        {} as { paymentId: string; amount: number },
  'admission.payment.deleted':         {} as { paymentId: string; reason: string },
  'admission.fee.cleared':             {} as { applicationId: string },
  // completion
  'admission.completion.started':      {} as { applicationId: string },
  'admission.completion.step_done':    {} as { applicationId: string; stepKey: string },
  'admission.completion.step_failed':  {} as { applicationId: string; stepKey: string; error: string },
  'admission.completion.blocked':      {} as { applicationId: string; stepKey: string; reason: string },
  'admission.completed':               {} as { applicationId: string; studentId: string },
  'admission.reverted':                {} as { applicationId: string; reason: string },
  // integration boundary (ADR-A12)
  'student.admitted':                  {} as {
     studentId: string; applicationId: string; classId: string; sectionId?: string;
     requirements: Array<{ kind: string; detail: unknown }> },
} as const;

export type AdmissionEvent = keyof typeof ADMISSION_EVENTS;
export type EventPayload<E extends AdmissionEvent> = typeof ADMISSION_EVENTS[E];
```

**52 events.** `student.admitted` is deliberately not namespaced under `admission.` — it is the
integration contract other modules subscribe to (ADR-A12), and it carries the declared transport,
library and hostel requirements so those modules can act when they exist.

---

## 5.3 Emission

```ts
export async function emit<E extends AdmissionEvent>(
  ctx: Ctx, event: E, payload: EventPayload<E>, opts?: { dedupeKey?: string }
): Promise<void>
```

Writes to `adm.event_outbox` **in the same transaction as the state change**. For RPC-based
transitions the insert happens inside the database function; for service-level emissions it is the
last statement before commit.

```sql
create table adm.event_outbox (
  id           bigint generated always as identity,
  school_id    uuid not null references public.schools(id) on delete cascade,
  event_key    text not null,
  payload      jsonb not null,
  entity_type  text, entity_id uuid,
  actor_id     uuid, actor_kind text not null default 'user',
  request_id   text,
  dedupe_key   text,
  occurred_at  timestamptz not null default now(),
  processed_at timestamptz,
  attempts     smallint not null default 0,
  last_error   text,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create unique index uq_event_dedupe on adm.event_outbox (school_id, dedupe_key)
  where dedupe_key is not null;
```

`dedupe_key` prevents a retried service call emitting twice — `offer_expiring:{offerId}:48h` fires
once however many times the sweep runs.

---

## 5.4 Handlers

```ts
export const handlers: Partial<Record<AdmissionEvent, EventHandler[]>> = {
  'admission.application.submitted': [
    instantiateDocumentChecklist,   // idempotent
    assignOwnerIfUnassigned,
    startSlaClock,
    notifyApplicantAcknowledgement,
    notifyCounsellorAssigned,
    markMetricsDirty,
  ],
  'admission.document.all_verified': [
    autoAdvanceIfConfigured,
    notifyApplicant,
  ],
  'admission.offer.expired': [
    releaseSeat,
    promoteWaitingList,             // → emits admission.waitlist.promoted
    notifyApplicantAndOwner,
  ],
  'admission.completed': [
    emitStudentAdmitted,            // the integration boundary
    notifyParentWelcome,
    markMetricsDirty,
  ],
};
```

**Every handler is idempotent** — at-least-once delivery is the only guarantee. `instantiate
DocumentChecklist` upserts on `(application_id, name)`; `startSlaClock` is a no-op if already set.

**A handler failure does not block its siblings.** Each runs independently, with its own retry; a
failing SMS provider must not stop the checklist being created.

**Handlers may emit.** `promoteWaitingList` emits `admission.waitlist.promoted`, which notifies. Depth
is capped at 5 with a cycle guard, and a cycle is a logged error rather than a stack overflow.

---

## 5.5 The workflow the brief specifies

```
Application Submitted → Documents Pending → Verification Complete → Interview Scheduled
→ Interview Completed → Approval Pending → Approved → Payment Pending → Payment Complete
→ Student Generated → Parent Generated → Credentials Sent → Admission Complete
```

**This is one pipeline configuration, not the engine.** The stage machine is data (ADR-A1); the
sequence above is what the default template produces. A school that skips interviews deletes a stage
and the chain re-links, because each step is `event → handler → transition` rather than a hard-coded
sequence.

| Step | Trigger | Handler | Emits |
|---|---|---|---|
| Application submitted | `submitApplication` | Instantiate checklist, assign, SLA, acknowledge | `application.submitted` |
| Documents pending | checklist created | Notify applicant with the list | `document.requested` |
| Verification complete | last mandatory verified | Auto-advance if configured | `document.all_verified` |
| Interview scheduled | transition into `interview` | Allocate slot, notify panel and applicant | `interview.scheduled` |
| Interview completed | `min_panelists` submitted | Compute composite, advance | `interview.completed` |
| Approval pending | transition into `approval` | Route by the matrix, notify approvers | `approval.requested` |
| Approved | final approver decides | Allocate/confirm seat, issue offer, render letter | `approval.approved`, `offer.issued` |
| Payment pending | offer issued | Notify with amount and deadline; schedule reminders | — |
| Payment complete | balance reaches zero | Advance, unblock completion | `fee.cleared` |
| Student generated | `startCompletion` | Saga step 1 — **the commit point** | `completion.step_done` |
| Parent generated | step 1 done | Saga step 2 — invitation, not a password | `completion.step_done` |
| Credentials sent | step 2 done | Invitation email/SMS | — |
| Admission complete | all mandatory steps done | Close SLA, final audit, integration event | `admission.completed`, `student.admitted` |

---

## 5.6 Automations

The twenty from `../02-lifecycle.md` §2.5, mapped to their mechanism. **Trigger** = database trigger,
**Handler** = event handler, **Job** = scheduled Edge Function.

| # | Automation | Mechanism |
|---:|---|---|
| A-1 | Stage entered → SLA clock, owner assignment | Trigger + handler |
| A-2 | SLA breached 1× → amber, notify owner | Job (15 min) |
| A-3 | SLA breached 2× → red, notify manager | Job |
| A-4 | Lead untouched N days → lapsed | Job (daily) |
| A-5 | Follow-up date reached → worklist at 07:00 local | Job, **tenant timezone** |
| A-6 | Document uploaded → under review, notify queue | Handler |
| A-7 | Document rejected → notify applicant with the reason | Handler |
| A-8 | All mandatory verified → auto-advance | Handler |
| A-9 | Sitting marks complete → rank, cut-off, bulk advance | Handler |
| A-10 | **Seat released → promote rank 1** | Handler + job |
| A-11 | Offer deadline in 48 h → remind | Job |
| A-12 | Offer deadline passed → lapse, release, promote | Job (5 min) |
| A-13 | Seat hold expired → release, return to verification | Job (5 min) |
| A-14 | Payment received → mark, auto-advance if unblocked | Handler + webhook |
| A-15 | Saga step failed → retry ×3, then flag | Handler + job |
| A-16 | Completed → emit `student.admitted` | Handler |
| A-17 | Class 90% full → notify head | Trigger → event |
| A-18 | Quota filled → stop offering it publicly | Trigger → event |
| A-19 | Duplicate suspected on create → block with candidates | Service, inline |
| A-20 | Admission window closed → waitlist lapses, funnel snapshot | Job (daily) |

**A-10 is the one that pays for the module.** Automatic promotion on release is the difference
between a seat refilling in an hour and refilling in three weeks.

**A-5 runs in the tenant's timezone.** "07:00" computed in UTC delivers an Indian counsellor's
worklist at 12:30 pm.

---

## 5.7 Job design

Five Edge Functions on `pg_cron` (`../db/07-realtime-storage-queues.md` §7.6). Four rules:

1. **Batched and jittered.** 5,000 tenants in a tight loop monopolises a connection; batches of 100
   with a small delay, prioritising tenants active in the last 24 hours.
2. **Idempotent.** Every job can run twice. `promoteWaitingList` guards on `promoted_at is null`
   inside the transaction, so a double run promotes once.
3. **Bounded.** Every job has a max runtime and a max batch. Exceeding it logs and continues next
   cycle rather than running for an hour.
4. **Observable.** Each run writes `job_runs` with counts and duration; a job that processes zero
   rows for 24 hours alerts, because silence is indistinguishable from success.

---

## 5.8 Ordering and consistency

**Events are ordered per entity, not globally.** The outbox is claimed with `for update skip locked`,
so two workers may process two applications concurrently — but a single application's events are
serialised by claiming on `entity_id`:

```sql
select * from adm.event_outbox
 where processed_at is null
   and entity_id not in (select entity_id from adm.event_outbox
                          where processing_started_at is not null and processed_at is null)
 order by occurred_at
 limit 50
 for update skip locked;
```

Without this, `stage_changed → document.all_verified` can be delivered out of order and the
auto-advance handler acts on a stage the record has already left.

**Handlers must tolerate stale reads.** A handler re-reads the entity rather than trusting the
payload for anything it will act on — by the time it runs, the record may have moved.

# 06 — Notifications, Delivery, Queues

> **Blocked on F5.** In-app notification works today. There is no outbound email, SMS, WhatsApp or
> push anywhere in this product. Sixteen of the events below are mandatory (`../02-lifecycle.md`
> §2.6), so the module is not shippable to a real school without it — and the Indian DLT registration
> inside it has a **3–6 week external lead time**. It is a week-one action item, not a phase-5 one.

---

## 6.1 Pipeline

```
event → notification.rules → recipients × channels → outbox rows
      → worker claims (skip locked) → render → adapter → provider
      → delivery_log (queued → sending → sent → delivered | bounced | failed)
      → provider webhook updates status
```

Five decisions are separated so each can change alone: **who** (recipient resolution), **whether**
(policy and suppression), **which channel**, **what** (template), **how** (adapter).

---

## 6.2 Recipient resolution

```ts
export type Recipient =
  | { kind: 'applicant'; applicationId: string }
  | { kind: 'parent'; applicationId: string; role?: 'father' | 'mother' | 'guardian' }
  | { kind: 'profile'; profileId: string }
  | { kind: 'role'; roleId: string; orgUnitId?: string }
  | { kind: 'owner'; entityId: string }
  | { kind: 'manager_of'; profileId: string }
  | { kind: 'external'; address: string };
```

**Resolved at send time, never frozen at rule-creation time.** A rule that says "notify the
verifier role" must reach whoever holds that role today. Freezing addresses means a staff member who
left last year still receives applicant data.

`parent` resolves to the application's **primary contact** unless a role is named — the one party row
with `is_primary_contact`, which the schema makes unique per application.

`manager_of` walks the IAM M5 reporting line for escalations.

---

## 6.3 Channel selection

```ts
export interface NotificationRule {
  event: AdmissionEvent;
  recipients: Recipient[];
  channels: Channel[];          // ordered: preferred first
  templateKey: string;
  isMandatory: boolean;         // not opt-out-able
  respectQuietHours: boolean;
  fallback?: Channel;           // when the preferred one fails permanently
}
```

Resolution order:

1. **Mandatory events ignore preference, policy and quiet hours.** "Your document was rejected" is
   not engagement messaging.
2. Otherwise: tenant policy → user preference → per-event override.
3. Suppression list always wins — a bounced address or an opted-out number is never sent to, even
   for a mandatory event. It is logged as `suppressed` so support can see why nothing arrived.
4. In-app is always written, on every event, regardless of channel outcome. It is the fallback of
   last resort and it costs one row.

**Quiet hours (default 21:00–07:00 tenant time)** delay non-mandatory sends to the next window rather
than dropping them.

---

## 6.4 Templates

```ts
export interface Template {
  key: string;                  // 'admission.offer_issued'
  channel: Channel;
  locale: string;
  subject?: string;             // email
  body: string;                 // {{token}} — the same merge syntax as §14
  dltTemplateId?: string;       // SMS: MANDATORY in India
  dltSenderId?: string;
  attachments?: ('offer_letter' | 'receipt' | 'hall_ticket')[];
}
```

**The same `{{token}}` syntax and the same merge-value resolver as the document designer**
(`../14-form-designer.md` §14.3). One rendering path means a school editing its offer-letter wording
and its offer-letter SMS uses the same tokens with the same names.

**Rendering is server-side, values HTML-escaped for email**, plain for SMS.

**Per-locale, per-channel.** A tenant running in Marathi gets Marathi SMS — which for DLT means a
*separately registered* template, because registration is per language.

---

## 6.5 DLT — the thing that silently breaks

Indian carriers drop transactional SMS that lacks a registered sender id and template id. **The
provider returns success. The message never arrives.** A system that does not model this believes it
is notifying parents and is not.

| Control | Implementation |
|---|---|
| Sender and template ids are **columns**, not jsonb keys | `delivery_log.dlt_sender_id`, `dlt_template_id` |
| Pre-send check | An SMS with no `dltTemplateId` is **rejected before dispatch**, logged `failed` with `DLT_UNREGISTERED`, and the in-app notification still fires |
| Content match | The rendered body is checked against the registered template's variable pattern — DLT rejects content that does not match the registered shape |
| Compliance index | `idx_delivery_dlt` finds every SMS sent without an id (`../db/05-indexes-and-search.md` §5.6) |
| Settings surface | A per-tenant screen listing templates and their registration state, with unregistered ones flagged |

**Failing loudly at send time is the whole point.** The alternative is a school that learns in March
that no parent has received an offer SMS since December.

---

## 6.6 Delivery tracking

Five states, one table (`../db/04-schema-decision-money.md` §4.11):

```
queued → sending → sent → delivered
                       ↘ bounced | failed | suppressed
```

**`sent` and `delivered` are different facts.** `sent` means the provider accepted it; `delivered`
means the carrier confirmed it. For SMS the gap is where DLT rejection lives, and conflating them
hides exactly the failure this section exists to catch.

Provider webhooks update status by `provider_message_id`, indexed and idempotent.

**Support triage** — *"what did we send this number?"* — is `idx_delivery_recipient`, one query, all
channels, because the three logs are one table (`../db/00-README.md` §0.4).

---

## 6.7 Retry

Schedule in `../db/07-realtime-storage-queues.md` §7.6. Two rules that matter:

**Jitter is not optional.** Five thousand tenants whose 09:00 digest failed all retry at exactly
09:01 without it.

**Permanent failures do not retry.** A hard bounce, an invalid number, a suppressed recipient and an
unregistered DLT template are terminal. Retrying them burns quota and, for DLT, can get a sender id
blocked — so a retry loop here is actively harmful, not merely wasteful.

```ts
const PERMANENT = new Set(['INVALID_ADDRESS','HARD_BOUNCE','SUPPRESSED',
                           'DLT_UNREGISTERED','OPTED_OUT','NUMBER_INVALID']);
```

**WhatsApp falls back to SMS** after exhausting retries; SMS does not fall back to anything, because
if SMS is failing the alternative channel is a phone call by a human.

---

## 6.8 Failure handling

| Failure | Behaviour |
|---|---|
| Provider down | Retry with backoff; after the schedule, dead-letter |
| Rate limited (429) | Respect `Retry-After`; do not count against the attempt budget |
| Hard bounce | Suppress the address, notify the record owner *in-app*, flag the application |
| Invalid number | Suppress, flag, surface on the record so staff correct it |
| Template missing | **Send a plain fallback** rather than nothing, and alert ops |
| Attachment render failed | Send the message without it, with a link, and flag |
| Recipient unresolvable | Dead-letter with the reason; never silently drop |
| Quota exhausted | Queue and alert; mandatory events jump the queue |

**Two of these are deliberate downgrades rather than failures.** A missing template sends plain text
because a parent receiving an unformatted "Your admission is approved" is better than receiving
nothing; a failed PDF render sends the message with a link because the news matters more than the
attachment.

**Every failure that a human should fix appears on the record**, not only in a log. A bounced parent
email shows on the application with *"Email bouncing — check the address"*.

---

## 6.9 The event → notification map

Sixteen mandatory, from `../02-lifecycle.md` §2.6. Mandatory means: not disableable by tenant policy,
user preference or quiet hours.

| Event | To | Channels | Mandatory |
|---|---|---|:--:|
| `lead.created` (self-submitted) | Applicant | email + sms | ✅ |
| `lead.assigned` | Counsellor | in-app | ✅ |
| `application.submitted` | Applicant | email + sms | ✅ |
| `document.requested` | Applicant | email + sms | ✅ |
| `document.rejected` | Applicant | email + sms, **with the reason** | ✅ |
| `document.all_verified` | Applicant | email | ☐ |
| `exam.scheduled` | Applicant | email (hall ticket) + sms | ✅ |
| `exam.published` | Applicant | email | ✅ |
| `interview.scheduled` | Applicant + panel | email + sms + calendar | ✅ |
| `waitlist.added` | Applicant | email | ✅ |
| `waitlist.promoted` | Applicant | email + sms + call task | ✅ |
| `offer.issued` | Applicant | email (letter PDF) + sms | ✅ |
| `offer.expiring` | Applicant + owner | email + sms | ✅ |
| `offer.expired` | Applicant + head | email + in-app | ✅ |
| `payment.recorded` | Applicant + accounts | email (receipt) | ✅ |
| `approval.approved` | Applicant | email (letter) + sms | ✅ |
| `completion.step_done` (parent account) | Parent | email + sms (invitation) | ✅ |
| `admission.completed` | Parent | email (welcome pack) | ✅ |
| `application.withdrawn` | Applicant | email | ✅ |
| `approval.rejected` | Applicant | email, reason included | ✅ |
| `completion.step_failed` | Registrar + head | in-app + email | ✅ |
| `sla_breached` | Owner, then manager | in-app | ☐ |
| `class.near_capacity` | Head | in-app | ☐ |
| Daily funnel digest | Head, principal | email 08:00 local | ☐ |

**The mandatory list is written down precisely so a future preferences screen cannot quietly erode
it.** "Your password was changed" and "your document was rejected" are controls, not marketing.

---

## 6.10 In-app notifications

Works today; the only channel that does. Realtime-delivered
(`../db/07-realtime-storage-queues.md` §7.1), read state per user, grouped by day, actionable inline.

**Notifications are events; tasks are work** (`../ux/02-global-shell.md` §2.6). A notification says a
thing happened; a task stays in the worklist until someone does something. An approval produces one
notification and one task, and clearing the notification does not clear the task.

---

## 6.11 Testing

| Test | Method |
|---|---|
| Every mandatory event has a rule, a template per channel, and a recipient | Static assertion over the catalogue — fails the build |
| Every SMS template has a DLT id | Static assertion |
| Rendering | Snapshot per template per locale with a fixture record |
| Recipient resolution | Unit, with a fixture org tree |
| Suppression wins over mandatory | Unit |
| Retry backoff and permanent-failure classification | Unit |
| Idempotency: same event twice → one send | Integration |
| Ordering: no notification for a rolled-back transaction | Integration |
| Quiet hours delay, not drop | Unit |

The first two run in CI and fail the build. A mandatory event with no template is a silent gap that
nobody notices until a parent does.

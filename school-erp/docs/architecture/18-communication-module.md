# 18 — Communication (Phase 7)

Where the module actually stood on 2026-08-20, what CM-1 fixed, and what is
left. Written because the folder existing made it look further along than it
was.

---

## 0. What was there

| Piece | Where | Real state |
|---|---|---|
| `communications` | `0008` | Campaign row: title, body, channel, audience, counts |
| `device_tokens` | `0008` | FCM registrations |
| `notifications` | `0012` | The in-app bell. A different thing, and fine |
| `send-notification` | `supabase/functions/` | Firebase Cloud Messaging, and nothing else |
| Composer, list, dashboard | `src/app/(dashboard)/communication` | Work |
| `lib/messaging` | `0051` | Real SMS (Kaleyra) and email (SMTP), used by fees and admission |

## 1. The bug CM-1 exists for

`channel` offers **push, sms, email, notice**. `sendCommunication` handed all
four to `send-notification`, which reads `channel` only to copy it into the push
payload as data. So a school composing an SMS to four hundred parents got a push
notification to whoever had the app open, and **no SMS at all** — and nothing
reported a problem, because from the sender's side nothing had gone wrong.

The transport that could have carried it had been in the repo since `0051`.

### Two things in the schema made doing it correctly impossible

**The audience was free text.** `class_name` and `section` are strings. Rename
Grade 5 to Class V and every campaign to it addresses nobody — silently,
because "no recipients" is not an error. `0071` wrote the same sentence about
marks: *every query that wanted to filter a class had to go through the name*.

**A campaign said `delivered: 412` and could not say to whom.** When a parent
says they were not told, the school had nothing to check. `message_log` has
answered this for every other message since `0051`, and its own header says why
it is shaped that way — *so an enquiry can show its own message history without
a table per entity type*. A campaign is another entity type.

## 2. CM-1 — built, migration `0115`

- `communications.class_id` / `section_id`, backfilled from the names. A name
  matching nothing stays **null**: that campaign was addressed to a class this
  school cannot now identify, and inventing a link would be worse than admitting
  it. The names stay beside the ids, because a campaign is a record of what was
  sent and renaming a class must not rewrite history.
- `communications.scheduled_for`, recording intent. **Nothing dispatches on a
  timer yet** — the column exists so the composer can show it and the sender
  that will read it has something to read.
- `message_log.channel` admits `push`, so one log answers "who was told"
  whatever the channel.
- `src/features/communication/deliver.ts` resolves the audience and sends: SMS
  and email through `lib/messaging`, push still through the edge function, and a
  notice **nowhere at all** — it is a board the portal reads, and pretending
  otherwise is what produced the bug.
- A partial send is still a send. Four hundred addressed, nine numbers missing,
  three hundred and ninety-one told: that is `sent`, the counts say what
  happened, and `message_log` says to whom.

## 3. What is left

### CM-2 — scheduling *(templates still open)* — **built**, no migration needed

`scheduled_for` has recorded intent since `0115` and nothing read it, so a
school could set a send time and watch nothing happen.
`/api/communication/dispatch` is the thing that reads it.

**Why a route and not `pg_cron`:** sending an SMS means calling Kaleyra, and
Postgres cannot. The transports live in the Node process, so the sweep has to
run there. What calls it is a scheduler outside the app; all that matters is
that a stranger cannot.

**Why a signature and not a token in a query string:** a query string ends up in
access logs, browser history and error reports. The caller HMACs the current
timestamp, so a leaked log line is worth nothing five minutes later. With no
`COMMUNICATION_DISPATCH_SECRET` set the endpoint answers **503** — an
unconfigured sweeper that quietly accepted anonymous requests would be worse
than one that does not run.

The sweep skips `push` (the edge function needs a user session it cannot supply)
and says so **on the row**, rather than leaving it looking due forever.

#### Running all four, on a timer

Four routes now send on a clock — this one, `/api/communication/alerts-dispatch`,
`/api/library/notifications-dispatch` and `/api/attendance/report-dispatch` —
and each holds its own secret, so each is separately capable of being silently
unscheduled. `scripts/dispatch-sweep.mjs` signs and calls all four:

```
npm run sweep                          # localhost:3000
npm run sweep -- https://erp.example.com
npm run sweep -- --only=alerts
```

Point a scheduler at it **hourly**. Not more often: the alert sweep reads each
rule's `send_hour` and does nothing in any other hour, so a shorter interval
cannot send anything sooner, and every other route is guarded against repeats by
its own log table rather than by the interval. A route whose secret is unset is
reported as SKIPPED rather than as a failure — "not turned on yet" and "broken"
are different states, and a scheduler that pages on the first gets muted before
it can report the second.

The secrets themselves are per-environment and belong in the deploy host's
environment, not in the repo; `.env.example` names all four and how to generate
them.

#### The bug writing it exposed

The endpoint was not in the middleware's `PUBLIC_PREFIXES`, so an unsigned
request was redirected to `/login` and a following client saw **200**. A cron
would have reported success every night while not one scheduled message went
out — the third time that list has learned this lesson, after `/pay` and the
payments webhook. Found because the test asserted the endpoint *refuses* an
unsigned call and got 200 seven times. It is now in the list, and in G1's
`PUBLIC_APIS` so it stays there.

#### Templates — built, migration `0119`

`communication_templates` holds the notices a school sends every year, and the
composer starts from one instead of a retyped body — which is where a wrong date
reaches four hundred families.

The half that matters more is `dlt_template_id`. An Indian gateway carries only
text matching a registration, word for word; `deliver.ts` had been sending
campaign SMS with **no key at all** and letting the carrier decide, which it does
by accepting the request and silently dropping the message. A campaign composed
from a template now sends that template's registration, and one typed into the
box still sends none — the two are distinguishable instead of hopefully
identical. The templates screen flags an SMS template that has no registration,
because that is the case where nothing looks wrong until a parent says they were
never told.

The registration is read from the template at send time rather than copied onto
the campaign: the **body** is copied at compose time and must not move, but the
registration is *how* to send it and may be re-registered. Deleting a template
leaves the campaigns composed from it intact, with `template_id` nulled — a
message that went out went out, and the record of it is all a school has when a
parent asks what they were told.

### CM-3 — the notice board, and read receipts — **built**, migration `0117`

The `notice` channel had existed since `0008` and reached nobody: not delivered
anywhere (correct — it is a board) and not **readable** anywhere either. So the
channel a school reaches for most often — half-day Friday, fees due, sports day
— was a row in a table nobody outside the office could see.

**Visibility is a policy, not a query.** The same argument `0110` made for
report cards: if the portal page decides who may see a notice, the next screen
that lists notices has to decide it again and one of them will get it wrong.
`notice_visible_to_me(channel, status, audience, class_id, section_id)` is OR'd
into the SELECT policy through `0026`'s `self_select_expr`, so a parent's query
returns what is addressed to them and `/my/notices` filters nothing at all.

A draft is not a notice, a push campaign is not a board item, a staff notice is
not for parents, and another class's notice is not for this child — each of
those asserted against the function **and** again through the policy as the
request role, because "the policy mentions the function" is not the same claim
as "the policy returns the right rows".

**A read is a row, not a counter.** "412 delivered" was already the wrong shape;
"233 opened" would be the same mistake one level up. The question a school asks
is *which* families have not seen the fee notice, so it can ring them.
`communication_reads` answers that, and `vw_communication_reach` gives the
office the three numbers that matter: accepted by the provider, not accepted,
and opened.

Unread notices mark themselves when the board is opened. Making a parent press
something first would measure who presses buttons, not who was told — and who
was told is the only thing a read receipt is for. The "New" badges survive the
refresh, so a parent can still see what was new about the visit.

---

## 4. What is still open

- **Push per-recipient logging is written but not deployed.**
  `supabase/functions/send-notification/index.ts` now writes a `message_log` row
  per device. It has **not** been typechecked or deployed — Deno is not
  installed on this machine — so `vw_communication_reach` will keep reporting
  `0 messages` for push campaigns until somebody runs
  `supabase functions deploy send-notification`. The device token is logged
  rather than the person, because FCM addresses a device and one person may have
  three; pretending otherwise would make the count disagree with `delivered`.

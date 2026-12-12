# Taking the platform's mail live on Amazon SES

**For:** SCALE-PLAN.md → SESSION C, items 1–3. Item 4 is `npm run ses:accept`.
**Who:** whoever holds the AWS account. None of this is code, and none of it can
be done from a Claude session — it is a console, a credit card and a support
ticket.

**Time:** about forty minutes of clicking, then a wait of 24–48 hours for one
AWS ticket that you should file in the first five minutes.

---

## The sender model — read this first

**The platform never sends as itself.** There is no platform sending domain and
no shared From address. A school mails its parents from an address that school
has verified with Amazon, or it does not mail them yet.

That is a deliberate decision taken on 2026-09-17, and it replaces the
`<school-code>@<platform-domain>` fallback the earlier plan described. The
consequence is that **onboarding a school includes verifying its sender**, and
a school that has not done so is refused locally — `resolveMailSender` returns
`via: 'unverified'` and `sendEmail` records the message `skipped` without ever
calling AWS.

Schools do this themselves at **Settings → Mail sender**. Two ways:

| | What the school does | Result |
|---|---|---|
| **Own domain** (preferred) | Registers `stmarys.edu.in`, publishes 3 CNAMEs | Every address on it can send; mail is DKIM-signed as the school |
| **One address** | Registers `stmarys@gmail.com`, clicks Amazon's link | That one address sends. No DNS needed, working in two minutes |

A Yahoo address is refused at the form. `yahoo.com` publishes DMARC
`p=reject`, so mail sent on its behalf by SES is rejected by the *recipient* —
verifying it at Amazon succeeds and the mail still never arrives. `gmail.com`
publishes `p=none` and is allowed, with an on-screen note that a real domain
is signed better.

## Where things stand

| Already true | Where |
|---|---|
| SigV4, SES v2 client, bounce webhook, suppression list | `src/lib/messaging/`, migrations `0412` `0413` `0427` |
| Credentials / quota / test-send / cutover screen | `/master/integrations` → **Email** |
| **School's own sender registration** | **`/settings/mail-sender`** |
| Delivery and reputation rates | `/master/monitoring` → **Delivery** |
| 108 unit tests, 11 of them on the webhook's certificate pin | `npm run test:unit` |
| The acceptance test for all of it | `npm run ses:accept` |

| Not true yet | Fixed by |
|---|---|
| ~~No AWS account~~ — **done 2026-09-17**, `ap-south-1`, enforcement HEALTHY | Step 1 |
| **Account is in the SANDBOX — 200/day, 1/sec, verified recipients only** | **Step 2 (the 24–48h wait)** |
| ~~Platform SES row disabled~~ — **done**, credentials in and enabled | Step 3 |
| DEMO is verified and sending. **DEMO01, GREEN, OAK, NORTH, TEST are not** | Step 4 |
| ~~No platform domain~~ — **`schoolradar.in` verified and registered 2026-09-18**, DKIM SUCCESS, owner *The platform* | Step 4 |
| ~~No SNS topic~~ — **done**, bounce → suppression proved end to end | Step 5 |
| ~~DEMO on Gmail~~ — **cut over**. DEMO01, GREEN, OAK still hold Gmail rows | Step 6 |

`ses:accept --only=preflight` reads **5 passed · 1 failed**, and the one failure
is the production-access ticket. As of 2026-09-18 that ticket has been filed and
AWS has come back asking for more detail — case **178964520700623**.

The remaining three schools send through Gmail until step 6, and that Gmail app
password is **dead** — the row removed from DEMO carried
`535-5.7.8 Username and Password not accepted`. Mail for those schools is not
working today either way.

⚠️ **Do not cut a school over before it has a verified sender.**
`loadIntegration` returns a school's own row whether or not it is enabled, so a
school whose Gmail row is deleted before step 4 does not fall back — it goes
silent. Verify first, delete second.

---

## 1 — The account

1. Create an AWS account, or sign in to the one that will own this.
2. Switch the console region to **Asia Pacific (Mumbai) `ap-south-1`**, top
   right. It has to match the database and the Vercel region; a topic and a
   configuration set created in the wrong region are invisible to the account
   you end up using, and the failure reads as "nothing arrives".
3. **Amazon SES** → it will say *Your account is in the sandbox*.

## 2 — File the production-access ticket NOW

Do this before anything else on this page. It is the only step with a queue
behind it.

SES → **Account dashboard** → **Request production access**.

* Mail type: **Transactional**
* Website: the deployment's URL
* Use case: say what it is — a school administration platform sending fee
  receipts, attendance notices and exam results to the parents of enrolled
  pupils, who gave the address to the school at admission.
* How you handle bounces and complaints: this is the question that decides the
  ticket, and the true answer is unusually good. Say: an SNS event destination
  feeds a webhook that writes a suppression list; hard bounces are suppressed
  platform-wide and complaints per school; the sender refuses a suppressed
  address before the API call; rates are on an operator dashboard. That is all
  built and it is all in `0427`.

⚠️ **Do NOT ask for a sending rate increase in the same ticket.** The advice
here used to be the opposite — a new account is around 14 messages/second and a
fee deadline across 500 schools is more than that, so ask for both at once. That
was wrong, and it cost the first request.

### What actually happened, 2026-09-18

The ticket was filed with production access and a rate increase together, and
AWS refused both:

> After a thorough review of the information you provided, we are still unable
> to approve **a sending limit increase** at this time. […] Approving this
> request under current conditions could place your account at risk and impact
> the quality of delivery your recipients experience.

No reason, no specific objection, and a pointer to the Acceptable Use Policy.
Two things are worth reading out of it.

**It answered about the LIMIT INCREASE.** Combining the two asks is what let the
reviewer decline the pair on the strength of the harder one. An account with
three messages of history asking for a rate above the default is an easy no, and
production access at the DEFAULT rate is a different and much easier question.
Ask for that alone. Ask for the rate later, with a sending history behind it.

**The website was a sign-in form.** `schoolradar.in` redirected every visitor to
`/login`, so the reviewer could not tell from the site what the service was or
who it mailed — which is the whole of what they are checking. That is the most
common cause of exactly this refusal, and it is fixed: `/`, `/privacy` and
`/terms` are public pages, and the landing page answers who we mail, where the
addresses came from and how somebody stops them.

### The refusal was earned by two placeholder fields

`GET /v2/email/account` returns what AWS actually holds against the account, and
on 2026-09-18 it read:

```
"Details": {
  "MailType": "TRANSACTIONAL",
  "WebsiteURL": "https://example.com",
  "UseCaseDescription": "probe",
  "ReviewDetails": { "CaseId": "178964520700623", "Status": "DENIED" }
}
```

**That is what the reviewer saw.** Not the careful paragraphs typed into the
form later — those went into the case correspondence, and the correspondence is
not the account record. `WebsiteURL` and `UseCaseDescription` are stored fields,
set by `PutAccountDetails`, which is what the console's request form calls. A
placeholder domain and the single word "probe" is an automatic refusal and would
have been refused whatever was written underneath it.

Nothing in this codebase writes them — `ses.ts` only ever GETs `/v2/email/account`
— so they were left by a console or CLI submission made while feeling the API out.
**Read those two fields before filing anything.** They are the request.

### Re-requesting once you have been refused

Not from the console: the **Request production access** button disappears while
`ReviewDetails.Status` is `DENIED`. Not from the API either —
`POST /v2/email/account/details` answers:

```
409 ConflictException   {"message":null}
```

AWS will not accept new account details while that case is open, which is the
same wall the console is showing. So the earlier advice here — "do not reply to a
refused case, open a new one" — is wrong for an account in this state, and the
opposite is true:

**Reply to the case.** It is the only channel open. Say that the website and use
case on the account were placeholder values, give the real ones, and ask them to
re-review and to reset the request so the account details can be corrected. Once
the case is closed, `PutAccountDetails` and the console button both come back.

### Before re-requesting, check

- [ ] The landing page, privacy policy and terms are LIVE on the domain you name
      in the ticket — not just merged.
- [ ] Production access only. No rate increase.
- [ ] A volume figure the account's history makes plausible. "20,000–50,000 a
      month" from an account that has sent three messages reads as a guess.
- [ ] Nothing sent to an unverified address in the meantime. Each one is a
      failure on a dashboard the reviewer can see.

Expect 24–48 hours. Everything below can be done while you wait — only the
1,000-message volume test cannot, because the sandbox ceiling is 200 a day.

## 3 — Credentials into the product

1. **IAM** → Users → create one, e.g. `schoolradar-ses`. No console access.
2. Attach a policy — `AmazonSESFullAccess` will do, or narrower:
   `ses:SendEmail`, `ses:SendRawEmail`, `ses:GetAccount`,
   `ses:GetEmailIdentity`, `ses:CreateEmailIdentity`.
3. Create an **access key** for it. Copy both halves; the secret is shown once.
4. In the product: **/master/integrations → Email**
   * Region `ap-south-1`
   * Access key id, secret access key
   * Leave **Configuration set** empty for now — step 5 names it
   * **Leave Platform sending domain EMPTY.** This is the field that would make
     the platform send as itself, and the sender model at the top of this file
     says it does not. Setting it re-enables the `<code>@<domain>` fallback for
     every school at once, silently.
   * Save, and switch **Enabled** on. Nothing can send until a school verifies
     its own address in step 4, so an enabled account is not a live one — it is
     the thing that lets schools start verifying.

## 4 — Each school verifies its own sender

**This is not an operator step.** Each school does it once, itself, at
**Settings → Mail sender**:

1. Type the address the school sends from — `office@stmarys.edu.in`, or the
   bare domain `stmarys.edu.in` to cover every address on it.
2. Press **Register and send confirmation**.
   * An address → Amazon emails a confirmation link to it. Open that inbox and
     click it.
   * A domain → the screen shows three CNAME records, already written in the
     `<token>._domainkey.<domain>` form DNS wants. Publish them.
3. Press **Check with Amazon**. Verification happens at AWS and nothing tells
   this application about it, so the button is how the screen finds out.

Until that says Verified, the school sends nothing and every message is logged
`skipped` with the reason. That is the intended behaviour, not a failure.

*An operator can still register an identity for a school from
`/master/integrations → Email → Domains` — useful when onboarding a trust that
wants it done for them. Same table, same effect.*

### Adopting a domain that was verified in the AWS console

Registering here is also how an identity that ALREADY exists at Amazon is taken
into the product, and that is the normal order of events: somebody verifies the
domain in the SES console while the production-access ticket is in the queue,
and only afterwards does anybody open this screen. Type the same domain, press
**Register**, and it is read back from SES with its real status and tokens.

⚠️ **AWS verifying a domain tells this application nothing.** The row in
`mail_identities` is what `resolveMailSender` reads, so a domain that is
`Verified` in the SES console and absent from this table is one no school can
send from — and nothing on any screen says why. Register it here as well.

*Until 2026-09-18 that second registration was refused. `createSesIdentity`
meant to treat a duplicate as success, but looked for `AlreadyExists` in the
response BODY — and SES v2 sends no `__type`, only
`{"message":"Email identity <domain> already exist."}`, whose English does not
contain the token. The exception name is in the `x-amzn-errortype` HEADER, which
`call()` was discarding. `schoolradar.in` was verified at Amazon, unrecorded
here, and unreachable through any screen. Fixed, and pinned by
`scripts/test/unit/ses-identity.test.ts`.*

## 5 — The event destination, so bounces come back  ✅ DONE 2026-09-17

**Already built and proved end to end.** Kept below because it documents what
exists and how to rebuild it.

| What | Value |
|---|---|
| SNS topic | `arn:aws:sns:ap-south-1:916900741657:schoolradar-ses-events` |
| Subscription | HTTPS → `https://school-radar-blue.vercel.app/api/messaging/ses-events` — **Confirmed** |
| Configuration set | `schoolradar`, named on the Email tab |
| Event destination | `schoolradar-sns` → Bounce, Complaint, Delivery |
| Topic policy | owner + `ses.amazonaws.com` `SNS:Publish`, conditioned on `AWS:SourceAccount` |

The subscription **confirmed itself**: SNS posted the `SubscriptionConfirmation`,
the route verified its RSA signature against a certificate on a pinned
`sns.<region>.amazonaws.com` host, then fetched the `SubscribeURL`. That is the
whole security boundary in `lib/messaging/sns.ts` working in production.

Proved with Amazon's simulator — `bounce@simulator.amazonses.com`:

```
mail_events       bounce  Permanent  bounce@simulator.amazonses.com
                  smtp; 550 5.1.1 As requested: user unknown
mail_suppressions bounce@simulator.amazonses.com  hard_bounce  school=PLATFORM-WIDE
```

and then the next send to that address through the real `sendEmail`:

```
status : skipped
detail : This address does not exist — a previous message bounced permanently.
```

⚠️ **The topic policy is the step the console does invisibly.** Over the API,
SES publishes as the `ses.amazonaws.com` service principal, not as the account,
so the default owner-only policy is not enough — the event destination is created
happily and then silently publishes nothing. If events stop arriving, check the
policy before anything else.

---

*Original instructions, for rebuilding it by hand:*

Without this nothing is ever suppressed, every dead address is written to again,
and the bounce rate climbs towards the 5% at which **AWS suspends the account
for every school on it at once**. It is three screens.

**a. The topic**

SNS → Topics → **Create topic** → Standard → `schoolradar-ses-events`.

**b. The subscription**

That topic → **Create subscription**
* Protocol **HTTPS**
* Endpoint `https://school-radar-blue.vercel.app/api/messaging/ses-events`
  *(use the deployment's real host)*
* Leave *raw message delivery* **off**

The endpoint confirms the subscription itself — it fetches the `SubscribeURL`,
but only after verifying the notification's RSA signature against a certificate
on a **pinned** AWS host. Within a few seconds the subscription should read
*Confirmed*. If it stays *Pending*, the deployment is not reachable or is
answering a redirect; see the note at the bottom.

**c. The configuration set**

SES → **Configuration sets** → Create → `schoolradar`.

Inside it → **Event destinations** → Add destination → Amazon SNS → the topic
from (a) → select at least:

* **Bounce**
* **Complaint**
* **Delivery** ← without this the delivery rate on `/master/monitoring` has a
  numerator and almost no denominator, and reads as though nothing arrives.

Then put `schoolradar` in the **Configuration set** field on
**/master/integrations → Email** and save. Every message is stamped with it, and
with the school's code as an SES tag — which is how a bounce arriving an hour
later is attributed without scanning a partitioned table.

**d. Check it**

`/master/monitoring` → **Delivery**. "No delivery events recorded" and "the
topic is not wired up" look identical from that screen, and it says so. The
honest check is step 7's bounce test.

## 6 — Off Gmail

Three things, in this order, all on **/master/integrations → Email**. The
screen's own warning walks you through them one at a time — it is the same
ladder.

**a. Switch the account on.** Tick *Enabled*, Save. Leave the secret field
blank; re-typing it clears the verification you are about to earn.

**b. Send a test.** The *Send test* card: pick a school, type your own address,
press **Send test**. Two things happen. It reports the exact From and Reply-To
it used — check those are the model you expect for that school — and it stamps
the account **verified**. Nothing else on this platform does, which is why the
cutover is disabled until you have done it.

**c. Move the schools.** The *Move schools onto this account* card → **Move 4
schools**. It refuses unless the account is both on and verified, names every
school before it acts, and then deletes the four per-school Gmail rows so those
schools fall through to the shared SES account — each keeping the sender stated
on its own profile.

Afterwards: send one real message from each school — any screen with a Send
button — and confirm it arrives. **Keep a note of the Gmail app password until
that is proven.** (It is dead, so there is nothing to go back to; the rule stands
for the next cutover.)

## 7 — The acceptance test

```
npm run ses:accept
```

Runs everything SESSION C item 4 asks for, through the real `sendEmail` — same
function a fee reminder goes through, no stubs:

* 1,000 messages across three schools, paced under the account's own send rate
* each school checked for the right From **and** Reply-To
* a hard bounce → `mail_suppressions` → the next send to that address logged
  `skipped` rather than attempted
* a complaint suppressed for the school complained about **and not for another
  school**

The harness follows the sender model above: it checks that **no** platform
sending domain is configured, and a school that has not verified its own address
is reported *undecided* — "correctly refused, go and verify it" — rather than
failed. Only a school that both resolves and delivers counts as proving the
model.

As of 2026-09-17 the preflight reads **4 passed · 2 failed**, and both failures
are the two genuine blockers below — production access, and the configuration
set that step 5 creates. Nothing else is outstanding in the code.

Everything goes to Amazon's mailbox simulator, whose bounces and complaints are
excluded from your reputation. Nothing reaches a person. The run removes its own
`message_log` rows afterwards so no school's delivery history fills with test
traffic.

Useful flags:

```
npm run ses:accept -- --only=preflight     # settings only, sends nothing
npm run ses:accept -- --count=50           # smoke test; the sandbox allows 200/day
npm run ses:accept -- --schools=DEMO,GREEN,OAK
npm run ses:accept -- --wait=300           # longer wait for the SNS round trip
npm run ses:accept -- --keep               # leave the log rows
```

It exits non-zero on a failure **and on an undecided test** — "we could not tell"
must not read as "it works" to somebody running it the day before launch.

---

## When something does not work

**`Send test` → 403.** The access key. Already proved reachable: a signed
request from this codebase to `email.ap-south-1.amazonaws.com` is parsed by AWS
and rejected on the credential, so the endpoint, the path and the request shape
are right and only the key is in question.

**Sending works, but only to your own address.** The sandbox. Step 2.

**The SNS subscription stays *Pending*.** SNS follows no redirects and treats a
307 as a delivery failure, retries with backoff and eventually disables the
subscription — after which nothing is suppressed and no screen shows why. The
route is in `PUBLIC_PREFIXES` in `src/lib/supabase/middleware.ts`; check it is
still there, and that the host is the deployment and not a preview URL behind
Vercel's protection. `curl -X POST` at it should answer **403**, not 307.

*Confirmed 2026-09-17: the live deployment answered **307 → /login**, because
the whole SES feature was still unpushed and the route did not exist on
`origin/main`. **Deploy before creating the subscription** — a 307 does not fail
loudly, it burns SNS's retry budget and then the topic is silently dead.*

**A school cannot send and the log says `skipped`.** Read the reason on the row.
"has not verified the address it sends from" means step 4 for that school —
`resolveMailSender` returned `via: 'unverified'` and nothing was sent to AWS.
This is the model working, not a fault.

**Suppressions never appear.** In order: is the configuration set named on the
Email tab; does it have an SNS event destination; is Bounce ticked; is the
subscription Confirmed. `select count(*) from mail_events` — zero there means
nothing has ever arrived, which is the topic and not the webhook.

**A school sends from the wrong address.** `resolveMailSender` memoises for 60
seconds. Wait a minute.

---

*Written closing Session C, 2026-09-17. Revised the same day, after the account
was created and the first message actually sent, to record the sender-model
decision at the top of this file: the platform sends nothing as itself, and each
school verifies its own address.*

*The earlier reasoning in SCALE-PLAN.md → SESSION C said a school's own
`gmail.com` address "cannot work". That was too strong and is corrected there.
`gmail.com` publishes DMARC `p=none`, so SES-sent mail from a verified Gmail
address is delivered — less well-signed than a real domain, but delivered.
`yahoo.com` publishes `p=reject` and genuinely cannot work; those domains are
refused at the form in `features/integrations/identity.ts`.*

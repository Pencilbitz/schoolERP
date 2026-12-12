# Scale Plan — 500 Schools, 12.5M Students

**Written:** 2026-09-16 · **Launch:** 1 October 2026
**Status (audited 2026-09-17):** of 18 sessions — **4 closed, 11 part-done, 3 not started**.
**Read OI-33 first** — it blocks three other items and it is the cheapest one on the list.
Phase 0 is **not** finished — C is blocked on an AWS account and D took no measurement.
Every open item is in §0.3, with an id.

**Goal:** every page fast for every staff member and parent, at 500 schools,
with no school waiting behind another.

---

# 0. HOW TO RUN THIS PLAN

This document is built to be executed **one session at a time**. Each session below is
self-contained: open a **fresh Claude Code chat**, paste the two blocks marked
**CONTEXT** and **PROMPT**, and let it finish. Then tick the box here and move on.

A fresh session has **no memory of this conversation**. That is why every session
repeats the context it needs. Do not remove it.

### Session tracker

**Audited session by session on 2026-09-17** against `SCALE-LOG.md` and the tree.
Every ◐ below names where the line falls; every open item carries an **OI-n** id
from §0.3 so it can be tracked without reading the log.

| # | Session | Phase | Est. | Status | Where it stands | Open |
|---|---|---|---|---|---|---|
| **A** | Partition the time-series tables | 0 | 3 d | ✅ done | 5 tables → one partition a month; acceptance PASSED | OI-19, OI-20 |
| **B** | Pooling, indexes, timeouts, sweep schedule | 0 | 2 d | ✅ done | all 4 acceptance tests pass; hourly sweep live (run 35182672864) | OI-6 |
| **C** | Mail sender + monitoring | 0 | 2 d + AWS | ⛔ blocked | **all code written and tested**; nothing has ever gone through SES | OI-1, OI-2, OI-3 |
| **D** | Seed 25k school + load test | 0 | 1 d | ◐ partly | fixture built, run at 8,000 students / 1.17M rows, torn down. **No number was taken** | OI-4, OI-5 |
| **E** | `message_outbox` table | 1 | 3 d | ✅ done | 50,000 queued, worker killed mid-run, 0 lost 0 duplicated | OI-7, OI-9, OI-10, OI-11, OI-17, OI-20 |
| **F** | Per-school parallel job runner | 1 | 4 d | ◐ partly | `school_runs` + worker written and proved locally; **not deployed** | OI-8, OI-9 |
| **G** | Batch senders + channel preference | 1 | 3 d | ◐ partly | 3 passes; 5 adapters paced (G31); policy built and unit-tested | OI-12 … OI-17, OI-25 |
| **H** | N+1: fees (worst file, 15 sites) | 2 | 5 d | ✅ code closed | the named 15 sites were all safe; the real one was invisible to the scan. Challan + certificate batches read 8-wide and write in order; OI-31 closed — approval bands read once per run | OI-4 only |
| **I** | N+1: communication + dispatch (25 sites) | 2 | 4 d | ✅ code closed | 25 sites were 55. The sweep reads its rule, templates, school name **and the rule's roll** once per rule per run instead of once per child | OI-32 (half) |
| **J** | N+1: exams (12 sites) | 2 | 3 d | ◐ blocked, not unfinished | the two real N+1s are inline send loops. The queue is now proved to DELIVER; what is unproved is whether anything drains it in production | OI-7, OI-8 |
| **K** | N+1: staff, parents, students (16 sites) | 2 | 3 d | ✅ code closed | the per-person "has an account elsewhere?" read is one batch read; letters preview and merge 8-wide; account minting stays sequential on purpose | OI-4 only |
| **L** | N+1: bulk-upload, transport, remainder | 2 | 5 d | ✅ code closed | **the named files were already correct**. Two remainder print paths fixed, and OI-18's silently-wrong set cleared across exams, students, fees and transport | OI-4, OI-10 |
| **M** | Caching pass — **see §1.5** | 2 | 5 d | ◐ per-school done | calendar + notices (peer), **library shelf** (3 loads → 1 query) and **`/parent/attendance` pointed at caches already built for it** (6 loads → 0 queries). The rest is per-child | OI-21, OI-22 |
| **N** | Summary tables for dashboards | 2 | 5 d | ✅ **all three built** | attendance (0460–0462), exams (0466–0467), fees (0468–0469). Each proved against its live query key by key before promotion; each falls back to live when a school has no rollup rows | OI-4 |
| **O** | Read replica + index verification | 2 | 4 d | ◐ index half started | **33 cascade foreign keys indexed** (0475): every `students`/`staff` CASCADE path had no index on its referencing column, so each delete seq-scanned a growing table | OI-4, OI-5 |
| **P** | Sharding CI guard + CDN | 3 | 4 d | ✅ code closed | **G32 `ci:sharding`** in `npm run ci`, and **OI-34 is closed**. Task 2 (asset CDN) is a console setting | — |
| **Q** | **Edge caching + CDN** | 1 | 5 d | ◐ partly | **premise audited and corrected — a shared edge cache would leak one family's data to another.** G30 guard built, twice. **3 cached readers serving 5 pages**, all measured: calendar 4 loads → 1 query, notices 3 loads → 1 RPC, home 3 loads → 1 working-days read; school isolation proved; a calendar write invalidates immediately | OI-21, OI-23, OI-26 |
| **R** | Concurrency load test (1M readers) | 2 | 3 d | ◐ **second data point, and the database is not the limit** | **the read path queues, it does not refuse**: 500 concurrent readers, 0 errors, p95 25× baseline. Re-measured 2026-09-19 across 9 schools with clean indexes: **p50 stays flat 80–135 ms from 1 to 64 concurrent**, throughput scales to **300–544 req/s**, zero failures at any level. Two reasons it holds on 2 cores — the whole database fits in `shared_buffers`, and the app opens **no** Postgres connections, so PostgREST served 544 req/s on **11 of the 60** available | OI-4, OI-37 |
| **S** | Two-tenant acceptance — a whole year, twice, at once | 0–2 | — | ◐ **core proved, messaging not** | Two schools provisioned and run side by side through admission → enrolment → attendance → exams → fees → receipts → certificate → year rollover, **25 modules** end to end, by 16 staff signed in at once. **2 blockers and 7 majors found, fixed and re-proved** (migrations 0482–0490). Tenant isolation held under concurrent load; every printed document agrees with the record behind it | OI-36 … OI-40 |

✅ done, acceptance passed · ◐ partly done, the row says where the line falls ·
⛔ code done, blocked on somebody outside this repo · ☐ not started

**Score: 9 code-closed (A, B, E, H, I, K, L, N, P) · 10 part-done or blocked (C, D, F, G, J, M, O, Q, R, S) · 0 not started.** Phase 0 (A–D) was to finish before
1 October: A and B are closed, **C is waiting on an AWS account that has not been
created**, and **D produced no measurement**, so the GO/NO-GO in §SESSION D
cannot be answered yet.

**Q is the single most important session for concurrency. Run it right after G.**
See §1.5 — millions of simultaneous users is a caching problem, not a database
problem. Read Q's own §"audited 2026-09-17" before writing a line of caching:
the original prompt would have shipped a data leak.

---

## 0.3 — OPEN ITEMS REGISTER

One list, so nothing has to be reconstructed from the log. Tick an item here the
day it closes and say where the proof is. **Nothing below is speculative** —
each one is a stated leftover from a session that ran.

**Standing 2026-09-19 — 38 items: ☑ 15 closed · ◐ 7 part done · ☐ 16 open.**

| | |
|---|---|
| **Closed** | OI-6, OI-7, OI-11, OI-15, OI-19, OI-20, OI-23, OI-24, OI-25, OI-30, OI-31, OI-33, OI-34, OI-35, OI-36 |
| **Part done** | OI-4, OI-5, OI-10, OI-18, OI-32, OI-38, OI-40 |
| **Open** | OI-1, OI-2, OI-3, OI-8, OI-9, OI-12, OI-13, OI-14, OI-16, OI-17, OI-21, OI-22, OI-26, OI-27, OI-37, OI-39 |

**The four that actually stop school #1**, in the order they bite — everything
else is behind them or can follow the first school in:

1. **OI-38** — a sender identity per tenant. Not "register a provider": a shared
   provider IS enabled, and what is missing is the school's own DLT-registered
   sender ID and verified reply address. Until then no school can message a parent.
2. **OI-1 / OI-2 / OI-3** — SES out of sandbox, bounces wired AWS-side, Gmail cut
   over. Console work, 24–48h wait, so start it first even though it lands second.
3. **OI-37** — 250 MB holds about two school-years of attendance. Not urgent for
   school #1; fatal by school #3, and it is a purchase, not an engineering task.
4. **Online fee payment has never been carried through a webhook to a receipt.**
   Not an OI yet because no session owned it. It is the money path, and there is
   already a recorded case of money arriving with the charge still reading "Due".

**Two that are not blockers but are bleeding:** OI-10 (the inline-send list GREW
this week — the guard is being ignored) and OI-40 (`npm run ci` has never run a
single guard; use `npm run ci:guards`, 38 of 45 pass).

### Blocking launch — 1 October

| id | Item | Owner | Why it is stuck | Done |
|---|---|---|---|---|
| **OI-1** | AWS account + SES **production-access ticket** not filed | C | console work, no code. 24–48h wait, so it is the long pole | ☐ |
| **OI-2** | SES bounce/complaint **AWS side**: SNS topic, configuration set, event destination | C | app half built and tested (0427); AWS half untouched | ☐ |
| **OI-3** | Gmail cutover — all 4 schools still share one Gmail, 500/day | C | waits on OI-1 | ☐ |
| **OI-4** | ◐ **two of three MEASURED 2026-09-17.** attendance @90k rows **58.6 → 0.467 ms (125×)**, exams @30k marks **80.8 → 0.665 ms (121×)**, outputs identical, refresh 169 ms/night. Fees unmeasured — its bulk seed is refused by the sandbox classifier | D | bounded probe, set-based seed, `explain analyze`, purge, verify counts — done three times, estate exact each time. An exams probe needs classes → subjects → class_subjects first | ◐ |
| **OI-5** | ◐ **worked around 2026-09-17** (0477): `call public.purge_school_batched('<school>')` detaches profiles in COMMITTED batches, releasing the advisory locks `iam.compile_user` takes per row, then calls the unchanged `purge_school()`. psql only | D / O | **the lock is untouched on purpose** — removing it is a permissions change wearing a performance costume. Batching inside `purge_school` cannot work: an advisory *xact* lock is held to COMMIT | ◐ |

### Blocking Phase 1 — the queue has never delivered a real message

| id | Item | Owner | Why it is stuck | Done |
|---|---|---|---|---|
| **OI-33** | ☑ **CLOSED 2026-09-18.** The queue delivers — `message_log` holds a real email (`ses_api`) and a real SMS (`springedge`), both originating in `message_outbox`. **And the schedule now fires on its own**, which was the half that was left: pg_cron job 11 every 30 s, **1,263 firings, 1,263 succeeded** overnight and unattended, and a priority-1 probe row went from queued to terminal in **25 seconds** (0477) | E / F | — | ☑ |

### Secrets and deployment — small, and each one silently disables a rung

| id | Item | Owner | Symptom while open | Done |
|---|---|---|---|---|
| **OI-6** | ☑ **NOT TRUE ANY MORE — checked 2026-09-18 (0479).** Signed at the deployed route, the chat sweep answers `200 {"dispatched":0}`, not 503. All six dispatch secrets are configured on Vercel and all six match `.env.local`. It was fixed at some point and this register was never told — which is the argument for checking a stuck item before working around it | B | — | ☑ |
| **OI-7** | ☑ **CLOSED 2026-09-19 — and closed by evidence rather than by reading a value.** Neither secret can be read back from GitHub or Vercel, so the comparison this item asks for is impossible. What settles it is behaviour: `scripts/dispatch-sweep.mjs` ends `process.exit(failed > 0 || ran === 0 ? 1 : 0)`, so a 401 fails the job — and **`outbox-drain.yml` has succeeded 6 consecutive runs**, as has `dispatch-sweep.yml`. The endpoint answers **401 to an unsigned POST** and `school-radar-blue.vercel.app/login` answers **200**, so the alias in `DISPATCH_BASE_URL` is live. `.env.local` DIFFERS from Vercel for this key and for `CHAT_SCHEDULED_DISPATCH_SECRET` — that is local-dev versus production and is not the thing this item was about | E | — | ☑ |
| **OI-8** | Worker not deployed — `Dockerfile.worker` + `fly.toml` written, **no Fly app exists** | F | `cron.job` queues 8 rows an hour that nothing drains | ☐ |

*(None of the three could be verified from this machine: the cached Vercel token
answers `invalidToken`. Confirm in the two consoles, not from the repo.)*

### Phase 1 — delivery

| id | Item | Owner | Note | Done |
|---|---|---|---|---|
| **OI-9** | Rung 1 is **minutes, not seconds** — `*/5` is GitHub Actions' floor | F | needs a drain triggered the moment a row is written | ☐ |
| **OI-10** | ◐ **THE LIST GREW, which this row says it must not — 2026-09-19.** `npm run ci:outbox` named `src/features/auth/password-reset-actions.ts`, and an hour later `src/lib/auth/auth-challenge.ts`: concurrent auth work is calling providers inline while this item is open. The guard is doing its job; nobody is reading it. **12 files, and it is unblocked** — OI-33 closed, so a conversion no longer moves a message into an unproven queue. **The library sweep is converted** (2026-09-18): it made three provider calls per borrower inside a 300 s function, and now queues in one statement. Two of the twelve stay for good — `outbox-drain.ts` IS the worker and `integrations/actions.ts` is the Test connection button. `deliver.ts` is still the big one | G / L | `npm run ci:outbox` holds the boundary — the list may shrink and may not grow. **A conversion moves the retry from "the sweep re-decides every hour" to "the queue retries with backoff and records a terminal failure"**; say so where a screen shows a count, and never queue blind where the sweep used to repeat | ◐ |
| **OI-11** | ✅ **DONE 2026-09-17.** /master/monitoring → Delivery shows **"Waiting to send"** with the age of the oldest queued message. Not bounded by the tab's 24h window — a queue is about now. Schools sort by what is WAITING before what failed | — | the field existed as a hard `—` with a comment saying nothing queues; true when written, untrue since 0430. **This is what would have shown OI-33's six messages waiting, or gone** | ☑ |
| **OI-12** | **No WhatsApp gateway on any tenant** — the cost lever is built and unpullable | G | needs a Meta Business account + approved templates | ☐ |
| **OI-13** | `WHATSAPP_UNREACHABLE_CODES` read off Meta's docs, never seen a real code | G | both error directions are visible in `message_log` | ☐ |
| **OI-14** | `deliver.ts` does not route — campaigns still send one message per ticked channel | G / L | seam is `routePhoneChannels`, already pure and tested | ☐ |
| **OI-15** | ✅ **DECIDED 2026-09-18 — not worth doing yet.** `SendBulkEmail` takes 50 destinations per call but ONLY against an AWS-side template, which rules out everything this product renders itself (a report card is the school's own HTML with one child's marks) | G | for templated traffic it would cut ~500k calls/day to ~10k — **but SES's quota is messages per second, not calls**, and `rate-limit.ts` paces `ses_api` at 11/sec because that is the account's allowance. Batching does not raise it. Against that, every body would live in two places and drift. **Revisit only when the SES quota is raised well beyond 11/sec** | ☑ |
| **OI-16** | Spring Edge's four batching questions unasked | G | batching stays off until they are answered | ☐ |
| **OI-17** | **2,000,000-message acceptance never run** — passed at 50,000 | E / G | needs a database that can take the writes | ☐ |
| **OI-25** | ✅ **DONE 2026-09-17.** `loadIntegration` holds its answer 60s, keyed by school AND kind — the memory the sender beside it already had. `null` is cached too, so the one case that read TWICE per message stops doing so | E / G | a cache is only safe with its invalidation: `forgetIntegration(school, kind)` runs on save, so an operator who just fixed a dead credential does not watch the next send fail anyway | ☑ |

### Storage and capacity — measured 2026-09-19

| id | Item | Owner | Note | Done |
|---|---|---|---|---|
| **OI-36** | ☑ **DONE 2026-09-19 — 231 MB → 98 MB, online, no downtime.** And the prescription this plan carried was **wrong**: the fix recommended for several drafts was `VACUUM FULL public.template_merge_fields`, which would have taken an ACCESS EXCLUSIVE lock to rewrite 2 MB of heap. Measuring first showed the table was 2 MB of heap under **61 MB of index** — bloat from 490 migrations re-seeding the same rows. `REINDEX TABLE CONCURRENTLY` reclaims it while reads and writes continue. **104 tables and partitions** reindexed in three passes; `school_members` was 48 kB of heap under 5,312 kB of index (110×), `fee_receipts` 32 kB under 2,472 kB (77×) | D / O | verified after: no `invalid`/`not ready` index, no `_ccnew`/`_ccold` artefacts, unique constraints intact, every row count unchanged, and the load probe unchanged at 287–544 req/s. **It will come back** — the cause is how the catalogue is re-seeded, so this belongs on a schedule, not in a checklist | ☑ |
| **OI-37** | ☐ **Ten schools will not FIT, though they will not be slow.** Attendance costs **399 bytes/row measured after reindexing** — re-measured specifically to check the figure was not itself bloat; it is not. 10 schools × 1,000 children × 200 school days is **≈760 MB for attendance alone**, against a 250 MB plan. No safe schema change closes that: the redundant `(student_id, date DESC)` index on every partition is real duplication of the unique `(student_id, date)`, but it is 1,160 kB, carries 30,825 scans of the hottest read in the product, and only moves 760 MB to ~670 MB | D | the cleanup bought **152 MB of headroom instead of 19 MB** — roughly two school-years of real attendance, enough to run a pilot on real data before paying. ~35 MB of what remains is `pg_catalog` churn from 490 migrations, which a fresh production project would not carry | ☐ |
| **OI-38** | ◐ **the sentence is fixed; the setup is not.** Every school used to be told "SMS and email are both switched off for this school" for **three different problems**, only one of which is a switch. `channelReadiness()` now reports which, and `unsendableReason()` names it. The two acceptance tenants turned out to be the case neither the message nor the original finding had guessed: **a shared platform provider IS registered and enabled, and the SCHOOL's sender identity is missing** | C / G | so the remaining work is narrower than "register a provider": register the sender ID with DLT, verify the reply address, and put both in onboarding. 8 unit tests cover the three causes; the pure rule lives in `src/lib/messaging/unsendable.ts` because `send.ts` reaches the database on import and cannot be unit tested | ◐ |
| **OI-39** | ☐ **Push is the one channel that never enters the outbox** — `sendCommunication` hands it synchronously to the `send-notification` edge function and waits, which is the blocking fan-out the queue exists to remove. **The function's source IS in this repository** under `supabase/functions/`; only the deployment is missing, which makes this a smaller decision than it reads | E / G | the stale doc comment promising that an undeployed function "still records the message as sent" has been deleted — it had said the opposite of the code three lines below it | ☐ |
| **OI-40** | ◐ **`npm run ci` had never executed a single guard.** The chain is `lint && tsc && <45 guards>`; lint fails on 478 pre-existing errors, so nothing after it ever ran. Worse, `&&` means the first red guard hides the other 44. **`npm run ci:guards` now runs all of them and summarises: 38 of 45 pass**, exit non-zero, each failure named | P | `ci` is untouched — this adds a door, it does not lower the standard. The lint debt is **419 `no-explicit-any` across 90 files**, and it is scopeable: **inventory (133) and transport (107) hold 57%**. None of it is mechanical — even `catch (err: any)` cannot simply lose its annotation, because the variable then becomes `unknown` and every `err.message` below stops compiling | ◐ |

### Phase 2 — pages stay fast

| id | Item | Owner | Note | Done |
|---|---|---|---|---|
| **OI-18** | ◐ **the silently-wrong set is CLEARED; 85 school-wide reads remain** (2026-09-18). Membership tests that made a DELETION succeed: fixed. Multiplying reads that made a NUMBER wrong: fixed. `/settings/accounts` — the credential desk, which would have hidden most of a large school's parents and shown a role of "none" for parents who have one: fixed | H–L | **the scanner was inventing a third of the backlog** — it did not recognise `await selectAllBuilt(query)` written AFTER the `.select(`, nor a hand-rolled `readPaged`. Corrected: 1,804 → 1,746 total, 102 → 85 school-wide. A scan is a hypothesis; read the code before believing a count | ◐ |
| **OI-19** | ✅ **CHECKED AND CLOSED 2026-09-17.** Seven bare-`id` reads on partitioned tables: **one real** — `clearStaffDay` deleted by id alone on a month-partitioned table; the date was already a parameter. **Five were `realtime.messages`, not `public.messages`** | A / H–L | `information_schema` merges `public` and `realtime`, so a scan matching on table NAME finds Supabase's own partitioned `messages`. Confirm with `pg_inherits` on the qualified relation | ☑ |
| **OI-20** | ✅ **DONE 2026-09-17** (0476). `part.drop_retired_partitions()` on `cron.job` 10, with `part.retention_report()` to read first. Operational tables age out (app_errors 6m, school_runs 6m, **message_outbox 3m**); **every school-record table is NULL = never drop** — how long a school keeps records is a legal decision | A / E | proved by creating an empty 2019 partition and watching the job take exactly that one | ☑ |
| **OI-21** | **the per-CHILD portal pages are still uncached** — calendar, notices and the home screen's shared reads are done | M / Q | the lever is server-side caching keyed by ids taken from the session, **not** a shared edge cache. The shape to copy is `features/calendar/portal-cache.ts`: shared read cached per school, personal filter applied per request | ☐ |
| **OI-22** | `cacheComponents` not enabled — 521 routes, documented per-route opt-out | M / Q | its own piece of work; not a flag flip | ☐ |
| **OI-23** | ~~G30 (`ci:cachekeys`) is not in the aggregate `npm run ci`~~ | M | **DONE 2026-09-17** — and `ci:sendrate` (G31) was missing too. Both now run inside `npm run ci`, after `ci:outbox` | ☑ |
| **OI-26** | ~~Notices~~, ~~home screen~~ — **done**. What is left is per-CHILD: results, attendance, fees, library, forms | M / Q | smaller saving per entry and a much larger blast radius if a key is wrong. `my_child_results` is the results-day read, and the lever there is making the RPC cheap, not caching it | ☐ |
| **OI-27** | **Notice-publish invalidation not driven end to end** | Q / M | wired and typechecked; the mechanism is proved on the calendar. Not pressed on the compose screen because that sends real campaigns — needs a throwaway tenant | ☐ |
| **OI-24** | ✅ **ADDRESSED 2026-09-17.** `attendance_dashboard` and `library_dashboard` were the two named: attendance now reads a rollup (58.6 → 0.467 ms at 90k rows), library had two unbounded reads bounded. Every dashboard `pg_stat_statements` named is done | H–L / N | the remaining slow statements are the ones only volume will reveal — OI-4 | ☑ |
| **OI-30** | ✅ **DISCHARGED 2026-09-17.** The scan matched `await supabase…` and missed `await aHelperThatReads(…)` — 160 → **255** sites, 95 invisible. `node scripts/scan-n1.mjs` resolves helper names now and prints `via <name>`; every session it warned (I, J, K, L) has since run against the corrected list | I–L | the per-file counts in the H–L table below are the OLD ones and were never rewritten — re-scan rather than trusting them | ☑ |
| **OI-31** | ✅ **DONE 2026-09-17.** The bulk receipt cancellation and waiver loops read the school's approval bands ONCE per run instead of once per receipt — `bandedApprovalFrom(bands, …)`, same `chainFor`, same fallback | H | `bandedApproval` was one read plus one pure comparison, and the read is the whole band table: 200 receipts asked 200 times for answers differing only in an amount | ☑ |
| **OI-32** | ◐ **half closed, and the blocker on the rest is gone.** The narrowing check is read once per rule per sweep (24 birthdays → 1 query). `scripts/load/alert-audience-isolation.mjs` now asserts every queued message reaches only its own family — watched passing (20/20) and failing (`--inject-crossover`) | I / L | whoever batches guardian resolution has what Session I said it needed first: run the harness before and after | ◐ |
| **OI-34** | ✅ **CLOSED 2026-09-17.** 6 real holes fixed (0463 four writers, 0464 a getter that INSERTs, **0465 `purge_school` — no authorisation check, EXECUTE granted to `anon`**), 6 internal helpers revoked (0472/0473), **13 reader entry points guarded (0474)** | P | the reason it stayed open was a performance claim nobody measured: a `SECURITY DEFINER` SQL function with a `SET` clause is never inlined. Measured over 20,000 calls: **6,586 ms before, 1,494 ms after — 4.3× faster WITH the guard** | ☑ |
| **OI-35** | ✅ **DONE 2026-09-17 — all three rollups built** (attendance 0460–0462, exams 0466–0467, fees 0468–0469), plus **`library_dashboard` bounded** (0470) and G33 (`ci:rollups`) keeping them honest | N | `challans`/`refunds` got covering indexes (0471) rather than a rollup — not everything slow wants a summary table | ☑ |

---

## 0.1 — CONTEXT BLOCK (paste at the start of every session)

```
PROJECT: SchoolRadar — multi-tenant school ERP
REPO: /Users/mac/Documents/Deepak Personal/SchoolRadar
READ FIRST: SCALE-PLAN.md (this plan), AGENTS.md

STACK
  Next.js 16.3.5 App Router + server actions (120 action files, 30 API routes, 521 pages)
  Supabase Postgres, project qyjgjphpeghjnsqvmqzj, ap-south-1 Mumbai
  Vercel, region bom1
  NO Express, NO Redis, NO queue library — and none will be added

DB ACCESS (supabase CLI does NOT work on this project — use psql)
  export PATH="/usr/local/opt/libpq/bin:$PATH"
  psql "postgresql://postgres.qyjgjphpeghjnsqvmqzj:Eduorbiq%40123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres"

MEASURED STATE (2026-09-16)
  students 296 · profiles 177 · DB 80 MB · attendance 22,843 rows
  max_connections 60 · 390 tables · 1,415 indexes · 342 triggers · 581 functions
  pg_cron jobs: 1 · partitioned tables: 0
  await-inside-loop (N+1) sites: 158 · files already using Promise.all: 414

TARGET
  500 schools · 12.5M students · ~25M parent logins · ~50,000 staff
  ~2.5B attendance rows/year · 500k–1M messages/day

TWO NON-NEGOTIABLES
  1. Speed is the first priority. Correct-but-slow is a failed page.
  2. No school waits behind another. Every background job is per-school
     and independent.

REPO RULES — IMPORTANT
  - Do NOT run `supabase db push`. Migration numbers are duplicated (~30 reused);
    push silently skips files. Apply ONE file at a time with psql -f, then insert
    the row into supabase_migrations.schema_migrations(version, name) yourself.
  - Do NOT run prettier. There is no config; it reformats whole files.
  - Do NOT run `git stash`. Other sessions edit the same files concurrently.
  - Commit as EduOrbiq (already set in repo-local git config). Push to `origin` only,
    never to the `school-erp` remote.
  - One SQL statement per psql call when using a wrapper — a trigger can refuse a
    statement while a trailing SELECT still reports success.
  - CI AT HEAD ALREADY FAILS IN FOUR GUARDS. Measured 2026-09-17 in a clean
    worktree at HEAD, so this is a baseline rather than a rumour:
        ci:exams      FAIL   ci:migrations FAIL
        ci:screens    FAIL   (screens.generated.ts stale, 378 screens)
        ci:contract   FAIL   (2 checks: page-key mapping, admin row count)
        ci:counter    FAIL   (all 11 checks ✗ — it ends in a Supabase 403 and
                              never connects; it is not judging your code)
        ci:scope      FAIL   (teacher section scoping)
    ci:boundaries, ci:money, ci:cachekeys and ci:sendrate PASS at HEAD — if one
    of those goes red it IS your change. Re-baseline the same way rather than
    guessing: `git worktree add <tmp> HEAD`, symlink node_modules, copy
    .env.local, run the guard there.

CODE RULES FOR EVERYTHING YOU WRITE
  1. No `await` inside a loop over school data. Use set-based SQL or Promise.all.
  2. Never call an SMS/email/push provider inline. Insert into message_outbox.
  3. Every background job is per-school and independent.
  4. NEVER write a query that joins across two schools.
  5. Every new table with school_id gets an index on it.
  6. Any cap or truncation MUST log what it dropped.
  7. New time-series tables are partitioned from day one.
```

---

## 0.2 — How to close a session

Before ending, the session must:

1. Run its **Acceptance test** and paste the real output.
2. Append a short entry to `SCALE-LOG.md` (create if missing):
   `## Session <X> — <date>` · what changed · files touched · anything left undone.
3. Commit with message `scale(<phase>): <what>`.
4. State plainly whether the acceptance test **passed or failed**. Do not claim
   success on an untested change.

---

# 1. Timeline

Today is **16 September**. Launch is **1 October** — 15 days.

| Dates | Sessions | Outcome |
|---|---|---|
| **Sep 16–19** | **A** | Partitioning — the one item that cannot wait |
| Sep 22–23 | **B** | Pooling, indexes, timeouts, sweep scheduled |
| Sep 24–27 | **C** | AWS account, production access, bounce handling, cutover |
| Sep 29–30 | **D** | Seeded load test — estimates become facts |
| **Oct 1** | — | **Onboard school #1** |
| Oct → Nov | E–G | Outbox + per-school jobs (safe while live) |
| Nov → Dec | H–O | N+1 fixes, caching, summaries |
| Dec | P | Sharding seam |

### Safe up to

| After | Safe up to |
|---|---|
| Sessions A–D | **~50 schools** |
| Sessions E–G | ~150 |
| Sessions H–O | ~400 |
| Session P | 500+ |

**Onboard continuously from 1 October. You do not need to be finished to be safe.**

**What actually happened (2026-09-17).** A, B, E closed and C, D, F, G, Q part-ran
— all of it inside one day rather than across the three weeks above, so the dates
in the table are no longer the schedule; the tracker in §0 is. The schedule's own
promise still holds and is the thing to watch: **A–D buys ~50 schools, and D has
produced no measurement (OI-4), so that number is still an estimate rather than a
fact.**

---

# 1.5 CONCURRENCY MODEL — millions of people at once

**This section overrides earlier sizing assumptions. Read it before sizing anything.**

## The reframe that matters

Split every user into a **reader** or a **writer**. They are completely different problems
with completely different costs.

| | Who | How many at peak | The problem | The fix |
|---|---|---|---|---|
| **Readers** | Parents, students | **Millions** | Requests/second | **Caching + CDN** (cheap) |
| **Writers** | Teachers, staff | ~20,000–50,000 | DB connections + locks | Pooling, sharding (expensive) |

**Millions of simultaneous users is a CACHING problem, not a database problem.**

There are only ~50,000 staff in the whole system, so concurrent *writes* are bounded and
tractable. The millions are parents *reading* — and a page that is cached never touches
the database at all.

Getting this wrong means buying a ₹20L/month database to solve a problem a ₹50k/month CDN
solves better.

## The four peak scenarios

| Scenario | Concurrent | Req/sec (est.) | Verdict |
|---|---|---|---|
| **A** — normal day, spread out | ~50,000 | ~200 | trivial |
| **B** — one school publishes results | ~25,000 | ~50 | trivial |
| **C** — attendance rush, all schools 08:30 | ~20,000 **writers** | ~2,000 writes/s | **hard — needs sharding** |
| **D** — all schools publish results / fee deadline same day | **~25 MILLION readers** | **14,000–50,000 reads/s** | **hard — needs edge caching** |

**C and D are the two that decide the architecture.** A and B are noise.

## Scenario D — the millions

25M parents checking results in a 30-minute window:

```
WITHOUT caching:  25,000,000 requests -> all hit Postgres -> ~14,000 req/s sustained
                  => needs ~10 sharded clusters. Roughly Rs 15-25 LAKH/month.

WITH edge caching: each parent's page cached 60s at the CDN edge
                  -> CDN serves ~95% -> Postgres sees ~700 req/s
                  => one cluster + replicas handles it. Roughly Rs 50k/month extra.
```

**Same traffic. 20–30× cost difference.** This is why Session Q exists and why it must not
be deferred.

## Scenario C — the writers

20,000 teachers marking attendance between 08:30 and 09:00 is ~2,000 writes/second.
Writes cannot be cached. This is the case that genuinely needs sharding, and it is why
**sharding moves out of "beyond 500" and into "required at scale"** — see the revision
note in Phase 3.

Cheap mitigations, in order of value:

1. **Batch the attendance write.** One class = ONE insert of 40 rows, not 40 inserts.
   Cuts write count by ~40×. Do this in Session H–L.
2. **Stagger by school.** School timings already differ across India. Do not assume
   all 500 peak at the same minute — measure it before sizing for worst case.
3. **Offline-first attendance.** Teacher marks offline, syncs after. Removes the spike
   entirely. Consider for v2.

## Non-negotiables added by this section

8. **Every parent-facing read path must be cacheable.** If it cannot be cached, it must
   be justified in a code comment.
9. **Never cache across schools or across academic years.** Cache key must always include
   `school_id` and, for portal pages, the academic year. Getting this wrong shows a
   parent another family's data — the worst bug this system can have.
10. **Writes are never cached.** Read-after-write always goes to primary.

## Revised "safe up to"

| After | Safe up to (schools) | Safe up to (concurrent readers) |
|---|---|---|
| A–D | ~50 | ~50,000 |
| E–G | ~150 | ~100,000 |
| **+ Q** | ~150 | **~5,000,000** |
| H–O + R | ~400 | ~10,000,000 |
| P (sharding) | 500+ | 25,000,000+ |

**Q buys more concurrency headroom than every other session combined.**

### Why A must be first

Only one item gets dramatically harder once real schools are live:

| | Today | After 2 months of 10 live schools |
|---|---|---|
| `attendance` rows | 22,843 | ~3,000,000 |
| Conversion | minutes, no downtime | maintenance window |
| Rollback if it fails | free | real data at risk |

Everything else — pooling, indexes, SES, outbox, N+1 fixes — is safe to do with
schools already running.

---

# PHASE 0 — Before launch

---

## SESSION A — Partition the time-series tables  ✅ DONE

**STATUS — done 2026-09-17, acceptance PASSED.** Five tables are one partition a
month. Left behind: retention is possible but unwritten (OI-20), and a bare
`.eq('id', …)` on these tables now fans out across every partition (OI-19).

**Deadline: before any real school is onboarded.** 3 days.

### PROMPT

```
Task: convert the time-series tables to monthly declarative partitioning
(PARTITION BY RANGE on the date column).

Tables:
  attendance
  student_attendance_punches
  staff_attendance_days
  message_log
  app_error_log

Requirements:
  - Write ONE migration file per table, numbered above the highest existing
    migration. Check the highest number first — numbers in this repo are duplicated,
    so verify against BOTH the files on disk and supabase_migrations.schema_migrations.
  - Preserve every existing row, index, FK, RLS policy and trigger. List what each
    table has BEFORE you start, and verify each one again after.
  - Add a pg_cron job that creates next month's partition automatically, with
    partitions created 2 months ahead so a missing partition can never reject an insert.
  - Create partitions covering all existing data plus the next 6 months.
  - Apply with psql -f, ONE file at a time, then insert the schema_migrations row.
  - RLS: confirm policies apply to the partitioned parent and are inherited.

Acceptance test (paste real output):
  1. SELECT count(*) on each table matches the count from before the change.
  2. EXPLAIN on a one-month attendance query shows only ONE partition scanned.
  3. An INSERT for a date 3 months in the future succeeds.
  4. RLS still blocks cross-school reads — prove it with a query as a normal role.

If any acceptance step fails, roll back and report. Do not leave a table half-converted.
```

---

## SESSION B — Pooling, indexes, timeouts, sweep schedule  ✅ DONE

**STATUS — done 2026-09-17, all four acceptance tests PASSED.** The hourly sweep
is live and proved itself on GitHub run 35182672864. One thing open:
`CHAT_SCHEDULED_DISPATCH_SECRET` is not on Vercel production, so the chat sweep
answers 503 (OI-6).

2 days. Safe to run with schools live.

### PROMPT

```
Four independent tasks. Do all four.

1. CONNECTION POOLING
   DONE — and the finding was that there is nothing to switch. This app has NO
   Postgres driver: all clients are @supabase/ssr speaking HTTPS to PostgREST, which
   holds the connections. max_connections=60 is NOT an application wall.
   Measured instead: 200 concurrent reads, 0 errors, p95 1173ms.
   IMPORTANT: saturation here looks like a QUEUE, not errors — throughput flattens
   while latency climbs linearly and every request still returns 200. Watching for
   "connection errors" will never warn anyone. Watch p95 against the single-request
   baseline. The lever is cheaper queries (Sessions H-N), not pooling.
   Guarded by `npm run ci:pooling`.

2. TWO MISSING INDEXES
   These tables have school_id with no index on it:
     session_identity, chat_scheduled_messages
   Use CREATE INDEX CONCURRENTLY. Ship as a migration.

3. maxDuration ON DISPATCH ROUTES
   None of these declare maxDuration, so they run at the platform default.
   This is a live bug at any school count:
     src/app/api/communication/dispatch/route.ts
     src/app/api/communication/alerts-dispatch/route.ts
     src/app/api/library/notifications-dispatch/route.ts
     src/app/api/attendance/report-dispatch/route.ts
   Add `export const maxDuration = 300`. Compare with the routes that already set it:
   src/app/api/documents/pdf/route.ts (60) and parent-forms files route (300).

4. SCHEDULE THE SWEEP
   `npm run sweep` (scripts/dispatch-sweep.mjs) has NO scheduler. vercel.json has no
   "crons" key, there is no .github/workflows, the local crontab is empty. Every
   scheduled alert is dead right now while the UI shows it armed.
   The routes require an HMAC of a unix timestamp. Vercel Cron cannot produce that,
   so either add a bearer-token path to the routes or trigger from an external runner.
   Choose one, explain why, implement it.
   Acceptance: a scheduled alert fires with NOBODY running a command.
```

---

## SESSION C — Mail sender + monitoring  🟡 LIVE IN SANDBOX

**STATUS 2026-09-17 — the account exists and real mail has been sent and
delivered through SES.** `ap-south-1`, enforcement HEALTHY, credentials in
`platform_integrations` and enabled. `ses:accept --only=preflight` reads
**4 passed · 2 failed**, and both failures are console work, not code.

Still open: **OI-1 (production-access ticket — NOT FILED; the account is in the
sandbox at 200/day, 1/sec, verified recipients only)**, OI-2 (SNS topic,
configuration set, event destination), OI-3 (the Gmail cutover — note
`loadIntegration` returns a school's own row regardless of `is_enabled`, so the
cutover must DELETE those rows, and only after each school has verified a sender
or it goes silent).

Done beyond the console work:

* **The sender model changed** — see below. Schools verify their own address at
  `/settings/mail-sender`; the platform-domain fallback is retired.
* **Two shipped defects found and fixed**, both by using the thing rather than
  reading it:
  * `registerMailIdentity` upserted with `onConflict: 'identity'` against an
    EXPRESSION unique index (`lower(btrim(identity))`). Postgres resolves the
    arbiter at plan time, so it failed on **every** call — registering a domain
    created the identity at AWS and then always failed to record it.
  * `signV4` signed the canonical path **single-encoded**. SigV4 requires each
    segment encoded twice for non-S3, so every email-address identity got 403
    `SignatureDoesNotMatch` — an error naming the secret key, not the path.
    Invisible while only domains were tried, because unreserved characters
    survive both encodings unchanged. The test that claimed to cover it used
    `mail.example.com`, whose dots `encodeURIComponent` does not escape.

**Status 2026-09-17 (third pass):** every line of code this session owns is written,
type-clean and tested. **No code remains.** What is left is an AWS account, about
forty minutes in two consoles, and one support ticket with a 24-48h queue — none of
which can be done from a Claude session.

**→ The console work is `SES-SETUP.md`, step by step.**
**→ The acceptance test is `npm run ses:accept`, one command.**

The third pass added the acceptance harness the first two could not run, and found
two defects by reading the cutover's preconditions backwards rather than by pressing
buttons that need an account:

* **the Gmail cutover could never have been pressed.** It refuses an account that is
  not `is_verified`, and *nothing on this platform ever set that flag on the shared
  mail row* — `recordTest` stamps `school_integrations` only, and `testChannel`,
  which does stamp the shared row, is typed `'sms' | 'whatsapp'`. The one button
  that ends the shared Gmail account was disabled for everybody, permanently, and
  its refusal named a test that did not do what it said. `testSharedMail` now stamps
  the row it is a test of.
* **the test send could send as another tenant's domain.** It read `mail_identities`
  with no school scoping while `resolveMailSender` scopes it, so a domain one school
  verified counted as any school's — the test would report a sender the real send
  would not use, and the message itself went out as the other school's address. Not
  reachable today because no two schools share a mail domain; reachable on the first
  trust that runs three schools on one.

Nothing has moved off Gmail; the four schools still share one app password, and that
password is dead.

### What was built

| File | What |
|---|---|
| `src/lib/messaging/sigv4.ts` | AWS Signature V4, no SDK |
| `src/lib/messaging/ses.ts` | SES v2 over HTTPS — send, identities, quota |
| `0412_ses_sending_identities.sql` | `mail_identities` + platform mail row, seeded off |
| `0413_operations_monitoring.sql` | grouping in SQL for /master/monitoring |
| `master/integrations` → Email tab | credentials, quota, domains, test send, cutover |

### The sender model — CHANGED 2026-09-17

**Superseded.** Step 2 below — the platform-domain fallback — was removed by a
product decision after the SES account went live. The platform sends **nothing** as
itself: a school mails its parents from an address that school has verified, or it
does not mail them yet.

`resolveMailSender()` in `send.ts`, per message, memoised 60s:

1. School's **own** domain OR **own address**, if `mail_identities` shows it
   SES-verified → From is the school's real address.
2. ~~`<school-code>@<platform-domain>`~~ — the branch remains in code and fires only
   if an operator sets `mail_domain`, which the setup guide now says to leave empty.
   `ses:accept`'s preflight FAILS if it is set.
3. Address stated but not verified → `via: 'unverified'`, **nothing sent**, logged
   `skipped` with the reason. Refused locally rather than at AWS — the old behaviour
   spent a signed call and a `failed` row per recipient to discover something already
   known locally.
4. No address on its profile → `via: 'profile-only'`, same refusal, different sentence.

Schools self-serve at **Settings → Mail sender**
(`features/integrations/sender-actions.ts`). Console steps are in `SES-SETUP.md`.

### Why NOT "send from the school's gmail.com address" — CORRECTED

The original claim was too strong, and acting on it would have refused a working
configuration. The accurate version:

* `yahoo.com` publishes DMARC **`p=reject`** — SES-sent mail claiming a Yahoo address
  is **refused by the recipient**. This genuinely cannot work, and those domains are
  turned away at the form in `features/integrations/identity.ts`.
* `gmail.com` publishes **`p=none; sp=quarantine`** — SES-sent mail from a *verified*
  Gmail address **is delivered**. It is not DKIM-aligned with `gmail.com` so it is more
  filterable than a verified domain, but "heavily spam-foldered" overstated it. Verified
  on the live account 2026-09-17: registered a Gmail address as an SES identity, sent
  through the real `sendSesEmail`, and it arrived.

A school that owns a domain should still register the domain — it is signed as the
school and covers every address at once. A school whose only mailbox is Gmail is not
blocked from using the platform.

### Why the API and not SMTP

Every send runs in a Vercel function destroyed after one request, so nodemailer's pool
never sees a second message. SMTP pays TCP + TLS + STARTTLS + AUTH **per email**; the
API pays one signed POST. (Re-evaluate only if sends move to the always-on worker
container from Session F.)

### REMAINING WORK — NOT A PROMPT ANY MORE

**Do not open a Claude session for this.** There is no code left to write. Follow
`SES-SETUP.md`, which is the list below turned into console steps, and then run
`npm run ses:accept`.

The original prompt is kept below because its *reasoning* — why the ticket goes
first, why bounces had to exist before volume, why the simulator — is still the
reason each step is there.

```
Session C is half done. Read SCALE-LOG.md "Session C" first, then finish it.

1. AWS ACCOUNT + PRODUCTION ACCESS  —  DO THIS FIRST, TODAY
   New SES accounts start in SANDBOX: they can only send to verified addresses.
   Leaving sandbox is a support ticket — usually 24-48h, sometimes longer, and they
   may ask follow-up questions. Launch is 1 October. File it before writing any code
   so the wait runs in parallel.
   Also request a sending-rate increase: SES starts around 14 emails/sec.

2. BOUNCE AND COMPLAINT HANDLING  —  ✅ BUILT 2026-09-17 (0427). AWS SIDE REMAINS.
   The application half is done and tested:
     - POST /api/messaging/ses-events, RSA-verified against a certificate fetched
       from a PINNED AWS host. 11 unit tests, most of them about that pin — the
       certificate URL is a field in the caller's own JSON, so verifying against a
       certificate the attacker also supplied proves nothing.
     - `mail_suppressions`. A hard bounce is platform-wide (a dead mailbox is dead
       for everyone); a complaint is scoped to the school complained about (a parent
       with children at two schools who reports one has said nothing about the
       other). Soft bounces are recorded and NOT suppressed.
     - `sendEmail` refuses a suppressed address before signing anything, and a
       suppression list that cannot be READ also refuses — the only place in that
       module where doubt resolves against sending, because guessing wrong costs the
       whole platform rather than one message.
     - Every message carries the school code as an SES tag, so a bounce arriving an
       hour later is attributed without scanning a partitioned table.
     - Rates on both screens: /master/integrations -> Email beside the quota, and
       /master/monitoring -> Delivery per school.

   WHAT IS LEFT, and it is all in the AWS console:
     a. Create an SNS topic and subscribe https://<host>/api/messaging/ses-events.
        The endpoint confirms the subscription itself, but ONLY to a pinned AWS
        SubscribeURL.
     b. Create a configuration set, name it in the Email tab's "Configuration set"
        field, and attach the topic as an event destination for at least Bounce,
        Complaint and Delivery. Without a DELIVERY destination the rates have a
        numerator and a thin denominator; without the others nothing is suppressed.
     c. Check the Delivery tab afterwards. "No delivery events recorded" and "the
        topic is not wired up" look identical from here, and the screen says so.

3. CUT OVER OFF GMAIL
   The Email tab's cutover button already refuses unless the shared account is enabled
   and verified, and names every school before acting. Run it once SES is live. Verify
   the four schools send afterwards. Keep the Gmail rows until that is proven.

4. CLOSE THE ACCEPTANCE TEST  —  ✅ AUTOMATED 2026-09-17. `npm run ses:accept`
   runs all of it through the real `sendEmail`, against Amazon's mailbox
   simulator, and exits non-zero on an undecided test as well as a failed one.
   It needs the cutover (item 3) done first: only two schools on this
   deployment are currently free of their own mail row, and the test asks for
   three.
   - 1,000 emails in one day across 3 schools, zero failures
   - one school on its own verified domain, one on the platform-domain fallback:
     both deliver, each with the correct From and Reply-To
   - a hard bounce enters the suppression list and is never retried. Use SES's
     simulator: send to bounce@simulator.amazonses.com and complaint@simulator.
     amazonses.com, then confirm the address appears in `mail_suppressions` and that
     a second send to it is logged `skipped` rather than attempted.
   - (already passed 2026-09-17) break a credential, see a visible alert. Proved
     against DEMO's real dead Gmail password, which surfaced in seconds. Re-run it
     only if you change the banner.

PROVIDER NOTE: SES is built. Resend was considered (better DX, bounces handled for
you, live in an hour) but SES is already written and unit-tested, and implements the
sender model above. Switching now discards working code to save setup time we still
have. Finish SES. Keep every call site provider-agnostic so the option stays open.

LATER, NOT NOW: sending THROUGH a school's own mailbox (Google OAuth, or app password
over SMTP) would put mail genuinely in their Sent folder, make replies native, and cost
us nothing. But consumer mailboxes cap at 300-2,000/day, which cannot carry bulk, and
Google's OAuth app review for mail scopes takes weeks. Worth having as an option for
schools that demand it; never as the bulk path. Revisit after Session F moves sends to
a long-lived worker where SMTP pooling actually works.
```

---

## SESSION D — Seeded load test  ◐ PARTLY DONE — NO NUMBERS

**STATUS — the fixture was built, run at 8,000 students / 1.17M attendance rows,
and torn down. Not one measurement was taken** (OI-4), because the database
filled its disk and Supabase put the whole project into read-only. The run found
four real defects instead, the worst of them OI-5. `measure-volume.mjs` is ready
and needs **its own Supabase project** — do not re-seed the shared development one.

1 day. **Do this before onboarding school #1.**

Several numbers in this plan are calculated, not measured. This session turns them
into facts.

### PROMPT

```
Task: create a seeded load test at real volume and report the TRUE numbers.

1. Write a seed script creating ONE school with 25,000 accounts
   (~8,000 students + guardians + ~150 staff), a full year of attendance,
   fee structures, and exam data. Follow the existing scripts/ seed patterns.
   It must be idempotent and must have a clean teardown — study purge_school().

2. Measure and report, with real output:
   - time for a full alert sweep for that one school
   - time for fee generation across all 8,000 students
   - p50/p95 load time for the 10 heaviest pages
   - queries per page load for those 10 pages
   - which queries exceed 500ms (pg_stat_statements)
   - peak connection count during the run

3. Compare against the estimates in SCALE-PLAN.md and write the real numbers into
   a new section "13. Measured at volume". Mark clearly where my estimate was wrong.

Do NOT fix anything in this session. Measure only. A clean measurement is the
deliverable.
```

### GO / NO-GO before school #1

*(Re-checked 2026-09-19. Three of these were already true and the list had not
been told — which is the same lesson OI-6 and OI-7 both taught: check a stuck
item against the system before working around it.)*

- [x] Attendance tables partitioned (A) — 2026-09-17, migrations 0420–0426
- [x] **`maxDuration` set on the dispatch routes (B)** — 2026-09-19. All **five**,
      not four: `communication/dispatch`, `communication/alerts-dispatch`,
      `chat/scheduled-dispatch`, `library/notifications-dispatch` and
      `attendance/report-dispatch` each carry `maxDuration = 300`
- [x] **Sweep fires on its own (B)** — 2026-09-19, read off `cron.job_run_details`
      for the last 24 hours: all five hourly sweeps **24 of 24 succeeded**, and
      `outbox-drain` (every 30 s) **2,869 succeeded, 2 failed** — 99.93%,
      unattended. The two failures are worth a look but do not hold the gate
- [x] Monitoring shows a failure within 15 min (C) — 2026-09-17, in seconds rather
      than minutes, and against a real dead credential rather than a staged one
- [◐] **Load test run, real numbers recorded (D)** — numbers exist now and are in
      §Session R and OI-37: p50 flat 80–135 ms from 1 to 64 concurrent, 300–544
      req/s, zero failures, PostgREST using 11 of 60 connections. What is still
      missing is the shape D actually asked for — **a full YEAR of history**, not
      a full roll. Volume in the roll is proved; volume in the past is not
- [◐] **"Pooler live, 200 concurrent loads pass" (B) — the item needs rewording.**
      The application opens **no Postgres connections at all**; every read goes
      over HTTP to PostgREST, which pools internally and held 11 of 60 while
      serving 544 req/s. So "is the pooler live" is not the question that
      protects this system, and 200 concurrent *database* connections is not a
      state it can reach. The real ceiling is PostgREST throughput and 2 shared
      vCPUs — measured above, and not the binding constraint
- [ ] SES live out of sandbox, bounce handling built, shared Gmail cut over (C)
- [ ] **A sender identity per tenant (C / OI-38)** — new, and it is the item that
      actually stops school #1 sending. A shared gateway can send for anybody; it
      cannot say who from. DLT registration + verified reply address
- [ ] **Storage plan raised before school #2's year fills (OI-37)** — 250 MB holds
      roughly two school-years of attendance

---

# PHASE 1 — Nothing lost, no school waits

Safe to build while schools are live.

---

## SESSION E — `message_outbox`  ✅ DONE

**STATUS — done 2026-09-17, acceptance PASSED:** 10,000 queued, the worker killed
mid-run, nothing lost and nothing sent twice; re-run at 50,000 with the same
result. The plan asked for 2,000,000 and that has still never run (OI-17).
Also open: OI-7 (the drain secret), OI-9 (the drain is every five minutes, so
rung 1 is MINUTES not seconds), OI-10 (13 files still send inline), OI-11, OI-20.

3 days.

### PROMPT

```
Task: add a durable message outbox.

PROBLEM: message_log (migration 0051) records what ALREADY happened. It has no
attempts and no retry_at columns. It is a log, not an outbox. If a send fails or a
server restarts mid-run, the message is gone with no way to retry — and the UI
already told the user it was sent.

1. Create message_outbox:
     id, school_id, channel (sms|email|push|whatsapp), recipient, body,
     template_id, dlt_id, priority smallint default 5, status default 'pending',
     attempts smallint default 0, retry_at, provider_ref, error,
     created_at, sent_at
   Partial index on (status, priority, retry_at) WHERE status='pending'.
   Index on (school_id, created_at desc). Apply tenant RLS like neighbouring tables.
   Partition by month from day one (see rule 7).

2. PRIORITY LADDER — implement, do not skip:
     1 = OTP, emergency, school closed        -> seconds
     3 = absent today, fee due today          -> minutes
     5 = birthday, reminders, reports         -> same day
   Without this a birthday message blocks an emergency message.

3. Change notifyAlert() in src/features/communication/alert-dispatch.ts to INSERT a
   row and return. It must NEVER call a provider inline. Keep its never-throws
   contract: an alert must never break the thing it reports on.

4. Write a drain worker that claims rows with FOR UPDATE SKIP LOCKED, sends, and on
   failure sets attempts+1 and retry_at = now() + backoff.

Acceptance: queue 10,000 messages, kill the worker mid-run, restart it.
Every message sends EXACTLY ONCE. Paste the counts.
```

---

## SESSION F — Per-school parallel job runner  ◐ BUILT, NOT DEPLOYED

**STATUS — `school_runs` and the worker are written, tested and proved against
the real app; no Fly app exists, so nothing runs** (OI-8). While it ran, this
session also swept the 1,000-row ceiling: 13 of 301 unbounded reads fixed, the
`selectAll` tool written, and **288 left for Sessions H–L** (OI-18).

4 days. **This is the "no school waits" session.**

### PROMPT

```
Task: replace the single giant sweep with independent per-school jobs.

PROBLEM: src/app/api/communication/alerts-dispatch/route.ts line ~487 loops
`for (const rule of rules)` and awaits fireAlert() one at a time; fireAlert then
loops `for (const person of people)` awaiting each send. At 50 schools that is
~130,000 sequential calls — roughly 9 hours inside ONE http request that is killed
after 60s, with no cursor and no resume. It restarts from the top each hour and
re-sends to the same parents.

DESIGN:
  pg_cron — ONE job, hourly
     -> inserts 500 rows, one per school, into school_runs
  school_runs (school_id, job_type, status, started_at, finished_at, error, attempts)
     -> N workers claim rows: SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1
  all schools run AT THE SAME TIME

RULES:
  - NO Redis, NO BullMQ, NO queue product. Postgres SKIP LOCKED only.
  - school_runs is a bookkeeping TABLE, not a queue service. It is required —
    without it you cannot know which schools finished or retry the ones that failed.
  - Each job body must be SET-BASED SQL. One INSERT ... SELECT writes all rows.
    Never loop over students. 25,000 students must be ~200ms, not 20 minutes.
  - Do NOT create 500 cron jobs. One cron, 500 rows.

SIZING: each school's job under 2s => 500 schools / 20 workers = under 60 seconds
for all 500. If it slows, the only knob is more workers.

WHERE WORKERS RUN: Vercel kills functions at 60s, so drain workers belong in one
small always-on container (Railway or Fly.io, ~2-4 replicas). Website stays on Vercel.
Same database, so no data split. Recommend and implement one.

Acceptance: seed 500 schools. All jobs complete in under 60s — paste the timing.
Then corrupt school #47's data on purpose: the other 499 must still finish.
```

---

## SESSION G — Batch senders + channel preference  ◐ PARTLY DONE

**STATUS — built across three passes; all five gateway adapters are paced and
G31 (`npm run ci:sendrate`) stops a sixth arriving unpaced.** Where the line
falls: **no school can pull the cost lever** — there is no WhatsApp gateway on
any tenant (OI-12) — and the acceptance ran at 50,000, not 2,000,000 (OI-17).
Also open: OI-13, OI-14, OI-15, OI-16, OI-25.

3 days. **This session decides your running cost.**

### PROMPT

```
Three tasks.

1. BATCH SENDING — the difference between possible and impossible.
   Currently alert-dispatch.ts does `for (const person of people) await sendSms(...)`
   — one HTTP call per person. Replace with batched provider calls:
     Push (FCM)   ~500 devices per call -> 2M messages = ~4,000 calls  = 1-2 min
     SMS bulk     1,000+ numbers/call   -> 2M messages = ~2,000 calls  = 2-5 min
     Email (SES)  ~50 per call
   Group pending outbox rows by (school, channel, provider) and send in batches.
   Add a per-provider rate limit setting so the gateway never blocks us.
   CONFIRM the real batch size and per-second limit with the provider before coding;
   if unknown, make both configurable and state the assumption in code comments.

2. REMOVE MAX_PER_ALERT
   src/app/api/communication/alerts-dispatch/route.ts line 53 caps at 200 and logs
   NOTHING about what it dropped. Date-bounded finders are fine, but
   student.document_missing and admission.documents_pending have no date filter — at
   25,000 students that is thousands of parents never told.
   With the outbox the cap is unnecessary. Remove it. If any cap remains it MUST log
   what it dropped (repo rule 6).

3. CHANNEL PREFERENCE — THE COST LEVER
   At 500 schools, messaging is the largest running cost, not servers:
     500,000 messages/day by SMS  = Rs 75,000-125,000 PER DAY
     the same by push (FCM)       = Rs 0
   Implement: push if the app is installed, SMS only for (a) priority 1 urgent and
   (b) parents with no app. Make the policy configurable per school.
   This one change is worth more than every other optimisation in this plan.

Acceptance: 2,000,000 queued messages drain with no loss and no duplicates.
Report wall-clock time and the SMS-vs-push split.
```

---

# PHASE 2 — Pages stay fast

**The biggest phase. 4–6 weeks. Do not underestimate it.**

Regenerate the N+1 list any time with the script in §3.

**Fix pattern for every session H–L:**

| Before | After |
|---|---|
| `for (x of list) await db.insert(x)` | one `insert ... select`, or one multi-row insert |
| `for (x of list) await db.select(x.id)` | one `select ... where id in (...)`, map in JS |
| independent awaits in sequence | `Promise.all([...])` |

**414 files already use `Promise.all` correctly.** The pattern exists in this repo —
copy from the files that already do it right rather than inventing a new style.

---

## SESSIONS H–L — the 158 N+1 sites  ◐ ALL FIVE RUN — 160 → 244 sites seen, the real ones fixed

**STATUS — H ran on 2026-09-17, and its first finding is about this section
rather than about fees: the site table below is wrong, and was wrong for every
session in it.** The scan that produced it matched `await supabase…` and could
not see `await aHelperThatDoesTheReads(…)`, so it named fifteen safe catalogue
loops in `fees/actions.ts` and missed the bulk challan run — ~30 round trips per
child, up to 200 children, strictly sequential. The scan is a file now
(`node scripts/scan-n1.mjs`), it resolves helper names, and the real count is
**255 sites, not 160** (OI-30). **Re-scan before starting I, J, K or L.**

The other list, `node scripts/scan-unbounded.mjs`, is the 1,000-row ceiling
(OI-18): 17 reads that MULTIPLY, 282 per-student, and 1,547 catalogue reads that
must be left alone. Triage by whether a read multiplies, never by a per-file
count. Two standing rules: OI-19 and OI-24.

The shape H settled on, and the one I–L should copy where a batch writes
anything numbered: **read a few at a time, write in order.** `mapWithLimit`
(`src/lib/db/map-with-limit.ts`) is the read pass; the write loop stays
sequential, because a number series stamps rows in the order they are written.
No session here can close the "measured at 25,000 students" bullet until OI-4
provides a fixture — say so rather than leaving it ticked.

| Where the remaining 242 sites are | |
|---|---|
|   21  `features/fees/actions.ts` |
|   20  `app/api/communication/alerts-dispatch/route.ts` |
|   14  `app/api/communication/dispatch/route.ts` |
|   11  `features/exams/publish-sweep.ts` |
|    9  `features/parents/actions.ts` |
|    9  `features/staff/actions.ts` |
|    7  `features/exams/masters-actions.ts` |
|    6  `features/bulk-upload/commit.ts` |
|    6  `features/communication/outbox-drain.ts` |
|    6  `features/exams/edit-actions.ts` |
|    6  `features/transport/assign-bulk-actions.ts` |
|    5  `features/academic-setup/teacher-mapping-actions.ts` |

**These counts are from `node scripts/scan-n1.mjs`, re-run 2026-09-18, and they
replace a table that was wrong in both directions.** The original listed 21 sites
for H and 12 for J; the scan behind it could not see `await aHelperThatDoesTheReads(…)`,
so it missed 95 sites across the codebase and named fifteen safe catalogue loops
in `fees/actions.ts` as the work (OI-30).

**A count is not a work list.** `fees/actions.ts` still leads at 21 and almost
all of them should stay: loops over the school's own catalogue, one form's own
lines, a deliberately-sequential numbering loop, and an already-chunked batch.
The four real N+1s in it were found by reading, not by ranking. Re-scan, then
read what the loop is OVER — rows that grow with the school, or a dozen fee
heads that never will.

**Start with H.** Fee generation runs for every student in a school — 25,000 students
in a loop is 25,000 round trips, roughly 8–20 minutes for ONE school (estimated).

### PROMPT (adapt the file list per session)

```
Task: remove the N+1 database patterns from these files:
  <paste the file list for this session>

A database call inside a loop means 25,000 students = 25,000 round trips.

For EACH site:
  1. Show the current code and say how many round trips it makes at 25,000 students.
  2. Rewrite as set-based SQL (one INSERT..SELECT / one WHERE id IN) or Promise.all.
  3. Prove behaviour is unchanged — money and marks especially. If a loop exists
     because each iteration DEPENDS on the previous one, leave it and write a comment
     saying why. Do not force-batch something order-dependent.

CAUTION: this repo has strict money rules enforced by CI (npm run ci:money,
ci:receipt, ci:collect, ci:numbering). Run the relevant guards after changes.
Note: ci:exams (G13) and ci:migrations (G12) already fail at HEAD — pre-existing.

Acceptance:
  - re-run the scan script from SCALE-PLAN.md section 3; report before/after counts
  - `npm run lint && tsc --noEmit` clean
  - relevant ci: guards pass
  - for the heaviest path, paste measured before/after timing at 25k students
```

---

## SESSION M — Caching pass  ☐ NOT STARTED

**STATUS — not started. Read SESSION Q first.** Q audited this and found there
is no caching in the application at all (OI-21) — and that the obvious shape
would leak one family's data to another. G30 (`ci:cachekeys`) already guards the
keys; it is not yet in the aggregate `npm run ci` (OI-23). Enabling
`cacheComponents` is its own piece of work (OI-22).

5 days.

### PROMPT

```
Task: cache the data that barely changes.

113 files use caching; 45 force dynamic. Data re-fetched on EVERY page load that
changes maybe once a term: school name and profile, class list, section list,
subject list, fee heads, grading scales, academic sessions, permission catalogue.

At 500 schools this is millions of pointless queries per day.

  - Cache per school, keyed by school_id, with EXPLICIT invalidation on write.
  - Never cache anything money-related, anything permission-related that could
    widen access, or anything year-scoped without the year in the key.
  - Note: the parent portal is year-scoped — a child is one row per academic year.
    Getting a cache key wrong here shows a parent the wrong year's data. Include
    academic year in every portal cache key.

Acceptance: median queries-per-page-load across the 20 heaviest pages drops >=50%.
Paste before/after counts. Prove invalidation works: change a class name, confirm
it appears immediately on a cached page.
```

---

## SESSION N — Summary tables  ✅ ALL THREE BUILT

**STATUS — all three rollups are built, proved and live.** attendance (0460–0462,
326/326 rows matched, trend 3,710 → 33), exams (0466–0467, 128/128 groups and
12/12 dashboard keys), fees (0468–0469, 12/12 keys and money to the paisa on both
tenants). Each was installed beside its old definition as a `_probe` and compared
key by key as a signed-in admin BEFORE replacing it.

**Do not populate the remaining two through Session F's worker, as the prompt
below says.** That worker is written and NOT DEPLOYED (OI-8), so a rollup built
on it would never fill and dashboards would read zeros — the trap OI-33 found in
the outbox. **`pg_cron` is already running five jobs in this database** and needs
nothing deployed. Route the READ through a `case` fallback to the live query, so
a school with no rollup rows is slow rather than silently short.

5 days.

### PROMPT

```
Task: stop dashboards counting billions of rows live.

At 500 schools, attendance is ~2.5 BILLION rows/year. A dashboard that counts live
over that will never be fast.

Build nightly rollup tables (per school, per class, per month):
  - attendance % per class per month
  - fees collected / outstanding per class
  - exam pass % per class per assessment
Populate via the per-school job runner from Session F — one job per school, set-based.

Dashboards read the rollup. Keep a "live" path only where the number MUST be current
(today's attendance, today's collection) and make that path narrow.

WARNING: existing dashboard RPCs have unit traps documented in the repo — campaigns vs
recipients, two different meanings of "no department", and by_month is rolling calendar
months with no year-over-year. Match the existing definitions exactly or the rollup
will silently disagree with the live number.

Acceptance: every dashboard under 1s at 500-school data volume. Rollup numbers match
the live query exactly for a sample school — paste both.
```

---

## SESSION O — Read replica + index verification  ☐ NOT STARTED

**STATUS — not started.** Carries OI-5, the advisory-lock ceiling in
`iam.compile_user()` that no large school can survive.

4 days.

### PROMPT

```
Two tasks.

1. READ REPLICA
   Route reports, dashboards, exports and PDF generation to a read replica so a heavy
   report cannot slow a teacher marking attendance. Writes stay on primary.
   Be careful with read-after-write: anything a user just saved must be read from
   primary, not the replica.

2. INDEX VERIFICATION AT VOLUME
   1,415 indexes exist but were planned at 296 students. Using the Session D seeded
   dataset, run pg_stat_statements and EXPLAIN ANALYZE on the 50 slowest queries.
   Add missing indexes; drop genuinely unused ones.

   NOTE: high seq_scan counts on small tables today (profiles: 431,070) are CORRECT —
   Postgres prefers a seq scan on a tiny table. Judge only against seeded volume.

   Do NOT benchmark immediately after applying a migration — PostgREST's schema reload
   fakes a 5-10x penalty and has already caused one shipped-then-reverted change in
   this repo. Wait for it to settle.

Acceptance: no query over 500ms at 500-school volume. Paste the top-20 list.
```

---

# PHASE 3 — Sharding

> **Revised after §1.5.** Sharding was originally "beyond 500 schools". With millions of
> concurrent users it is driven by **write throughput** (Scenario C), not school count.
> Do Session Q first — if the CDN hit rate is above 90%, sharding can still wait.
> If Session R shows writes saturating a single cluster, bring this forward.

## SESSION P — Sharding guard + CDN  ◐ GUARD DONE

**STATUS — task 1 is done: G32 (`npm run ci:sharding`) is written, self-tested
and in the aggregate `ci`.** Its audit is the finding: **58 `SECURITY DEFINER`
functions take a school id and never check it** (OI-34) — the hole 0287 fixed
once and every module built since re-opened. The guard freezes the list so a
59th cannot appear; it does not fix the 58.

Task 2 (the asset CDN) is a console change, not code. The prompt's warning
stands: do not split the database across regions.

4 days.

### PROMPT

```
Two tasks.

1. THE SHARDING SEAM — the most valuable CI guard in this repo
   Past ~300-500 schools you will split into ~5 Postgres clusters, 100 schools each.
   You are NOT building that now. You are protecting the ability to do it.

   THE ONE RULE: never write a query that joins data across two schools.

   311 tables are already school_id scoped with RLS, so the code is close. Write a CI
   guard (scripts/ci/) that fails any query joining across schools, and wire it into
   the `ci` script. The repo already runs 40+ guards — follow their existing style.

   Also audit for existing violations and list them. There is a known class of bug
   here: SECURITY DEFINER functions bypass RLS, and several modules re-introduced a
   p_school hole after it was fixed once. Check those specifically.

2. CDN FOR ASSETS
   For schools far from Mumbai: static assets and documents only.
   DO NOT move or split the database across regions. Cross-region writes create
   correctness bugs far worse than latency.

Acceptance: the guard fails on a deliberately cross-school query and passes on HEAD
(allowing for the known pre-existing G12/G13 failures).
```

---

---

## SESSION Q — Edge caching + CDN  ◐ AUDITED, GUARD BUILT, NOTHING CACHED

**STATUS — the premise was audited and corrected, the guard that has to exist
before any caching is written now exists (G30, rewritten twice — see the log for
why), and the first cached read in this codebase is live: the parent calendar,
1 page of 14, split into a shared per-school read and a per-request personal
filter, measured at 4 loads → 1 query.** The other portal pages are not done
(OI-21); Notices is next (OI-26). **Do not build CDN cache headers for the
parent portal**: every parent page reads through RLS, so a
shared edge cache keyed on the URL would serve the first family's fees and
results to everybody behind it. Read the audit below before the prompt.

5 days. **Run immediately after Session G. This is the concurrency lever.**

### READ THIS BEFORE THE PROMPT — audited 2026-09-17, and the premise is wrong

The lever is real. "CDN" is not how it is pulled here, and building what the
prompt literally asks for would leak one family's data to another.

**Every parent page reads through RLS under the viewer's own JWT.**
`createClient()` is the request-scoped client carrying that parent's cookies;
`(parent)/parent/notices/page.tsx` says it outright — "0117 put it in the SELECT
policy, so this query returns what this family may read and nothing else." The
HTML of a parent page is therefore a function of WHO ASKED. A shared CDN cache
keyed on the URL serves the first family's notices, fee statement and results to
every family behind it. That is the bug the prompt itself calls the worst
possible one, arrived at by following the prompt.

**So the 95% hit rate does not follow.** It assumes shared, non-personalised
content. What is genuinely shareable here is per-school or per-class — calendar,
timetable, fee STRUCTURE, a whole-school notice — and reaching it means
separating the shared read from the personal one, which is an architectural
change and not a cache header.

**The correct mechanism in Next 16.3.5** (from
`node_modules/next/dist/docs/01-app/02-guides/authentication-with-cache-components.md`):
resolve identity OUTSIDE the cache, pass the ids in as arguments so they become
the cache key, read with the admin client scoping explicitly, and keep the
cached function unexported so no caller can pass somebody else's id.

Three facts that change the sizing:

* `cacheComponents` is **not enabled**, and turning it on flags every route that
  reads a session — which here is essentially all 521 pages. The docs give a
  per-route opt-out (`export const instant = false`) precisely so this is done
  gradually. Budget for that, not for a flag flip.
* `'use cache: private'` does **not** help. It never reaches a server cache, so
  it removes no load from Postgres across requests.
* plain `'use cache'` is in-memory and per-instance — "evicted under pressure
  and, in serverless, doesn't persist across instances". The durable
  cross-instance sharing the 95% figure needs is `'use cache: remote'`.

**Starting point measured: there is no caching in this application at all.** No
`use cache`, no `unstable_cache`, no `cacheTag`, no `export const revalidate`,
anywhere in `src/`. Every page is fully dynamic and every read reaches Postgres.
The prompt's "45 files currently force-dynamic — audit each" is also off: there
are 47, and **none of them is in the parent or student tree**. Those routes are
dynamic because they read cookies, which is not something an audit can remove.

**The guard is already in place.** `npm run ci:cachekeys` (G30) refuses a cached
function that reads with the cookie client, one with no `cacheTag`, and one in
the portal whose key carries no school or no academic year. It was written while
the count of cached functions was zero, so every one written from here is born
safe. It ships with fixtures and its own self-test, because a guard that has
never been seen to fail is one nobody should trust.

### PROMPT

```
Task: make every parent-facing read path cacheable at the CDN edge.

WHY: 25 million parents may open the app in the same 30-minute window (results day,
fee deadline). Without caching that is ~14,000 req/s hitting Postgres and needs ~10
database clusters. With edge caching the CDN serves ~95% and Postgres sees ~700 req/s,
which one cluster handles. Same traffic, 20-30x cost difference.

SCOPE — the parent/student portal read paths:
  src/app/(parent)/**  and  src/app/(student)/**
  Results, fee statements, attendance summary, timetable, calendar, notices.

REQUIREMENTS
  - Use Next.js caching (ISR / cacheLife / unstable_cache) plus CDN cache headers.
    45 files currently force-dynamic — audit each and justify any that stay dynamic.
  - CACHE KEY MUST INCLUDE school_id AND academic year. A child is one row per year in
    this app; a wrong key shows a parent the wrong year, or another family's data.
    This is the worst possible bug here — write a test for it.
  - Short TTL (30-120s) with stale-while-revalidate. Parents tolerate 60s-old data;
    they do not tolerate an error page.
  - Explicit invalidation on write: publishing results or recording a payment must
    invalidate that student's cached pages immediately.
  - Money pages: cache the STATEMENT view, never the payment/checkout flow.
  - Add graceful degradation: under overload serve stale cache rather than a 500.

Acceptance:
  - simulate 100,000 concurrent parent page loads; report CDN hit rate (target >90%)
    and peak Postgres connections
  - publish a result, confirm the parent page updates within the TTL
  - prove with a test that school A's cache can never be served to school B, and that
    year 2025-26 cache is never served for 2026-27
```

---

## SESSION R — Concurrency load test  ☐ NOT STARTED

**STATUS — not started, and blocked:** there is no baseline to compare against
until Session D takes its measurements (OI-4).

3 days. Run after Q.

### PROMPT

```
Task: measure real concurrency limits. Session D measured DATA volume; this measures
SIMULTANEOUS USERS. They are different problems and both must be tested.

Build a load harness (k6 or artillery) and run four scenarios:

  A. 50,000 concurrent parents, spread     -> expect trivial
  B. 25,000 parents on one school, 10 min  -> expect trivial
  C. 20,000 teachers marking attendance in a 30-min window (WRITE heavy)
  D. 1,000,000 concurrent parents opening results (READ heavy)

For each, report:
  - requests/second sustained and peak
  - p50 / p95 / p99 response time
  - CDN cache hit rate
  - peak Postgres connections and any connection exhaustion
  - error rate and WHAT the errors were
  - the first component to break, and at what number

Then write section "14. Measured concurrency" into SCALE-PLAN.md with the real
ceilings, and state plainly at what concurrent-user count each component fails.

Do NOT fix anything in this session. Measure only.

Scenario D at full scale may cost real money in bandwidth — start at 100,000 and scale
up, and stop if cost exceeds a limit the user has agreed.
```

# 2. Stack decisions

### Keep

| Component | Why |
|---|---|
| Next.js 16 App Router + server actions | 120 action files work. No REST layer needed. |
| Supabase Postgres | RLS on 311 tables + 581 functions is sound multi-tenant design |
| Vercel `bom1` (Mumbai) | Same region as DB (~5ms). Correct for India. |
| 342 triggers | Mostly `touch_updated_at`. Negligible at any scale. |

### Add

| Component | Why | Cost/month (est.) |
|---|---|---|
| Supavisor transaction pooler | 60 conns → thousands of requests | included |
| Supabase compute upgrade | 60 conns is a starter tier | ₹8k–40k |
| Worker container (Railway/Fly) | Serverless dies at 60s | ₹500–2,000 |
| **Amazon SES** | Kills the shared-Gmail 500/day ceiling | ~₹8 / 1,000 |
| Bulk SMS + DLT | Batch API is mandatory | ₹0.15–0.25 each |
| **FCM push** | **The cost lever** | **₹0** |
| Read replica (Phase 2) | Reports must not slow teachers | ~₹15k |

### Do NOT add

| Rejected | Why |
|---|---|
| Redis / BullMQ / RabbitMQ / Kafka | Postgres `FOR UPDATE SKIP LOCKED` does this. Extra infra = extra failure. |
| Express / Nest / separate API | Server actions already are the backend. Pure duplication. |
| Microservices | 390 tables with FKs between them. Creates distributed-transaction problems you don't have. |
| Second DB region | Cross-region writes create correctness bugs worse than latency. |
| A rewrite | Nothing here needs one. |

---

---

# 2.5 Infrastructure cost (revised for concurrency)

Servers only. Excludes development and messaging.

| Schools | Concurrent readers | Database | Hosting + CDN | Workers | **Total/month** |
|---|---|---|---|---|---|
| 10 | ~10,000 | ₹4–7.5k | ₹4k | ₹800 | **~₹10,000** |
| 50 | ~100,000 | ₹13–22k | ₹10k | ₹1.7k | **~₹35,000** |
| 150 | ~1,000,000 | ₹80k | ₹40k | ₹3.5k | **~₹1,25,000** |
| **500 — cached (Q done)** | **~25,000,000** | ₹3.4–6.6L | ₹1.5–3L | ₹8.5k | **₹5–10 LAKH** |
| **500 — NOT cached** | ~25,000,000 | ₹15–25L | ₹1.5–3L | ₹8.5k | **₹17–28 LAKH** |

**Session Q is worth ₹12–18 lakh per month.** It is 5 days of work. Nothing else in this
plan has that return.

CDN bandwidth is the item that grows with concurrency, not the database — 25M page views
at ~200 KB is ~5 TB per event. Keep pages light; every 100 KB saved is real money at this
scale.

**Cost per school/month at 500:** ₹1,000–2,000 with caching. ₹3,400–5,600 without.

### Caveats
- List prices, not quotes. Above ~$2,000/month Supabase has enterprise pricing — negotiate.
- Concurrency estimates are unvalidated until Session R.
- Assumes 1–3 TB storage. Add ~₹1,000/month per extra 100 GB.


# 3. Scan script

```js
// scripts/scan-n1.mjs  —  node scripts/scan-n1.mjs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const roots = ['src/features', 'src/app', 'src/lib'];
const files = [];
const walk = (d) => {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(p) && files.push(p);
  }
};
roots.forEach(walk);

const hits = [];
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split('\n');
  let inLoop = null, brace = 0, startLine = 0;
  lines.forEach((ln, i) => {
    if (inLoop === null && /^\s*(for\s*\(|while\s*\(|\.forEach\(|for await)/.test(ln)) {
      inLoop = 0; brace = 0; startLine = i + 1;
    }
    if (inLoop !== null) {
      brace += (ln.match(/\{/g) || []).length - (ln.match(/\}/g) || []).length;
      if (/await\s+(supabase|admin|client|db|fetch|send|fire)/.test(ln)
          || /await\s+\w+\s*\.\s*(from|rpc)\(/.test(ln)) {
        hits.push({ f, line: i + 1, loopAt: startLine, code: ln.trim().slice(0, 70) });
      }
      if (brace <= 0 && i > startLine - 1) inLoop = null;
    }
  });
}
console.log(`${hits.length} sites in ${files.length} files`);
for (const h of hits) console.log(`${h.f}:${h.line}  (loop at ${h.loopAt})  ${h.code}`);
```

---

# 4. Open questions — reviewed 2026-09-17, after G ran

1. **SMS provider: per-second limit? bulk endpoint?** — *half answered.* Every
   adapter is paced (Spring Edge 10/sec, SES 11/sec, per process) and G31 keeps
   it that way. The **bulk endpoint is still unasked** — Spring Edge's four
   questions, OI-16 — so batching stays off.
2. **Push vs SMS policy** — *answered, and the premise changed.* There is no push
   channel in the deployment; the policy that shipped is WhatsApp-first with an
   SMS fallback. It cannot be pulled by anybody yet: OI-12.
3. **Budget ceiling** for Supabase compute + read replica — **still unanswered,
   and it is now the blocker for OI-4**: Session D needs a project of its own.
4. **Is 08:30–09:00 the real peak** (attendance window)? — **still unanswered.**
5. **Do all 500 schools share one academic calendar?** — **still unanswered.** If
   yes, every school peaks at the same moment and G must size for worst case.

---

# 5. What is already good

Worth stating plainly — **no rewrite is needed**:

- 1,415 indexes across 390 tables — good coverage
- 414 files already use `Promise.all` — right pattern, inconsistently applied
- 311 tables `school_id` scoped with RLS — the sharding seam already exists
- 581 DB functions — business logic in the right place
- 40+ CI guards — strong discipline already in place
- Only **2** missing indexes in the whole schema

The problems are concentrated in 158 known places and a handful of config settings.

---

# 6. Confidence

**Measured directly (2026-09-16):** current volumes, index counts, the 158 N+1 sites,
missing `maxDuration`, `message_log` lacking retry columns, zero partitioning,
`max_connections = 60`, unscheduled sweep, `MAX_PER_ALERT = 200`, 2 missing indexes.

**Estimated, not tested:** the 8–20 min fee-generation figure, 2.5B rows/year,
20,000 concurrent writers, all message-throughput timings.

**Session D converts the estimates into facts. Run it before 1 October — and as of
2026-09-17 it has not: the fixture ran, the disk filled, and every estimate above
is still an estimate (OI-4).** What the run did prove is real and unwelcome:
`iam.compile_user()` cannot survive a statement touching every profile of a large
school, which takes `purge_school()` with it (OI-5).
 
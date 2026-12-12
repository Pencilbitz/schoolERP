# 14 — Performance

## 14.1 Targets

Measured on a seeded 5,000-student tenant, throttled to "Fast 3G / 4× CPU" (a real school
office machine on a shared line).

| Metric | Target | Hard ceiling |
|---|---|---|
| TTFB (dashboard) | < 300 ms | 600 ms |
| LCP | < 1.5 s | 2.5 s |
| INP | < 150 ms | 200 ms |
| CLS | < 0.05 | 0.1 |
| List screen (50 rows, filtered) | < 400 ms server | 800 ms |
| Global search p95 | < 150 ms | 300 ms |
| Server action round trip | < 300 ms | 700 ms |
| First-load JS (dashboard route) | < 180 KB gzip | 250 KB |
| DB query p95 | < 50 ms | 150 ms |

Budgets are enforced in CI: Lighthouse CI for the web vitals, a bundle-size check per route
group, and `explain analyze` assertions on the ten hottest queries.

## 14.2 Rendering strategy

| Screen type | Strategy |
|---|---|
| Auth screens | static shell + tiny client island; tenant branding inlined from the host lookup |
| Dashboard | RSC with per-widget `Suspense` (§06); PPR once stable |
| List screens | RSC for the first page; client island for interaction (sort/filter/paginate) that calls a server action |
| Detail screens | RSC; tabs lazy-loaded on selection |
| Forms | client component (RHF ✅) with a server action submit |
| Settings | RSC render + client form island |
| Reports | RSC shell, async generation (§11) |

**Rule:** a component becomes a client component only when it needs state, an effect, or an event
handler. `'use client'` is pushed to the leaves; a page never opts its whole tree in.

## 14.3 Caching layers

| Layer | What | Invalidation |
|---|---|---|
| `React.cache()` | per-request dedupe: `getSession()` ✅, `getSettings()`, `getActiveSession()` | automatic (request scope) |
| `unstable_cache` / `"use cache"` | tenant-static reads: classes, sections, subjects, fee types, roles, holidays | tag-based: `revalidateTag('tenant:{id}:academics')` on write |
| Next Router Cache | client navigation | `revalidatePath()` ✅ from actions |
| TanStack Query ✅ | interactive islands, realtime lists | `staleTime` 30 s, invalidate on action success |
| Postgres | `kpi_snapshots` (§06), materialised views for heavy aggregates | nightly cron + on-demand refresh |
| CDN | static assets, public tenant logos | content-hashed URLs |

**Cache-key discipline:** every cached read includes `school_id` **and** `academic_session_id` in
its key. A cache key without a tenant is a cross-tenant leak waiting to happen, and it is on the
invariant checklist (§00.4).

## 14.4 Database performance

* **Index everything RLS touches.** Every policy predicate (`school_id`, `deleted_at`, scope joins)
  is backed by an index; composite indexes lead with `school_id` (§02.3).
* **`(select fn())` in policies** ✅ — already the house convention in `0001`, and the single
  biggest RLS win: helpers are hoisted to an InitPlan and evaluated once per statement instead of
  once per row.
* **Partial indexes** for the common filter: `where deleted_at is null`, `where is_active`,
  `where status = 'queued'`.
* **Covering indexes** (`include (…)`) for the session's permission fetch and list projections.
* **Keyset pagination** for anything above 10,000 rows (`where (created_at, id) < (…)`), offset
  pagination below that for simplicity.
* **No `select *`** on wide tables from a list — explicit column lists only.
* **Aggregate tables** rather than live `sum()` over `fee_receipts`.
* **`explain (analyze, buffers)`** captured for the ten hottest queries and stored in
  `docs/perf/baselines/` so a regression is visible in review.
* **Connection management**: Supabase pooler in transaction mode for serverless; no long-lived
  transactions in server actions.

## 14.5 Pagination & virtualisation

| Rows | Approach |
|---|---|
| ≤ 50 | render all |
| 50–500 | server pagination, 25/50/100 page sizes |
| 500–10,000 | server pagination + TanStack Virtual for the rendered page |
| > 10,000 | keyset pagination + virtualisation + a "narrow your filter" hint |
| Export | never paginated in the UI — routed to the async report pipeline (§11) |

`DataTable` picks the mode from `total`, so no caller decides this.

## 14.6 Bundle discipline

* `components/icons.ts` ✅ — one re-export point keeps lucide tree-shakeable and prevents 300 icon
  imports across the codebase.
* Dynamic imports for: rich editor, chart library, kanban/dnd, PDF viewer, image cropper, the
  dashboard layout editor, and the report builder. None of these load on a first dashboard paint.
* `framer-motion` ✅ imported per-component (`m` + `LazyMotion`), never the full bundle.
* No moment/lodash; `date-fns` ✅ with per-function imports.
* Route-group-level bundle budgets checked in CI.
* Fonts: variable `Inter` self-hosted, `font-display: swap`, preloaded, subset to Latin +
  Devanagari where the tenant locale needs it.

## 14.7 Optimistic updates

`useOptimisticAction` wraps a server action with `useOptimistic`: apply the change locally, call
the action, reconcile on success, roll back with an explanatory toast on failure. Applied to:
attendance marking (the highest-frequency interaction in the product — 40 taps in 30 seconds),
notification read state, task status, row toggles, sort/filter changes. **Not** applied to money:
a fee receipt shows a pending state and waits for the server, because an optimistic receipt that
later fails is a trust incident.

## 14.8 Realtime

Supabase Realtime is used sparingly — every open channel is a connection and a re-render:

| Use | Channel |
|---|---|
| Notification bell ✅ | `notifications:user_id=eq.{uid}` |
| Attendance co-marking | `attendance:section_id=eq.{id}` while the page is open |
| Fee counter on the collection screen | `fee_receipts:school_id=eq.{id}`, throttled to 1 update/5 s |
| Import/report progress | `report_runs:id=eq.{id}` |

Channels are opened by `realtime-provider` on mount and closed on unmount; nothing subscribes
tenant-wide. Falls back to polling when the socket cannot connect (school firewalls do block them).

## 14.9 Images & assets

Next `<Image>` everywhere, with explicit `width`/`height` (CLS) · student photos stored once and
served in three sizes (thumb 96px, card 240px, full) generated at upload · `priority` only on the
logo and the LCP element · lazy-load below the fold · AVIF/WebP with a JPEG fallback ·
signed URLs cached in memory for their lifetime to avoid re-signing on every render.

## 14.10 Server action discipline

Actions are the write path (§01.6), and they are also the easiest place to accidentally serialise
work. Rules: parallelise independent queries with `Promise.all` (already done in `getSession()` ✅);
never `await` a notification send inside the transaction path (§09 enqueues instead); return the
minimum payload the client needs; `revalidatePath` only the affected paths, never the layout root.

## 14.11 Monitoring

| Signal | Tool |
|---|---|
| Web vitals (real users) | Vercel Analytics, per route, per tenant size band |
| Server action duration | custom timing wrapper → `activity_logs` sample (1%) |
| DB slow queries | `pg_stat_statements`, weekly top-20 review |
| Error rate | Sentry with the incident id from §01.7 |
| Bundle size | CI check per route group |
| Quota/usage | `tenant_usage` ✅ |

A weekly performance review reads: top 20 slow queries, routes exceeding budget, and the largest
tenant's dashboard timing. This is a standing agenda item, not an incident response.

## 14.12 Edge cases

| Case | Handling |
|---|---|
| A tenant with 40,000 students | keyset pagination, snapshot KPIs, materialised aggregates; verified against a seeded 40k dataset before any such tenant is onboarded |
| Attendance marking for 60 students offline | client queues mutations in IndexedDB and replays on reconnect (mobile app first, web later) |
| A report query pinning a CPU | statement timeout in the worker, not in the request |
| Cold start on a serverless function | keep the middleware light; it already does one `getUser()` + one narrow `profiles` select ✅ — nothing more may be added to it |
| Session/settings fetched by 12 components | `cache()` dedupes to one query ✅ |
| Realtime socket blocked by a school firewall | automatic polling fallback |
| Very wide DataTable on a 1366×768 office screen | horizontal scroll with a sticky first column, compact density |

## 14.13 Acceptance criteria

- [ ] Lighthouse CI passes the budgets in §14.1 on dashboard, students list, fee collection and attendance.
- [ ] No route group exceeds its JS budget; a PR that pushes it over fails CI.
- [ ] The ten hottest queries have committed `explain analyze` baselines and no sequential scan on a tenant table.
- [ ] `getSession()` and `getSettings()` execute at most once per request regardless of consumer count.
- [ ] Every cached read includes the tenant (and session where relevant) in its key — verified by a lint rule.
- [ ] A 40,000-row student list paginates and searches within budget.
- [ ] Attendance marking feels instant (optimistic) and reconciles correctly on failure.
- [ ] Fee collection never shows an optimistic success.

## 14.14 Future enhancements

Partial Prerendering across all list shells · React Compiler once stable · edge-rendered read
paths for the parent portal · per-tenant read replicas · materialised dashboard views refreshed
by trigger · service worker for offline attendance on the web · streaming CSV export directly
from Postgres via `COPY`.

## 14.15 Measured, 2026-09-12 — why every page felt slow

§14.1 states targets. This section states what was actually happening, measured against the live
Mumbai project (`qyjgjphpeghjnsqvmqzj`) on the date above, and what was done about it. It is kept
because the two biggest causes are invisible in any single page's code — they are properties of
the *shape* of every request, and of the machine underneath.

### The shape: a chain of tiny queries

Every authenticated page ran five **sequential** waves before it began to fetch its own data —
each wave a network round trip, each one needing the answer from the one before:

| Wave | Query | Server time |
|---|---|---|
| 1 | `auth.getClaims()` | local (JWKS) |
| 2 | `profiles` + `schools` embed ‖ `my_session_context()` | 1.7ms ‖ 2.1ms |
| 3 | `my_active_roles()` | 4.8ms |
| 4 | `role_permissions` ‖ `iam_my_permissions()` | 2.9ms ‖ 2.8ms |
| 5 | `academic_sessions` (the year picker) | 10.7ms |

Server times are `mean_exec_time` from `pg_stat_statements`. **Under 25ms of database work inside
260ms of waiting** — the cost was distance, and no index would have touched it. Multiply by the
round-trip time from wherever the function runs. Measured on 2026-09-12 from Mumbai: **22ms** per
round trip to this database, against **~270ms** to a US-East host — a **12x** penalty, not the 4x
first estimated. So the same five-wave chain is ~260ms colocated and closer to **1.75s** from
`iad1`, and it was paid by all 518 pages.

Migration 0376 (`my_page_session()`) composes the same helpers server-side and answers in one round
trip instead of five. Interleaved A/B, 8 rounds each: **348ms → 142ms, 2.5x**. (An earlier
uninterleaved reading of 260ms → 76ms flattered it; the figure above is the honest one.) It *calls* `my_session_context()`, `my_active_roles()` and
`iam_my_permissions()` rather than restating them, so RLS and the application cannot drift apart.
0377 (`my_session_gate()`) does the same for the middleware, which runs about three times per
rendered page (document, RSC payload, prefetch) and so dominates total query count.

`vercel.json` pins functions to `bom1`. The database is `ap-south-1`; a function in `iad1` is
~12,000 km away and pays ~270ms per round trip against ~22ms colocated — **12x**, on every one of
the queries above. The two fixes multiply: 0376/0377 cut the NUMBER of crossings, the pin cuts the
COST of each. Which of them mattered more is unknown until the deployment's previous region is
confirmed — this machine's Vercel CLI cannot reach the `school-radar` team.

### The machine: contended, not slow

The instance is small — read off `pg_settings`:

| Setting | Value | Note |
|---|---|---|
| `shared_buffers` | 224 MB | database is only 74 MB, so cache hit is 100% |
| `work_mem` | 2.1 MB | 7,938 temp files, 22 GB spilled to disk to date |
| `max_parallel_workers` | 2 | burstable vCPU |
| `max_connections` (pooler) | 60 | |
| RLS policies on `public` | 1,361 | CPU per row, on every statement |

Nothing here is I/O bound; it is CPU bound. It has little headroom, and the aggregate RPCs behind
the dashboards are genuinely expensive — 250-650ms of `mean_exec_time` each on a 223-student,
20k-attendance-row tenant.

> **A measurement trap, recorded because it cost a wrong change.** The eight dashboard RPCs were
> first measured at 900-2,400ms *each* when fired together, against 62-158ms alone, and the
> conclusion drawn was that `Promise.all` fan-out is counterproductive here. It is not. That
> measurement was taken minutes after applying a migration, and **applying DDL makes PostgREST
> reload its schema cache** — a ~550ms recursive `base_types` query plus a ~326ms
> `pg_timezone_names` scan, 393 of them in this database's history, which saturate both vCPUs.
> Everything measured inside that window is slow, and concurrent work looks worst of all.
>
> Re-measured cleanly, interleaved A/B, 8 rounds each: **8 parallel RPCs 351ms, the same eight
> composed into one statement 507ms.** The parallel fan-out wins. A `school_dashboard()` function
> was written, shipped and then reverted on this.
>
> **Never benchmark within a few minutes of applying a migration**, and interleave A/B rounds so
> drift hits both arms equally.

**The rule this leaves.** Collapse *sequential* chains — each removed wave is a whole round trip
saved, which is why 0376/0377 win. Leave *parallel* fan-out alone — it is already one wave, and
composing it only serialises work that was overlapping.

### Still outstanding

- The eight `*_dashboard` aggregates are one round trip, and should stay that way — but each is
  250-650ms of real work. Making them individually cheaper (or materialising them) is the win
  available here; composing them is not, per the trap above.
- Nothing streams *within* a page. All four route groups have a `loading.tsx`, so a navigation
  shows a skeleton immediately — but a page then swaps to full content only when its slowest
  query finishes. `Suspense` around the slow panels would let the frame and the fast data paint
  first. `(dashboard)/dashboard/page.tsx` is a single 92 KB file, which is what makes this a
  refactor rather than an edit.
- No caching layer at all: no `revalidate`, no `unstable_cache`, 44 `force-dynamic`. Slow-changing
  reads (the school row, grants, the year list) are fetched fresh on every page.

### 14.16 The demo was slow because it was `next dev`

Measured 2026-09-12, same machine, same Mumbai database, same commit. Dev is the running
`npm run dev`; production is `npm run build && npx next start` from the same working tree. Both
columns are the **first visit** to that route — which is the only visit a demo gets.

| Route | `next dev` (cold) | production | |
|---|---|---|---|
| `/fees/reports` | 17,952 ms | **303 ms** | 59× |
| `/admission` | 25,645 ms | **492 ms** | 52× |
| `/communication` | 26,089 ms | **1,023 ms** | 25× |
| `/fees/collect` | 11,459 ms | **487 ms** | 24× |
| `/exams/dashboard` | 8,104 ms | **478 ms** | 17× |
| `/students` | 5,258 ms | **382 ms** | 14× |
| `/dashboard` | 14,305 ms | **1,117 ms** | 13× |
| `/staff` | 3,297 ms | **317 ms** | 10× |

Second pass on production is steadier still — `/dashboard` 675ms, `/communication` 576ms,
`/fees/reports` 289ms — and the server itself is ready in 461ms.

`next dev` compiles each route on first request, which is why the same route answers in 14.3s and
then 1.8s minutes later with identical data. **None of that exists in production.** A demo driven
from `npm run dev` is showing a prospect the compiler, not the product.

Permission gating verified identical on the production build: teacher denied `/fees/collect`,
accounts denied `/attendance`.

> Check `.next/BUILD_ID` to confirm a build succeeded. `npm run build > log 2>&1; echo $?` reports
> the echo's status, not npm's — a failed build read as a success here once.

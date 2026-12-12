# Admission — Backend Architecture

**Scope:** layering, server actions, repositories, services, validation, events, automations,
notifications, search, import/export, error handling, security, performance. No UI. The database is
taken as designed in `../db/`.

---

## 0.1 The shape of the problem

Next.js 16 App Router with React Server Components makes the classic three-tier diagram misleading.
There is no HTTP layer to write — a server action *is* the transport, and a server component queries
the database directly. Ported literally, an enterprise layering (controller → service → repository →
DAO) produces four files where one function belongs, and the indirection hides the two things that
actually matter here: **where permission is checked** and **where the transaction boundary is**.

So the layering below is real but thin, and every layer has to justify its existence by what it makes
possible, not by what a diagram says.

```
┌──────────────────────────────────────────────────────────────────────┐
│ PRESENTATION      Server components · Client components              │
│                   No business logic. No Supabase client. No SQL.     │
├──────────────────────────────────────────────────────────────────────┤
│ ACTIONS           'use server' — the transport boundary              │
│                   auth → validate → permit → delegate → revalidate   │
│                   Never contains a business rule.                    │
├──────────────────────────────────────────────────────────────────────┤
│ SERVICES          The business layer. Pure of HTTP and React.        │
│                   Rules, orchestration, transactions, events.        │
├──────────────────────────────────────────────────────────────────────┤
│ REPOSITORIES      Data access. The only place a Supabase query is    │
│                   written. Returns domain types, never builders.     │
├──────────────────────────────────────────────────────────────────────┤
│ DATABASE          Postgres: RLS, constraints, triggers, functions.   │
│                   The last line of defence, not the first.           │
└──────────────────────────────────────────────────────────────────────┘
        ↕ cross-cutting: events · notifications · audit · cache · errors
```

---

## 0.2 The repository question, answered honestly

The brief asks for the Repository Pattern. Over Supabase it is **half right**, and the half that is
wrong is the half most implementations ship.

**What is wrong with the dogmatic version.** Supabase's client is already a data-access abstraction.
Wrapping it in `IAdmissionRepository` with `findAll / findOne / create / update / delete` produces:

- a generic `findAll(filters)` that every caller passes a different shape to, so it grows into a
  query builder that is worse than the one it wraps;
- a `create()` that cannot express "allocate a seat", because that is a locking function call, not
  an insert;
- an abstraction that implies swappable persistence — and nothing here is swappable. **RLS, partial
  unique indexes, `for update skip locked` and `security definer` functions are the design.** A
  repository that hides them invites code that assumes they are not there;
- a second place where `school_id` might be forgotten.

**What is right.** There genuinely should be one place per aggregate where queries are written, so
that: column selection is consistent, the row → domain mapping happens once, N+1s are visible in one
file, and a service can be unit-tested against an in-memory implementation.

**So: repositories are query modules, not an ORM.**

```ts
// Named, purposeful, returns domain types. Not findAll(filters).
export const applicationRepo = {
  byId(db: Db, id: string): Promise<Application | null>,
  listForBoard(db: Db, q: BoardQuery): Promise<Page<BoardCard>>,
  listForVerificationQueue(db: Db, q: QueueQuery): Promise<Page<QueueItem>>,
  countsByStage(db: Db, sessionId: string): Promise<Record<string, number>>,
  insert(db: Db, input: NewApplication): Promise<Application>,
  patch(db: Db, id: string, patch: ApplicationPatch, version: number): Promise<Application>,
}
```

Every method is named for its use case. The `db` handle is passed in rather than imported, which is
what makes a service testable and what makes a transaction possible.

**Two rules that keep it honest:**

1. **Repositories never check permission.** They take a client that already carries the caller's
   identity; RLS does the filtering. A repository that checks permission is a repository that will
   be called with a service-role client one day and silently return everything.
2. **Repositories never write audit or emit events.** Those are service concerns. A repository that
   audits cannot be composed inside a larger transaction without double-writing.

---

## 0.3 Principles

**P-1 The action is a boundary, not a place to think.** Every action is the same six lines: resolve
session, parse input, check permission, call one service method, map the result, revalidate. If an
action has an `if` about business rules, that `if` belongs in a service.

**P-2 Services are pure of the framework.** No `cookies()`, no `revalidatePath`, no `NextResponse`.
A service takes a context object and data, and returns data. This is what makes the rule engine, the
seat engine and the saga testable without a request.

**P-3 The database is the last line of defence, not the first.** Validation runs in Zod, rules run in
the rule engine, permissions run in `iam.can()` — *and* the constraint exists in Postgres. Belt and
braces, because the braces are what hold when someone writes a script.

**P-4 One transaction, one meaning.** Anything that must be all-or-nothing is one database function
call. We do not simulate transactions across multiple PostgREST round trips, because we cannot.

**P-5 Events are emitted inside the producer's transaction, delivered outside it.** An SMTP outage
must never fail an admission (IAM ADR-I11).

**P-6 Never throw across the action boundary.** Actions return `ActionResult<T>`. A thrown error
becomes a Next.js digest and an opaque "something went wrong"; a returned error becomes a sentence
the user can act on.

**P-7 Errors are typed at the source and translated once.** `SEAT_UNAVAILABLE` is raised where it is
known and mapped to a sentence in exactly one place, so the same failure reads identically in the UI,
the API and the logs.

---

## 0.4 Document index

| # | Document | Covers |
|---|---|---|
| 01 | `01-architecture.md` | Layers, folder structure, dependency rules, the `Db` handle, transactions |
| 02 | `02-server-actions.md` | All 40 actions with contracts; pagination, sorting, filtering, bulk |
| 03 | `03-repositories-and-services.md` | 9 repositories, 16 services, what each owns |
| 04 | `04-validation-and-rules.md` | Zod strategy, the rule engine, configurable business rules |
| 05 | `05-events-and-automations.md` | Event catalogue, the state machine, automations, the saga |
| 06 | `06-notifications-and-queues.md` | Channels, templates, retry, delivery tracking, failure handling |
| 07 | `07-search-import-export.md` | Search API, import pipeline with rollback, export and print |
| 08 | `08-errors-security-performance.md` | Error taxonomy, security checklist, caching, acceptance criteria |

---

## 0.5 What this inherits rather than redefines

| Concern | Owned by |
|---|---|
| Entity model, constraints, indexes | `../db/` |
| RLS policies and the permission map | `../db/06-rls-and-permissions.md` |
| Queue tables, retry schedule, storage paths | `../db/07-realtime-storage-queues.md` |
| Screens, states, interaction budgets | `../ux/` |
| Lifecycle, transitions, approval matrix | `../02-lifecycle.md` |
| Business rules and their defaults | `../11-business-rules.md` |
| Field catalogue, form flows, CKEditor | `../13-reference-parity.md`, `../14-form-designer.md` |
| Audit wrapper, `iam.can()`, org scoping | IAM phase I-1 (built) |

---

## 0.6 The two rules that have already caused outages here

Repeated because they are load-bearing and both have produced live 500s in this codebase:

**A `'use server'` module may export only async functions.** A Zod schema exported from `actions.ts`
arrives at the client as `undefined`, and `zodResolver(undefined)` throws when the form opens.
Schemas live in `schemas/`, never in `actions/`.

**A server component must not import a runtime value from a `'use client'` module.** It receives a
client-reference proxy, not the value — which is how `CONSOLE_NAV.map is not a function` took down
every console route. Constants and types live in modules with no directive.

Both are enforced by `npm run ci:boundaries` (guard G2).

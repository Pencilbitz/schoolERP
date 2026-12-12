# CI guards

The checks in `docs/architecture/iam/18-data-model-and-delivery.md` §18.6. Each exists because
something specific went wrong, or would go wrong silently.

| Guard | Script | Catches |
|---|---|---|
| **G1** | `smoke-authenticated.mjs` | 5xx and error-boundary bodies on routes reachable only behind auth |
| **G7** | `money-rules.ts` | the fee module's arithmetic — concessions, late fees, which fine reaches which head |
| **G2** | `module-boundaries.mjs` | `'use server'` exporting non-async values · server components importing values from `'use client'` · raw `lucide-react` icons passed as props into `'use client'` components |
| **G5** | `contract-permissions.mjs` | `iam.can()` in Postgres and `can()` in TypeScript disagreeing |
| **G6** | `scope-rls.mjs` | A row-level scope that does not narrow, or narrows the wrong way |
| **G11** | `parent-portal.mjs` | A parent portal login reading another family's child, or a revoked portal grant that still returns rows |
| **G12** | `migration-integrity.mjs` | A migration that never ran because another file claimed its number |
| **G13** | `exam-publish.mjs` | A result visible before its release time, a family reading another child's result, or a released card handed over on the wrong design |

```
npm run ci            # lint + tsc + G2 + G7 + G5 + G6 + G11 + G13 + G12
npm run ci:exams      # G13                             (reads the linked database)
npm run ci:smoke      # G1                              (needs a server on :3000)
npm run ci:migrations # G12                             (reads the linked database)
```

## Why G1 exists

On 2026-08-01 every `/console/*` route returned 500 and the `/settings/roles` dialog threw on open,
while `tsc`, `next build` and `eslint` were all green. Both were values crossing a module boundary
they could not cross — a runtime-only failure class, reachable only *behind* authentication.

G1 signs in as each seeded role, builds the exact session cookie `@supabase/ssr` writes, and
requests every route. **It checks the body, not just the status**: on its first run it found four
routes returning **200** with `not a Zod schema` rendered inside them, including `/settings/profile`,
which was broken for every user. A status-code-only check would have passed all four.

G2 is the static half of the same guard — it finds the cause where the cause is findable without
running anything, which is most of the time.

G2.3 was added on 2026-08-12 after the inverse case shipped. Rule 2 catches a server module
*importing* a value from a client one; nothing caught a server module *passing* a raw
`lucide-react` function into a client component — `<EmptyState icon={Ban} />`, which fails at
render with "Functions cannot be passed directly to Client Components". `tsc` cannot see it (the
types are correct), and G1 did not either: the file that shipped it was a `[slug]` route, and the
smoke walk skips dynamic routes. The rule is verified against that exact file — checking out the
pre-fix version from `739ca89^` makes it fail, and the tree passes with it fixed.

## Why G5 exists

ADR-I7 says the database is the authority and the application mirrors it. That is a promise nothing
enforces on its own: `can()` and `iam.can()` are two implementations of one rule, written at
different times. G5 compares them five ways — vocabulary, legacy mapping, grant expansion,
end-to-end through a real sign-in, and the shadow log.

The shadow check is the cutover gate: `iam_shadow_report()` must return zero rows for seven
consecutive days of real traffic before the I-2 flag flip. See §18.9.

## Why G6 exists

The first line of the acceptance gate (§18.11) is *"a teacher's student list contains only their
assigned classes"*, and until phase I-2 it was false: any teacher who could open the students page
saw all 138 of them. G6 asserts it is now true **and true for the right reason** — it counts the
teacher's expected roll independently, from the sections on their timetable, rather than comparing
against a number the script computed a moment earlier.

Checks 4–6 mutate: they narrow the teacher role's grants to `assigned`, flip the tenant's rollout
flag, measure, and put both back in a `finally`. Two safeguards make that acceptable:

- If the tenant is **already** on the IAM path, 4–6 are skipped entirely. A test must never switch a
  live cutover off in order to test it.
- Check 4 is the one that matters most and is the easiest to overlook: narrowing a grant while the
  flag is off must change **nothing**. If that is ever false, the cutover has stopped being
  reversible and the two switches are no longer independent.

The failure it is really built to catch is silent. A scope column that stops being populated — a new
import path that writes `class_name` but not `class_id`, say — does not throw. It just means a
teacher sees fewer children each week, and nobody reports "I can see too little" until a register is
wrong.

## Requirements

`.env.local` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY`, and the demo tenant from `scripts/seed-demo.mjs` (the four logins G1
and G5 sign in as).

## Why G7 exists

Every other guard here checks structure: which module may import what, whether the database
and the application agree about permissions, whether a route renders. None of them can tell
whether 50% off ₹1,000 comes to ₹500.

That gap matters more than it looks, because a wrong money rule is wrong *quietly and
consistently* — the fee card, the class dues list and the collection dialog would all agree,
and all be wrong, and the first person to notice would be a parent with a receipt.

`src/features/fees/money.ts` holds the arithmetic with no database client and no `server-only`,
which is what lets this guard call it directly: no test runner, no fixtures, no build step.
Node strips the types and runs it.

It covers the rules a school argues about — that two percentages add rather than compound,
that order never changes the answer, that a bill never goes negative, that grace delays a
daily fine's start without changing its rate, that a cap holds, and that a fine introduced
today does not invent arrears going back to April.


## Why G11 exists

Migration 0133 made a family login a first-class user: it holds a role, it spans several children,
and every screen it can open is a `self_select_expr` OR'd into somebody else's SELECT policy. Each
of those clauses is a chance to show one parent another family's child.

None of it can be proven by the migration that writes it. A `do $$ … $$` block runs as the OWNER,
for whom `auth.uid()` is null, `can_access()` is moot and every policy is bypassed — so a
migration's own verification can only prove the DDL applied.

That gap is not theoretical. `class_teacher_for_student` (0095/0096) had a student arm and a staff
arm and no guardian arm. Its own migration's block passed, `tsc` passed, the page rendered 200 and
named the class teacher out loud — and every leave request a parent submitted would have been
refused by RLS, because the insert re-resolves the teacher through the same function. G11 found it
by signing in as a parent and pressing submit. It is fixed in 0133.

G11 is non-destructive: it records the id of everything it creates and removes exactly those rows
in a `finally`. It never issues a blanket delete against `guardians` — a real tenant's parent list
is not a test's to clear.

## Why G12 exists

`supabase_migrations.schema_migrations` is keyed on the four-digit **number**, not on the
filename. Two people writing a migration the same afternoon both reach for the next free number,
and from then on whichever is applied first records the number and `supabase db push` skips the
other **forever** — reporting success every time.

On 2026-08-21 that had already happened four times without anyone noticing.
`0097_item_creation_enhancements`, `0098_supplier_management`, `0099_procurement_settings` and
`0102_inventory_users` had never reached the database. **Eleven tables were missing while the
pages that query them were live and answering 404** — `/settings/inventory/users`,
`/procurement/settings/*`, `/inventory/suppliers` and `/inventory/item-configuration`.

Nothing else in the pipeline can see this. `tsc` type-checks against a hand-written
`src/types/database.ts`, so a table that exists only in that file compiles perfectly; `next build`
never opens a connection; G1 permits a 404. The only thing that knows is the database.

So G12 asks it: for every `create table if not exists public.X` and `create or replace view
public.X`, does X exist? It walks the migrations **in number order** and tracks the last thing said
about each object, so a table created by 0104 and dropped by 0131 is expected to be absent rather
than reported as a false alarm — `exam_terms` is the live example.

Two deliberate limits, both printed on every run rather than left implied:

- **Duplicated numbers are reported, not failed.** Twenty-seven are already in this repo's history
  and both halves of each are applied. What fails the build is an object that should exist and does
  not.
- **A migration that only alters a table, writes a function or seeds rows leaves no evidence to
  probe**, and is counted as unjudged rather than as passing. Ninety of the current 166 are in that
  category. A guard that quietly stops covering things is worse than no guard.

Verified in both directions: a throwaway migration creating a table nobody applied makes it exit 1
and name the file, and the tree passes with that file removed.


## Why G13 exists

`exam_results(exam, class, section)` was `SECURITY DEFINER`, granted to
`authenticated`, and checked nothing. It returns every child in a class — name,
roll number, total, percentage, grade, pass/fail and rank — and both of its
arguments are already in a parent's hands: the exam id comes back from
`my_child_results`, and their own child's row carries the class id.

Verified on 2026-08-21 against the live database with a real guardian login,
before the fix: **twelve rows came back to a parent entitled to one**, naming
eleven other people's children. `exam_term_results` and `exam_final_results`
had the same shape and composed the same function.

Nothing else could see it. The migration that wrote the function verifies itself
in a `do $$ … $$` block, which runs as the OWNER — `auth.uid()` is null there and
every policy is bypassed, so such a block cannot tell a gate from no gate. `tsc`
type-checks against a hand-written `types/database.ts`. G6 checks scope columns
on tables, not EXECUTE grants on functions. G1 sees a 200.

So G13 signs in as a real parent and asks. It also covers the two properties
that shipped alongside the fix, for the same reason — neither is provable from
inside a migration:

- a result scheduled for Friday is invisible on Tuesday and visible on Friday
  **without anything having run in between** (visibility is evaluated against the
  clock inside the RLS path, so there is no job that can fail to fire);
- the family is handed the card design that was stamped on the release, not
  whichever design happens to resolve today.

It creates its own exam, marks, report card design and parent login, and removes
all four in a `finally`. Proven in both directions: re-granting
`exam_results_all` to `authenticated` makes it fail with
`exam_results_all handed a parent 6 row(s)`, and revoking it again makes it pass.

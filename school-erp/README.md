# School ERP



https://rrneclaoyisuawnbklqi.supabase.co , sb_publishable_0kN61SbR87XxBx2BLbiG5w_6pa7Ded5, postgresql://postgres:[YOUR-PASSWORD]@db.rrneclaoyisuawnbklqi.supabase.co:5432/postgres, supabase login
supabase init
supabase link --project-ref rrneclaoyisuawnbklqi, Eduoribq@123 is password migrate all thing this db and swith for this project thiis the db we needed switch migrate all in this and connect this and unlink that


A multi-tenant school ERP — admissions, students, staff, academics, fees and
communication — rebuilt from a Flutter/Supabase reference application onto
Next.js 16, React 19 and Supabase.

The Flutter app was used only as a functional specification: its screens,
workflows, validation rules and business logic were analysed and reimplemented.
No Dart was ported.

---

## Stack

| Layer         | Choice                                                              |
| ------------- | ------------------------------------------------------------------- |
| Framework     | Next.js 16 (App Router, Server Components, Server Actions), React 19 |
| Language      | TypeScript (strict)                                                 |
| Styling       | Tailwind CSS v4, shadcn/ui (new-york), Framer Motion                 |
| Data (client) | TanStack Query, TanStack Table                                       |
| Forms         | React Hook Form + Zod                                                |
| Backend       | Supabase — Postgres, Auth, Storage, Edge Functions                   |
| Push          | Firebase Cloud Messaging (optional)                                  |
| Deployment    | Vercel (frontend) + Supabase (backend)                               |

---

## Multi-tenancy

Every tenant table carries `school_id` and has row level security enabled. There
is no code path that reads another school's data, because the database refuses
it — the app layer never has to remember to filter.

Three database helpers underpin it (`supabase/migrations/0001_foundation.sql`):

```sql
current_school_id()               -- the caller's tenant, from their profile
is_school_admin()                 -- admins bypass the permission matrix
can_access(page_key, need_edit)   -- per-page grant for everyone else
```

`apply_tenant_rls(table, page_key)` generates the four CRUD policies for a
table, so a new tenant table is one line away from being correctly isolated:

```sql
select public.apply_tenant_rls('attendance', 'attendance');
```

Policies call the helpers as `(select public.current_school_id())` so Postgres
evaluates them once per statement rather than once per row.

**Defence in depth.** `requirePage(page, 'edit')` re-checks the same grant in the
server action before any write, and the sidebar only renders destinations the
caller can open. RLS remains the real boundary; the other two layers exist for
good error messages and a coherent UI.

**Where RLS is deliberately bypassed.** Two flows use the service-role key, each
behind an explicit server-side role check: provisioning a school with its first
administrator, and bulk-minting staff logins. Both need to create `auth` users,
which a tenant cannot do on its own behalf.

---

## Getting started

```bash
npm install
cp .env.example .env.local     # fill in your Supabase project values
npm run dev
```

### Database

Run the migrations in order in the Supabase SQL editor (or via the CLI). Each
file is idempotent and safe to re-run:

```
supabase/migrations/
  0001_foundation.sql    tenants, profiles, roles, permissions, RLS helpers, storage
  0002_academics.sql     sessions, classes, sections, branches
  0003_organization.sql  departments, designations, custom field definitions
  0004_people.sql        students, staff
  0005_admission.sql     enquiry pipeline, sequences, documents, evaluation, audit
  0006_fees.sql          application fees, receipts, fee master data
  0007_templates.sql     document templates, versions, merge fields, letters
  0008_operations.sql    attendance, promotion, communication, device tokens
  0009_rpc.sql           transactional RPCs and per-school defaults
```

With the Supabase CLI:

```bash
supabase db push
```

### Edge functions

```bash
supabase functions deploy send-notification
supabase secrets set FIREBASE_SERVICE_ACCOUNT='{"client_email":"…","private_key":"…","project_id":"…"}'
```

The Firebase service-account credential lives only as a function secret — it is
never bundled into the app.

### First run

1. Sign up an account, then promote it in SQL:
   ```sql
   update public.profiles set role = 'super_admin', school_id = null
   where email = 'you@example.com';
   ```
2. Sign in → you land on `/schools`, the platform console.
3. Create a school and its first administrator.
4. Sign in as that administrator using the school code.

A new school is seeded automatically (trigger on `schools`): an Administrator
role with every grant, three starter roles, admission sequences, the standard
merge fields, and a starter set of fee types and categories.

---

## Authentication

Sign-in takes **school code + identifier + password**.

Typing a valid code resolves the school's branding through the
`school_by_code()` security-definer function, so the user can confirm they are
signing in to the right institution before entering credentials.

Staff created by the bulk-activation flow have no mailbox of their own. Their
login address is synthesized deterministically:

```
{username}@{school-code}.staff.local
```

The login screen rebuilds the same address, so staff only ever type the school
code and their username. `username` comes from either their phone number or
their employee ID, whichever the administrator picked.

Routing is enforced in middleware:

| State                | Destination  |
| -------------------- | ------------ |
| no session           | `/login`     |
| `super_admin`        | `/schools`   |
| admin with no school | `/setup`     |
| otherwise            | `/dashboard` |

---

## Modules

| Module           | Routes                                                    | Notes                                                                  |
| ---------------- | --------------------------------------------------------- | ---------------------------------------------------------------------- |
| Dashboard        | `/dashboard`                                              | Counters via a single `dashboard_stats()` RPC                          |
| Admission        | `/admission`, `/admission/[id]`                           | 4-stage pipeline, documents, fees, evaluation, follow-ups, audit trail  |
| Students         | `/students`, `/students/[id]`, `/students/letters`        | Tabbed record; letters numbered class-wise                             |
| Staff            | `/staff`, `/staff/[id]`                                   | Employment record, documents, bulk login activation                    |
| Academics        | `/settings/academic-sessions`, `/settings/classes`        | One active session; sessions may not overlap                           |
| Attendance       | `/attendance`                                             | Daily register, upsert on (student, date)                              |
| Promotion        | `/settings/promotion`                                     | Transactional batch promotion; previous year kept as history           |
| Fees             | `/fees/*`                                                 | Types, structures, categories, concessions, fines, banking, collection  |
| Templates        | `/settings/admission-forms`, `/settings/letter-templates` | WYSIWYG designer, merge fields, version history                        |
| Communication    | `/communication`                                          | Notices and FCM push campaigns                                         |
| Access           | `/settings/roles`, `/settings/users`                      | Page-level view/edit matrix                                            |
| Custom fields    | `/settings/custom-fields/[entity]`                        | Extend student, staff and admission forms without a migration          |
| Platform console | `/schools`                                                | Super-admin only; provision tenants                                    |

---

## Business rules preserved from the reference ERP

Each is enforced in the database, not only in the UI.

- **The admission pipeline moves forward only.** `enquiry → application →
  evaluation → confirmation`. A trigger rejects any backwards transition.
- **A confirmed admission is final.** Once an enquiry has a linked student it
  cannot be edited, moved or deleted.
- **Admission numbers are unique per session, not per school**, so a promoted
  student keeps their number while the previous year's row still exists.
- **Exactly one active academic session per school**, and two dated sessions may
  never overlap (a GiST exclusion constraint).
- **Sequence numbers are issued by the database** via `UPDATE … RETURNING`, so
  concurrent inserts can never collide. Counters move forward but not backwards.
- **Receipts are cancelled, never deleted.** A `BEFORE DELETE` trigger blocks
  removal; cancelling sets `deleted_at`/`deleted_by`, preserving both who
  collected and who cancelled.
- **Documents scope by class name, not class id**, so a document definition
  survives a session rollover.
- **Evaluation marks live in `details.evaluation.marks`**, keyed by subject name
  — no extra table, matching the reference model.
- **The enquiry audit trail is written by triggers**, never by the app, and the
  history table has no update or delete policy.

Two operations that must be all-or-nothing are RPCs rather than multi-step
server actions:

- `confirm_admission()` — creates the student, links the enquiry and finalises
  the outcome in one transaction.
- `promote_students()` — copies each student forward, marks the source rows
  promoted and writes an audit row.

---

## Project layout

```
src/
  app/
    (auth)/            login, forgot/reset password, first-run school setup
    (super)/           platform console
    (dashboard)/       the authenticated shell and every module route
  components/
    ui/                shadcn primitives
    layout/            sidebar, header
    shared/            data table, form fields, record manager, states, dialogs
  features/
    <module>/          schema.ts · actions.ts · queries.ts · components
  lib/
    supabase/          browser, server and middleware clients
    auth/              session resolution, permission catalog
    actions/           ActionResult contract, CRUD factory
  types/database.ts    hand-authored schema contract
supabase/
  migrations/          numbered, idempotent SQL
  functions/           Deno edge functions
```

**Feature-first.** Each module owns its Zod schemas, server actions, server-side
queries and components. Shared UI lives in `components/shared`, shared rules in
`lib`.

### Reusable pieces worth knowing about

- `createCrudActions()` — generates create/update/delete for a table, stamping
  `school_id` from the session and translating Postgres errors into sentences.
- `<RecordManager>` — a full CRUD screen from a Zod schema plus a field list.
  Used by the five fee master screens. Anything with a bespoke layout (classes,
  roles, admission documents) still gets a purpose-built screen.
- `<DataTable>` — sorting, search, pagination, column visibility and row
  selection, with loading and empty states built in.
- `ActionResult<T>` — the single discriminated union every server action
  returns. Actions never throw across the network boundary; `handleActionResult`
  maps field errors back onto the form and surfaces the summary as a toast.

---

## Types

`src/types/database.ts` is hand-authored to mirror the migrations exactly, so
the compiler fails the build whenever a query drifts from the schema.

Two conventions matter if you extend it:

- Row shapes are **type aliases, not interfaces**. Interfaces do not get an
  implicit index signature, so Supabase's `GenericSchema` constraint silently
  collapses every query result to `never`.
- `TableDef<Row, Optional>` makes nullable columns optional on insert
  automatically; `Optional` names the NOT NULL columns that carry a database
  default.

---

## Verification

```bash
npx tsc --noEmit   # 0 errors
npm run lint       # 0 errors
npm run build      # 47 routes
```

The remaining lint warnings are React Compiler notices that memoization was
skipped in components using React Hook Form's `watch()` — expected, not defects.

### Responsiveness

Every screen is mobile-first. The sidebar collapses into a sheet below `lg`;
tables scroll inside their own container so the page body never scrolls
horizontally; forms reflow from three columns to one; dialogs cap at `90dvh` and
scroll internally. Light and dark themes are both first-class.

---

## Notes and caveats

- **The fee module is broader than the reference.** In the Flutter app every fee
  sub-page except application fees was an explicit placeholder. Application
  fees, receipts and the collection register are direct ports; the master data
  (types, structures, categories, concessions, fines, banking) implements the
  concepts those placeholders named, rather than porting logic that did not
  exist.
- **The template designer replaces CKEditor** with a self-contained
  contentEditable surface plus an HTML source view. It uses
  `document.execCommand`, which is deprecated but remains the only
  cross-browser way to drive a contentEditable region without adding an editor
  framework.
- **Push is optional.** With no Firebase configuration the app runs normally;
  notices still work and the notification opt-in says push is not configured.
- **SMS and email channels** are recorded and dispatched through the same edge
  function as push; wiring a provider means extending `send-notification`, where
  the fan-out already lives.

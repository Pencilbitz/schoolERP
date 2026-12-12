# M9 — Employee Documents

> **The blocker, stated first.** `staff.documents` is a `jsonb` column holding *metadata*. There is
> no file storage in this product at all — no buckets, no upload pipeline, no storage policies, no
> quota enforcement. Foundation gap F4 (`0020_files.sql`) specified it and it has not been built.
> This module therefore depends on F4 and cannot ship before it.

---

## 1. Business Objective

Hold every document that proves an employee is who they say they are, qualified for what they do,
and cleared to work with children — with expiry tracking, verification state, and access control
tight enough that a personnel file is not readable by whoever can open the staff directory.

For a school this is not filing. Police verification and child-protection clearance are **statutory**
in most Indian states; an expired one that nobody noticed is a regulatory finding, not an
inconvenience. That single fact drives most of the design below: expiry is a first-class field with
automated reminders, and "we have the document" and "we have checked the document" are different
states.

**Value:** compliance you can evidence on demand, and PII you can prove was never over-shared.

---

## 2. Functional Requirements

**FR-1 Document types, tenant-configurable.** A catalogue defining each type's code, label, category,
whether it is required, for which employment types, whether it expires, notice periods, allowed file
formats, size limit, and whether it is `sensitive`.

**FR-2 Upload.** Direct-to-storage upload with a signed URL, client-side type and size validation,
server-side content sniffing (never trust the extension), virus scan, and a confirm step that only
then writes the metadata row.

**FR-3 Versioning.** Re-uploading replaces the *current* version and retains the previous. A renewed
police verification must not erase the one it replaces — the history is the compliance record.

**FR-4 Verification workflow.** `pending → verified | rejected`, with verifier, timestamp, note, and
optional two-person verification for high-sensitivity types.

**FR-5 Expiry tracking.** `issued_on`, `expires_on`, computed status (`valid · expiring · expired`),
and reminders at configurable intervals to the employee, their manager and HR.

**FR-6 Completeness.** Per employee, which required documents are present, valid, missing or
expired — as a percentage and as an actionable list. Blocks the `active` lifecycle transition (M1)
when the tenant configures it to.

**FR-7 Access control.** Document *types* are resources (M4): `employees.documents.aadhaar` is
grantable separately from `employees.documents.appointment_letter`. Every view of a sensitive
document is logged with actor, purpose and time.

**FR-8 Secure delivery.** No public URLs, ever. Time-limited signed URLs, single-use where the type
is sensitive, watermarked previews for sensitive types, and download distinct from view as separate
permissions.

**FR-9 Retention and disposal.** Per-type retention after relieving; scheduled purge with a
pre-purge report and a legal-hold flag that suspends it.

**FR-10 Bulk operations.** Bulk upload with filename-to-employee matching, bulk verification, bulk
expiry reminder, and export of a document register (metadata only — never a zip of PII by default).

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | HR officer | to define which documents each employment type needs | contract staff differ from permanent | Type catalogue with applicability rules |
| US-2 | Employee | to upload my own certificates | HR is not a bottleneck | Self-service upload; lands `pending` |
| US-3 | HR officer | to verify a document | the record means something | Verify/reject with note; audited |
| US-4 | Compliance officer | to be warned before police verification expires | we stay compliant | Reminders at 90/60/30/7 days and on expiry |
| US-5 | Principal | to see who is missing mandatory documents | I can chase them | Completeness report by unit |
| US-6 | HR officer | Aadhaar hidden from department heads | PII is minimised | Per-type permission; the file is unreachable, not merely unlinked |
| US-7 | Auditor | to know who viewed a personnel document | access is accountable | Access log per document with actor and purpose |
| US-8 | HR officer | to keep the previous version | the compliance history survives renewal | Version history with both files retained |
| US-9 | HR officer | to bulk upload 200 scanned certificates | migration is feasible | Filename matching with a review step before commit |
| US-10 | DPO | documents purged after retention | we do not hoard PII | Scheduled purge with pre-report and legal hold |

---

## 4. UI/UX Wireframe Description

**Documents tab** (`/hr/employees/[id]/documents`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Documents                    Completeness ████████░░ 80%   [+ Upload]     │
│ ⚠ 1 expired · 1 expiring in 12 days · 2 missing                           │
├───────────────────────────────────────────────────────────────────────────┤
│ IDENTITY                                                                  │
│  ✓ Aadhaar          verified 12 Mar 26 by Asha       [View] [⋯]  🔒       │
│  ✓ PAN              verified 12 Mar 26 by Asha       [View] [⋯]  🔒       │
│  ○ Passport         optional — not provided          [Upload]             │
│ EMPLOYMENT                                                                │
│  ✓ Appointment letter   issued 01 Apr 24             [View] [⋯]           │
│  ⏳ Experience letter    pending verification         [View] [Verify]      │
│ COMPLIANCE                                                                │
│  ⛔ Police verification  EXPIRED 14 Jul 26  · v2 of 2  [View] [Upload new] │
│  ⚠ Medical fitness      expires 26 Aug 26 (12 days)   [View] [Upload new] │
│ EDUCATION                                                                 │
│  ✗ B.Ed certificate     REQUIRED — missing            [Upload]            │
└───────────────────────────────────────────────────────────────────────────┘
```

Grouped by category, sorted so problems float. Five states, each visually distinct: verified ·
pending · missing-required · expiring · expired. 🔒 marks a sensitive type.

**Viewer** — an in-app preview (PDF/image) with a watermark carrying the viewer's name, employee
number and timestamp for sensitive types, so a screenshot carries its own provenance. Download is a
separate, separately-permissioned action that logs its own event.

**Upload dialog** — type picker (filtered to what is applicable and not already valid), drag-and-drop
with format and size stated *before* the attempt, issue and expiry dates with the type's rules
applied, and a note field.

**Compliance dashboard** (`/hr/documents/compliance`) — a matrix of employees × required document
types, filterable by unit, with cells coloured by state. This is the screen an inspector is shown.

**Bulk upload** — drop a folder → filenames matched to employees by employee number or name → review
table with per-row confidence and manual correction → commit.

---

## 5. Navigation Flow

```
/hr/employees/[id]/documents        per employee
 ├── ?doc=<id>                      viewer drawer (URL state, shareable to a permitted colleague)
 └── /versions/<docId>              version history
/hr/documents
 ├── /compliance                    matrix across employees
 ├── /expiring                      cross-employee expiry queue
 ├── /pending-verification          verification work queue
 ├── /bulk-upload                   wizard
 └── /retention                     purge schedule + legal holds
/settings/hr/document-types         the catalogue
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Employee documents | `/hr/employees/[id]/documents` | `employees.documents` |
| S-2 | Viewer drawer | inline | `employees.documents.<type>` |
| S-3 | Upload dialog | modal | `employees.documents.upload` |
| S-4 | Verification dialog | modal | `employees.documents.verify` |
| S-5 | Version history | `…/versions/[docId]` | `employees.documents` |
| S-6 | Compliance matrix | `/hr/documents/compliance` | `documents.compliance` |
| S-7 | Expiry queue | `/hr/documents/expiring` | `documents.compliance` |
| S-8 | Verification queue | `/hr/documents/pending-verification` | `employees.documents.verify` |
| S-9 | Bulk upload | `/hr/documents/bulk-upload` | `documents.bulk_upload` |
| S-10 | Retention & holds | `/hr/documents/retention` | `documents.retention` |
| S-11 | Type catalogue | `/settings/hr/document-types` | `settings.document_types` |
| S-12 | Access log | drawer | `documents.access_log` |

---

## 7. Database Tables

```sql
create table public.document_types (
  id, school_id, code text not null, label text not null,
  category text not null,                  -- identity|employment|education|compliance|medical|financial|other
  is_required boolean not null default false,
  applies_to_employment_types text[],      -- null = all
  applies_to_designations uuid[],
  has_expiry boolean not null default false,
  default_validity_months integer,
  reminder_days smallint[] not null default '{90,60,30,7}',
  allowed_mime text[] not null default '{application/pdf,image/jpeg,image/png}',
  max_size_mb smallint not null default 5,
  is_sensitive boolean not null default false,
  requires_two_person_verification boolean not null default false,
  retention_months_after_exit integer,
  watermark_on_view boolean not null default false,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  unique (school_id, code)
);

create table public.employee_documents (
  id, school_id, staff_id uuid not null references public.staff(id) on delete cascade,
  document_type_id uuid not null references public.document_types(id),
  current_version_id uuid,                 -- → employee_document_versions
  status text not null default 'pending',  -- pending|verified|rejected|superseded
  document_number text,                    -- masked at rest for sensitive types
  document_number_hash text,               -- for duplicate detection without storing the value
  issued_on date, expires_on date, issuing_authority text,
  verified_by uuid, verified_at timestamptz, verification_note text,
  second_verified_by uuid, second_verified_at timestamptz,
  rejected_reason text,
  legal_hold boolean not null default false,
  purge_after date,
  created_by, created_at, updated_at, deleted_at, deleted_by,
  unique (staff_id, document_type_id) where deleted_at is null
);

create table public.employee_document_versions (
  id, school_id, document_id uuid not null references public.employee_documents(id) on delete cascade,
  version smallint not null,
  storage_bucket text not null, storage_path text not null,
  file_name text not null, mime_type text not null, size_bytes bigint not null,
  checksum_sha256 text not null,
  scan_status text not null default 'pending',   -- pending|clean|infected|failed
  scanned_at timestamptz,
  page_count smallint,
  uploaded_by uuid not null, uploaded_at timestamptz not null default now(),
  superseded_at timestamptz,
  unique (document_id, version)
);

create table public.document_access_logs (
  id, school_id, document_id, version_id, staff_id,
  actor_id uuid not null, action text not null,   -- view|download|print|share|delete
  purpose text, ip inet, user_agent text, created_at
);

create table public.document_bulk_batches (
  id, school_id, status, total, matched, unmatched, committed_at, created_by
);
```

Storage lives in a **private** bucket (`employee-documents`) with paths
`{school_id}/{staff_id}/{document_id}/v{n}-{uuid}{ext}` — tenant id first so a storage policy can
gate on it, and a UUID in the filename so a leaked path is not guessable from another.

---

## 8. Relationships

```
schools 1───* document_types
staff   1───* employee_documents 1───* employee_document_versions
employee_documents 1───* document_access_logs
employee_documents *───1 document_types
staff_qualifications · staff_experiences (M1) ──? employee_documents  (document_id back-reference)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `emp_docs_staff_idx` | `(staff_id) where deleted_at is null` | The documents tab |
| `emp_docs_type_uq` | `unique (staff_id, document_type_id) where deleted_at is null` | One current document per type |
| `emp_docs_expiry_idx` | `(school_id, expires_on) where expires_on is not null and deleted_at is null` | Reminder sweep and the expiry queue |
| `emp_docs_status_idx` | `(school_id, status) where status = 'pending'` | Verification queue |
| `emp_docs_purge_idx` | `(purge_after) where purge_after is not null and legal_hold = false` | Retention sweep |
| `emp_docs_number_hash_idx` | `(school_id, document_type_id, document_number_hash)` | Duplicate detection without storing the number |
| `doc_versions_current_idx` | `(document_id, version desc)` | Current version lookup |
| `doc_access_logs_idx` | `(document_id, created_at desc)` | Access log |
| `doc_access_actor_idx` | `(school_id, actor_id, created_at desc)` | "What did this person look at?" |

---

## 10. Constraints

- `expires_on > issued_on`; `expires_on` required when the type has expiry.
- `status='verified'` requires `verified_by` and `verified_at`; two-person types additionally require
  `second_verified_by <> verified_by`.
- `status='rejected'` requires a reason of ≥ 10 characters.
- A version may not be inserted with `scan_status <> 'clean'` becoming *current* — the current
  pointer only moves after a clean scan.
- `size_bytes <= document_types.max_size_mb * 1048576`, checked in the confirm function.
- `mime_type = any(document_types.allowed_mime)`, verified from **sniffed content**, not the header.
- `legal_hold = true` blocks delete and purge, enforced by trigger.
- `document_access_logs` is append-only (no update, no delete) — same immutability treatment as
  `audit_logs` (M8 §10).
- Deleting a document is a soft delete; the storage object is removed only by the retention job.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/employees/{id}/documents` | List with computed status |
| `POST` | `/api/v1/employees/{id}/documents/upload-url` | `{type_id, file_name, mime, size}` → signed URL + `upload_id` |
| `POST` | `/api/v1/employees/{id}/documents/confirm` | `{upload_id, issued_on, expires_on, number}` → writes metadata after scan |
| `GET` | `/api/v1/documents/{id}/view-url` | Short-lived signed URL; logs the access |
| `GET` | `/api/v1/documents/{id}/download-url` | Separate permission; logs separately |
| `POST` | `/api/v1/documents/{id}/verify` · `/reject` | |
| `GET` | `/api/v1/documents/{id}/versions` | |
| `GET` | `/api/v1/documents/{id}/access-log` | |
| `DELETE` | `/api/v1/documents/{id}` | Soft delete with reason |
| `GET` | `/api/v1/documents/expiring?within=30` | Cross-employee |
| `GET` | `/api/v1/documents/compliance?unit=` | Matrix |
| `POST` | `/api/v1/documents/bulk-upload` | Multipart → batch |
| `POST` | `/api/v1/documents/{id}/legal-hold` | |

**Upload is three steps by design** — request URL, upload direct to storage, confirm. A single
multipart POST through the app server would put every personnel scan through the Node process,
burn memory, and cap throughput at the app tier for no benefit.

---

## 12. Server Actions

```
features/hr/documents/actions.ts
  requestUploadUrl · confirmUpload · deleteDocument · restoreDocument
  verifyDocument · rejectDocument · secondVerifyDocument
  getViewUrl · getDownloadUrl          // both log access before returning
  setLegalHold · clearLegalHold
  startBulkUpload · matchBulkRows · commitBulkUpload
features/settings/document-types/actions.ts
  createDocumentType · updateDocumentType · reorderDocumentTypes · deactivateDocumentType
```

`getViewUrl` writes the access log **before** minting the URL, in the same transaction. Logging
after would lose the record whenever the mint fails, which is precisely when you want it.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| file | MIME sniffed from content and matched to the type's allow list; extension ignored |
| size | ≤ type limit; images auto-compressed above 2 MB before storage |
| `document_number` | per-type format (Aadhaar 12 digits with Verhoeff checksum; PAN `[A-Z]{5}[0-9]{4}[A-Z]`); stored masked, hashed for duplicate detection |
| duplicate number | same hash on another employee → hard error, both employees named to HR only |
| `issued_on` | not in the future; not before the employee's date of birth |
| `expires_on` | after `issued_on`; warn when already past at upload |
| verification | verifier ≠ uploader for two-person types |
| bulk filename match | ≥ 0.9 confidence auto-matched; below that requires manual assignment |
| retention | 0–120 months; a type with `is_required` and statutory category defaults to 84 (7 years) |

---

## 14. Permission Matrix

| Resource | HR Manager | HR Officer | Principal | Dept Head | Employee | Auditor | DPO |
|---|---|---|---|---|---|---|---|
| `employees.documents` (list) | ✓ | ✓ | ▲ campus | ▲ dept, non-sensitive | ✓ own | ✓ view | ✓ view |
| `employees.documents.upload` | ✓ | ✓ | — | — | ✓ own | — | — |
| `employees.documents.verify` | ✓ | ✓ | ▲ | — | — | — | — |
| `employees.documents.delete` | ✓ | — | — | — | ▲ own pending only | — | — |
| `…documents.aadhaar` / `.pan` | ✓ | ▲ reason | — | — | ✓ own | ✓ view | ✓ view |
| `…documents.salary` | ✓ | ▲ | ▲ | — | ✓ own | ✓ view | — |
| `…documents.police_verification` | ✓ | ✓ | ✓ | — | ✓ own | ✓ view | ✓ view |
| `documents.download` | ✓ | ▲ | ▲ | — | ✓ own | ▲ | ▲ |
| `documents.compliance` | ✓ | ✓ | ✓ campus | ✓ dept | — | ✓ | ✓ |
| `documents.access_log` | ✓ | ▲ | — | — | ✓ own | ✓ | ✓ |
| `documents.retention` | ✓ | — | — | — | — | ✓ view | ✓ |
| `settings.document_types` | ✓ | ▲ | — | — | — | ✓ view | ▲ |

**View and download are separate grants** throughout. Reading a passport on screen and holding a
copy of it are different acts with different risk.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `document.uploaded` | HR, verifier queue | in-app |
| `document.verified` / `.rejected` | employee, manager | in-app, email |
| `document.expiring` | employee, manager, HR | in-app, email at each `reminder_days` step |
| `document.expired` | employee, manager, HR, compliance | in-app, email — daily until resolved |
| `document.required_missing` | employee, HR | in-app, weekly digest |
| `document.scan_infected` | uploader, IT, security | in-app, email — file quarantined, never stored as current |
| `document.sensitive_viewed` | DPO | weekly digest |
| `document.purge_scheduled` | HR, DPO | email 30 days before |
| `document.purged` | DPO | in-app, with the manifest |
| `document.legal_hold_applied` / `.cleared` | HR, DPO, legal | in-app, email |

Expiry escalates: employee at 90 days, +manager at 30, +HR at 7, +compliance officer daily after
expiry. A reminder that goes to the same person four times is a reminder that gets filtered.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Expiry status | nightly | Recompute `valid/expiring/expired` for every document with an expiry |
| Expiry reminders | nightly | Emit at each configured step, escalating recipients |
| Completeness | on change | Recompute the employee's percentage; feeds M1's meter and the M17 dashboard |
| Lifecycle block | on M1 transition to `active` | Refuse if required documents are missing and the tenant enabled the rule |
| Virus scan | on upload | Edge Function scans; clean → becomes current; infected → quarantine + alert |
| Version supersede | on new version | Previous version `superseded_at` set; current pointer moves atomically |
| Purge scheduling | on employee relieved | Set `purge_after = relieved_on + retention_months` per type |
| Purge execution | monthly | Delete storage objects and rows past `purge_after` without legal hold; write a manifest |
| Pre-purge report | monthly, 30 days ahead | What will be purged, to HR and the DPO |
| Orphan sweep | weekly | Storage objects with no metadata row (failed confirms) deleted after 24 h |
| Access-log retention | yearly | Access logs retained 7 years, then archived — never deleted while the document exists |

---

## 17. Reports

Document compliance matrix (employee × type, the inspector-facing report) · Missing mandatory
documents by unit · Expiring and expired documents · Verification backlog and ageing · Verification
throughput by verifier · Document inventory by type and category · Access log by document, by actor,
by employee · Sensitive-document access · Retention schedule and upcoming purges · Purge manifests ·
Legal holds · Storage consumption by tenant and type · Bulk upload results.

---

## 18. Dashboard Widgets

`document_completeness` (gauge, tenant-wide) · `expiring_30d` (list) · `expired_now` (KPI, red) ·
`pending_verification` (KPI + queue link) · `missing_mandatory` (KPI by unit) ·
`documents_by_category` (donut) · `storage_used` (meter against the plan quota) ·
`recent_uploads` (feed) · `sensitive_access_7d` (KPI) · `purge_due_30d` (list).

---

## 19. Audit Logs

Mutations to `audit_logs`; **reads** to `document_access_logs`, which is the more important of the
two here. Every view, download, print and share is recorded with actor, purpose (where the type
requires one), IP and user agent. Both tables are append-only.

Document *numbers* are never written to any log — the hash is, so duplicate detection and forensics
work without the log becoming a second copy of everyone's Aadhaar.

---

## 20. Activity Timeline

Per document: uploaded → scanned → verified/rejected → viewed (n times) → renewed → superseded →
purged. Per employee, document events merge into the M1 timeline. Per actor, the access log powers
"what did this HR officer look at last Tuesday?" — the question that follows a suspected leak.

---

## 21. Edge Cases

1. **Upload confirmed but scan never completes** — document stays `pending` with the version not current; a sweep re-queues, and after 3 failures raises an alert.
2. **Infected file** — quarantined bucket, metadata retained for the record, uploader and security notified. Never silently dropped.
3. **Upload abandoned after the signed URL is issued** — orphan object deleted after 24 h.
4. **Same Aadhaar on two employees** — hard error naming both, visible only to HR. This is either identity fraud or a data-entry error, and both need a human.
5. **Document expiring while the employee is on leave** — reminders still go to the manager and HR; escalation is unchanged.
6. **Employee relieved with documents on legal hold** — purge suspended; the hold is reported until cleared.
7. **Type made required after employees exist** — existing employees show as missing, but the lifecycle block applies only prospectively unless HR opts in.
8. **Type deactivated with documents attached** — documents retained and readable; no new uploads of that type.
9. **`max_size_mb` reduced below existing documents** — existing ones remain valid; only new uploads are constrained.
10. **Bulk upload with ambiguous filenames** — anything below the confidence threshold is queued for manual matching; nothing is auto-assigned on a guess.
11. **Employee uploads a document for the wrong type** — HR can re-classify; the version and its access log follow the reclassification.
12. **Storage quota exhausted** (plan limit) — upload refused with a clear plan message, and the tenant admin is notified. Never a silent failure mid-upload.
13. **Signed URL shared with an unauthorised colleague** — URLs are short-lived (5 min) and, for sensitive types, single-use; the watermark carries the original viewer's identity.
14. **Two verifiers acting simultaneously** — optimistic concurrency; the second is told it is already verified and by whom.
15. **Purge job runs while a document is being viewed** — purge takes a row lock and skips documents accessed within the last hour, retrying next cycle.
16. **Retention shorter than a statutory minimum** — the type catalogue warns at configuration time when retention is set below the category's statutory floor.
17. **Rehired employee** (M1) — prior documents remain attached to the same employee record; expiry recomputed against the new service period.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| File too large | 413 | "This file is 8.2 MB; the limit for Aadhaar is 5 MB." |
| Wrong format | 422 | "PDF, JPEG or PNG only. This file is a Word document." |
| MIME mismatch | 422 | "This file's contents do not match its extension." |
| Infected | 422 | "This file failed a virus scan and was not saved." |
| Duplicate number | 409 | HR-only detail; others get a generic conflict |
| Missing required field | 422 | Field-level |
| No permission on type | 403 | "You do not have permission to view Aadhaar documents." |
| Out of scope employee | 404 | Consistent with M4 §21.3 |
| Storage quota | 402 | "Your plan's storage is full." + current usage |
| Expired signed URL | 410 | "This link has expired." + a button to get a fresh one |
| Legal hold on delete | 409 | "This document is under legal hold since 3 Jun." |

---

## 23. Acceptance Criteria

- [ ] **F4 file storage exists** — buckets, storage RLS, upload pipeline, quota. This module is blocked until it does, and the plan says so.
- [ ] No document is reachable by a public URL; a direct storage GET without a signed token returns 403.
- [ ] Storage policies gate on `school_id` from the path, so a signed URL for one tenant cannot be forged for another.
- [ ] MIME is validated from sniffed content; a renamed `.exe` is rejected.
- [ ] A version becomes current only after a clean scan.
- [ ] Per-type permissions work: a user without `…documents.aadhaar` cannot list, view, download or discover it — the type is absent from the payload.
- [ ] Every view and download writes an access-log row **before** the URL is minted.
- [ ] `document_access_logs` and `audit_logs` cannot be updated or deleted by any role.
- [ ] Document numbers never appear in logs; a grep of log output over a seeded dataset finds none.
- [ ] Expiry reminders fire at each configured step with escalating recipients.
- [ ] Required-document completeness blocks the `active` transition when configured.
- [ ] Legal hold prevents purge; clearing it resumes the schedule.
- [ ] Purge deletes storage objects *and* rows, and writes a manifest.
- [ ] Bulk upload of 200 files matches, reviews and commits without a partial state.
- [ ] Documents tab p95 < 400 ms with 20 documents and computed statuses.

---

## 24. Future Enhancements

OCR and auto-extraction of numbers and dates with human confirmation · DigiLocker integration for
Aadhaar and educational certificates (issuer-verified, removing the manual verification step
entirely) · government API verification for PAN and police clearance · e-signature for appointment
letters and contracts · document templates generated from employee data · face match between the
photograph and the identity document · automatic redaction of Aadhaar digits in previews ·
per-tenant encryption keys · WORM storage for statutory documents.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/hr/
│   ├── employees/[id]/documents/
│   │   ├── page.tsx  documents-panel.tsx  document-viewer.tsx  upload-dialog.tsx
│   └── documents/
│       ├── compliance/page.tsx  compliance-matrix.tsx
│       ├── expiring/page.tsx
│       ├── pending-verification/page.tsx
│       ├── bulk-upload/page.tsx  bulk-matcher.tsx
│       └── retention/page.tsx
├── app/(dashboard)/settings/hr/document-types/page.tsx  type-catalogue.tsx
├── features/hr/documents/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── upload.ts       signed URL, confirm, checksum
│   ├── expiry.ts       status computation, reminder scheduling
│   ├── compliance.ts   completeness computation
│   ├── retention.ts    purge scheduling
│   └── components/
├── lib/storage/         bucket clients, signed URLs, path builders (shared with F4)
└── supabase/functions/document-scanner/    virus scan + thumbnail + OCR hook
```

---

## 26. Supabase RLS Policies

```sql
-- Metadata
create policy emp_docs_select on public.employee_documents
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and deleted_at is null
  and (
    staff_id = (select public.my_staff_id())                       -- always my own
    or (select iam.in_scope('employees.documents','view','staff', staff_id, null, null, null))
  )
  and (select iam.can('employees.documents.' || (
        select code from public.document_types t where t.id = document_type_id), 'view'))
);
```

**Storage policies** are the other half and are where this is usually got wrong:

```sql
create policy employee_docs_read on storage.objects
for select to authenticated
using (
  bucket_id = 'employee-documents'
  and (storage.foldername(name))[1] = (select public.current_school_id())::text
  and exists (
    select 1 from public.employee_document_versions v
    join public.employee_documents d on d.id = v.document_id
    where v.storage_path = name
      and (select iam.can('employees.documents.' || (
            select code from public.document_types t where t.id = d.document_type_id), 'view'))
  )
);
```

No `INSERT` policy for clients: uploads go to a path minted by `requestUploadUrl()`, which embeds
the tenant and document ids, so a client cannot choose where a file lands.

---

## 27. Performance Optimizations

Direct-to-storage upload keeps files out of the app tier entirely · thumbnails and first-page
previews generated once by the scanner function and cached, so a documents tab renders previews
without fetching originals · computed expiry status materialised nightly rather than derived per
render · completeness percentage denormalised on `staff` and refreshed by trigger · the compliance
matrix is a single pivot query with `filter (where …)` aggregates, not N queries · signed URLs
minted on demand and never cached server-side · access-log writes are asynchronous to the render but
synchronous to the URL mint · `document_access_logs` partitioned yearly · list queries select
metadata only; no version rows unless the history is opened.

---

## 28. Mobile App API Requirements

Upload from camera is the primary mobile path: capture → client-side crop, deskew and compress to
≤ 2 MB → request signed URL → PUT direct to storage → confirm. The app must never route a scan
through its own backend.

`GET /api/v1/me/documents` for self-service; `GET /api/v1/documents/{id}/view-url` returns a 5-minute
URL rendered in an **in-app viewer with screenshot suppression** on sensitive types (best-effort on
Android, `isSecureTextEntry`-equivalent on iOS) — imperfect, and documented as a deterrent rather
than a control.

Documents are **never cached to device storage** for sensitive types; non-sensitive ones cache with a
24-hour TTL and are purged on sign-out, revocation or block (M7 §28, M8 §28). Offline upload is
queued with an idempotency key so a lost connection mid-upload does not create a duplicate.
Expiry reminders arrive as push notifications deep-linking to the upload screen for that type.

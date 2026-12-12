# 13 — File Management

## 13.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Store student photos, admission documents, staff records, exam papers, notices, letters, receipts, homework and library assets. |
| BR-2 | No file is ever publicly readable. Access is a signed, short-lived, permission-checked URL. |
| BR-3 | Files are organised: entity-attached (this student's Aadhaar) and free-form folders (circulars 2026-27). |
| BR-4 | Versioning: replacing a document keeps the previous version. |
| BR-5 | Preview in-app for images, PDF and video; download for the rest. |
| BR-6 | Storage consumption counts against the tenant quota, enforced before the byte is written. |
| BR-7 | Uploads survive flaky school internet: resumable, retryable, progress-visible. |
| BR-8 | Deleting a record does not orphan its files; deleting a file is soft for 30 days. |
| BR-9 | Every download of a restricted document is logged. |

## 13.2 Current state

⛔ Nothing. `logo_url`, `avatar_url` and document columns hold bare strings today. Supabase
Storage buckets are not created, and `school_settings.storage_quota_mb` / `storage_used_mb` ✅
exist but nothing writes to them.

## 13.3 Bucket layout

| Bucket | Public | Contents | Size cap | Types |
|---|---|---|---|---|
| `tenant-public` | ✅ public | logos, favicons, login banners | 2 MB | png, jpg, svg, webp |
| `tenant-documents` | private | student/staff documents, admission files | 10 MB | pdf, jpg, png, docx, xlsx |
| `tenant-media` | private | notice images, gallery, homework attachments | 25 MB | images, mp4, pdf |
| `tenant-reports` | private | generated PDF/Excel (§11) | 100 MB | pdf, xlsx, csv |
| `tenant-backups` | private | nightly exports (§02) | 2 GB | zip, jsonl.gz |
| `tenant-temp` | private | import staging, 24 h TTL | 50 MB | csv, xlsx |

**Path convention** — the tenant id is always the first segment, so a storage policy is a prefix
match and a misrouted upload is impossible to read cross-tenant:

```
{school_id}/{entity_type}/{entity_id}/{file_id}.{ext}
{school_id}/folders/{folder_id}/{file_id}.{ext}
{school_id}/reports/{run_id}.{ext}
```

Storage RLS policy (per bucket):

```sql
create policy tenant_documents_read on storage.objects
  for select to authenticated using (
    bucket_id = 'tenant-documents'
    and (storage.foldername(name))[1] = (select public.current_school_id())::text
    and exists (select 1 from public.file_objects f
                 where f.storage_path = name and f.deleted_at is null
                   and public.can_do(f.page_key, 'view'))
  );
```

## 13.4 Database

```sql
create table if not exists public.file_folders (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  parent_id  uuid references public.file_folders(id) on delete cascade,
  name       text not null,
  path       text not null,               -- materialised '/circulars/2026-27'
  page_key   text not null default 'files',
  is_system  boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (school_id, path)
);
create index if not exists idx_file_folders_parent on public.file_folders(parent_id);

create table if not exists public.file_objects (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  bucket        text not null,
  storage_path  text not null unique,
  folder_id     uuid references public.file_folders(id) on delete set null,
  -- Entity attachment (either/or with folder_id, both allowed)
  entity_type   text,
  entity_id     uuid,
  doc_type      text,                     -- 'aadhaar' | 'birth_certificate' | 'photo' | …
  page_key      text not null,            -- permission gate for read
  file_name     text not null,            -- original, sanitised
  mime_type     text not null,
  size_bytes    bigint not null check (size_bytes > 0),
  checksum      text,                     -- sha256, for dedup and integrity
  width         integer, height integer, duration_seconds integer,
  version       integer not null default 1,
  is_current    boolean not null default true,
  replaces_id   uuid references public.file_objects(id) on delete set null,
  is_confidential boolean not null default false,
  scan_status   text not null default 'pending'
                  check (scan_status in ('pending','clean','infected','skipped')),
  uploaded_by   uuid references public.profiles(id) on delete set null,
  deleted_at    timestamptz,
  deleted_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists idx_file_objects_entity
  on public.file_objects(school_id, entity_type, entity_id) where deleted_at is null;
create index if not exists idx_file_objects_folder
  on public.file_objects(folder_id) where deleted_at is null;
create index if not exists idx_file_objects_checksum
  on public.file_objects(school_id, checksum) where deleted_at is null;
create unique index if not exists idx_file_objects_current
  on public.file_objects(school_id, entity_type, entity_id, doc_type)
  where is_current and deleted_at is null and doc_type is not null;

-- Download / view audit for confidential files.
create table if not exists public.file_access_logs (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  file_id    uuid not null references public.file_objects(id) on delete cascade,
  user_id    uuid references public.profiles(id) on delete set null,
  action     text not null check (action in ('view','download','print','share')),
  ip_address inet,
  created_at timestamptz not null default now()
);
create index if not exists idx_file_access_file on public.file_access_logs(file_id, created_at desc);

-- Quota: maintained by trigger, not by a nightly guess.
create or replace function public.file_quota_touch()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_delta numeric;
begin
  v_delta := case
    when tg_op = 'INSERT' then new.size_bytes
    when tg_op = 'UPDATE' and new.deleted_at is not null and old.deleted_at is null then -old.size_bytes
    when tg_op = 'UPDATE' and new.deleted_at is null and old.deleted_at is not null then new.size_bytes
    else 0 end / 1048576.0;
  if v_delta <> 0 then
    update public.school_settings
       set storage_used_mb = greatest(0, storage_used_mb + v_delta)
     where school_id = coalesce(new.school_id, old.school_id);
  end if;
  return new;
end $$;
create trigger trg_file_quota after insert or update on public.file_objects
  for each row execute function public.file_quota_touch();
```

The partial unique index `idx_file_objects_current` is what makes versioning correct: exactly one
current file per (entity, doc_type), with older versions retained as `is_current = false`.

## 13.5 Upload flow

```
client                          server action                     storage
  │ pick file                        │                               │
  │ validate type/size (settings ✅) │                               │
  │──── requestUpload(meta) ────────▶│ can_do(page,'edit')           │
  │                                   │ assert_quota('storage', mb)   │
  │                                   │ insert file_objects (pending) │
  │◀── { uploadUrl, fileId } ────────│──── createSignedUploadUrl ───▶│
  │──────────── PUT bytes (resumable, TUS) ─────────────────────────▶│
  │──── confirmUpload(fileId, checksum) ─▶ verify size & mime,        │
  │                                        mark current, version bump,│
  │                                        audit, queue virus scan    │
```

The row is created **before** the bytes, so a failed upload leaves a reclaimable `pending` row
(swept after 1 hour) rather than an orphan object. Quota is checked against the declared size and
reconciled against the actual size at confirm — a client cannot under-declare to bypass the quota.

Downloads always go through `getFileUrl(fileId)`: permission check → scope check → signed URL
(15 minutes, `download` disposition for non-previewable types) → `file_access_logs` row for
confidential files. **Storage paths are never returned to the client.**

## 13.6 API design

```ts
requestUpload(input: { entityType?; entityId?; folderId?; docType?; fileName; mimeType; sizeBytes; page })
  : ActionResult<{ fileId; uploadUrl; headers }>
confirmUpload(input: { fileId; checksum })       : ActionResult<FileObject>
getFileUrl(fileId, opts?: { download?: boolean }): ActionResult<{ url; expiresAt }>
listFiles(input: { entityType?; entityId?; folderId?; page })  : ActionResult<Paged<FileObject>>
deleteFile(fileId)                               : ActionResult<void>   // soft
restoreFile(fileId)                              : ActionResult<void>
replaceFile(fileId, newFile)                     : ActionResult<FileObject>  // creates version n+1
listVersions(entityType, entityId, docType)      : ActionResult<FileObject[]>
createFolder / renameFolder / deleteFolder / moveFiles
bulkDownload(fileIds)                            : ActionResult<{ runId }>   // zipped async
```

## 13.7 UI layout

**Attached files** (inside a record's Documents tab):

```
┌ Documents ──────────────────────────── [Upload ▾] ┐
│ ▣ Birth certificate.pdf   1.2 MB · v2 · 12 Mar    │
│    uploaded by Anita · [Preview] [Download] [⋯]   │
│ ▣ Photo.jpg               340 KB · v1 · 02 Feb    │
│ ┌ drop files here or click to browse ───────────┐ │
└───────────────────────────────────────────────────┘
```

**Document manager** `/files` — a two-pane explorer: folder tree left, grid/list right, with
breadcrumb, search, filter by type/date/uploader, multi-select, bulk download/move/delete, and a
storage meter in the header.

**Preview drawer** — images with zoom, PDF paged viewer, video player, everything else a download
card. Confidential files show a watermark with the viewer's name and timestamp, and their preview
disables right-click download (a deterrent, not a control — the audit log is the control).

## 13.8 Component breakdown

`FileUploader` (dropzone, queue, progress, retry, cancel) · `ImageUploader` (crop, rotate,
compress to ≤ 400 KB for photos) · `FileList` · `FileCard` · `FilePreview` · `PdfViewer` ·
`FolderTree` · `Breadcrumb` · `StorageMeter` · `VersionHistoryDialog` · `BulkDownloadButton` ·
`ConfidentialBadge` · `FileAccessLogTable` · `DocumentChecklist` (which required documents are
present/missing for a student — used by admissions).

## 13.9 Validation

MIME sniffed server-side from the magic bytes, not trusted from the client · extension must match
the sniffed type · size ≤ bucket cap and ≤ the tenant's `max_upload_size` setting ✅ · filename
sanitised (no path separators, ≤ 200 chars, unicode normalised) · SVG rejected in private buckets
and sanitised in `tenant-public` (SVG is executable) · image dimensions ≤ 8000px · duplicate
checksum within the same entity warns rather than blocks · folder names unique per parent, depth ≤ 5.

## 13.10 Permissions

Upload: the owning page's `edit` · view/download: the owning page's `view` (+ scope) · confidential
files additionally require `approve` on that page · delete: the page's `delete` · permanent delete:
school admin · folder management: `files` edit · bulk download of more than 50 files: `export`.

## 13.11 Notifications & automation

Notify on: virus detected (admin, file quarantined), storage at 80%/95% (admin), a confidential
file downloaded by a non-owner (admin), bulk download ready (requester). Cron: sweep `pending`
uploads > 1 hour; purge soft-deleted files after 30 days; empty `tenant-temp` daily; expire report
files (§11); nightly reconciliation of `storage_used_mb` against actual bucket usage (the trigger
is authoritative, the sweep catches drift); virus scan queue drain.

## 13.12 Audit

`audit_logs`: upload, replace, delete, restore, permanent delete, folder changes.
`file_access_logs`: every view/download/print of a confidential file, and every download from a
bulk export. Retention 12 months.

## 13.13 Edge cases

| Case | Handling |
|---|---|
| Upload interrupted | resumable TUS upload retries from the last byte; `pending` row swept if abandoned |
| Same document uploaded twice | checksum match warns "This file is already attached as X" |
| Quota exceeded mid-batch | remaining files rejected with a clear count; already-uploaded files stay |
| Record deleted | files soft-delete with it; restoring the record restores its files |
| File referenced by a generated PDF | reference counting prevents purge while referenced |
| Very large PDF preview | first page rendered server-side as an image; full document streamed on demand |
| Malicious file | scan queue quarantines (`scan_status='infected'`), the file is unreachable, admin notified |
| Two users replace the same document simultaneously | last write wins on `is_current`, both versions retained, both audited |
| School with no storage integration | platform Supabase storage is the default; a tenant may point at its own S3 later |
| Signed URL shared outside the school | 15-minute expiry limits the window; confidential downloads are watermarked and logged |

## 13.14 Error handling

`EO_FILE_TOO_LARGE` (with the limit) · `EO_FILE_TYPE` (with the allowed list) ·
`EO_QUOTA_EXCEEDED:storage` (with a link to subscription) · `EO_UPLOAD_FAILED` (retry offered) ·
`EO_FILE_INFECTED` · `EO_FILE_NOT_FOUND` (expired or deleted) · `EO_FILE_FORBIDDEN`.

## 13.15 Acceptance criteria

- [ ] No file is reachable without a permission-checked signed URL; a raw storage path returns 403.
- [ ] Cross-tenant path access is impossible, proven by attempting to read `{other_school_id}/…` with a valid session.
- [ ] Uploading a 9 MB PDF on a throttled 3G connection completes with resumption after an induced disconnect.
- [ ] Quota is enforced **before** the write and `storage_used_mb` matches actual usage after a reconciliation run.
- [ ] Replacing a document creates v2 and keeps v1 retrievable.
- [ ] A student's photo renders on their profile, in the ID card and in reports from one stored original.
- [ ] Deleting a student hides their documents; restoring within 30 days brings them back intact.
- [ ] Every download of a confidential document appears in `file_access_logs` with the user and IP.
- [ ] An uploaded `.svg` containing a script is rejected or sanitised.

## 13.16 Future enhancements

Per-tenant BYO storage (S3/Azure) · OCR and text extraction for document search · e-signature
workflow for consent forms · image CDN with on-the-fly resizing · watermarking on generated
report PDFs · DLP rules on document types · direct-from-camera capture in the mobile app ·
automatic photo cropping to ID-card aspect via face detection.

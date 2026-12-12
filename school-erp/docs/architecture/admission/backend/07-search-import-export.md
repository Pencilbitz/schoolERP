# 07 — Search, Import, Export

---

## 7.1 Search

Database mechanisms in `../db/05-indexes-and-search.md` §5.9. This is the service contract.

```ts
export interface SearchQuery {
  q: string;
  types?: ('application' | 'lead' | 'student' | 'document')[];
  sessionId?: string;
  limit?: number;               // default 20, max 50
}

export interface SearchHit {
  entityType: string;
  entityId: string;
  title: string;                // "Aarav Sharma"
  subtitle: string;             // "APP-0142 · Grade I · Verification"
  status?: string;
  rank: number;
  matchedOn: 'phone' | 'email' | 'number' | 'name' | 'parent';
}
```

**`matchedOn` is returned deliberately.** The UI shows *why* a result matched — a search for `9876`
that hit a parent's phone should say so, or the user cannot tell whether the result is relevant.

### Strategy

Three passes, short-circuiting:

1. **Identifier** — phone (normalised both sides), email, enquiry/application/admission/receipt/offer
   number. Exact match returns immediately at rank 1.0.
2. **Full-text** — `search_tsv`, `simple` configuration. Indian names are not English words;
   stemming turns *Sharma* and *Sharm* into one token and mangles *Reddy*.
3. **Trigram** — similarity ≥ 0.3, ranked at half weight. This is what turns *"nothing matches
   'shrama'"* into *"did you mean **Sharma**?"*

**Phone search must normalise both sides.** Staff read numbers off a diary in whatever format they
were written; `9876543210`, `98765 43210` and `+919876543210` are the same person. Partial entry
(`9876`) matches the last-6-digits index.

### Fuzzy, recent, suggestions

| Feature | Implementation |
|---|---|
| Fuzzy | `pg_trgm` at 0.3; results below the exact tier |
| Recent | `adm.recent_searches`, upserted on view, capped at 20 per user — shown **before** typing |
| Suggestions | Top trigram match above 0.5 when the result set is empty |
| Saved filters | `adm.saved_views`, personal or shared |

**Recent-before-typing is the most-used feature of any ERP search box and is almost never
implemented.** A counsellor returns to the same six records all morning.

### Scope

`adm.search()` is `security invoker`, so RLS filters results to what the caller may see. A search
function that is `security definer` is a tenant-isolation hole with a nice interface.

---

## 7.2 Import

Five stages, each resumable, the whole batch reversible.

```
upload → parse → map → validate → commit
                                    ↓
                            rollback (24 h window)
```

### Contracts

```ts
parseFile(ctx, {batchId, bucket, path}): Promise<{ headers: string[]; rowCount: number; sample: Row[] }>
suggestMapping(headers): ColumnMapping                      // fuzzy header match, pure
validateBatch(ctx, {batchId, mapping}): Promise<ValidationReport>
commitBatch(ctx, {batchId, mapping, duplicatePolicy}): Promise<ImportResult>
rollbackBatch(ctx, {batchId, reason}): Promise<{ reverted: number }>

export interface ValidationReport {
  total: number; ready: number; errors: number; duplicates: number;
  rows: Array<{
    rowNo: number; status: 'ready' | 'error' | 'duplicate';
    values: Record<string, unknown>;
    issues: Array<{ field: string; message: string; fixable: boolean }>;
    duplicateOf?: { id: string; name: string; score: number; ageDays: number };
  }>;
}
```

### Staging

Parsed rows land in an `unlogged` staging table — skips WAL, roughly halves import time, and is lost
on crash, which is correct: a crashed import should restart, not resume from an unknown point.

Validation runs **one pass over staging**, not one query per row. The duplicate probe is a single
join against the phone and trigram indexes for the whole batch; 380 rows checked individually is 380
round trips and a thirty-second wait.

### Errors are editable in place

The report returns per-row issues with `fixable`, and the grid edits staging directly
(`../ux/05-screens-admin.md` S25). The alternative — download, fix in Excel, re-upload — is how
imports get abandoned at row 14.

### Duplicate policy

`skip` (default) · `import_anyway` · `update_existing`. Applied per batch, overridable per row.

### Commit

Batches of 1,000 in a single `insert ... select`. Above 5,000 rows the target partition's
non-unique indexes are dropped and rebuilt after load (`../db/08-performance-and-scale.md` §8.6);
unique indexes stay, because they are the validation.

Every created row carries `import_batch_id`, which is what makes rollback exact.

### Rollback

```sql
update adm.leads
   set deleted_at = now(), deleted_by = $2
 where import_batch_id = $1 and deleted_at is null
   and not exists (select 1 from adm.applications a where a.lead_id = adm.leads.id);
```

**Soft delete, and never a row that has since been acted on.** A lead imported on Monday and
converted to an application on Tuesday is not reverted; the result reports how many were skipped and
why. A rollback that destroys a real application because a batch was wrong is worse than the bad
import.

24-hour window, audited as one event with the counts.

### History

Every batch is a row: who, when, file, mapping, counts, policy, rollback state. Mappings are savable
and reusable — a school importing from the same event system every year maps once.

---

## 7.3 Export

```ts
export interface ExportRequest {
  scope: 'leads' | 'applications' | 'documents' | 'payments' | 'report';
  filters: ListQuery;
  format: 'csv' | 'xlsx' | 'pdf';
  columns?: string[];
  reportKey?: string;
}
```

### Rules

**Permission is `<resource>:export`, separate from `view`.** A clerk who may open the student list is
not thereby allowed to pull the whole student database out as a spreadsheet. This is the existing
model's rule (migration 0014) and it carries forward.

**Every export is audited** with the row count, the filters and the columns. An export of 3,000
applicant records is the single highest-risk action in the module.

**PII columns require an additional grant.** Aadhaar, medical notes and encrypted identifiers are
excluded from every export except the explicit, separately-permissioned medical report. They are also
never in the audit payload.

**Row cap 50,000** per export, above which the request is refused with a suggestion to narrow — not
truncated silently. A truncated export that looks complete is a wrong board report.

### Sync vs async

| Rows | Path |
|---|---|
| ≤ 5,000 | Synchronous; returns a data URL |
| > 5,000 | Job → storage → download-centre entry → notification on completion |

The async path exists because a 40,000-row XLSX render blocks a serverless function past its timeout,
and the user has already navigated away.

### Formats

| Format | Notes |
|---|---|
| CSV | UTF-8 **with BOM** — without it Excel mangles Devanagari and Tamil names |
| XLSX | Typed columns, frozen header, auto-width, the filter line in row 1 |
| PDF | Landscape, repeating header, page numbers, the filter line in the footer |

**Every export carries its filters.** A spreadsheet of 312 rows with no record of what produced it is
a number nobody can defend in a board meeting.

---

## 7.4 Print

Distinct from export: print renders a **template**, export renders **data**.

```ts
printDocument(ctx, {templateId, entityType, entityId}): Promise<{ html: string; pageSize: PageSize }>
bulkPrint(ctx, {templateId, entityIds[]}): Promise<{ html: string; pageSize: PageSize }>
```

Server-rendered (`../14-form-designer.md` §14.8) so values respect RLS and printing is auditable —
the reference merges client-side, which means the browser holds every merge value regardless of
permission.

**Bulk print concatenates with a page break between records**, so 40 hall tickets are one document.
The reference prints one at a time, which is unusable at season volume.

Every print writes `admission.document.printed` with the template, its version and the record — which
is why `template_versions.was_printed` exists and why printed versions are never evicted by retention.

---

## 7.5 Pagination, sorting, filtering

Contract in `02-server-actions.md` §2.9; database mechanics in
`../db/08-performance-and-scale.md` §8.1.

| Concern | Rule |
|---|---|
| Default | Cursor, `(sort_column, id)` — the id tie-breaker is mandatory |
| Offset | Allowed to 10,000 rows, then refused with a suggestion to filter |
| Counts | Exact below 10,000, estimated above; `totalIsEstimate` in the response |
| Sort | Whitelisted columns only, mapped to indexes — never a raw client string |
| Filters | Whitelisted, typed, echoed back as `appliedFilters` |
| Bulk scope | `idsMatching(q)` server-side; never a client-supplied list of 3,000 ids |

**Sort columns are whitelisted and index-backed.** An arbitrary client-supplied `order by` on a 50 M
row table is a sequential scan someone can trigger from a URL.

**The tie-breaker is not optional.** Two applications entering a stage in the same millisecond
produce a cursor that skips or repeats rows without it — intermittently, and only in season, which is
the worst possible time to debug it.

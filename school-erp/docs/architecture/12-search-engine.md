# 12 — Search Engine

## 12.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | One keystroke (⌘K or `/`) finds any student, staff member, enquiry, receipt, class or setting. |
| BR-2 | Results are permission- and scope-filtered — search must never reveal the existence of a record the user cannot open. |
| BR-3 | Sub-200 ms perceived latency on a 10,000-student tenant. |
| BR-4 | Typo tolerance and partial matching: "anil kumr" finds "Anil Kumar"; "adm/2026/0142" finds by admission number. |
| BR-5 | Advanced search per module: multi-field, ranges, saved filters. |
| BR-6 | Recent searches and suggestions for a returning user. |
| BR-7 | The palette also runs **actions** ("new student", "collect fee") and navigates to settings. |

## 12.2 Current state

✅ `global_search(p_query, p_limit)` RPC — tenant-scoped, permission-checked per entity via
`can_access()`, ranked (exact admission-no = 100, prefix = 80, contains = 50), with trigram
indexes on `students`, `staff`, `admission_enquiries`, and a working ⌘K palette in
`components/layout/global-search.tsx`.

The design is sound. What is missing: more entities, action results, recent searches, saved
filters, suggestions, and per-module advanced search.

⛔ `saved_filters`, `recent_searches`, advanced search UI, scope filtering inside `global_search`
(it checks *page* permission but not *row* scope — a class teacher can currently find any student
by name).

## 12.3 Architecture

Three tiers, deliberately separated:

| Tier | Mechanism | Latency target |
|---|---|---|
| **Global palette** | `global_search()` RPC, trigram + prefix, ≤ 8 results per kind | < 150 ms |
| **List search** | the list's own server query with `ilike`/trigram on indexed columns, paginated | < 300 ms |
| **Advanced search** | `FilterPanel` → typed filter object → dataset query (§11 registry) | < 800 ms |

No external search service until a tenant exceeds ~500k searchable rows; the swap point is
documented in ADR-10 and isolated behind `lib/search/index.ts` so it is a one-file change.

## 12.4 Database

```sql
-- Fix the scope gap: global_search must respect row scope, not just page permission.
-- Inside global_search's student branch:
--   and (public.permission_scope('students') = 'all'
--        or s.id in (select public.scoped_student_ids('students')))

-- Recent searches (per user, capped).
create table if not exists public.recent_searches (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  query      text not null,
  kind       text,                       -- which result kind was chosen
  entity_id  uuid,                       -- what they actually opened
  created_at timestamptz not null default now()
);
create index if not exists idx_recent_searches_user
  on public.recent_searches(user_id, created_at desc);

-- Saved filters, per user or shared with a role.
create table if not exists public.saved_filters (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid references public.profiles(id) on delete cascade,   -- null = shared
  role_id    uuid references public.roles(id) on delete cascade,
  entity     text not null,              -- 'students' | 'fees.receipts' | …
  name       text not null,
  filters    jsonb not null default '{}'::jsonb,
  columns    jsonb,                      -- optional column set
  sort       jsonb,
  is_default boolean not null default false,
  use_count  integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), entity, name)
);
create index if not exists idx_saved_filters_lookup
  on public.saved_filters(school_id, entity, user_id);

-- Search index extension for the entities not yet covered.
create index if not exists idx_receipts_search_trgm
  on public.fee_receipts using gin ((receipt_no || ' ' || coalesce(student_name,'')) gin_trgm_ops);
create index if not exists idx_classes_search_trgm
  on public.classes using gin (name gin_trgm_ops);
```

Existing trigram indexes ✅: `idx_students_search_trgm`, `idx_staff_search_trgm`,
`idx_enquiries_search_trgm`. `pg_trgm` is already enabled.

`recent_searches` is capped at 20 rows per user by a trigger that deletes the overflow —
unbounded history is a privacy liability, not a feature.

## 12.5 Result kinds

| Kind | Source | Gate | Shows |
|---|---|---|---|
| student ✅ | `students` | `students` view + scope | name · class-section · admission no |
| staff ✅ | `staff` | `staff` view | name · designation · employee no |
| enquiry ✅ | `admission_enquiries` | `admissions` view | name · stage · enquiry no |
| receipt ➕ | `fee_receipts` | `fees` view | receipt no · student · amount |
| class ➕ | `classes`/`sections` | `academics` view | class · section · teacher |
| subject ➕ | `subjects` | `subjects` view | name · code |
| setting ➕ | static registry | the page's own key | screen · description |
| action ➕ | static registry | the action's page + `edit` | "New student", "Collect fee", "Mark attendance" |
| page ➕ | `navigation.ts` ✅ | the item's page | direct navigation |

Actions and settings are resolved client-side from static registries (no query), so the palette
is useful before the first character reaches the server.

## 12.6 Ranking

Existing scheme ✅ extended:

| Score | Match |
|---|---|
| 100 | exact identifier (admission no, employee no, receipt no) |
| 90 | exact full name |
| 80 | name prefix ✅ |
| 70 | any word prefix ("kumar" in "Anil Kumar Singh") |
| 60 | phone suffix (last 4 digits) |
| 50 | substring ✅ |
| 40 | trigram similarity ≥ 0.3 (typo tolerance) |

Ties break by recency of interaction (`recent_searches`), then alphabetically. Results are
grouped by kind with a fixed order: actions → students → staff → enquiries → receipts → settings.

## 12.7 API design

```ts
globalSearch(q: string, opts?: { kinds?; limit? }) : SearchResult[]   // RPC ✅, debounced 200 ms
recordSearchChoice(q, kind, entityId)              : void              // fire-and-forget
getRecentSearches()                                : RecentSearch[]
getSuggestions()                                   : Suggestion[]      // frequent + contextual
listSavedFilters(entity)                           : SavedFilter[]
saveFilter(input)                                  : ActionResult<{ id }>
deleteSavedFilter(id) / setDefaultFilter(id)       : ActionResult<void>
advancedSearch(entity, filters, page)              : Paged<Row>        // dataset registry (§11)
```

## 12.8 UI layout

**Command palette** (⌘K / Ctrl+K / `/`) ✅ — `cmdk` ✅ already installed:

```
┌────────────────────────────────────────────────┐
│ 🔍 anil                                    esc │
├────────────────────────────────────────────────┤
│ ACTIONS                                        │
│  ＋ New student                                 │
│ STUDENTS                                       │
│  👤 Anil Kumar        IX-B · ADM/2026/0142     │
│  👤 Anil Sharma       VII-A · ADM/2025/0891    │
│ STAFF                                          │
│  🧑‍🏫 Anila Menon      Teacher · EMP014          │
│ SETTINGS                                       │
│  ⚙ Localisation                                │
├────────────────────────────────────────────────┤
│ ↑↓ navigate · ↵ open · ⌘↵ open in new tab      │
└────────────────────────────────────────────────┘
```

Empty state shows recent searches and 4 suggested actions for the viewer's role. Keyboard-only
operable; results announced via `aria-live` for screen readers.

**Advanced search** — a `FilterPanel` in a sheet on each list screen: multi-field, ranges, date
presets, "match all/any", chip summary, and **Save this filter** (per user or shared with a role).
Saved filters appear as tabs above the table ("All · My classes · Fee defaulters · New admissions").

## 12.9 Component breakdown

`GlobalSearch` ✅ · `SearchResultGroup` · `SearchResultItem` · `RecentSearches` ·
`SearchSuggestions` · `SearchBar` (list-level, debounced, `/` focus) · `FilterPanel` ·
`FilterChipBar` · `SavedFilterTabs` · `SaveFilterDialog` · `AdvancedSearchSheet` ·
`NoResultsState` (with "search all modules" and "clear filters" escapes).

## 12.10 Validation

Minimum 2 characters ✅ · query trimmed, lowercased, length ≤ 100 · `limit` clamped 1–25 ✅ ·
filter keys validated against the dataset registry · saved filter name 1–50, unique per user per
entity · every value is a bound parameter, never interpolated.

## 12.11 Permissions

Each result kind is gated by its page permission ✅ **and** (after the fix) row scope. Shared
saved filters require `roles`-level sharing rights to create. Search *queries themselves* are
private to the user; only aggregate counts are visible to admins.

## 12.12 Automation

Trigram index maintenance is automatic. Cron prunes `recent_searches` older than 90 days and
`saved_filters` unused for 12 months (after notifying the owner). Weekly: log the top 20
zero-result queries per tenant — this is the cheapest product-gap signal available.

## 12.13 Edge cases

| Case | Handling |
|---|---|
| Query is a bare number | matched against admission no, employee no, receipt no, phone suffix, roll no |
| User has no permission on any kind | palette shows only actions/pages they can reach, plus a hint |
| 500 matches | top 8 per kind ✅ with "See all 312 students →" leading to the filtered list |
| Deleted (soft) records | excluded by default; an "include deleted" toggle appears only with restore rights |
| Two students with identical names | subtitle disambiguates (class + admission no); both shown |
| Typo | trigram similarity tier; if still empty, "Did you mean…" from the closest trigram match |
| Diacritics / transliteration | `unaccent` applied to both sides so "Menon" matches "Ménon" |
| Search during a session switch | results carry the active session; stale responses are discarded by request id |
| Very fast typists | requests are debounced 200 ms and out-of-order responses are dropped |
| Multi-tenant leakage | `global_search` is `security definer` with `school_id = current_school_id()` as the first predicate ✅ — covered by the tenant leak test (§02) |

## 12.14 Error handling

Search failure never blocks the app: the palette shows an inline "Search is unavailable — try
again" row and remains usable for actions and navigation. Timeouts are capped at 3 s client-side.

## 12.15 Acceptance criteria

- [ ] ⌘K opens in < 50 ms and shows recents before any query.
- [ ] A 10,000-student tenant returns results in < 150 ms p95 (measured with `explain analyze` on the RPC).
- [ ] A class teacher cannot find a student outside their sections — proven by an RLS-level test.
- [ ] "anil kumr" finds "Anil Kumar"; "ADM/2026/0142" finds by admission number; "9876" finds by phone suffix.
- [ ] Selecting a result records it and re-orders future ties by recency.
- [ ] Saved filters persist, can be shared with a role, and set as the default view of a list.
- [ ] Zero-result queries are logged and visible in a weekly digest.
- [ ] The palette is fully keyboard operable and screen-reader announced.

## 12.16 Future enhancements

Full-text search vectors (`tsvector`) with weighted fields for long-form content (notices,
lesson plans) · external index (Typesense) behind the same interface once a tenant passes 500k
rows · semantic search over documents via embeddings (AI settings) · search-within-a-record ·
"jump to" for recently viewed records · cross-session search ("find this student in last year's data").

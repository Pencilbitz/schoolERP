# 08 — Reusable Component Library

Every component here is **domain-agnostic**. A component that knows what a student is belongs in
`features/students/components/`, not here. This rule is what keeps the shared layer from
becoming a second application.

Legend: ✅ built · 🟡 partial · ➕ to build.

## 8.1 The contract components

### `DataTable<TData>` 🟡 (`components/shared/data-table.tsx`)

The single most important component in the product — every list screen is one.

```ts
interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  total: number;                              // server-side total for pagination
  state: TableState;                          // from useTableState() — URL-synced
  onStateChange(next: TableState): void;
  isLoading?: boolean;
  emptyState?: ReactNode;
  selection?: { enabled: boolean; onBulk(action: string, ids: string[]): void };
  rowActions?(row: TData): ActionMenuItem[];
  onRowClick?(row: TData): void;
  toolbar?: ReactNode;                        // filters, search, view options
  export?: { page: PageKey; filename: string; columns?: string[] };
  density?: 'comfortable' | 'compact';
  stickyColumns?: number;
  virtualized?: boolean;                      // auto-on above 200 rows
}
```

Behaviour: **server-side** sort/filter/paginate (never fetch 10k rows to sort in the browser) ·
state serialised to the URL so a filtered list is shareable and survives refresh · column
visibility persisted per user per table · sticky header + optional sticky first column · row
selection with a floating bulk bar · keyboard row navigation · skeleton rows while loading ·
empty vs no-results distinguished · export button gated by the `export` permission ✅ ·
virtualisation above 200 rows.

To finish: URL state sync, column visibility persistence, virtualisation, bulk bar, export wiring.

### `FormBuilder` ➕ / `form-fields.tsx` ✅

`form-fields.tsx` already provides RHF-bound `TextField`, `SelectField`, `SwitchField`, etc.
`FormBuilder` adds schema-driven rendering for the places where fields are *data*: custom fields
(`custom_field_definitions` ✅), admission forms (`admission_forms` ✅), settings (registry-driven,
§05), and the report builder.

```ts
interface FieldDef {
  name: string;
  label: string;
  type: 'text'|'number'|'email'|'phone'|'currency'|'date'|'daterange'|'select'|'multiselect'
      | 'radio'|'checkbox'|'switch'|'textarea'|'richtext'|'file'|'image'|'signature'|'section';
  required?: boolean; placeholder?: string; help?: string;
  options?: { label: string; value: string }[] | { source: string };  // async option source
  colSpan?: 1 | 2; showIf?: { field: string; equals: unknown };
  validation?: { min?; max?; pattern?; message? };
}
interface FormBuilderProps {
  fields: FieldDef[];
  schema: z.ZodType;             // still the source of truth
  defaultValues?: Record<string, unknown>;
  onSubmit(values): Promise<ActionResult<unknown>>;
  layout?: 'single' | 'two-column';
  submitLabel?: string;
}
```

Handles: conditional visibility, cross-field validation, dirty guard, server `fieldErrors` ✅
mapped back onto inputs, pending state, and autosave-draft for long forms (admission).

### `RecordManager` ✅ (`components/shared/record-manager.tsx`)

The existing master-data CRUD shell (list + dialog form + delete confirm) paired with
`makeCrudActions` ✅ from `lib/actions/crud.ts`. This is why 20+ settings screens exist already.
Keep it; extend it with import/export and audit-drawer hooks.

## 8.2 Full inventory

| Component | State | Purpose / notes |
|---|---|---|
| `DataTable` | 🟡 | above |
| `DataTableColumnHeader` | ➕ | sort toggle, hide, pin |
| `DataTableViewOptions` | ➕ | column visibility, density |
| `DataTablePagination` | ➕ | page size 25/50/100, "N of M" |
| `FormBuilder` | ➕ | schema-driven forms |
| `FormFields` | ✅ | RHF-bound primitives |
| `RecordManager` | ✅ | master-data CRUD shell |
| `FilterPanel` | ➕ | composable filters (select, multiselect, date range, numeric range, boolean); emits a typed filter object; chips summarise active filters with individual clear; "Save this filter" → `saved_filters` (§12) |
| `SearchBar` | 🟡 | debounced (300 ms), `/` focus, recent searches, clear; `global-search.tsx` ✅ covers the ⌘K palette |
| `ActionMenu` | ➕ | row overflow; items declare `page`+`action` and are auto-hidden/disabled with a reason tooltip |
| `ConfirmDialog` | ✅ | title, description, confirm label, tone, async pending |
| `DeleteDialog` | ➕ | ConfirmDialog + typed-phrase requirement + dependency warning ("3 receipts reference this") |
| `AuditTimeline` | ➕ | vertical timeline over `audit_logs` ✅; field-level diffs, actor avatar, filters, "restore this version" (§10) |
| `EmptyState` | 🟡 | in `states.tsx` ✅; needs the illustration + primary-action variant |
| `LoadingState` | ✅ | skeletons matched to the target layout (never a spinner for a whole page) |
| `ErrorState` | ✅ | message, incident id, retry, "report a problem" |
| `PermissionGuard` | ➕ | `<PermissionGuard page="fees" action="edit" fallback="hide"\|"disable">` |
| `FeatureGuard` | ➕ | same for module toggles |
| `ExportButton` | ➕ | dropdown CSV/Excel/PDF/Print; gated by `export`/`print` ✅; queues a `report_run` for large sets and notifies on completion |
| `ImportWizard` | ➕ | 4 steps: upload → column mapping (auto-matched, remembered per entity) → validation preview (row-level errors, downloadable error file) → commit in batches with a progress bar and a rollback token |
| `ActivityCard` | ➕ | compact feed item: actor, verb, entity, relative time, link |
| `AnalyticsCard` / `KpiCard` | 🟡 | `stat-card.tsx` ✅; add delta chip, sparkline, period selector |
| `ChartCard` | ➕ | title, period selector, legend, export-as-image, empty/loading states |
| `FileUploader` | ➕ | dropzone + click, multi-file, type/size validation from settings ✅, image crop for photos, progress, retry, preview, remove; writes through `lib/files/upload.ts` (§13) |
| `FilePreview` | ➕ | inline preview for image/PDF/video; download for the rest; signed URLs only |
| `PageHeader` | ✅ | title, description, badge, actions |
| `Breadcrumb` | ➕ | route-derived, ≤ 4 levels with an ellipsis |
| `AppSidebar` | ✅ | permission-filtered ✅, collapsible, mobile sheet |
| `AppHeader` | ✅ | search, session/campus switchers, notifications ✅, profile menu |
| `NotificationBell` | ✅ | unread count, popover list, mark-read, realtime |
| `CommandPalette` | ✅ | ⌘K global search + actions |
| `StatusBadge` | ➕ | tone/label/icon from `STATUS_TONE` |
| `Timeline` | ➕ | generic vertical timeline (used by audit, admission pipeline, fee history) |
| `Kanban` | ➕ | dnd-kit board with column WIP counts; used by admission pipeline ✅ and tasks |
| `CalendarView` | ➕ | month/week/day + agenda; events from a common `CalendarEvent` shape |
| `Stepper` | ➕ | linear wizards (admission, import, provisioning) |
| `Tabs`/`SubNav` | ✅ | record detail navigation with URL sync |
| `DateRangePicker` | ➕ | presets (today, this week, this month, this term, this session) honouring tenant week start ✅ |
| `MultiSelect` | ➕ | tag input, async search, "select all matching" |
| `Combobox` | ➕ | async single select (student, staff, class pickers) |
| `CurrencyInput` | ➕ | tenant symbol ✅, thousand grouping, 2 decimals, paste-safe |
| `PhoneInput` | ➕ | country code default from locale ✅, E.164 normalisation |
| `OtpInput` | ➕ | 6 segments, paste-aware |
| `RichEditor` | ➕ | Tiptap; merge-field chips from `template_merge_fields` ✅; sanitised HTML on save |
| `SignaturePad` | ➕ | canvas → PNG, used by admission forms and letters |
| `AvatarGroup` | ➕ | overlapping avatars with overflow count |
| `CopyButton` | ➕ | copy + "Copied" feedback |
| `UnsavedChangesGuard` | ➕ | intercepts navigation on a dirty form |
| `BulkActionBar` | ➕ | floats on selection; actions permission-filtered |
| `QuotaMeter` | ➕ | usage bar with threshold colours (§02) |
| `PrintLayout` | ➕ | print-only wrapper: tenant header/footer ✅ branding, page numbers, `@page` rules |

## 8.3 Hooks

`useTableState` (URL-synced sort/filter/page/columns) · `usePermission(page, action)` ·
`useFeature(key)` · `useDebounce` · `useOptimisticAction` (wraps a server action with an
optimistic update + rollback + toast) · `useRealtimeList` (Supabase channel → cache patch) ·
`useUnsavedChanges` · `useMediaQuery` · `useLocalStorage` · `useCopyToClipboard` ·
`useConfirm` (imperative ConfirmDialog) · `useSettings` (client mirror) · `useSession` (read-only).

## 8.4 Component contract rules

| # | Rule |
|---|---|
| C1 | No component in `components/**` imports from `features/**`. |
| C2 | Every interactive component accepts `className` and forwards its ref. |
| C3 | Async components own their loading, empty, and error states — callers never re-implement them. |
| C4 | Permission-aware components take a `PageKey`, never a boolean the caller computed. |
| C5 | Any component rendering user text sanitises or escapes it; `dangerouslySetInnerHTML` only inside `RichTextView` with DOMPurify. |
| C6 | Money, dates and numbers render through `lib/format.ts` ✅ — never `toFixed`, never `toLocaleString` at a call site. |
| C7 | Every component has light, dark and compact-density coverage. |
| C8 | Client components are leaves where possible; server components fetch and compose. |

## 8.5 Acceptance criteria

- [ ] Every list screen in the product uses `DataTable` — a grep finds no bespoke `<table>` in `features/**`.
- [ ] Every destructive action routes through `DeleteDialog` with a dependency check.
- [ ] Every export button is permission-gated and produces the same columns the user sees.
- [ ] `ImportWizard` handles a 5,000-row file with per-row error reporting and no timeout.
- [ ] `FileUploader` enforces the tenant's MIME/size settings and the storage quota before upload.
- [ ] Zero raw hex colours and zero hardcoded currency symbols in `components/**`.
- [ ] A component gallery route renders every component in every documented state.

## 8.6 Future enhancements

Storybook (or a route-based gallery) with visual regression · a `useEntityPicker` family
generated from a table registry · inline-editable table cells · saved table views shared across
a role · offline-capable form drafts for the mobile app.

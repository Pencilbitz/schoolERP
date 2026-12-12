# 07 — Design System

## 7.1 Design principles

Edu Orbiq is used for six hours a day by a receptionist with 40 enquiries and by a principal
skimming numbers between meetings. The design targets **density with calm**:

1. **Information first, chrome last.** No decorative gradients, no oversized hero areas inside
   the app shell. Every pixel earns its place.
2. **One primary action per screen.** Everything else is secondary or lives in an overflow menu.
3. **Predictable geometry.** Same page header, same table shell, same form rhythm on all 60+
   screens. A user who learns Students has learned Fees.
4. **State is always visible.** Loading, empty, error and permission-denied are designed states,
   not afterthoughts.
5. **Keyboard is first-class.** ⌘K palette, `/` to search, `n` for new, Esc to close, Enter to
   submit, arrow navigation in tables.
6. **Accessible by construction.** WCAG 2.2 AA: 4.5:1 text contrast, 3:1 UI contrast, visible
   focus rings, 44px touch targets on mobile, no colour-only meaning.

## 7.2 Token architecture (Tailwind v4)

Tailwind v4's `@theme` directive holds the tokens; tenant branding overrides a *small subset* at
runtime via CSS variables injected by the theme provider. Tenants may change **hue, radius and
density** — never spacing scale, type scale or semantic colour roles, because those are what
keep the product coherent.

```css
/* src/app/globals.css */
@theme {
  /* ---- Brand ramp — overridden per tenant ---- */
  --color-primary-50 … --color-primary-950;
  --color-primary:     var(--color-primary-600);
  --color-primary-foreground: #fff;

  /* ---- Semantic surfaces (light) ---- */
  --color-background:  oklch(1 0 0);
  --color-foreground:  oklch(0.21 0.02 260);
  --color-card / --color-popover / --color-muted / --color-accent …
  --color-border:      oklch(0.92 0.01 260);
  --color-input / --color-ring

  /* ---- Status ---- */
  --color-success / --color-warning / --color-destructive / --color-info  (+ -foreground, -subtle)

  /* ---- Type ---- */
  --font-sans: "Inter Variable", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", ui-monospace;
  --font-numeric: "Inter Variable"; /* tabular-nums for money & counts */

  /* ---- Radius (tenant-overridable) ---- */
  --radius: 0.5rem;   /* -sm = calc(var(--radius) - 2px), -lg = +4px */

  /* ---- Elevation — 4 levels only ---- */
  --shadow-xs / --shadow-sm / --shadow-md / --shadow-lg

  /* ---- Motion ---- */
  --ease-out: cubic-bezier(0.16, 1, 0.3, 1);
  --duration-fast: 120ms; --duration-base: 200ms; --duration-slow: 320ms;

  /* ---- Density (tenant-overridable) ---- */
  --row-height: 44px;      /* compact: 36px */
  --control-height: 36px;  /* compact: 32px */
}
```

Dark mode is a `.dark` class flipping the semantic surface variables — the brand ramp is shared
and the mid-ramp step is chosen for AA on both surfaces. `next-themes` ✅ is already installed.

**Tenant injection.** `school_settings.theme` ✅ (`{primary, accent, radius, mode, density}`) is
read in the root layout and emitted as an inline `<style>:root{…}` block, so the very first paint
is already branded — no flash of vendor colours. The primary hue is expanded into a full
OKLCH ramp at build/inject time so contrast holds for any hue a school picks.

## 7.3 Typography

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `display` | 30/36 | 600 | empty-state headlines, auth |
| `h1` | 24/32 | 600 | page title |
| `h2` | 20/28 | 600 | card / section title |
| `h3` | 16/24 | 600 | sub-section, dialog title |
| `body` | 14/20 | 400 | default UI text |
| `body-sm` | 13/18 | 400 | table cells, secondary |
| `caption` | 12/16 | 400 | helper, timestamps |
| `overline` | 11/16 | 600, `tracking-wide`, uppercase | column groups, KPI labels |
| `numeric` | any | 500, `tabular-nums` | money, counts, IDs |

14px body (not 16px) is deliberate: ERP screens are tables, and 16px costs a column. Forms and
the parent portal use 15–16px. Line length capped at 72ch for prose blocks.

## 7.4 Colour semantics

| Role | Meaning in this product |
|---|---|
| primary | the single main action, active nav, selected state |
| success | paid, present, approved, active, verified |
| warning | pending, due soon, partial, low stock |
| destructive | overdue, absent, rejected, failed, delete |
| info | informational, draft, scheduled |
| muted | disabled, inactive, secondary text and surfaces |

Status is never colour alone: every badge carries a label, and icons accompany colour in charts
and calendars. A fixed `STATUS_TONE` map in `lib/status.ts` translates every domain status string
(`paid`, `partial`, `overdue`, `present`, `absent`, `converted`…) into a tone so the same status
never looks different on two screens.

## 7.5 Spacing, grid, layout

4px base scale (`1 = 4px`). Allowed steps: 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24.
Page gutter 24px (16px mobile) · card padding 20px · form field gap 16px · section gap 32px ·
inline control gap 8px · sidebar 264px expanded / 64px collapsed · header 56px ·
content max width 1440px with tables full-bleed.

Standard page skeleton (already the shape of `page-header.tsx` ✅):

```
Breadcrumb
PageHeader  ─ title · count badge · description · [secondary] [PRIMARY]
Toolbar     ─ search · filters · view options ······ export · import
Content     ─ DataTable | form | tabs | grid
Pagination
```

## 7.6 Motion

Framer Motion ✅, used sparingly and always interruptible:
dialog 200ms scale 0.96→1 + fade · drawer 240ms slide · popover/dropdown 120ms fade+2px lift ·
toast slide-in 200ms · row insert/remove 160ms height+fade · page transition **none** (RSC
navigations must feel instant) · skeleton shimmer 1.2s.
All wrapped by `prefers-reduced-motion: reduce` → duration 0, opacity only.

## 7.7 Primitive inventory

Present ✅ (27): accordion, alert-dialog, avatar, badge, button, card, checkbox, command,
dialog, dropdown-menu, form, input, label, popover, progress, radio-group, scroll-area, select,
separator, sheet, skeleton, sonner, switch, table, tabs, textarea, tooltip.

To add ➕ (13): `data-table` primitives (column header, pagination, view options), `calendar` +
`date-picker` + `date-range-picker`, `multi-select` (tag input with async search), `combobox`,
`slider`, `toggle-group`, `breadcrumb`, `pagination`, `resizable`, `hover-card`, `collapsible`,
`chart` (Recharts wrapper with tokenised colours), `rich-editor` (Tiptap: bold/italic/lists/
link/table/image/merge-fields), `file-upload` (dropzone + progress + preview), `kanban`
(dnd-kit board), `timeline`, `stepper`, `empty-state`, `stat`, `status-badge`, `avatar-group`,
`copy-button`, `password-input`, `phone-input`, `currency-input`, `otp-input`.

### Button
Variants `default | secondary | outline | ghost | destructive | link`; sizes `sm(32) | default(36) |
lg(40) | icon`. Every async button owns its pending state (`loading` prop disables + spinner).
Destructive buttons never sit adjacent to the primary action.

### Table
Sticky header, sticky first column on wide tables, zebra off / hover on, 44px rows,
`tabular-nums` for numeric columns, right-aligned numbers, per-column alignment, a fixed
"actions" column pinned right, row selection with a bulk-action bar that slides up from the
bottom, and an inline expand row for details.

### Forms
One column ≤ 640px, two columns above, `Label` above input, helper text below, error replaces
helper. Required marked with `*` and `aria-required`. Section headings group long forms. The
submit bar sticks to the bottom on forms taller than the viewport. `form-fields.tsx` ✅ already
provides the RHF-bound field set.

### Dialog vs Drawer vs Page
Dialog: ≤ 6 fields, one decision. Drawer (Sheet ✅): a record's details or a long filter set,
keeps context. Page: creation of a primary entity (student, staff, receipt) or anything with
tabs. Never nest a dialog in a dialog.

### Popup anatomy — the band
Every popup (Dialog, AlertDialog, Sheet) has the same three parts, and the primitives draw all
of them, so a call site writes content, not chrome:

```tsx
<DialogContent>
  <DialogHeader icon={Bus} tone="brand">            {/* coloured band: tile, title, subtitle, ✕ */}
    <DialogTitle>Assign Transport Service</DialogTitle>
    <DialogDescription>Pick the stops and the date.</DialogDescription>
  </DialogHeader>
  <form id="f" className="space-y-6">
    …fields…
    <DialogSection title="Route stops" description="In calling order." aside={<Badge>3</Badge>}>
      …                                                {/* small-caps group with a hairline above */}
    </DialogSection>
  </form>
  <DialogFooter>                                       {/* pinned bottom band, pill buttons */}
    <Button variant="outline">Cancel</Button>
    <Button type="submit" form="f">Save</Button>
  </DialogFooter>
</DialogContent>
```

- **Band** (`.dialog-band` in `globals.css`): a gradient built from the school's brand hue, so a
  tenant theme recolours it. It reaches the panel's edges, sticks while the body scrolls, and
  carries the ✕. Title ≥ 5.1:1, subtitle ≥ 4.7:1 in every tone, both themes.
- **Icon**: omit `icon` and the popup wears the icon of the menu row the reader came from
  (`ScreenDialogIcon` in the dashboard layout), so popups on Transport › Routes show the route
  glyph. Pass `icon` only when the popup's subject differs from the screen's (a Filter dialog,
  a receipt opened from a student). `icon={null}` drops the tile.
- **Tone** says what kind of popup it is — never decoration:

  | tone | use for | e.g. |
  | --- | --- | --- |
  | `brand` (default) | create, edit, assign, import, filters, details | Add New Route, Edit Staff |
  | `destructive` | removes, cancels or reverses something | Delete Route?, Cancel receipt, End service |
  | `warning` | blocked or needs attention before going on | Receipt blocked, Print with warnings |
  | `info` | read-only explainers and previews | What changed, How this is calculated |
  | `plain` | no band at all — see below | command palette, full-bleed previews |

  `ConfirmDialog` picks `destructive` itself from its `destructive` prop.
- **Subtitle**: one sentence on what the popup does or which record it is about. Long guidance
  goes in the body, not the band — `ConfirmDialog` puts its question text under the band for
  this reason.
- **Footer**: Cancel (outline) then the one committing action (default, or `destructive`). A
  secondary action such as "Clear all" goes on the left with `className="sm:mr-auto"`.

**Where it does not belong** (`tone="plain"` or no `DialogHeader`): the ⌘K command palette and
other pickers whose first row *is* the content; the app-launcher grid; full-screen document or
ID-card previews where the paper is the header; popovers, dropdowns and tooltips (not popups).

**Don't** paint a gradient by hand, put coloured text or a coloured icon inside a title (the
band overrides it), or put an outline `Badge` in the band — chips that describe the record
belong at the top of the body.

### Status badge
`<StatusBadge status="overdue" />` — tone, label and icon come from `STATUS_TONE`; no colour
literals at call sites.

## 7.8 Charts

Recharts wrapped in `components/charts/*` with a fixed categorical palette derived from the
brand ramp plus five accent hues chosen for colour-blind safety and for legibility in both
themes. Rules: no 3D, no dual axes, no pie beyond 5 slices, always a legend or direct labels,
always an empty and a loading state, tooltip values formatted through `lib/format.ts` ✅.
Types used: line (trend), bar/stacked bar (comparison), area (cumulative), donut (composition,
≤5), funnel (admissions), heatmap (attendance calendar), gauge (quota).

## 7.9 Iconography

Lucide only, re-exported through `components/icons.ts` ✅. 16px inline, 20px buttons, 24px empty
states. Icons are decorative unless they are the only content, in which case they carry an
`aria-label` and a tooltip. One icon per concept across the whole product (a fixed map in
`icons.ts`).

## 7.10 Content & voice

Sentence case everywhere except proper nouns. Buttons are verbs ("Save changes", not "Submit").
Errors state what happened and what to do next, never blame the user. Dates render per tenant
`date_format` ✅; relative time only under 7 days. Money always with the tenant symbol ✅ and
2 decimals. Indian numbering (lakh/crore) when `locale = en-IN`.

## 7.11 Accessibility checklist (per component)

Keyboard reachable and operable · visible focus ring (`--color-ring`, 2px offset) · correct role
and name · `aria-live` for async results · colour-independent meaning · 4.5:1 text / 3:1 UI
contrast in both themes · respects reduced motion · touch target ≥ 44px on coarse pointers ·
dialogs trap focus and restore it on close · tables use real `<th scope>`.

## 7.12 Deliverables & acceptance criteria

- [ ] `globals.css` declares the full token set; **zero** raw hex values outside it.
- [ ] Tenant theme injection paints branded on first byte, with no flash.
- [ ] Any brand hue produces an AA-passing ramp — verified by an automated contrast test over 12 sample hues in both themes.
- [ ] All 40 primitives exist, are documented, and have light/dark/compact snapshots.
- [ ] Every status string in the product resolves through `STATUS_TONE`.
- [ ] Reduced-motion users get no non-essential animation.
- [ ] Axe-core reports zero critical violations on the ten highest-traffic screens.
- [ ] A design QA page (`/settings/theme-preview`, dev-only) renders every primitive in every state.

## 7.13 Future enhancements

Figma library with variables mirroring `@theme` and Code Connect mappings · per-tenant custom
fonts · high-contrast theme · print stylesheet as a first-class theme · white-label mobile theme
export · component usage telemetry to find dead primitives.

# 01 — Design System

> Built on the stack already in the repo: Tailwind v4, shadcn/ui, Framer Motion, `next-themes`.
> This defines the tokens and rules those tools express — not a new library.

---

## 1.1 Colour

### Foundation

Semantic tokens only. No component references a raw hue; every one references a role, so dark mode
and tenant branding are one substitution rather than a hundred.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--background` | `oklch(1 0 0)` | `oklch(0.16 0.01 260)` | Page |
| `--surface` | `oklch(0.99 0.002 260)` | `oklch(0.20 0.012 260)` | Cards, panels |
| `--surface-raised` | `oklch(1 0 0)` | `oklch(0.24 0.014 260)` | Popovers, drawers, dialogs |
| `--surface-sunken` | `oklch(0.97 0.004 260)` | `oklch(0.13 0.01 260)` | Table headers, wells, code |
| `--border` | `oklch(0.92 0.004 260)` | `oklch(0.30 0.014 260)` | Hairlines |
| `--border-strong` | `oklch(0.85 0.006 260)` | `oklch(0.38 0.016 260)` | Inputs, dividers that must read |
| `--foreground` | `oklch(0.22 0.012 260)` | `oklch(0.96 0.004 260)` | Primary text |
| `--muted-foreground` | `oklch(0.50 0.014 260)` | `oklch(0.68 0.012 260)` | Secondary text, labels |
| `--faint-foreground` | `oklch(0.62 0.010 260)` | `oklch(0.55 0.010 260)` | Placeholders, disabled |
| `--primary` | `oklch(0.52 0.17 258)` | `oklch(0.66 0.16 258)` | Primary action, focus |
| `--primary-foreground` | `oklch(0.99 0 0)` | `oklch(0.14 0.01 260)` | On primary |
| `--ring` | `--primary` at 45% | same | Focus ring |

**OKLCH, not HSL.** Perceptual lightness means a stage palette of eleven hues can be generated at
matching visual weight — the failure of every ERP badge system is that `amber` reads as louder than
`indigo` at the same nominal lightness, so users infer a severity that was never intended.

### Stage palette

Eleven tokens, each with three ramps: `-bg` (badge fill), `-fg` (badge text), `-accent` (bar, dot,
column header). Contrast of `-fg` on `-bg` is ≥ 4.5:1 in both themes — verified, not assumed.

| Token | Meaning | Light bg / fg | Dark bg / fg |
|---|---|---|---|
| `stage-slate` | Not yet engaged | `oklch(0.95 0.006 260)` / `oklch(0.38 0.02 260)` | `oklch(0.26 0.012 260)` / `oklch(0.80 0.02 260)` |
| `stage-sky` | Engaged, uncommitted | `oklch(0.95 0.03 235)` / `oklch(0.40 0.12 235)` | `oklch(0.28 0.05 235)` / `oklch(0.84 0.09 235)` |
| `stage-amber` | Nurture, clock running | `oklch(0.95 0.05 85)` / `oklch(0.42 0.13 70)` | `oklch(0.30 0.06 80)` / `oklch(0.86 0.11 85)` |
| `stage-violet` | Gathering evidence | `oklch(0.95 0.035 300)` / `oklch(0.42 0.15 300)` | `oklch(0.28 0.055 300)` / `oklch(0.85 0.10 300)` |
| `stage-indigo` | Under our review | `oklch(0.95 0.03 275)` / `oklch(0.42 0.15 275)` | `oklch(0.28 0.05 275)` / `oklch(0.85 0.10 275)` |
| `stage-orange` | Waiting on capacity | `oklch(0.95 0.05 55)` / `oklch(0.44 0.15 45)` | `oklch(0.30 0.06 55)` / `oklch(0.86 0.12 60)` |
| `stage-cyan` | Awaiting our decision | `oklch(0.95 0.04 210)` / `oklch(0.40 0.11 215)` | `oklch(0.28 0.05 210)` / `oklch(0.85 0.09 210)` |
| `stage-emerald` | Onboarding | `oklch(0.95 0.04 160)` / `oklch(0.40 0.11 160)` | `oklch(0.28 0.05 160)` / `oklch(0.85 0.10 160)` |
| `stage-green` | Done | `oklch(0.94 0.06 145)` / `oklch(0.38 0.13 145)` | `oklch(0.28 0.07 145)` / `oklch(0.86 0.13 145)` |
| `stage-red` | Ended unfavourably | `oklch(0.95 0.045 25)` / `oklch(0.44 0.17 25)` | `oklch(0.29 0.06 25)` / `oklch(0.86 0.12 25)` |
| `stage-zinc` | Ended neutrally | `oklch(0.94 0.002 260)` / `oklch(0.44 0.008 260)` | `oklch(0.25 0.006 260)` / `oklch(0.75 0.008 260)` |

### Feedback

`success` green · `warning` amber · `danger` red · `info` blue — distinct from the stage palette on
purpose. `stage-red` means "this application was rejected", `danger` means "this action will destroy
something". Sharing one red conflates a business outcome with a system warning, and users stop
reading both.

### Tenant branding

A school supplies one brand colour. It is applied to: the sidebar active indicator, the primary
button, printed letterheads and the portal header. It is **not** applied to stage colours, feedback
colours or chart series — a school whose brand is red must not make every rejected badge invisible.
Contrast is checked on upload; a brand colour failing AA against white is auto-darkened for UI use
while the original is retained for print.

---

## 1.2 Typography

| Role | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `display` | 30/36 | 600 | -0.02em | Dashboard hero numbers |
| `h1` | 24/32 | 600 | -0.015em | Page title |
| `h2` | 19/28 | 600 | -0.01em | Card title, section |
| `h3` | 16/24 | 600 | — | Sub-section, drawer title |
| `body` | 14/21 | 400 | — | Default |
| `body-strong` | 14/21 | 500 | — | Emphasis in prose |
| `label` | 13/18 | 500 | — | Field labels, table headers |
| `caption` | 12/16 | 400 | — | Helper, timestamps, meta |
| `micro` | 11/14 | 500 | 0.02em | Badges, chips, counts |
| `numeric` | inherits | 500 | — | **`font-variant-numeric: tabular-nums`** |

**Two families.** UI: the system stack (`-apple-system, Segoe UI, Inter, …`) — fast, familiar, no
webfont on the critical path. Data: the same family with `tabular-nums` forced wherever numbers
column-align. Marks, fees, seat counts and ranks must not jitter as digits change.

**Indic support is not optional.** A tenant may run the interface in Hindi, Marathi, Tamil or
Bengali. The stack includes `Noto Sans Devanagari`, `Noto Sans Tamil`, `Noto Sans Bengali` as
fallbacks, and line-height is 1.6 rather than 1.5 for Indic scripts — otherwise matras clip. Type
scale steps down 1 px for scripts with taller glyphs.

---

## 1.3 Spacing, radius, elevation

4 px base. Only these steps: `1(4) 2(8) 3(12) 4(16) 5(20) 6(24) 8(32) 10(40) 12(48) 16(64)`.

| Radius | Value | Use |
|---|---|---|
| `sm` | 6 px | Badges, chips, tags |
| `md` | 8 px | Inputs, buttons, menu items |
| `lg` | 10 px | Cards, panels |
| `xl` | 14 px | Dialogs, drawers, sheets |
| `full` | 9999 px | Avatars, pills, toggles |

**Elevation is border-first, shadow-second.** In dark mode shadows are nearly invisible, so depth is
carried by `--surface-raised` plus `--border`. Shadows are a light-mode enhancement, never the only
signal.

| Level | Light | Dark |
|---|---|---|
| `flat` | border only | border only |
| `raised` | `0 1px 2px oklch(0 0 0/.06)` + border | `--surface-raised` + border |
| `overlay` | `0 8px 24px oklch(0 0 0/.10)` + border | `--surface-raised` + `--border-strong` |
| `modal` | `0 16px 48px oklch(0 0 0/.16)` + border | same + backdrop |

---

## 1.4 Density

| Mode | Row height | Cell padding | Font | Use |
|---|---|---|---|---|
| Comfortable | 48 px | 12/16 | 14 | Default |
| Compact | 36 px | 6/12 | 13 | Queues, marks entry, seat matrix |

Toggled per user, persisted, and **defaulted per screen**: verification, marks entry and the seat
matrix open Compact because they are volume screens; everything else opens Comfortable. A user's
explicit choice overrides the default and is remembered per screen.

---

## 1.5 Motion

| Token | Duration | Easing | Use |
|---|---:|---|---|
| `instant` | 0 | — | Density change, theme change |
| `fast` | 120 ms | `ease-out` | Hover, focus, checkbox |
| `base` | 180 ms | `cubic-bezier(.2,.8,.2,1)` | Dropdowns, popovers, tab change |
| `slow` | 240 ms | same | Drawers, sheets, dialogs |
| `stage` | 320 ms | `cubic-bezier(.34,1.2,.64,1)` | A card moving between pipeline columns |

**Rules.** Opacity plus ≤6 px translation; never scale text; never animate width or height where a
transform will do. Everything is wrapped so that `prefers-reduced-motion: reduce` collapses to a
40 ms opacity fade — including the pipeline card move, which becomes an instant reposition with a
brief highlight.

**`stage` is the only expressive duration in the system**, and it exists for one reason: when a card
moves from Verification to Seat allocation, the eye must follow it, because that is the moment the
user learns their action worked and where the record went.

---

## 1.6 Dark mode

Class-based (`next-themes`), three settings: Light · Dark · System. Persisted per user, applied
before first paint via an inline script so there is no flash.

Not a filter. Specific overrides:

- Surfaces get **lighter** with elevation, not darker. A dialog above a card above a page reads as
  three planes.
- Borders carry the depth that shadows carry in light mode (§1.3).
- Stage badges use their own dark ramps (§1.1) — the light `-bg` values are unusable on a dark page.
- Chart series shift to higher chroma; the light-mode palette goes muddy on dark.
- Document viewer keeps a **white page background regardless of theme**. A scanned birth certificate
  inverted is unreadable, and a verifier must see what the parent sent.
- Photographs and uploaded images are never filtered.

---

## 1.7 Iconography

Lucide, 1.5 px stroke, 16 px inline / 20 px buttons / 24 px empty states. The repo already
centralises these in `src/components/icons.ts`; admission adds to that file rather than importing
from `lucide-react` at call sites — the re-export is what keeps them serialisable across the
server/client boundary.

**Icons never appear alone in a primary action.** A trash can with no label is a support ticket. The
only unlabelled icons permitted are: overflow (`⋯`), close (`×`), sort, and the density toggle —
each with an `aria-label` and a tooltip.

---

## 1.8 Charts

No charting dependency. Small SVG components, because the module needs six chart types and a library
costs 40–120 KB plus a theming fight.

| Series | Light | Dark |
|---|---|---|
| 1 | `oklch(0.55 0.16 258)` | `oklch(0.70 0.15 258)` |
| 2 | `oklch(0.60 0.14 175)` | `oklch(0.74 0.13 175)` |
| 3 | `oklch(0.66 0.15 70)` | `oklch(0.78 0.14 75)` |
| 4 | `oklch(0.55 0.16 320)` | `oklch(0.72 0.15 320)` |
| 5 | `oklch(0.60 0.13 30)` | `oklch(0.75 0.13 30)` |
| 6 | `oklch(0.50 0.06 260)` | `oklch(0.66 0.06 260)` |

**Rules that make charts honest**: axes always start at zero for bar and area; every chart has a
table-view toggle and a CSV export; series are distinguishable by pattern as well as hue (dashes,
dot markers) for colour-blind readers; no chart uses more than six series before rolling into
"Other"; and every chart states its **period and scope** in a subtitle.

### Heat maps

Two, both requested in the brief and both earning their place:

**Enquiry heat map** — day-of-week × hour-of-day, showing when enquiries arrive. It answers a real
staffing question: a school discovering that 40% of walk-ins land between 4 and 6 pm on Saturday
staffs the front desk differently. Sequential single-hue ramp (`stage-sky` at 5 steps), never a
rainbow — rainbow ramps imply ordering that the data does not have and are hostile to colour-blind
readers.

**Seat fill heat map** — class × quota, showing fill percentage. Diverging ramp centred on the
target fill rate: under-filled reads cool, on-target neutral, over-committed warm. Every cell shows
its number as text; the colour is the scan layer, the number is the answer.

---

## 1.9 States

Every interactive element defines all eight. This is the table a component is reviewed against.

| State | Treatment |
|---|---|
| Default | Base tokens |
| Hover | Surface +4% lightness; 120 ms; **never** a layout shift |
| Focus-visible | 2 px `--ring` at 2 px offset. Never removed, never `outline: none` |
| Active | Surface −4%; no scale transform on controls that contain text |
| Selected | `--primary` at 8% fill + 2 px left accent bar |
| Disabled | 45% opacity, `cursor: not-allowed`, **and a tooltip saying why** |
| Loading | In-place spinner or skeleton; button width does not change |
| Error | `danger` border + message below, `aria-describedby` linked |

**Disabled without a reason is forbidden.** Every disabled control in this module carries a tooltip
or adjacent text explaining the blocker and, where possible, linking to the fix. This is the single
most common complaint about enterprise ERPs and it is entirely avoidable.

---

## 1.10 Responsive

| Breakpoint | Width | Layout |
|---|---|---|
| `xs` | < 480 | Single column, bottom tab bar, sheets not dialogs |
| `sm` | 480–767 | Single column, denser |
| `md` | 768–1023 | Two column, sidebar collapsed to icons |
| `lg` | 1024–1279 | Two column + collapsible rail |
| `xl` | 1280–1535 | Full: sidebar + content + rail |
| `2xl` | ≥ 1536 | Full, content capped at 1440 px and centred |

**Content caps at 1440 px.** On a 34-inch monitor a full-bleed table is a line-tracking exercise.

Touch targets ≥ 44 × 44 px below `md`. Hover-only affordances have a tap equivalent everywhere —
every hover-revealed row action is also in the row's overflow menu.

---

## 1.11 Print

Admission is a module people print: hall tickets, offer letters, admission letters, ID cards, seat
matrices for a board meeting, merit lists for a notice board.

A print stylesheet is a first-class deliverable, not an afterthought:

- Chrome, sidebar, filters and actions are hidden; the content region expands to full width.
- Backgrounds drop to white; stage colours become outlined badges with text.
- Tables repeat their header on every page and never break a row across pages.
- Every printed page carries: school name and logo, report title, **the filters that were applied**,
  the generating user, the timestamp, and `Page n of m`.
- Charts print as their table view unless the user opts into the graphic.

That filter line is the difference between a printout that is evidence and one that is a picture of
some numbers.

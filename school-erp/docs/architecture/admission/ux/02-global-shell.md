# 02 — Global Shell

The chrome every admission screen renders inside. Specified once here; §03–§05 assume it.

---

## 2.1 Anatomy

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ ▣ Edu Orbiq   Admission › Applications › APP-0142                              │ 52px
│               ┌──────────────────────┐  2026-27 ▾  Main Campus ▾  ⌘K  🔔3 ◐ ⚙ ◉│
│               │ Search or press ⌘K   │                                          │
├──────┬─────────────────────────────────────────────────────────────────────────┤
│      │                                                                          │
│ Side │                          Content                                         │
│ bar  │                                                                          │
│ 240  │                                                                          │
│      │                                                                          │
└──────┴─────────────────────────────────────────────────────────────────────────┘
```

**One bar, not two.** Many enterprise ERPs stack a product bar over a module bar over a breadcrumb
bar and lose 140 px before any content. Breadcrumb, search, switches and utilities share one 52 px
row. On an admission officer's 13-inch laptop that is four extra table rows visible at all times.

---

## 2.2 Top bar

| Region | Contents |
|---|---|
| Left | Logo (→ dashboard) · sidebar toggle · **breadcrumb** |
| Centre | Global search field (≥ `lg`); an icon that opens the palette below `lg` |
| Right | Academic year · Campus · `⌘K` hint · Notifications · Theme · Settings · Profile |

**Breadcrumb**, per `03-navigation.md` §3.4: `Admission › Applications › APP-0142 · Aarav Sharma ›
Documents`. The record segment carries a name, not a uuid. Segments collapse to `…` below `lg`,
expanding on tap. The trail preserves the route in, so Back from an application opened from the
verification queue returns to that queue with its filters intact.

---

## 2.3 Sidebar

240 px expanded, 56 px collapsed (icons + tooltips), remembered per user. Hierarchy is in
`03-navigation.md` §3.2.

- **Permission-resolved.** A link the user cannot open is not rendered — never greyed.
- **Four badges only**: Follow-ups due, Verification queue, Pending approval, Failed steps. Each is
  a queue someone is expected to empty. A badge on every row trains people to ignore all of them.
- Active item: 2 px left accent in the tenant brand colour plus a tinted surface.
- Sections expand on click, not hover, and stay expanded.
- Below `md` the sidebar becomes a bottom tab bar: **Worklist · Pipeline · Search · More**.
- The sidebar footer holds a persistent **Quick create** button (§2.8).

---

## 2.4 Global search

Two surfaces, one index.

**The field** (top bar, `⌘K` or `/` to focus) — typeahead, results grouped and ranked:

```
┌──────────────────────────────────────────────────────┐
│ 9876                                                 │
├──────────────────────────────────────────────────────┤
│ APPLICATIONS                                         │
│  Aarav Sharma        APP-0142 · Grade I · ● Verif.   │
│  Diya Patel          APP-0187 · LKG    · ● Follow-up │
│ LEADS                                                │
│  Rohan Mehta         +91 98765 43210 · 2d ago        │
│ STUDENTS                                             │
│  Ananya Sharma       ADM-2024-0891 · Grade IV        │
├──────────────────────────────────────────────────────┤
│ ↵ open   ⌘↵ new tab   → actions        See all 14 ▸  │
└──────────────────────────────────────────────────────┘
```

Searches name, phone, email, parent name, enquiry no, application no and admission no in one query
(the repo already has `global_search()` and a trigram index). **Phone search is normalised** — typing
`9876` matches `+91 98765 43210`, because staff read numbers off a diary, not off the screen.

**Recent** shows before typing: last five records visited, per user. In practice this is the most
used feature of any search box in an ERP, and almost none implement it.

---

## 2.5 Command palette

`⌘K` from anywhere. Search *plus* commands — the difference between a lookup and a control surface.

```
> move to verification
┌──────────────────────────────────────────────────────┐
│ ACTIONS ON APP-0142                                  │
│  ▸ Move to Verification            requires 2 docs ⚠ │
│  ▸ Move to Waiting list                              │
│  ▸ Withdraw application               reason needed  │
│ GO TO                                                │
│  ▸ Verification queue                           ⌘⇧V  │
│  ▸ Seat matrix                                   ⌘3  │
│ CREATE                                               │
│  ▸ New enquiry                                   ⌘N  │
└──────────────────────────────────────────────────────┘
```

**Context-aware**: with a record open, its available transitions appear first — and blocked ones
appear too, with the blocker, rather than being hidden. A user who searches for an action and finds
nothing assumes the feature is missing; one who finds it disabled with a reason learns the system.

Groups: Actions on this record · Go to · Create · Search results · Settings · Help.

---

## 2.6 Notification centre

Bell with an unread count; a 420 px sheet on click.

- Tabs: **All · Mentions · Assignments · System**.
- Grouped by day, newest first; unread carry a left accent.
- Each row: icon, one-sentence summary, record link, relative time, and — where the notification is
  actionable — an inline action (`Approve` / `View` / `Retry`).
- Actions: mark read, mark all read, mute a record, notification settings.
- **Realtime** for approvals, assignments, seat releases and failed saga steps; polled every 60 s
  otherwise.
- Empty: *"You're all caught up."* with a check glyph — good-news-empty, not a blank.

**Notifications are events; tasks are work.** A notification says a thing happened. The dashboard
worklist says a thing needs doing. A leave request produces one notification and stays in the
worklist until decided; conflating them produces two lists of the same items and users abandon both.

---

## 2.7 Academic year and campus switches

Both live in the top bar, both are **always visible**, both persist per user, and both appear in the
URL when they differ from the default.

**Academic year** — the module's most dangerous ambient state. A school runs 2025-26 (current) and
2026-27 (admitting) simultaneously, and a record created against the wrong one is discovered weeks
later.

```
2026-27 ▾
┌────────────────────────────────────┐
│ ● 2026-27   Admissions open        │
│   2025-26   Current session        │
│   2024-25   Archived  (read-only)  │
└────────────────────────────────────┘
```

Switching to a non-admitting year shows a persistent amber strip under the top bar:
*"Viewing 2025-26. Admissions are open for 2026-27."* with a one-click return. Archived years
additionally make every create/edit control disabled with the reason.

**Campus** — for multi-campus tenants only; hidden entirely for single-campus schools rather than
shown with one option. Options: All campuses · each campus. Seat matrices, funnels and worklists
scope to the selection, and the scope is **labelled on every tile** so two people comparing screens
understand why their numbers differ.

---

## 2.8 Quick create

A `+` button in the sidebar footer and `⌘⇧N` anywhere.

```
┌───────────────────────────────┐
│ New enquiry              ⌘N   │
│ New application          ⌘⇧A  │
│ ─────────────────────────────  │
│ Log a call                    │
│ Book a campus visit           │
│ Schedule an interview         │
│ Record a payment              │
│ ─────────────────────────────  │
│ Import leads                  │
└───────────────────────────────┘
```

Each opens a **drawer**, not a page — creation never loses the user's place. Filtered by permission,
ordered by that role's actual frequency (a counsellor sees "Log a call" second; accounts sees
"Record a payment" second).

---

## 2.9 Profile menu and theme

Profile: avatar, name, role, campus · My profile · My worklist · Notification settings · Density ·
Language · Keyboard shortcuts (`?`) · Help · Sign out.

Theme: a three-state control (Light / Dark / System) in the top bar. Applied before first paint via
an inline script — no flash. `Cmd+Shift+L` toggles.

---

## 2.10 Language

Tenant default plus per-user override. Shipping: English, Hindi, Marathi, Tamil, Bengali, Gujarati,
Kannada, Telugu.

What actually changes: UI strings, date and number formatting, currency grouping (Indian lakh/crore),
**stage and status labels** (tenant-authored, so translations are per-tenant), notification templates,
and printed documents.

What does not: data entered by users, admission numbers, and — deliberately — the *keys* behind
stage labels, so a report written in English still runs for a tenant using Tamil.

Layout accommodations: Indic scripts need ~15% more horizontal space; buttons and labels are sized in
`ch` not `px`, and truncation is tested at 130% string length. No RTL language is in scope; the
layout uses logical properties (`margin-inline-start`) anyway so adding Urdu later is a config change.

---

## 2.11 Responsive shell

| | `< md` | `md–lg` | `≥ xl` |
|---|---|---|---|
| Sidebar | Bottom tab bar (4) | Icon rail, expands on tap | Full 240 px |
| Breadcrumb | Current segment only, tap to expand | Collapsed with `…` | Full |
| Search | Icon → full-screen palette | Icon → palette | Inline field |
| Year / campus | Inside `More` | Icon + label | Full label |
| Notifications | Full-screen sheet | Sheet | Sheet |
| Quick create | FAB, bottom-right | Sidebar footer | Sidebar footer |

---

## 2.12 Shell states

**Loading.** The shell renders instantly from cached user, tenant and permission data; the content
region streams. The shell never shows a skeleton — a page whose navigation flickers on every route
change feels broken even when it is fast.

**Offline.** A persistent amber strip: *"Offline — changes are saved on this device and will sync."*
Navigation to already-visited routes works from cache; unvisited routes show an offline empty state
with a retry. Queued mutations show a count in the strip.

**Error.** A caught render error replaces the content region only; the shell survives, so the user
can navigate away rather than reloading. The boundary reports with the route key so the failure is
attributable.

**Permission changed mid-session.** IAM `permission_version` mismatch triggers a silent refresh; if
the user's navigation shrinks, a toast says *"Your access changed."* Sidebar items disappear rather
than erroring on click.

---

## 2.13 Shell keyboard map

| Key | Action |
|---|---|
| `⌘K` | Command palette |
| `/` | Focus search |
| `⌘N` | New enquiry |
| `⌘⇧N` | Quick create menu |
| `⌘⇧A` | New application |
| `⌘1…⌘5` | Dashboard · Pipeline · Applications · Seats · Reports |
| `⌘\` | Toggle sidebar |
| `⌘⇧L` | Toggle theme |
| `g` then `d/p/a/s/r` | Go to (vim-style, for power users) |
| `?` | Shortcut reference |
| `Esc` | Close top-most overlay |

Every shortcut is listed in the `?` sheet, grouped by context, and none conflicts with a browser or
screen-reader default (notably: no `⌘W`, no `⌘T`, no single-letter shortcuts while a text input has
focus).

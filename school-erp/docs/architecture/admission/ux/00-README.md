# Admission — Premium UI/UX Design

**Scope:** the complete Admission module interface. No backend, no schema, no data access.

> **Relationship to the architecture set.** `docs/architecture/admission/` §03–§07 already specify
> navigation, the dashboard, the screen inventory (100 screens), seven flagship layouts and the
> 12-step wizard. This set does not restate them. It adds what those documents deliberately left
> out: the **design system**, the **global shell**, the **15-point specification for every screen**,
> the **component inventory with all states**, and the **interaction patterns** (keyboard, undo,
> offline, drag-and-drop, motion).
>
> Where the two disagree, this set wins on presentation and the architecture set wins on behaviour.

---

## 0.1 What "premium" means here

The brief asks for something better than Salesforce, Oracle, SAP, Dynamics, HubSpot, PowerSchool,
Teachmint and MyClassBoard. Those products fail in two distinct ways, and beating them means
avoiding both:

**The enterprise failure** (Oracle, SAP, Dynamics, PowerSchool): every field is present, nothing is
prioritised. Twenty tabs, forty buttons, no default. The system is complete and unusable. Staff
build spreadsheets alongside it.

**The CRM failure** (Salesforce, HubSpot): beautiful, fast, and modelled on a sales funnel that is
not an admission funnel. Configurable in ways that matter to a sales ops team and not to a school.
Excellent until you need an entrance test, a quota and an age rule.

So "premium" is not gradients and glassmorphism. It is four properties, each of which is testable:

| Property | Test |
|---|---|
| **Decidable** | Every screen answers one question, and it is legible in under 3 seconds without scrolling |
| **One obvious action** | At any moment there is exactly one primary action, derived from state, never a row of equal buttons |
| **Fast under repetition** | The tenth document, the two-hundredth mark, the fortieth call — the screen is designed for the tenth interaction, not the first |
| **Never lies** | A number is labelled with its scope and period; a blocked control says why; a stale value shows its age |

Everything below is in service of those four.

---

## 0.2 Design principles

**P-1 The verb comes first.** Screens are named for what you do, and the largest element on any
screen is the thing you act on — not the thing you read. The dashboard's biggest tile is a worklist.

**P-2 State is visible, not discoverable.** Stage, owner, blocker, time-in-stage and SLA live in the
header of every record. You never open a tab to find out you are stuck.

**P-3 Progressive disclosure, not progressive hiding.** Detail is one click deeper, never behind a
setting or a hover. If something matters at a glance it is on the surface; if it does not, it is on
a tab with a URL.

**P-4 Density is a user choice.** A counsellor with 12 leads and a data-entry clerk with 400 rows
need different row heights. Comfortable and Compact, remembered per user.

**P-5 Colour is redundant.** Every state is carried by a shape or a word as well as a hue. This is
WCAG 2.2 AA, and it is also how a printed pipeline board stays readable.

**P-6 Motion explains, it does not decorate.** 150–250 ms, opacity plus ≤6 px translation, used only
to show where something came from or went. Everything respects `prefers-reduced-motion`.

**P-7 Nothing is lost.** Autosave, drafts, undo, offline queueing, per-row saves. A form that
discards work on a dropped connection is not enterprise software.

**P-8 The empty state does the teaching.** No tooltips-on-first-run tours. An empty screen says what
this is for and offers the one action that fills it.

**P-9 Mobile is a different design, not a narrower one.** Where the desktop interaction has no
honest small-screen equivalent, the small screen gets a different interaction — a list instead of a
board, one candidate per screen instead of a grid.

**P-10 It works in a browser at 360 px on 3G, in both themes, with a keyboard.** Non-negotiable, on
every screen, because a parent applying from a phone on a school Wi-Fi is the highest-stakes user in
the module.

---

## 0.3 Document index

| # | Document | Covers |
|---|---|---|
| 01 | `01-design-system.md` | Tokens, colour, typography, spacing, elevation, motion, dark mode, density, iconography, charts |
| 02 | `02-global-shell.md` | Top nav, sidebar, breadcrumb, global search, command palette, notifications, profile, quick create, session/campus/language switches, theme |
| 03 | `03-screens-core.md` | 15-point specs: Dashboard · Enquiry list · New enquiry · Application form · Application details |
| 04 | `04-screens-process.md` | 15-point specs: Document verification · Counselling · Interview · Seat matrix · Approval · Payment · Student preview |
| 05 | `05-screens-admin.md` | 15-point specs: Reports · Settings (11 screens) · Import · Portal |
| 06 | `06-components.md` | Every component, every state |
| 07 | `07-interaction-patterns.md` | Minimum clicks, keyboard, undo/redo, bulk, quick edit, context menu, drag-drop, offline, a11y, skeletons |

---

## 0.4 The 15-point template

Every screen in §03–§05 is specified against the brief's fifteen points, in order. Where a point is
genuinely not applicable it says so and why, rather than being padded.

```
1. Purpose            One sentence. The question this screen answers.
2. User Journey       Who arrives, from where, having done what, to do what.
3. Navigation         Route, entry points, exits, breadcrumb, back behaviour.
4. Layout             The regions, at desktop width, with a wireframe.
5. Components         Which components, in which configuration.
6. User Actions       Primary, secondary, bulk, contextual — with click counts.
7. Validation         What is checked, when, and what the message says.
8. Success States     What confirms the action, and what happens next.
9. Error States       Every failure the user can cause or encounter.
10. Empty States      First-use, filtered-to-nothing, and good-news-empty.
11. Loading States    Skeleton shape, streaming order, optimistic behaviour.
12. Mobile Design     < 768 px. Often a different interaction, not a narrower one.
13. Tablet Design     768–1279 px.
14. Accessibility     Keyboard map, focus order, announcements, contrast notes.
15. Future            What was deliberately left out, and when it comes back.
```

---

## 0.5 Coverage

| Group | Screens | Where |
|---|---:|---|
| Dashboard, enquiry, application | 5 | `03-screens-core.md` |
| Verification, counselling, interview, seats, approval, payment, preview | 7 | `04-screens-process.md` |
| Reports, settings, import, portal | 15 | `05-screens-admin.md` |
| **Fully specified at 15 points** | **27** | |
| Remaining routes from the 100-screen inventory | 73 | Variants of the above (tabs, filtered lists, modals) — covered by the patterns in §06 and §07 |

The 27 are the ones with distinct interaction models. Specifying `/admission/applications?source=online`
separately from `/admission/applications` would be ceremony, not design: it is the same screen with a
filter chip, and the pattern that governs it is stated once.

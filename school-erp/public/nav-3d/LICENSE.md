# Module glyphs

The PNGs beside this file are the rendered 3D objects used in the navigation.
They are mapped to their modules in
`src/components/layout/nav-icon.tsx` (`NAV_GLYPH_3D`), keyed by href.

## Where they came from

The original eighteen icons were commissioned for this project and generated as a single 3×6 contact sheet, then
cut into the files beside this one by
`scripts/icons/slice-nav-sheet.py`. They are ours; no third-party licence
applies.

Calendar, Leave, Help Desk, Messages, Documents, Conduct, Exam Timetable and
Forms were generated individually for the project as transparent 3D renders.

The sheet is generated against a flat magenta field (`#FF00FF` as asked for,
`(249, 3, 247)` as delivered), with no cards behind the objects and no plate
under them. Every part of that is load-bearing, and each clause was paid for by
a sheet that had to be thrown away:

- **A backing colour the artwork does not contain.** One sheet put these objects
  on a blue field, and the navy inside them — gowns, mortarboards — measured
  within 28 of the navy behind them in RGB. Another used pale mint, and the
  white paper and shirts sat 19 away from it. No key separates colours that
  close; every attempt either kept a fog or ate the gown.
- **No plate under the object.** The mint sheet drew each icon on a pale
  elliptical podium — the same colour as its ground, and therefore unkeyable
  while being genuinely part of the artwork. It left a halo behind every glyph
  that was invisible on a light chip and obvious on a dark one.
- **No cards.** Rounded cards a shade off the page ground give the cutter a
  second ground to model per icon, for nothing the menu uses.

Insist on all three for any sheet that replaces these.

To recut, or to regenerate the set:

```
python3 scripts/icons/slice-nav-sheet.py <sheet.png> --layout all18 --chroma 251,3,235
```

The layout name matters as much as the file — a grid of objects carries no clue
which module each one belongs to, so `LAYOUTS` in that script is where the
reading order is written down. Get it wrong and the run still succeeds, quietly
handing Payroll the library books.

| File | Subject |
| --- | --- |
| `dashboard.png` | Analytics screen with bar chart and gauge |
| `admission.png` | Clipboard with a profile, pen and green tick |
| `students.png` | Graduating student in a navy gown with books |
| `staff.png` | Staff member with an ID badge |
| `payroll.png` | Wallet of banknotes with a calculator |
| `attendance.png` | Wall calendar with green ticks and a clock |
| `health.png` | First aid kit with a red cross and stethoscope |
| `exams.png` | Marked paper with a gold A+ rosette |
| `fees.png` | Rupee receipt with a credit card and coins |
| `communication.png` | Megaphone with an envelope and speech bubble |
| `front-office.png` | Reception desk with a headset attendant and bell |
| `library.png` | Stack of books with one open |
| `transport.png` | Yellow school bus |
| `purchases.png` | Shopping trolley with a purchase order |
| `chat.png` | Two overlapping speech bubbles |
| `inventory.png` | Cartons with a barcode scanner and checklist |
| `transactions.png` | Bank building with exchange arrows |
| `settings.png` | Gear with a wrench |

Subjects are chosen to be distinguishable FROM EACH OTHER at 22px, which is a
stricter test than being individually apt. Three of them are money and three
are goods, so the separation is carried by the object rather than the theme:
Fees is a receipt, Payroll a wallet, Transactions a bank; Purchases is a
trolley, Inventory a carton and scanner.

## Why they are 128px, and palettised

128px is 3x the largest box any menu shape draws them in. They are checked in
rather than fetched at build time so a build does not depend on anything being
reachable.

Each is quantised to a 256-colour palette, which takes the set from roughly
480KB to 148KB. That is worth doing here specifically: the menu is the first
thing painted on every page and these load eagerly, so their bytes land before
anything on screen is usable. A 3D render at 128px holds far fewer distinct
colours than 24-bit gives it room for — the measured mean channel error is
about 4/255, invisible at this size, and would not be at the size they were
rendered.

## How they are used

Each render sits inside its module's hue chip (`NAV_HUE` / `.nav-chip` in
`globals.css`), not on a neutral tile — the chip carries the colour and themes
itself, which is what lets a raster object with baked-in colours survive a dark
mode at all.

## Adding a nineteenth module

Drop a 128px PNG here and add the href to `NAV_GLYPH_3D`. A module with no
entry is not broken — `NavIcon` falls back to its Lucide stroke in the same
chip, which is also what every page *inside* a module still uses.

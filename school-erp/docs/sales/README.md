# Sales desk decks

Two decks, 16:9, each as an editable PowerPoint and a fixed PDF. Which one you
open depends on what the school already has.

| Deck | Take it to | Slides |
| --- | --- | --- |
| `SchoolRadar-Sales-Deck` | A school running on registers, spreadsheets and WhatsApp. Argues the platform. | 25 |
| `SchoolRadar-Deck-Existing-ERP` | A school already on another ERP. Argues the **service**, because they already agree a system helps. | 22 |

Use the `.pptx` to present and edit — every slide is native shapes and text, so a
figure can be retyped and a slide dropped without touching an image. Use the
`.pdf` to email or print.

## House rules baked into the copy

- **Never call SchoolRadar "software." It is a platform.** Where a sentence is
  about the incumbent or the category, it says "system" — so the word never
  attaches to us either way. A guard is below.
- The contact address is **info@schoolradar.in** throughout.
- The mascot appears on the cover, the app slide and the closing slide.

## Deck 1 — new schools (25 slides)

Cover · the problem · what SchoolRadar is · in numbers · the School Overview ·
the 16-module menu · a nine-slide module tour (Admission, Students, Attendance,
Fee Counter, Fees overview, Examinations, Transport, SMS & Notices, Library) ·
Payroll and Front Desk · the parent portal · the app · parent app screens ·
staff app screens · your data · getting started · why schools choose us ·
commercials · next step.

## Deck 2 — schools already on an ERP (22 slides)

Follows the desk's existing twelve-reason pitch. Cover ("Already using an ERP?
You can expect more.") · Meet EduOrbiq · the platform · sixteen modules · the
real question · **twelve reasons**, each shaped the same — a frustration they
will recognise, what it costs them, and what we do instead · report cards start
to finish · switching without disruption · the difference · let us show, not
just tell · close.

The twelve: dedicated support, clear communication, field support, proactive
service, usage reviews, switchover help, **report card design**, website care,
branded mobile app, school reputation, admissions visibility, one partner.

Every slide carries a visual. Where a real screen proves the claim it is a
screenshot — Help Desk for the named support contact, the School Overview for
usage reviews, Bulk upload for the switchover, School profile for identity,
Admission Desk for enquiries. Where the claim is about service (field visits,
proactive visits, website care, one partner) there is no honest screen, so the
mascot carries those slides instead.

Reason 07 is the one with teeth — it names the folder every school recognises
("Grade 1 RC", "Grade 1 RC Final", "Grade 1 RC Final Final") and answers it with
the block designer screenshot, where blocks are dragged onto a live card. The
slide after it walks the whole four-step flow: design → say who uses it → build
→ release to families.

**The service promises on this deck are the sales desk's to make, not the
repo's** — included visits, free website maintenance, a branded app at no extra
fee, optional paid marketing. They are carried over from
`Final Demo - Existing.pptx` with their qualifiers intact ("within the agreed
website service scope", "subject to the agreed app scope", "₹50K+ is an
indicative comparison"). Keep the qualifiers if you edit the claims.

## Where the screenshots came from

Captured from the running app against the **DEMOSCH01** tenant ("Demo School 1"),
which carries two academic years of data — 357 students, 49 staff, ₹2.62 Cr
collected, three bus routes, a 274-book library. Every figure on a screenshot is
one the app computed; none were edited in.

Phone screens are the Play Store captures in `mobile/store/screenshots/raw`, the
app banner is `mobile/store/graphics/feature-graphic-1024x500.png`, and the
mascot is `public/brand/mascot-robot-graduate.png` — the transparent one. The
jade mascot beside it has a baked-in dark background and leaves a visible
rectangle on a slide.

One edit was made to a capture: the Admission Desk's online-form address was
rewritten from `http://localhost:3105/...` to `https://www.schoolradar.in/...`,
because the dev host is an artefact of where it was captured.

## Claims that need re-checking if the product moves

- **550+ working screens** — `find src/app -name page.tsx | wc -l` reads 564.
- **16 modules** — the tiles are the `MODULES` list in
  `src/app/(marketing)/page.tsx`, which tracks `PRIMARY_NAV`.
- **No empty-state screenshots.** `/chat` on DEMOSCH01 reads "No conversations
  yet", so it was pulled back out of reason 02. Check any new capture actually
  has records in it before it goes on a slide.
- **Commercials** (deck 1, slide 24) describes
  `0588_a_school_is_onboarded_before_it_is_billed.sql`: `rate_per_student`,
  `minimum_students`, a monthly / half-yearly / yearly `billing_cycle`, and an
  invoice of `max(active, minimum) × rate`. **No price is printed** — the rate is
  per deal, and the slide says so.

## Rebuilding

`source/` holds everything both decks were generated from. The words live once —
`deck.py` for new schools, `deck_switch.py` for the ERP switchers — and each is
rendered twice, so one edit lands in both that deck's PDF and its PowerPoint.

```bash
python3 -m venv venv && ./venv/bin/pip install python-pptx Pillow

# 1. dress the raw captures (browser chrome, phone bodies, drop shadows)
./venv/bin/python source/frame.py <shots-dir> <repo-root> source/img

# 2. the HTML, then Chrome prints it. The last argument picks the deck.
./venv/bin/python source/build_html.py source/deck.html logo.png glyphs mark.png deck
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless \
  --no-pdf-header-footer --virtual-time-budget=25000 \
  --print-to-pdf=SchoolRadar-Sales-Deck.pdf "file://$PWD/source/deck.html"

# 3. the PowerPoint — same last argument
./venv/bin/python source/build_pptx.py source/img glyphs mark.png \
  SchoolRadar-Sales-Deck.pptx deck
```

Swap `deck` for `deck_switch` to build the existing-ERP pair.

Each slide is 1280 × 720 design px, which is 13.333in × 7.5in — PowerPoint's own
16:9 page — so both renderers lay out against one grid and the files stay the
same deck.

To review a single slide while editing, open `source/deck.html#s7` in a browser:
a `:target` rule shows that slide alone, on screen only, and printing still emits
every page.

### Checking the wording rule

```bash
./venv/bin/python -c "
import pymupdf
for f in ('SchoolRadar-Sales-Deck.pdf', 'SchoolRadar-Deck-Existing-ERP.pdf'):
    t = '\n'.join(p.get_text() for p in pymupdf.open(f)).lower()
    print(f, 'software:', 'software' in t, '| old email:', 'eduorbiqtech' in t)"
```

Both must print `software: False` and `old email: False`.

### Fonts

The PDF is set in **Avenir Next**, embedded, so it travels. The PowerPoint is
set in **Calibri**, so it renders natively wherever Office is installed rather
than being substituted on the school's laptop. That is the only deliberate
difference between the two files.

## Re-capturing a screenshot

With the dev server up (`npx next dev -p 3105`):

```bash
node .claude/skills/run-school-erp/driver.mjs --shots <shots-dir> <<'EOF'
login admin DEMOSCH01
viewport 1440x900
goto /fees
wait main 180000
sleep 4000
eval document.querySelectorAll('nextjs-portal').forEach(e=>e.remove())
shotview s10-fees-overview
EOF
```

The `eval` line removes Next's dev indicator, which otherwise sits in the
bottom-left corner of every capture. The `sleep` is not padding — dashboard
tiles animate in, and a shot taken too early is a blank band. The report card
designer lives at `/settings/report-card/<id>/design`; its thumbnails and card
preview paint late, so give that one 10 seconds.

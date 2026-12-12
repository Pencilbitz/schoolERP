# Marketing

## Launch poster

`SchoolRadar-Launch-Poster` — A3 portrait (297 × 420 mm), one page, three files:

| File | Use it for |
| --- | --- |
| `.pdf` | The printer. Exactly A3, no margins, type embedded — hand it over as is. |
| `.png` | WhatsApp, Instagram, a slide. 3594 × 5082 px (~307 dpi), so it also prints. |
| `.html` | The page itself, self-contained. Open it in any browser to check a change. |

### The same poster, for a feed

| File | Size | Where |
| --- | --- | --- |
| `SchoolRadar-Launch-Poster-instagram.png` | 1080 × 1350 (4:5) | Instagram feed, LinkedIn portrait |
| `SchoolRadar-Launch-Poster-story.png` | 1080 × 1920 (9:16) | Instagram and WhatsApp stories |

```sh
node docs/marketing/source/build_poster_social.mjs
```

**Neither is a scaled A3.** The print poster is 1:1.41 and read from two metres;
a feed post is read from a hand, so the type is far larger relative to the page
and the layout is measured per format in `FORMATS` at the top of the build
script. That is also why the sixteen modules lose their labels in the 4:5 — at
feed size a 20px label is unreadable, and the icons carry it on their own. The
9:16 is tall enough to keep the labelled grid, so it does.

There is no overflow warning in any of this: the foot band simply draws over
whatever ran long. After changing a size, open the PNG and check the last block
above the band is still whole.

Rebuild all three after editing `source/poster.html`:

```sh
node docs/marketing/source/build_poster.mjs
```

Everything the page needs is inlined by the build, so nothing it produces
reaches out to the network: the Outfit webfont (fetched once, cached in
`source/outfit.cache.css`), a QR of `www.schoolradar.in` drawn fresh, and every
image behind a `{{img:<repo path>[:<width px>]}}` token —

| Token path | What it is |
| --- | --- |
| `public/brand/schoolradar-mark.png` | The mark in the header lockup |
| `public/brand/mascot-robot-graduate.png` | The robot in the foot band |
| `public/nav-3d/*.png` | One icon per module, the same set the app's nav uses |
| `docs/sales/source/img/win-*.png`, `ph-*.png` | Captures the sales deck already dressed — browser chrome, phone bodies, drop shadows |

Give a token a width (`:620`) and the build resamples before inlining. Do that
for anything printed small: the mascot is a 1004px drawing shown 35mm wide, and
inlining it whole put 2.8MB into the page for nothing.

**The screenshots are the deck's, not fresh captures.** To change which screens
appear, pick another `win-`/`ph-` file from `docs/sales/source/img` — or shoot a
new one and dress it with `docs/sales/source/frame.py`, which is what gives
those files their title bar, handset body and shadow. A raw screenshot dropped
in straight will look flat beside the others.

### What the poster says, and why

- The headline is the deck's cover claim, shortened to two lines.
- The three chips are the deck's cover chips, word for word.
- The sixteen modules are the deck's module menu, in its order, each with the
  icon the app's own navigation gives it.
- Three screens carry the proof: the School Overview, the staff app and the
  parent app. The caption says "real screens, not mock-ups" because they are —
  keep that true if you swap one.
- **Never "software" — SchoolRadar is a platform.** The same house rule as the
  sales decks, and the reason the headline reads "One platform."
- Contact is `info@schoolradar.in`, matching every other piece of collateral.

The QR points at the site, not at a form. It is verified at build time only in
the sense that it is drawn from that one URL constant — if the launch wants a
tracked link or a WhatsApp deep link, change `SITE` in the build script.

### Printing

A3 is the default because it holds the module list at a readable size on a
notice board. The same PDF scales to fit A4 for handouts, but the smallest type
on it — the tagline and the two eyebrow lines, set at 3.1 mm (≈9 pt) — comes
down to about 6 pt, which reads in the hand and not on a wall.

## Social set

`social/` — fourteen cards, each rendered twice:

| File | Size | Where |
| --- | --- | --- |
| `<nn>-<key>-instagram.png` | 1080 × 1350 (4:5) | Instagram feed. Also fine for a LinkedIn portrait post. |
| `<nn>-<key>-linkedin.png` | 1200 × 1200 (1:1) | LinkedIn feed. Also serves an Instagram square. |

The square is **not a crop of the portrait** — both are laid out at 1080 CSS px
wide and differ in height and a few sizes, so nothing falls off the short one.
The square renders at 1.111× to land on 1200px.

`social/CAPTIONS.md` carries a LinkedIn and an Instagram caption for every card,
plus a four-week posting order.

Rebuild after editing `source/posts.mjs` (the words) or `source/build_social.mjs`
(the layout):

```sh
node docs/marketing/source/build_social.mjs
```

### The words come from the deck

Every headline and every point is lifted from `docs/sales/source/deck.py` and
cut to one line — the deck is where the copy is argued over, and a post that
claims something the deck does not is a promise nobody agreed to. Change the
deck first, then bring it across.

The one shape not in the set is a 9:16 story. Add a third entry to `FORMATS` in
the build script if you want one; the layouts are written against a height
variable, not against 1350.


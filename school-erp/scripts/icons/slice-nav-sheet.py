#!/usr/bin/env python3
"""
Cut a module-icon contact sheet into the transparent PNGs the menu wears.

`public/nav-3d/*.png` wants each rendered object ALONE, on transparency, because
the menu draws it inside a hue-washed chip that supplies its own ground (see
`nav-icon.tsx`). A generated contact sheet gives you neither of those things: the
objects come laid out in a grid, on a ground, often with captions under them.

The sheets that turn up differ in ways that change the cutting, so the file is
asked rather than told:

  CUT-OUT — a real alpha channel, objects the only opaque thing. Alpha is the
    mask and there is nothing to key. Rare, and worth testing for rather than
    assuming: a "background removed" export frequently still has a fully painted
    ground under a mostly-opaque alpha, which is why the test is whether alpha
    actually CORRELATES with the objects, not merely whether it exists.

  PAINTED — objects on a ground, which is every other sheet. Luminance finds the
    objects, then the ground is keyed out per-pixel against a model of itself.

Keying against a MODEL rather than a constant is the part that earns its
complexity. These grounds are gradients — a blue that is nearly black in one
corner and lit in another — so a single background colour is wrong nearly
everywhere, and a luminance threshold eats an object's own dark blue while
keeping the ground's bright patch. The model is built by averaging only the
pixels the mask rejected into a coarse grid, so the objects cannot pollute the
estimate of what sits behind them, and every pixel is then judged on its
distance from the ground AT ITS OWN POSITION.

Colour alone is still not enough, and the failure is quiet enough to ship by
accident. An object rendered ON a blue ground tends to CONTAIN that blue — the
navy of a gown, a mortarboard, the podium each object stands on — so those
pixels are near the ground by any colour metric and come out half-transparent.
On a dark chip that is invisible, because what shows through is also dark; on a
pale one the same glyph turns into a ghost of itself. So reachability decides,
not colour: ground is flooded from the sheet's edge inward and only what the
flood REACHES is cleared. Navy enclosed by an object is unreachable, and stays.

Usage:
  python3 scripts/icons/slice-nav-sheet.py <sheet.png> [--out DIR] [--size 128]
      [--threshold 120]   luminance above which a pixel is object, not ground
      [--key 55,110]      distance-from-ground ramp: clear below, opaque above
      [--rows 5,5,3]      expected cards per row, as a sanity check
      [--debug]           write box + cut-out previews to /tmp
"""
import argparse, math, pathlib, statistics, sys
from PIL import Image, ImageDraw, ImageFilter

# Reading order on a sheet. These are the module hrefs the files become, so the
# sheet-to-module mapping is stated once, here, and never re-derived. A layout
# is chosen rather than inferred, because a grid of objects carries no clue
# about which module each one is FOR — get the layout wrong and the run still
# succeeds, silently handing Payroll the library books.
LAYOUTS = {
    # The 13-icon sheet: five, five, then three centred.
    "sheet13": [
        ["admission", "students", "staff", "fees", "attendance"],
        ["exams", "settings", "communication", "chat", "front-office"],
        ["library", "payroll", "inventory"],
    ],
    # All eighteen modules, three rows of six, in `NAV_GLYPH_3D` order.
    "all18": [
        ["dashboard", "admission", "students", "staff", "payroll", "attendance"],
        ["health", "exams", "fees", "communication", "front-office", "library"],
        ["transport", "purchases", "chat", "inventory", "transactions", "settings"],
    ],
}


def bands(flags, min_run):
    """Contiguous runs of True, as (start, end) pairs."""
    out, start = [], None
    for i, on in enumerate(flags):
        if on and start is None:
            start = i
        elif not on and start is not None:
            if i - start >= min_run:
                out.append((start, i))
            start = None
    if start is not None and len(flags) - start >= min_run:
        out.append((start, len(flags)))
    return out


def split_widest(spans, weight, want):
    """Force a row apart when two of its objects touch.

    A generated grid is regular but its contents are not, and a prop that
    overhangs — a speech bubble reaching toward the next podium — fuses two
    objects into one band that no threshold separates, because they are
    genuinely connected. Rather than fail the run, the widest band is cut at
    the column carrying the least ink inside it, ignoring the outer third of
    its width so the cut lands in the pinch BETWEEN two objects rather than
    shaving the edge off one.

    It is a fallback and stays one: it runs only when a row came up short, and
    the result is still checked against the expected shape afterwards.
    """
    spans = list(spans)
    while len(spans) < want:
        i = max(range(len(spans)), key=lambda k: spans[k][1] - spans[k][0])
        x0, x1 = spans[i]
        pad = (x1 - x0) // 3
        if x1 - x0 - 2 * pad < 2:
            break
        cut = min(range(x0 + pad, x1 - pad), key=lambda x: weight[x])
        spans[i : i + 1] = [(x0, cut), (cut, x1)]
    return sorted(spans)


def find_cards(mask, w, h, want=None):
    """Group the object mask into rows, then into cards within each row.

    Rows first, then columns WITHIN a row, because a short final row may be
    centred — scanning columns down the whole sheet would smear its objects
    onto the ones above them.
    """
    out = []
    rows = bands([sum(r) > w * 0.02 for r in mask], int(h * 0.06))
    for i, (y0, y1) in enumerate(rows):
        weight = [sum(mask[y][x] for y in range(y0, y1)) for x in range(w)]
        spans = bands([c > 0 for c in weight], int(w * 0.03))
        if want and i < len(want) and len(spans) < want[i]:
            spans = split_widest(spans, weight, want[i])
        out.append([(x0, y0, x1, y1) for (x0, x1) in spans])
    return out


def object_mask(img, threshold):
    """Bright pixels are objects; a painted sheet lights its subjects."""
    g = img.convert("L").load()
    w, h = img.size
    return [[g[x, y] > threshold for x in range(w)] for y in range(h)]


def chroma_mask(img, colour, tol):
    """Anything that is not the backing colour is object.

    The mask a flat backdrop deserves: no luminance guess, no gradient model,
    and — unlike either — no way for a dark object to be mistaken for a dark
    ground. This is why asking for a keying colour beats any amount of
    cleverness applied to a sheet that was not generated for cutting.
    """
    px = img.load()
    w, h = img.size
    return [[math.dist(px[x, y], colour) > tol for x in range(w)] for y in range(h)]


def ground_model(img, mask, cells=(48, 32), blur=12):
    """A smooth picture of what sits BEHIND the objects.

    Only mask-rejected pixels are averaged, so an object cannot contribute to
    the estimate of its own backdrop. A cell that saw too few of them — one
    sitting square under a large object — borrows its nearest neighbour that
    did, which is safe precisely because the thing being modelled is smooth.
    """
    w, h = img.size
    px = img.load()
    gw, gh = cells
    cw, ch = w / gw, h / gh
    seen = {}
    for gy in range(gh):
        for gx in range(gw):
            acc, n = [0, 0, 0], 0
            for y in range(int(gy * ch), int((gy + 1) * ch), 3):
                for x in range(int(gx * cw), int((gx + 1) * cw), 3):
                    if not mask[y][x]:
                        p = px[x, y]
                        acc[0] += p[0]; acc[1] += p[1]; acc[2] += p[2]; n += 1
            if n > 8:
                seen[(gx, gy)] = tuple(c // n for c in acc)
    if not seen:
        sys.exit("the whole sheet reads as object; --threshold is too low")
    grid = Image.new("RGB", cells)
    gp = grid.load()
    for gy in range(gh):
        for gx in range(gw):
            gp[gx, gy] = seen.get((gx, gy)) or seen[
                min(seen, key=lambda c: (c[0] - gx) ** 2 + (c[1] - gy) ** 2)
            ]
    return grid.resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(blur))


def unspill(img, colour):
    """Take the backdrop's colour back out of the edge pixels.

    A soft edge over a keyed backdrop is a BLEND of object and backdrop, so
    clearing its alpha is only half the job: the colour left behind still has
    the backdrop mixed into it, and magenta mixed into a white rim is a pink
    rim that shows the moment the glyph lands on a pale chip.

    The tempting fix — unpremultiply each pixel against the known backdrop — is
    wrong here, and wrong in the direction that does damage. It needs the true
    blend fraction, and what is on hand is a distance RAMP, which is only a
    proxy for it. Where the ramp reads low the division overshoots, and
    measured on a white blob over magenta it overshot hardest exactly where the
    pixels are most visible: a mean red-green imbalance of 117 at alpha 192-223,
    worse than the fringe it was sent to remove.

    So the backdrop's hue is SUBTRACTED rather than divided out. Whatever the
    backdrop has too much of — for magenta, red and blue against green — is
    pulled back no further than the channels it was competing with. It is a
    clamp, so it cannot overshoot however far the ramp is from the truth, and
    it runs only where alpha is partial, which leaves every interior pixel of a
    legitimately pink object untouched.
    """
    px = img.load()
    w, h = img.size
    hi_ch = [i for i in range(3) if colour[i] >= max(colour) - 40]
    lo_ch = [i for i in range(3) if i not in hi_ch]
    if not lo_ch:  # a white or grey backdrop has no hue to subtract
        return img
    for y in range(h):
        for x in range(w):
            p = px[x, y]
            if not 0 < p[3] < 255:
                continue
            spill = min(p[i] for i in hi_ch) - max(p[j] for j in lo_ch)
            if spill > 0:
                c = list(p)
                for i in hi_ch:
                    c[i] = max(0, c[i] - spill)
                px[x, y] = tuple(c)
    return img


def key(img, ground, lo, hi, enclose=True):
    """Alpha from distance-to-ground, ramped, and optionally gated on reach.

    The ramp comes first — a hard cut leaves a jagged rim on objects lit this
    softly, and a painted sheet's glow has to fade rather than end.

    `enclose` then decides what to do about cleared pixels the crop's edge
    cannot reach, and the right answer depends entirely on how trustworthy the
    key was. On a PAINTED sheet the key is not trustworthy: an object's own
    navy can read as ground, so anything the flood cannot reach is presumed
    object and restored, which is what keeps a gown from being eaten.

    On a CHROMA sheet the reverse holds. Nothing in the artwork is the backing
    colour, so a cleared pixel is background wherever it sits — and an enclosed
    one is a HOLE that the backdrop is legitimately showing through: the gaps in
    a wire trolley basket, the eye of a looped handle. Restoring those fills the
    hole with opaque magenta, which is worse than the fringe the gate was ever
    protecting against. So a chroma key passes `enclose=False` and lets holes be
    holes.
    """
    w, h = img.size
    px, gp = img.load(), ground.load()
    span = max(hi - lo, 1)
    raw = [[0] * w for _ in range(h)]
    for y in range(h):
        for x in range(w):
            d = math.dist(px[x, y], gp[x, y])
            raw[y][x] = 0 if d <= lo else 255 if d >= hi else int((d - lo) * 255 / span)

    if not enclose:
        out = img.convert("RGBA")
        out.putalpha(Image.frombytes(
            "L", (w, h), bytes(v for r in raw for v in r)
        ).filter(ImageFilter.GaussianBlur(0.6)))
        return out

    # Flood the ground in from the edge. Anything under `hi` conducts, so the
    # flood travels through the soft glow as well as the flat ground and stops
    # at the object's own body.
    seen = [[False] * w for _ in range(h)]
    stack = [(x, y) for x in range(w) for y in (0, h - 1)]
    stack += [(x, y) for y in range(h) for x in (0, w - 1)]
    stack = [(x, y) for (x, y) in stack if raw[y][x] < 255]
    for (x, y) in stack:
        seen[y][x] = True
    while stack:
        x, y = stack.pop()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and raw[ny][nx] < 255:
                seen[ny][nx] = True
                stack.append((nx, ny))

    alpha = Image.new("L", (w, h))
    apx = alpha.load()
    for y in range(h):
        for x in range(w):
            apx[x, y] = raw[y][x] if seen[y][x] else 255
    out = img.convert("RGBA")
    out.putalpha(alpha.filter(ImageFilter.GaussianBlur(0.6)))
    return out


def tile(img, box, sheet, size, radius=0.22):
    """Keep the ground and ship the object as a finished tile.

    For sheets where the subject and its backdrop are the same colours — a navy
    gown on a navy field — no key exists, because the separation the key would
    need is not in the picture. Rather than erode the artwork chasing one, the
    ground is kept and the crop is squared off around the object's centre and
    rounded, so the glyph arrives as its own tile instead of as a shape that
    expects a chip behind it.
    """
    x0, y0, x1, y1 = box
    cx, cy, side = (x0 + x1) // 2, (y0 + y1) // 2, max(x1 - x0, y1 - y0)
    # Clamp to the sheet, keeping the square square rather than letting an edge
    # crop it into a rectangle.
    side = min(side, sheet.width, sheet.height)
    cx = min(max(cx, side // 2), sheet.width - side // 2)
    cy = min(max(cy, side // 2), sheet.height - side // 2)
    out = sheet.crop((cx - side // 2, cy - side // 2, cx + side // 2, cy + side // 2))
    out = out.convert("RGBA").resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, size * 4 - 1, size * 4 - 1), int(size * 4 * radius), fill=255)
    out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out


def square(img, size):
    """Trim to content and centre in a square, so every glyph draws at one scale."""
    img = img.crop(img.getbbox() or (0, 0, *img.size))
    img.thumbnail((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(img, ((size - img.width) // 2, (size - img.height) // 2))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sheet")
    ap.add_argument("--out", default="public/nav-3d")
    ap.add_argument("--size", type=int, default=128)
    ap.add_argument("--colors", type=int, default=256,
                    help="palette size; 0 keeps 24-bit colour")
    ap.add_argument("--threshold", type=int, default=120)
    ap.add_argument("--layout", choices=sorted(LAYOUTS), default="sheet13")
    ap.add_argument("--cards", action="store_true",
                    help="objects sit on rounded cards a shade off the page ground: find "
                         "the cards against the page, then key each against its own ground")
    ap.add_argument("--card-tol", type=int, default=22,
                    help="--cards only: distance from the page ground that counts as card")
    ap.add_argument("--chroma", default=None,
                    help="backing colour to key, as R,G,B (e.g. 255,0,255). Given this, "
                         "the gradient model and luminance guess are both skipped.")
    ap.add_argument("--key", default="55,110")
    ap.add_argument("--rows", default=None,
                    help="expected cards per row; defaults to the layout's own shape")
    ap.add_argument("--mode", choices=("key", "tile"), default="key",
                    help="key: lift each object onto transparency. "
                         "tile: keep the sheet's own ground as a rounded tile, for "
                         "artwork whose ground shares colours with its subject")
    ap.add_argument("--debug", action="store_true")
    a = ap.parse_args()

    lo, hi = (int(v) for v in a.key.split(","))
    order = LAYOUTS[a.layout]
    want = [int(v) for v in a.rows.split(",")] if a.rows else [len(r) for r in order]
    chroma = tuple(int(v) for v in a.chroma.split(",")) if a.chroma else None
    raw = Image.open(a.sheet)

    # Is this genuinely cut out, or merely carrying an alpha channel? A real
    # cut-out has its transparency where the ground is; a painted sheet exported
    # with ragged alpha does not. Compare the two masks before trusting alpha.
    cut = False
    if raw.mode in ("RGBA", "LA") and raw.getchannel("A").getextrema()[0] < 250:
        opaque = sum(1 for v in raw.getchannel("A").getdata() if v >= 40)
        cut = opaque < raw.width * raw.height * 0.45
    sheet = raw.convert("RGBA") if cut else raw.convert("RGB")

    if cut:
        ap_ = sheet.getchannel("A").load()
        mask = [[ap_[x, y] >= 40 for x in range(sheet.width)] for y in range(sheet.height)]
    elif chroma:
        mask = chroma_mask(sheet, chroma, lo)
    elif a.cards:
        # The page ground, read from the corners it is guaranteed to occupy.
        px = sheet.load()
        w_, h_ = sheet.size
        page = tuple(statistics.median(v) for v in zip(
            *(px[x, y] for x, y in ((2, 2), (w_ - 3, 2), (2, h_ - 3), (w_ - 3, h_ - 3)))))
        print(f"  page ground {tuple(int(v) for v in page)}")
        mask = chroma_mask(sheet, page, a.card_tol)
    else:
        mask = object_mask(sheet, a.threshold)

    rows = find_cards(mask, sheet.width, sheet.height, want)
    kind = "cut-out" if cut else f"chroma {chroma}" if chroma else "painted"
    print(f"sheet {sheet.width}x{sheet.height} ({kind}, {a.layout}) "
          f"-> rows {[len(r) for r in rows]} (want {want})")
    if [len(r) for r in rows] != want:
        sys.exit("detection disagrees with the expected layout; re-run with --debug "
                 "and adjust --threshold")

    if cut or a.mode == "tile" or a.cards:
        # --cards keys each card against its OWN ground, sampled per crop below:
        # the cards differ from the page and from each other by a few units, and
        # a single model across the sheet would spend that margin it cannot
        # spare on a ground this close to the artwork.
        ground = None
    elif chroma:
        # A flat backdrop is its own model, and a constant one cannot drift.
        ground = Image.new("RGB", sheet.size, chroma)
    else:
        ground = ground_model(sheet, mask)

    if a.debug:
        prev = sheet.convert("RGB").copy()
        d = ImageDraw.Draw(prev)
        for row in rows:
            for box in row:
                d.rectangle(box, outline=(255, 0, 255), width=3)
        prev.save("/tmp/nav-sheet-boxes.png")
        print("  boxes -> /tmp/nav-sheet-boxes.png")

    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    for row, names in zip(rows, order):
        for box, name in zip(row, names):
            if a.mode == "tile":
                glyph = tile(None, box, sheet, a.size)
            else:
                crop = sheet.crop(box)
                if cut:
                    glyph = square(crop, a.size)
                elif a.cards:
                    # The card's own ground, from the ring of pixels just inside
                    # its edge — those are card, never object, on every card here.
                    cw, chh = crop.size
                    cp = crop.load()
                    ring = [cp[x, y] for x in range(cw) for y in (1, 2, chh - 3, chh - 2)]
                    ring += [cp[x, y] for y in range(chh) for x in (1, 2, cw - 3, cw - 2)]
                    local = tuple(int(statistics.median(v)) for v in zip(*ring))
                    flat = Image.new("RGB", crop.size, local)
                    glyph = square(key(crop, flat, lo, hi, enclose=True), a.size)
                else:
                    lifted = key(crop, ground.crop(box), lo, hi, enclose=not chroma)
                    glyph = square(unspill(lifted, chroma) if chroma else lifted, a.size)
            solid = sum(1 for v in glyph.getchannel("A").getdata() if v > 200)
            if a.colors:
                # These are the first images on the first paint of every page, so
                # the menu pays for them before anything else is usable. A 3D
                # render at 128px holds far fewer distinct colours than 24-bit
                # gives it room for: palettising drops each file to roughly a
                # quarter with a mean channel error near 4/255, which is invisible
                # here and would not be at the size these were rendered.
                glyph = glyph.quantize(colors=a.colors, method=Image.FASTOCTREE)
            glyph.save(out / f"{name}.png", optimize=True)
            kb = (out / f"{name}.png").stat().st_size / 1024
            print(f"  {name:<14} {box}  fill={solid / (a.size ** 2):5.1%}  {kb:5.1f}KB")


if __name__ == "__main__":
    main()

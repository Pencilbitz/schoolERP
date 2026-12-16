#!/usr/bin/env python3
"""Play Console graphics: the 512 icon and the 1024x500 feature graphic.

Both are flattened to RGB on purpose — Play shows the icon on its own white and
dark surfaces, and an alpha hole there reads as a hole rather than as a shape.

Both are drawn the way the website draws itself: the icon is the logo on white
(`school-erp/public/icon-512.png`), the banner the sign-in page's navy with its
two waves (`school-erp/src/app/(signin)/login/signin.module.css`).
"""
import math
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

APP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # school-erp-app/
OUT = f"{APP}/store/graphics"
F = f"{os.path.dirname(os.path.abspath(__file__))}/fonts"  # Outfit, the app's own face
LOGO = f"{APP}/assets/brand/logo.png"

NAVY = (12, 53, 88)        # #0c3558
SKY = (64, 162, 227)       # #40a2e3
WHITE = (255, 255, 255)

reg = lambda s: ImageFont.truetype(f"{F}/Outfit-1.ttf", s)
med = lambda s: ImageFont.truetype(f"{F}/Outfit-2.ttf", s)
bold = lambda s: ImageFont.truetype(f"{F}/Outfit-4.ttf", s)


def logo():
    m = Image.open(LOGO).convert("RGBA")
    return m.crop(m.getbbox())


def icon(size=512):
    """The website's icon: the logo across 80% of a white square. Play applies
    its own rounding, so none is baked in."""
    bg = Image.new("RGB", (size, size), WHITE)
    m = logo()
    w = round(size * 0.8)
    m = m.resize((w, round(m.height * w / m.width)), Image.LANCZOS)
    bg.paste(m, ((size - m.width) // 2, (size - m.height) // 2), m)
    bg.save(f"{OUT}/icon-512.png", "PNG", optimize=True)
    return f"{OUT}/icon-512.png"


def _lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def navy_ground(w, h, wave_h):
    """linear-gradient(160deg, #115087, navy 50%, #06233d), a sky glow, and the
    sign-in page's two waves along the bottom."""
    top, bottom = (17, 80, 135), (6, 35, 61)
    bg = Image.new("RGB", (w, h))
    px = bg.load()
    dx, dy = math.sin(math.radians(160)), -math.cos(math.radians(160))
    span = abs(dx) * w + abs(dy) * h
    for y in range(h):
        for x in range(w):
            t = ((x - w / 2) * dx + (y - h / 2) * dy) / span + 0.5
            px[x, y] = _lerp(top, NAVY, t * 2) if t < 0.5 else _lerp(NAVY, bottom, (t - 0.5) * 2)
    glow = Image.new("L", (w, h), 0)
    ImageDraw.Draw(glow).ellipse([w * 0.08, h * 0.25, w * 0.68, h * 0.99], fill=60)
    bg = Image.composite(Image.new("RGB", (w, h), SKY), bg, glow.filter(ImageFilter.GaussianBlur(h * 0.2)))

    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x0, ww, y0 = -w * 0.05, w * 1.1, h - wave_h

    def curve(p0, c1, c2, p1, n=60):
        pts = []
        for i in range(n + 1):
            t = i / n
            pts.append(tuple(
                (1 - t) ** 3 * p0[k] + 3 * (1 - t) ** 2 * t * c1[k] + 3 * (1 - t) * t ** 2 * c2[k] + t ** 3 * p1[k]
                for k in range(2)))
        return pts

    def crest(y_start, a, b, y_end):
        pts = curve((0, y_start), (300, a[1]), (610, a[3]), (910, a[4]))
        pts += curve((910, a[4]), (1210, b[1]), (1520, b[3]), (1821, y_end))[1:]
        return [(x0 + x * ww / 1821, y0 + y * wave_h / 290) for x, y in pts]

    back = crest(90, (300, 10, 610, 10, 90), (1210, 170, 1520, 170), 90)
    front = crest(180, (300, 260, 610, 240, 170), (1210, 100, 1520, 100), 180)
    for top_edge, fill in ((back, (15, 69, 114, 255)), (front, (10, 48, 80, 255))):
        d.polygon(top_edge + [(x0 + ww, h), (x0, h)], fill=fill)
        d.line(top_edge, fill=SKY + (255,), width=2)
    return Image.alpha_composite(bg.convert("RGBA"), layer).convert("RGB")


def feature():
    W, H = 1024, 500
    bg = navy_ground(W, H, 150)

    # The mark on a white tile, as the launcher icon shows it.
    tile, pad = 176, 20
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([72, 112, 72 + tile, 112 + tile], 46, fill=(0, 0, 0, 120))
    bg = Image.alpha_composite(bg.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(18))).convert("RGB")
    ImageDraw.Draw(bg).rounded_rectangle([72, 100, 72 + tile, 100 + tile], 46, fill=WHITE)
    m = logo()
    mw = tile - pad * 2
    m = m.resize((mw, round(m.height * mw / m.width)), Image.LANCZOS)
    bg.paste(m, (72 + pad, 100 + (tile - m.height) // 2), m)

    d = ImageDraw.Draw(bg)
    x = 290
    d.text((x, 104), "School ", font=bold(92), fill=WHITE)
    d.text((x + d.textlength("School ", font=bold(92)), 104), "ERP", font=bold(92), fill=SKY)

    # The slogan under "Welcome to School ERP" on the website's sign-in page,
    # and under the name on the app's splash (`lib/brand.dart` kBrandSlogan).
    slogan = "A smarter way to manage your school activities."
    size = 34
    while d.textlength(slogan, font=med(size)) > W - x - 40:
        size -= 1
    d.text((x + 4, 222), slogan, font=med(size), fill=WHITE)
    d.text((x + 4, 274), "Fees · attendance · results · bus · messages", font=reg(27),
           fill=(200, 222, 240))

    pill = "FOR PARENTS AND STAFF"
    pw = d.textlength(pill, font=med(21)) + 44
    d.rounded_rectangle([x + 4, 328, x + 4 + pw, 374], 23, fill=(10, 48, 80), outline=SKY, width=2)
    d.text((x + 26, 337), pill, font=med(21), fill=WHITE)

    bg.save(f"{OUT}/feature-graphic-1024x500.png", "PNG", optimize=True)
    return f"{OUT}/feature-graphic-1024x500.png"


if __name__ == "__main__":
    print(icon())
    print(feature())

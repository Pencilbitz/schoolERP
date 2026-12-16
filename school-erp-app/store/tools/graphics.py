#!/usr/bin/env python3
"""Play Console graphics: the 512 icon and the 1024x500 feature graphic.

Both are flattened to RGB on purpose — Play shows the icon on its own white and
dark surfaces, and an alpha hole there reads as a hole rather than as a shape.
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

APP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # school-erp-app/
OUT = f"{APP}/store/graphics"
F = f"{__file__.rsplit('/', 1)[0]}/fonts"  # Outfit, the product's own face
MARK = f"{APP}/assets/brand/mark.png"
SHOT = f"{APP}/store/screenshots/raw/03-parent-home.png"

semi = lambda s: ImageFont.truetype(f"{F}/Outfit-3.ttf", s)
bold = lambda s: ImageFont.truetype(f"{F}/Outfit-4.ttf", s)
reg = lambda s: ImageFont.truetype(f"{F}/Outfit-1.ttf", s)
med = lambda s: ImageFont.truetype(f"{F}/Outfit-2.ttf", s)


def emerald_ground(w, h, cx, cy, arcs=True):
    bg = Image.new("RGB", (w, h), (4, 18, 13))
    d = ImageDraw.Draw(bg)
    for y in range(h):
        t = y / h
        d.line([(0, y), (w, y)], fill=(int(4 + 7 * t), int(18 + 24 * t), int(13 + 18 * t)))
    glow = Image.new("RGB", (w, h), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = max(w, h) * 0.55
    gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(18, 96, 65))
    bg = Image.blend(bg, glow.filter(ImageFilter.GaussianBlur(int(max(w, h) * 0.12))), 0.6)
    if arcs:
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        ad = ImageDraw.Draw(layer)
        for rr, a in ((w * 0.30, 34), (w * 0.44, 26), (w * 0.60, 19), (w * 0.78, 13)):
            ad.arc([cx - rr, cy - rr, cx + rr, cy + rr], 0, 360, fill=(126, 226, 180, a), width=3)
        bg = Image.alpha_composite(bg.convert("RGBA"), layer).convert("RGB")
    return bg


def icon(size=512):
    """Full-bleed square. Play applies its own rounding, so none is baked in."""
    bg = emerald_ground(size, size, size * 0.30, size * 0.22, arcs=False)
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ad = ImageDraw.Draw(layer)
    cx, cy = size * 0.5, size * 0.52
    for rr, a in ((size * 0.34, 26), (size * 0.44, 18)):
        ad.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=(126, 226, 180, a), width=2)
    bg = Image.alpha_composite(bg.convert("RGBA"), layer).convert("RGB")

    m = Image.open(MARK).convert("RGBA")
    m = m.crop(m.getbbox())
    w = int(size * 0.74)
    m = m.resize((w, round(m.height * w / m.width)), Image.LANCZOS)

    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    solid = Image.new("RGBA", m.size, (0, 40, 24, 150))
    sh.paste(solid, ((size - m.width) // 2, (size - m.height) // 2 + 10), m)
    bg = Image.alpha_composite(bg.convert("RGBA"), sh.filter(ImageFilter.GaussianBlur(14))).convert("RGB")
    bg.paste(m, ((size - m.width) // 2, (size - m.height) // 2), m)
    bg.save(f"{OUT}/icon-512.png", "PNG", optimize=True)
    return f"{OUT}/icon-512.png"


def feature():
    W, H = 1024, 500
    bg = emerald_ground(W, H, W * 0.74, H * 0.42)

    # The device, bled off the bottom-right corner.
    shot = Image.open(SHOT).convert("RGB")
    dw = 236
    iw, bez = dw - 8, 4
    ih = round(shot.height * iw / shot.width)
    shot = shot.resize((iw, ih), Image.LANCZOS)
    fh, rad = ih + bez * 2, 22
    mask = Image.new("L", (dw, fh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, dw - 1, fh - 1], rad, fill=255)
    frame = Image.new("RGB", (dw, fh), (236, 246, 241))
    inner = Image.new("L", (iw, ih), 0)
    ImageDraw.Draw(inner).rounded_rectangle([0, 0, iw - 1, ih - 1], rad - bez, fill=255)
    frame.paste(shot, (bez, bez), inner)

    fx, fy = 735, 96
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh = Image.new("RGBA", (dw, fh), (0, 0, 0, 0))
    sh.paste((0, 0, 0, 170), (0, 0), mask)
    shadow.paste(sh, (fx - 8, fy + 16), sh)
    bg = Image.alpha_composite(bg.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(26))).convert("RGB")
    bg.paste(frame, (fx, fy), mask)

    m = Image.open(MARK).convert("RGBA")
    m = m.crop(m.getbbox())
    mh = 132
    m = m.resize((round(m.width * mh / m.height), mh), Image.LANCZOS)
    bg.paste(m, (72, 92), m)

    d = ImageDraw.Draw(bg)
    d.text((228, 112), "School", font=semi(78), fill=(245, 255, 250))
    wsp = d.textlength("School", font=semi(78))
    d.text((228 + wsp, 112), "Demo", font=semi(78), fill=(122, 222, 173))
    # The device starts at x=735, so the copy auto-shrinks to clear it rather
    # than running under the phone.
    def fit(text, maker, start, limit=620):
        size = start
        while size > 18 and d.textlength(text, font=maker(size)) > limit:
            size -= 1
        return maker(size)

    tag = "Everything the school does, in one place"
    sub = "Fees · attendance · results · bus · messages"
    d.text((74, 268), tag, font=fit(tag, med, 40), fill=(224, 243, 234))
    d.text((74, 332), sub, font=fit(sub, reg, 31), fill=(134, 207, 174))

    pill = "FOR PARENTS AND STAFF"
    pw = d.textlength(pill, font=med(22)) + 44
    d.rounded_rectangle([74, 394, 74 + pw, 444], 25, fill=(14, 58, 40), outline=(44, 118, 85))
    d.text((96, 405), pill, font=med(22), fill=(142, 224, 186))

    bg.save(f"{OUT}/feature-graphic-1024x500.png", "PNG", optimize=True)
    return f"{OUT}/feature-graphic-1024x500.png"


if __name__ == "__main__":
    print(icon())
    print(feature())

#!/usr/bin/env python3
"""Dress raw app captures for the sales deck.

Two treatments, both producing a transparent PNG with a soft drop shadow so the
same file drops cleanly onto an HTML page and into a PowerPoint slide:

  browser(...)  a desktop capture under a macOS-style title bar
  phone(...)    a phone capture inside a rounded handset body
"""

import os
import sys
from PIL import Image, ImageDraw, ImageFilter

SHOTS = sys.argv[1]
REPO = sys.argv[2]
OUT = sys.argv[3]
os.makedirs(OUT, exist_ok=True)

SCALE = 2  # supersample, then downsample — gives clean rounded corners


def rounded_mask(size, radius):
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, size[0] - 1, size[1] - 1], radius, fill=255)
    return m


def with_shadow(card, blur=26, spread=18, dy=14, opacity=70):
    """Composite `card` (RGBA) over its own blurred silhouette."""
    pad = blur + spread
    w, h = card.size
    canvas = Image.new("RGBA", (w + pad * 2, h + pad * 2 + dy), (0, 0, 0, 0))

    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    silhouette = Image.new("RGBA", card.size, (12, 30, 24, opacity))
    silhouette.putalpha(card.getchannel("A").point(lambda a: int(a * opacity / 255)))
    shadow.paste(silhouette, (pad, pad + dy), silhouette)
    shadow = shadow.filter(ImageFilter.GaussianBlur(blur))

    canvas.alpha_composite(shadow)
    canvas.alpha_composite(card, (pad, pad))
    return canvas


def browser(src, dst, radius=16, bar=34, max_w=1440, crop_h=None):
    img = Image.open(src).convert("RGB")
    if crop_h:
        img = img.crop((0, 0, img.width, min(crop_h, img.height)))
    if img.width > max_w:
        img = img.resize((max_w, round(img.height * max_w / img.width)), Image.LANCZOS)

    s = SCALE
    w, h = img.width * s, img.height * s
    bar_h = bar * s
    card = Image.new("RGBA", (w, h + bar_h), (255, 255, 255, 255))

    # title bar: a flat light strip with three dots and a pill for the address
    d = ImageDraw.Draw(card)
    d.rectangle([0, 0, w, bar_h], fill=(243, 247, 245, 255))
    d.line([(0, bar_h), (w, bar_h)], fill=(222, 231, 227, 255), width=max(1, s))
    cy, r = bar_h // 2, 5 * s
    for i, col in enumerate([(255, 95, 87), (255, 189, 46), (40, 201, 64)]):
        cx = (18 * s) + i * (16 * s)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=col + (255,))
    pill_w, pill_h = int(w * 0.34), int(bar_h * 0.52)
    px, py = (w - pill_w) // 2, (bar_h - pill_h) // 2
    d.rounded_rectangle([px, py, px + pill_w, py + pill_h], pill_h // 2, fill=(255, 255, 255, 255))

    card.paste(img.resize((w, h), Image.LANCZOS), (0, bar_h))

    card.putalpha(rounded_mask(card.size, radius * s))
    card = card.resize((card.width // s, card.height // s), Image.LANCZOS)
    with_shadow(card).save(dst)
    return dst


def phone(src, dst, radius=26, bezel=7):
    img = Image.open(src).convert("RGB")
    s = SCALE
    w, h = img.width * s, img.height * s
    b = bezel * s
    card = Image.new("RGBA", (w + b * 2, h + b * 2), (14, 32, 26, 255))
    card.paste(img.resize((w, h), Image.LANCZOS), (b, b))

    inner = rounded_mask((w, h), (radius - bezel) * s)
    shaped = Image.new("RGBA", card.size, (0, 0, 0, 0))
    shaped.paste(card.crop((b, b, b + w, b + h)), (b, b), inner)
    body = Image.new("RGBA", card.size, (14, 32, 26, 255))
    body.putalpha(rounded_mask(card.size, radius * s))
    body.alpha_composite(shaped)

    body = body.resize((body.width // s, body.height // s), Image.LANCZOS)
    with_shadow(body, blur=20, spread=12, dy=10, opacity=85).save(dst)
    return dst


DESKTOP = {
    "overview": "s14-school-overview.png",
    "admission": "s07-admission.png",
    "students": "s02-students.png",
    "attendance": "s08-attendance.png",
    "collect": "s09-fees-collect.png",
    "fees": "s10-fees-overview.png",
    "exams": "s03-exams.png",
    "transport": "s05-transport.png",
    "notices": "s12-communication-sent.png",
    "library": "s06-library.png",
    "payroll": "s15-payroll.png",
    "frontdesk": "s16-frontoffice.png",
    "staff": "s11-staff.png",
    "parent-home": "s17-parent-home.png",
    "parent-fees": "s18-parent-fees.png",
    "helpdesk": "s22-helpdesk.png",
    "chat": "s23-chat.png",
    "bulkupload": "s24-bulkupload.png",
    "roles": "s25-roles.png",
    "schoolprofile": "s26-schoolprofile.png",
    "rc-builder": "s19-reportcard-list.png",
    "rc-designer": "s20-reportcard-designer.png",
}

PHONE = [
    "parent-home", "parent-fees", "parent-results", "parent-attendance",
    "parent-transport", "parent-chat",
    "staff-home", "staff-attendance", "staff-counter", "staff-approvals",
]

for name, f in DESKTOP.items():
    src = os.path.join(SHOTS, f)
    if not os.path.exists(src):
        print("MISSING", src)
        continue
    print("browser", browser(src, os.path.join(OUT, f"win-{name}.png")))

# the hero slide shows the top of the overview only — the green band and the
# six figures, which is the half that sells
browser(os.path.join(SHOTS, "s14-school-overview.png"),
        os.path.join(OUT, "win-overview-top.png"), crop_h=560)
print("browser", os.path.join(OUT, "win-overview-top.png"))

for name in PHONE:
    src = os.path.join(REPO, "public/marketing/app", f"{name}.png")
    if not os.path.exists(src):
        print("MISSING", src)
        continue
    print("phone  ", phone(src, os.path.join(OUT, f"ph-{name}.png")))

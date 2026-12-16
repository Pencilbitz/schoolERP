#!/usr/bin/env python3
"""Compose Play Store phone screenshots: 1080x1920 (9:16), caption + device frame.

Raw device captures are 1080x2400 (9:20) — outside Play's accepted aspect band,
which is why each one is placed inside a 9:16 canvas rather than uploaded as-is.
"""
import math
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

STORE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # school-erp-app/store
RAW = f"{STORE}/screenshots/raw"
OUT = f"{STORE}/screenshots/phone"
F = f"{__file__.rsplit('/', 1)[0]}/fonts"  # Outfit, the product's own face

W, H = 1080, 1920
INK = (242, 255, 248)
MINT = (138, 214, 180)

semi = lambda s: ImageFont.truetype(f"{F}/Outfit-3.ttf", s)
reg = lambda s: ImageFont.truetype(f"{F}/Outfit-1.ttf", s)
med = lambda s: ImageFont.truetype(f"{F}/Outfit-2.ttf", s)

SHOTS = [
    ("03-parent-home.png", "Every child's school day,\non one screen", "Attendance, fees and the bus — before you ask"),
    ("04-parent-fees.png", "Pay the fees without\nthe queue", "Every line, its due date, its fine, its concession"),
    ("09-parent-results.png", "Results the minute\nthey are published", "Marks, grade, rank and the report card to keep"),
    ("08-parent-thread.png", "Message the class\nteacher directly", "One thread per teacher, the office and the bus"),
    ("06-parent-attendance.png", "Attendance, day by day", "Present, absent, half day and leave — the whole term"),
    ("10-parent-transport.png", "The bus, live to\nyour stop", "Today's run, the crew, and the time it reaches you"),
    ("13-staff-attendance.png", "Staff mark the register\nin seconds", "Tap a name to change its state, then submit"),
    ("14-staff-approvals.png", "Approvals carry their\naudit trail", "Leave and money decisions sign under their own key"),
]


def ground():
    """Deep emerald ground with a radar sweep — the app's own signature."""
    bg = Image.new("RGB", (W, H), (4, 20, 14))
    d = ImageDraw.Draw(bg)
    for y in range(H):  # vertical gradient
        t = y / H
        d.line([(0, y), (W, y)], fill=(int(4 + 8 * t), int(20 + 26 * t), int(14 + 19 * t)))

    glow = Image.new("RGB", (W, H), (0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W - 560, -380, W + 320, 500], fill=(16, 92, 62))
    gd.ellipse([-420, H - 520, 420, H + 340], fill=(10, 60, 46))
    bg = Image.blend(bg, glow.filter(ImageFilter.GaussianBlur(200)), 0.55)

    arcs = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ad = ImageDraw.Draw(arcs)
    cx, cy = W * 0.5, 250
    for r, a in ((520, 26), (760, 20), (1020, 15), (1300, 11)):
        ad.arc([cx - r, cy - r, cx + r, cy + r], 200, 340, fill=(126, 226, 180, a), width=3)
    return Image.alpha_composite(bg.convert("RGBA"), arcs).convert("RGB")


def device(shot_path, width=672):
    """The capture inside a thin glass bezel with a soft drop shadow."""
    shot = Image.open(shot_path).convert("RGB")
    bez = 10
    iw = width - bez * 2
    ih = round(shot.height * iw / shot.width)
    shot = shot.resize((iw, ih), Image.LANCZOS)

    fw, fh, rad = width, ih + bez * 2, 46
    mask = Image.new("L", (fw, fh), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, fw - 1, fh - 1], rad, fill=255)
    frame = Image.new("RGB", (fw, fh), (232, 243, 238))
    inner = Image.new("L", (iw, ih), 0)
    ImageDraw.Draw(inner).rounded_rectangle([0, 0, iw - 1, ih - 1], rad - bez, fill=255)
    frame.paste(shot, (bez, bez), inner)
    ImageDraw.Draw(frame).rounded_rectangle([0, 0, fw - 1, fh - 1], rad, outline=(255, 255, 255), width=2)
    return frame, mask


def wrap_draw(d, text, font, x, y, fill, lh):
    for line in text.split("\n"):
        d.text((x, y), line, font=font, fill=fill)
        y += lh
    return y


def compose(src, headline, sub, out):
    bg = ground()
    frame, mask = device(f"{RAW}/{src}")
    fx, fy = (W - frame.width) // 2, 392

    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh = Image.new("RGBA", frame.size, (0, 0, 0, 0))
    sh.paste((0, 0, 0, 150), (0, 0), mask)
    shadow.paste(sh, (fx, fy + 26), sh)
    bg = Image.alpha_composite(bg.convert("RGBA"), shadow.filter(ImageFilter.GaussianBlur(34))).convert("RGB")
    bg.paste(frame, (fx, fy), mask)

    d = ImageDraw.Draw(bg)
    lines = headline.count("\n") + 1
    top = 150 if lines > 1 else 196
    end = wrap_draw(d, headline, semi(70), 72, top, INK, 86)
    d.text((72, end + 16), sub, font=reg(34), fill=MINT)
    bg.save(out, "PNG", optimize=True)
    return out


if __name__ == "__main__":
    for i, (src, h, s) in enumerate(SHOTS, 1):
        p = compose(src, h, s, f"{OUT}/{i:02d}-{src.split('-', 1)[1]}")
        print("wrote", p.split("/")[-1])

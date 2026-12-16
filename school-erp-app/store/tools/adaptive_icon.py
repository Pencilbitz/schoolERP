#!/usr/bin/env python3
"""Adaptive launcher icon assets.

A legacy bitmap icon is masked by the launcher and, on Android 12+, letterboxed
inside the splash circle — which is what the device was showing. An adaptive
icon is drawn in two layers (108dp canvas, 66dp safe zone), so the mark keeps
its own ground and fills the shape the launcher asks for.
"""
import os

from PIL import Image

APP = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # school-erp-app/
RES = f"{APP}/android/app/src/main/res"
MARK = f"{APP}/assets/brand/logo.png"  # the website's logo, copied byte for byte

# 108dp foreground per density bucket.
BUCKETS = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
# The logo sits inside the 66dp safe circle: its farthest corner at 30% of
# the canvas, which for this logo is a width of 0.527 (as
# scripts/generate-launcher-icons.mjs measures it). That script is the one to
# run; this keeps the same proportion for anyone who reaches for Python.
SAFE = 0.527


def layers():
    mark = Image.open(MARK).convert("RGBA")
    mark = mark.crop(mark.getbbox())
    for bucket, size in BUCKETS.items():
        w = round(size * SAFE)
        m = mark.resize((w, round(mark.height * w / mark.width)), Image.LANCZOS)
        fg = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        fg.paste(m, ((size - m.width) // 2, (size - m.height) // 2), m)
        fg.save(f"{RES}/mipmap-{bucket}/ic_launcher_foreground.png", "PNG", optimize=True)

        # Themed icons: one flat silhouette, tinted by the launcher.
        mono = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        white = Image.new("RGBA", m.size, (255, 255, 255, 255))
        alpha = m.split()[3].point(lambda v: 255 if v > 90 else 0)
        white.putalpha(alpha)
        mono.paste(white, ((size - m.width) // 2, (size - m.height) // 2), white)
        mono.save(f"{RES}/mipmap-{bucket}/ic_launcher_monochrome.png", "PNG", optimize=True)
        print(bucket, size, "fg + mono")


if __name__ == "__main__":
    layers()

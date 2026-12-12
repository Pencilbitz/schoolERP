#!/usr/bin/env python3
"""Render deck.SLIDES to an editable PowerPoint file.

Laid out against the same 1280x720 grid the HTML renderer uses, so the .pptx
and the .pdf are the same deck. 1280 design px == 960 pt == 13.333 in, so
px -> pt is a flat 0.75 and px -> inches is px/96.

Everything here is a native shape or text box. The sales desk is expected to
edit this file — retype a figure, drop a slide — so nothing is baked into a
picture that somebody might need to change.
"""

import os
import sys

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Emu, Inches, Pt

import importlib

_mod = importlib.import_module(sys.argv[5] if len(sys.argv) > 5 else "deck")
SLIDES = _mod.SLIDES
from deck import BRAND, FOOT, TONE_COLOR

IMG = sys.argv[1]
GLYPHS = sys.argv[2]
MARK = sys.argv[3]
OUT = sys.argv[4]

W, H = 1280, 720
FONT = "Calibri"
FONT_H = "Calibri"           # headings; kept the same so no machine substitutes one


def px(v):
    return Emu(int(round(Inches(v / 96))))


def pt(v):
    return Pt(v * 0.75)


def rgb(key):
    return RGBColor.from_string(BRAND[key])


def hexrgb(h):
    return RGBColor.from_string(h)


# ── primitives ───────────────────────────────────────────────────────────────

def box(slide, x, y, w, h, shape=MSO_SHAPE.RECTANGLE, fill=None, line=None,
        radius=None, lw=1):
    sh = slide.shapes.add_shape(shape, px(x), px(y), px(w), px(h))
    sh.shadow.inherit = False
    if radius is not None and shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        sh.adjustments[0] = radius / min(w, h)
    if fill is None:
        sh.fill.background()
    else:
        sh.fill.solid()
        sh.fill.fore_color.rgb = fill
    if line is None:
        sh.line.fill.background()
    else:
        sh.line.color.rgb = line
        sh.line.width = Pt(lw * 0.75)
    sh.text_frame.text = ""
    return sh


def text(slide, x, y, w, h, runs, size=14, color=None, bold=False, line_spacing=1.3,
         align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, space_after=0, caps_spacing=None):
    """runs: a string, or a list of paragraphs; each paragraph a str or list of
    (text, {overrides}) tuples."""
    tb = slide.shapes.add_textbox(px(x), px(y), px(w), px(h))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    tf.vertical_anchor = anchor

    paras = runs if isinstance(runs, list) else [runs]
    for i, para in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = align
        p.line_spacing = line_spacing
        if space_after:
            p.space_after = pt(space_after)
        chunks = para if isinstance(para, list) else [(para, {})]
        for s, over in chunks:
            r = p.add_run()
            r.text = s
            f = r.font
            f.name = over.get("font", FONT)
            f.size = pt(over.get("size", size))
            f.bold = over.get("bold", bold)
            f.color.rgb = over.get("color", color if color is not None else rgb("ink"))
            if caps_spacing or over.get("spacing"):
                _letter_spacing(r, over.get("spacing", caps_spacing))
    return tb


def _hanging(p, amount=26):
    """Wrapped lines should clear the tick, not sit under it. python-pptx has no
    indent property, so marL/indent go on a:pPr directly."""
    pPr = p._p.get_or_add_pPr()
    pPr.set("marL", str(int(px(amount))))
    pPr.set("indent", str(int(-px(amount))))


def _letter_spacing(run, pts):
    """python-pptx has no tracking property; a:rPr/@spc is the raw attribute."""
    run.font._rPr.set("spc", str(int(pts * 100)))


def picture(slide, path, x, y, w=None, h=None, box_wh=None):
    """Place `path`, fitted inside box_wh=(bw, bh) at (x, y) and centred in it."""
    iw, ih = Image.open(path).size
    if box_wh:
        bw, bh = box_wh
        scale = min(bw / iw, bh / ih)
        w, h = iw * scale, ih * scale
        x, y = x + (bw - w) / 2, y + (bh - h) / 2
    elif w and not h:
        h = ih * w / iw
    elif h and not w:
        w = iw * h / ih
    return slide.shapes.add_picture(path, px(x), px(y), px(w), px(h))


def gradient_bg(slide, stops):
    sh = box(slide, 0, 0, W, H, fill=hexrgb(stops[0][1]))
    sh.fill.gradient()
    sh.fill.gradient_angle = 45
    gs = sh.fill.gradient_stops
    for i, (pos, col) in enumerate(stops[:len(gs)]):
        gs[i].position = pos
        gs[i].color.rgb = hexrgb(col)
    return sh


def flat_bg(slide):
    box(slide, 0, 0, W, H, fill=rgb("wash"))


# ── shared furniture ─────────────────────────────────────────────────────────

def mascot(slide, s):
    """Top-right, so it never lands on a title (which is left-aligned and never
    runs the full width on the slides that use this)."""
    h = s.get("mascot")
    if h:
        picture(slide, os.path.join(IMG, "mascot.png"), 1216 - h * 0.665, 44, h=h)


def kicker(slide, x, y, s):
    box(slide, x, y + 6, 24, 3, fill=rgb("brand"))
    text(slide, x + 34, y, 600, 18, s.upper(), size=13, bold=True,
         color=rgb("brand_dk"), caps_spacing=1.6)


def heading(slide, x, y, s, size=40, w=1100):
    lines = s.split("\n")
    text(slide, x, y, w, size * 1.2 * len(lines), [l for l in lines],
         size=size, bold=True, color=rgb("ink"), line_spacing=1.1,
         caps_spacing=-0.4)
    return y + size * 1.14 * len(lines)


def lead(slide, x, y, s, w=860, size=16.5):
    text(slide, x, y, w, 90, s, size=size, color=rgb("muted"), line_spacing=1.45)


def footer(slide, n, total):
    box(slide, 64, 672, W - 128, 1, fill=rgb("line"))
    text(slide, 64, 681, 300, 16, "SchoolRadar", size=10.5, bold=True, color=rgb("brand_dk"))
    text(slide, 420, 681, 440, 16, FOOT, size=10.5, color=rgb("muted"), align=PP_ALIGN.CENTER)
    text(slide, 1000, 681, 216, 16, f"{n} / {total}", size=10.5, color=rgb("muted"),
         align=PP_ALIGN.RIGHT)


def tick_list(slide, x, y, w, items, size=13.8, gap=13, lh=1.45):
    """A ✓ and a line of text, as one paragraph with two runs, so the sales desk
    can retype the line without the tick coming adrift from it."""
    tb = slide.shapes.add_textbox(px(x), px(y), px(w), px(len(items) * 46))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, s in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.line_spacing = lh
        p.space_after = pt(gap)
        _hanging(p, 26)
        r = p.add_run(); r.text = "✓   "
        r.font.name = FONT; r.font.size = pt(size); r.font.bold = True
        r.font.color.rgb = rgb("brand")
        r = p.add_run(); r.text = s
        r.font.name = FONT; r.font.size = pt(size)
        r.font.color.rgb = rgb("ink")
    return tb


def dot_list(slide, x, y, w, items, size=13.5, gap=9):
    tb = slide.shapes.add_textbox(px(x), px(y), px(w), px(len(items) * 46))
    tf = tb.text_frame
    tf.word_wrap = True
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
    for i, s in enumerate(items):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.line_spacing = 1.45
        p.space_after = pt(gap)
        _hanging(p, 20)
        r = p.add_run(); r.text = "•   "
        r.font.name = FONT; r.font.size = pt(size); r.font.bold = True
        r.font.color.rgb = rgb("brand")
        r = p.add_run(); r.text = s
        r.font.name = FONT; r.font.size = pt(size)
        r.font.color.rgb = rgb("muted")
    return tb


def brandline(slide, x, y, dark=True):
    picture(slide, MARK, x, y, w=50)
    text(slide, x + 63, y + 1, 400, 30, "schoolradar", size=25, bold=True,
         color=hexrgb("FFFFFF") if dark else rgb("ink"), caps_spacing=-0.3)
    text(slide, x + 63, y + 35, 400, 14, "SMARTER SCHOOLS. BRIGHTER TOMORROW.",
         size=10, color=rgb("lime"), caps_spacing=2.0)


# ── slide renderers ──────────────────────────────────────────────────────────

def s_cover(slide, s):
    gradient_bg(slide, [(0.0, "07301F"), (0.46, BRAND["deep"]), (1.0, "0D7A58")])
    picture(slide, os.path.join(IMG, s["shot"]), 640, 108, w=760)
    picture(slide, os.path.join(IMG, "mascot.png"), 64, 466, h=196)
    brandline(slide, 64, 70)
    text(slide, 64, 155, 600, 18, s["kicker"].upper(), size=12.5, bold=True,
         color=rgb("lime"), caps_spacing=2.0)
    text(slide, 64, 182, 620, 150, s["title"].split("\n"), size=54, bold=True,
         color=hexrgb("FFFFFF"), line_spacing=1.06, caps_spacing=-1.0)
    text(slide, 64, 322, 520, 100, s["sub"], size=16.5,
         color=hexrgb("E2EFE9"), line_spacing=1.5)
    cx = 64
    for chip in s["chips"]:
        w = 15 + len(chip) * 7.1
        box(slide, cx, 426, w, 32, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("1A6F52"), line=hexrgb("3E8E72"))
        text(slide, cx, 434, w, 18, chip, size=12.5, color=hexrgb("FFFFFF"),
             align=PP_ALIGN.CENTER)
        cx += w + 9
    text(slide, 252, 676, 700, 16, FOOT, size=11.5, color=hexrgb("9BC0AE"))


def s_cards(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"])
    lead(slide, 64, y + 10, s["lead"])
    mascot(slide, s)

    shot = s.get("shot")
    n = len(s["cards"])
    if shot:
        gap, x0, cw = 8, 64, 468
        top = 214
        ch = (396 - gap * (n - 1)) / n
        picture(slide, os.path.join(IMG, shot), 562, 206, box_wh=(654, 408))
    else:
        gap, x0 = 16, 64
        cw = (W - 128 - gap * (n - 1)) / n
        top, ch = 236, 230

    for i, card in enumerate(s["cards"]):
        x = x0 + (0 if shot else i * (cw + gap))
        yy = top + (i * (ch + gap) if shot else 0)
        accent = hexrgb(TONE_COLOR[card["tone"]])
        box(slide, x, yy, cw, ch, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        box(slide, x + 10, yy, cw - 20, 4, fill=accent)
        text(slide, x + 20, yy + (16 if shot else 24), cw - 40, 16, card["tag"],
             size=11, bold=True, color=accent, caps_spacing=1.1)
        text(slide, x + 20, yy + (36 if shot else 48), cw - 40, 24 if shot else 50,
             card["title"], size=15.5 if shot else 18.5, bold=True, line_spacing=1.2)
        text(slide, x + 20, yy + (62 if shot else 104), cw - 40,
             ch - 70 if shot else 120, card["body"],
             size=12.6 if shot else 14, color=rgb("muted"), line_spacing=1.45)

    if s.get("foot"):
        fy = 626 if shot else 486
        box(slide, 64, fy, 3, 26 if shot else 44, fill=rgb("brand"))
        text(slide, 78, fy + 4, 1000, 40, s["foot"], size=12.5 if shot else 13.5,
             color=rgb("muted"), line_spacing=1.45)


def s_statement(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"], size=48)
    text(slide, 64, y + 14, 880, 36, s["body"][0], size=20, bold=True, line_spacing=1.35)
    text(slide, 64, y + 60, 880, 70, s["body"][1], size=17, color=rgb("muted"),
         line_spacing=1.5)

    n = len(s["flow"])
    gap, x0, fw = 32, 64, 0
    fw = (W - 128 - gap * (n - 1)) / n
    for i, step in enumerate(s["flow"]):
        x = x0 + i * (fw + gap)
        box(slide, x, 390, fw, 46, MSO_SHAPE.ROUNDED_RECTANGLE, radius=23,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        text(slide, x + 8, 404, fw - 16, 20, step, size=13.5, bold=True,
             align=PP_ALIGN.CENTER)
        if i < n - 1:
            text(slide, x + fw, 403, gap, 20, "→", size=18, color=rgb("brand"),
                 align=PP_ALIGN.CENTER)

    gap, pw = 18, (W - 128 - 36) / 3
    for i, p in enumerate(s["pillars"]):
        x = 64 + i * (pw + gap)
        accent = [rgb("brand"), rgb("blue"), rgb("amber")][i]
        box(slide, x, 496, pw, 120, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        box(slide, x + 10, 496, pw - 20, 4, fill=accent)
        text(slide, x + 20, 518, pw - 40, 20, p["title"], size=16, bold=True)
        text(slide, x + 20, 544, pw - 40, 70, p["body"], size=13.5,
             color=rgb("muted"), line_spacing=1.42)
    mascot(slide, s)


def s_proof(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    heading(slide, 64, 80, s["title"])

    n = len(s["figures"])
    gap = 18
    cw = (W - 128 - gap * (n - 1)) / n
    top, ch = 220, 270
    for i, f in enumerate(s["figures"]):
        x = 64 + i * (cw + gap)
        box(slide, x, top, cw, ch, MSO_SHAPE.ROUNDED_RECTANGLE, radius=18,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        text(slide, x + 26, top + 30, cw - 52, 70, f["value"], size=62, bold=True,
             color=rgb("brand"), line_spacing=1.0, caps_spacing=-2.0)
        text(slide, x + 26, top + 112, cw - 52, 22, f["label"], size=15, bold=True)
        box(slide, x + 26, top + 144, cw - 52, 1, fill=rgb("line"))
        text(slide, x + 26, top + 160, cw - 52, 90, f["note"], size=13.5,
             color=rgb("muted"), line_spacing=1.45)
    mascot(slide, s)


def s_hero(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    heading(slide, 64, 80, s["title"], w=600)
    dot_list(slide, 676, 60, 540, s["points"], size=13.5)
    picture(slide, os.path.join(IMG, s["shot"]), 110, 200, box_wh=(1060, 450))


def s_grid(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"])
    lead(slide, 64, y + 10, s["lead"])

    cols, gap = 4, 11
    tw = (W - 128 - gap * (cols - 1)) / cols
    th, top = 66, 192
    for i, (g, name, note) in enumerate(s["modules"]):
        x = 64 + (i % cols) * (tw + gap)
        yy = top + (i // cols) * (th + gap)
        box(slide, x, yy, tw, th, MSO_SHAPE.ROUNDED_RECTANGLE, radius=13,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        picture(slide, os.path.join(GLYPHS, f"{g}.png"), x + 14, yy + 15, w=36)
        text(slide, x + 61, yy + 16, tw - 72, 18, name, size=13.5, bold=True)
        text(slide, x + 61, yy + 36, tw - 72, 28, note, size=11,
             color=rgb("muted"), line_spacing=1.3)


def s_feature(slide, s):
    flat_bg(slide)
    flip = s.get("flip")
    tx = 764 if flip else 64
    ix = 64 if flip else 548

    kicker(slide, tx, 142, s["kicker"])
    y = heading(slide, tx, 168, s["title"], size=36, w=452)
    text(slide, tx, y + 12, 452, 80, s["lead"], size=15.5, color=rgb("muted"),
         line_spacing=1.45)
    tick_list(slide, tx, y + 100, 452, s["points"])
    picture(slide, os.path.join(IMG, s["shot"]), ix, 130, box_wh=(668, 430))


def s_twoup(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    heading(slide, 64, 80, s["title"])
    pw = (W - 128 - 28) / 2
    for i, p in enumerate(s["panels"]):
        x = 64 + i * (pw + 28)
        picture(slide, os.path.join(IMG, p["shot"]), x, 172, box_wh=(pw, 350))
        text(slide, x, 532, pw, 26, p["title"], size=19, bold=True)
        text(slide, x, 562, pw, 90, p["body"], size=13.5, color=rgb("muted"),
             line_spacing=1.45)


def s_phones(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    heading(slide, 64, 80, s["title"], w=700)
    text(slide, 786, 62, 430, 70, s["lead"], size=15, color=rgb("muted"),
         line_spacing=1.45)

    n = len(s["shots"])
    gap = 8
    cell = (W - 128 - gap * (n - 1)) / n
    cap_y, top, ph = 596, 170, 412
    for i, (f, cap) in enumerate(s["shots"]):
        x = 64 + i * (cell + gap)
        picture(slide, os.path.join(IMG, f), x, top, box_wh=(cell, ph))
        text(slide, x, cap_y, cell, 18, cap, size=12, bold=True,
             color=rgb("muted"), align=PP_ALIGN.CENTER)


def s_app(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"], size=36, w=620)
    text(slide, 64, y + 12, 560, 24, s["lead"], size=15.5, color=rgb("muted"),
         line_spacing=1.45)
    tick_list(slide, 64, y + 48, 600, s["points"], size=13.5, gap=10, lh=1.42)
    picture(slide, os.path.join(IMG, s["banner"]), 684, 87, w=532)

    gap = 14
    cw = (W - 128 - gap * 3) / 4
    top, ch = 548, 106
    for i, (t, b) in enumerate(s["facts"]):
        x = 64 + i * (cw + gap)
        accent = [rgb("brand"), rgb("blue"), rgb("amber"), rgb("lime")][i]
        box(slide, x, top, cw, ch, MSO_SHAPE.ROUNDED_RECTANGLE, radius=14,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        box(slide, x + 8, top, cw - 16, 3, fill=accent)
        text(slide, x + 20, top + 20, cw - 40, 20, t, size=16, bold=True)
        text(slide, x + 20, top + 46, cw - 40, 54, b, size=12.8,
             color=rgb("muted"), line_spacing=1.42)


def s_reason(slide, s):
    """The switching deck's workhorse. With a screenshot the two cards stack to
    its left; without one they sit side by side over a row of chips."""
    flat_bg(slide)
    box(slide, 64, 60, 24, 3, fill=rgb("brand"))
    text(slide, 98, 54, 700, 18, f"REASON {s['n']}  ·  {s['eyebrow'].upper()}",
         size=13, bold=True, color=rgb("brand_dk"), caps_spacing=1.6)
    heading(slide, 64, 80, s["title"], size=36, w=760)

    shot = s.get("shot")

    def frustration(x, y, w, h):
        box(slide, x, y, w, h, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("FDF4F2"), line=hexrgb("F0D9D4"))
        box(slide, x, y + 8, 4, h - 16, fill=rgb("rose"))
        text(slide, x + 22, y + 20, w - 44, 16, "A COMMON ERP FRUSTRATION",
             size=10.5, bold=True, color=rgb("rose"), caps_spacing=1.3)
        text(slide, x + 22, y + 44, w - 44, 70, s["frustration"],
             size=13.6 if shot else 14.5, bold=True, line_spacing=1.45)
        ry = y + h - 66
        box(slide, x + 22, ry, w - 44, 1, fill=hexrgb("E3C9C3"))
        text(slide, x + 22, ry + 12, w - 44, 14, "THE RESULT", size=10.5, bold=True,
             color=rgb("muted"), caps_spacing=1.3)
        text(slide, x + 22, ry + 32, w - 44, 40, s["result"],
             size=12.6 if shot else 13.2, color=rgb("muted"), line_spacing=1.42)

    def approach(x, y, w, h):
        box(slide, x, y, w, h, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=rgb("wash2"), line=rgb("line"))
        box(slide, x, y + 8, 4, h - 16, fill=rgb("brand"))
        text(slide, x + 22, y + 20, w - 44, 16, "THE SCHOOLRADAR APPROACH",
             size=10.5, bold=True, color=rgb("brand_dk"), caps_spacing=1.3)
        text(slide, x + 22, y + 44, w - 44, h - 60, s["approach"],
             size=13.6 if shot else 14.5, line_spacing=1.45)

    if shot:
        frustration(64, 212, 476, 214)
        approach(64, 442, 476, 132)
        picture(slide, os.path.join(IMG, shot), 556, 186, box_wh=(660, 414))
    else:
        frustration(64, 292, 565, 164)
        approach(651, 292, 565, 164)
        chips = s["chips"]
        widths = [36 + len(c) * 7.0 for c in chips]
        cx = (W - (sum(widths) + 12 * (len(chips) - 1))) / 2
        for c, cw in zip(chips, widths):
            box(slide, cx, 478, cw, 44, MSO_SHAPE.ROUNDED_RECTANGLE, radius=22,
                fill=hexrgb("FFFFFF"), line=rgb("line"))
            text(slide, cx, 491, cw, 18, c, size=13.5, bold=True,
                 align=PP_ALIGN.CENTER)
            cx += cw + 12

    box(slide, 64, 634, 3, 24, fill=rgb("line"))
    text(slide, 78, 638, 1000, 18, s["note"], size=12, color=rgb("muted"))
    mascot(slide, s)


def s_steps(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"])
    lead(slide, 64, y + 10, s["lead"])
    mascot(slide, s)

    shot = s.get("shot")
    if shot:
        cols, gap, cw, ch, top = 2, 11, 244, 138, 192
        picture(slide, os.path.join(IMG, shot), 606, 206, box_wh=(610, 400))
    else:
        cols, gap = 3, 16
        cw = (W - 128 - gap * (cols - 1)) / cols
        ch, top = 174, 230

    for i, st in enumerate(s["steps"]):
        x = 64 + (i % cols) * (cw + gap)
        yy = top + (i // cols) * (ch + gap)
        box(slide, x, yy, cw, ch, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        d = 25 if shot else 30
        box(slide, x + 16, yy + 16, d, d, MSO_SHAPE.ROUNDED_RECTANGLE, radius=8,
            fill=rgb("brand_dk"))
        text(slide, x + 16, yy + (22 if shot else 22), d, 18, st["n"],
             size=12.5 if shot else 14, bold=True, color=hexrgb("FFFFFF"),
             align=PP_ALIGN.CENTER)
        text(slide, x + 16, yy + (52 if shot else 66), cw - 32, 22, st["title"],
             size=14 if shot else 16, bold=True)
        text(slide, x + 16, yy + (76 if shot else 94), cw - 32, 70, st["body"],
             size=11.8 if shot else 13.2, color=rgb("muted"), line_spacing=1.45)


def s_compare(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    heading(slide, 64, 80, s["title"])
    mascot(slide, s)

    shot = s.get("shot")
    if shot:
        cols, gapx, gapy, cw, top, rh = 1, 0, 13, 500, 192, 62
        picture(slide, os.path.join(IMG, shot), 606, 190, box_wh=(610, 400))
    else:
        cols, gapx, gapy = 2, 34, 18
        cw = (W - 128 - gapx) / cols
        top, rh = 230, 112

    for i, (t, b) in enumerate(s["rows"]):
        x = 64 + (i % cols) * (cw + gapx)
        yy = top + (i // cols) * (rh + gapy)
        box(slide, x, yy, 24, 24, MSO_SHAPE.ROUNDED_RECTANGLE, radius=8,
            fill=rgb("brand"))
        text(slide, x, yy + 4, 24, 16, "✓", size=13, bold=True,
             color=hexrgb("FFFFFF"), align=PP_ALIGN.CENTER)
        text(slide, x + 38, yy + 1, cw - 38, 22, t, size=15 if shot else 16, bold=True)
        text(slide, x + 38, yy + (24 if shot else 28), cw - 38, 60, b,
             size=12.4 if shot else 13.2, color=rgb("muted"), line_spacing=1.42)


def s_pricing(slide, s):
    flat_bg(slide)
    kicker(slide, 64, 54, s["kicker"])
    y = heading(slide, 64, 80, s["title"])
    lead(slide, 64, y + 10, s["lead"])

    gap = 16
    cw = (W - 128 - gap * 2) / 3
    top, ch = 206, 130
    for i, t in enumerate(s["terms"]):
        x = 64 + i * (cw + gap)
        accent = [rgb("brand"), rgb("blue"), rgb("amber")][i]
        box(slide, x, top, cw, ch, MSO_SHAPE.ROUNDED_RECTANGLE, radius=16,
            fill=hexrgb("FFFFFF"), line=rgb("line"))
        box(slide, x, top + 10, 4, ch - 20, fill=accent)
        text(slide, x + 24, top + 22, cw - 48, 22, t["title"], size=16, bold=True)
        text(slide, x + 24, top + 50, cw - 48, 70, t["body"], size=13.2,
             color=rgb("muted"), line_spacing=1.45)

    box(slide, 64, 362, W - 128, 60, MSO_SHAPE.ROUNDED_RECTANGLE, radius=14,
        fill=rgb("deep"))
    text(slide, 84, 381, W - 168, 24, s["formula"], size=15.5, bold=True,
         color=hexrgb("FFFFFF"), align=PP_ALIGN.CENTER)

    half = (len(s["notes"]) + 1) // 2
    for col, chunk in enumerate([s["notes"][:half], s["notes"][half:]]):
        dot_list(slide, 64 + col * 608, 444, 560, chunk, size=12.8, gap=8)
    mascot(slide, s)


def s_close(slide, s):
    gradient_bg(slide, [(0.0, "07301F"), (0.46, BRAND["deep"]), (1.0, "0D7A58")])
    picture(slide, os.path.join(IMG, "mascot.png"), 990, 372, h=292)
    text(slide, 64, 92, 600, 18, s["kicker"].upper(), size=12.5, bold=True,
         color=rgb("lime"), caps_spacing=2.0)
    text(slide, 64, 120, 740, 140, s["title"].split("\n"), size=54, bold=True,
         color=hexrgb("FFFFFF"), line_spacing=1.06, caps_spacing=-1.0)
    text(slide, 64, 262, 560, 70, s["body"], size=16.5, color=hexrgb("E2EFE9"),
         line_spacing=1.5)

    gap, aw = 16, (740 - 16) / 2
    for i, a in enumerate(s["actions"]):
        x = 64 + i * (aw + gap)
        box(slide, x, 346, aw, 106, MSO_SHAPE.ROUNDED_RECTANGLE, radius=14,
            fill=hexrgb("195F46"), line=hexrgb("3E8E72"))
        text(slide, x + 20, 368, aw - 40, 22, a["title"], size=16, bold=True,
             color=hexrgb("FFFFFF"))
        text(slide, x + 20, 396, aw - 40, 50, a["body"], size=13.2,
             color=hexrgb("CFE4D9"), line_spacing=1.42)

    for i, (k, v) in enumerate(s["contact"]):
        x = 64 + i * 206
        text(slide, x, 496, 200, 14, k.upper(), size=10.5, color=rgb("lime"),
             caps_spacing=1.8)
        text(slide, x, 516, 200, 20, v, size=15, color=hexrgb("FFFFFF"))


RENDER = {
    "cover": s_cover, "cards": s_cards, "statement": s_statement, "proof": s_proof,
    "hero": s_hero, "grid": s_grid, "feature": s_feature, "twoup": s_twoup,
    "phones": s_phones, "app": s_app, "reason": s_reason, "steps": s_steps, "compare": s_compare,
    "pricing": s_pricing, "close": s_close,
}


def build():
    prs = Presentation()
    prs.slide_width = px(W)
    prs.slide_height = px(H)
    blank = prs.slide_layouts[6]

    total = len(SLIDES)
    for i, s in enumerate(SLIDES, 1):
        slide = prs.slides.add_slide(blank)
        RENDER[s["type"]](slide, s)
        if s["type"] not in ("cover", "close"):
            footer(slide, i, total)

    prs.save(OUT)
    print(f"wrote {OUT} — {total} slides")


if __name__ == "__main__":
    build()

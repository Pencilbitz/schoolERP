#!/usr/bin/env python3
"""Render deck.SLIDES to a print-ready HTML file.

Each slide is exactly 1280x720 CSS px (13.333in x 7.5in at 96dpi), which is
PowerPoint's 16:9 page — so the PDF Chrome prints from this and the .pptx the
other renderer builds are the same shape, page for page.
"""

import html
import os
import sys

import importlib

_mod = importlib.import_module(sys.argv[5] if len(sys.argv) > 5 else "deck")
SLIDES = _mod.SLIDES
from deck import BRAND, FOOT, TONE_COLOR

OUT = sys.argv[1]
LOGO = sys.argv[2]
GLYPHS = sys.argv[3]
MARK = sys.argv[4]

W, H = 1280, 720


def c(key):
    return "#" + BRAND[key]


def e(s):
    return html.escape(s).replace("\n", "<br>")


def mascot(s):
    """The robot, top-right. Used where the claim is about service rather than a
    screen, so the slide still carries an image instead of reading as a wall."""
    if not s.get("mascot"):
        return ""
    return f'<img class="slide-mascot" src="img/mascot.png" alt="" style="height:{s["mascot"]}px">'


def kicker(s):
    return f'<p class="kicker">{e(s)}</p>'


# ── slide renderers ──────────────────────────────────────────────────────────

def cover(s):
    return f"""
    <div class="cover">
      <div class="cover-glow"></div>
      <div class="cover-left">
        <div class="brandline">
          <img src="{MARK}" alt="">
          <div><strong>schoolradar</strong><span>Smarter schools. Brighter tomorrow.</span></div>
        </div>
        <p class="cover-kicker">{e(s['kicker'])}</p>
        <h1 class="cover-title">{e(s['title'])}</h1>
        <p class="cover-sub">{e(s['sub'])}</p>
        <div class="cover-chips">
          {''.join(f'<span class="chip">{e(x)}</span>' for x in s['chips'])}
        </div>
      </div>
      <div class="cover-shot"><img src="img/{s['shot']}" alt=""></div>
      <img class="cover-robot" src="img/mascot.png" alt="">
      <div class="cover-foot">{e(FOOT)}</div>
    </div>"""


def cards(s):
    items = []
    for card in s["cards"]:
        col = "#" + TONE_COLOR[card["tone"]]
        items.append(f"""
        <div class="card" style="--accent:{col}">
          <span class="card-tag">{e(card['tag'])}</span>
          <h3>{e(card['title'])}</h3>
          <p>{e(card['body'])}</p>
        </div>""")
    foot = f'<p class="cards-foot">{e(s["foot"])}</p>' if s.get("foot") else ""
    shot = s.get("shot")
    body = f"""
      <div class="cards-main">
        <div class="card-row">{''.join(items)}</div>
        <div class="cards-visual"><img src="img/{shot}" alt=""></div>
      </div>""" if shot else f'<div class="card-row">{"".join(items)}</div>'
    return f"""
    <div class="pad cards{' has-shot' if shot else ''}">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <p class="lead">{e(s['lead'])}</p>
      {body}
      {foot}
      {mascot(s)}
    </div>"""


def statement(s):
    body = "".join(f"<p>{e(p)}</p>" for p in s["body"])
    pil = "".join(f"""
      <div class="pillar">
        <h4>{e(p['title'])}</h4>
        <p>{e(p['body'])}</p>
      </div>""" for p in s["pillars"])
    flow = "".join(
        f'<span class="flow-step">{e(x)}</span>'
        + ('<span class="flow-arrow"></span>' if i < len(s["flow"]) - 1 else '')
        for i, x in enumerate(s["flow"]))
    return f"""
    <div class="pad">
      {kicker(s['kicker'])}
      <h2 class="title big">{e(s['title'])}</h2>
      <div class="statement-body">{body}</div>
      <div class="flow">{flow}</div>
      <div class="pillar-row">{pil}</div>
      {mascot(s)}
    </div>"""


def proof(s):
    figs = "".join(f"""
      <div class="fig">
        <div class="fig-value">{e(f['value'])}</div>
        <div class="fig-label">{e(f['label'])}</div>
        <p>{e(f['note'])}</p>
      </div>""" for f in s["figures"])
    return f"""
    <div class="pad">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <div class="fig-row">{figs}</div>
      {mascot(s)}
    </div>"""


def hero(s):
    pts = "".join(f"<li>{e(p)}</li>" for p in s["points"])
    return f"""
    <div class="pad hero">
      <div class="hero-head">
        <div>
          {kicker(s['kicker'])}
          <h2 class="title">{e(s['title'])}</h2>
        </div>
        <ul class="hero-points">{pts}</ul>
      </div>
      <div class="hero-shot"><img src="img/{s['shot']}" alt=""></div>
    </div>"""


def grid(s):
    tiles = "".join(f"""
      <div class="tile">
        <img src="{GLYPHS}/{g}.png" alt="">
        <div>
          <h4>{e(name)}</h4>
          <p>{e(note)}</p>
        </div>
      </div>""" for g, name, note in s["modules"])
    return f"""
    <div class="pad">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <p class="lead">{e(s['lead'])}</p>
      <div class="tile-grid">{tiles}</div>
    </div>"""


def feature(s):
    pts = "".join(f"<li>{e(p)}</li>" for p in s["points"])
    side = "flip" if s.get("flip") else ""
    return f"""
    <div class="pad feature {side}">
      <div class="feature-text">
        {kicker(s['kicker'])}
        <h2 class="title">{e(s['title'])}</h2>
        <p class="lead">{e(s['lead'])}</p>
        <ul class="ticks">{pts}</ul>
      </div>
      <div class="feature-shot"><img src="img/{s['shot']}" alt=""></div>
    </div>"""


def twoup(s):
    panels = "".join(f"""
      <div class="panel">
        <div class="panel-shot"><img src="img/{p['shot']}" alt=""></div>
        <h3>{e(p['title'])}</h3>
        <p>{e(p['body'])}</p>
      </div>""" for p in s["panels"])
    return f"""
    <div class="pad">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <div class="panel-row">{panels}</div>
    </div>"""


def phones(s):
    cls = "phone-row wide" if s.get("wide") else "phone-row"
    shots = "".join(f"""
      <figure>
        <img src="img/{f}" alt="">
        <figcaption>{e(cap)}</figcaption>
      </figure>""" for f, cap in s["shots"])
    return f"""
    <div class="pad">
      <div class="phone-head">
        <div>
          {kicker(s['kicker'])}
          <h2 class="title">{e(s['title'])}</h2>
        </div>
        <p class="lead narrow">{e(s['lead'])}</p>
      </div>
      <div class="{cls}">{shots}</div>
    </div>"""


def app(s):
    pts = "".join(f"<li>{e(p)}</li>" for p in s["points"])
    facts = "".join(f"""
      <div class="fact"><h4>{e(t)}</h4><p>{e(b)}</p></div>""" for t, b in s["facts"])
    return f"""
    <div class="pad">
      <div class="app-top">
        <div class="app-text">
          {kicker(s['kicker'])}
          <h2 class="title">{e(s['title'])}</h2>
          <p class="lead">{e(s['lead'])}</p>
          <ul class="ticks">{pts}</ul>
        </div>
        <div class="app-banner"><img src="img/{s['banner']}" alt=""></div>
      </div>
      <img class="app-robot" src="img/mascot.png" alt="">
      <div class="fact-row">{facts}</div>
    </div>"""


def reason(s):
    """Two shapes. With a screenshot the cards stack to the left of it, because a
    1440-wide capture laid under a full-width row shrinks to a thumbnail. Without
    one the cards sit side by side and chips carry the band."""
    shot = s.get("shot")
    if shot:
        visual = f'<img src="img/{shot}" alt="">'
    else:
        visual = ('<div class="chip-row">'
                  + "".join(f'<span class="rchip">{e(x)}</span>' for x in s["chips"])
                  + "</div>")
    return f"""
    <div class="pad reason{' has-shot' if shot else ''}">
      <p class="kicker">{e('Reason ' + s['n'])} &nbsp;·&nbsp; {e(s['eyebrow'])}</p>
      <h2 class="title reason-title">{e(s['title'])}</h2>
      <div class="reason-main">
        <div class="reason-cards">
          <div class="rcard frust">
            <span class="rlabel">A common ERP frustration</span>
            <p class="rbody">{e(s['frustration'])}</p>
            <div class="rresult"><span>The result</span><p>{e(s['result'])}</p></div>
          </div>
          <div class="rcard appr">
            <span class="rlabel">The SchoolRadar approach</span>
            <p class="rbody">{e(s['approach'])}</p>
          </div>
        </div>
        <div class="reason-visual">{visual}</div>
      </div>
      <p class="rnote">{e(s['note'])}</p>
      {mascot(s)}
    </div>"""


def steps(s):
    items = "".join(f"""
      <div class="step">
        <span class="step-n">{e(st['n'])}</span>
        <h4>{e(st['title'])}</h4>
        <p>{e(st['body'])}</p>
      </div>""" for st in s["steps"])
    shot = s.get("shot")
    body = f"""
      <div class="steps-main">
        <div class="step-grid">{items}</div>
        <div class="steps-visual"><img src="img/{shot}" alt=""></div>
      </div>""" if shot else f'<div class="step-grid">{items}</div>'
    return f"""
    <div class="pad steps{' has-shot' if shot else ''}">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <p class="lead">{e(s['lead'])}</p>
      {body}
      {mascot(s)}
    </div>"""


def compare(s):
    rows = "".join(f"""
      <div class="crow">
        <span class="ctick"></span>
        <div><h4>{e(t)}</h4><p>{e(b)}</p></div>
      </div>""" for t, b in s["rows"])
    shot = s.get("shot")
    body = f"""
      <div class="compare-main">
        <div class="crow-grid">{rows}</div>
        <div class="compare-visual"><img src="img/{shot}" alt=""></div>
      </div>""" if shot else f'<div class="crow-grid">{rows}</div>'
    return f"""
    <div class="pad compare{' has-shot' if shot else ''}">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      {body}
      {mascot(s)}
    </div>"""


def pricing(s):
    terms = "".join(f"""
      <div class="term">
        <h4>{e(t['title'])}</h4>
        <p>{e(t['body'])}</p>
      </div>""" for t in s["terms"])
    notes = "".join(f"<li>{e(n)}</li>" for n in s["notes"])
    return f"""
    <div class="pad">
      {kicker(s['kicker'])}
      <h2 class="title">{e(s['title'])}</h2>
      <p class="lead">{e(s['lead'])}</p>
      <div class="term-row">{terms}</div>
      <div class="formula">{e(s['formula'])}</div>
      <ul class="notes">{notes}</ul>
      {mascot(s)}
    </div>"""


def close(s):
    acts = "".join(f"""
      <div class="act">
        <h4>{e(a['title'])}</h4>
        <p>{e(a['body'])}</p>
      </div>""" for a in s["actions"])
    con = "".join(f"""
      <div class="con"><span>{e(k)}</span><strong>{e(v)}</strong></div>"""
                  for k, v in s["contact"])
    return f"""
    <div class="closing">
      <div class="cover-glow"></div>
      <div class="close-inner">
        <p class="cover-kicker">{e(s['kicker'])}</p>
        <h1 class="cover-title">{e(s['title'])}</h1>
        <p class="cover-sub">{e(s['body'])}</p>
        <div class="act-row">{acts}</div>
        <div class="con-row">{con}</div>
      </div>
      <img class="close-robot" src="img/mascot.png" alt="SchoolRadar">
    </div>"""


RENDER = {
    "cover": cover, "cards": cards, "statement": statement, "proof": proof,
    "hero": hero, "grid": grid, "feature": feature, "twoup": twoup,
    "phones": phones, "app": app, "reason": reason, "steps": steps, "compare": compare, "pricing": pricing,
    "close": close,
}

CSS = f"""
@page {{ size: {W}px {H}px; margin: 0; }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
html, body {{ background: {c('wash')}; }}
body {{
  font-family: 'Avenir Next', 'Helvetica Neue', Helvetica, Arial, sans-serif;
  color: {c('ink')};
  -webkit-font-smoothing: antialiased;
  text-rendering: geometricPrecision;
}}
.slide {{
  position: relative; width: {W}px; height: {H}px; overflow: hidden;
  background:
    radial-gradient(900px 520px at 88% -12%, rgba(15,157,110,.10), transparent 62%),
    radial-gradient(680px 420px at -8% 108%, rgba(21,101,192,.07), transparent 60%),
    {c('wash')};
  page-break-after: always; break-after: page;
}}
.slide:last-child {{ page-break-after: auto; break-after: auto; }}

.pad {{ padding: 54px 64px 66px; height: 100%; display: flex; flex-direction: column; }}

.kicker {{
  font-size: 13px; font-weight: 600; letter-spacing: .14em; text-transform: uppercase;
  color: {c('brand_dk')}; margin-bottom: 12px; display: flex; align-items: center; gap: 10px;
}}
.kicker::before {{
  content: ''; width: 24px; height: 3px; border-radius: 2px;
  background: linear-gradient(90deg, {c('brand')}, {c('lime')});
}}
.title {{ font-size: 40px; line-height: 1.1; font-weight: 600; letter-spacing: -.016em; }}
.title.big {{ font-size: 48px; }}
.lead {{
  font-size: 16.5px; line-height: 1.52; color: {c('muted')};
  max-width: 860px; margin-top: 14px;
}}
.lead.narrow {{ max-width: 430px; margin-top: 0; font-size: 15px; }}

/* footer */
.foot {{
  position: absolute; left: 64px; right: 64px; bottom: 24px;
  display: flex; justify-content: space-between; align-items: center;
  font-size: 10.5px; color: {c('muted')}; opacity: .78;
  border-top: 1px solid {c('line')}; padding-top: 10px;
}}
.foot strong {{ font-weight: 600; color: {c('brand_dk')}; }}

/* ── cover ───────────────────────────────────────────────────────────── */
.cover, .closing {{
  position: relative; width: 100%; height: 100%; overflow: hidden;
  background: linear-gradient(135deg, #07301F 0%, {c('deep')} 46%, #0D7A58 100%);
  color: #fff;
}}
.cover-glow {{
  position: absolute; inset: 0;
  background:
    radial-gradient(620px 380px at 78% 8%, rgba(123,214,60,.22), transparent 62%),
    radial-gradient(520px 420px at 6% 96%, rgba(21,101,192,.30), transparent 64%);
}}
.cover-left {{ position: absolute; left: 64px; top: 70px; width: 560px; z-index: 2; }}
.brandline {{ display: flex; align-items: center; gap: 13px; margin-bottom: 32px; }}
.brandline img {{ height: 50px; width: 50px; }}
.brandline strong {{
  display: block; font-size: 25px; font-weight: 600; letter-spacing: -.012em;
  color: #fff; line-height: 1.05;
}}
.brandline span {{
  display: block; font-size: 10px; letter-spacing: .20em; text-transform: uppercase;
  color: {c('lime')}; margin-top: 4px;
}}
.cover-kicker {{
  font-size: 12.5px; font-weight: 600; letter-spacing: .16em; text-transform: uppercase;
  color: {c('lime')}; margin-bottom: 14px;
}}
.cover-title {{ font-size: 54px; line-height: 1.06; font-weight: 600; letter-spacing: -.022em; }}
.cover-sub {{
  font-size: 16.5px; line-height: 1.55; margin-top: 20px; color: rgba(255,255,255,.84);
  max-width: 520px;
}}
.cover-chips {{ display: flex; flex-wrap: wrap; gap: 9px; margin-top: 28px; }}
.chip {{
  font-size: 12.5px; font-weight: 500; padding: 7px 14px; border-radius: 999px;
  background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.22);
  color: rgba(255,255,255,.94);
}}
.cover-shot {{ position: absolute; right: -140px; top: 108px; width: 760px; z-index: 1; }}
.cover-shot img {{ width: 100%; display: block; }}
.cover-robot {{
  position: absolute; left: 64px; bottom: 58px; height: 196px; z-index: 3;
  filter: drop-shadow(0 18px 26px rgba(0,0,0,.42));
}}
.app-robot {{
  position: absolute; right: 168px; bottom: 182px; height: 178px;
  filter: drop-shadow(0 14px 22px rgba(12,36,28,.26));
}}
.close-robot {{
  position: absolute; right: 104px; bottom: 56px; height: 292px; z-index: 2;
  filter: drop-shadow(0 20px 30px rgba(0,0,0,.42));
}}
.cover-foot {{
  position: absolute; left: 252px; bottom: 34px; z-index: 2;
  font-size: 11.5px; color: rgba(255,255,255,.62); letter-spacing: .03em;
}}

/* ── cards ───────────────────────────────────────────────────────────── */
.card-row {{ display: flex; gap: 16px; margin: auto 0; align-items: stretch; }}
.card {{
  flex: 1; background: #fff; border-radius: 16px; padding: 24px 22px 22px;
  border: 1px solid {c('line')}; position: relative; overflow: hidden;
  box-shadow: 0 1px 2px rgba(12,36,28,.04), 0 14px 30px -22px rgba(12,36,28,.30);
}}
.card::before {{
  content: ''; position: absolute; left: 0; top: 0; width: 100%; height: 4px;
  background: var(--accent);
}}
.card-tag {{
  display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: .1em;
  color: var(--accent); margin-bottom: 12px;
}}
.card h3 {{ font-size: 18.5px; font-weight: 600; line-height: 1.25; margin-bottom: 10px; }}
.card p {{ font-size: 14px; line-height: 1.52; color: {c('muted')}; }}
.cards-foot {{
  margin-top: 20px; font-size: 13.5px; color: {c('muted')};
  padding-left: 14px; border-left: 3px solid {c('brand')};
}}

/* ── statement ───────────────────────────────────────────────────────── */
.statement-body {{ margin-top: 22px; max-width: 880px; }}
.statement-body p {{ font-size: 17px; line-height: 1.58; color: {c('muted')}; margin-bottom: 12px; }}
.statement-body p:first-child {{
  font-size: 20px; color: {c('ink')}; font-weight: 500; line-height: 1.45;
}}
.pillar-row {{ display: flex; gap: 18px; }}
.flow {{ display: flex; align-items: center; gap: 12px; margin: auto 0; flex-wrap: nowrap; }}
.flow-step {{
  flex: 1; background: #fff; border: 1px solid {c('line')}; border-radius: 999px;
  padding: 13px 18px; font-size: 13.5px; font-weight: 500; text-align: center;
  box-shadow: 0 10px 22px -20px rgba(12,36,28,.45);
}}
.flow-arrow {{
  width: 20px; height: 2px; flex-shrink: 0; position: relative;
  background: {c('brand')}; opacity: .55;
}}
.flow-arrow::after {{
  content: ''; position: absolute; right: -1px; top: -3px; width: 7px; height: 7px;
  border-top: 2px solid {c('brand')}; border-right: 2px solid {c('brand')};
  transform: rotate(45deg);
}}
.pillar {{
  flex: 1; background: #fff; border: 1px solid {c('line')}; border-radius: 16px;
  padding: 22px 20px; border-top: 4px solid {c('brand')};
  box-shadow: 0 14px 30px -24px rgba(12,36,28,.35);
}}
.pillar:nth-child(2) {{ border-top-color: {c('blue')}; }}
.pillar:nth-child(3) {{ border-top-color: {c('amber')}; }}
.pillar h4 {{ font-size: 16px; font-weight: 600; margin-bottom: 8px; }}
.pillar p {{ font-size: 13.5px; line-height: 1.5; color: {c('muted')}; }}

/* ── proof ───────────────────────────────────────────────────────────── */
.fig-row {{ display: flex; gap: 18px; margin: auto 0; align-items: stretch; }}
.fig {{
  flex: 1; background: #fff; border: 1px solid {c('line')}; border-radius: 18px;
  padding: 34px 26px; display: flex; flex-direction: column;
  box-shadow: 0 1px 2px rgba(12,36,28,.04), 0 18px 38px -26px rgba(12,36,28,.34);
}}
.fig-value {{
  font-size: 62px; font-weight: 600; letter-spacing: -.03em; line-height: 1;
  background: linear-gradient(135deg, {c('brand')}, {c('blue')});
  -webkit-background-clip: text; background-clip: text; color: transparent;
}}
.fig-label {{
  font-size: 15px; font-weight: 600; margin-top: 14px; padding-bottom: 14px;
  border-bottom: 1px solid {c('line')};
}}
.fig p {{ font-size: 13.5px; line-height: 1.5; color: {c('muted')}; margin-top: 14px; }}

/* ── hero ────────────────────────────────────────────────────────────── */
.hero {{ padding-bottom: 0; }}
.hero-head {{ display: flex; justify-content: space-between; align-items: flex-start; gap: 40px; }}
.hero-points {{ list-style: none; width: 540px; padding-top: 6px; }}
.hero-points li {{
  font-size: 13.5px; line-height: 1.5; color: {c('muted')}; padding-left: 20px;
  margin-bottom: 9px; position: relative;
}}
.hero-points li::before {{
  content: ''; position: absolute; left: 0; top: 7px; width: 7px; height: 7px;
  border-radius: 50%; background: {c('brand')};
}}
.hero-shot {{ margin-top: 10px; width: 1060px; align-self: center; }}
.hero-shot img {{ width: 100%; display: block; }}

/* ── module grid ─────────────────────────────────────────────────────── */
.tile-grid {{
  display: grid; grid-template-columns: repeat(4, 1fr); gap: 11px; margin: auto 0;
}}
.tile {{
  background: #fff; border: 1px solid {c('line')}; border-radius: 13px;
  padding: 13px 14px; display: flex; align-items: center; gap: 11px;
  box-shadow: 0 10px 22px -20px rgba(12,36,28,.40);
}}
.tile img {{ width: 36px; height: 36px; flex-shrink: 0; }}
.tile h4 {{ font-size: 13.5px; font-weight: 600; line-height: 1.2; }}
.tile p {{ font-size: 11px; line-height: 1.35; color: {c('muted')}; margin-top: 3px; }}

/* ── feature ─────────────────────────────────────────────────────────── */
.feature {{ flex-direction: row; align-items: center; gap: 44px; }}
.feature.flip {{ flex-direction: row-reverse; }}
.feature-text {{ width: 452px; flex-shrink: 0; }}
.feature .title {{ font-size: 36px; }}
.feature-shot {{ flex: 1; }}
.feature-shot img {{ width: 100%; display: block; }}
.ticks {{ list-style: none; margin-top: 22px; }}
.ticks li {{
  font-size: 13.8px; line-height: 1.46; color: {c('ink')}; padding-left: 26px;
  margin-bottom: 13px; position: relative;
}}
.ticks li::before {{
  content: ''; position: absolute; left: 0; top: 1px; width: 17px; height: 17px;
  border-radius: 50%; background: {c('wash2')};
  border: 1px solid rgba(15,157,110,.35);
}}
.ticks li::after {{
  content: ''; position: absolute; left: 5.5px; top: 6px; width: 6px; height: 3px;
  border-left: 2px solid {c('brand_dk')}; border-bottom: 2px solid {c('brand_dk')};
  transform: rotate(-45deg);
}}

/* ── two up ──────────────────────────────────────────────────────────── */
.panel-row {{ display: flex; gap: 28px; margin: auto 0; align-items: flex-start; }}
.panel {{ flex: 1; display: flex; flex-direction: column; }}
.panel-shot img {{ width: 100%; display: block; }}
.panel h3 {{ font-size: 19px; font-weight: 600; margin-top: 6px; }}
.panel p {{ font-size: 13.5px; line-height: 1.5; color: {c('muted')}; margin-top: 8px; }}

/* ── phones ──────────────────────────────────────────────────────────── */
.phone-head {{ display: flex; justify-content: space-between; align-items: flex-end; gap: 40px; }}
.phone-row {{
  display: flex; gap: 8px; margin: auto 0;
  align-items: flex-start; justify-content: center;
}}
.phone-row figure {{ width: 185px; text-align: center; }}
.phone-row.wide figure {{ width: 238px; }}
.phone-row img {{ width: 100%; display: block; }}
.phone-row figcaption {{
  font-size: 12px; font-weight: 500; color: {c('muted')}; margin-top: -10px;
}}

/* ── the app ─────────────────────────────────────────────────────────── */
.app-top {{ display: flex; gap: 40px; align-items: flex-start; margin-bottom: 26px; }}
.app-text {{ width: 580px; flex-shrink: 0; }}
.app-text .title {{ font-size: 36px; }}
.app-text .lead {{ font-size: 15.5px; max-width: 560px; }}
.app-text .ticks li {{ margin-bottom: 10px; font-size: 13.5px; }}
.app-banner {{ flex: 1; padding-top: 34px; }}
.app-banner img {{
  width: 100%; display: block; border-radius: 16px;
  box-shadow: 0 1px 2px rgba(12,36,28,.06), 0 22px 44px -28px rgba(12,36,28,.50);
}}
.fact-row {{ display: flex; gap: 14px; margin-top: auto; }}
.fact {{
  flex: 1; background: #fff; border: 1px solid {c('line')}; border-radius: 14px;
  padding: 18px 18px 20px; border-top: 3px solid {c('brand')};
  box-shadow: 0 12px 26px -24px rgba(12,36,28,.40);
}}
.fact:nth-child(2) {{ border-top-color: {c('blue')}; }}
.fact:nth-child(3) {{ border-top-color: {c('amber')}; }}
.fact:nth-child(4) {{ border-top-color: {c('lime')}; }}
.fact h4 {{ font-size: 15px; font-weight: 600; margin-bottom: 6px; }}
.fact p {{ font-size: 12.5px; line-height: 1.45; color: {c('muted')}; }}

/* ── reason (the switching deck) ─────────────────────────────────────── */
.reason-title {{ font-size: 36px; }}
.reason-main {{ display: flex; flex-direction: column; margin: auto 0; }}
.reason-cards {{ display: flex; gap: 22px; margin-top: 20px; }}
.reason-visual {{ margin-top: 24px; display: flex; justify-content: center; }}
.reason.has-shot .reason-main {{ flex-direction: row; gap: 32px; align-items: center; }}
.reason.has-shot .reason-cards {{
  flex-direction: column; width: 476px; flex-shrink: 0; gap: 14px; margin-top: 0;
}}
.reason.has-shot .reason-visual {{ margin-top: 0; flex: 1; min-width: 0; }}
.reason.has-shot .reason-visual img {{ width: 100%; display: block; }}
.reason.has-shot .rbody {{ font-size: 13.6px; }}
.reason.has-shot .rresult p {{ font-size: 12.6px; }}
.rcard {{ flex: 1; border-radius: 16px; padding: 20px 22px 22px; }}
.rcard.frust {{ background: #FDF4F2; border: 1px solid #F0D9D4; border-left: 4px solid {c('rose')}; }}
.rcard.appr {{ background: {c('wash2')}; border: 1px solid {c('line')}; border-left: 4px solid {c('brand')}; }}
.rlabel {{
  display: block; font-size: 10.5px; font-weight: 700; letter-spacing: .13em;
  text-transform: uppercase; margin-bottom: 10px;
}}
.frust .rlabel {{ color: {c('rose')}; }}
.appr .rlabel {{ color: {c('brand_dk')}; }}
.rbody {{ font-size: 14.5px; line-height: 1.5; color: {c('ink')}; font-weight: 500; }}
.appr .rbody {{ font-weight: 400; color: {c('ink')}; }}
.rresult {{ margin-top: 13px; padding-top: 12px; border-top: 1px dashed #E3C9C3; }}
.rresult span {{
  display: block; font-size: 10.5px; font-weight: 700; letter-spacing: .13em;
  text-transform: uppercase; color: {c('muted')}; margin-bottom: 5px;
}}
.rresult p {{ font-size: 13.2px; line-height: 1.45; color: {c('muted')}; }}

.chip-row {{ display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; }}
.rchip {{
  background: #fff; border: 1px solid {c('line')}; border-radius: 999px;
  padding: 12px 22px; font-size: 13.5px; font-weight: 500; color: {c('ink')};
  box-shadow: 0 10px 22px -20px rgba(12,36,28,.45);
}}

.rnote {{
  font-size: 12px; line-height: 1.45; color: {c('muted')};
  padding-left: 12px; border-left: 3px solid {c('line')};
}}

/* ── side-by-side variants: a screenshot beside the content ──────────── */
.slide-mascot {{
  position: absolute; right: 58px; top: 44px; z-index: 4;
  filter: drop-shadow(0 16px 24px rgba(12,36,28,.24));
}}
.cards-main, .steps-main, .compare-main {{
  display: flex; gap: 30px; align-items: center; margin: auto 0;
}}
/* with a footnote under it the band cannot also claim the slack, or the note
   lands on top of the page footer */
.cards.has-shot .cards-main {{ margin: 12px 0 0; }}
.cards.has-shot .cards-foot {{ margin-top: auto; }}
.cards.has-shot .card-row {{
  flex-direction: column; width: 468px; flex-shrink: 0; gap: 11px; margin: 0;
}}
.cards.has-shot .card {{ padding: 15px 18px 16px; }}
.cards.has-shot .card h3 {{ font-size: 15.5px; margin-bottom: 6px; }}
.cards.has-shot .card p {{ font-size: 12.6px; line-height: 1.45; }}
.cards.has-shot .card-tag {{ margin-bottom: 7px; }}
.steps.has-shot .step-grid {{
  grid-template-columns: repeat(2, 1fr); width: 500px; flex-shrink: 0;
  gap: 11px; margin: 0;
}}
.steps.has-shot .step {{ padding: 14px 16px; }}
.steps.has-shot .step-n {{ width: 25px; height: 25px; font-size: 12.5px; margin-bottom: 9px; }}
.steps.has-shot .step h4 {{ font-size: 14px; margin-bottom: 5px; }}
.steps.has-shot .step p {{ font-size: 11.8px; line-height: 1.42; }}
.compare.has-shot .crow-grid {{
  grid-template-columns: 1fr; width: 500px; flex-shrink: 0; gap: 13px; margin: 0;
}}
.compare.has-shot .crow h4 {{ font-size: 15px; }}
.compare.has-shot .crow p {{ font-size: 12.4px; }}
.cards-visual, .steps-visual, .compare-visual {{ flex: 1; min-width: 0; }}
.cards-visual img, .steps-visual img, .compare-visual img {{ width: 100%; display: block; }}

/* ── steps ───────────────────────────────────────────────────────────── */
.step-grid {{
  display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin: auto 0;
}}
.step {{
  background: #fff; border: 1px solid {c('line')}; border-radius: 16px; padding: 22px 20px;
  box-shadow: 0 14px 30px -24px rgba(12,36,28,.34);
}}
.step-n {{
  display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; border-radius: 9px; font-size: 14px; font-weight: 600;
  color: #fff; background: linear-gradient(135deg, {c('brand')}, {c('brand_dk')});
  margin-bottom: 13px;
}}
.step h4 {{ font-size: 16px; font-weight: 600; margin-bottom: 7px; }}
.step p {{ font-size: 13.2px; line-height: 1.5; color: {c('muted')}; }}

/* ── compare ─────────────────────────────────────────────────────────── */
.crow-grid {{
  display: grid; grid-template-columns: 1fr 1fr; gap: 18px 34px; margin: auto 0;
}}
.crow {{ display: flex; gap: 14px; align-items: flex-start; }}
.ctick {{
  width: 24px; height: 24px; border-radius: 8px; flex-shrink: 0; position: relative;
  background: linear-gradient(135deg, {c('brand')}, {c('lime')});
}}
.ctick::after {{
  content: ''; position: absolute; left: 7px; top: 8px; width: 8px; height: 4px;
  border-left: 2px solid #fff; border-bottom: 2px solid #fff; transform: rotate(-45deg);
}}
.crow h4 {{ font-size: 16px; font-weight: 600; margin-bottom: 5px; }}
.crow p {{ font-size: 13.2px; line-height: 1.48; color: {c('muted')}; }}

/* ── pricing ─────────────────────────────────────────────────────────── */
.term-row {{ display: flex; gap: 16px; margin-top: auto; }}
.term {{
  flex: 1; background: #fff; border: 1px solid {c('line')}; border-radius: 16px;
  padding: 22px 20px; border-left: 4px solid {c('brand')};
  box-shadow: 0 14px 30px -24px rgba(12,36,28,.34);
}}
.term:nth-child(2) {{ border-left-color: {c('blue')}; }}
.term:nth-child(3) {{ border-left-color: {c('amber')}; }}
.term h4 {{ font-size: 16px; font-weight: 600; margin-bottom: 8px; }}
.term p {{ font-size: 13.2px; line-height: 1.5; color: {c('muted')}; }}
.formula {{
  margin-top: 20px; padding: 18px 22px; border-radius: 14px; text-align: center;
  background: linear-gradient(135deg, #07301F, {c('deep')});
  color: #fff; font-size: 15.5px; font-weight: 500; letter-spacing: .005em;
}}
.notes {{ list-style: none; margin: 18px 0 auto; columns: 2; column-gap: 34px; }}
.notes li {{
  font-size: 12.8px; line-height: 1.5; color: {c('muted')}; padding-left: 16px;
  margin-bottom: 7px; position: relative; break-inside: avoid;
}}
.notes li::before {{
  content: ''; position: absolute; left: 0; top: 7px; width: 5px; height: 5px;
  border-radius: 50%; background: {c('brand')};
}}

/* review helper: deck.html#s7 shows slide 7 alone, on screen only */
@media screen {{
  body:has(.slide:target) .slide {{ display: none; }}
  .slide:target {{ display: block !important; }}
}}

/* ── close ───────────────────────────────────────────────────────────── */
.close-inner {{ position: absolute; left: 64px; top: 92px; width: 740px; z-index: 2; }}
.act-row {{ display: flex; gap: 16px; margin-top: 34px; }}
.act {{
  flex: 1; background: rgba(255,255,255,.10); border: 1px solid rgba(255,255,255,.20);
  border-radius: 14px; padding: 20px;
}}
.act h4 {{ font-size: 16px; font-weight: 600; margin-bottom: 7px; }}
.act p {{ font-size: 13.2px; line-height: 1.48; color: rgba(255,255,255,.80); }}
.con-row {{ display: flex; gap: 46px; margin-top: 40px; }}
.con span {{
  display: block; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase;
  color: {c('lime')}; margin-bottom: 5px;
}}
.con strong {{ font-size: 15px; font-weight: 500; color: #fff; }}
.close-logo {{ position: absolute; right: 96px; bottom: 96px; height: 190px; width: 190px; z-index: 2; opacity: .95; }}
"""


def build():
    out = [
        "<!doctype html><html><head><meta charset='utf-8'>",
        "<title>SchoolRadar — Sales Deck</title>",
        f"<style>{CSS}</style></head><body>",
    ]
    total = len(SLIDES)
    for i, s in enumerate(SLIDES, 1):
        body = RENDER[s["type"]](s)
        dark = s["type"] in ("cover", "close")
        foot = "" if dark else (
            f'<div class="foot"><strong>SchoolRadar</strong>'
            f'<span>{html.escape(FOOT)}</span>'
            f'<span>{i} / {total}</span></div>'
        )
        out.append(f'<section class="slide" id="s{i}">{body}{foot}</section>')
    out.append("</body></html>")

    with open(OUT, "w") as f:
        f.write("\n".join(out))
    print(f"wrote {OUT} — {total} slides")


if __name__ == "__main__":
    build()

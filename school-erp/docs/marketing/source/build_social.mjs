/**
 * Renders the social set — one card per entry in `posts.mjs`, in two shapes.
 *
 *   node docs/marketing/source/build_social.mjs
 *
 *   docs/marketing/social/<nn>-<key>-instagram.png   1080x1350  (4:5 feed)
 *   docs/marketing/social/<nn>-<key>-linkedin.png    1200x1200  (1:1 feed)
 *
 * Both are laid out at 1080 CSS px wide and differ only in height and a few
 * sizes, so the square is not a crop of the portrait — nothing falls off it.
 * The square is rendered at 1.111x, which is where its 1200px comes from.
 *
 * The 4:5 also serves Instagram's square crop and LinkedIn's portrait; the one
 * shape not in here is a 9:16 story. Add a third FORMAT if you want one.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { browser, inlineImages, OUT, outfit } from './kit.mjs';
import { POSTS } from './posts.mjs';

const DIR = path.join(OUT, 'social');
const IMG = 'docs/sales/source/img';

const FORMATS = {
  instagram: { h: 1350, scale: 1, title: 70, point: 34, shotTop: 724, phoneH: 600, robotH: 560 },
  linkedin: { h: 1080, scale: 1200 / 1080, title: 62, point: 32, shotTop: 648, phoneH: 486, robotH: 440 },
};

const e = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const lines = (s) => e(s).split('\n').join('<br>');

const points = (list) =>
  list.map((p) => `<li>${e(p)}</li>`).join('');

/* ── the three layouts ─────────────────────────────────────────────────── */

const lockup = (dark) => `
  <div class="lockup">
    <img src="{{img:public/brand/schoolradar-mark.png:160}}" alt="">
    <div class="word${dark ? ' on-dark' : ''}">school<span>radar</span></div>
  </div>`;

function launch(post) {
  return `
  <div class="card dark">
    <svg class="arcs" viewBox="0 0 400 400" fill="none">
      <g stroke="rgba(255,255,255,0.09)" stroke-width="1.2">
        <circle cx="200" cy="200" r="88"/><circle cx="200" cy="200" r="130"/>
        <circle cx="200" cy="200" r="172"/><circle cx="200" cy="200" r="214"/>
      </g>
    </svg>
    <div class="pad">
      ${lockup(true)}
      <div class="pill"><i></i>${e(post.module)}</div>
      <h1 class="on-dark">${lines(post.title)}</h1>
      <ul class="chips">${points(post.points)}</ul>
    </div>
    <img class="robot" src="{{img:public/brand/mascot-robot-graduate.png:900}}" alt="">
    <div class="band dark-band">
      <span>www.schoolradar.in</span>
      <span class="right">A platform by <b>EduOrbiq</b></span>
    </div>
  </div>`;
}

function withShot(post) {
  return `
  <div class="card">
    <svg class="arcs light" viewBox="0 0 400 400" fill="none">
      <g stroke="#DCEDE4" stroke-width="1.2">
        <circle cx="200" cy="200" r="88"/><circle cx="200" cy="200" r="130"/>
        <circle cx="200" cy="200" r="172"/><circle cx="200" cy="200" r="214"/>
      </g>
    </svg>
    <div class="pad">
      ${lockup(false)}
      <div class="module">
        <img src="{{img:public/nav-3d/${post.icon}.png}}" alt="">
        <span>${e(post.module)}</span>
      </div>
      <h1>${lines(post.title)}</h1>
      <ul class="points">${points(post.points)}</ul>
    </div>
    <img class="shot" src="{{img:${IMG}/${post.shot}}}" alt="">
    <div class="band">
      <span>www.schoolradar.in</span>
      <span class="right">Book a free demo</span>
    </div>
  </div>`;
}

function withPhone(post) {
  return `
  <div class="card phone-card">
    <svg class="arcs light" viewBox="0 0 400 400" fill="none">
      <g stroke="#DCEDE4" stroke-width="1.2">
        <circle cx="200" cy="200" r="88"/><circle cx="200" cy="200" r="130"/>
        <circle cx="200" cy="200" r="172"/><circle cx="200" cy="200" r="214"/>
      </g>
    </svg>
    <div class="pad">
      ${lockup(false)}
      <div class="module">
        <img src="{{img:public/nav-3d/${post.icon}.png}}" alt="">
        <span>${e(post.module)}</span>
      </div>
      <h1>${lines(post.title)}</h1>
      <ul class="points narrow">${points(post.points)}</ul>
      ${post.note ? `<p class="note">${e(post.note)}</p>` : ''}
    </div>
    <img class="phone" src="{{img:${IMG}/${post.shot}}}" alt="">
    <div class="band">
      <span>www.schoolradar.in</span>
      <span class="right">Free on Android</span>
    </div>
  </div>`;
}

/* ── the one stylesheet both shapes use ────────────────────────────────── */

const css = (f) => `
:root {
  --ink:#0C241C; --deep:#0B5F46; --brand:#0F9D6E; --lime:#7BD63C; --blue:#1565C0;
  --muted:#526F63; --line:#D6E5DD; --wash2:#E7F1EC;
}
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:Outfit,'Avenir Next',Helvetica,Arial,sans-serif; -webkit-font-smoothing:antialiased; color:var(--ink); }

.card {
  position:relative; width:1080px; height:${f.h}px; overflow:hidden;
  background:
    radial-gradient(110% 60% at 88% -6%, #EDF6F1 0%, rgba(237,246,241,0) 58%),
    linear-gradient(180deg,#F7FBF9 0%,#FFFFFF 40%);
}
.card.dark { background:linear-gradient(140deg,#0B5F46 0%,#0C241C 62%); }

.arcs { position:absolute; top:-340px; right:-300px; width:900px; height:900px; }

.pad { position:relative; padding:66px 72px 0; }

.lockup { display:flex; align-items:center; gap:16px; }
.lockup img { width:64px; height:64px; display:block; }
.word { font-size:38px; font-weight:700; letter-spacing:-0.035em; }
.word span { color:var(--brand); }
.word.on-dark { color:#fff; }
.word.on-dark span { color:var(--lime); }

.module {
  display:inline-flex; align-items:center; gap:16px;
  margin-top:52px; padding:12px 26px 12px 14px;
  background:#fff; border:1px solid var(--line); border-radius:999px;
}
.module img { width:52px; height:52px; display:block; }
.module span { font-size:28px; font-weight:600; letter-spacing:0.14em; text-transform:uppercase; }

.pill {
  display:inline-flex; align-items:center; gap:12px;
  margin-top:56px; padding:13px 30px 13px 22px; border-radius:999px;
  background:rgba(255,255,255,0.1); border:1px solid rgba(255,255,255,0.22);
  color:#fff; font-size:27px; font-weight:600; letter-spacing:0.26em; text-transform:uppercase;
}
.pill i { width:13px; height:13px; border-radius:50%; background:var(--lime); }

h1 {
  margin-top:34px;
  font-size:${f.title}px; font-weight:700; line-height:1.02; letter-spacing:-0.03em;
}
h1.on-dark { color:#fff; margin-top:40px; font-size:${f.title + 8}px; }

.points { list-style:none; margin-top:36px; }
.points.narrow { max-width:600px; }
.points li {
  position:relative; padding-left:34px; margin-top:18px;
  font-size:${f.point}px; line-height:1.4; font-weight:400; color:var(--muted);
  max-width:900px;
}
.points li::before {
  content:''; position:absolute; left:0; top:${Math.round(f.point * 0.52)}px;
  width:13px; height:13px; border-radius:50%; background:var(--brand);
}
.note {
  max-width:600px; margin-top:34px; padding-top:24px; border-top:1px solid var(--line);
  font-size:${f.point - 3}px; line-height:1.4; font-weight:500; color:var(--ink);
}

.chips { list-style:none; display:flex; flex-wrap:wrap; gap:14px; margin-top:48px; max-width:660px; }
.chips li {
  padding:14px 28px; border-radius:999px;
  background:rgba(255,255,255,0.09); border:1px solid rgba(255,255,255,0.2);
  color:#fff; font-size:${f.point}px; font-weight:500;
}

.shot {
  position:absolute; left:72px; top:${f.shotTop}px; width:936px;
}
.phone { position:absolute; right:84px; bottom:120px; height:${f.phoneH}px; }
.robot { position:absolute; right:40px; bottom:72px; height:${f.robotH}px; }

.band {
  position:absolute; left:0; right:0; bottom:0; height:92px;
  display:flex; align-items:center; justify-content:space-between;
  padding:0 72px;
  background:linear-gradient(104deg,#0B5F46 0%,#0C241C 76%);
  color:rgba(255,255,255,0.86); font-size:30px; font-weight:500;
}
.band::before {
  content:''; position:absolute; top:0; left:0; right:0; height:4px;
  background:linear-gradient(90deg,var(--blue),var(--brand) 46%,var(--lime));
}
.band .right { color:#fff; font-weight:600; }
.band .right b { font-weight:700; }
.band.dark-band { background:rgba(0,0,0,0.26); }
`;

const page = (post, f, font) => `<!doctype html><meta charset="utf-8">
<style>${font}${css(f)}</style>
${post.kind === 'launch' ? launch(post) : post.kind === 'phone' ? withPhone(post) : withShot(post)}`;

/* ── render ────────────────────────────────────────────────────────────── */

async function main() {
  await mkdir(DIR, { recursive: true });
  const font = await outfit();
  const chrome = await browser();

  try {
    const tab = await chrome.newPage();
    tab.on('pageerror', (err) => console.error('  page error:', err.message));

    for (const [i, post] of POSTS.entries()) {
      const n = String(i + 1).padStart(2, '0');
      for (const [name, f] of Object.entries(FORMATS)) {
        const html = await inlineImages(page(post, f, font));
        const tmp = path.join(DIR, `.${post.key}-${name}.html`);
        await writeFile(tmp, html);
        await tab.setViewport({ width: 1080, height: f.h, deviceScaleFactor: f.scale });
        await tab.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
        await tab.evaluateHandle('document.fonts.ready');
        await tab.screenshot({
          path: path.join(DIR, `${n}-${post.key}-${name}.png`),
          clip: { x: 0, y: 0, width: 1080, height: f.h },
        });
        await writeFile(tmp, '');
        await (await import('node:fs/promises')).unlink(tmp);
      }
      console.log(`  ${n} ${post.key}`);
    }
  } finally {
    await chrome.close();
  }

  console.log(`built ${POSTS.length * 2} cards in docs/marketing/social/`);
}

await main();

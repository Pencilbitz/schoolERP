/**
 * The launch poster, reflowed for Instagram.
 *
 *   node docs/marketing/source/build_poster_social.mjs
 *
 *   docs/marketing/SchoolRadar-Launch-Poster-instagram.png   1080x1350 (4:5)
 *   docs/marketing/SchoolRadar-Launch-Poster-story.png       1080x1920 (9:16)
 *
 * Not a scaled A3. The print poster is 1:1.41 and reads from two metres; a feed
 * post is 1:1.25 and reads from a hand, so the type is far larger relative to
 * the page and the sixteen modules lose their labels in the 4:5 — at feed size
 * a 20px label is unreadable, and the icons are recognisable without it. The
 * 9:16 story is tall enough to keep the labelled grid, so it does.
 */

import { writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import QRCode from 'qrcode';
import { browser, inlineImages, OUT, outfit } from './kit.mjs';

const IMG = 'docs/sales/source/img';
const SITE = 'https://www.schoolradar.in';

const MODULES = [
  ['admission', 'Admission'], ['students', 'Students'],
  ['attendance', 'Attendance'], ['fees', 'Fees'],
  ['exams', 'Examinations'], ['transport', 'Transport'],
  ['communication', 'Notices'], ['chat', 'Chat'],
  ['staff', 'Staff Room'], ['payroll', 'Payroll'],
  ['front-office', 'Front Desk'], ['library', 'Library'],
  ['inventory', 'Inventory'], ['purchases', 'Purchases'],
  ['transactions', 'Transactions'], ['health', 'Health'],
];

/**
 * Every number is measured against the height, not scaled from the A3: at 4:5
 * the sixteen modules only fit as a strip of icons, at 9:16 they fit labelled.
 * Change one and check the last block still clears the band — there is no
 * overflow warning, the band simply draws over whatever ran long.
 */
const FORMATS = {
  // The 4:5 drops the pitch line (`lead: false`). At this type size it cost
  // 120px, which is the difference between a readable headline and a readable
  // screenshot — the chips and the module strip say the same thing anyway.
  instagram: {
    h: 1350, labels: false, lead: false, pad: 62, mark: 80, word: 50, tag: 18,
    pillTop: 36, pill: 29, h1Top: 26, h1: 96, subTop: 24, sub: 39, subW: 960,
    chipTop: 30, chip: 28, shotTop: 36, shotH: 390, winW: 575,
    modTop: 28, modHead: 36, strip: 58, band: 200, bandH3: 50, qr: 148,
  },
  story: {
    h: 1920, labels: true, lead: true, pad: 70, mark: 92, word: 58, tag: 21,
    pillTop: 44, pill: 33, h1Top: 32, h1: 114, subTop: 36, sub: 42, subW: 980,
    chipTop: 38, chip: 28, shotTop: 44, shotH: 360, winW: 531,
    modTop: 36, modHead: 44, strip: 58, band: 240, bandH3: 58, qr: 180,
  },
};

const icons = (labels) =>
  labels
    ? `<div class="grid">${MODULES.map(([g, name]) => `
        <div class="mod"><img src="{{img:public/nav-3d/${g}.png}}" alt=""><span>${name.replace(/&/g, '&amp;')}</span></div>`).join('')}</div>`
    : `<div class="strip">${MODULES.map(([g]) => `<img src="{{img:public/nav-3d/${g}.png}}" alt="">`).join('')}</div>`;

const page = (f, font, qr) => `<!doctype html><meta charset="utf-8">
<style>
${font}
:root {
  --ink:#0C241C; --deep:#0B5F46; --brand:#0F9D6E; --lime:#7BD63C; --blue:#1565C0;
  --muted:#526F63; --line:#D6E5DD;
}
* { margin:0; padding:0; box-sizing:border-box; }
body { font-family:Outfit,'Avenir Next',Helvetica,Arial,sans-serif; -webkit-font-smoothing:antialiased; color:var(--ink); }

.card {
  position:relative; width:1080px; height:${f.h}px; overflow:hidden;
  background:
    radial-gradient(110% 56% at 88% -6%, #EDF6F1 0%, rgba(237,246,241,0) 58%),
    linear-gradient(180deg,#F7FBF9 0%,#FFFFFF 38%);
}
.arcs { position:absolute; top:${f.labels ? -360 : -330}px; right:-300px; width:900px; height:900px; }
.pad { position:relative; padding:${f.pad}px 60px 0; }

.lockup { display:flex; align-items:center; gap:18px; }
.lockup img { width:${f.mark}px; height:${f.mark}px; display:block; }
.word { font-size:${f.word}px; font-weight:700; letter-spacing:-0.035em; line-height:1; }
.word span { color:var(--brand); }
.tag {
  margin-top:6px; font-size:${f.tag}px; font-weight:500;
  letter-spacing:0.26em; text-transform:uppercase; color:var(--muted);
}

.pill {
  display:inline-flex; align-items:center; gap:14px;
  margin-top:${f.pillTop}px; padding:15px 34px 15px 24px; border-radius:999px;
  background:var(--brand); color:#fff;
  font-size:${f.pill}px; font-weight:600; letter-spacing:0.26em; text-transform:uppercase;
}
.pill i { width:14px; height:14px; border-radius:50%; background:var(--lime); }

h1 {
  margin-top:${f.h1Top}px;
  font-size:${f.h1}px; font-weight:700; line-height:0.99; letter-spacing:-0.035em;
}
h1 .grad {
  background:linear-gradient(96deg,var(--blue) 0%,var(--brand) 46%,var(--lime) 100%);
  -webkit-background-clip:text; background-clip:text; color:transparent;
}

.sub {
  margin-top:${f.subTop}px; max-width:${f.subW}px;
  font-size:${f.sub}px; font-weight:400; line-height:1.42; color:var(--muted);
}
.sub b { color:var(--ink); font-weight:600; }

.chips { display:flex; flex-wrap:wrap; gap:14px; margin-top:${f.chipTop}px; }
.chip {
  display:flex; align-items:center; gap:12px;
  padding:14px 26px; border:1px solid var(--line); border-radius:999px; background:#fff;
  font-size:${f.chip}px; font-weight:500;
}
.chip::before { content:''; width:14px; height:14px; border-radius:50%; background:var(--brand); }
.chip b { color:var(--brand); font-weight:700; }

.shots { position:relative; height:${f.shotH}px; margin-top:${f.shotTop}px; }
.shots img { position:absolute; bottom:0; }
.shots .win { left:0; width:${f.winW}px; }
.shots .ph { right:0; height:${f.shotH}px; }

.modhead {
  margin-top:${f.modTop}px;
  font-size:${f.modHead}px; font-weight:700; letter-spacing:-0.01em;
}
.modhead em { font-style:normal; font-weight:500; color:var(--muted); }

.strip { display:flex; justify-content:space-between; margin-top:20px; }
.strip img { width:${f.strip}px; height:${f.strip}px; display:block; }

.grid { display:grid; grid-template-columns:repeat(4,1fr); gap:14px; margin-top:22px; }
.mod {
  display:flex; align-items:center; gap:12px;
  padding:12px 14px; border:1px solid var(--line); border-radius:16px; background:#fff;
}
.mod img { width:50px; height:50px; flex:none; }
.mod span { font-size:23px; font-weight:500; line-height:1.15; }

.band {
  position:absolute; left:0; right:0; bottom:0; height:${f.band}px;
  display:flex; align-items:center; justify-content:space-between; padding:0 60px;
  background:linear-gradient(104deg,#0B5F46 0%,#0C241C 76%); color:#fff; overflow:hidden;
}
.band::before {
  content:''; position:absolute; top:0; left:0; right:0; height:5px;
  background:linear-gradient(90deg,var(--blue),var(--brand) 46%,var(--lime));
}
.band .eyebrow { font-size:${f.labels ? 28 : 25}px; font-weight:600; letter-spacing:0.26em; text-transform:uppercase; color:var(--lime); }
.band h3 { margin-top:12px; font-size:${f.bandH3}px; font-weight:700; letter-spacing:-0.02em; }
.band .contact { margin-top:14px; font-size:${f.labels ? 32 : 28}px; color:rgba(255,255,255,0.84); }
.band .contact span { color:rgba(255,255,255,0.35); padding:0 10px; }
.qr { background:#fff; border-radius:16px; padding:${f.labels ? 18 : 15}px; width:${f.qr}px; height:${f.qr}px; flex:none; }
.qr svg { width:100%; height:100%; display:block; }
</style>

<div class="card">
  <svg class="arcs" viewBox="0 0 400 400" fill="none">
    <g stroke="#DCEDE4" stroke-width="1.2">
      <circle cx="200" cy="200" r="88"/><circle cx="200" cy="200" r="130"/>
      <circle cx="200" cy="200" r="172"/><circle cx="200" cy="200" r="214"/>
    </g>
  </svg>

  <div class="pad">
    <div class="lockup">
      <img src="{{img:public/brand/schoolradar-mark.png:260}}" alt="">
      <div>
        <div class="word">school<span>radar</span></div>
        <div class="tag">Smarter schools. Brighter tomorrow.</div>
      </div>
    </div>

    <div class="pill"><i></i>Now live</div>

    <h1>Your whole school.<br><span class="grad">One platform.</span></h1>

    ${f.lead ? `<p class="sub">Admissions, attendance, fees, exams, transport, payroll —
      and <b>a free app for every parent.</b></p>` : ''}

    <div class="chips">
      <div class="chip">Your data stays yours</div>
      <div class="chip">Parent app included</div>
      <div class="chip">Set up in <b>days</b></div>
    </div>

    <div class="shots">
      <img class="win" src="{{img:${IMG}/win-overview.png}}" alt="">
      <img class="ph" src="{{img:${IMG}/ph-parent-home.png}}" alt="">
    </div>

    <p class="modhead">Sixteen modules. One login. <em>Every one included.</em></p>
    ${icons(f.labels)}
  </div>

  <div class="band">
    <div>
      <div class="eyebrow">Now taking demos</div>
      <h3>See it on your own data.</h3>
      <div class="contact">www.schoolradar.in<span>·</span>info@schoolradar.in</div>
    </div>
    <div class="qr">${qr}</div>
  </div>
</div>`;

async function main() {
  const [font, qr] = await Promise.all([
    outfit(),
    QRCode.toString(SITE, {
      type: 'svg', margin: 0, errorCorrectionLevel: 'M',
      color: { dark: '#0C241C', light: '#0000' },
    }).then((s) => s.replace(/<\?xml[^>]*\?>/, '')),
  ]);

  const chrome = await browser();
  try {
    const tab = await chrome.newPage();
    tab.on('pageerror', (err) => console.error('  page error:', err.message));

    for (const [name, f] of Object.entries(FORMATS)) {
      const html = await inlineImages(page(f, font, qr));
      const tmp = path.join(OUT, `.poster-${name}.html`);
      await writeFile(tmp, html);
      await tab.setViewport({ width: 1080, height: f.h, deviceScaleFactor: 1 });
      await tab.goto(pathToFileURL(tmp).href, { waitUntil: 'networkidle0' });
      await tab.evaluateHandle('document.fonts.ready');
      await tab.screenshot({
        path: path.join(OUT, `SchoolRadar-Launch-Poster-${name}.png`),
        clip: { x: 0, y: 0, width: 1080, height: f.h },
      });
      await unlink(tmp);
      console.log(`  ${name} 1080x${f.h}`);
    }
  } finally {
    await chrome.close();
  }
}

await main();

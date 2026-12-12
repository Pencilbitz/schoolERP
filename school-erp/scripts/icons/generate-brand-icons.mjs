/**
 * Draws every icon the product is recognised by, from the brand mark.
 *
 *   node scripts/icons/generate-brand-icons.mjs
 *
 * ── The mark ───────────────────────────────────────────────────────────────
 * A deep-lilac tile with four modules on it: three rounded squares and a dot,
 * the two on the diagonal solid and the other two faded. The geometry lives in
 * `modules()` below and is mirrored by `src/features/auth/brand-mark.tsx`,
 * which draws the same mark inline in the app. Change both together.
 *
 * It is vector all the way down, so every output is rendered from SVG at its
 * own size rather than scaled from one bitmap.
 *
 * ── Outputs ────────────────────────────────────────────────────────────────
 *   public/brand/erp-mark.svg            the mark, vector
 *   public/brand/erp-mark.png            the mark, 512, for raster consumers
 *   src/app/icon.png                     the favicon
 *   public/favicon.ico                   16/32/48, for what cannot read a PNG
 *   src/app/apple-icon.png               180, square: iOS rounds it itself
 *   public/icon-192.png                  installed shortcut
 *   public/icon-512.png                  splash screen
 *   public/icon-maskable-512.png         full-bleed, modules inside the safe zone
 *   public/og.png                        1200x630 link preview
 *
 * `icon.png` and `apple-icon.png` are Next file conventions: Next finds them by
 * NAME and emits the <link> tags itself, so renaming one silently removes an
 * icon. `favicon.ico` is served from `public/`; a second copy in `src/app/`
 * would collide with it.
 */

import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/* ── The brand, as numbers ─────────────────────────────────────────────────
   The two lilacs from `globals.css` (`--color-lilac`, `--color-lilac-deep`),
   and `#110b12`, the ground every signed-out screen paints. */
const LILAC = '#a47dab';
const DEEP = '#836489';
const INK = '#110b12';

/** The four modules on a 24-unit grid, in white. */
function modules() {
  return `<rect x="2" y="2" width="9" height="9" rx="2.5"/>
    <rect x="13" y="2" width="9" height="9" rx="2.5" opacity="0.55"/>
    <rect x="2" y="13" width="9" height="9" rx="2.5" opacity="0.55"/>
    <circle cx="17.5" cy="17.5" r="4.5"/>`;
}

/**
 * The mark as an SVG document `size` pixels square.
 *
 * `radius` is the tile's corner as a share of its side (0 = square, for the
 * platforms that round the icon themselves), and `fill` is the share of the
 * side the modules take. Small icons get a larger share: at 16px the faded
 * squares are three pixels wide and need every one of them.
 */
function markSvg(size, { radius = 0.28, fill = 0.56 } = {}) {
  const inner = size * fill;
  const offset = (size - inner) / 2;
  const scale = inner / 24;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
  <rect width="${size}" height="${size}" rx="${size * radius}" fill="${DEEP}"/>
  <g fill="#ffffff" transform="translate(${offset} ${offset}) scale(${scale})">
    ${modules()}
  </g>
</svg>
`;
}

/** One icon, rendered from SVG at exactly `size` pixels. */
async function icon(size, { radius, fill, opaque = false } = {}) {
  const small = size <= 64;
  const svg = markSvg(size, {
    radius: radius ?? (small ? 0.22 : 0.28),
    fill: fill ?? (small ? 0.64 : 0.56),
  });
  const out = sharp(Buffer.from(svg), { density: 72 }).resize(size, size);
  /* App Store Connect rejects an app icon that carries an alpha channel, even
     a fully opaque one, and `flatten()` alone still writes RGBA for PNG:
     `removeAlpha()` is the half that drops the channel. */
  return (opaque ? out.flatten({ background: DEEP }).removeAlpha() : out)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * An ICO that wraps PNGs, one directory entry each. Every browser that still
 * asks for `/favicon.ico` reads PNG-in-ICO.
 */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // 1 = icon
  header.writeUInt16LE(images.length, 4);

  const directory = Buffer.alloc(16 * images.length);
  let offset = header.length + directory.length;
  images.forEach(({ size, data }, index) => {
    const at = index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, at + 0); // width
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1); // height
    directory.writeUInt8(0, at + 2); // palette entries: 0 = not paletted
    directory.writeUInt8(0, at + 3); // reserved
    directory.writeUInt16LE(1, at + 4); // colour planes
    directory.writeUInt16LE(32, at + 6); // bits per pixel
    directory.writeUInt32LE(data.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });

  return Buffer.concat([header, directory, ...images.map((image) => image.data)]);
}

/* ── The preview card ──────────────────────────────────────────────────────
   Rendered in headless Chrome rather than by sharp, for one reason: type.
   sharp draws SVG text through fontconfig, which does not know about Outfit,
   the product's typeface, so every attempt through sharp came out in
   Helvetica. Chrome takes the font as a data: URL in the page.

   The browser is `puppeteer-core`, already a dependency for the PDF
   downloads (`lib/documents/pdf.ts`). */

const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700';

/** Outfit as base64 TTFs, fetched once and cached in the OS temp folder. */
async function outfit() {
  const cache = path.join(os.tmpdir(), 'schoolradar-outfit');
  await mkdir(cache, { recursive: true });
  // An old desktop User-Agent makes Google Fonts answer with TTF URLs.
  const css = await fetch(FONT_CSS, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 6.1)' },
  }).then((response) => {
    if (!response.ok) throw new Error(`Google Fonts answered ${response.status}`);
    return response.text();
  });
  const faces = [...css.matchAll(/font-weight:\s*(\d+);[\s\S]*?src:\s*url\((https:[^)]+)\)/g)];
  if (faces.length === 0) throw new Error('No @font-face rules found in the Google Fonts CSS');
  return Promise.all(
    faces.map(async ([, weight, url]) => {
      const file = path.join(cache, `outfit-${weight}.ttf`);
      if (!existsSync(file)) {
        const bytes = Buffer.from(await fetch(url).then((r) => r.arrayBuffer()));
        await writeFile(file, bytes);
      }
      return { weight, base64: (await readFile(file)).toString('base64') };
    }),
  );
}

/** The card's HTML: the sign-in screen's ground, the lockup and one line. */
function card(fonts, mark) {
  const faces = fonts
    .map(
      ({ weight, base64 }) => `@font-face{font-family:Outfit;font-weight:${weight};font-style:normal;
        src:url(data:font/ttf;base64,${base64}) format('truetype');}`,
    )
    .join('\n');

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  ${faces}
  *{box-sizing:border-box;margin:0}
  body{width:1200px;height:630px;overflow:hidden;position:relative;background:${INK};
       font-family:Outfit,sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
  .wash{position:absolute;inset:0;background:
    radial-gradient(120% 80% at 50% -10%, rgba(131,100,137,.45), transparent 60%),
    radial-gradient(70% 60% at 15% 100%, rgba(131,100,137,.40), transparent 65%);}
  .bloom-a{position:absolute;left:-180px;top:-220px;width:760px;height:760px;border-radius:50%;
    background:rgba(164,125,171,.20);filter:blur(120px)}
  .bloom-b{position:absolute;right:-200px;bottom:-260px;width:680px;height:680px;border-radius:50%;
    background:rgba(131,100,137,.22);filter:blur(130px)}
  .grid{position:absolute;inset:0;opacity:.05;
    background-image:linear-gradient(to right,#fff 1px,transparent 1px),linear-gradient(to bottom,#fff 1px,transparent 1px);
    background-size:72px 72px;
    -webkit-mask-image:radial-gradient(85% 75% at 50% 40%,#000,transparent)}
  .edge{position:absolute;inset:0 0 auto 0;height:2px;
    background:linear-gradient(to right,transparent,rgba(164,125,171,.6),transparent)}
  .body{position:relative;height:100%;padding:76px 88px;display:flex;flex-direction:column}
  .lockup{display:flex;align-items:center;gap:26px}
  .lockup img{height:96px;width:96px;display:block}
  .word{font-size:74px;font-weight:700;letter-spacing:-.02em;line-height:1}
  .word em{font-style:normal;color:${LILAC}}
  h1{margin-top:auto;font-size:66px;font-weight:600;line-height:1.1;letter-spacing:-.025em;max-width:16ch}
  h1 em{font-style:normal;color:${LILAC}}
  .tag{margin-top:26px;font-size:31px;font-weight:400;color:rgba(255,255,255,.80)}
  .rule{margin-top:auto;padding-top:34px;border-top:1px solid rgba(255,255,255,.12);
        display:flex;align-items:center;justify-content:space-between;
        font-size:24px;color:rgba(255,255,255,.72)}
  .rule b{font-weight:600;color:#fff}
  .chips{display:flex;gap:12px}
  .chip{border:1px solid rgba(164,125,171,.40);background:rgba(164,125,171,.14);color:#fff;
        border-radius:999px;padding:9px 20px;font-size:21px;font-weight:600}
  </style></head><body>
    <div class="wash"></div><div class="bloom-a"></div><div class="bloom-b"></div>
    <div class="grid"></div><div class="edge"></div>
    <div class="body">
      <div class="lockup">
        <img src="data:image/svg+xml;base64,${mark}" alt="">
        <div class="word">School<em>Radar</em></div>
      </div>
      <h1>Every record a school keeps, <em>on one record</em>.</h1>
      <div class="tag">Admissions · Attendance · Fees · Examinations · Transport · Parent portal</div>
      <div class="rule">
        <div class="chips"><span class="chip">One record per school</span><span class="chip">Built for India</span></div>
        <div>schoolradar.in · by <b>EduOrbiq</b></div>
      </div>
    </div>
  </body></html>`;
}

/** A local Chrome: `CHROME_EXECUTABLE_PATH`, or the usual install paths. */
function localChrome() {
  const configured = process.env.CHROME_EXECUTABLE_PATH?.trim();
  if (configured) return configured;
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : process.platform === 'win32'
        ? [
            'C:/Program Files/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
            'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((candidate) => existsSync(candidate));
}

async function og(markSvgText) {
  const executablePath = localChrome();
  if (!executablePath) {
    throw new Error(
      'No Chrome found. Set CHROME_EXECUTABLE_PATH to one: the preview card is drawn in a browser, ' +
        'because it is set in Outfit and nothing else on this machine has that font.',
    );
  }
  const puppeteer = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (error) => console.error('  page error:', error.message));
    await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
    await page.setContent(card(await outfit(), Buffer.from(markSvgText).toString('base64')), {
      waitUntil: 'load',
    });
    // `load` does not wait for a data: font to be parsed, nor for a data:
    // image to be decoded; without both the shot can catch fallback glyphs.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((image) => image.decode()));
    });
    return await page.screenshot({ type: 'png' });
  } finally {
    await browser.close();
  }
}

async function write(relative, data) {
  const target = path.join(ROOT, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
  console.log(`  ${relative.padEnd(36)} ${(data.length / 1024).toFixed(1)} kB`);
}

async function main() {
  console.log('Brand');
  const vector = markSvg(48);
  await write('public/brand/erp-mark.svg', vector);
  await write('public/brand/erp-mark.png', await icon(512));

  console.log('Icons');
  await write('src/app/icon.png', await icon(64));
  await write(
    'public/favicon.ico',
    ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await icon(size) })))),
  );
  await write('src/app/apple-icon.png', await icon(180, { radius: 0, opaque: true }));
  await write('public/icon-192.png', await icon(192));
  await write('public/icon-512.png', await icon(512));
  // The maskable safe zone is the inner 80% circle; at 0.5 the modules'
  // corners sit well inside it whatever shape the launcher cuts.
  await write('public/icon-maskable-512.png', await icon(512, { radius: 0, fill: 0.5, opaque: true }));

  console.log('Preview card');
  await write('public/og.png', await og(vector));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

export { card, icon, ico, markSvg };

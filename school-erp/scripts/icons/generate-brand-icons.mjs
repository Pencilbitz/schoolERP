/**
 * Draws every icon the product is recognised by, from the brand mark.
 *
 *   node scripts/icons/generate-brand-icons.mjs
 *
 * ── The two sources ───────────────────────────────────────────────────────
 * `public/brand/schoolradar-symbol.png` is the mark on its own: the mortar
 * board over a swirled "S", the three signal arcs beside it and the bead
 * between them, on transparency and trimmed to its own ink. Every file below is
 * framed or recoloured from it, so replacing that one PNG and re-running this
 * is the whole of a rebrand.
 *
 * `public/brand/schoolradar-logo.png` is the full lockup — the same mark over
 * "school radar" and the line "Smarter schools. Brighter tomorrow." It is the
 * artwork of record and nothing here reads it. It is committed so that the mark
 * beside it can always be checked against the drawing it was cut from.
 *
 * ── Why the mark is a file and no longer a search ─────────────────────────
 * It used to be cut OUT of the lockup by reading the pixels: label every blob
 * of ink, take the largest one plus anything nested inside its box, call that
 * the mark and call the rest type. That was necessary while the only artwork
 * was a horizontal lockup with the swirl and the "s" of "school" overlapping by
 * thirteen columns — no crop rectangle can separate two shapes that interleave.
 *
 * The 2026 artwork broke both halves of that. It is stacked, not horizontal, so
 * the word sits BELOW the mark and reaches further left than it does — which
 * the old `swirl()` asserted could never happen, and rightly threw on. And the
 * mark is no longer one connected piece: the three signal arcs and the bead are
 * separate blobs sitting outside the board-and-"S" box, so "largest blob plus
 * what is nested in it" would have quietly dropped the radar from the radar.
 *
 * The fix is not a cleverer search. The mark now exists as its own drawing, so
 * this reads that file and trims it to its ink. If a future lockup ever arrives
 * without a separate mark beside it, cut one by hand — do not put the blob
 * labeller back.
 *
 * ── Outputs ────────────────────────────────────────────────────────────────
 *   public/brand/schoolradar-mark.png    the mark alone, square, transparent
 *   src/app/icon.png                     the favicon
 *   src/app/favicon.ico                  16/32/48, for what cannot read a PNG
 *   src/app/apple-icon.png               180, square: iOS rounds it itself
 *   public/icon-192.png                  installed shortcut
 *   public/icon-512.png                  splash screen
 *   public/icon-maskable-512.png         full-bleed, mark inside the safe zone
 *   public/og.png                        1200x630 link preview
 *
 * `icon.png`, `favicon.ico` and `apple-icon.png` are file conventions — Next
 * finds them by NAME and emits the <link> tags itself, so nothing imports them
 * and renaming one silently removes an icon. `icon.png` replaced an `icon.svg`
 * that drew the old mark in vectors; the artwork is a glass render and there is
 * no honest vector of it, so the modern favicon is a raster now too. If an
 * `icon.svg` ever comes back alongside it, BOTH are emitted and the browser
 * picks — delete one.
 */

import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SYMBOL = path.join(ROOT, 'public/brand/schoolradar-symbol.png');

/* ── The brand, as numbers ─────────────────────────────────────────────────
   Taken from the screens rather than invented: `#03110c` is the ground the
   marketing and sign-in layouts paint (`bg-[#03110c]`), and `#0e4732` is where
   the light falls on it. `MINT` is emerald-300, and it is only used for type on
   the preview card now — the mark brings its own greens. */
const INK = '#03110c';
const WHITE = '#ffffff';
const MINT = '#6ee7b7'; // emerald-300

/**
 * How much of a tile the mark is allowed to fill, as a fraction of its edge.
 *
 * `TILE` matches what the drawn mark used to occupy (a 21.2-unit dish on a
 * 32-unit tile), so the icon did not change size when the artwork changed.
 *
 * `SAFE` is for the maskable icon, and it is geometry rather than taste: a
 * launcher may crop to a circle of 80% diameter, and the largest square that
 * fits inside that circle has a side of 0.8 / √2 ≈ 0.566. Under it, with room
 * for the drop shadow some launchers add underneath.
 */
const TILE = 0.66;
const SAFE = 0.52;

/**
 * Below this many pixels the icon is given an optical size rather than a
 * faithful one, and above it the artwork is reproduced as drawn.
 *
 * The mark is a glass render: four concentric arcs, lit from the top right,
 * with the lower-left of the swirl falling away into a green so dark it is
 * nearly the tile behind it. That is what makes it handsome at 512 and mud at
 * 16 — the arcs land inside one pixel of each other and the unlit half of the
 * "S" disappears into the ground, leaving a bright smear where a letter should
 * be. Checked by rendering both treatments at 16px and looking at them.
 *
 * So the small sizes are drawn larger in the tile, lifted, and sharpened. None
 * of that is a filter for its own sake: `fill` buys back the pixels the detail
 * needs, `brightness` separates the shadow side from the ground it is sitting
 * on, and the sharpen puts an edge back on arcs that a lanczos downsample has
 * necessarily averaged away. The old hand-drawn favicon solved the same problem
 * by throwing two of the rings away; this keeps the real mark and gives it more
 * light instead.
 *
 * 64 rather than 48 because a 32px favicon on a 2x display is asked for at 64.
 */
const OPTICAL = 64;
const SMALL = { fill: 0.84, brightness: 1.25, sharpen: 0.6 };

/** Straight RGBA, plus the dimensions, because everything below indexes it. */
async function pixels(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/** The box that actually has ink in it. */
function content({ data, width, height, channels }, alpha = 8) {
  let minX = width, maxX = -1, minY = height, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * channels + 3] <= alpha) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

/**
 * The mark on its own, centred on a transparent square.
 *
 * The artwork is the mark and nothing else, so this is an extract of its ink
 * box rather than a cut-out: every pixel inside the box belongs to the mark,
 * and the transparency around it is carried through untouched by `fit:
 * 'contain'`.
 *
 * `brightness` and `sharpen` are the optical adjustment described at `OPTICAL`,
 * and both default to off — every caller that is not drawing a favicon gets the
 * artwork untouched.
 */
async function markSquare(px, box, size, { brightness = 1, sharpen = 0 } = {}) {
  const { data, width, height, channels } = px;

  let out = sharp(data, { raw: { width, height, channels } })
    .extract({ left: box.left, top: box.top, width: box.width, height: box.height })
    .resize(size, size, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
  if (brightness !== 1) out = out.modulate({ brightness });
  // Sharpening is a second pass on purpose: sharp applies it before the resize
  // in a single pipeline, which sharpens the full-size original and then throws
  // the result away in the downsample.
  if (sharpen > 0) out = sharp(await out.png().toBuffer()).sharpen({ sigma: sharpen });

  return out.png({ compressionLevel: 9, effort: 10 }).toBuffer();
}

/**
 * The tile the mark sits on.
 *
 * `rx` is the corner radius on the 32-unit grid: 7.5 for the icons that keep
 * their own shape, 0 for the two that something else is going to shape — iOS
 * rounds an apple-touch-icon whether you asked or not, and a maskable icon is
 * cropped to whatever the launcher fancies. Handing either of those a
 * pre-rounded tile gets you rounded corners cut off a second time.
 */
function ground(rx = 7.5) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">
  <rect width="32" height="32" rx="${rx}" fill="${WHITE}"/>
</svg>
`;
}

/**
 * One icon: a white tile rasterised at its final size, with the mark laid on it.
 *
 * `density` is what stops the tile being a blurry upscale — librsvg would
 * otherwise rasterise at the SVG's own 32x32 and let sharp resize THAT.
 * Rendering at 72 * (size/32) DPI draws the vectors at the final size instead.
 *
 * The mark is resized from the artwork every time rather than from one
 * intermediate, so a 16px favicon is a 16px downsample of a 700px glass render
 * and not a downsample of a downsample.
 */
async function icon(px, mark, { size, rx = 7.5, fill, opaque = false }) {
  const optical = size <= OPTICAL;
  const edge = Math.round(size * (fill ?? (optical ? SMALL.fill : TILE)));
  const [tile, glyph] = await Promise.all([
    sharp(Buffer.from(ground(rx)), { density: (72 * size) / 32 })
      .resize(size, size)
      .toBuffer(),
    markSquare(px, mark, edge, optical ? SMALL : {}),
  ]);

  const offset = Math.round((size - edge) / 2);
  const out = sharp(tile).composite([{ input: glyph, left: offset, top: offset }]);
  /* App Store Connect rejects an app icon that carries an alpha channel, even a
     fully opaque one. The tile already covers the square, so this drops the
     channel rather than changing a pixel.

     `removeAlpha()` is the load-bearing half and `flatten()` alone is not
     enough: flatten composites the image onto a background but sharp still
     writes RGBA for PNG, so the file comes out looking right and carrying the
     channel — `sips -g hasAlpha` said `yes` on all fifteen. `flatten` stays in
     front of it so any translucent edge is resolved against white rather
     than simply having its alpha thrown away. */
  return (opaque ? out.flatten({ background: WHITE }).removeAlpha() : out)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

/**
 * Pack PNGs into an .ico.
 *
 * ── Why this is here rather than a dependency ──────────────────────────────
 * The format is a six-byte header, a sixteen-byte row per image and then the
 * images, and every one of the packages that does it pulls a tree behind it for
 * that. PNG-compressed entries (rather than the original BMP-with-AND-mask) are
 * read by every browser since IE11 and by both desktop platforms, and they are
 * what keeps three sizes under 15 kB.
 *
 * A note on the two size bytes: they are ONE byte each, so 256 is written as 0.
 * Nothing here is 256, but a 256 entry silently becoming a 0x0 entry is the
 * classic way a hand-rolled writer produces a file that every viewer opens and
 * no browser shows.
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
   sharp draws SVG text through fontconfig, which on a developer's machine does
   not know about Outfit — the product's typeface, which arrives through
   `next/font` and never exists as a file anybody installed. Every attempt at
   this card through sharp came out in Helvetica. Chrome takes the font as a
   data: URL in the page, so the card is set in the same face as the website it
   previews.

   The browser is `puppeteer-core`, already a dependency because every Download
   button in this application renders through it (`lib/documents/pdf.ts`), and
   the same local-Chrome lookup is repeated here rather than imported: that
   module is server-only Next code and this is a plain script. */
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;700';

async function outfit() {
  /**
   * Cached outside the repository on purpose. The card is committed as a PNG;
   * the font is only needed by whoever regenerates it, and three TTFs is not
   * something to carry in git for a file that changes once a year.
   */
  const cache = path.join(os.tmpdir(), 'schoolradar-outfit');
  await mkdir(cache, { recursive: true });

  // Google serves woff2 to a modern UA and TrueType to an old one. Chrome reads
  // both; asking for TTF keeps the @font-face simple and the format explicit.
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

/**
 * `mark` is the swirl as base64.
 *
 * Inlined rather than referenced by path because the page is handed to Chrome
 * through `setContent`, which gives it no base URL — a `src="/brand/..."` in
 * here resolves against `about:blank` and the card goes out with the logo
 * missing and no error anywhere.
 *
 * The name beside it is TYPE, not artwork, because that is how the application
 * itself now sets its lockup — mark, then "School" in white and "Radar" in
 * mint. A preview card whose logo is built differently from the header behind
 * the link is the small wrongness somebody notices and cannot place.
 */
function card(fonts, mark) {
  const faces = fonts
    .map(
      ({ weight, base64 }) => `@font-face{font-family:Outfit;font-weight:${weight};font-style:normal;
        src:url(data:font/ttf;base64,${base64}) format('truetype');}`,
    )
    .join('\n');

  /*
    The ground is the sign-in screen's, layer for layer: the two-stop radial
    wash from `.auth-wash`, the two aurora blooms from `AuthBackdrop`, the 72px
    grid at 5%, and the hairline along the top edge. A preview card that does
    not look like the page behind the link is a preview card that reads as
    somebody else's website.
  */
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  ${faces}
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:1200px;height:630px;overflow:hidden;position:relative;background:${INK};
       font-family:Outfit,sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
  .wash{position:absolute;inset:0;background:
    radial-gradient(120% 80% at 50% -10%, rgba(6,95,70,.45), transparent 60%),
    radial-gradient(70% 60% at 15% 100%, rgba(4,68,49,.55), transparent 65%);}
  .bloom-a{position:absolute;left:-180px;top:-220px;width:760px;height:760px;border-radius:50%;
    background:rgba(16,185,129,.20);filter:blur(120px)}
  .bloom-b{position:absolute;right:-200px;bottom:-260px;width:680px;height:680px;border-radius:50%;
    background:rgba(45,212,191,.12);filter:blur(130px)}
  .grid{position:absolute;inset:0;opacity:.05;
    background-image:linear-gradient(to right,#fff 1px,transparent 1px),linear-gradient(to bottom,#fff 1px,transparent 1px);
    background-size:72px 72px;
    -webkit-mask-image:radial-gradient(85% 75% at 50% 40%,#000,transparent)}
  .edge{position:absolute;inset:0 0 auto 0;height:2px;
    background:linear-gradient(to right,transparent,rgba(52,211,153,.45),transparent)}
  .body{position:relative;height:100%;padding:76px 88px;display:flex;flex-direction:column}
  .lockup{display:flex;align-items:center;gap:26px}
  /* width:auto is not enough on its own — .lockup is a flex row, so without an
     explicit width the img would be sized from its own box. Height drives it
     and the ratio does the rest. (No backticks in here: this CSS lives inside
     a JS template literal.) */
  .lockup img{height:96px;width:auto;display:block}
  .word{font-size:74px;font-weight:700;letter-spacing:-.02em;line-height:1}
  .word em{font-style:normal;color:${MINT}}
  h1{margin-top:auto;font-size:66px;font-weight:600;line-height:1.1;letter-spacing:-.025em;max-width:16ch}
  h1 em{font-style:normal;background:linear-gradient(to right,${MINT},#99f6e4);
        -webkit-background-clip:text;-webkit-text-fill-color:transparent}
  .tag{margin-top:26px;font-size:31px;font-weight:400;color:rgba(255,255,255,.80)}
  .rule{margin-top:auto;padding-top:34px;border-top:1px solid rgba(255,255,255,.12);
        display:flex;align-items:center;justify-content:space-between;
        font-size:24px;color:rgba(255,255,255,.72)}
  .rule b{font-weight:600;color:#fff}
  .chips{display:flex;gap:12px}
  .chip{border:1px solid rgba(52,211,153,.30);background:rgba(52,211,153,.10);color:${MINT};
        border-radius:999px;padding:9px 20px;font-size:21px;font-weight:600}
  </style></head><body>
    <div class="wash"></div><div class="bloom-a"></div><div class="bloom-b"></div>
    <div class="grid"></div><div class="edge"></div>
    <div class="body">
      <div class="lockup">
        <img src="data:image/png;base64,${mark}" alt="">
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

/** The same lookup `lib/documents/pdf.ts` does. See its comment for why. */
function localChrome() {
  const configured = process.env.CHROME_EXECUTABLE_PATH?.trim();
  if (configured) return configured;
  const candidates =
    process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Chromium.app/Contents/MacOS/Chromium',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((candidate) => existsSync(candidate));
}

async function og(mark) {
  const executablePath = localChrome();
  if (!executablePath) {
    throw new Error(
      'No Chrome found. Set CHROME_EXECUTABLE_PATH to one — the preview card is drawn in a browser, ' +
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
    page.on('error', (error) => console.error('  renderer crash:', error.message));
    // deviceScaleFactor 1: the card is consumed at exactly 1200x630 and every
    // scraper downscales anything larger. Two would only cost bytes.
    await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
    await page.setContent(card(await outfit(), mark.toString('base64')), { waitUntil: 'load' });
    /**
     * The braces matter. `() => document.fonts.ready` returns the FontFaceSet
     * that promise resolves to, and puppeteer then tries to bring it back to
     * Node BY VALUE — which walks the whole live font set and takes the
     * renderer down with it. What comes out is `Protocol error
     * (Page.captureScreenshot): Target closed`, reported against the screenshot
     * on the next line, which is not where the fault is at all. Await it and
     * return nothing.
     */
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    /**
     * The logo is an <img> now, and `load` fires on the document — not on a
     * data: URL image that Chrome is still decoding. Without this the card goes
     * out with a 96px hole where the mark should be, perhaps one run in ten.
     */
    await page.evaluate(async () => {
      await Promise.all(
        [...document.images].filter((image) => !image.complete).map((image) => image.decode()),
      );
    });
    /**
     * `await`ed into a variable, and not `return page.screenshot(...)`.
     *
     * A bare `return` of a pending promise from inside a `try` hands the value
     * over and lets `finally` run IMMEDIATELY — so the browser was being closed
     * while the screenshot was still being taken. It surfaced as `Protocol
     * error (Page.captureScreenshot): Target closed`, which reads like Chrome
     * crashing on the page and sends you bisecting the CSS. The same HTML
     * screenshotted perfectly outside this function, which is the tell.
     */
    const shot = await page.screenshot({ type: 'png' });
    return shot;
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
  if (!existsSync(SYMBOL)) {
    throw new Error(`The artwork is missing: ${path.relative(ROOT, SYMBOL)}`);
  }

  console.log('Artwork');
  const px = await pixels(SYMBOL);
  const mark = content(px);
  /* The source is committed trimmed, so the ink should already be the whole
     file. It is printed rather than asserted: a few transparent rows around the
     mark cost nothing, and failing the build over them would be absurd. */
  console.log(
    `  ${px.width}x${px.height}, ink ${mark.width}x${mark.height} ` +
      `at ${mark.left},${mark.top}`,
  );

  console.log('Brand');
  const glyph = await markSquare(px, mark, 512);
  await write('public/brand/schoolradar-mark.png', glyph);

  console.log('Icons');
  // 64 and not 256: this is the tab icon, and a browser handed a 256 downsamples
  // it ITSELF — past every adjustment made at `OPTICAL`. See that note.
  await write('src/app/icon.png', await icon(px, mark, { size: 64 }));
  await write(
    'src/app/favicon.ico',
    ico(
      await Promise.all(
        [16, 32, 48].map(async (size) => ({ size, data: await icon(px, mark, { size }) })),
      ),
    ),
  );
  // Square: iOS applies its own mask, and a tile that is already rounded gets
  // its corners cut twice.
  await write('src/app/apple-icon.png', await icon(px, mark, { size: 180, rx: 0 }));
  await write('public/icon-192.png', await icon(px, mark, { size: 192 }));
  await write('public/icon-512.png', await icon(px, mark, { size: 512 }));
  await write(
    'public/icon-maskable-512.png',
    await icon(px, mark, { size: 512, rx: 0, fill: SAFE }),
  );

  console.log('Preview card');
  await write('public/og.png', await og(glyph));
}

/**
 * Guarded so the pieces above can be imported and exercised one at a time.
 * Drawing this card is a browser rendering a page, and when a browser gives up
 * it says so in the least useful place available — see the note on
 * `document.fonts.ready`. Being able to `import { card }` and bisect it is what
 * turns that into a five-minute job.
 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

export { card, content, ground, icon, markSquare, outfit, pixels };

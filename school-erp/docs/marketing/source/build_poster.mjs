/**
 * Renders the launch poster from `poster.html`.
 *
 *   node docs/marketing/source/build_poster.mjs
 *
 * Every asset is inlined, so the built page is one self-contained file:
 * `/*FONT*\/` is the Outfit webfont as base64 (fetched once, cached beside this
 * script), `/*QR*\/` a QR of the site drawn fresh, and each
 * `{{img:<repo path>[:<width px>]}}` an image out of the repo — the brand mark,
 * the mascot, the module icons from `public/nav-3d` and the dressed screen
 * captures the sales deck already uses. Give a width to have it resampled to
 * that size first: a 1004px mascot printed 38mm wide is 2.8MB of nothing.
 *
 * Outputs, into `docs/marketing/`:
 *   SchoolRadar-Launch-Poster.html   the page, openable anywhere
 *   SchoolRadar-Launch-Poster.pdf    A3 portrait, for the printer
 *   SchoolRadar-Launch-Poster.png    ~300dpi, for WhatsApp and socials
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import QRCode from 'qrcode';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT = path.resolve(HERE, '..');
const NAME = 'SchoolRadar-Launch-Poster';

const SITE = 'https://www.schoolradar.in';

/** The same lookup `lib/documents/pdf.ts` does. */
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
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find((c) => existsSync(c));
}

/** Outfit, inlined. Cached beside this file so a second build needs no network. */
async function outfit() {
  const cache = path.join(HERE, 'outfit.cache.css');
  if (existsSync(cache)) return readFile(cache, 'utf8');

  const ua =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  const url = 'https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap';
  let css = await fetch(url, { headers: { 'user-agent': ua } }).then((r) => r.text());

  for (const href of new Set(css.match(/https:\/\/fonts\.gstatic\.com[^)]*/g) ?? [])) {
    const bytes = Buffer.from(await fetch(href).then((r) => r.arrayBuffer()));
    css = css.split(href).join(`data:font/woff2;base64,${bytes.toString('base64')}`);
  }
  await writeFile(cache, css);
  return css;
}

/** `{{img:path}}` → the bytes, base64. `{{img:path:640}}` → resampled first. */
async function inlineImages(template) {
  const tokens = [...new Set(template.match(/\{\{img:[^}]+\}\}/g) ?? [])];
  for (const token of tokens) {
    const [, rel, width] = token.slice(2, -2).split(':');
    let bytes = await readFile(path.join(ROOT, rel));
    if (width) {
      const sharp = (await import('sharp')).default;
      bytes = await sharp(bytes).resize({ width: Number(width), withoutEnlargement: true }).png().toBuffer();
    }
    template = template.split(token).join(`data:image/png;base64,${bytes.toString('base64')}`);
  }
  return template;
}

async function main() {
  const [template, font, qr] = await Promise.all([
    readFile(path.join(HERE, 'poster.html'), 'utf8'),
    outfit(),
    QRCode.toString(SITE, {
      type: 'svg',
      margin: 0,
      errorCorrectionLevel: 'M',
      color: { dark: '#0C241C', light: '#0000' },
    }),
  ]);

  const html = await inlineImages(
    template.replace('/*FONT*/', font).replace('/*QR*/', qr.replace(/<\?xml[^>]*\?>/, '')),
  );

  const page_html = path.join(OUT, `${NAME}.html`);
  await writeFile(page_html, html);

  const executablePath = localChrome();
  if (!executablePath) {
    throw new Error('No Chrome found. Set CHROME_EXECUTABLE_PATH — the poster is set in Outfit.');
  }

  const puppeteer = await import('puppeteer-core');
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('  page error:', e.message));
    // 1123x1588 CSS px is A3 portrait at 96dpi; x3.2 lands the PNG near 300dpi.
    await page.setViewport({ width: 1123, height: 1588, deviceScaleFactor: 3.2 });
    await page.goto(pathToFileURL(page_html).href, { waitUntil: 'networkidle0' });
    await page.evaluateHandle('document.fonts.ready');

    await page.screenshot({
      path: path.join(OUT, `${NAME}.png`),
      clip: { x: 0, y: 0, width: 1123, height: 1588 },
    });
    await page.pdf({
      path: path.join(OUT, `${NAME}.pdf`),
      width: '297mm',
      height: '420mm',
      printBackground: true,
      pageRanges: '1',
    });
  } finally {
    await browser.close();
  }

  console.log(`built ${NAME}.html / .png / .pdf in docs/marketing/`);
}

await main();

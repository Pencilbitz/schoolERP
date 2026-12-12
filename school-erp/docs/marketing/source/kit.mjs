/**
 * The pieces the poster and the social posts both need: where Chrome is, the
 * Outfit webfont as base64, and `{{img:...}}` token inlining.
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '../../..');
export const OUT = path.resolve(HERE, '..');

/** The same lookup `lib/documents/pdf.ts` does. See its comment for why. */
export function localChrome() {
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

export async function browser() {
  const executablePath = localChrome();
  if (!executablePath) {
    throw new Error('No Chrome found. Set CHROME_EXECUTABLE_PATH — everything here is set in Outfit.');
  }
  const puppeteer = await import('puppeteer-core');
  return puppeteer.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });
}

/** Outfit, inlined. Cached beside this file so a second build needs no network. */
export async function outfit() {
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

/**
 * `{{img:path}}` → the bytes, base64. `{{img:path:640}}` → resampled first.
 * Give a width to anything printed small: the mascot is a 1004px drawing shown
 * 35mm wide, and inlining it whole put 2.8MB into the page for nothing.
 */
const cache = new Map();
export async function inlineImages(template) {
  for (const token of new Set(template.match(/\{\{img:[^}]+\}\}/g) ?? [])) {
    if (!cache.has(token)) {
      const [, rel, width] = token.slice(2, -2).split(':');
      let bytes = await readFile(path.join(ROOT, rel));
      if (width) {
        const sharp = (await import('sharp')).default;
        bytes = await sharp(bytes).resize({ width: Number(width), withoutEnlargement: true }).png().toBuffer();
      }
      cache.set(token, `data:image/png;base64,${bytes.toString('base64')}`);
    }
    template = template.split(token).join(cache.get(token));
  }
  return template;
}

// Run with Node after installing the school-erp dependencies.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../school-erp/package.json', import.meta.url));
const sharp = require('sharp');
const app = new URL('../', import.meta.url);
const mark = await readFile(new URL('assets/brand/mark.png', app));
// Set this path when generating on a host with Georgia installed elsewhere.
const font = process.env.SCHOOLRADAR_WORDMARK_FONT
  ?? '/System/Library/Fonts/Supplemental/Georgia Bold.ttf';
const android = 'android/app/src/main/res';
const ios = 'ios/Runner/Assets.xcassets/AppIcon.appiconset';
const canvas = 1024;

function ground(adaptive = false) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024">
    <defs>
      <linearGradient id="base" x1="0.08" y1="0" x2=".94" y2="1">
        <stop stop-color="#edf9ff"/>
        <stop offset=".48" stop-color="#bce5ff"/>
        <stop offset="1" stop-color="#86b9f0"/>
      </linearGradient>
      <radialGradient id="light" cx=".47" cy=".34" r=".56">
        <stop stop-color="#fff" stop-opacity=".97"/>
        <stop offset=".58" stop-color="#ebfbff" stop-opacity=".56"/>
        <stop offset="1" stop-color="#ebfbff" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="shine" x1="0" y1="0" x2=".8" y2="1">
        <stop stop-color="#fff" stop-opacity=".82"/>
        <stop offset=".74" stop-color="#fff" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="rim" x1="0" y1="0" x2=".85" y2="1">
        <stop stop-color="#fff" stop-opacity=".95"/>
        <stop offset=".66" stop-color="#f5fcff" stop-opacity=".7"/>
        <stop offset="1" stop-color="#3687d4" stop-opacity=".36"/>
      </linearGradient>
    </defs>
    <path fill="url(#base)" d="M0 0h1024v1024H0z"/>
    <path fill="url(#light)" d="M0 0h1024v1024H0z"/>
    <path fill="url(#shine)" d="M0 0h1024v94C715 69 391 158 0 441z"/>
    ${adaptive ? '' : '<rect x="52" y="52" width="920" height="920" rx="218" fill="none" stroke="url(#rim)" stroke-width="5"/>'}
  </svg>`);
}

async function centered(input, width, centerY) {
  const { data, info } = await sharp(input).resize(width).png().toBuffer({ resolveWithObject: true });
  return {
    input: data,
    left: Math.round((canvas - info.width) / 2),
    top: Math.round(centerY - info.height / 2),
  };
}

async function renderWordmark() {
  // Isolate font lookup and use a writable cache on build hosts.
  const scratch = await mkdtemp(join(tmpdir(), 'schoolradar-fonts-'));
  const config = join(scratch, 'fonts.conf');
  const previousConfig = process.env.FONTCONFIG_FILE;
  try {
    await writeFile(config, '<fontconfig><cachedir prefix="relative">.</cachedir></fontconfig>');
    process.env.FONTCONFIG_FILE = config;
    return await sharp({
      text: {
        text: '<span letter_spacing="-1000"><span foreground="#102b59">School</span>'
          + '<span foreground="#076458">Radar</span></span>',
        font: 'Georgia Bold 240',
        fontfile: font,
        rgba: true,
      },
    }).png().toBuffer();
  } finally {
    if (previousConfig === undefined) delete process.env.FONTCONFIG_FILE;
    else process.env.FONTCONFIG_FILE = previousConfig;
    await rm(scratch, { recursive: true, force: true });
  }
}

const wordmark = await renderWordmark();

function transparent() {
  return sharp({ create: { width: canvas, height: canvas, channels: 4, background: '#00000000' } });
}

const icon = await sharp(ground())
  .composite([await centered(mark, 688, 422), await centered(wordmark, 850, 849)])
  .removeAlpha().png().toBuffer();

// Keep the adaptive lockup within the center of the 108dp canvas.
const foreground = await transparent()
  .composite([await centered(mark, 454, 429), await centered(wordmark, 480, 682)])
  .png().toBuffer();

const { data: alpha, info: markSize } = await sharp(mark).extractChannel('alpha')
  .raw().toBuffer({ resolveWithObject: true });
const monochromePixels = Buffer.alloc(alpha.length * 4, 255);
for (let pixel = 0; pixel < alpha.length; pixel++) {
  monochromePixels[pixel * 4 + 3] = alpha[pixel] > 90 ? 255 : 0;
}
const monochromeMark = await sharp(monochromePixels, {
  raw: { width: markSize.width, height: markSize.height, channels: 4 },
}).png().toBuffer();
const monochrome = await transparent()
  .composite([await centered(monochromeMark, 536, 512)])
  .png().toBuffer();

function exportPng(input, size, destination) {
  return sharp(input).resize(size, size).png().toFile(fileURLToPath(new URL(destination, app)));
}

const densities = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const { images } = JSON.parse(await readFile(new URL(`${ios}/Contents.json`, app), 'utf8'));

const iosSizes = new Map(images.map(({ filename, size, scale }) => [
  filename, Number.parseFloat(size) * Number.parseInt(scale, 10),
]));

await Promise.all([
  ...Object.entries(densities).flatMap(([density, scale]) => {
    const folder = `${android}/mipmap-${density}`;
    return [
      exportPng(icon, 48 * scale, `${folder}/ic_launcher.png`),
      exportPng(foreground, 108 * scale, `${folder}/ic_launcher_foreground.png`),
      exportPng(monochrome, 108 * scale, `${folder}/ic_launcher_monochrome.png`),
    ];
  }),
  ...iosSizes.entries().map(([filename, size]) => exportPng(icon, size, `${ios}/${filename}`)),
  exportPng(ground(true), 432, `${android}/drawable-nodpi/ic_launcher_background_art.png`),
  exportPng(icon, 512, 'store/graphics/icon-512.png'),
]);

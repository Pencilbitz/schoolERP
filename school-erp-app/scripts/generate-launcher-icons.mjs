// The phone's launcher icons, drawn the way the website draws its own
// (`school-erp/public/icon-512.png`): the logo on a white square.
//
// Run with Node from school-erp-app/, after installing the school-erp
// dependencies (this borrows their `sharp`):
//
//   node scripts/generate-launcher-icons.mjs
//
// It reads assets/brand/logo.png, the website's
// public/brand/school-demo-logo.png copied byte for byte, and writes the
// Android legacy, adaptive and themed icons, every iOS AppIcon size and the
// Play Store's 512 icon.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../school-erp/package.json', import.meta.url));
const sharp = require('sharp');
const app = new URL('../', import.meta.url);
const android = 'android/app/src/main/res';
const ios = 'ios/Runner/Assets.xcassets/AppIcon.appiconset';
const canvas = 1024;

// The logo with its transparent margin cut away, and the alpha channel the
// themed icon and the safe-zone measurement are taken from.
const source = await readFile(new URL('assets/brand/logo.png', app));
const logo = await sharp(source).trim({ threshold: 1 }).png().toBuffer();
const { data: alpha, info } = await sharp(logo).ensureAlpha().extractChannel('alpha')
  .raw().toBuffer({ resolveWithObject: true });

// The farthest painted pixel from the logo's centre, in logo pixels. The
// adaptive icon is sized off this rather than off the bounding box, so the
// open book's corners stay inside the launcher's safe circle.
let reach = 0;
for (let y = 0; y < info.height; y++) {
  for (let x = 0; x < info.width; x++) {
    if (alpha[y * info.width + x] > 40) {
      reach = Math.max(reach, Math.hypot(x + 0.5 - info.width / 2, y + 0.5 - info.height / 2));
    }
  }
}

async function centered(input, width) {
  const { data, info: size } = await sharp(input)
    .resize({ width, kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
  return {
    input: data,
    left: Math.round((canvas - size.width) / 2),
    top: Math.round((canvas - size.height) / 2),
  };
}

function square(background) {
  return sharp({ create: { width: canvas, height: canvas, channels: 4, background } });
}

// The website's icon-512 sets the logo across 80% of the square.
const icon = await square('#ffffff')
  .composite([await centered(logo, Math.round(canvas * 0.8))])
  .removeAlpha().png().toBuffer();

// Adaptive layers: a 108dp canvas of which a 66dp circle is always shown.
// The logo's reach is held to 30% of the canvas (32dp of the 33dp radius).
const adaptiveWidth = Math.round((canvas * 0.3 * info.width) / reach);
const foreground = await square('#00000000')
  .composite([await centered(logo, adaptiveWidth)])
  .png().toBuffer();

// Themed icons (Android 13+): one flat silhouette the launcher tints.
const silhouette = Buffer.alloc(alpha.length * 4, 255);
for (let pixel = 0; pixel < alpha.length; pixel++) {
  silhouette[pixel * 4 + 3] = alpha[pixel] > 90 ? 255 : 0;
}
const monochromeLogo = await sharp(silhouette, {
  raw: { width: info.width, height: info.height, channels: 4 },
}).png().toBuffer();
const monochrome = await square('#00000000')
  .composite([await centered(monochromeLogo, adaptiveWidth)])
  .png().toBuffer();

function exportPng(input, size, destination) {
  return sharp(input).resize(size, size, { kernel: 'lanczos3' }).png()
    .toFile(fileURLToPath(new URL(destination, app)));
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
  ...[...iosSizes.entries()].map(([filename, size]) => exportPng(icon, size, `${ios}/${filename}`)),
  exportPng(icon, 512, 'store/graphics/icon-512.png'),
]);

console.log(`logo ${info.width}x${info.height}, reach ${reach.toFixed(1)}px, adaptive width ${adaptiveWidth}/${canvas}`);

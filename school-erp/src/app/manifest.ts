import type { MetadataRoute } from 'next';

import { SITE_NAME } from '@/lib/seo';

/**
 * What the platform is called when it is installed rather than visited.
 *
 * Schools run this on a counter PC and on a phone in a corridor, and both of
 * those end up as an installed shortcut sooner or later. Without a manifest the
 * shortcut is named after the page title at the moment it was added — "Fees ·
 * SchoolRadar", or whatever screen happened to be open — and carries a screen-
 * shot of the favicon on a white tile.
 *
 * ── Why `standalone` and not `fullscreen` ──────────────────────────────────
 * The application is a records system with a lot of tables in it, and a member
 * of staff uses the browser's back button constantly. `fullscreen` takes it
 * away; `standalone` keeps the gesture and drops the address bar.
 *
 * ── Why two 512s ───────────────────────────────────────────────────────────
 * `purpose: 'any'` is drawn as-is and keeps its own rounded tile. `maskable` is
 * cropped by the platform to whatever shape it likes — a circle on most
 * Androids — so it is a separate, full-bleed rendering with the mark inside the
 * safe zone. Handing one image to both is how an icon ends up with its corners
 * shaved off.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${SITE_NAME} — school administration`,
    short_name: SITE_NAME,
    description:
      'Admissions, attendance, fees, examinations, transport and parent communication on one record.',
    start_url: '/',
    display: 'standalone',
    // The signed-out ground. A splash screen painted in this colour hands over
    // to a sign-in page that is already this colour, so there is no white flash
    // between the two.
    background_color: '#110b12',
    theme_color: '#110b12',
    lang: 'en-IN',
    categories: ['education', 'productivity', 'business'],
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';

import { Providers } from '@/components/providers';
import { SITE_NAME, SITE_ORIGIN, SITE_PUBLISHER } from '@/lib/seo';
import './globals.css';

// Geist: the product's typeface since the VisionBitz re-theme (2026-12-15),
// the same face the VisionBitz CRM uses, so the two products read as one
// family. Even letterforms at table sizes and figures that line up in columns.
// Self-hosted by `next/font`, so there is no third-party request on first
// paint and no layout shift when it arrives.
const sans = Geist({ variable: '--font-sans-family', subsets: ['latin'], display: 'swap' });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'], display: 'swap' });

export const metadata: Metadata = {
  /**
   * Every URL-valued field below this point may be written as a path.
   *
   * Without it, `alternates.canonical: '/privacy'` is a build error and
   * `openGraph.images: '/og.png'` is a relative URL that no scraper can
   * resolve — a link preview fetches the image from ITS own host, not ours, so
   * a relative path there means a card with a broken image on somebody else's
   * website. See `lib/seo.ts` for why the origin is `www.` and not the apex.
   */
  metadataBase: SITE_ORIGIN,
  title: {
    default: SITE_NAME,
    template: `%s · ${SITE_NAME}`,
  },
  description:
    'School management platform covering admissions, students, staff, academics, fees and communication.',
  applicationName: SITE_NAME,
  publisher: SITE_PUBLISHER,
  /**
   * ⚠️ This is the default for the WHOLE application, and it is correct: every
   * address behind the login is one school's data, and not one of them should
   * ever appear in a search result.
   *
   * The four public addresses opt back IN individually — `(marketing)/layout`
   * and the three pages under it, via `publicPageMetadata`. Do not relax this
   * to make those work; that is the mistake this comment exists to stop. It was
   * relaxed nowhere and the landing page went out carrying
   * `noindex, nofollow` from here for as long as the page existed, which is why
   * `schoolradar.in` could not be found by name.
   */
  robots: { index: false, follow: false },
  /**
   * Safari turns anything that looks like a phone number into a call link, and
   * this application is full of admission numbers, receipt numbers and roll
   * numbers that look exactly like one. Off everywhere rather than per screen.
   */
  formatDetection: { telephone: false, address: false, email: false },
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#0c3558' },
    { media: '(prefers-color-scheme: dark)', color: '#07112a' },
  ],
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      /*
        `en-IN`, not `en`. It is the same English, and the region is the point:
        this is priced in rupees, works in terms and classes rather than grades,
        and its dates are read day-first. It also has to agree with the two
        other places the locale is declared — `og:locale` (`en_IN`) and the web
        manifest — because a crawler that finds three different answers trusts
        none of them.
      */
      lang="en-IN"
      suppressHydrationWarning
      className={`${sans.variable} ${geistMono.variable}`}
    >
      <body
        className="min-h-dvh bg-background font-sans text-foreground antialiased"
        suppressHydrationWarning
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

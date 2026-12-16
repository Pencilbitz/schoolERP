/**
 * The two people who run this, in their own words.
 *
 * ── Why this left `page.tsx` ───────────────────────────────────────────────
 * It was a `FOUNDERS` const halfway down the landing page, read by one section
 * and by the structured-data graph at the bottom of the same file. There are
 * three readers now — the landing page's cards, `/founders`, and the graph —
 * and two of them are in different files, so the data is the thing that moves
 * rather than being imported back out of a route.
 *
 * It also retires a trap the old placement carried: declared below
 * `STRUCTURED_DATA`, the `FOUNDERS.map` inside that object hit the temporal
 * dead zone and threw `Cannot access 'FOUNDERS' before initialization` at
 * import time — a 500 on the site's front door rather than an error on one
 * section. An imported binding is hoisted and initialised before the importing
 * module's body runs, so the ordering constraint is simply gone. The same
 * warning still applies to `MODULES`, which is still local to that file.
 *
 * ── ⚠️ These are theirs, not drafts ───────────────────────────────────────
 * Everything below was supplied by the person it is attributed to. The quotes
 * that stood here before were written FOR the page and were marked as needing
 * to be read and owned before they shipped; they never were, and they are now
 * replaced rather than edited. A quotation is the one thing on a website that
 * says "this person said this", so nothing here may be reworded to fit a
 * layout. If a line does not fit, the layout changes.
 *
 * Nor to fit a reading level. A site-wide plain-English copy pass (33309366)
 * once rewrote every `headline`, `quote`, paragraph and closing below into
 * simpler sentences; the founders asked for their exact words back, and they
 * were restored on 2026-12-04. A copy pass skips those four fields.
 *
 * What was corrected, and nothing else was:
 *   - Case and grammar. The source copy carried `i represents`, `mY mission`,
 *     `mY Belief` and `every institutions`. These are typing slips in a pasted
 *     draft, not voice.
 *   Each `headline` keeps the Title Case it was supplied in. It was once set to
 *   sentence case to match the site's other headings; the founders asked for
 *   their own capitals back (2026-12-04). Goutham's `quote` is his `headline`,
 *   capitals included, because the landing card compares the two exactly to
 *   avoid printing the line twice.
 *   - `Edu Orbiq` → `COMPANY`. The source spells the company with a space; the
 *     footer, the privacy policy, the terms and the structured-data graph all
 *     spell it as `COMPANY` does (`VisionBitz` since 2026-12-16; it was
 *     `EduOrbiq`). A reviewer at a mailbox provider compares exactly
 *     that, so the name is interpolated from one constant instead of being a
 *     fourth spelling. See `contact.ts`.
 *
 * ── On the claims ─────────────────────────────────────────────────────────
 * The note that used to sit here argued against unverifiable lines — "a decade
 * of experience, a passion for education" — on the grounds that a reader
 * cannot check them. The copy below contains some. That is a decision taken
 * with the founders rather than an oversight: these are each person's own
 * first-person account of themselves, which is what a profile is, and they are
 * signed by being attributed. The *product* claims on the landing page are
 * still held to the old standard, and should stay there.
 */

import { COMPANY } from './contact';

export type Founder = {
  /** As it is printed. The monogram is the first letter of it. */
  name: string;
  /**
   * Short enough for the card's second line and for `jobTitle` in the graph.
   * The full ceremonial form ("Chief Technology Officer") is deliberately not
   * carried as a second field: one of the two was supplied spelled out and the
   * other abbreviated, and inventing the missing halves to make a matched pair
   * would be writing somebody's title for them.
   */
  role: string;
  /** The URL fragment the landing card links to on `/founders`. */
  slug: string;
  /** Their words, on the landing card. Owned by them — see the note above. */
  quote: string;
  /** The statement the full profile opens on. */
  headline: string;
  /**
   * The profile's prose, in order.
   *
   * Plain strings, and the mid-sentence bold of the source copy is not carried
   * across. The bolding marked four or five long phrases per bio — the shape a
   * LinkedIn summary has — and at this measure it reads as a page raising its
   * voice at the reader. The emphasis the copy was reaching for is given
   * structurally instead: the headline is set large and lit, and the line each
   * bio closes on gets the mint rule. Every word survives; only the weight
   * moved.
   */
  paragraphs: readonly string[];
  /** The line the profile closes on, under its own label. */
  closing: { label: string; text: string };
};

export const FOUNDERS: readonly Founder[] = [
  {
    name: 'Goutham',
    role: 'Founder & CEO',
    slug: 'goutham',
    headline: 'Great Ideas Aren’t Limited to Great Institutions. They’re Defined by Execution.',
    quote: 'Great Ideas Aren’t Limited to Great Institutions. They’re Defined by Execution.',
    paragraphs: [
      'I believe the best minds are not found only in IITs or IIMs. Great ideas, relentless effort, and the ability to execute them effectively are what truly make a difference.',
      'With over 10 years of experience in EdTech and SaaS platforms, I have gained first-hand insights into the real challenges schools face in their day-to-day operations, technology adoption, and digital transformation.',
      `At ${COMPANY}, I turn these practical insights into smart, scalable, and affordable technology solutions that solve real problems—not just add more technology.`,
    ],
    closing: {
      label: 'My vision',
      text: 'To make quality technology and world-class digital infrastructure accessible to every institution.',
    },
  },
  {
    name: 'Deepak',
    role: 'Co-founder & CTO',
    slug: 'deepak',
    headline: 'A Young Mind. A Revolutionary Vision. Technology That Transforms.',
    quote:
      'The future belongs to institutions that embrace technology—and our job is to make that future accessible to all.',
    paragraphs: [
      'I represent the next generation of technology innovators—driven by a forward-thinking mindset, a passion for innovation, and the ambition to build technology that makes a real difference.',
      'I believe that every educational institution deserves the right digital infrastructure to grow, innovate, and prepare for the future.',
      `At ${COMPANY}, I lead the technology vision, transforming ideas into intelligent, scalable, and practical solutions designed around the real needs of educational institutions.`,
      'My mission is to go beyond conventional technology and build a smarter digital ecosystem that empowers every institution to operate efficiently, grow confidently, and embrace the future of education.',
    ],
    closing: {
      label: 'My belief',
      text: 'The future belongs to institutions that embrace technology—and our job is to make that future accessible to all.',
    },
  },
];

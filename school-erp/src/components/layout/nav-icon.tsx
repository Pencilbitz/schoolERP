'use client';

import type { LucideIcon } from '@/components/icons';
import type { NavTone } from '@/lib/navigation';
import { cn } from '@/lib/utils';

/**
 * The menu glyphs.
 *
 * ── One green, and a rendered object on it ─────────────────────────────────
 * Each of the fifteen top-level modules wears a rendered 3D OBJECT — a small
 * PNG with its own modelling and lighting (see `NAV_GLYPH_3D`) — on a chip in
 * the brand's green (see `MODULE_CHIP` and the `.nav-chip` block in
 * `globals.css`). Everything else in the menu — the pages inside a module, the
 * settings entries, the parent portal's own rail — keeps its Lucide stroke in
 * `currentColor` on a chip from one of the six coarse tone buckets.
 *
 * This carried two signals once: a hue per module AND the object, so the eye
 * got a colour to aim at and a shape to confirm on. The hues are gone and the
 * object carries it alone. That works only because the object is doing far more
 * than it used to — a distinct render filling most of its chip rather than a
 * stroke floating in one — and it is the reason the renders have to stay
 * distinguishable FROM EACH OTHER, not merely apt. There is no longer a second
 * signal to fall back on when two of them look alike.
 *
 * ── What the renders cost, and why the chip absorbs it ─────────────────────
 * A render's colours are baked into its pixels, so — unlike the stroke beside
 * it — a module glyph cannot follow the theme. That is the real price and it is
 * being paid knowingly. It is survivable here only because the chip does the
 * theming instead: pale hue-washed ground in light, a dark saturated slab in
 * dark, and a bright object reads on both the way an app icon reads on a phone
 * in either mode. A render on a flat white row would not have.
 *
 * ── Why not Lottie ─────────────────────────────────────────────────────────
 * The same objection as the PNGs, one layer up, minus their payoff. A Lottie
 * file carries its own colours AND needs a player, so it would either ignore
 * the palette or need recolouring at runtime on every render. The player, and
 * ten files averaging 20KB, would be the price of that.
 *
 * ── Nothing moves ──────────────────────────────────────────────────────────
 * These glyphs used to carry a movement each on hover — a cap tipping, a bell
 * swinging, a gear turning a quarter — driven by framer-motion variants that
 * the row above inherited into. That is gone, deliberately and entirely: no
 * variants, no `whileHover`, no motion element, and no `prefers-reduced-motion`
 * branch, because there is no longer a motion to spare anybody.
 *
 * What it buys is the menu's weight. This component renders on every surface of
 * the shell — rail, dock, grid, sidebar, module menu, customiser, parent rail —
 * so it was framer-motion's largest single point of entry into the first paint,
 * for an effect that only ever fired under a pointer that had already arrived.
 * The hover feedback that remains is the chip's own: `.nav-chip:hover` in
 * `globals.css` lifts and brightens on a CSS transition, which is the same
 * signal without the runtime.
 */

/**
 * Keyed by href — the one thing about a module that cannot drift, where labels
 * get reworded and order is a per-person preference.
 *
 * A module with no entry here falls back to its Lucide stroke, so adding a
 * sixteenth module is a working menu first and a render later. This map is
 * also what `navTile` reads to decide whether an href IS a top-level module,
 * so an entry added here changes two things at once: the glyph, and the green
 * chip under it.
 *
 * The objects are chosen to be distinguishable FROM EACH OTHER at 22px, which
 * is a stricter test than being individually apt — Fees and Payroll are both
 * money and get a receipt and a wallet.
 *
 * The purchases and transactions renders are still on disk and no longer
 * mapped: those two modules were folded into the Inventory Store, which keeps the
 * carton. They are one line each away from coming back.
 *
 * The assets are ours, generated as one contact sheet and cut to 128px by
 * `scripts/icons/slice-nav-sheet.py`; see `public/nav-3d/LICENSE.md` for the
 * subjects, and for why a replacement sheet has to be drawn on a colour the
 * artwork does not itself contain.
 */
const WORKFLOW_GLYPHS: Record<string, string> = {
  '/academics/calendar': '/nav-3d/calendar.png',
  '/students/leave': '/nav-3d/leave.png',
  '/staff/leave': '/nav-3d/leave.png',
  '/helpdesk': '/nav-3d/ticket.png',
  // A clipboard: the nearest render to a task list. A drawing of its own is
  // one line here once the sheet is re-cut.
  '/tasks': '/nav-3d/forms.png',
  '/communication/forms': '/nav-3d/forms.png',
  '/discipline': '/nav-3d/conduct.png',
  '/exams/timetable': '/nav-3d/exam-timetable.png',
  '/parent/calendar': '/nav-3d/calendar.png',
  '/parent/leave': '/nav-3d/leave.png',
  '/parent/helpdesk': '/nav-3d/ticket.png',
};

export const NAV_GLYPH_3D: Record<string, string> = {
  ...WORKFLOW_GLYPHS,
  '/dashboard': '/nav-3d/dashboard.png',
  '/admission': '/nav-3d/admission.png',
  '/students': '/nav-3d/students.png',
  '/staff': '/nav-3d/staff.png',
  '/payroll': '/nav-3d/payroll.png',
  '/attendance': '/nav-3d/attendance.png',
  '/health': '/nav-3d/health.png',
  '/exams': '/nav-3d/exams.png',
  '/fees': '/nav-3d/fees.png',
  '/communication': '/nav-3d/communication.png',
  '/front-office': '/nav-3d/front-office.png',
  '/library': '/nav-3d/library.png',
  '/transport': '/nav-3d/transport.png',
  '/chat': '/nav-3d/chat.png',
  '/inventory': '/nav-3d/inventory.png',
  '/settings': '/nav-3d/settings.png',

  /*
   * The parent portal's rail, on the same renders.
   *
   * These are top-level destinations in their own shell exactly as the fifteen
   * above are in theirs, and the portal is meant to read as the same product
   * seen from a different chair. Without an entry here every tile fell back to
   * its Lucide stroke, so a parent got a rail of flat 2px glyphs beside a staff
   * rail of rendered objects — the single most visible place the two shells
   * still looked like two products.
   *
   * The renders are REUSED rather than redrawn, and the mapping is by meaning
   * rather than by name: Results wears the exams object, Notices the
   * communication one, Profile the students one. That is the point — a family
   * and a clerk looking at marks are looking at the same object.
   */
  '/parent': '/nav-3d/dashboard.png',
  '/parent/attendance': '/nav-3d/attendance.png',
  '/parent/results': '/nav-3d/exams.png',
  '/parent/exams': '/nav-3d/exam-timetable.png',
  '/parent/fees': '/nav-3d/fees.png',
  '/parent/library': '/nav-3d/library.png',
  '/parent/notices': '/nav-3d/communication.png',
  '/parent/messages': '/nav-3d/messages.png',
  '/parent/forms': '/nav-3d/forms.png',
  '/parent/conduct': '/nav-3d/conduct.png',
  '/parent/documents': '/nav-3d/documents.png',
  '/parent/transport': '/nav-3d/transport.png',
  '/parent/chat': '/nav-3d/chat.png',
  '/parent/profile': '/nav-3d/students.png',
};

/**
 * The chip class for one hue.
 *
 * Only the six the tone buckets use survive — the twelve module hues went with
 * `MODULE_CHIP` above. Written as literal class strings rather than assembled
 * from a template,
 * because Tailwind reads this file as TEXT: `[--nav-h:163]` has to appear
 * verbatim in the source for the arbitrary property to be generated at all. A
 * `[--nav-h:${hue}]` would compile, pass review, and produce an uncoloured
 * chip in production — the worst kind of failure this file could have.
 */
const HUE_CHIP: Record<string, string> = {
  '16-0.132': 'nav-chip [--nav-h:16] [--nav-c:0.132]',
  '232-0.022': 'nav-chip [--nav-h:232] [--nav-c:0.022]',
  '72': 'nav-chip [--nav-h:72]',
  '152': 'nav-chip [--nav-h:152]',
  /* Deliberately nameless. `.nav-chip` falls back to `--brand-h`/`--brand-c`,
     which a school's saved theme moves — so the brand-coloured chips follow the
     brand instead of staying emerald under a rose application. It used to be a
     literal 163, and that literal was the reason a school could re-colour every
     button in the product and watch its menu tiles refuse. */
  brand: 'nav-chip',
  '258': 'nav-chip [--nav-h:258]',
};

/**
 * The chip every top-level module wears.
 *
 * This was eighteen hues, one per module, chosen so no two ADJACENT entries in
 * `PRIMARY_NAV` sat within 30° of each other — a colour to aim at, with the
 * rendered object on top of it to confirm on. Two signals, deliberately.
 *
 * It is one green now, the brand's own, and the hue signal is gone. That is a
 * real loss and it is being taken knowingly: a rail of eighteen identical
 * grounds cannot be aimed at by colour, so the object is now carrying the
 * identity by itself. What makes that survivable is that the object got much
 * better at the job in the same stretch of work — it is a distinct render
 * filling most of its chip, not a 2px stroke in the corner of one — and the
 * eighteen hues were competing with it rather than helping by the end.
 *
 * Restoring them is a revert of this constant plus the map above it; the CSS in
 * `.nav-chip` never stopped being able to take any hue.
 */
const MODULE_CHIP = HUE_CHIP.brand;

/**
 * A module's tone is what identifies it once the tree collapses to icons —
 * eight identical grey glyphs make people hover every one of them.
 *
 * Six buckets for everything that is NOT one of the fifteen top-level modules
 * — the pages inside a module, the settings entries, the parent portal's own
 * rail — where "this is a warning sort of thing" is all the identity there is
 * to carry. Modules take the green `MODULE_CHIP` and skip this map; see
 * `navTile`. These stay coloured rather than joining the green, because
 * `destructive` and `warning` mean something a flat brand colour would erase.
 *
 * The icon sits in a tinted chip rather than floating on the row. A bare glyph
 * on a white ground is the same weight as the label beside it, so a column of
 * them reads as texture. The chip gives each one a fixed, findable target — the
 * eye goes to the amber square for Staff without reading the word — and it is
 * the same shape whether the row is active, hovered or idle, which is what
 * stops the list moving under the cursor.
 */
export const TONE_TILE: Record<NavTone, string> = {
  primary: HUE_CHIP.brand,
  success: HUE_CHIP['152'],
  warning: HUE_CHIP['72'],
  info: HUE_CHIP['258'],
  destructive: HUE_CHIP['16-0.132'],
  neutral: HUE_CHIP['232-0.022'],
};

/**
 * The INK a menu-row glyph is drawn in, for the rows that carry no chip.
 *
 * A module tile is a chip: a coloured square big enough to be aimed at. A row
 * inside a submenu is not — twenty-three chips stacked in a 300px panel is a
 * column of squares with words beside them, and it doubles the height of a list
 * whose whole job is to be scanned. So the leaf rows keep a bare stroke and
 * take their colour here instead.
 *
 * Same six buckets, same meanings, so the two surfaces agree: what is amber in
 * the settings hub is amber in the menu. `-strong` rather than the raw token on
 * three of them because the raw amber and blue are chip GROUNDS — pale by
 * design — and a 1.5px stroke in them is invisible on white.
 *
 * `neutral` is the one that is deliberately not a colour: it is the bucket for
 * a row that means nothing in particular, and inventing a hue for it would take
 * the meaning out of the other five.
 */
export const TONE_INK: Record<NavTone, string> = {
  primary: 'text-primary',
  success: 'text-success-strong',
  warning: 'text-warning-strong',
  info: 'text-info-strong',
  destructive: 'text-destructive',
  neutral: 'text-muted-foreground',
};

/**
 * The surface a glyph sits on, given which module it belongs to.
 *
 * One entry point for every caller — the rail, the dock, the grid, the sidebar,
 * the module menu and the customiser all ask this and get back a class string,
 * so the look of a menu glyph is decided in exactly one place.
 *
 * Membership is read off `NAV_GLYPH_3D` rather than a second list, because
 * "has a render" and "is a top-level module" are the same set and keeping two
 * copies of it is how they drift apart. Everything else — the pages inside a
 * module, the settings entries, the parent portal's rail — keeps the six tone
 * buckets, where `destructive` and `warning` still carry meaning worth colouring
 * and a flat green would throw that away.
 *
 * It stays a chip in both cases rather than going transparent: in the rail and
 * the dock the square IS the button, and a button needs a surface to be hovered
 * and pressed against.
 */
export function navTile(href: string | undefined, tone: NavTone | undefined): string {
  if (href && href in NAV_GLYPH_3D) return MODULE_CHIP;
  return TONE_TILE[tone ?? 'primary'];
}

export function NavIcon({
  icon: Icon,
  href,
  trigger = 'group',
  className,
}: {
  icon: LucideIcon;
  /**
   * The module this glyph belongs to.
   *
   * Accepted so a caller hands the module's identity to ONE component rather
   * than splitting it between the tile and the glyph. Given a module with a
   * rendered object in `NAV_GLYPH_3D`, that is drawn instead of `icon`;
   * otherwise `icon` is, which is what every non-module glyph in the menu
   * relies on. The colour of the chip around it comes from `navTile`.
   */
  href?: string;
  /**
   * How the glyph sits in whatever contains it. It named the hover owner back
   * when the glyph moved; what survives is the layout half of that distinction,
   * which is the half the rail actually depends on.
   *
   * `group` — the glyph is one item in a row, sized by `className`.
   *
   * `self` — the glyph fills its box, for the rail and dock, where the tile IS
   * the button and the corners of the square have to be part of the target.
   * `inline` — the glyph takes the dimensions of a submenu icon.
   */
  trigger?: 'group' | 'self' | 'inline';
  className?: string;
}) {
  const glyphs = trigger === 'inline' ? WORKFLOW_GLYPHS : NAV_GLYPH_3D;
  const glyph = href ? glyphs[href] : undefined;

  return (
    <span
      className={cn(
        'flex items-center justify-center',
        // A glyph is always measured against its chip, so it always fills one.
        // A Lucide stroke is not — it keeps the caller's own size, because a
        // stroke at 96% of a tile is a scribble, and in a row a stretched span
        // would fight the flex layout it sits in.
        trigger === 'inline' ? className : (glyph || trigger === 'self') && 'size-full',
      )}
      data-module={href}
      aria-hidden
    >
      {glyph ? (
        // next/image is the wrong shape for this: fifteen fixed-size 128px
        // PNGs already sized for 3x would each become a `/_next/image` round
        // trip to produce the same bytes back, on the one surface that has to
        // be painted before anything else is usable.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={glyph}
          alt=""
          className={cn(
            'shrink-0 object-contain',
            // Sized against the CHIP, not against a number the caller passed.
            //
            // This used to be the caller's `className` times a fixed `scale-`,
            // which quietly assumed every caller picked the same glyph-to-chip
            // ratio. They did not: the rail asks for 20px in a 44px chip, the
            // grid for half its tile, the sidebar for 18px in a 32px chip. One
            // multiplier over three different ratios cannot land, and at the
            // scale needed to make the rail read the sidebar's glyphs stood at
            // 121% of their chips — overflowing, on the surface least likely to
            // be the one being looked at while the number was tuned.
            //
            // A percentage of the parent removes the assumption instead of
            // restating it. The span is `size-full`, so this is 96% of whatever
            // chip contains it, and a caller changing its tile size gets a glyph
            // that follows. It is what makes the tiles resizable at all: heights
            // move in the callers, and nothing here has to be re-tuned after.
            //
            // 78 leaves a ring of chip visible around every object. It was 96,
            // which packed the object to the rim: legible, and it turned the
            // chip into a hairline and the column into a strip of pictures with
            // nothing between them. The gap is doing real work at this density —
            // it is what makes each row read as a discrete target rather than as
            // texture, and with the module hues gone the chip needs to be
            // visible as a shape since it is no longer visible as a colour.
            trigger === 'inline' ? 'size-full' : 'size-[78%]',
            // A shadow of its own, so the object sits ON the chip rather than
            // in it — and it has to flip, because a drop shadow only separates
            // an object from a ground LIGHTER than the object. In dark the
            // relationship inverts and a dark shadow does nothing: the near
            // black figures of Students on a dark green slab lose their
            // silhouette entirely. So dark gets a faint light halo instead,
            // which is the same job done from the other side.
            '[filter:drop-shadow(0_1px_1.5px_oklch(0_0_0/0.28))]',
            'dark:[filter:drop-shadow(0_0_1.2px_oklch(1_0_0/0.42))_drop-shadow(0_1px_2px_oklch(0_0_0/0.45))]',
          )}
          // A menu is the first thing painted and the last thing you want
          // popping in a row at a time.
          loading="eager"
          decoding="async"
          // dnd-kit reorders these rows in the customiser, and a browser's own
          // image drag would otherwise start instead of the sortable's.
          draggable={false}
        />
      ) : (
        <Icon className={trigger === 'inline' ? 'size-full' : className} />
      )}
    </span>
  );
}

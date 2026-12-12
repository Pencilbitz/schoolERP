import {
  BookOpen,
  Bus,
  CircleAlert,
  ClipboardList,
  Contact,
  FileText,
  HeartPulse,
  Home,
  IndianRupee,
  Landmark,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
  Users,
} from "@/components/icon-set";
import type { ReactNode } from "react";

import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

/** One size for every section glyph, so the tiles line up across three forms. */
const GLYPH = "size-5";

/**
 * The chrome the long record forms share — admission, student, staff.
 *
 * All three are the same object: a school's own list of sections, each holding
 * a school's own list of fields, rendered as tabs over a card. They looked the
 * same too: an unlabelled grey panel that gave the reader nothing to navigate
 * by except reading every heading. A staff record has eight of those sections
 * and a person filling one in loses their place.
 *
 * So each section gets a colour and a glyph, and keeps them everywhere it
 * appears — on its tab, on its panel header, in the same order. That is the
 * argument the fee tiles and the admission stages already make on their own
 * screens: colour that stays put is recognised, and a wall of grey is not.
 *
 * A plain module, not a client one. It holds no state and no handlers, so a
 * `'use client'` directive here would open a boundary for nothing and stop
 * server components rendering it.
 */

export interface SectionTone {
  /** The filled glyph square. */
  tile: string;
  /** The dot on a tab, and the underline of the selected one. */
  dot: string;
  text: string;
}

/**
 * One tone for every section (2026-12-12).
 *
 * Sections used to rotate through six saturated colours. They are told apart
 * by their number, title and icon now, and the tone is the product's own
 * quiet lilac: a tinted tile on the section rail and the primary dot on the
 * selected step.
 */
const SECTION_TONE: SectionTone = {
  tile: "bg-primary-subtle text-primary-subtle-foreground",
  dot: "bg-primary",
  text: "text-primary-subtle-foreground",
};

/**
 * The glyph for a section, matched on the words it is titled with.
 *
 * A school's own section has a database id for a key and matches nothing, which
 * is the point of the fallback: every section gets a glyph, and the ones this
 * application shipped get a recognisable one.
 *
 * The table holds *elements*, not component types. Selecting a component into a
 * local during render — `const Icon = iconFor(title)` — is what the React
 * compiler means by "cannot create components during render", and it refuses to
 * optimise the component that does it. An element is an ordinary value.
 */
const SECTION_ICONS: { match: RegExp; icon: ReactNode }[] = [
  {
    match: /personal|identity|basic|student|profile/,
    icon: <User className={GLYPH} aria-hidden />,
  },
  {
    match: /parent|guardian|family|father|mother/,
    icon: <Users className={GLYPH} aria-hidden />,
  },
  {
    match: /contact|address|communication/,
    icon: <Contact className={GLYPH} aria-hidden />,
  },
  {
    match: /academic|class|education|previous|school/,
    icon: <BookOpen className={GLYPH} aria-hidden />,
  },
  {
    match: /document|upload|certificate/,
    icon: <FileText className={GLYPH} aria-hidden />,
  },
  {
    match: /fee|payment|account|bank|salary|payroll/,
    icon: <IndianRupee className={GLYPH} aria-hidden />,
  },
  {
    match: /medical|health|blood/,
    icon: <HeartPulse className={GLYPH} aria-hidden />,
  },
  { match: /transport|bus|route/, icon: <Bus className={GLYPH} aria-hidden /> },
  {
    match: /employment|service|job|designation|department/,
    icon: <Landmark className={GLYPH} aria-hidden />,
  },
  {
    match: /emergency|phone|mobile/,
    icon: <Phone className={GLYPH} aria-hidden />,
  },
  {
    match: /other|additional|custom|extra/,
    icon: <Sparkles className={GLYPH} aria-hidden />,
  },
  {
    match: /residence|hostel|home/,
    icon: <Home className={GLYPH} aria-hidden />,
  },
  {
    match: /verification|approval|status/,
    icon: <ShieldCheck className={GLYPH} aria-hidden />,
  },
];

export function sectionIcon(title: string): ReactNode {
  const haystack = title.toLowerCase();
  return (
    SECTION_ICONS.find((entry) => entry.match.test(haystack))?.icon ?? (
      <ClipboardList className={GLYPH} aria-hidden />
    )
  );
}

export interface FormSection {
  key: string;
  title: string;
  description?: string;
  /** How many fields the section holds, shown on its tab so nothing looks empty. */
  count?: number;
  /**
   * How many of them the school has made mandatory. Marked with an asterisk, so
   * somebody deciding which of eight tabs they are allowed to skip can see the
   * answer without opening all eight.
   */
  required?: number;
  /**
   * True when a refused submit left a message on one of this section's fields.
   *
   * The form already switches to the first failing tab, but that only says
   * where to start: with the failure marked on every tab that holds one, a
   * second failure on a section further along is visible from here rather than
   * discovered after the next Save.
   */
  invalid?: boolean;
}

/**
 * The tab bar. Must be rendered inside a `<Tabs>`.
 *
 * The count sits on the tab because a section with two fields and a section
 * with twenty look identical until one is opened, and knowing which is which is
 * most of deciding where to start.
 */
/**
 * The hover title on a section control: where it sits, how big it is, and how
 * much of it the school has made mandatory.
 *
 * One function because the strip and the column are the same control at two
 * orientations, and they had drifted to two different titles — the strip named
 * only the required count, the column the same, and neither mentioned the
 * number sitting on the badge beside it.
 */
function describeSection(section: FormSection, index: number): string {
  const parts = [`Section ${index + 1}: ${section.title}`];
  if (typeof section.count === "number" && section.count > 0) {
    parts.push(`${section.count} field${section.count === 1 ? "" : "s"}`);
  }
  const required = section.required ?? 0;
  if (required > 0) parts.push(`${required} required`);
  return parts.join(" — ");
}

export function FormTabBar({ sections }: { sections: FormSection[] }) {
  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-1">
      <TabsList className="h-auto gap-1 p-1">
        {sections.map((section, index) => {
          const tone = SECTION_TONE;
          const required = section.required ?? 0;
          return (
            <TabsTrigger
              key={section.key}
              value={section.key}
              title={describeSection(section, index)}
              className={cn(
                "gap-2 rounded-md px-3 py-2 text-sm",
                section.invalid &&
                  "text-destructive data-[state=active]:text-destructive",
              )}
            >
              {/* The failure replaces the colour dot rather than joining it:
                  two markers in one 8px slot is a smudge, and a section that
                  has just refused a save has nothing more useful to say than
                  that it did. */}
              {section.invalid ? (
                <CircleAlert className="size-3.5 shrink-0" aria-hidden />
              ) : (
                <span
                  className={cn("size-2 shrink-0 rounded-full", tone.dot)}
                  aria-hidden
                />
              )}
              {section.title}
              {typeof section.count === "number" && section.count > 0 && (
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-[0.65rem] font-medium tabular-nums",
                    section.invalid
                      ? "bg-destructive-subtle text-destructive"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {section.count}
                </span>
              )}
              {required > 0 && !section.invalid && (
                <span className="-ml-1 text-destructive" aria-hidden>
                  *
                </span>
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </div>
  );
}

/**
 * The sections as a place to stand, not a strip to squeeze into.
 *
 * Eight sections is where a tab strip stops working. At 1440px the admission
 * form's eight titles fill the row edge to edge with nothing spare; below that
 * they become a horizontally scrolling strip where the section you want is off
 * the side and the one you are on may be too. The strip is also the only map of
 * the form there is, and a map you have to scroll is not one you read.
 *
 * So above `xl` it turns ninety degrees and becomes a column beside the fields,
 * where eight rows fit comfortably and each can afford its glyph, its count and
 * its required marker without abbreviation. Below `xl` it is the strip it
 * always was — a column would eat the width the fields need.
 *
 * The same `TabsTrigger`s either way. The orientation is a layout decision and
 * not a different control: switching between two sets of triggers would hand
 * the keyboard two tab stops for one section and leave a screen reader
 * announcing eight tabs twice.
 */
export function FormSectionNav({ sections }: { sections: FormSection[] }) {
  return (
    <div className="relative -mx-1 xl:mx-0">
      {/* The strip scrolls and nothing said so: eight sections run off the
          right edge at every width below `xl`, and a row that ends flush with
          the page looks like a row that has ended. The fade is painted in the
          page's own colour, so it is invisible until there is something under
          it — a school with three sections sees nothing. */}
      <span
        className="pointer-events-none absolute inset-y-0 right-0 z-10 w-10 bg-gradient-to-l from-background to-transparent xl:hidden"
        aria-hidden
      />
      <TabsList
        variant="rail"
        className="flex w-auto max-w-full flex-row items-stretch justify-start overflow-x-auto px-1 pb-1 xl:w-full xl:flex-col xl:overflow-visible xl:px-0 xl:pb-0"
      >
        {sections.map((section, index) => {
          const tone = SECTION_TONE;
          const required = section.required ?? 0;

          return (
            <TabsTrigger
              key={section.key}
              value={section.key}
              title={describeSection(section, index)}
              className={cn(
                // `flex-none` because the base trigger is `flex-1`: in a scrolling
                // strip that would divide the row between eight items and clip
                // every title rather than letting the row overflow.
                "flex-none justify-start gap-2.5 text-left xl:w-full",
                section.invalid &&
                  "text-destructive data-[state=active]:text-destructive",
              )}
            >
              {/* The glyph ships at `size-5` for the panel header's larger tile.
                The descendant selector outranks that class, which is the only
                way to resize an element the icon table already built. */}
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-md [&_svg]:size-4",
                  section.invalid
                    ? "bg-destructive-subtle text-destructive"
                    : tone.tile,
                )}
                aria-hidden
              >
                {section.invalid ? <CircleAlert /> : sectionIcon(section.title)}
              </span>

              {/* The position, on the column only.

                  The panel header already says "3 / 8" once you are inside a
                  section; until then the rail is a list of eight titles with
                  nothing saying they are meant to be worked in order, and the
                  order is the whole reason the school arranged them. There is
                  no room for it in the scrolling strip below `xl`, where the
                  titles are already competing for the width. */}
              <span
                className="hidden shrink-0 text-[11px] font-semibold tabular-nums text-muted-foreground xl:inline"
                aria-hidden
              >
                {index + 1}.
              </span>

              <span className="truncate">{section.title}</span>

              {required > 0 && (
                <span className="-ml-1.5 text-destructive" aria-hidden>
                  *
                </span>
              )}

              {typeof section.count === "number" && section.count > 0 && (
                <span
                  className={cn(
                    "ml-auto rounded-full px-1.5 py-0.5 text-[0.65rem] font-medium tabular-nums",
                    section.invalid
                      ? "bg-destructive-subtle text-destructive"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {section.count}
                  {/* The bare number reads as a count of records on a screen
                      full of them. Said once, for a reader who cannot see that
                      it sits at the end of a section row. */}
                  <span className="sr-only"> fields</span>
                </span>
              )}
            </TabsTrigger>
          );
        })}
      </TabsList>
    </div>
  );
}

/**
 * One section's panel: a numbered header and the fields beneath it.
 *
 * The step number leads, the way a printed form numbers its parts — it tells
 * you how far through you are without making you count tabs — and the section's
 * glyph sits quietly at the far end, the same glyph its tab carries.
 */
export function FormPanel({
  index,
  total,
  title,
  description,
  footer,
  children,
  className,
}: {
  index: number;
  total?: number;
  title: string;
  description?: string;
  /**
   * The strip under the fields — where the section-to-section navigation goes.
   *
   * A section is not the whole form and the reader is not finished when they
   * reach the bottom of one, so the bottom of one is exactly where the way to
   * the next belongs. Without it the only route onward is the tab bar, which on
   * the Parents section is seventeen hundred pixels back up.
   */
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("surface-card overflow-hidden", className)}>
      <header className="flex items-center gap-3.5 border-b border-border bg-card px-5 py-4">
        <span
          className="flex size-8 shrink-0 items-center justify-center bg-primary text-sm font-semibold tabular-nums text-primary-foreground"
          aria-hidden
        >
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="break-words text-[0.9375rem] font-semibold tracking-[-0.01em]">
            {title}
          </h3>
          {description && (
            <p className="mt-0.5 break-words text-xs text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {typeof total === "number" && (
          <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
            Section {index + 1} of {total}
          </span>
        )}
        <span
          className="hidden size-8 shrink-0 items-center justify-center text-muted-foreground sm:flex [&_svg]:size-[1.125rem]"
          aria-hidden
        >
          {sectionIcon(title)}
        </span>
      </header>

      <div className="p-5 sm:p-6">{children}</div>

      {footer && (
        <div className="border-t border-border bg-surface px-5 py-3">
          {footer}
        </div>
      )}
    </section>
  );
}

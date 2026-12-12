import { buildMarkTable, type SubjectMetric } from '@/features/exams/mark-table';
import { HIDE_IF_EMPTY } from '@/features/templates/merge';

/**
 * A report card as a list of blocks, and the compiler that turns it into HTML.
 *
 * ── Why a compiler and not a renderer ─────────────────────────────────────
 * The tempting design is to teach the print path to render blocks. It would be
 * less code here and it is the wrong shape: the card would then have two
 * descriptions — the blocks and the HTML — and every consumer would have to
 * agree about which one is true. `report-card-print.ts`, the parent portal and the
 * publish stamp all read `html`, and a released card is supposed to be frozen
 * as the design it was released under.
 *
 * So this compiles. Blocks are the source a person edits; HTML is the artefact
 * everything reads. One direction, no disagreement possible, and every card
 * ever printed keeps printing through the path that printed it yesterday.
 *
 * ── Why the output is deliberately plain ──────────────────────────────────
 * Inline styles on ordinary tags, nothing else. `sanitize-template.ts` strips
 * anything it does not know, and it runs on save AND on render — so a compiler
 * that emitted something clever would emit it, have it stripped, and produce a
 * card that looked right in the builder and wrong on paper. Everything here is
 * on that allow-list on purpose.
 *
 * This module is imported by both the server action and the browser preview, so
 * it must stay pure: no `next/*`, no DOM, no Supabase.
 */

/* -------------------------------------------------------------------------- */
/* The blocks                                                                 */
/* -------------------------------------------------------------------------- */

export const MARKS_COLUMNS = [
  'line_no',
  'line_subject',
  'line_max',
  'line_marks',
  'line_percent',
  'line_grade',
  'line_result',
  /**
   * A term's combined columns — 0346's assessment groups, by SEQUENCE.
   *
   * ── Why four fixed tokens and not one per group ───────────────────────
   * A group is a row in a table, so the honest column list is dynamic: this
   * term has "Unit Tests" and that one has "Unit Tests" and "Practicals". A
   * dynamic list would have to reach the designer, which means threading a
   * term through a screen that today knows only the school — and a token
   * naming a uuid is unreadable in a designer and dead the moment the group is
   * recreated.
   *
   * The sequence is already the school's own answer to "where does this column
   * sit", set on the group. So the token names the POSITION, and the design
   * says "the first combined column of whichever term this card is for". That
   * survives a group being rebuilt, reads plainly in the picker, and needs no
   * plumbing at all.
   *
   * Four because a term with five combined columns is a spreadsheet, not a
   * report card. An unused one resolves to an empty string — the same rule
   * `show_marks` follows — so a card designed with two prints cleanly in a term
   * that has one.
   */
  'line_group_1',
  'line_group_2',
  'line_group_3',
  'line_group_4',
  /**
   * The subject's own components — "Written", "Internal Assessment" — by
   * POSITION, on exactly the argument the combined columns above are keyed on:
   * a design cannot name a column, because the next school calls it something
   * else, but every school's second column is its second.
   *
   * Four of the six the engine publishes. A card printing more than four
   * component columns beside Max, Marks, %, Grade and Result is a spreadsheet,
   * and the remaining two are reachable from a hand-written design.
   */
  'line_col_1',
  'line_col_2',
  'line_col_3',
  'line_col_4',
] as const;

export type MarksColumn = (typeof MARKS_COLUMNS)[number];

/** Which of the columns are 0346's combined ones. */
export const GROUP_COLUMNS: readonly MarksColumn[] = [
  'line_group_1',
  'line_group_2',
  'line_group_3',
  'line_group_4',
];

export const MARKS_COLUMN_LABELS: Record<MarksColumn, string> = {
  line_no: 'S.No',
  line_subject: 'Subject',
  line_max: 'Max',
  line_marks: 'Marks',
  line_percent: '%',
  line_grade: 'Grade',
  line_result: 'Result',
  /* The school renames these on the block — "Unit Tests", "Practicals" — using
     the heading override the picker already offers. The default says what it
     is rather than pretending to know. */
  line_group_1: 'Combined 1',
  line_group_2: 'Combined 2',
  line_group_3: 'Combined 3',
  line_group_4: 'Combined 4',
  /* Renamed on the block, like the combined ones. The default says what it is
     rather than guessing that the first column is called "Written". */
  line_col_1: 'Component 1',
  line_col_2: 'Component 2',
  line_col_3: 'Component 3',
  line_col_4: 'Component 4',
};

/** Which of the card's own remark voices a remarks block prints. */
export const REMARK_TOKENS = ['remark_subject', 'remark_class', 'remark_principal'] as const;
export type RemarkToken = (typeof REMARK_TOKENS)[number];

export const REMARK_LABELS: Record<RemarkToken, string> = {
  remark_subject: "Subject teacher's remark",
  remark_class: "Class teacher's remark",
  remark_principal: "Principal's remark",
};

/* -------------------------------------------------------------------------- */
/* The card's own colours and type                                            */
/* -------------------------------------------------------------------------- */

/**
 * One palette for the whole card.
 *
 * Card-level rather than per-block because "our school colour" is one decision.
 * A block may override a colour where it genuinely differs — a warning strip, a
 * shaded totals row — and everything else follows the theme, so changing the
 * house colour is one field rather than eleven and a missed one.
 */
export interface CardTheme {
  /** Table headings, rules and anything the school wants to read as "ours". */
  accent: string;
  /** Body text. */
  ink: string;
  /** Captions and labels. */
  muted: string;
  /** Table and box borders. */
  rule: string;
  /** The page behind everything. White unless a school wants a tint. */
  page: string;
  /** Heading text drawn ON the accent — flipped so it stays readable. */
  onAccent: string;
  fontFamily: string;
  /** Base body size in px. Everything else is relative to it. */
  fontSize: number;
}

export const DEFAULT_THEME: CardTheme = {
  accent: '#f2f2f2',
  ink: '#111111',
  muted: '#555555',
  rule: '#999999',
  page: '#ffffff',
  onAccent: '#111111',
  fontFamily: "Arial, Helvetica, sans-serif",
  fontSize: 12,
};

/**
 * Ready-made looks, so a school gets somewhere good without picking six
 * colours. Each one is a complete, print-safe palette — deliberately not
 * saturated backgrounds, which drink ink and photocopy as grey mud.
 */
export const THEME_PRESETS: { key: string; label: string; theme: CardTheme }[] = [
  { key: 'plain', label: 'Plain', theme: DEFAULT_THEME },
  {
    key: 'navy',
    label: 'Navy',
    theme: { ...DEFAULT_THEME, accent: '#1e3a8a', onAccent: '#ffffff', rule: '#94a3b8', muted: '#475569' },
  },
  {
    key: 'maroon',
    label: 'Maroon',
    theme: { ...DEFAULT_THEME, accent: '#7f1d1d', onAccent: '#ffffff', rule: '#a8a29e', muted: '#57534e' },
  },
  {
    key: 'forest',
    label: 'Forest',
    theme: { ...DEFAULT_THEME, accent: '#14532d', onAccent: '#ffffff', rule: '#9ca3af', muted: '#4b5563' },
  },
  {
    key: 'classic',
    label: 'Classic serif',
    theme: {
      ...DEFAULT_THEME,
      accent: '#eae5d9',
      onAccent: '#3f3a2f',
      ink: '#2b2b2b',
      rule: '#8a8578',
      fontFamily: "Georgia, 'Times New Roman', serif",
    },
  },
];

/** The fonts on offer. Print-safe families only — a webfont will not load. */
/**
 * The fonts on offer. Print-safe families only — a webfont will not load, and a
 * family the printer does not have falls back to whatever it does.
 *
 * ── Why every quote here is a SINGLE quote ────────────────────────────────
 * These land inside `style="…"`. A double quote in the value closes the
 * attribute, and the sanitiser then salvages the fragment before it and throws
 * the rest away — so `font-family:Georgia, "Times New Roman", serif` became
 * `font-family:Georgia,` and took the card's colour and background with it.
 * CSS accepts single quotes for a family name and HTML does not care about
 * them inside a double-quoted attribute.
 */
export const FONT_CHOICES = [
  { value: "Arial, Helvetica, sans-serif", label: 'Arial' },
  { value: "'Segoe UI', Roboto, sans-serif", label: 'Segoe UI' },
  { value: "Georgia, 'Times New Roman', serif", label: 'Georgia' },
  { value: "'Times New Roman', Times, serif", label: 'Times New Roman' },
  { value: "'Courier New', Courier, monospace", label: 'Courier' },
];

export type BlockType =
  | 'header'
  | 'title'
  | 'student'
  | 'marks_table'
  /**
   * The consolidated grid: terms across the top, subjects down the side.
   *
   * A different SHAPE from `marks_table`, not a setting on it. `marks_table` is
   * one row per subject with columns the school picks — Max, Marks, Grade — all
   * of them about THIS assessment. This one spans the year: Term I's four
   * assessments and Term II's two, each subject's total per term, and a Grand
   * Total under it. Expressing both through one block's settings would make
   * every card carry the options of the shape it is not.
   */
  | 'marks_grid'
  | 'subject_graph'
  | 'term_graph'
  | 'totals'
  | 'grade_key'
  | 'remarks'
  | 'signatures'
  | 'text'
  | 'image'
  | 'photo'
  | 'divider'
  | 'spacer'
  /**
   * Markup this designer did not write and must not rewrite.
   *
   * A card edited in the HTML editor comes back through `blocksFromHtml`, and
   * whatever it cannot recognise as one of the types above becomes one of
   * these — carried through the designer untouched and emitted again byte for
   * byte on save. It is what makes the two editors two doors onto one card
   * rather than two cards.
   */
  | 'raw';

/**
 * The union above, as a value — for the save action's zod enum.
 *
 * The two drifted once and the cost was the whole carry feature: the action's
 * hand-kept enum predated `raw`, `subject_graph` and `term_graph`, so every
 * canvas holding one was refused with a generic "check the highlighted fields"
 * — which presented as "the two editors do not sync", survived three
 * screen-level fixes, and was only found by reading the toast. The two
 * assertions below make the compiler the keeper: a member added to either side
 * alone is a type error here, not a refused save in production.
 */
export const BLOCK_TYPES = [
  'header',
  'title',
  'student',
  'marks_table',
  'marks_grid',
  'subject_graph',
  'term_graph',
  'totals',
  'grade_key',
  'remarks',
  'signatures',
  'text',
  'image',
  'photo',
  'divider',
  'spacer',
  'raw',
] as const satisfies readonly BlockType[];

// And the other direction: every union member is in the list.
type BlockTypesCoverUnion = [BlockType] extends [(typeof BLOCK_TYPES)[number]] ? true : never;
export const BLOCK_TYPES_COVER_UNION: BlockTypesCoverUnion = true;

export interface CardBlock {
  /** Stable within one design. Used as the React key and the drag id. */
  id: string;
  type: BlockType;

  /** `header` — the school's own details, and an optional crest. */
  logoUrl?: string;
  showAddress?: boolean;
  showPhone?: boolean;

  /** `raw` — markup the designer carries but does not understand. */
  html?: string;

  /**
   * `image` — where it sits on the page.
   *
   * `flow` (the default, and what every existing card means by its absence)
   * stacks the image between the blocks around it. `front` and `back` lift it
   * out of the stack entirely: it is pinned at `x`/`y` — per cent of the page's
   * width and height — above the card's content or behind it. A crest in the
   * corner, a watermark under the marks, a signature scan over the line.
   */
  placement?: 'flow' | 'front' | 'back';
  /** Per cent from the page's left edge. Slight bleed past 0–100 is allowed. */
  x?: number;
  /** Per cent from the page's top edge. */
  y?: number;

  /** `title`, `text` — free text, `{{tokens}}` and all. */
  text?: string;
  align?: 'left' | 'center' | 'right';

  /** `student` — which of the child's details print, in this order. */
  fields?: { token: string; label: string }[];
  columnsPerRow?: number;

  /** `marks_table` */
  columns?: MarksColumn[];
  headings?: Partial<Record<MarksColumn, string>>;
  zebra?: boolean;
  /**
   * How many subject rows the table has — FIXED SLOTS instead of a repeating
   * row.
   *
   * Unset keeps the original behaviour: one row carrying `{{line_...}}` tokens,
   * which `expandRows` repeats once per subject the class actually teaches.
   * That is the right default and the wrong thing for a school whose card is a
   * FORM: a printed report card with seven ruled lines has seven lines whether
   * or not the child sits seven papers, and the SCHOOL decides how many, not
   * the timetable.
   *
   * Set to a number and the table is emitted with exactly that many rows, each
   * bound to a subject POSITION: row 1 prints `{{subject_1_marks}}`, row 4
   * prints `{{subject_4_marks}}`. A position the class does not fill prints
   * blank or drops out, per `slotFallback`.
   *
   * Capped at `SUBJECT_SLOTS` — the number of positions the engine indexes. A
   * row past it could only ever be empty.
   */
  slots?: number;
  /**
   * What a row whose subject does not exist does: stay ruled and empty, or go.
   *
   * Both are wanted and neither is a default anybody can guess. A card that is
   * a FORM wants `blank` — the ruled line is the point. A card that is a
   * SUMMARY wants `hide`, so a five-subject class does not print fifteen empty
   * rows. `hide` is spelt with `data-hide-if-empty`, which travels inside the
   * row and needs no marker anywhere else in the document.
   */
  slotFallback?: 'blank' | 'hide';
  /**
   * WHICH subject positions print, and in what order — `[1, 2, 4, 5]`.
   *
   * ── Why a count is not enough ───────────────────────────────────────────
   * `slots: 6` prints positions 1 to 6, in order. That cannot express "every
   * subject except the third": a school that marks Mathematics but does not
   * print it on this card has no way to leave a hole in the middle. Nor can a
   * count reorder — a card that has always read Tamil, English, Science needs
   * to say so even when the timetable is ordered differently.
   *
   * Set this and it wins over `slots`: exactly these positions, in exactly
   * this order, one row each.
   *
   * ── The fragility, stated plainly ───────────────────────────────────────
   * A position is not a subject. `[1, 2, 4]` means "skip the THIRD subject",
   * and if the school reorders its subjects the third one is something else —
   * the card then hides the wrong row, silently and correctly. Excluding a
   * subject from the exam itself is the durable answer where it is available;
   * this is the answer where the subject must still be marked and totalled but
   * not printed.
   */
  slotPositions?: number[];

  /* `marks_grid` — the consolidated year grid, compiled by `buildMarkTable`.
     Named apart from the `marks_table` fields above so a card carrying both
     blocks cannot have one silently reading the other's settings. */
  /** How many terms run across the top. */
  gridTerms?: number;
  /** How many assessments each term shows. */
  gridAssessments?: number;
  /** How many subject rows are written. */
  gridSubjects?: number;
  /** Which figures each assessment column carries. */
  gridMetrics?: SubjectMetric[];
  /** End each term with "Marks Obtained" and "Grade", and a Grand Total row. */
  gridTotals?: boolean;
  /** Drop a subject row the class does not teach. */
  gridDynamic?: boolean;
  /** Only these assessment positions, in this order. Empty means all. */
  gridOnlyAssessments?: number[];
  /** Only these subject positions, in this order. Empty means all. */
  gridOnlySubjects?: number[];
  /** The leading column's heading. */
  gridHeading?: string;

  /**
   * `subject_graph` — a bar per subject, drawn in table cells.
   *
   * ── Why a bar and not a chart ─────────────────────────────────────────
   * A card is compiled to HTML once and merged per child by string
   * substitution, and `sanitizeTemplateHtml` refuses `<svg>` outright. So a
   * chart cannot be *drawn* here at all — what CAN be drawn is a row of table
   * cells whose `width` attribute is a token, which is how printed documents
   * have drawn bars since long before either of those constraints existed. It
   * prints on paper, in the parent portal and through headless Chrome without
   * any of them knowing this block exists.
   */
  /** How much of the row's width the bar track takes. The rest is labels. */
  barShare?: number;
  /** The bar itself. Unset follows the theme accent. */
  barColor?: string;
  /** The unfilled remainder of the track. */
  trackColor?: string;
  /** Print the class average for the subject beside the child's own figure. */
  showClassAverage?: boolean;

  /** `totals` — which summary figures print. */
  totals?: { token: string; label: string }[];

  /** `remarks` */
  remarks?: RemarkToken[];
  /** How many blank lines to leave when the remark is empty. */
  lines?: number;

  /** `signatures` */
  signatories?: string[];

  /** `spacer` */
  height?: number;

  /* ---- Width, and putting two blocks side by side ----------------------- */
  /**
   * How much of the card's width this block takes, as a percentage.
   *
   * Unset (or 100) is a full-width block on its own line, which is what every
   * block was before. Anything less lets the NEXT block sit beside it — so
   * "the child's details on the left, the photo on the right" is details at 68
   * and photo at 32, rather than a nesting container the school has to
   * understand first.
   *
   * Percent rather than pixels because the card is printed at whatever page
   * size the template is set to, and a 520px block is wrong on A5.
   */
  span?: number;

  /** How this block lines up against its neighbour when they share a row. */
  valign?: 'top' | 'middle' | 'bottom';

  /* ---- Colour, per block ------------------------------------------------ */
  /**
   * Overrides for THIS block only. Every one is optional and unset means "use
   * the theme" — so a school that recolours the card does not have to revisit
   * blocks it never customised.
   */
  color?: string;
  background?: string;
  borderColor?: string;
  /** Body size in px for this block. Unset follows the theme. */
  fontSize?: number;

  /* ---- `image` ----------------------------------------------------------- */
  /** A public URL. Uploads go to the `logos` bucket, which is public. */
  src?: string;
  /** Rendered width in px. Height follows to keep the aspect ratio. */
  width?: number;
  alt?: string;
  caption?: string;

  /* ---- `photo` ----------------------------------------------------------- */
  /** Height of the child's photo box in px; width follows the ratio. */
  photoHeight?: number;
}

/* -------------------------------------------------------------------------- */
/* Escaping                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Escape everything a person typed — EXCEPT the `{{token}}` braces.
 *
 * The braces have to survive: they are the whole point of the text, and
 * `renderTemplate` looks for them literally. Everything around them is escaped,
 * so a school that types `<script>` into a heading gets the words, and one that
 * types `Marks & Grades` gets an ampersand rather than a broken entity.
 *
 * Note this escapes the AUTHOR's text. The merge VALUES are escaped separately,
 * by `renderTemplate`, when the card is actually filled in — so a child called
 * `<b>Ann` cannot inject markup either.
 */
function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * An attribute value: quotes matter here, and braces must NOT survive.
 *
 * A quote is escaped for attributes and deliberately not for text — the
 * sanitiser un-escapes `&quot;` back to `"` in text content, so escaping it
 * there means what is stored differs from what is served on the very first
 * save. Correct either way; only one of them is stable.
 */
function escapeAttr(value: string): string {
  return escapeText(value)
    .replace(/"/g, '&quot;')
    .replace(/\{/g, '&#123;')
    .replace(/\}/g, '&#125;');
}

/* -------------------------------------------------------------------------- */
/* Resolving colour                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The palette a block is actually drawn in.
 *
 * Theme first, block override second. Every compiler takes this rather than
 * reaching for constants, which is what makes "change the accent" one edit —
 * and what stops a block quietly keeping a hard-coded grey after the school has
 * recoloured everything else.
 */
/**
 * A colour the sanitiser will actually keep.
 *
 * `sanitize-template.ts` matches `color` against `#hex`, `rgb()/rgba()` or a
 * bare CSS colour word, and DROPS THE WHOLE DECLARATION otherwise. Dropping is
 * silent, so an unvalidated value does not produce an error — it produces a
 * card whose heading is suddenly black, days later, on paper.
 *
 * Anything unrecognised falls back rather than being passed through, which also
 * closes the obvious injection: a "colour" of `red;position:fixed` cannot reach
 * the attribute at all.
 */
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i;

function safeColour(value: string | undefined, fallback: string): string {
  const trimmed = (value ?? '').trim();
  return COLOUR.test(trimmed) ? trimmed : fallback;
}

/** Same idea for a family list: the sanitiser allows `[\w\s,'"-]` and no more. */
const FONT = /^[\w\s,'-]+$/;

function safeFont(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return FONT.test(trimmed) ? trimmed : DEFAULT_THEME.fontFamily;
}

/** A size the CSS regex accepts, clamped to something printable. */
function safeSize(value: number | undefined, fallback: number): number {
  const size = Number(value);
  return Number.isFinite(size) && size >= 6 && size <= 48 ? Math.round(size) : fallback;
}

/**
 * The theme, with every field known-good.
 *
 * Applied once at the top of a compile rather than at each use, so no compiler
 * can forget — and so a stored theme written before a rule tightened still
 * renders instead of half-rendering.
 */
export function safeTheme(theme?: Partial<CardTheme> | null): CardTheme {
  const source = { ...DEFAULT_THEME, ...(theme ?? {}) };
  return {
    accent: safeColour(source.accent, DEFAULT_THEME.accent),
    ink: safeColour(source.ink, DEFAULT_THEME.ink),
    muted: safeColour(source.muted, DEFAULT_THEME.muted),
    rule: safeColour(source.rule, DEFAULT_THEME.rule),
    page: safeColour(source.page, DEFAULT_THEME.page),
    onAccent: safeColour(source.onAccent, DEFAULT_THEME.onAccent),
    fontFamily: safeFont(source.fontFamily),
    fontSize: safeSize(source.fontSize, DEFAULT_THEME.fontSize),
  };
}

interface Paint {
  ink: string;
  muted: string;
  rule: string;
  accent: string;
  onAccent: string;
  size: number;
  background: string | null;
}

function paintFor(block: CardBlock, theme: CardTheme): Paint {
  // Block overrides are validated too — they come from the same editor and the
  // same jsonb column as the theme, and land in the same attribute.
  const override = block.color ? safeColour(block.color, theme.ink) : null;
  const background = block.background ? safeColour(block.background, '') : '';

  return {
    ink: override ?? theme.ink,
    muted: override ?? theme.muted,
    rule: block.borderColor ? safeColour(block.borderColor, theme.rule) : theme.rule,
    accent: theme.accent,
    onAccent: theme.onAccent,
    size: block.fontSize ? safeSize(block.fontSize, theme.fontSize) : theme.fontSize,
    background: background || null,
  };
}

const BLOCK = 'margin:0 0 10px 0;';

/** A block's own background, when it has one. Empty otherwise — not `none`. */
const bg = (paint: Paint) => (paint.background ? `background:${paint.background};` : '');

const cell = (paint: Paint) =>
  `border:1px solid ${paint.rule};padding:5px 7px;font-size:${paint.size}px;`;

const headCell = (paint: Paint) =>
  `${cell(paint)}background:${paint.accent};color:${paint.onAccent};font-weight:bold;`;

/* -------------------------------------------------------------------------- */
/* Per-block compilers                                                        */
/* -------------------------------------------------------------------------- */

function compileHeader(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);

  const crest = block.logoUrl
    ? `<img src="${escapeAttr(block.logoUrl)}" alt="" style="height:${
        block.width || 56
      }px;width:auto;vertical-align:middle;" />`
    : '';

  const lines = [
    `<div style="font-size:${Math.round(paint.size * 1.7)}px;font-weight:bold;letter-spacing:0.3px;color:${paint.ink};">$!{school_name}</div>`,
    block.showAddress === false
      ? ''
      : `<div style="font-size:${Math.round(paint.size * 0.9)}px;color:${paint.muted};">$!{school_address}</div>`,
    block.showPhone === false
      ? ''
      : `<div style="font-size:${Math.round(paint.size * 0.9)}px;color:${paint.muted};">$!{school_phone}</div>`,
  ]
    .filter(Boolean)
    .join('');

  return (
    `<div style="${BLOCK}${bg(paint)}text-align:center;border-bottom:2px solid ${paint.accent};padding:6px 8px 8px 8px;">` +
    (crest ? `<div style="margin-bottom:4px;">${crest}</div>` : '') +
    lines +
    `</div>`
  );
}

function compileTitle(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const text = escapeText(block.text ?? 'REPORT CARD — $!exam_name');
  return (
    `<div style="${BLOCK}${bg(paint)}text-align:${block.align ?? 'center'};` +
    `font-size:${Math.round(paint.size * 1.2)}px;color:${paint.ink};` +
    `font-weight:bold;text-transform:uppercase;letter-spacing:1px;padding:4px 0;">${text}</div>`
  );
}

/**
 * The child's details, as a bordered grid.
 *
 * A table rather than flexbox: this markup is printed, and print engines are
 * far more reliable about table layout than about flex. Every other printable
 * in this product is built the same way for the same reason.
 */
function compileStudent(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);

  const fields = block.fields?.length
    ? block.fields
    : [
        { token: 'student_name', label: 'Name' },
        { token: 'admission_no', label: 'Admission No' },
        { token: 'class', label: 'Class' },
        { token: 'section', label: 'Section' },
        { token: 'roll_no', label: 'Roll No' },
        { token: 'academic_year', label: 'Session' },
      ];

  const perRow = Math.max(1, Math.min(4, block.columnsPerRow ?? 2));
  const rows: string[] = [];

  for (let index = 0; index < fields.length; index += perRow) {
    const slice = fields.slice(index, index + perRow);
    const cells = slice
      .map(
        (field) =>
          `<td style="${cell(paint)}${bg(paint)}width:${Math.floor(100 / perRow)}%;color:${paint.ink};">` +
          `<span style="color:${paint.muted};">${escapeText(field.label)}: </span>` +
          `<strong>$!{${field.token}}</strong></td>`,
      )
      .join('');

    // Pad the last row so the grid keeps its shape rather than the final cell
    // stretching across whatever is left.
    const padding = `<td style="${cell(paint)}${bg(paint)}"></td>`;
    rows.push(`<tr>${cells}${padding.repeat(perRow - slice.length)}</tr>`);
  }

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;">` +
    `<tbody>${rows.join('')}</tbody></table>`
  );
}

/**
 * The marks table — the one block that MUST be exactly right.
 *
 * `expandRows` in merge.ts repeats any `<tr>` that mentions a `{{line_…}}`
 * token, once per subject. So the body has exactly ONE row, and that row's
 * cells carry the line tokens. A second such row would double every subject;
 * a header row that accidentally mentioned one would repeat the header.
 *
 * That rule is invisible in a WYSIWYG editor and is the single most common way
 * a hand-built report card comes out wrong. Here it is structural: the compiler
 * emits one row and there is no way for a person to emit two.
 */
function compileMarksTable(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);

  const columns = block.columns?.length
    ? block.columns
    : (['line_no', 'line_subject', 'line_max', 'line_marks', 'line_grade'] as MarksColumn[]);

  const align = (column: MarksColumn) =>
    column === 'line_subject' ? 'left' : column === 'line_no' ? 'center' : 'right';

  const head = columns
    .map(
      (column) =>
        `<th style="${headCell(paint)}text-align:${align(column)};">` +
        `${escapeText(block.headings?.[column] ?? MARKS_COLUMN_LABELS[column])}</th>`,
    )
    .join('');

  const td = (column: MarksColumn, token: string) =>
    `<td style="${cell(paint)}${bg(paint)}color:${paint.ink};text-align:${align(column)};">${token}</td>`;

  const body = columns.map((column) => td(column, `$!{${column}}`)).join('');

  /*
    ── Fixed slots ──────────────────────────────────────────────────────────
    The school asked for its own number of rows, each tied to a subject
    POSITION, rather than one row the engine repeats. Both tables are built
    from the same `columns` and the same cell styling, so a school switching
    between them gets the same table with a different number of rows in it —
    not a second design that has to be laid out again.
  */
  const positions = slotPositions(block);
  const rows =
    positions === null
      ? `<tr>${body}</tr>`
      : positions
          .map((slot, index) => slotRow(block, columns, slot, index + 1, td))
          .join('');

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;">` +
    `<thead><tr>${head}</tr></thead>` +
    `<tbody>${rows}</tbody>` +
    `</table>`
  );
}

/**
 * The consolidated grid, through the same generator the HTML designer's dialog
 * uses.
 *
 * ── Why it delegates instead of drawing its own table ──────────────────────
 * `buildMarkTable` already writes this shape, positional Card Codes and all,
 * and the dialog beside the HTML editor already inserts it. A second
 * implementation here would be a second answer to "what does a consolidated
 * card look like" — and the two would drift the first time either gained a
 * column. The block holds the OPTIONS; the generator writes the table.
 *
 * The theme is deliberately unused: the generator emits `rc-tbl`/`rc-c`/`rc-b`
 * classes and the card's own stylesheet paints them, which is how a school that
 * hand-edits the HTML afterwards keeps one set of rules rather than inline
 * styles it has to fight.
 */
function compileMarksGrid(block: CardBlock): string {
  const terms = Math.min(Math.max(Math.floor(block.gridTerms ?? 2), 1), 6);
  const assessments = Math.min(Math.max(Math.floor(block.gridAssessments ?? 4), 1), 12);
  const subjects = Math.min(Math.max(Math.floor(block.gridSubjects ?? 9), 1), MAX_SUBJECT_SLOTS);

  /* Empty means all of them, in order — the same rule the dialog applies, so a
     school that builds the table in one place and edits it in the other gets
     the same answer. */
  const listed = (only: number[] | undefined, count: number) => {
    const clean = (only ?? [])
      .filter((n) => Number.isFinite(n))
      .map((n) => Math.floor(n))
      .filter((n) => n >= 1 && n <= count);
    const unique = [...new Set(clean)];
    return unique.length > 0 ? unique : Array.from({ length: count }, (_, i) => i + 1);
  };

  return buildMarkTable({
    layout: 'subject_x_assessment',
    includeTerm: true,
    assessmentDirection: 'columns',
    sequence: block.gridDynamic === false ? 'static' : 'dynamic',
    termTotals: block.gridTotals !== false,
    terms: Array.from({ length: terms }, (_, index) => ({
      termOrder: index + 1,
      assessmentSeq: listed(block.gridOnlyAssessments, assessments),
      subjectSeq: listed(block.gridOnlySubjects, subjects),
    })),
    subjectMetrics: block.gridMetrics?.length ? block.gridMetrics : ['marks'],
    assessmentMetrics: [],
    totals: [],
    rowHeading: block.gridHeading ?? 'Scholastic Areas',
  });
}

/** The most subject positions the engine indexes — `SUBJECT_SLOTS`. */
export const MAX_SUBJECT_SLOTS = 20;

/**
 * Which subject positions get a row, in order — or null for the repeating row.
 *
 * An explicit list wins over a count, because a list can say something a count
 * cannot: which positions to SKIP.
 *
 * Everything is clamped and filtered rather than rejected. A design carrying
 * `slots: 40`, or a position `0`, or the same position twice, came from
 * somewhere — an import, a hand-edited row, an older cap — and refusing to
 * compile it would take the school's whole card down over one bad number.
 * Twenty is what the engine indexes; the rest could only ever have been empty.
 */
function slotPositions(block: CardBlock): number[] | null {
  const listed = block.slotPositions;
  if (Array.isArray(listed)) {
    const clean = listed
      .filter((n) => Number.isFinite(n))
      .map((n) => Math.floor(n))
      .filter((n) => n >= 1 && n <= MAX_SUBJECT_SLOTS);
    // Duplicates would print the same subject twice, which is never intended
    // and is what a mistyped list produces.
    const unique = [...new Set(clean)];
    return unique.length > 0 ? unique : null;
  }

  const wanted = block.slots;
  if (typeof wanted !== 'number' || !Number.isFinite(wanted) || wanted < 1) return null;
  const count = Math.min(Math.floor(wanted), MAX_SUBJECT_SLOTS);
  return Array.from({ length: count }, (_, index) => index + 1);
}

/**
 * A `{{line_…}}` column, rewritten to address ONE subject position.
 *
 * `line_no` is the exception and deliberately so: in a fixed table the serial
 * number IS the position, so it is written as a literal. Taking it from
 * `{{subject_N_no}}` would need a token that does not exist, and printing
 * `{{line_no}}` would leave the repeating row's own counter in a table that
 * does not repeat — blank on every line.
 */
function slotToken(column: MarksColumn, slot: number, serial: number): string {
  /*
    The serial is the ROW's own number, not the subject's position. They are the
    same until a card skips a position — and a card printing 1, 2, 4, 5 down its
    S.No column looks like a card with a row missing, which is exactly what a
    school is trying not to show.
  */
  if (column === 'line_no') return String(serial);
  /*
    Every other column is `line_x` → `subject_N_x`, with ONE exception: the
    subject's name is indexed as `subject_N_name`, not `subject_N_subject`. The
    mechanical rule alone emitted `{{subject_1_subject}}`, which resolves to
    nothing — so every fixed row printed its marks against a blank subject
    column. Named here rather than left to be discovered on a printed card.
  */
  const field = column === 'line_subject' ? 'name' : column.slice('line_'.length);
  return `$!{subject_${slot}_${field}}`;
}

/**
 * One fixed row.
 *
 * `data-hide-if-empty` names the SUBJECT NAME rather than every cell in the
 * row: a position the class does not teach has no name, and a position it does
 * teach keeps its row even when the marks are not in yet — which is a subject
 * still being marked, not a subject that does not exist. That is the same
 * distinction `dropEmptyRows` is written around.
 */
function slotRow(
  block: CardBlock,
  columns: MarksColumn[],
  slot: number,
  serial: number,
  td: (column: MarksColumn, token: string) => string,
): string {
  const hide =
    block.slotFallback === 'hide' ? ` ${HIDE_IF_EMPTY}="subject_${slot}_name"` : '';
  const cells = columns.map((column) => td(column, slotToken(column, slot, serial))).join('');
  return `<tr${hide}>${cells}</tr>`;
}

/**
 * One horizontal bar per subject — the child's own profile at a glance.
 *
 * ── Why the bar is an `<hr>` and not a cell ───────────────────────────────
 * The obvious build is two table cells, `width="{{line_bar}}%"` and the
 * remainder, and it renders every bar the same length. A table COLUMN has one
 * width: under fixed layout the first row decides it, under auto layout the
 * browser reconciles every row into one, and either way the per-row widths are
 * discarded. It looks like a working chart until you notice 88%, 74% and 91%
 * drew three identical bars.
 *
 * A rule inside the cell has no such constraint. HTML maps `hr@width` to the
 * width property — percentages included — so each row's bar is its own length.
 * `margin:0` because a bare `<hr>` centres itself, which would draw every bar
 * from the middle outwards.
 *
 * ── Why an attribute and not a style ──────────────────────────────────────
 * The card is sanitised BEFORE the tokens are substituted, and the sanitiser
 * checks style VALUES against a regex. `width:{{line_bar}}%` is not a length,
 * so the declaration is dropped and every bar prints full width. The attribute
 * is not pattern-checked, so the token survives to become a number. Do not
 * "tidy" this into a style attribute.
 *
 * ── And why nothing here nests a table ────────────────────────────────────
 * `expandRows` finds the repeating row with `/<tr\b[^>]*>[\s\S]*?<\/tr>/` —
 * non-greedy, so an inner row would end the match early and cut the card in
 * half.
 *
 * ── Why `bar_` and not `line_` ────────────────────────────────────────────
 * The chart and the marks table repeat over overlapping but different lists.
 * Every subject belongs in the table, including the co-scholastic ones, whose
 * whole answer is a grade — but a subject with no percentage has no bar to
 * draw, and repeating the table's list drew three ruled rows with an empty
 * track under Art & Craft, Physical Education and Music. Worse, on a
 * nine-subject class those three rows were what pushed the card onto a second
 * sheet of A4, so every child's report was a page and a nearly blank page.
 *
 * A prefix of its own is how `term_graph` already solves the same problem, and
 * `expandRows` keys entirely on the prefix — so this needs nothing new from
 * the merge. A card SAVED before this change keeps `line_` in its stored HTML
 * and keeps rendering against the line list, unchanged, until it is re-saved.
 */
function compileSubjectGraph(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);

  /**
   * The bar's default colour, and why it is not simply the accent.
   *
   * On a themed card the accent IS the school's colour and a bar drawn in it
   * is exactly right. On the plain preset the accent is `#f2f2f2` — a heading
   * tint — and a bar drawn in it is invisible on white, which is how this
   * block first rendered: a correct table with no chart in it. `onAccent`
   * already records whether the accent is dark enough to carry white text, so
   * it answers "is this a colour or a tint" without a second setting.
   */
  const themeBar = theme.onAccent.toLowerCase() === '#ffffff' ? theme.accent : theme.muted;
  const bar = block.barColor || themeBar;
  const track = block.trackColor || '#eeeeee';
  const average = block.showClassAverage ?? true;

  // The track's share of the row, with the labels taking what is left. Clamped
  // so a school cannot leave the subject name three characters wide.
  const share = Math.max(30, Math.min(80, Math.round(block.barShare ?? 55)));
  const labels = 100 - share;
  const nameWidth = average ? Math.round(labels * 0.5) : Math.round(labels * 0.62);
  const ownWidth = average ? Math.round(labels * 0.25) : labels - nameWidth;
  const avgWidth = labels - nameWidth - ownWidth;

  const heading = (text: string, width: number, align: string) =>
    `<th width="${width}%" style="${headCell(paint)}text-align:${align};">${escapeText(text)}</th>`;

  const head =
    heading('Subject', nameWidth, 'left') +
    heading('How it went', share, 'left') +
    heading('%', ownWidth, 'right') +
    (average ? heading('Class', avgWidth, 'right') : '');

  const text = (token: string, width: number, align: string) =>
    `<td width="${width}%" style="${cell(paint)}${bg(paint)}color:${paint.ink};text-align:${align};">$!{${token}}</td>`;

  /*
    The track is the cell's own background, so a child who missed the paper
    still rules a line where the bar would have been rather than leaving a gap
    the reader has to interpret.
  */
  const trackCell =
    `<td width="${share}%" style="${cell(paint)}background-color:${track};padding:5px 7px;">` +
    `<hr width="$!{bar_fill}%" align="left" ` +
    // `border-style:none`, not `border:0` — the sanitiser's `border` pattern
    // wants a width AND a style, so the shorthand is dropped and the rule keeps
    // the browser's default groove drawn through the middle of the bar.
    `style="height:9px;border-style:none;margin:0;background-color:${bar};" /></td>`;

  const row =
    text('bar_subject', nameWidth, 'left') +
    trackCell +
    text('bar_percent', ownWidth, 'right') +
    (average ? text('bar_class_percent', avgWidth, 'right') : '');

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;table-layout:fixed;">` +
    `<thead><tr>${head}</tr></thead>` +
    `<tbody><tr>${row}</tr></tbody>` +
    `</table>`
  );
}

/**
 * The child term by term — the same bar, over the year instead of the papers.
 *
 * ── Why this is a second block and not a setting on the first ─────────────
 * The two charts repeat over different lists. A card has seven subjects and
 * three terms, and `expandRows` repeats a row over ONE group — so a row that
 * could be either would have to decide which at render time, from data it
 * cannot see. Two blocks, two prefixes, and a design can carry both.
 *
 * Everything about how the bar is drawn is `compileSubjectGraph`'s, for the
 * reasons written there: an `<hr>` because a table column has one width, and
 * an attribute because the card is sanitised before its tokens are filled.
 */
function compileTermGraph(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const themeBar = theme.onAccent.toLowerCase() === '#ffffff' ? theme.accent : theme.muted;
  const bar = block.barColor || themeBar;
  const track = block.trackColor || '#eeeeee';
  const average = block.showClassAverage ?? true;

  const share = Math.max(30, Math.min(80, Math.round(block.barShare ?? 55)));
  const labels = 100 - share;
  const nameWidth = average ? Math.round(labels * 0.5) : Math.round(labels * 0.62);
  const ownWidth = average ? Math.round(labels * 0.25) : labels - nameWidth;
  const avgWidth = labels - nameWidth - ownWidth;

  const heading = (text: string, width: number, align: string) =>
    `<th width="${width}%" style="${headCell(paint)}text-align:${align};">${escapeText(text)}</th>`;

  const head =
    heading(block.text?.trim() || 'Term', nameWidth, 'left') +
    heading('How it went', share, 'left') +
    heading('%', ownWidth, 'right') +
    (average ? heading('Class', avgWidth, 'right') : '');

  const text = (token: string, width: number, align: string) =>
    `<td width="${width}%" style="${cell(paint)}${bg(paint)}color:${paint.ink};text-align:${align};">$!{${token}}</td>`;

  const trackCell =
    `<td width="${share}%" style="${cell(paint)}background-color:${track};padding:5px 7px;">` +
    `<hr width="$!{term_bar}%" align="left" ` +
    `style="height:9px;border-style:none;margin:0;background-color:${bar};" /></td>`;

  const row =
    text('term_name', nameWidth, 'left') +
    trackCell +
    text('term_percent', ownWidth, 'right') +
    (average ? text('term_class_percent', avgWidth, 'right') : '');

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;table-layout:fixed;">` +
    `<thead><tr>${head}</tr></thead>` +
    `<tbody><tr>${row}</tr></tbody>` +
    `</table>`
  );
}

function compileTotals(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);

  const totals = block.totals?.length
    ? block.totals
    : [
        { token: 'total_marks', label: 'Total' },
        { token: 'total_max', label: 'Out of' },
        { token: 'exam_percentage', label: 'Percentage' },
        { token: 'exam_grade', label: 'Grade' },
        { token: 'result', label: 'Result' },
      ];

  const cells = totals
    .map(
      (total) =>
        `<td style="${cell(paint)}${bg(paint)}text-align:center;">` +
        `<div style="font-size:${Math.round(paint.size * 0.8)}px;color:${paint.muted};text-transform:uppercase;">${escapeText(total.label)}</div>` +
        `<div style="font-size:${Math.round(paint.size * 1.1)}px;font-weight:bold;color:${paint.ink};">$!{${total.token}}</div></td>`,
    )
    .join('');

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;">` +
    `<tbody><tr>${cells}</tr></tbody></table>`
  );
}

function compileGradeKey(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  return (
    `<div style="${BLOCK}${bg(paint)}border:1px solid ${paint.rule};padding:6px 8px;` +
    `font-size:${Math.round(paint.size * 0.9)}px;color:${paint.ink};">` +
    `<span style="font-weight:bold;">${escapeText(block.text ?? 'Grading scale')}: </span>` +
    `$!{grade_key}</div>`
  );
}

/**
 * The remarks.
 *
 * `lines` leaves ruled space when the remark is empty — a card printed for a
 * teacher to write on by hand is a real use, and an empty `{{remark_class}}`
 * otherwise collapses to nothing and leaves them no room.
 */
function compileRemarks(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const chosen = block.remarks?.length ? block.remarks : (['remark_class'] as RemarkToken[]);
  const rule = Math.max(0, Math.min(6, block.lines ?? 0));

  const blanks =
    rule === 0
      ? ''
      : Array.from(
          { length: rule },
          () => `<div style="border-bottom:1px dotted ${paint.rule};height:16px;"></div>`,
        ).join('');

  return chosen
    .map(
      (token) =>
        `<div style="${BLOCK}${bg(paint)}border:1px solid ${paint.rule};padding:6px 8px;">` +
        `<div style="font-size:${Math.round(paint.size * 0.8)}px;color:${paint.muted};text-transform:uppercase;">${escapeText(REMARK_LABELS[token])}</div>` +
        `<div style="font-size:${paint.size}px;color:${paint.ink};min-height:16px;">$!{${token}}</div>` +
        blanks +
        `</div>`,
    )
    .join('');
}

function compileSignatures(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const names = block.signatories?.length
    ? block.signatories
    : ['Class Teacher', 'Principal', "Parent's Signature"];

  const width = Math.floor(100 / names.length);
  const cells = names
    .map(
      (name) =>
        `<td style="width:${width}%;padding:26px 6px 0 6px;text-align:center;` +
        `font-size:${Math.round(paint.size * 0.9)}px;color:${paint.ink};">` +
        `<div style="border-top:1px solid ${paint.ink};padding-top:4px;">${escapeText(name)}</div></td>`,
    )
    .join('');

  return (
    `<table style="${BLOCK}width:100%;border-collapse:collapse;">` +
    `<tbody><tr>${cells}</tr></tbody></table>`
  );
}

function compileText(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const text = escapeText(block.text ?? '').replace(/\n/g, '<br />');
  return (
    `<div style="${BLOCK}${bg(paint)}text-align:${block.align ?? 'left'};` +
    `font-size:${paint.size}px;color:${paint.ink};padding:${paint.background ? '6px 8px' : '0'};">${text}</div>`
  );
}

/**
 * A picture the school supplies — a crest, a watermark strip, a scanned
 * signature, an affiliation badge.
 *
 * Width is set and height is left to follow, because a printed image with both
 * dimensions forced is an image that will eventually be squashed. An empty
 * `src` renders a placeholder rather than a broken-image icon: the block is on
 * the card on purpose and should look unfinished, not faulty.
 */
/** Whether a block floats over or under the card instead of stacking in it. */
export const isPlaced = (block: CardBlock): boolean =>
  block.type === 'image' && (block.placement === 'front' || block.placement === 'back');

/**
 * The INSIDE of a pinned image — the img alone, since the width, position and
 * layer all live on the marker wrapper `wrapBlock` builds.
 *
 * Inner and wrapper are split because the round-trip matcher compares a stored
 * region's inner bytes against `compileBlock`'s output: positioning on the
 * inner would make every untouched pinned image read as hand-edited the first
 * time the designer reopened it.
 */
function placedImageInner(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const width = Math.max(16, Math.min(800, block.width ?? 120));

  return block.src
    ? `<img src="${escapeAttr(block.src)}" alt="${escapeAttr(block.alt ?? '')}" ` +
      `style="width:100%;" />`
    : `<div style="width:100%;height:${Math.round(width * 0.6)}px;` +
      `border:1px dashed ${paint.rule};color:${paint.muted};font-size:${Math.round(paint.size * 0.8)}px;` +
      `text-align:center;line-height:${Math.round(width * 0.6)}px;">No image chosen</div>`;
}

function compileImage(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const align = block.align ?? 'center';
  const width = Math.max(16, Math.min(800, block.width ?? 120));

  const body = block.src
    ? // No `height:auto` — the sanitiser's `height` rule demands a unit and
      // drops the declaration, and an image with only a width keeps its ratio
      // anyway. Emitting it would be emitting something guaranteed to be
      // stripped, which is how stored and served drift apart.
      `<img src="${escapeAttr(block.src)}" alt="${escapeAttr(block.alt ?? '')}" ` +
      `style="width:${width}px;max-width:100%;" />`
    : `<div style="display:inline-block;width:${width}px;height:${Math.round(width * 0.6)}px;` +
      `border:1px dashed ${paint.rule};color:${paint.muted};font-size:${Math.round(paint.size * 0.8)}px;` +
      `text-align:center;line-height:${Math.round(width * 0.6)}px;">No image chosen</div>`;

  const caption = block.caption
    ? `<div style="font-size:${Math.round(paint.size * 0.8)}px;color:${paint.muted};margin-top:3px;">${escapeText(block.caption)}</div>`
    : '';

  return `<div style="${BLOCK}${bg(paint)}text-align:${align};">${body}${caption}</div>`;
}

/**
 * The child's own photograph.
 *
 * Separate from `image` because the source is a merge token, not something the
 * designer types: every card prints a different picture. `{{student_photo}}` is
 * resolved by the print path from `students.photo_url`, and it resolves to an
 * EMPTY string for a child with no photo on file — which is most of them in
 * most schools, so the empty case is the one that has to look deliberate.
 *
 * The empty case is handled by drawing the box in CSS and letting the image sit
 * inside it: no photo means an empty ruled box, which is what a school wants to
 * paste one into.
 */
function compilePhoto(block: CardBlock, theme: CardTheme): string {
  const paint = paintFor(block, theme);
  const height = Math.max(40, Math.min(300, block.photoHeight ?? 110));
  const width = Math.round(height * 0.78);
  const align = block.align ?? 'right';

  /*
   * An <img> in a fixed box, NOT `background-image`.
   *
   * `background-image` and `background-size` are not on the sanitiser's allowed
   * style list, so the whole declaration is stripped and the box prints empty
   * for every child — a failure that only shows up on paper. `object-fit` IS
   * allowed, and is there precisely for this: a fixed frame with uploads of
   * whatever shape a parent sent.
   *
   * `{{student_photo}}` resolves to a transparent pixel for a child with no
   * photo on file, so the box is an empty ruled frame to paste one into rather
   * than a broken-image icon.
   */
  return (
    `<div style="${BLOCK}text-align:${align};">` +
    `<div style="display:inline-block;width:${width}px;height:${height}px;` +
    `border:1px solid ${paint.rule};${bg(paint)}overflow:hidden;">` +
    `<img src="$!{student_photo}" alt="" ` +
    `style="width:${width}px;height:${height}px;object-fit:cover;" />` +
    `</div>` +
    (block.caption
      ? `<div style="font-size:${Math.round(paint.size * 0.8)}px;color:${paint.muted};">${escapeText(block.caption)}</div>`
      : '') +
    `</div>`
  );
}

/* -------------------------------------------------------------------------- */
/* The whole card                                                             */
/* -------------------------------------------------------------------------- */

/**
 * Emit a block, in the exact spelling the sanitiser would leave behind.
 *
 * `sanitize-html` drops the semicolon before a closing quote, so a compiler
 * that emits `style="…;"` produces markup that differs from what is stored the
 * instant it is saved. Nothing breaks, but every "has this design changed?"
 * comparison — the version snapshot, the dirty flag — then answers yes for a
 * card nobody touched. Cheaper to emit what survives.
 *
 * Scoped to `style="…"` rather than applied blanket: author text CAN contain
 * `;"` — a title reading `note;"see over"` is odd but legal — and a global
 * rewrite would silently eat the semicolon out of somebody's heading. The
 * character class cannot cross a quote, so it stays inside one attribute.
 */
const normalise = (html: string) => html.replace(/style="([^"]*);"/g, 'style="$1"');

export function compileBlock(block: CardBlock, theme: CardTheme = DEFAULT_THEME): string {
  return normalise(emitBlock(block, theme));
}

/**
 * Options that only ever apply to the DESIGNER's canvas.
 *
 * `selectable` wraps every block in a `<div data-block-id>` so the live card
 * can be clicked on directly — which is what turns a read-only preview into an
 * editing surface.
 *
 * It is deliberately not the default, and `saveReportCardDesign` never passes
 * it: the wrapper must not reach the stored HTML, because that HTML is what a
 * parent's portal and the print engine render, and neither has any business
 * carrying editor scaffolding. Keeping it a parameter rather than stripping it
 * out afterwards means there is no regex standing between a design and a card.
 */
export interface CompileOptions {
  selectable?: boolean;
  /**
   * Emit the `data-block-id` markers. Default true — they are what makes a card
   * readable back into blocks.
   *
   * Set false ONLY to reproduce the shape a card was stored in before the
   * markers existed, which is what `htmlDivergedFromBlocks` needs in order to
   * compare like with like. Compiling a card for storage without them puts it
   * back out of reach of the designer.
   */
  markers?: boolean;
  /**
   * Internal to `compileBlocks`: flow blocks rise to z-index 1 so `back`
   * artwork sits behind them. Derived from the block list, never passed by
   * callers — it is on the options type only so `wrapBlock` can read it.
   */
  lift?: boolean;
}

function emitBlock(block: CardBlock, theme: CardTheme): string {
  switch (block.type) {
    case 'header':
      return compileHeader(block, theme);
    case 'title':
      return compileTitle(block, theme);
    case 'student':
      return compileStudent(block, theme);
    case 'marks_table':
      return compileMarksTable(block, theme);
    case 'marks_grid':
      return compileMarksGrid(block);
    case 'subject_graph':
      return compileSubjectGraph(block, theme);
    case 'term_graph':
      return compileTermGraph(block, theme);
    case 'totals':
      return compileTotals(block, theme);
    case 'grade_key':
      return compileGradeKey(block, theme);
    case 'remarks':
      return compileRemarks(block, theme);
    case 'signatures':
      return compileSignatures(block, theme);
    case 'text':
      return compileText(block, theme);
    case 'image':
      return isPlaced(block) ? placedImageInner(block, theme) : compileImage(block, theme);
    case 'photo':
      return compilePhoto(block, theme);
    case 'divider':
      return `<hr style="border:0;border-top:1px solid ${
        block.borderColor || theme.rule
      };margin:8px 0;" />`;
    case 'spacer':
      return `<div style="height:${Math.max(4, Math.min(80, block.height ?? 12))}px;"></div>`;
    /*
      Verbatim. It was sanitised when it arrived — `blocksFromHtml` only ever
      reads already-stored HTML, which `saveTemplate` sanitised on the way in —
      and `compileBlocks`' own output is sanitised again on save. Re-escaping
      here would print somebody's markup as text on the card.
    */
    case 'raw':
      return block.html ?? '';
    default:
      return '';
  }
}

/**
 * The block list, as the HTML every print path reads.
 *
 * The outer wrapper carries the page's own typography and page colour so a card
 * does not inherit whatever the surrounding document happens to set — the print
 * sheet, the parent portal and the preview iframe are three different hosts.
 */
/** A width the sanitiser will keep, clamped to something usable. */
function safeSpan(span: number | undefined): number {
  const value = Number(span);
  if (!Number.isFinite(value)) return 100;
  return Math.max(10, Math.min(100, Math.round(value)));
}

/**
 * One block as it appears INSIDE a compiled card — its own markup, plus the
 * wrapper carrying its width and its marker.
 *
 * Extracted from `compileBlocks` so `blocksFromHtml` can ask the same question
 * in reverse: in a card stored before the markers existed, a block's region is
 * found by looking for exactly these bytes. Two spellings of "what does this
 * block compile to" would read a card back wrong on precisely the blocks
 * somebody had styled unusually.
 */
function wrapBlock(block: CardBlock, theme: CardTheme, options?: CompileOptions): string {
  const html = compileBlock(block, theme);
  const span = safeSpan(block.span);

  /*
    ── Why the markers are in the SAVED card, not only the preview ────────────
    They were the designer's own affordance and the stored card carried nothing,
    which is what made the two editors one-way: nothing said which bytes had
    been which block. They are inert — no print engine reads a `data-`
    attribute — and the sanitiser carries them since they became load-bearing.
  */
  const marks =
    options?.markers === false
      ? ''
      : ` data-block-id="${escapeAttr(block.id)}" data-block-type="${escapeAttr(block.type)}"`;

  /*
    Artwork does not stack — it is pinned. The positioned wrapper IS the
    block's region, markers and all, so the reader and the canvas treat it like
    any other block that happens to carry a `position:absolute`. Every property
    is on the sanitiser's allow-list, and the z-order is fixed: back under the
    lifted flow (z 1), front above it — never negative, which the wrapper's
    opaque background would swallow.
  */
  if (isPlaced(block)) {
    const width = Math.max(16, Math.min(800, block.width ?? 120));
    const x = Math.max(-20, Math.min(200, block.x ?? 4));
    const y = Math.max(-20, Math.min(200, block.y ?? 4));
    const z = block.placement === 'back' ? 0 : 2;
    return (
      `<div${marks} style="position:absolute;left:${x}%;top:${y}%;` +
      `width:${width}px;z-index:${z};">${html}</div>`
    );
  }

  /*
    `lift` — set only when the card carries placed artwork. The flow blocks rise
    to `z-index:1` so a `back` image (z 0) really is behind them: the compile
    wrapper's background is opaque, which rules the negative z-index trick out.
    A card with no artwork never takes this branch, so its bytes do not change
    and no existing card starts reading as hand-edited.
  */
  const liftStyle = options?.lift ? 'position:relative;z-index:1;' : '';

  /**
   * A full-width block with no marker is emitted exactly as it always was — no
   * wrapper, no change to a card designed before any of this existed.
   *
   * A narrower one becomes an `inline-block` of that width, so the block after
   * it sits alongside if there is room. `inline-block` rather than float or
   * flex: floats need clearing and print engines are unreliable about flex,
   * while `display`, `width` and `vertical-align` are all on the sanitiser's
   * allow-list and all print predictably.
   */
  if (span >= 100) {
    if (liftStyle) return `<div${marks} style="${liftStyle}">${html}</div>`;
    return marks ? `<div${marks}>${html}</div>` : html;
  }

  return (
    `<div${marks} style="${liftStyle}display:inline-block;width:${span}%;` +
    `vertical-align:${block.valign ?? 'top'}">${html}</div>`
  );
}


export function compileBlocks(
  blocks: CardBlock[],
  theme?: Partial<CardTheme> | null,
  options?: CompileOptions,
): string {
  const safe = safeTheme(theme);

  /*
    Placed artwork changes the page's shape: the wrapper turns
    `position:relative` so the percentages have something to anchor to, backs
    are emitted first and fronts last (which is also the order the reader hands
    them back in), and every flow block is lifted to z-index 1. A card with no
    artwork compiles byte-for-byte as it always did — that identity is what
    keeps every existing card from waking up "hand-edited".
  */
  const placed = blocks.filter(isPlaced);
  const lifted: CompileOptions | undefined = placed.length
    ? { ...options, lift: true }
    : options;

  const body = placed.length
    ? [
        ...placed.filter((block) => block.placement === 'back'),
        ...blocks.filter((block) => !isPlaced(block)),
        ...placed.filter((block) => block.placement === 'front'),
      ]
        .map((block) => wrapBlock(block, safe, lifted))
        .join('')
    : blocks.map((block) => wrapBlock(block, safe, options)).join('');

  const anchor = placed.length ? 'position:relative;' : '';

  return normalise(
    `<div style="font-family:${safe.fontFamily};color:${safe.ink};` +
      `background:${safe.page};font-size:${safe.fontSize}px;line-height:1.45;padding:2px;${anchor}">` +
      `\n${body}\n</div>`,
  );
}

/* -------------------------------------------------------------------------- */
/* What a new card starts as                                                  */
/* -------------------------------------------------------------------------- */

let seed = 0;
/**
 * The subject graph's rows, from the marks table's rows.
 *
 * ── Why one function and not one per caller ───────────────────────────────
 * The chart repeats over its own `bar_` group (0349 does the same for terms),
 * so somebody has to turn a line into a bar — and until this existed, the print
 * path and the designer canvas each did it with a DIFFERENT filter. Print
 * dropped `gradeOnly` rows; the canvas dropped rows with an empty percentage.
 * An ABSENT subject is the second and not the first, so the designer showed a
 * chart one row shorter than the card it was previewing — on the very screen
 * where a school decides whether the card fits on one sheet.
 *
 * The rule, stated once: a bar is a percentage drawn, so a row with no
 * percentage has no bar. That covers the co-scholastic subjects (no number at
 * all), the absentees, and a term still being marked, without any caller
 * needing to know which case it is looking at.
 */
export function barRowsFrom(
  lines: Record<string, string>[],
): Record<string, string>[] {
  return lines
    .filter((cells) => (cells.line_percent ?? '').length > 0)
    .map((cells) => ({
      bar_subject: cells.line_subject ?? '',
      bar_percent: cells.line_percent ?? '',
      bar_class_percent: cells.line_class_percent ?? '',
      bar_fill: cells.line_bar ?? '0',
      bar_rest: cells.line_bar_rest ?? '100',
      bar_grade: cells.line_grade ?? '',
    }));
}

export const blockId = () => `b${(seed += 1)}`;

/**
 * A complete, printable card — not an empty canvas.
 *
 * Somebody opening the designer for the first time should be looking at a
 * report card, because that is the fastest way to learn what the blocks are:
 * drag one out and see what disappears. An empty page teaches nothing and
 * makes the first five minutes about the palette rather than the card.
 */
export function starterCard(): CardBlock[] {
  /**
   * ── Why these ids are NAMED and not minted ────────────────────────────────
   * `blockId()` counts up from a module-level variable, and on the server that
   * module is shared across every request — so the second page load produced
   * `b9…b16` while the browser, starting fresh, produced `b1…b8`. The ids reach
   * the canvas as `data-block-id`, so the server's HTML and the client's
   * disagreed and React reported a hydration mismatch across the whole iframe.
   *
   * A starter has exactly one block of each type, so the type IS a unique,
   * stable name. Blocks added later keep the counter — its `b` prefix cannot
   * collide with these.
   */
  return [
    { id: 'start-header', type: 'header', showAddress: true, showPhone: true },
    { id: 'start-title', type: 'title', text: 'REPORT CARD — $!exam_name', align: 'center' },
    { id: 'start-student', type: 'student', columnsPerRow: 2 },
    {
      id: 'start-marks',
      type: 'marks_table',
      columns: ['line_no', 'line_subject', 'line_max', 'line_marks', 'line_grade'],
    },
    { id: 'start-totals', type: 'totals' },
    { id: 'start-grade-key', type: 'grade_key', text: 'Grading scale' },
    { id: 'start-remarks', type: 'remarks', remarks: ['remark_class'], lines: 0 },
    {
      id: 'start-signatures',
      type: 'signatures',
      signatories: ['Class Teacher', 'Principal', "Parent's Signature"],
    },
  ];
}

/**
 * A block as it arrives from the palette.
 *
 * Every default here is one that prints something sensible immediately, so a
 * dropped block is never an invisible no-op the person has to go and configure
 * before they can tell whether it landed.
 */
export function newBlock(type: BlockType): CardBlock {
  const base: CardBlock = { id: blockId(), type };

  switch (type) {
    case 'header':
      return { ...base, showAddress: true, showPhone: true };
    case 'title':
      return { ...base, text: 'REPORT CARD — $!exam_name', align: 'center' };
    case 'student':
      return { ...base, columnsPerRow: 2 };
    case 'marks_table':
      return {
        ...base,
        columns: ['line_no', 'line_subject', 'line_max', 'line_marks', 'line_grade'],
      };
    case 'marks_grid':
      /* The CBSE block a school arrives wanting: two terms, four assessments
         each, nine subject rows, a total and a grade per term. Every one is
         changeable; these are the shape most schools start from. */
      return {
        ...base,
        gridTerms: 2,
        gridAssessments: 4,
        gridSubjects: 9,
        gridMetrics: ['marks'],
        gridTotals: true,
        gridDynamic: true,
        gridHeading: 'Scholastic Areas',
      };
    case 'subject_graph':
      return { ...base, barShare: 55, showClassAverage: true };
    case 'term_graph':
      return { ...base, barShare: 55, showClassAverage: true, text: 'Term' };
    case 'totals':
      return base;
    case 'grade_key':
      return { ...base, text: 'Grading scale' };
    case 'remarks':
      return { ...base, remarks: ['remark_class'], lines: 0 };
    case 'signatures':
      return { ...base, signatories: ['Class Teacher', 'Principal'] };
    case 'text':
      return { ...base, text: 'Type here. Keywords like $!student_name are filled in.', align: 'left' };
    case 'image':
      // No `src` on purpose — the block draws a labelled placeholder until one
      // is chosen, so a dropped block is visibly unfinished rather than absent.
      return { ...base, width: 120, align: 'center' };
    case 'photo':
      return { ...base, photoHeight: 110, align: 'right' };
    case 'spacer':
      return { ...base, height: 12 };
    default:
      return base;
  }
}

/* -------------------------------------------------------------------------- */
/* What is wrong with a design                                                */
/* -------------------------------------------------------------------------- */

/**
 * The problems worth stopping a save for.
 *
 * Only two, and both produce a card that looks fine in the builder and is wrong
 * on paper — which is exactly the class of mistake a no-code builder exists to
 * make impossible. Everything else is taste, and taste is the school's.
 */
export function designProblems(blocks: CardBlock[]): string[] {
  const problems: string[] = [];

  const tables = blocks.filter((block) => block.type === 'marks_table');
  const graphs = blocks.filter((block) => block.type === 'subject_graph');

  /*
    A carried `raw` region suppresses the no-table complaint. It is hand-written
    markup the designer deliberately does not parse — a card taken over from the
    HTML editor usually holds its own subject table in there, and refusing to
    save it "because the card prints no subjects" is the designer pretending to
    understand HTML it has promised to carry untouched. The duplicate-table
    rules below still stand: they are about BLOCKS, which are visible.
  */
  const raws = blocks.filter((block) => block.type === 'raw');

  if (tables.length === 0 && graphs.length === 0 && raws.length === 0) {
    problems.push('There is no marks table, so the card prints no subjects.');
  }
  if (tables.length > 1) {
    // Each one repeats over the SAME subject list, so the card prints every
    // subject twice — and both tables look correct on their own.
    problems.push('There are two marks tables. Every subject would print in both.');
  }
  for (const table of tables) {
    if ((table.columns?.length ?? 0) === 0) {
      problems.push('The marks table has no columns.');
    }
  }

  /*
    A graph and a table are two readings of the same subject list, which is the
    point of having both — so one of each is not a problem. Two GRAPHS are, for
    the same reason two tables are: each repeats over every subject.
  */
  if (graphs.length > 1) {
    problems.push('There are two subject graphs. Every subject would print a bar in both.');
  }

  if (blocks.filter((block) => block.type === 'term_graph').length > 1) {
    problems.push('There are two term graphs. Every term would print a bar in both.');
  }

  return problems;
}

/* -------------------------------------------------------------------------- */
/* Has the card been edited away from its blocks?                             */
/* -------------------------------------------------------------------------- */

/**
 * Both token spellings, flattened, so a comparison is about STRUCTURE.
 *
 * `renderTemplate` resolves `{{student_name}}` and `$!{student_name}` from one
 * value map, and the seeded designs are written in the compact spelling while
 * `compileBlocks` emits the braced one. Comparing the two raw would therefore
 * report every seeded card in the estate as hand-edited — three of DEMO's five
 * on the day this was written — which is the kind of warning people learn to
 * click past.
 */
const flatten = (html: string): string =>
  html
    .replace(/\$!\{?[a-z][a-z0-9_]*\}?/gi, '§')
    .replace(/\{\{\s*[^}]+\}\}/g, '§')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Whether the stored HTML says something the blocks no longer do.
 *
 * ── Why this question has to be asked ─────────────────────────────────────
 * `/settings/report-card/<id>` writes the `html` column directly; the designer
 * compiles the blocks into the same column. That is the design — one card, two
 * ways in — and it holds right up until somebody edits the HTML of a card that
 * HAS blocks. From then on the two disagree, and the next save in the designer
 * replaces several thousand bytes of somebody's markup without mentioning it.
 *
 * The HTML editor already warns about this from its side. The designer did not
 * warn at all: its only notice fires for a card with no blocks, which is
 * exactly the case that is NOT at risk.
 *
 * Structure only — see `flatten`. A card that differs from its blocks solely in
 * which of the two equivalent spellings it uses has not been edited.
 */
export function htmlDivergedFromBlocks(
  storedHtml: string | null | undefined,
  blocks: CardBlock[] | null,
  theme?: Partial<CardTheme> | null,
): boolean {
  if (!blocks || blocks.length === 0) return false;
  const stored = (storedHtml ?? '').trim();
  if (stored === '') return false;

  /*
    Compare like with like.

    The markers were added after most cards in the estate were compiled, so a
    stored card without them must be compared against the shape it was stored
    in — otherwise every card written before that change reads as hand-edited
    the first time somebody opens it, which is exactly the false alarm this
    function exists to avoid.
  */
  const hasMarkers = stored.includes('data-block-id=');
  return (
    flatten(stored) !==
    flatten(compileBlocks(blocks, theme ?? undefined, { markers: hasMarkers }))
  );
}

/* -------------------------------------------------------------------------- */
/* Reading a card back into blocks                                            */
/* -------------------------------------------------------------------------- */

/**
 * Split a compiled card into the regions its blocks produced.
 *
 * Returns the markup between each `<div data-block-id=…>` and its matching
 * close, plus anything that fell outside one. Depth-counted rather than matched
 * with a regex: a block's own markup is full of `<div>`s, and `/<div.*?<\/div>/`
 * would close on the first of them and hand back a third of a marks table.
 */
function splitByMarker(html: string): { id: string | null; inner: string; whole: string }[] {
  const open = /<div\s+data-block-id="([^"]*)"[^>]*>/g;
  const parts: { id: string | null; inner: string; whole: string }[] = [];
  let cursor = 0;
  let found: RegExpExecArray | null;

  while ((found = open.exec(html)) !== null) {
    if (found.index > cursor) {
      const loose = html.slice(cursor, found.index);
      if (loose.trim() !== '') parts.push({ id: null, inner: loose, whole: loose });
    }

    // Walk forward counting <div> depth until this one closes.
    const tag = /<(\/?)div\b[^>]*>/g;
    tag.lastIndex = found.index;
    let depth = 0;
    let end = -1;
    let step: RegExpExecArray | null;
    while ((step = tag.exec(html)) !== null) {
      depth += step[1] === '/' ? -1 : 1;
      if (depth === 0) {
        end = step.index + step[0].length;
        break;
      }
    }
    // An unbalanced card — the rest is one unknown region rather than a throw.
    if (end === -1) {
      parts.push({ id: null, inner: html.slice(found.index), whole: html.slice(found.index) });
      return parts;
    }

    parts.push({
      id: found[1],
      inner: html.slice(found.index + found[0].length, end - '</div>'.length),
      whole: html.slice(found.index, end),
    });
    cursor = end;
    open.lastIndex = end;
  }

  if (cursor < html.length) {
    const loose = html.slice(cursor);
    if (loose.trim() !== '') parts.push({ id: null, inner: loose, whole: loose });
  }

  return parts;
}

/** Whitespace-insensitive, because a formatter is not an edit. */
const sameMarkup = (a: string, b: string) =>
  a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * Read a pinned image back from its stored region, whatever serialised it.
 *
 * Byte-matching is the wrong test for artwork: the HTML editor re-serialises
 * markup on every save — style spacing, attribute order, `/>` versus `>` — so
 * an untouched pinned image failed `sameMarkup` and fell to the raw carry,
 * which keeps the bytes but loses the TYPE. A raw block is never `isPlaced`,
 * so the art silently dropped out of its pin and into the flow. Parsing the
 * geometry instead makes the stored region the truth — which also means a
 * position nudged by hand in the HTML editor comes back here as the new pin,
 * not as a divergence.
 *
 * Null when the region does not look like one pinned image any more — a
 * caption added, a second tag, the img gone — and the raw carry takes over
 * exactly as it does for any other markup the reader cannot claim to
 * understand.
 */
function readPlacedImage(whole: string, inner: string, block: CardBlock): CardBlock | null {
  const style = /^<div[^>]*style="([^"]*)"[^>]*>/.exec(whole)?.[1] ?? '';
  if (!/position:\s*absolute/i.test(style)) return null;

  const x = /(?:^|;)\s*left:\s*(-?[\d.]+)%/i.exec(style);
  const y = /(?:^|;)\s*top:\s*(-?[\d.]+)%/i.exec(style);
  const width = /(?:^|;)\s*width:\s*([\d.]+)px/i.exec(style);
  const z = /(?:^|;)\s*z-index:\s*(-?\d+)/i.exec(style);
  if (!x || !y) return null;

  /*
    The inner must still be ONE image (or the empty-frame placeholder). More
    than that means somebody built something richer in the HTML editor, and
    pretending it is still a simple image block would re-emit only the parts
    this block knows about.
  */
  const img = /^\s*<img\s[^>]*src="([^"]*)"[^>]*\/?>\s*$/i.exec(inner);
  const placeholder = /^\s*<div[^>]*>No image chosen<\/div>\s*$/i.test(inner);
  if (!img && !placeholder) return null;

  const alt = img ? (/\salt="([^"]*)"/i.exec(img[0])?.[1] ?? '') : (block.alt ?? '');

  return {
    ...block,
    type: 'image',
    placement: z && Number(z[1]) >= 2 ? 'front' : 'back',
    x: Number(x[1]),
    y: Number(y[1]),
    width: width ? Math.round(Number(width[1])) : block.width,
    src: img ? img[1] : block.src,
    alt,
  };
}

/**
 * Mint ids for loose carried regions that cannot collide with the saved ones.
 *
 * `raw-1` counted from zero on every read — but a carry from an EARLIER read
 * gets SAVED under that name, so the next read of the same card handed React
 * two children keyed `raw-1`: one the stored carry, one the newly loose
 * region. Duplicated keys drop rows from the layer list, which on this screen
 * means markup silently absent from the card after the next save.
 */
function looseIds(blocks: CardBlock[]): () => string {
  const taken = new Set(blocks.map((block) => block.id));
  let loose = 0;
  return () => {
    let id: string;
    do {
      id = `raw-${(loose += 1)}`;
    } while (taken.has(id));
    taken.add(id);
    return id;
  };
}

/**
 * Read an unmarked card back by finding each block's compiled bytes in it.
 *
 * A block that is found keeps its settings. Anything between two found blocks —
 * or before the first, or after the last — is markup this designer did not
 * write, and becomes one `raw` block covering it. A block that cannot be found
 * at all was edited, and is subsumed into whichever raw region spans its place:
 * its bytes are carried even though its identity is lost, which is the trade
 * this makes everywhere. Nothing is dropped.
 */
function blocksByContent(body: string, blocks: CardBlock[], theme: CardTheme): CardBlock[] {
  const out: CardBlock[] = [];
  let cursor = 0;
  const mint = looseIds(blocks);

  const carry = (upTo: number) => {
    const text = body.slice(cursor, upTo);
    if (text.trim() !== '') out.push({ id: mint(), type: 'raw', html: text });
  };

  for (const block of blocks) {
    const needle = wrapBlock(block, theme, { markers: false });
    const at = needle.trim() === '' ? -1 : body.indexOf(needle, cursor);
    // Not here: either edited, or out of order. Either way the bytes in its
    // place belong to whatever raw region the next found block closes.
    if (at < 0) continue;

    carry(at);
    out.push(block);
    cursor = at + needle.length;
  }

  carry(body.length);

  /*
    Nothing matched — the card shares no bytes with its blocks at all. Carrying
    the whole thing as one opaque region would be lossless but would make the
    card uneditable, so the saved blocks are the better answer and the screen's
    own warning covers the rest.
  */
  return out.some((block) => block.type !== 'raw') ? out : blocks;
}

/**
 * The card as it stands, expressed as blocks — the other half of `compileBlocks`.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `/settings/report-card/<id>` and `/<id>/design` are two ways into one card,
 * and compilation only ever ran one way. So a card edited in the HTML editor
 * could not be re-opened in the designer without the next save discarding the
 * edit — the product's own warning said as much, which is an admission rather
 * than a fix.
 *
 * Given the stored HTML and the blocks that last compiled it, this returns the
 * block list that would produce what is ACTUALLY stored:
 *
 *   * a region whose markup still matches what its block compiles to keeps that
 *     block, with every setting intact and editable;
 *   * a region that has been edited becomes a `raw` block holding exactly those
 *     bytes, so the designer carries it and emits it again untouched;
 *   * markup outside any marker — added by hand, or written before the markers
 *     existed — becomes a `raw` block in the position it appears.
 *
 * ── What it does NOT try to do ─────────────────────────────────────────────
 * It does not parse markup back into settings. "This `<table>` is a marks table
 * with these five columns" is a guess, and a wrong guess rewrites a school's
 * card on the next save. An edited region is carried, not understood — which is
 * lossless, and the only claim this can honestly make.
 */
export function blocksFromHtml(
  storedHtml: string | null | undefined,
  blocks: CardBlock[] | null,
  theme?: Partial<CardTheme> | null,
): CardBlock[] | null {
  const stored = (storedHtml ?? '').trim();
  if (!blocks || blocks.length === 0) return blocks;
  if (stored === '') return blocks;

  /*
    The page shell comes off first.

    `compileBlocks` wraps the body in one `<div style="font-family:…">` that
    carries the theme, and it has no marker of its own. Split with it in place
    and its opening tag became a `raw` block before every card and its closing
    tag another one after — so an UNTOUCHED card came back as ten blocks where
    it had eight, and the two extra would have been re-emitted inside the shell
    the next compile added. The round trip has to be identity when nothing has
    been edited, or the designer rewrites a card simply by being opened.
  */
  const shell = /^<div style="font-family:[^"]*">\s*([\s\S]*?)\s*<\/div>$/.exec(stored);
  const body = shell ? shell[1] : stored;
  const parts = splitByMarker(body);

  /*
    No markers: a card compiled before they existed — every card in the estate
    on the day they shipped. It can still be read, just not by marker.

    `compileBlocks` joins the blocks with nothing, so each one's compiled bytes
    appear verbatim and in order inside the card. Walking the stored HTML
    looking for them in turn finds every block that has not been touched; what
    lies between two found blocks is what somebody added or rewrote.

    Without this, such a card could only be DETECTED as edited and not carried,
    and the first save from the designer still discarded the edit — which left
    exactly the hand-written cards most worth protecting as the ones this could
    not protect.
  */
  if (!parts.some((part) => part.id !== null)) {
    return blocksByContent(body, blocks, safeTheme(theme));
  }

  const byId = new Map(blocks.map((block) => [block.id, block]));
  const safe = safeTheme(theme);
  const out: CardBlock[] = [];
  const mint = looseIds(blocks);

  for (const part of parts) {
    const block = part.id ? byId.get(part.id) : undefined;

    if (!block) {
      out.push({ id: mint(), type: 'raw', html: part.whole });
      continue;
    }

    /*
      Artwork is matched by MEANING, not bytes — see `readPlacedImage`. The
      strict compare stays for everything else: a flow block's inner is this
      compiler's own output, so anything that differs really was hand-edited.
    */
    if (isPlaced(block)) {
      const pinned = readPlacedImage(part.whole, part.inner, block);
      out.push(pinned ?? { ...block, type: 'raw', html: part.whole });
      continue;
    }

    out.push(
      sameMarkup(part.inner, compileBlock(block, safe))
        ? block
        : { ...block, type: 'raw', html: part.inner },
    );
  }

  return out;
}

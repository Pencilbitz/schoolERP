import {
  DEFAULT_THEME,
  compileBlock,
  newBlock,
  safeTheme,
  type BlockType,
  type CardTheme,
} from '@/features/templates/report-card-blocks';
import type { TemplateAsset } from '@/features/templates/assets';

/**
 * The block designer's pieces, offered inside the HTML editor.
 *
 * ── Why these are not a second set of templates ───────────────────────────
 * Each one is `compileBlock(newBlock(type), theme)` — the SAME function the
 * block designer compiles a card with, on the same default block. So a marks
 * table inserted here is byte-identical to a marks table dragged there, and
 * there is no second definition of what a marks table looks like to drift.
 *
 * That matters more than it sounds. Twelve of these are tables with inline
 * styles, merge tokens, repeating-row markers and `data-hide-if-empty`
 * attributes; a hand-written copy in an asset list would be wrong within a
 * release, and wrong silently, because a card that prints is a card that
 * looks fine until somebody reads the numbers.
 *
 * ── Why they carry the card's own theme ───────────────────────────────────
 * `compileBlock` takes the theme, so an inserted block arrives in the colours
 * and the type scale the rest of the card is already using. Inserting a block
 * that is navy into a card that is maroon would make the editor the thing
 * fighting the design.
 *
 * ── Why `raw` and `spacer` are absent ─────────────────────────────────────
 * `raw` is not a thing anybody adds — it is what the reader produces when it
 * meets markup it did not write. And a spacer is one empty div: CKEditor makes
 * blank space with the return key, which is the tool somebody already has in
 * their hands.
 */

const PIECES: { type: BlockType; label: string; description: string; group: string }[] = [
  { type: 'header', label: 'School header', description: 'Name, address and phone, with a crest.', group: 'Report card' },
  { type: 'title', label: 'Title line', description: '"Report card — Half Yearly".', group: 'Report card' },
  { type: 'student', label: "The child's details", description: 'Name, admission no, class, section, roll.', group: 'Report card' },
  { type: 'photo', label: "The child's photograph", description: 'A ruled frame, blank when there is no photo.', group: 'Report card' },

  { type: 'marks_table', label: 'Marks table', description: 'One row for each subject, in a repeating table.', group: 'Marks' },
  { type: 'marks_grid', label: 'Year grid', description: 'Every assessment of the year, side by side.', group: 'Marks' },
  { type: 'subject_graph', label: 'Subject bars', description: "A bar per subject, against the class average.", group: 'Marks' },
  { type: 'term_graph', label: 'Term progress', description: 'A bar per term.', group: 'Marks' },
  { type: 'totals', label: 'Totals strip', description: 'Total, percentage, grade, rank, result.', group: 'Marks' },
  { type: 'grade_key', label: 'Grade key', description: "The school's grading scale, printed.", group: 'Marks' },

  { type: 'remarks', label: 'Remarks', description: "The class teacher's and principal's words.", group: 'Signing off' },
  { type: 'signatures', label: 'Signature lines', description: 'Ruled lines with names beneath.', group: 'Signing off' },
  { type: 'divider', label: 'Divider', description: 'A horizontal rule in the card’s own colour.', group: 'Signing off' },
];

/** The groups these add to the Assets tab, in the order they should read. */
export const REPORT_CARD_ASSET_GROUPS = ['Report card', 'Marks', 'Signing off'];

/**
 * Every block as an insertable asset, compiled against this card's theme.
 *
 * `safeTheme` rather than the raw column: a design whose stored theme is
 * partial — every card written before a theme key was added — would otherwise
 * compile a block with `undefined` in a style attribute, and the sanitiser
 * would drop the whole declaration rather than the one value.
 */
export function reportCardAssets(theme?: Partial<CardTheme> | null): TemplateAsset[] {
  const resolved = theme ? safeTheme(theme) : DEFAULT_THEME;

  return PIECES.map((piece) => ({
    key: `rc_${piece.type}`,
    label: piece.label,
    description: piece.description,
    group: piece.group as TemplateAsset['group'],
    html: compileBlock(newBlock(piece.type), resolved),
  }));
}

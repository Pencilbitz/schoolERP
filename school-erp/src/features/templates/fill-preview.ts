import {
  applyFormat,
  formatAt,
  formatRanges,
  type FieldFormat,
} from '@/features/templates/formatting';
import { withTyped } from '@/features/templates/merge';
import type { PageSize } from '@/types/database';

/**
 * The document a person sees before it becomes paper.
 *
 * ── Why a preview exists at all ─────────────────────────────────────────────
 * Every print path in this product used to go straight from a click to
 * `window.print()`. What the clerk saw first was the browser's own print
 * dialog, over a page they had never read. A certificate that says the wrong
 * thing is discovered after it is signed, and the questions the design asks —
 * conduct, purpose, the class a child was promoted to — were answered in a
 * separate dialog whose boxes had no visible relationship to the lines they
 * fill. A person typing "Good" into a box labelled "Conduct" cannot tell
 * whether it lands on the line above the signature or the one below.
 *
 * So the design is rendered, filled in as far as the record can fill it, and
 * the lines it cannot answer become text boxes SITTING ON THOSE LINES. Typing
 * into one changes the certificate in front of you.
 *
 * ── Why the merge happens twice ────────────────────────────────────────────
 * Here, in the browser, for the preview; and again on the server when the
 * document is actually issued. That is deliberate and not a duplication to be
 * tidied away later: the browser's copy is a picture, and the server's copy is
 * the document. The number is minted, the row is written and the markup is
 * sanitised on the server, where a hostile client cannot reach any of it. What
 * keeps the two honest is that both substitute the same `{{token}}` into the
 * same sanitised template from the same values map — the preview is handed the
 * template and the values rather than a second implementation of the merge.
 */

/** One choice a dropdown offers, as it is stored and as it reads. */
export interface FillOption {
  label: string;
  value: string;
}

/**
 * How a question should be ASKED.
 *
 * ── Why a blank box was not enough ─────────────────────────────────────────
 * Every unanswered line became `<input type="text">`, whatever the field
 * actually was. A school that defined "Category" as a dropdown of General /
 * OBC / SC / ST, and arranged it onto its own admission form, got a blank box
 * on the preview — so the answer typed onto the paper was whatever the clerk
 * spelt it as that afternoon, against a field whose whole point is that it has
 * four values. A date field got a blank box too, and the record's own dates
 * print `dd MMM yyyy`, so the form went out with two date formats on it.
 *
 * The shape comes from the school's own form layout — see
 * `admissionAnswerShapes` — so the box on the paper asks the question the same
 * way the screen does.
 *
 * Absent means text, which is what every letter and certificate gets: those
 * have no form behind them to take a shape from.
 */
export type FillType = 'text' | 'multiline' | 'number' | 'date' | 'tel' | 'email' | 'select';

/** A line the design asks for that nothing in the record answers. */
export interface FillQuestion {
  token: string;
  label: string;
  value: string;
  /** How to ask it. Absent is a plain text box. */
  type?: FillType;
  /**
   * The only answers this question accepts, for a `select`.
   *
   * The server holds the same list and refuses anything outside it. A dropdown
   * that the browser draws and the server does not check is a dropdown that
   * constrains everybody except the one person it needed to constrain.
   */
  options?: FillOption[];
}

/** One previewable document: one child, one design. */
export interface PreviewDocument {
  /**
   * What the answers typed on this page are filed under.
   *
   * The subject's id rather than a running index, because a bulk run's answers
   * have to survive stepping backwards through it and un-ticking somebody in
   * the middle. An index would quietly re-file Aarav's conduct onto Bhavna.
   */
  key: string;
  /** Who the page is about, for the header of a step-through. */
  subject: string;
  /** The number it will carry, or null while one has not been minted yet. */
  documentNo: string | null;
  /** The sanitised design, tokens intact. */
  html: string;
  /** What the record itself answers. */
  values: Record<string, string>;
  /** What it does not, in the order the design asks for them. */
  questions: FillQuestion[];
  /**
   * Tokens the design's own rule marks `always` — 0503's overriding set.
   *
   * Carried so this preview can resolve a value by exactly the rule the print
   * path uses, rather than by a second one that happens to agree most of the
   * time. See `fillablePreviewHtml`, which hands it straight to `withTyped`.
   */
  overriding?: string[];
}

/** Everything a preview screen needs to draw one design over one or many records. */
export interface PreviewBundle {
  templateName: string;
  pageSize: PageSize;
  documents: PreviewDocument[];
  /**
   * The rules the print sheet will draw this under.
   *
   * Carried from the print path rather than guessed at, because the sheets
   * genuinely differ: an admission form prints in Arial with padded table
   * cells, a letter in the system stack with none. A preview that agrees with
   * the print on the words and disagrees on the spacing is the kind of preview
   * a school stops trusting after the first form comes out a line longer.
   *
   * Written as it would be written for the printed body — bare declarations
   * (`font-family: Arial;`) and bare selectors (`td,th { padding: 4px 8px; }`).
   * The preview nests the whole lot inside its own container, so nothing here
   * needs to know, or can reach outside, the page it is drawing.
   */
  documentCss?: string;
}

/**
 * A placeholder, in either spelling.
 *
 * This turns the questions a certificate asks into boxes a clerk types into,
 * and it is keyed on finding the placeholder in the markup. Designs are written
 * in Card Codes now, so a pattern that only saw braces would find nothing to
 * turn into a box — the clerk would be shown a certificate with no way to
 * answer it, and sign one with the conduct left blank.
 */
const TOKEN = /\{\{\s*([a-z0-9_]+)\s*\}\}|\$!\{?([a-z][a-z0-9_]*)\}?/gi;
/** Anything between angle brackets — a tag, a comment, or a doctype. */
const TAG = /<[^>]*>/g;

function escapeText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Where a token sits decides whether it can become a box.
 *
 * `{{conduct}}` in a table cell can be replaced by an `<input>`. The same token
 * inside `src="{{photo_url}}"` cannot — an input there is not a form control,
 * it is broken markup, and the browser recovers from it by throwing away the
 * rest of the tag. So the template is walked in two kinds of segment and only
 * the text between tags is allowed to grow controls.
 */
function segments(html: string): { text: boolean; value: string }[] {
  const parts: { text: boolean; value: string }[] = [];
  let last = 0;

  for (const tag of html.matchAll(TAG)) {
    const at = tag.index ?? 0;
    if (at > last) parts.push({ text: true, value: html.slice(last, at) });
    parts.push({ text: false, value: tag[0] });
    last = at + tag[0].length;
  }
  if (last < html.length) parts.push({ text: true, value: html.slice(last) });

  return parts;
}

/** The tokens that appear somewhere a text box can go. */
export function tokensInTextPosition(html: string): Set<string> {
  const found = new Set<string>();

  for (const part of segments(html)) {
    if (!part.text) continue;
    for (const match of part.value.matchAll(TOKEN)) {
      found.add((match[1] ?? match[2] ?? '').toLowerCase());
    }
  }

  return found;
}

/**
 * The control that asks one question, in the shape the school's form asks it.
 *
 * ── Why the markup is built here and not by React ──────────────────────────
 * These sit INSIDE the merged design, between the school's own table cells, so
 * they are part of a string that is injected once and then owned by the
 * browser. `DocumentCanvas` reconciles their values afterwards and delegates
 * one listener over the lot; see the note there on why they are uncontrolled.
 *
 * Every branch carries `class="doc-fill"` and `data-fill-token`, because those
 * two are the contract the canvas reads — a control missing either is a box a
 * clerk can type into whose answer is never recorded.
 */
function controlFor(
  question: FillQuestion | undefined,
  token: string,
  value: string,
  format: FieldFormat = {},
): string {
  const label = question?.label ?? token;
  /*
    The transform is shown with CSS rather than by rewriting the typed string.

    Rewriting it would fight the caret: the box is uncontrolled by design (see
    `DocumentCanvas`), and replacing its value on every keystroke to capitalise
    what was just typed is how a cursor ends up at the end of the word. CSS
    `text-transform` changes what is SEEN and leaves the string alone, and the
    printer applies the same rule — the PDF is rendered by headless Chrome, so
    the paper agrees with the screen.

    Trimming, digits and dates are not shown live for the same reason, and for
    a second one: they would be fighting the person mid-keystroke, deleting the
    space they are about to type a surname after. They are applied on the way
    to the paper, by `applyFormat` in the merge.
  */
  const transform =
    format.case === 'upper'
      ? ' style="text-transform:uppercase"'
      : format.case === 'lower'
        ? ' style="text-transform:lowercase"'
        : format.case === 'title' || format.case === 'sentence'
          ? ' style="text-transform:capitalize"'
          : '';

  const common =
    ` class="doc-fill" data-fill-token="${escapeAttr(token)}"` +
    transform +
    ` aria-label="${escapeAttr(label)}"`;

  if (question?.type === 'select' && question.options?.length) {
    /*
      A blank first choice, always. A dropdown that opens on its first real
      option has already answered the question — and on a printed form that
      means every applicant who was never asked about their category comes out
      as "General".
    */
    const chosen = question.options.some((option) => option.value === value) ? value : '';
    const options = [
      `<option value=""${chosen === '' ? ' selected' : ''}>${escapeText(label)}</option>`,
      ...question.options.map(
        (option) =>
          `<option value="${escapeAttr(option.value)}"` +
          `${option.value === chosen ? ' selected' : ''}>${escapeText(option.label)}</option>`,
      ),
    ].join('');

    return `<select${common}>${options}</select>`;
  }

  if (question?.type === 'multiline') {
    return `<textarea${common} rows="2" placeholder="${escapeAttr(label)}">${escapeText(value)}</textarea>`;
  }

  /*
    `date` gets the browser's own picker, which is also what makes the answer a
    real date rather than a spelling of one. `number`, `tel` and `email` get the
    right keyboard on a phone and the right validation everywhere.
  */
  const type = question?.type ?? 'text';

  return (
    `<input type="${escapeAttr(type)}"${common}` +
    ` value="${escapeAttr(value)}"` +
    ` placeholder="${escapeAttr(label)}" />`
  );
}

/**
 * The design, filled in, with a box on every line it still asks about.
 *
 * A token the record answers becomes its value. A token it does not becomes an
 * `<input>` carrying whatever has been typed so far. A token nothing knows
 * about — a design referring to a merge field the school has since deleted —
 * is left standing as `{{token}}`, visible on the page, because a blank there
 * looks like a finished document with a missing line and the raw token looks
 * like what it is.
 *
 * The inputs are uncontrolled by design: this markup is injected once per
 * document and the browser owns the caret from then on. Rebuilding the string
 * on every keystroke would re-create the input the caret is sitting in.
 */
export function fillablePreviewHtml(
  document: PreviewDocument,
  typed: Record<string, string>,
): string {
  const askable = new Set(document.questions.map((question) => question.token));
  const asked = new Map(document.questions.map((question) => [question.token, question]));
  const inText = tokensInTextPosition(document.html);
  /*
    What the design says about each PLACE — `data-case="upper"` on the cell.
    Applied here as well as at print so the preview is what the printer will
    do: a clerk typing a father's name in lower case into a cell marked
    `upper` has to see it go to capitals in front of them, or the first they
    learn of it is the paper.
  */
  const formats = formatRanges(document.html);

  /*
    The values this document will PRINT with, resolved by the one function the
    print path resolves them with.

    It matters at a place the design marks `data-fill="never"`. No box is drawn
    there, so something has to be printed in its stead — and reading
    `document.values` straight, as this did, prints the RECORD's answer while
    the printer prints the merged one. Reachable whenever a field is on the
    page twice: the panel marks `father_name` amendable, a clerk corrects it in
    the box above the signature, and the particulars table — marked `never` —
    showed the old name on screen and the new one on paper.

    A preview that disagrees with the printer about a name is the one thing
    this module exists to prevent.
  */
  const merged = withTyped(document.values, typed, new Set(document.overriding ?? []));
  let at = 0;

  return segments(document.html)
    .map((part) => {
      const base = at;
      at += part.value.length;

      return part.value.replace(TOKEN, (match, braced: string | undefined, bang: string | undefined, offset: number) => {
        const token = (braced ?? bang ?? '').toLowerCase();
        const format = formatAt(formats, base + offset);
        const answered = merged[token];

        /*
          Askable is decided for the TOKEN; whether this PLACE draws a box is
          decided here. A field printed twice on one form can be amendable
          above the signature and fixed in the particulars table — the school
          says so with `data-fill` on the cell — and a box drawn at a `never`
          place would be the one thing that rule exists to prevent.
        */
        if (askable.has(token) && format.fill !== 'never') {
          const value = typed[token] ?? '';
          if (!part.text || !inText.has(token)) return escapeAttr(applyFormat(value, format));

          return controlFor(asked.get(token), token, value, format);
        }

        /*
          Nothing behind it. Each spelling keeps what its own sigil promises,
          because this preview's whole job is to be what the printer will do:
          a braced token stays visible, a Card Code prints as nothing. Showing
          `$!{x}` here and a blank on paper is the one thing a preview must
          never do.
        */
        if (answered === undefined) return braced !== undefined ? match : '';

        const shaped = applyFormat(answered, format);
        return part.text ? escapeText(shaped) : escapeAttr(shaped);
      });
    })
    .join('');
}

/**
 * The questions that could not be turned into a box on the page.
 *
 * A token used only inside an attribute, or one the design mentions nowhere at
 * all any more. They still have to be askable — the alternative is a line that
 * cannot be filled in from the only screen that offers to fill it — so the
 * preview lists them under the page instead of on it.
 */
export function offPageQuestions(document: PreviewDocument): FillQuestion[] {
  const inText = tokensInTextPosition(document.html);
  return document.questions.filter((question) => !inText.has(question.token));
}

/**
 * How wide a page is on screen, in CSS pixels.
 *
 * The page box is declared in millimetres because that is what the printer
 * cares about; fitting one inside a dialog is arithmetic in pixels. 96 CSS
 * pixels to the inch is the fixed ratio the CSS spec defines, so this is a
 * conversion rather than a measurement — it does not need the element to exist
 * or the browser to have laid anything out yet.
 */
export function pageWidthPx(width: string): number {
  const match = /^([\d.]+)(mm|cm|in|px)$/.exec(width.trim());
  if (!match) return 794;

  const value = Number(match[1]);
  switch (match[2]) {
    case 'mm':
      return (value * 96) / 25.4;
    case 'cm':
      return (value * 96) / 2.54;
    case 'in':
      return value * 96;
    default:
      return value;
  }
}

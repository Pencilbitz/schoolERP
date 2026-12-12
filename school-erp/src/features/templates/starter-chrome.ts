/**
 * The parts every printed school document shares — one letterhead, one title
 * rule, one signature block, written once.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * A transfer certificate, a bonafide letter and an identity card are three
 * documents a school hands out under one name, and a family that receives all
 * three notices when the crest sits differently on each. They were three
 * unrelated HTML literals; the school's name was 20px on the TC and an `<h2>`
 * on the letter, and nothing but a reviewer's eye kept them in step.
 *
 * ── The rule every starter obeys, and why it is not obvious ─────────────────
 * `sanitizeTemplateHtml` runs on save AND on render, and it drops any CSS
 * property not on its allow-list — silently, without a word in the designer's
 * "what was removed" report, which only counts tags. `justify-content` is not
 * on that list. So the TC starter's `display:flex;justify-content:space-between`
 * header reached the database as a bare `display:flex`, and every certificate
 * this school has printed since has had its number, admission number and issue
 * date jammed together against the left margin, with the signature block below
 * it doing the same.
 *
 * `spread()` is the answer: a full-width table whose cells carry `text-align`.
 * Tables are the allow-list's first-class citizen — the comment in the
 * sanitiser calls them "the backbone of every printed Indian admission form" —
 * and a three-cell row laid out this way survives the round trip unchanged, in
 * the designer, in the thumbnail, and on paper.
 *
 * Nothing here emits a property the sanitiser would strip. That is the whole
 * contract: what a school sees in the designer is what comes out of the printer.
 */

/** Ink, rules and the grey used for the small print. */
const INK = '#111';
const RULE = '#333';
const MUTED = '#444';

/** The page a document is laid out on. `<style>` is a forbidden tag, so every
 *  declaration in every starter is inline; this is the root of that cascade. */
export const PAGE =
  `font-family:system-ui,sans-serif;font-size:12px;line-height:1.7;color:${INK};padding:6px`;

/**
 * A row of items spread across the full width — the flexbox this product cannot
 * have.
 *
 * Cells are sized evenly and aligned left, centre and right by position, which
 * is what `space-between` was reaching for. One cell prints as a plain line;
 * two split the page; three put a value at each margin and one in the middle.
 */
export function spread(cells: string[], style = 'font-size:11px'): string {
  const width = (100 / Math.max(cells.length, 1)).toFixed(2);
  const align = (index: number) =>
    index === 0 ? 'left' : index === cells.length - 1 ? 'right' : 'center';

  const columns = cells
    .map(
      (cell, index) =>
        `<td style="width:${width}%;text-align:${cells.length === 1 ? 'left' : align(index)};` +
        `padding:0;vertical-align:top">${cell}</td>`,
    )
    .join('');

  return `<table style="width:100%;border-collapse:collapse;${style}"><tr>${columns}</tr></table>`;
}

/**
 * The school's name, address and contact line, over a rule.
 *
 * The tokens are the four every printing path answers — `school_name`,
 * `school_address`, `school_phone`, `school_email` — so a school that has
 * filled in its profile gets a complete letterhead without editing anything,
 * and one that has not gets a short one rather than a raw `$!{token}`.
 */
export function letterhead(): string {
  return [
    `<div style="text-align:center;border-bottom:2px solid ${RULE};padding-bottom:8px">`,
    '  <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">$!{school_name}</div>',
    '  <div style="font-size:11px">$!{school_address}</div>',
    '  <div style="font-size:11px">Tel: $!{school_phone} &nbsp;&nbsp; Email: $!{school_email}</div>',
    '</div>',
  ].join('\n');
}

/** The document's own name, spaced and centred under the letterhead. */
export function documentTitle(text: string): string {
  return (
    '<div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;' +
    `letter-spacing:2px;margin-top:18px;margin-bottom:4px">${text}</div>`
  );
}

/**
 * Who signed it.
 *
 * `signatory_name` and `signatory_role` come from the school's general fee
 * settings and are answered only on the transfer certificate path. A student
 * letter that used them would put two boxes in front of the clerk on every
 * single issue, asking them to retype the principal's name — so the letter
 * starter passes a plain role instead, and only the TC passes the tokens.
 */
export function signature(
  signatory: { name: string; role: string },
  columns: string[] = ['Prepared by', 'Checked by'],
): string {
  const block = [
    '<div>For $!{school_name}</div>',
    `<div style="margin-top:34px;font-weight:bold">${signatory.name}</div>`,
    `<div>${signatory.role}</div>`,
  ].join('');

  return spread([...columns, block], 'font-size:11px;margin-top:48px');
}

/** The line at the foot that says what the document is and is not. */
export function footnote(text: string): string {
  return (
    `<p style="font-size:10px;color:${MUTED};margin-top:18px;` +
    `border-top:1px dotted #999;padding-top:6px">${text}</p>`
  );
}

/** A bordered fact table — the backbone of a certificate. */
export const FACT_TABLE = 'width:100%;border-collapse:collapse;margin-top:6px';
export const FACT_KEY =
  `border:1px solid ${RULE};padding:6px 8px;width:38%;font-weight:bold;vertical-align:top`;
export const FACT_VALUE = `border:1px solid ${RULE};padding:6px 8px`;

export const fact = (label: string, token: string) =>
  `<tr><td style="${FACT_KEY}">${label}</td><td style="${FACT_VALUE}">${token}</td></tr>`;

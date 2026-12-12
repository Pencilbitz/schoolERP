/**
 * The identity card a school starts from.
 *
 * ── Why one card, not a sheet ───────────────────────────────────────────────
 * The template describes a single card at 54×86mm — the CR80 size every lanyard
 * holder and card printer expects. The print path repeats it across an A4 sheet
 * with cut guides, so a school with one laser printer gets ten cards a page and
 * a school with a card printer can still feed single blanks.
 *
 * ── Rules inherited from every other starter ────────────────────────────────
 * Every style is inline, because `<style>` is a forbidden tag and a stylesheet
 * would be stripped by the first Save. Every token used is one the print path
 * actually answers — a card handed to a child with `$!{blood_group}` printed on
 * it is worse than a card with nothing there.
 *
 * The photo is an `<img>` with `object-fit: cover`, so whatever a parent
 * uploaded fills the frame without distorting a child's face.
 *
 * ── Why there is no `box-sizing` here ───────────────────────────────────────
 * There was, and it never survived: the sanitiser's allow-list has no
 * `box-sizing`, so it was dropped on the way into the database — as was the
 * `position:static` on the footer, which was the browser default anyway. A
 * declaration that cannot be saved is worse than no declaration, because the
 * source view shows it and the printer disagrees. Nothing here now depends on
 * it: the card carries its border and no padding of its own, and every child
 * pads itself. The print sheet and the gallery thumbnail both set border-box
 * globally regardless, so the 54×86mm is exact where it is measured.
 */

const CARD =
  'width:54mm;height:86mm;font-family:system-ui,sans-serif;' +
  'border:1px solid #333;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111';
const BAND = 'background:#123a5e;color:#ffffff;text-align:center;padding:2.5mm 2mm 2mm';
const SCHOOL = 'font-size:9pt;font-weight:bold;line-height:1.15';
const SUB = 'font-size:5.5pt;line-height:1.3;margin-top:0.6mm';
const PHOTO_WRAP = 'text-align:center;padding:2.5mm 0 1.5mm';
const PHOTO =
  'width:22mm;height:27mm;object-fit:cover;border:0.4mm solid #123a5e;border-radius:1mm';
const NAME =
  'text-align:center;font-size:8.5pt;font-weight:bold;text-transform:uppercase;' +
  'letter-spacing:0.2pt;padding:0 2mm';
const KLASS = 'text-align:center;font-size:6.5pt;color:#444;padding:0.5mm 2mm 1.5mm';
const TABLE = 'width:100%;border-collapse:collapse;font-size:6pt';
const KEY = 'padding:0.7mm 1mm 0.7mm 3mm;color:#555;white-space:nowrap;vertical-align:top';
const VAL = 'padding:0.7mm 3mm 0.7mm 0;font-weight:bold;vertical-align:top';
const FOOT =
  'text-align:center;font-size:5pt;color:#555;padding:1.5mm 2mm;border-top:0.3mm solid #ccc';

const row = (label: string, token: string) =>
  `<tr><td style="${KEY}">${label}</td><td style="${VAL}">${token}</td></tr>`;

export const ID_CARD_STARTER = {
  name: 'Student Identity Card',
  html: `<div style="${CARD}">
  <div style="${BAND}">
    <div style="${SCHOOL}">$!{school_name}</div>
    <div style="${SUB}">$!{school_address}</div>
  </div>

  <div style="${PHOTO_WRAP}">
    <img src="$!{photo_url}" alt="" style="${PHOTO}" />
  </div>

  <div style="${NAME}">$!{student_name}</div>
  <div style="${KLASS}">$!{class} $!{section} &nbsp;&middot;&nbsp; $!{academic_year}</div>

  <table style="${TABLE}">
    ${row('Adm. No.', '$!{admission_no}')}
    ${row('Roll No.', '$!{roll_no}')}
    ${row('D.O.B.', '$!{dob}')}
    ${row('Blood', '$!{blood_group}')}
    ${row('Father', '$!{father_name}')}
    ${row('Phone', '$!{phone}')}
  </table>

  <div style="${FOOT}">
    If found, please return to the school office &middot; $!{school_phone}
  </div>
</div>`,
};

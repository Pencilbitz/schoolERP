/**
 * The staff identity card a school starts from.
 *
 * ── Why it is not the children's card with two words changed ────────────────
 * It nearly is, and that is the point of it being a separate file rather than a
 * shared one with a noun swapped. A child's card carries a class, a roll number
 * and a father's name because those are what a class teacher checks it against;
 * a staff card carries a designation, a department and a joining date because
 * those are what a gate, a bank and an examination centre check it against. The
 * two designs will drift apart the first time a school is asked for a QR code
 * on one of them, and a shared literal would make that a fork rather than an
 * edit.
 *
 * What they DO share is the geometry — 54×86mm, the CR80 size every lanyard
 * holder and card printer expects — and the print path, which repeats one card
 * across an A4 sheet with cut guides. See `features/templates/card-sheet`.
 *
 * ── Rules inherited from every other starter ────────────────────────────────
 * Every style is inline, because `<style>` is a forbidden tag and a stylesheet
 * would be stripped by the first Save. Every token used is one
 * `staffIdCardValues` actually answers — a card handed to a teacher with a raw
 * `$!{blood_group}` printed on it is worse than a card with nothing there.
 *
 * The photo is an `<img>` with `object-fit: cover`, so whatever was uploaded
 * fills the frame without distorting a face. `$!{photo_url}` is never empty on
 * the print path: a member of staff with no photograph on file gets a blank
 * data URI, because an `<img>` with an empty `src` prints as the browser's
 * broken-image glyph.
 *
 * ── Why there is no `box-sizing` here ───────────────────────────────────────
 * The sanitiser's allow-list has no `box-sizing`, so a declaration for it would
 * be dropped on the way into the database and the source view would then
 * disagree with the printer. Nothing here depends on it: the card carries its
 * border and no padding of its own, and every child pads itself. The print
 * sheet and the gallery thumbnail both set border-box globally regardless, so
 * the 54×86mm is exact where it is measured.
 */

const CARD =
  'width:54mm;height:86mm;font-family:system-ui,sans-serif;' +
  'border:1px solid #333;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111';
// A different band colour from the children's, and deliberately: the one thing
// a gate does at a glance is tell a staff card from a student's.
const BAND = 'background:#1f4d3d;color:#ffffff;text-align:center;padding:2.5mm 2mm 2mm';
const SCHOOL = 'font-size:9pt;font-weight:bold;line-height:1.15';
const SUB = 'font-size:5.5pt;line-height:1.3;margin-top:0.6mm';
const PHOTO_WRAP = 'text-align:center;padding:2.5mm 0 1.5mm';
const PHOTO =
  'width:22mm;height:27mm;object-fit:cover;border:0.4mm solid #1f4d3d;border-radius:1mm';
const NAME =
  'text-align:center;font-size:8.5pt;font-weight:bold;text-transform:uppercase;' +
  'letter-spacing:0.2pt;padding:0 2mm';
const ROLE = 'text-align:center;font-size:6.5pt;color:#444;padding:0.5mm 2mm 1.5mm';
const TABLE = 'width:100%;border-collapse:collapse;font-size:6pt';
const KEY = 'padding:0.7mm 1mm 0.7mm 3mm;color:#555;white-space:nowrap;vertical-align:top';
const VAL = 'padding:0.7mm 3mm 0.7mm 0;font-weight:bold;vertical-align:top';
const FOOT =
  'text-align:center;font-size:5pt;color:#555;padding:1.5mm 2mm;border-top:0.3mm solid #ccc';

const row = (label: string, token: string) =>
  `<tr><td style="${KEY}">${label}</td><td style="${VAL}">${token}</td></tr>`;

export const STAFF_ID_CARD_STARTER = {
  name: 'Staff Identity Card',
  html: `<div style="${CARD}">
  <div style="${BAND}">
    <div style="${SCHOOL}">$!{school_name}</div>
    <div style="${SUB}">$!{school_address}</div>
  </div>

  <div style="${PHOTO_WRAP}">
    <img src="$!{photo_url}" alt="" style="${PHOTO}" />
  </div>

  <div style="${NAME}">$!{staff_name}</div>
  <div style="${ROLE}">$!{designation} &nbsp;&middot;&nbsp; $!{department}</div>

  <table style="${TABLE}">
    ${row('Emp. No.', '$!{employee_no}')}
    ${row('Joined', '$!{date_of_joining}')}
    ${row('D.O.B.', '$!{dob}')}
    ${row('Blood', '$!{blood_group}')}
    ${row('Phone', '$!{phone}')}
  </table>

  <div style="${FOOT}">
    If found, please return to the school office &middot; $!{school_phone}
  </div>
</div>`,
};

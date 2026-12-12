import { formatDate } from '@/lib/format';

/**
 * The exam timetable on paper — 0628.
 *
 * Two layouts of one sheet, because a school hands it out two ways:
 *
 *   class    — one page per class: the notice-board copy, and the one a class
 *              teacher reads out. Every paper of the class, in the order it is
 *              sat.
 *   student  — one slip per child, with their name, class, section and roll
 *              number over the same table: the copy that goes home in a
 *              school bag. A class starts on a fresh page, so a stack prints
 *              already sorted into classes.
 *
 * The family's own download from the portal is the student layout for their
 * one child, WITHOUT the signature lines — the signed copy is the one the
 * school hands out, and a portal print that looks signed is a forgery waiting
 * to be photocopied (the same rule as the family's report card).
 *
 * It is a string, not a component, for the reason `report-sheet.ts` gives:
 * Print lays it out in a hidden frame and Download posts the identical markup
 * to `/api/documents/pdf`, so both endings come from one place. Every value is
 * escaped — subject and student names are typed by people.
 */

export interface TimetablePrintPaper {
  subjectName: string;
  /** YYYY-MM-DD, or null for a paper the school has not dated yet. */
  examDate: string | null;
  /** HH:MM. */
  startsAt: string | null;
  endsAt: string | null;
  sortOrder: number;
}

export interface TimetablePrintStudent {
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  section: string | null;
}

export interface TimetablePrintClass {
  className: string;
  papers: TimetablePrintPaper[];
  /** Present for the student layout: one slip each, in roll order. */
  students?: TimetablePrintStudent[];
}

export interface TimetableLetterhead {
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logoUrl?: string | null;
}

export interface TimetablePrintInput {
  letterhead: TimetableLetterhead;
  examName: string;
  sessionName?: string | null;
  layout: 'class' | 'student';
  classes: TimetablePrintClass[];
  /** Class teacher / Principal lines. Off for the family's own copy. */
  signatures: boolean;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(
    /[<>&"']/g,
    (character) =>
      ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[character] ??
      character,
  );
}

/** "09:30" → "9:30 AM". */
export function clockLabel(value: string | null): string {
  if (!value) return '';
  const [h, m] = value.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return value;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "9:30 AM – 12:30 PM", "From 9:30 AM", or an em-dash when no hour is set. */
export function hoursLabel(startsAt: string | null, endsAt: string | null): string {
  if (startsAt && endsAt) return `${clockLabel(startsAt)} – ${clockLabel(endsAt)}`;
  if (startsAt) return `From ${clockLabel(startsAt)}`;
  if (endsAt) return `Until ${clockLabel(endsAt)}`;
  return '—';
}

/** The order the papers are sat in: dated by date and hour, undated last. */
export function inExamOrder<T extends TimetablePrintPaper>(papers: T[]): T[] {
  return [...papers].sort(
    (a, b) =>
      (a.examDate ?? '9999-12-31').localeCompare(b.examDate ?? '9999-12-31') ||
      (a.startsAt ?? '99:99').localeCompare(b.startsAt ?? '99:99') ||
      a.sortOrder - b.sortOrder,
  );
}

const STYLES = `
  @page { size: A4 portrait; margin: 12mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 11.5px/1.45 Arial, Helvetica, sans-serif; color: #111; }
  .sheet { break-after: page; }
  .sheet:last-child { break-after: auto; }
  .head { display: flex; align-items: center; gap: 12px; border-bottom: 2px solid #111; padding-bottom: 8px; }
  .head img { height: 54px; width: auto; max-width: 120px; object-fit: contain; }
  .head .who { flex: 1; min-width: 0; }
  .school { font-size: 18px; font-weight: 700; letter-spacing: .01em; }
  .contact { font-size: 10.5px; color: #444; margin-top: 2px; }
  .title { text-align: center; margin: 12px 0 2px; font-size: 14px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
  .subtitle { text-align: center; color: #333; margin-bottom: 12px; font-size: 12px; }
  .klass { font-size: 13px; font-weight: 700; margin: 0 0 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  col.n { width: 32px; } col.date { width: 108px; } col.day { width: 96px; } col.time { width: 160px; }
  th, td { border: 1px solid #9a9a9a; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f0f0f0; font-weight: 700; }
  th.n, td.n { width: 30px; text-align: center; }
  td.date, td.day, td.time { white-space: nowrap; }
  tr { break-inside: avoid; }
  tr.tba td { color: #666; font-style: italic; }
  .note { font-size: 10px; color: #555; margin-top: 8px; }
  .sign { display: flex; justify-content: space-between; gap: 24px; margin-top: 40px; }
  .sign span { border-top: 1px solid #333; padding-top: 3px; min-width: 150px; text-align: center; font-size: 10.5px; }
  .slip { break-inside: avoid; padding: 0 0 14px; margin: 0 0 14px; border-bottom: 1px dashed #888; }
  .slip:last-child { border-bottom: 0; margin-bottom: 0; }
  .slip .head { border-bottom-width: 1px; padding-bottom: 6px; }
  .slip .head img { height: 40px; }
  .slip .school { font-size: 15px; }
  .slip .title { margin-top: 8px; font-size: 12.5px; }
  .slip .subtitle { margin-bottom: 8px; }
  .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 18px; margin: 0 0 8px; font-size: 11.5px; }
  .facts b { display: inline-block; min-width: 104px; color: #333; font-weight: 600; }
  .slip .sign { margin-top: 26px; }
  .empty { padding: 14px 8px; color: #666; font-style: italic; }
`;

function letterheadHtml(letterhead: TimetableLetterhead): string {
  const logo =
    letterhead.logoUrl && /^https?:\/\//i.test(letterhead.logoUrl)
      ? `<img src="${escapeHtml(letterhead.logoUrl)}" alt="">`
      : '';
  const contact = [letterhead.address, letterhead.phone, letterhead.email]
    .map((part) => part?.trim())
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  return `<div class="head">${logo}<div class="who"><div class="school">${escapeHtml(
    letterhead.name,
  )}</div>${contact ? `<div class="contact">${contact}</div>` : ''}</div></div>`;
}

function titleHtml(input: TimetablePrintInput): string {
  const subtitle = [input.examName, input.sessionName].filter(Boolean).map(escapeHtml).join(' · ');
  return `<div class="title">Examination Timetable</div><div class="subtitle">${subtitle}</div>`;
}

function tableHtml(papers: TimetablePrintPaper[]): string {
  const ordered = inExamOrder(papers);
  if (ordered.length === 0) {
    return '<table><tbody><tr><td class="empty">No papers have been scheduled yet.</td></tr></tbody></table>';
  }
  let dated = 0;
  const rows = ordered
    .map((paper) => {
      if (!paper.examDate) {
        return `<tr class="tba"><td class="n">—</td><td class="date" colspan="2">Date to be announced</td><td>${escapeHtml(
          paper.subjectName,
        )}</td><td class="time">—</td></tr>`;
      }
      dated += 1;
      return `<tr><td class="n">${dated}</td><td class="date">${escapeHtml(
        formatDate(paper.examDate, 'dd MMM yyyy'),
      )}</td><td class="day">${escapeHtml(formatDate(paper.examDate, 'EEEE'))}</td><td>${escapeHtml(
        paper.subjectName,
      )}</td><td class="time">${escapeHtml(hoursLabel(paper.startsAt, paper.endsAt))}</td></tr>`;
    })
    .join('');
  /* Fixed columns, so every class's page lines up with the next one's. */
  return `<table><colgroup><col class="n"><col class="date"><col class="day"><col><col class="time"></colgroup><thead><tr><th class="n">#</th><th>Date</th><th>Day</th><th>Subject</th><th>Time</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** "Class V" stays "Class V"; "V" or "LKG" reads "Class V", "Class LKG". */
function classHeading(name: string): string {
  return /^class\b/i.test(name.trim()) ? name : `Class ${name}`;
}

function signaturesHtml(lines: string[]): string {
  return `<div class="sign">${lines.map((line) => `<span>${escapeHtml(line)}</span>`).join('')}</div>`;
}

function classPage(input: TimetablePrintInput, klass: TimetablePrintClass): string {
  return [
    '<section class="sheet">',
    letterheadHtml(input.letterhead),
    titleHtml(input),
    `<div class="klass">${escapeHtml(classHeading(klass.className))}</div>`,
    tableHtml(klass.papers),
    input.signatures ? signaturesHtml(['Class teacher', 'Principal']) : '',
    '</section>',
  ].join('');
}

function studentSlip(
  input: TimetablePrintInput,
  klass: TimetablePrintClass,
  student: TimetablePrintStudent,
): string {
  const classLabel = student.section ? `${klass.className} – ${student.section}` : klass.className;
  return [
    '<div class="slip">',
    letterheadHtml(input.letterhead),
    titleHtml(input),
    '<div class="facts">',
    `<div><b>Name</b> ${escapeHtml(student.name)}</div>`,
    `<div><b>Admission no.</b> ${escapeHtml(student.admissionNo ?? '—')}</div>`,
    `<div><b>Class</b> ${escapeHtml(classLabel)}</div>`,
    `<div><b>Roll no.</b> ${escapeHtml(student.rollNo ?? '—')}</div>`,
    '</div>',
    tableHtml(klass.papers),
    input.signatures ? signaturesHtml(['Class teacher', 'Principal']) : '',
    '</div>',
  ].join('');
}

function studentPages(input: TimetablePrintInput, klass: TimetablePrintClass): string {
  const slips = (klass.students ?? []).map((student) => studentSlip(input, klass, student));
  if (slips.length === 0) return '';
  return `<section class="sheet">${slips.join('')}</section>`;
}

/** The whole document, ready for the print frame or the PDF door. */
export function examTimetableHtml(input: TimetablePrintInput, title: string): string {
  const body = input.classes
    .map((klass) => (input.layout === 'class' ? classPage(input, klass) : studentPages(input, klass)))
    .join('');
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLES}</style>`,
    '</head><body>',
    body,
    '</body></html>',
  ].join('\n');
}

import { pageSheet } from '@/features/templates/merge';
import type { PageSize } from '@/types/database';

/**
 * The page a merged document is printed on.
 *
 * Pulled out of the students' letter module the moment staff needed the same
 * thing. Two copies of this would be two answers to "where does the page break
 * go in a bundle of forty", and the school would find the second answer by
 * printing forty letters that ran into each other.
 *
 * Each body sits in its own page box and every one but the last breaks after
 * it, so one letter and a class of them are the same markup with a different
 * number of sections.
 */

export interface PrintableSheet {
  html: string;
  title: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Whether the document prints itself the moment it loads.
 *
 * A property of how it will be SHOWN, not of the document. Written into a new
 * window — a reprint from a register row — the script is the only way to reach
 * the print sheet at all, because nothing on the opening page can drive a
 * window it has handed over. Handed to `printHtml` or to `downloadPdf` it is
 * the opposite: the frame is already being printed by the page that made it,
 * and the renderer strips the script anyway, since a document that raised a
 * print sheet while being laid out server-side would hang on it.
 */
export function documentSheet(
  bodies: string[],
  pageSize: PageSize,
  title: string,
  { autoPrint = true }: { autoPrint?: boolean } = {},
): PrintableSheet {
  const sheet = pageSheet(pageSize);

  return {
    title,
    html: [
      '<!doctype html><html><head><meta charset="utf-8">',
      `<title>${escapeHtml(title)}</title>`,
      `<style>@page { size: ${sheet.width} ${sheet.minHeight}; margin: 12mm; }`,
      ' * { box-sizing: border-box; }',
      ' body { margin: 0; font: 12px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111; }',
      ' .letter { break-after: page; page-break-after: always; }',
      ' .letter:last-child { break-after: auto; page-break-after: auto; }</style>',
      '</head><body>',
      ...bodies.map((body) => `<section class="letter">${body}</section>`),
      autoPrint ? '<script>window.addEventListener("load",function(){window.print();});</script>' : '',
      '</body></html>',
    ].join('\n'),
  };
}

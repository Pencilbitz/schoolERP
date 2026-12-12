/**
 * A file name a school can find again.
 *
 * Spaces and punctuation out, the words kept: `Transfer Certificate TC-14 —
 * Aarav Sharma` becomes `Transfer-Certificate-TC-14-Aarav-Sharma.pdf`, which
 * sorts sensibly in a folder of thirty of them and survives being emailed
 * through a system that dislikes spaces.
 *
 * ── Why this is its own module ─────────────────────────────────────────────
 * It used to live in `print-frame.ts` beside the buttons that use it, which is
 * where it reads best — but that module imports `sonner` to report a failed
 * download, and `sonner` is a browser thing. A route handler that names its own
 * file (the portal's PDF does, because no browser is involved in choosing the
 * name) would have pulled a toast library into the server bundle to get at
 * fourteen lines of string handling.
 *
 * Nothing here touches the DOM, so both sides may have it. `print-frame`
 * re-exports it, so every existing caller reads the same as before.
 */
export function documentFileName(title: string, extension = 'pdf'): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 80);

  return `${slug || 'document'}.${extension}`;
}

/**
 * Which kinds of file a `file` question takes.
 *
 * A PLAIN module — no `'use client'`, no `server-only` — because the builder,
 * the filler and the upload action all read it.
 *
 * ── Stored as extensions, not as group names ───────────────────────────────
 * `settings.accept` holds the extensions themselves (`['.pdf', '.docx']`), so
 * the filler can hand them straight to `<input accept>` and the app straight to
 * its picker. The groups below are only how the builder offers them. An EMPTY
 * list means any file at all, which is also what every question written before
 * this existed has, so nothing already sent out narrows.
 *
 * The app keeps the same groups in `desk_data.dart` (`formFileTypeGroups`).
 * Change one, change both.
 */

export interface FileTypeGroup {
  key: string;
  label: string;
  extensions: readonly string[];
}

export const FILE_TYPE_GROUPS: readonly FileTypeGroup[] = [
  { key: 'pdf', label: 'PDF', extensions: ['.pdf'] },
  {
    key: 'image',
    label: 'Photos',
    extensions: ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.gif'],
  },
  { key: 'word', label: 'Word', extensions: ['.doc', '.docx', '.odt', '.rtf'] },
  { key: 'excel', label: 'Excel', extensions: ['.xls', '.xlsx', '.ods', '.csv'] },
  { key: 'powerpoint', label: 'PowerPoint', extensions: ['.ppt', '.pptx', '.odp'] },
  { key: 'text', label: 'Text', extensions: ['.txt'] },
];

/** The extensions for the chosen groups, in a stable order. */
export function acceptForGroups(keys: readonly string[]): string[] {
  return FILE_TYPE_GROUPS.filter((group) => keys.includes(group.key)).flatMap((group) => [
    ...group.extensions,
  ]);
}

/** The groups a stored `accept` list covers: any group with one of its extensions in it. */
export function groupsForAccept(accept: readonly string[] | null | undefined): string[] {
  const held = new Set((accept ?? []).map((ext) => ext.toLowerCase()));
  return FILE_TYPE_GROUPS.filter((group) => group.extensions.some((ext) => held.has(ext))).map(
    (group) => group.key,
  );
}

/** Whether a file of this name may be attached. An empty `accept` takes anything. */
export function acceptsFileName(
  accept: readonly string[] | null | undefined,
  fileName: string,
): boolean {
  if (!accept || accept.length === 0) return true;
  const dot = fileName.lastIndexOf('.');
  if (dot < 0) return false;
  const ext = fileName.slice(dot).toLowerCase();
  return accept.some((allowed) => allowed.toLowerCase() === ext);
}

/** "PDF, Word or Photos", or "Any file", for the line under a question. */
export function describeAccept(accept: readonly string[] | null | undefined): string {
  const labels = FILE_TYPE_GROUPS.filter((group) => groupsForAccept(accept).includes(group.key)).map(
    (group) => group.label,
  );
  if (labels.length === 0) return 'Any file';
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`;
}

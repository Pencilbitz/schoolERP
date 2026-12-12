/**
 * What a photograph's filename says about whose face is in it.
 *
 * ── The convention ──────────────────────────────────────────────────────────
 * The file is named after the number the school already files that person
 * under, and — for a child — a suffix says which of the three faces it is:
 *
 *   ADM1041.jpg      the student
 *   ADM1041_f.jpg    the father
 *   ADM1041_m.jpg    the mother
 *   EMP014.jpg       the member of staff
 *
 * This is not a convention this product invented; it is what studios already
 * deliver, because the admission or employee number is the only thing a
 * photographer is given that is unique and printable on a slate. The separator
 * varies with whoever typed it — underscore, hyphen, space, a second dot — so
 * all four are accepted, and so is the bare `ADM1041f.jpg` a batch renamer
 * produces.
 *
 * ── Why staff filenames are read whole ──────────────────────────────────────
 * A staff photograph has no second face to distinguish, so there is no suffix
 * to look for — and looking anyway would be actively wrong: `EMP014F.jpg` is
 * an employee number in every school that letters its grades, and reading the
 * F off it would file the photograph under an employee who does not exist.
 * The subject decides whether a suffix is even possible.
 *
 * ── Why the bare suffix is resolved against the roll and not by rule ────────
 * `2024F.jpg` is ambiguous and no amount of regex settles it: it is either the
 * father of 2024 or the student 2024F, and both are real admission numbers in
 * schools that letter their streams. So this function does not decide. It
 * returns every reading the name has, most specific first, and the caller —
 * which has the roll — keeps the one that names a person who exists. A name
 * that matches under two readings at once is reported to the screen rather
 * than guessed at, because a father's face on a child's record is not a
 * mistake anybody catches by looking at a list.
 */

/** Which register the filename's number is looked up in. */
export type PhotoSubject = 'student' | 'staff';

export type PhotoTarget = 'student' | 'father' | 'mother' | 'staff';

export const TARGET_LABELS: Record<PhotoTarget, string> = {
  student: 'Student',
  father: 'Father',
  mother: 'Mother',
  staff: 'Staff',
};

/** The column each target writes. Kept here so the server and screen agree. */
export const TARGET_COLUMNS: Record<
  PhotoTarget,
  'photo_url' | 'father_photo_url' | 'mother_photo_url'
> = {
  student: 'photo_url',
  father: 'father_photo_url',
  mother: 'mother_photo_url',
  // A member of staff has one face and one column, the same one a child's own
  // photograph uses on their own table.
  staff: 'photo_url',
};

/** What each subject calls the number the file is named after. */
export const SUBJECT_KEY_LABELS: Record<PhotoSubject, string> = {
  student: 'admission number',
  staff: 'employee number',
};

export interface PhotoNameReading {
  /** The number this reading claims, as written in the filename. */
  key: string;
  target: PhotoTarget;
}

/** Extensions a browser can decode. HEIC is not one of them outside Safari. */
export const ACCEPTED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'] as const;

/**
 * Every way the name can be read, most specific first.
 *
 * Empty when the file is not an image, or when there is nothing left of the
 * name once the suffix is taken off.
 */
export function readPhotoName(fileName: string, subject: PhotoSubject): PhotoNameReading[] {
  const stem = stemOf(fileName);
  if (!stem) return [];

  if (subject === 'staff') return [{ key: stem, target: 'staff' }];

  // Separated suffix first: `ADM1041_f` can only be a father, and must not be
  // read as a student whose number ends in an underscore and an f.
  const separated = stem.match(/^(.+?)[\s._-]+([fmFM])$/);
  if (separated) return [{ key: separated[1].trim(), target: parent(separated[2]) }];

  const readings: PhotoNameReading[] = [{ key: stem, target: 'student' }];

  const bare = stem.match(/^(.+?)([fmFM])$/);
  if (bare) readings.push({ key: bare[1].trim(), target: parent(bare[2]) });

  return readings;
}

/**
 * The comparison key for an admission or employee number.
 *
 * Case and inner spacing only. Nothing else is normalised — stripping the
 * punctuation out of `2024/A/17` would collapse it onto `2024A17`, and a
 * school that files two children under those two numbers would have one
 * child's photograph land on the other.
 */
export function foldKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** The filename with its folders, extension and copy-marker stripped off. */
function stemOf(fileName: string): string | null {
  const base = baseName(fileName);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;

  const extension = base.slice(dot + 1).toLowerCase();
  if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(extension)) return null;

  // Windows and macOS both append " (1)" and " copy" to a second download of
  // the same file, and a photographer's folder is full of them. Stripped here
  // rather than left to fail as unmatched, which is what a school sees today.
  const stem = base
    .slice(0, dot)
    .trim()
    .replace(/\s*\((\d+)\)$/, '')
    .replace(/\s+copy$/i, '')
    .trim();

  return stem || null;
}

function parent(letter: string): PhotoTarget {
  return letter.toLowerCase() === 'f' ? 'father' : 'mother';
}

function baseName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
}

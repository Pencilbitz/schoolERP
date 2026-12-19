/**
 * The classes a picker offers, each one once.
 *
 * `classes` holds one row per class per academic year, so a picker fed the
 * whole table offers "Nursery" twice from a school's second year on, with
 * nothing to tell the two apart and only one of them holding this year's
 * children.
 *
 * Pass `keep` for ids already chosen or saved. Those stay on offer even from
 * another year, named with it — "Nursery (2027-2028)" — so a form never hides
 * a class it is about to save back.
 */
export interface ClassYearRow {
  id: string;
  name: string;
  academic_session_id: string;
}

export interface ClassChoice {
  id: string;
  name: string;
}

export function classChoices(
  rows: readonly ClassYearRow[],
  {
    yearId,
    years,
    keep = [],
  }: {
    /** The year on screen. Null means every year, and every class names its own. */
    yearId: string | null;
    years: readonly { id: string; name: string }[];
    keep?: readonly (string | null | undefined)[];
  },
): ClassChoice[] {
  const yearName = new Map(years.map((year) => [year.id, year.name]));

  return rows
    .filter((row) => !yearId || row.academic_session_id === yearId || keep.includes(row.id))
    .map((row) => {
      const year = row.academic_session_id === yearId ? null : yearName.get(row.academic_session_id);
      return { id: row.id, name: year ? `${row.name} (${year})` : row.name };
    });
}

/** Each class name once, for a picker that chooses by name across years. */
export function classNamesOnce(rows: readonly { name: string }[]): string[] {
  return [...new Set(rows.map((row) => row.name))];
}

import { redirect } from 'next/navigation';

/**
 * The exam-first remarks door, collapsed into the class-first one.
 *
 * ── Why there is no second page any more ──────────────────────────────────
 * There were two, and they drew the same board from the same loader. The
 * argument for keeping both was that each "keeps what genuinely differs —
 * their title, their breadcrumbs, and which of the questions was already
 * answered before you arrived". The first two are decoration. The third is
 * real, and a query parameter carries it.
 *
 * What the split actually cost: every improvement had to be made twice and
 * was not. Measured across one week, the page this replaces was missing the
 * phrase bank, its picker, the add control, the unsaved-work guard, the
 * save-all button, the scoped class list and the read-only state for a locked
 * assessment — all of which had shipped on the other door. A teacher
 * following a link from an assessment got a board a week behind the one a
 * teacher reached from the menu, with no sign that it was.
 *
 * Worse than behind: it rendered forty live boxes on a locked or published
 * assessment, over writes 0570's trigger refuses. Two implementations of one
 * screen is a promise to keep them level that nobody can keep.
 *
 * So the assessment is an ANSWER now, not an address. Everything else on the
 * URL travels with it, so a link somebody sent to a colleague — section,
 * voice, subject — still lands where it meant to.
 */
export default async function ExamRemarksRedirect({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const query = await searchParams;

  const carried = new URLSearchParams({ exam: id });
  for (const [key, value] of Object.entries(query)) {
    /* `exam` is the one this page supplies; anything else the old URL knew —
       class, section, type, subject — is the reader's own place in the roll. */
    if (key === 'exam') continue;
    const single = Array.isArray(value) ? value[0] : value;
    if (single) carried.set(key, single);
  }

  redirect(`/exams/remarks?${carried.toString()}`);
}

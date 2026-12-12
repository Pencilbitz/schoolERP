/*
 * 0366 — the design that PRINTS and the design being WORKED ON are two things.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `document_templates.html` was both at once. Every print path reads it, and
 * the designer's Save wrote straight into it — so a half-finished edit to a
 * transfer certificate was live on the next reprint, and there was no moment at
 * which a school said "this design is ready".
 *
 * That matters most where the paper is signed. `pdf.ts` states the register's
 * promise as "a reprint is the SAME certificate", and until now it could not
 * be: a TC reprinted after somebody adjusted the letterhead was a different
 * document from the one in the parent's hand, with the same number on it.
 *
 * ── The split ───────────────────────────────────────────────────────────────
 *   html        — the PUBLISHED design. What every print path already reads,
 *                 unchanged, so not one of the fifteen print paths moves.
 *   draft_html  — the working copy. NULL means there is nothing unpublished.
 *
 * Publishing snapshots the outgoing `html` into `document_template_versions`
 * with the next version number, copies the draft over it, and clears the draft.
 * A published design is therefore never edited in place: it is replaced, and
 * the one it replaced is kept.
 *
 * ── Why no `status` column ──────────────────────────────────────────────────
 * There is already `is_active`, read in four places to decide whether a design
 * may be printed. A second lifecycle column would be a second source of truth
 * for the same question, and the two would disagree the first time one of them
 * was written without the other. The three states the brief asks for are read
 * off what is already here:
 *
 *   Live                 is_active, and draft_html is null
 *   Live, edits pending  is_active, and draft_html is not null
 *   Archived             not is_active
 *
 * ── `version_no` ────────────────────────────────────────────────────────────
 * The history dialog could only ever say "3 September, 14:22". A school talks
 * about version 3. Numbered per template, from 1, in the order they were
 * created — backfilled below so existing history is numbered too rather than
 * starting at 1 again for templates that already have twenty snapshots.
 */

alter table public.document_templates
  add column if not exists draft_html      text,
  add column if not exists draft_page_size text;

comment on column public.document_templates.html is
  'The PUBLISHED design — what every print path renders. Never edited in place.';
comment on column public.document_templates.draft_html is
  'Unpublished working copy. NULL means the published design is the current one.';

alter table public.document_template_versions
  add column if not exists version_no int;

comment on column public.document_template_versions.version_no is
  'Per-template, from 1, in creation order. What a school calls "version 3".';

/*
 * Number the history that already exists.
 *
 * `created_at, id` rather than `created_at` alone: two snapshots taken in the
 * same transaction share a timestamp, and an unstable sort would give the same
 * row a different number every time this ran.
 */
with numbered as (
  select id,
         row_number() over (partition by template_id order by created_at, id) as n
  from public.document_template_versions
)
update public.document_template_versions as v
set version_no = numbered.n
from numbered
where numbered.id = v.id
  and v.version_no is null;

/*
 * UNIQUE, not just an index. The next number is read and then written, and two
 * clerks publishing the same design in the same second would otherwise both
 * read 4 and both write 4 — two rows claiming to be version 4, and a history a
 * school cannot reason about. The second publish fails instead, and is retried.
 *
 * Multiple NULLs are permitted by a unique index, which is what a snapshot
 * predating the backfill would carry.
 */
create unique index if not exists document_template_versions_template_no_idx
  on public.document_template_versions (template_id, version_no);

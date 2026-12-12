/*
 * The last three school_id columns nobody indexed.
 *
 * ── How they were found ────────────────────────────────────────────────────
 * Not by reading the code. By asking the catalogue which tables carry a
 * school_id that is not the LEADING column of any index:
 *
 *   select c.relname
 *   from pg_class c
 *   join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
 *   join pg_attribute a on a.attrelid = c.oid and a.attname = 'school_id'
 *                      and a.attnum > 0 and not a.attisdropped
 *   where c.relkind = 'r'
 *     and not exists (
 *       select 1 from pg_index i
 *       where i.indrelid = c.oid and i.indkey[0] = a.attnum
 *     );
 *
 * Leading column, not "mentioned anywhere": staff_settlements already has
 * `(id, school_id)` as a unique constraint, and that index cannot answer
 * "which rows belong to this school" — school_id is the second key, so a
 * lookup by school alone has no usable bound and falls back to a scan.
 *
 * On 2026-09-17 that query returned exactly three rows, and this migration is
 * those three. The scale plan named two (session_identity,
 * chat_scheduled_messages); staff_settlements is the one it missed.
 *
 * ── Why it matters, given all three tables are nearly empty ────────────────
 * 411 rows, 0 rows and 0 rows today. None of these indexes will make a page
 * measurably faster this afternoon. They are here for two things that arrive
 * with the 500th school:
 *
 *   1. DELETING A SCHOOL. Every one of these columns is a foreign key with
 *      `on delete cascade`. Postgres has to find the referencing rows, and
 *      without an index on the referencing side it reads the whole table —
 *      once per school removed. `purge_school()` already walks dozens of
 *      tables; these three were the ones it had to scan.
 *
 *   2. THE PER-SCHOOL JOB RUNNER. Every background job in this system is
 *      about to become "one job per school, filtered by school_id" — the
 *      scale plan's third non-negotiable. A filter with no index is a
 *      sequential scan repeated 500 times an hour.
 *
 *   staff_settlements has a third, immediate reason: its RLS SELECT policy is
 *   `school_id = current_school_id()`, so the settlement list reads it on
 *   every page load. That one is a live seq scan the moment the table has
 *   rows in it.
 *
 * ── Why CONCURRENTLY ───────────────────────────────────────────────────────
 * A plain CREATE INDEX takes a lock that blocks writes for its duration. On an
 * empty table that is microseconds and nobody would notice — but this file is
 * meant to be safe to apply to a live database at any table size, and the
 * habit is the point. CONCURRENTLY cannot run inside a transaction block, so
 * this file must be applied with `psql -f` in autocommit and must NOT be
 * wrapped in begin/commit. IF NOT EXISTS keeps a re-run from failing, and
 * matters more here than usual: a CONCURRENTLY build that is interrupted
 * leaves an INVALID index behind that a re-run would otherwise collide with.
 * (If one ever does: `select indexrelid::regclass from pg_index where not
 * indisvalid;` then drop it and re-run.)
 */

create index concurrently if not exists session_identity_school_idx
  on public.session_identity (school_id);

create index concurrently if not exists idx_chat_scheduled_school
  on public.chat_scheduled_messages (school_id);

create index concurrently if not exists idx_staff_settlements_school
  on public.staff_settlements (school_id);

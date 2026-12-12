/*
 * 0374 — the storage policies the move to Mumbai left behind.
 *
 * ── What is wrong ───────────────────────────────────────────────────────────
 * On 2026-09-08 the project moved from ap-southeast-2 to ap-south-1 by
 * dump and restore. A dump of `--schema=public --schema=iam` carries the
 * BUCKETS, because `storage.buckets` is a table and its rows came across — all
 * seventeen of them are present. It does not carry the POLICIES, because those
 * live on `storage.objects`, in the `storage` schema, which was never dumped.
 *
 * So on the live database `storage.objects` carries exactly three policies:
 *
 *     exam_result_cards_select | exam_result_cards_insert | exam_result_cards_delete
 *
 * — the ones 0339 created AFTER the move. Every other bucket has none, and RLS
 * on `storage.objects` is on by default, so every client-side upload in the
 * product is refused with "new row violates row-level security policy". That is
 * a sentence about a row, on an action that never reached a row anybody can
 * name, which is why it went unnoticed for three days: the buckets exist, the
 * files list, the public URLs resolve, and only WRITING fails.
 *
 * ── Why this file restores one bucket and not seventeen ────────────────────
 * `student-docs` is what the report card's picture commentary needs (0367's
 * `image` fields), and it is also where a child's photograph and a member of
 * staff's go. It is the one this change actually requires, and its block below
 * is a verbatim copy of 0102's — not a re-derivation, so it cannot drift from
 * what that migration says the bucket's rules are.
 *
 * The other buckets need the same treatment and it is deliberately not done
 * here: chat, library, admission, transport, parent forms and the bulk-upload
 * runs each declare their own rules across twenty migrations, and a single file
 * re-deriving thirty-odd policies from memory is how one of them comes back
 * subtly wider than it was. Re-run those migrations' policy blocks against the
 * live database, one file at a time, and check `pg_policies` after each.
 *
 * ── Why it is safe to run twice ────────────────────────────────────────────
 * Every statement drops first. Running it on a database that already has these
 * policies replaces them with themselves.
 */

do $$
begin
  execute 'drop policy if exists student_docs_read on storage.objects';
  execute 'create policy student_docs_read on storage.objects
             for select using (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_insert on storage.objects';
  execute 'create policy student_docs_insert on storage.objects
             for insert to authenticated with check (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_update on storage.objects';
  execute 'create policy student_docs_update on storage.objects
             for update to authenticated using (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_delete on storage.objects';
  execute 'create policy student_docs_delete on storage.objects
             for delete to authenticated using (bucket_id = ''student-docs'')';
end $$;

/* ── Verification ──────────────────────────────────────────────────────────
 *
 * Four policies, and the insert one reachable by a signed-in member of staff —
 * which is the half that was missing and the half a school actually notices.
 */
do $$
declare
  v_count int;
  v_insert_roles text;
begin
  select count(*) into v_count
    from pg_policies
   where schemaname = 'storage'
     and tablename = 'objects'
     and policyname like 'student_docs_%';

  if v_count <> 4 then
    raise exception '0374: expected 4 student-docs policies, found %', v_count;
  end if;

  select roles::text into v_insert_roles
    from pg_policies
   where schemaname = 'storage'
     and tablename = 'objects'
     and policyname = 'student_docs_insert';

  if v_insert_roles not like '%authenticated%' then
    raise exception '0374: student_docs_insert is not granted to authenticated (%)', v_insert_roles;
  end if;
end $$;

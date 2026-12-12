-- =============================================================================
-- 0394 — Children's documents come out of public storage
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- Five buckets were marked `public`. In Supabase that does not mean "readable
-- by anyone signed in" — it means the object is served from
-- `/storage/v1/object/public/<bucket>/<path>` to **anyone at all**, with no
-- session, no API key and no policy evaluation. The policies written for these
-- buckets are simply not consulted on that path.
--
-- What sits in them:
--
--   student-docs            birth certificates, Aadhaar, TCs, photographs of children
--   staff-docs              staff identity and employment documents
--   admission-docs          documents uploaded by applicant families
--   discipline-attachments  evidence attached to disciplinary incidents
--   visitor-photos          photographs taken at the gate
--
-- Demonstrated during testing with a probe file uploaded for the purpose and
-- removed immediately — no real document was read. A plain `fetch` of the
-- public URL, carrying nothing, answered 200 with the file's contents.
--
-- The only thing protecting them was that filenames carry a timestamp and a
-- random suffix. That is obscurity, not access control: a URL that leaks
-- through a browser history, a shared link, a referrer header or a screenshot
-- works for anybody, for ever, long after the child has left the school.
--
-- ── The second hole, underneath the first ──────────────────────────────────
-- The policies themselves were `bucket_id = 'student-docs'` and nothing else.
-- So even once the bucket is private, ANY authenticated user of ANY school
-- could read EVERY school's documents. Making the buckets private without
-- fixing this would have closed the front door and left the side door open.
--
-- Every one of these buckets already writes `<school_id>/…` as the first path
-- segment, so the tenancy check is available and simply was never made.
--
-- ── What changes ───────────────────────────────────────────────────────────
--   1. The five buckets become private.
--   2. Their policies are replaced with school-scoped ones.
--   3. The application stops persisting public URLs and stores the PATH,
--      signing it when a page or a PDF needs it. That half is in the code.
--
-- Signed URLs rather than an authenticating proxy, deliberately: the PDF
-- renderer calls `page.setContent()` with no cookies, so every `<img>` in a
-- report card or an identity card is fetched anonymously. A signed URL carries
-- its own authority in the query string and works there; a proxy that demanded
-- a session would render every card with broken photographs.
-- =============================================================================

-- ── 1. Private ──────────────────────────────────────────────────────────────

update storage.buckets
   set public = false
 where id in ('student-docs', 'staff-docs', 'admission-docs',
              'discipline-attachments', 'visitor-photos');


-- ── 2. Policies that know which school is asking ────────────────────────────

/**
 * The school that owns an object, read from the first path segment.
 *
 * Every writer in the application already lays these buckets out as
 * `<school_id>/…`. Returns null for a path that does not start with a uuid,
 * which no policy below treats as a match — an object written outside that
 * convention is readable by nobody rather than by everybody.
 */
create or replace function public.storage_object_school(p_name text)
returns uuid
language sql
immutable
security definer
set search_path to ''
as $$
  select case
           when split_part(p_name, '/', 1) ~
                '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
           then split_part(p_name, '/', 1)::uuid
           else null
         end
$$;

comment on function public.storage_object_school(text) is
  'The owning school of a stored object, from the `<school_id>/…` prefix every '
  'document bucket is written with. See 0394.';

do $$
declare
  b text;
begin
  foreach b in array array['student-docs', 'staff-docs', 'admission-docs',
                           'discipline-attachments', 'visitor-photos']
  loop
    -- Old, wide-open policies. Named per bucket by the migrations that made
    -- them; dropped by pattern so none is left behind to grant what the new
    -- ones refuse.
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_read');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_insert');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_update');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_delete');
    execute format('drop policy if exists %I on storage.objects', b || '_read');
    execute format('drop policy if exists %I on storage.objects', b || '_insert');
    execute format('drop policy if exists %I on storage.objects', b || '_update');
    execute format('drop policy if exists %I on storage.objects', b || '_delete');

    execute format($p$
      create policy %I on storage.objects for select to authenticated
        using (bucket_id = %L
               and public.storage_object_school(name) = (select public.current_school_id()))
    $p$, 'sch_' || replace(b, '-', '_') || '_read', b);

    execute format($p$
      create policy %I on storage.objects for insert to authenticated
        with check (bucket_id = %L
                    and public.storage_object_school(name) = (select public.current_school_id()))
    $p$, 'sch_' || replace(b, '-', '_') || '_insert', b);

    execute format($p$
      create policy %I on storage.objects for update to authenticated
        using (bucket_id = %L
               and public.storage_object_school(name) = (select public.current_school_id()))
        with check (bucket_id = %L
                    and public.storage_object_school(name) = (select public.current_school_id()))
    $p$, 'sch_' || replace(b, '-', '_') || '_update', b, b);

    execute format($p$
      create policy %I on storage.objects for delete to authenticated
        using (bucket_id = %L
               and public.storage_object_school(name) = (select public.current_school_id()))
    $p$, 'sch_' || replace(b, '-', '_') || '_delete', b);
  end loop;
end $$;


-- ── Self-check ──────────────────────────────────────────────────────────────

do $$
declare
  v_public int;
  v_unscoped int;
begin
  select count(*) into v_public
    from storage.buckets
   where id in ('student-docs','staff-docs','admission-docs',
                'discipline-attachments','visitor-photos')
     and public;

  if v_public > 0 then
    raise exception '0394 FAILED: % document bucket(s) are still public', v_public;
  end if;

  -- Any surviving policy on these buckets that does not consult the school.
  select count(*) into v_unscoped
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects'
     and (coalesce(qual,'') || coalesce(with_check,'')) ~ '(student-docs|staff-docs|admission-docs|discipline-attachments|visitor-photos)'
     and (coalesce(qual,'') || coalesce(with_check,'')) !~ 'storage_object_school';

  if v_unscoped > 0 then
    raise exception '0394 FAILED: % policy(ies) on the document buckets do not check the school', v_unscoped;
  end if;

  raise notice '0394: five document buckets are private and school-scoped';
end $$;

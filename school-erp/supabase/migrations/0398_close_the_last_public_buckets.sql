-- =============================================================================
-- 0398 — The last two public buckets
--
-- ── What is left ───────────────────────────────────────────────────────────
-- 0394 made the five document buckets private and school-scoped; 0395 restored
-- the policies the project move lost; 0396 gave every upload bucket a type and
-- size limit. Two buckets were left alone at each step, and they are the two
-- still readable by anybody at all:
--
--   inventory-images      public, no policy, 0 objects
--   supplier-attachments  public, no policy, 0 objects
--
-- Both are unbuilt features rather than defects. `inventory_items` holds no
-- rows, `inventory_supplier_attachments` holds none, and the one uploader —
-- `uploadInventoryImage` — has no caller anywhere in the application.
--
-- ── Why close them now, then ───────────────────────────────────────────────
-- Because closing them is free exactly once: while they are empty. A public
-- bucket with no policies is not a problem today and becomes one silently on
-- the day somebody finishes the feature and the first photograph lands in
-- world-readable storage. The cost of doing this later is a migration plus
-- every reader rewritten — which is what 0394 was, and it was not free.
--
-- The feature is left buildable rather than blocked: the policies below are the
-- same school-scoped shape as every other bucket, so whoever finishes inventory
-- gets a working upload that is already correct. `uploadInventoryImage` has been
-- corrected to write `<school_id>/…` and to return the path rather than a public
-- URL, which is what these policies read.
-- =============================================================================

update storage.buckets
   set public             = false,
       allowed_mime_types = array['image/png','image/jpeg','image/jpg','image/webp'],
       file_size_limit    = 10 * 1024 * 1024
 where id = 'inventory-images';

update storage.buckets
   set public             = false,
       allowed_mime_types = array['application/pdf','image/png','image/jpeg','image/jpg','image/webp',
                                  'application/msword',
                                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                                  'application/vnd.ms-excel',
                                  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
       file_size_limit    = 10 * 1024 * 1024
 where id = 'supplier-attachments';


-- ── School-scoped policies, the same shape as everything else ───────────────

do $$
declare
  b text;
begin
  foreach b in array array['inventory-images', 'supplier-attachments']
  loop
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_read');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_insert');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_update');
    execute format('drop policy if exists %I on storage.objects', replace(b, '-', '_') || '_delete');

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
  v_public   int;
  v_unbounded text;
  v_unpoliced text;
begin
  -- `logos` is the one bucket that stays public, and deliberately: a school's
  -- crest is drawn on the login page before anybody has signed in.
  select count(*) into v_public from storage.buckets where public and id <> 'logos';
  if v_public > 0 then
    raise exception '0398 FAILED: % bucket(s) other than logos are still public', v_public;
  end if;

  select string_agg(id, ', ' order by id) into v_unbounded
    from storage.buckets where allowed_mime_types is null or file_size_limit is null;
  if v_unbounded is not null then
    raise exception '0398 FAILED: bucket(s) with no type or size limit: %', v_unbounded;
  end if;

  select string_agg(b.id, ', ' order by b.id) into v_unpoliced
    from storage.buckets b
   where not exists (
     select 1 from pg_policies p
      where p.schemaname = 'storage' and p.tablename = 'objects'
        and p.cmd = 'INSERT'
        and coalesce(p.with_check, '') like '%' || b.id || '%'
   );
  if v_unpoliced is not null then
    raise exception '0398 FAILED: bucket(s) with no INSERT policy: %', v_unpoliced;
  end if;

  raise notice '0398: every bucket is private except logos, bounded, and school-scoped';
end $$;

notify pgrst, 'reload schema';

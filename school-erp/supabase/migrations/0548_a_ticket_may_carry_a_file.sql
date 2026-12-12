-- =============================================================================
-- 0548 — a ticket may carry a file
--
-- A photograph of the broken window, the challan that was paid twice, the
-- screenshot of the error. `ticket_attachments` (0547) holds the row; this holds
-- the bytes.
--
-- ── Private, and scoped by the PATH ────────────────────────────────────────
-- `discipline-attachments` is the bucket this most resembles and it is the
-- wrong model: it is `public = true` with a `for select using (bucket_id = …)`
-- policy, which means every object in it is readable by anybody holding the anon
-- key. A help desk carries fee disputes, HR complaints and a parent's account of
-- something that happened to their child, so this one follows the newer idiom
-- (0308, 0339): private bucket, and a policy that re-derives the tenant from the
-- session rather than trusting the folder the browser sent.
--
-- ── The layout, and why the third segment matters ──────────────────────────
--     <school_id>/<ticket_id>/f/<random>-<filename>          visible to the ticket
--     <school_id>/<ticket_id>/internal/<random>-<filename>   agents only
--
-- The row-level policy on `ticket_attachments` already hides a note's file from
-- the person who raised the ticket. That protects the ROW; without the third
-- segment it would not protect the OBJECT, and "they would have to guess the
-- path" is not an access rule. A separate folder makes the same guarantee
-- something storage itself enforces.
--
-- ── Why the casts are wrapped in CASE ──────────────────────────────────────
-- `(storage.foldername(name))[2]::uuid` raises on anything that is not a uuid,
-- and a raise inside a policy is a 500 rather than a denial. `and` does not
-- promise left-to-right evaluation; `case` does. So the regex guard and the cast
-- sit in one CASE expression, and a malformed path is answered false.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'helpdesk-attachments',
  'helpdesk-attachments',
  false,
  10485760, -- 10 MB. The same ceiling the document uploaders use.
  array[
    'application/pdf',
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
    -- Half the parents in this country are on an iPhone, and a photograph of a
    -- challan taken on one is a HEIC. Refusing it produces a phone call to the
    -- office, not a JPEG.
    'image/heic',
    'text/plain', 'text/csv',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;


-- A uuid, as a folder segment. Written once because four policies below check it.
create or replace function public.helpdesk_path_ticket(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case
    when (storage.foldername(p_name))[2] ~
         '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then ((storage.foldername(p_name))[2])::uuid
    else null
  end;
$$;

revoke all on function public.helpdesk_path_ticket(text) from public, anon;
grant execute on function public.helpdesk_path_ticket(text) to authenticated;


drop policy if exists helpdesk_attachments_select on storage.objects;
create policy helpdesk_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'helpdesk-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.helpdesk_path_ticket(objects.name) is null then false
        when (storage.foldername(objects.name))[3] = 'internal'
          then public.can_respond_ticket(public.helpdesk_path_ticket(objects.name))
               or public.can_manage_ticket(public.helpdesk_path_ticket(objects.name))
        else public.can_see_ticket(public.helpdesk_path_ticket(objects.name))
      end
    )
  );

-- Uploading needs the same standing as writing the row: an agent on the ticket,
-- or the person who raised it. A family may attach to their own ticket and to
-- nothing else, and never into the internal folder.
drop policy if exists helpdesk_attachments_insert on storage.objects;
create policy helpdesk_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'helpdesk-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.helpdesk_path_ticket(objects.name) is null then false
        when (storage.foldername(objects.name))[3] = 'internal'
          then public.can_respond_ticket(public.helpdesk_path_ticket(objects.name))
               or public.can_manage_ticket(public.helpdesk_path_ticket(objects.name))
        else public.can_respond_ticket(public.helpdesk_path_ticket(objects.name))
               or public.ticket_is_mine(public.helpdesk_path_ticket(objects.name))
      end
    )
  );

-- No update policy: a file that has been read is not one either side gets to
-- swap for a different file at the same path. Replacing one means uploading a
-- new object and removing the old row.
drop policy if exists helpdesk_attachments_update on storage.objects;

drop policy if exists helpdesk_attachments_delete on storage.objects;
create policy helpdesk_attachments_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'helpdesk-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.helpdesk_path_ticket(objects.name) is null then false
        else public.can_manage_ticket(public.helpdesk_path_ticket(objects.name))
             or objects.owner_id = (select auth.uid())::text
      end
    )
  );


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
begin
  if not exists (
    select 1 from storage.buckets where id = 'helpdesk-attachments' and not public
  ) then
    raise exception '0548: helpdesk-attachments is missing or is public';
  end if;

  if (select file_size_limit from storage.buckets where id = 'helpdesk-attachments') is null then
    raise exception '0548: helpdesk-attachments has no size ceiling';
  end if;

  if (select allowed_mime_types from storage.buckets where id = 'helpdesk-attachments') is null then
    raise exception '0548: helpdesk-attachments accepts any content type';
  end if;

  v_oid := to_regprocedure('public.helpdesk_path_ticket(text)');
  if v_oid is null then
    raise exception '0548: helpdesk_path_ticket(text) is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0548: anon can execute helpdesk_path_ticket';
  end if;

  -- A malformed path answers null rather than raising, which is what keeps a
  -- bad object name a denial instead of a 500.
  if public.helpdesk_path_ticket('not/a/real/path') is not null then
    raise exception '0548: helpdesk_path_ticket accepted a non-uuid segment';
  end if;


  if (select count(*) from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname like 'helpdesk_attachments%') <> 3 then
    raise exception '0548: expected exactly three helpdesk storage policies';
  end if;

  raise notice '0548: helpdesk-attachments is private and path-scoped.';
end $$;

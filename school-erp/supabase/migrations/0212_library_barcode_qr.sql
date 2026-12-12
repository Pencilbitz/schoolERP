-- =============================================================================
-- 0212 — LIBRARY MANAGEMENT: barcode/QR (increment L7 of the Library delivery
-- plan, docs/architecture/20-library-module.md).
--
-- There is nothing to GENERATE here, unlike inventory's own barcode
-- workbench (the pattern this module's docs cite, §2): `library_book_copies
-- .barcode`/`.accession_number` have been auto-stamped at insert time since
-- L2 (`assign_library_book_copy_defaults()`, 0207) — every copy already has
-- one. `qr_code` is the one column that exists but is genuinely untouched.
--
-- The user confirmed the QR payload: the SAME scan value as the barcode, not
-- a URL — so a QR label is a drop-in alternate for the CODE128 one at
-- Issue/Return's scan box, and it can be filled by the exact same trigger
-- that already stamps `barcode`. No RPC, no manual "generate" step.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Stamp qr_code alongside barcode — full redefinition of 0207's trigger, */
/*    existing body plus one new block.                                     */
/* -------------------------------------------------------------------------- */
create or replace function public.assign_library_book_copy_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.copy_number is null or new.copy_number = 0 then
    select coalesce(max(copy_number), 0) + 1 into new.copy_number
      from public.library_book_copies where book_id = new.book_id;
  end if;
  if new.accession_number is null then
    new.accession_number := public.next_series_no(new.school_id, 'library_accession');
  end if;
  if new.barcode is null then
    new.barcode := public.next_series_no(new.school_id, 'library_barcode');
  end if;
  if new.qr_code is null then
    new.qr_code := new.barcode;
  end if;
  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. Backfill every copy that predates this migration — there is no ongoing */
/*    gap after this: the trigger above closes it for everything from here. */
/* -------------------------------------------------------------------------- */
update public.library_book_copies
   set qr_code = barcode
 where qr_code is null and barcode is not null;

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_library uuid;
  v_bt      uuid;
  v_cat     uuid;
  v_lang    uuid;
  v_book    uuid;
  v_copy    uuid;
  v_row     record;
begin
  insert into public.schools (name, code) values ('zz-probe-0212', 'zzp0212') returning id into v_school;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;

  -- A fresh copy gets qr_code = barcode from the trigger, with no client input.
  insert into public.library_book_copies (school_id, book_id, library_id)
    values (v_school, v_book, v_library) returning id into v_copy;

  select * into v_row from public.library_book_copies where id = v_copy;
  if v_row.qr_code is null or v_row.qr_code <> v_row.barcode then
    raise exception '0212: fresh copy should have qr_code = barcode, got barcode=% qr_code=%',
      v_row.barcode, v_row.qr_code;
  end if;

  -- Simulate a pre-0212 row (barcode set, qr_code still null) and confirm the
  -- backfill statement — run again here exactly as it ran above — catches it.
  update public.library_book_copies set qr_code = null where id = v_copy;
  update public.library_book_copies
     set qr_code = barcode
   where qr_code is null and barcode is not null and id = v_copy;

  select * into v_row from public.library_book_copies where id = v_copy;
  if v_row.qr_code is null or v_row.qr_code <> v_row.barcode then
    raise exception '0212: backfill did not catch a null qr_code on an existing row';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

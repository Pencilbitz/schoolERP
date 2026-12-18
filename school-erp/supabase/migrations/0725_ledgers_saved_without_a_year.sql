-- 0725 — ledgers saved without a year are filed under one.
--
-- 0405 filed fee setup under an academic year, and the ledger list reads only
-- the selected year's rows. But "Add ledger" still went through the generic
-- create, which stamps the school and not the year, so every ledger added
-- since 0405 was written with a null `academic_session_id`. It saved, said so,
-- and was missing from the ledger list and from the fee head's ledger picker.
-- The app now stamps the year on create; this files the rows already written.
--
-- Same rule as 0405's backfill: the school's active year, or its newest if
-- none is active. A school with no years keeps its nulls, which 0405 allows.
-- A row whose name or code is already taken in that year is left where it is
-- rather than failing the migration; the notice names how many.

begin;

with pick as (
  select s.id as school_id,
         coalesce(
           (select a.id from public.academic_sessions a
             where a.school_id = s.id and a.is_active
             order by a.start_date desc nulls last limit 1),
           (select a.id from public.academic_sessions a
             where a.school_id = s.id
             order by a.start_date desc nulls last limit 1)
         ) as session_id
    from public.schools s
)
update public.fee_ledgers l
   set academic_session_id = p.session_id
  from pick p
 where p.school_id = l.school_id
   and l.academic_session_id is null
   and p.session_id is not null
   and not exists (
     select 1 from public.fee_ledgers d
      where d.school_id = l.school_id
        and d.academic_session_id = p.session_id
        and (d.name = l.name or (l.code is not null and d.code = l.code))
   );

do $$
declare
  v_left integer;
begin
  select count(*) into v_left
    from public.fee_ledgers l
   where l.academic_session_id is null
     and exists (select 1 from public.academic_sessions a where a.school_id = l.school_id);

  if v_left > 0 then
    raise notice '0725: % ledgers left unfiled — their name or code is already used in the target year', v_left;
  end if;
end $$;

commit;

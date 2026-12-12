-- `inventory_adjustments` and `inventory_adjustment_items` had one policy,
-- "Enable all for users in same org": FOR ALL, TO public, on nothing but
-- `school_id = current_school_id()`. Any signed-in login of a school, a parent
-- or a student included, could write, change or delete stock adjustments
-- straight through the API, and rewrite the history the stock ledger points at.
--
-- They now follow every other inventory table: one policy per command, for
-- `authenticated` only, reading behind can_access('inventory', false) and
-- writing behind can_access('inventory', true). inventory_submit_adjustment
-- runs as its caller and only inserts, which is what the insert policy allows;
-- the app reads these tables and never updates or deletes them directly.

set local lock_timeout = '5s';

drop policy if exists "Enable all for users in same org" on public.inventory_adjustments;
drop policy if exists "Enable read for users in same org" on public.inventory_adjustments;

create policy inventory_adjustments_select on public.inventory_adjustments
  for select to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', false)));

create policy inventory_adjustments_insert on public.inventory_adjustments
  for insert to authenticated
  with check ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));

create policy inventory_adjustments_update on public.inventory_adjustments
  for update to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)))
  with check ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));

create policy inventory_adjustments_delete on public.inventory_adjustments
  for delete to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));

drop policy if exists "Enable all for users in same org" on public.inventory_adjustment_items;
drop policy if exists "Enable read for users in same org" on public.inventory_adjustment_items;

create policy inventory_adjustment_items_select on public.inventory_adjustment_items
  for select to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', false)));

create policy inventory_adjustment_items_insert on public.inventory_adjustment_items
  for insert to authenticated
  with check ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));

create policy inventory_adjustment_items_update on public.inventory_adjustment_items
  for update to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)))
  with check ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));

create policy inventory_adjustment_items_delete on public.inventory_adjustment_items
  for delete to authenticated
  using ((school_id = (select public.current_school_id())) and (select public.can_access('inventory', true)));


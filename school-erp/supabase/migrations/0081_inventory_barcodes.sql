-- =============================================================================
-- 0081 — INVENTORY MODULE: Generate Barcode.
--
-- Numbered 0081, not 0080: 0080_inventory_adjustments.sql landed concurrently
-- from separate work on the Adjustments module while this migration was being
-- written. No table/RPC names collide between the two.
--
-- Barcode is an ITEM concept here, not a new per-unit identity: 0070 already
-- gave `inventory_items` a `barcode` column, already editable today from Item
-- Master ("Barcode / QR"). There is no serialized-unit table anywhere in this
-- schema (stock is a quantity per item+store — see inventory_item_stores),
-- so this migration does not invent one. It teaches the database three things
-- the app could not previously ask of it: a barcode value is unique, a
-- generated one is safe under concurrency, and a regeneration is recorded
-- rather than silently overwriting history.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Data cleanup, then the constraint that makes uniqueness real.
--
-- `itemSchema.barcode` goes through the shared `optionalText()` helper, which
-- does not collapse '' to null — so a blank barcode very likely sits in this
-- column as an empty string today, not NULL. A bare unique constraint would
-- then reject the SECOND item with no barcode. Postgres treats multiple NULLs
-- as distinct, so normalising first is what makes "many items with no
-- barcode yet" and "no two items share one" both true at once.
-- ---------------------------------------------------------------------------
update public.inventory_items set barcode = null where barcode = '';

alter table public.inventory_items
  drop constraint if exists inventory_items_barcode_unique;
alter table public.inventory_items
  add constraint inventory_items_barcode_unique unique (school_id, barcode);

-- ---------------------------------------------------------------------------
-- 2. inventory_barcode_sequences — the counter behind generated values.
--
-- Same atomic upsert-increment idiom as 0078's next_inventory_transfer_no:
-- the row lock the upsert takes for its duration is what makes two clerks
-- generating at the same moment safe. No year dimension — a barcode is not a
-- period-scoped document.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_barcode_sequences (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  next_number  int  not null default 1 check (next_number >= 1),
  updated_at   timestamptz not null default now(),
  unique (school_id)
);

comment on table public.inventory_barcode_sequences is
  'Per-school counter for generated barcode values. Only touched from inside next_inventory_barcode_value.';

select public.apply_tenant_rls('inventory_barcode_sequences', 'inventory');

create or replace function public.next_inventory_barcode_value(p_school_id uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare
  v_next int;
begin
  insert into public.inventory_barcode_sequences (school_id, next_number)
  values (p_school_id, 2)
  on conflict (school_id)
  do update set next_number = inventory_barcode_sequences.next_number + 1,
                updated_at  = now()
  returning next_number - 1 into v_next;

  return 'BC-' || lpad(v_next::text, 5, '0');
end $$;

revoke all on function public.next_inventory_barcode_value(uuid) from public;
grant execute on function public.next_inventory_barcode_value(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. inventory_barcode_events — append-only, same philosophy as
--    inventory_stock_transactions. `inventory_items.barcode` stays the one
--    place the CURRENT value lives; this is what answers who changed it, when,
--    and what it used to be — a regeneration is a new row here, never an
--    update to an old one.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_barcode_events (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null references public.schools(id) on delete cascade,
  item_id                uuid not null references public.inventory_items(id) on delete cascade,
  barcode_value          text not null,
  previous_barcode_value text,
  barcode_type           text not null default 'CODE128',
  action                 text not null check (action in ('generated', 'regenerated', 'custom')),
  reason                 text,
  created_by             uuid references public.profiles(id) on delete set null,
  created_at             timestamptz not null default now()
);

comment on table public.inventory_barcode_events is
  'Append-only history of every barcode assigned to an item. No update/delete surface in the app.';

create index if not exists idx_inventory_barcode_events_school on public.inventory_barcode_events(school_id);
create index if not exists idx_inventory_barcode_events_item on public.inventory_barcode_events(item_id);
create index if not exists idx_inventory_barcode_events_created_at on public.inventory_barcode_events(created_at);

select public.apply_tenant_rls('inventory_barcode_events', 'inventory');

-- ---------------------------------------------------------------------------
-- 4. inventory_generate_item_barcodes — bulk, atomic-per-item.
--
-- A per-item `begin … exception when others then … end` block is what makes
-- this safe as a batch: PL/pgSQL gives that block an implicit savepoint, so
-- one item failing (a stale id, a freak uniqueness collision) rolls back only
-- that item's own work and is recorded in `failed`, rather than aborting
-- everything already written for the rest of the batch or silently dropping
-- the failure on the floor.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_generate_item_barcodes(
  p_item_ids uuid[],
  p_force    boolean default false
) returns jsonb
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_item_id   uuid;
  v_item      record;
  v_value     text;
  v_generated jsonb := '[]'::jsonb;
  v_skipped   jsonb := '[]'::jsonb;
  v_failed    jsonb := '[]'::jsonb;
begin
  if v_school_id is null then
    raise exception 'No active school in session';
  end if;
  if p_item_ids is null or array_length(p_item_ids, 1) is null then
    raise exception 'Select at least one item';
  end if;

  foreach v_item_id in array p_item_ids
  loop
    begin
      select id, code, name, barcode, is_active into v_item
        from public.inventory_items
       where id = v_item_id and school_id = v_school_id
         for update;

      if v_item.id is null then
        v_failed := v_failed || jsonb_build_object('item_id', v_item_id, 'error', 'Item not found');
      elsif not v_item.is_active then
        v_failed := v_failed || jsonb_build_object('item_id', v_item_id, 'code', v_item.code, 'error', 'Item is inactive');
      elsif v_item.barcode is not null and not p_force then
        v_skipped := v_skipped || jsonb_build_object('item_id', v_item_id, 'code', v_item.code, 'barcode', v_item.barcode);
      else
        v_value := public.next_inventory_barcode_value(v_school_id);

        update public.inventory_items set barcode = v_value where id = v_item_id;

        insert into public.inventory_barcode_events
          (school_id, item_id, barcode_value, previous_barcode_value, action, created_by)
        values
          (v_school_id, v_item_id, v_value, v_item.barcode,
           case when v_item.barcode is null then 'generated' else 'regenerated' end,
           auth.uid());

        v_generated := v_generated || jsonb_build_object('item_id', v_item_id, 'code', v_item.code, 'barcode', v_value);
      end if;
    exception when others then
      v_failed := v_failed || jsonb_build_object('item_id', v_item_id, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('generated', v_generated, 'skipped', v_skipped, 'failed', v_failed);
end $$;

revoke all on function public.inventory_generate_item_barcodes(uuid[], boolean) from public;
grant execute on function public.inventory_generate_item_barcodes(uuid[], boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. inventory_set_item_barcode — Quick/Custom mode's typed-value path.
--    The unique constraint from step 1 is the real duplicate guard; this just
--    turns its 23505 into the same clean message describeError() already
--    gives every other unique-violation in the app.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_set_item_barcode(
  p_item_id uuid,
  p_barcode_value text,
  p_reason text default null
) returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_item record;
begin
  if p_barcode_value is null or btrim(p_barcode_value) = '' then
    raise exception 'Enter a barcode value';
  end if;
  if p_barcode_value !~ '^[A-Za-z0-9-]+$' then
    raise exception 'Barcode value may only contain letters, numbers and hyphens';
  end if;

  select id, code, barcode, is_active into v_item
    from public.inventory_items where id = p_item_id for update;

  if v_item.id is null then
    raise exception 'Item not found';
  end if;
  if not v_item.is_active then
    raise exception 'This item is inactive';
  end if;

  update public.inventory_items set barcode = p_barcode_value where id = p_item_id;

  insert into public.inventory_barcode_events
    (school_id, item_id, barcode_value, previous_barcode_value, action, reason, created_by)
  select school_id, id, p_barcode_value, v_item.barcode, 'custom', p_reason, auth.uid()
    from public.inventory_items where id = p_item_id;
end $$;

revoke all on function public.inventory_set_item_barcode(uuid, text, text) from public;
grant execute on function public.inventory_set_item_barcode(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Self-verification — catalogue only, same reasoning as every prior
-- migration's own do-block: this runs as the migration owner, for whom RLS
-- and auth.uid() are not what a real request sees, so it checks existence
-- rather than asserting behaviour.
-- ---------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(needed.what, ', ')
    into v_missing
    from (values
            ('table inventory_barcode_sequences'),
            ('table inventory_barcode_events'),
            ('function next_inventory_barcode_value'),
            ('function inventory_generate_item_barcodes'),
            ('function inventory_set_item_barcode'),
            ('constraint inventory_items_barcode_unique')
         ) as needed(what)
   where case needed.what
     when 'table inventory_barcode_sequences' then to_regclass('public.inventory_barcode_sequences') is null
     when 'table inventory_barcode_events' then to_regclass('public.inventory_barcode_events') is null
     when 'function next_inventory_barcode_value' then
       to_regprocedure('public.next_inventory_barcode_value(uuid)') is null
     when 'function inventory_generate_item_barcodes' then
       to_regprocedure('public.inventory_generate_item_barcodes(uuid[], boolean)') is null
     when 'function inventory_set_item_barcode' then
       to_regprocedure('public.inventory_set_item_barcode(uuid, text, text)') is null
     when 'constraint inventory_items_barcode_unique' then
       not exists (select 1 from pg_constraint where conname = 'inventory_items_barcode_unique')
   end;

  if v_missing is not null then
    raise exception '0081: not applied: %', v_missing;
  end if;
end $$;

notify pgrst, 'reload schema';

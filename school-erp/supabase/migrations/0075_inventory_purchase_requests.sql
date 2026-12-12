-- =============================================================================
-- 0075 — INVENTORY MODULE: Purchase Request.
--
-- A department asking for items, before there is a vendor or a PO to put them
-- on. Stands alone rather than waiting on Procurement (which does not exist
-- yet): a request is raised, and an approver (anyone with inventory edit —
-- there is no separate "approver" role yet, see the comment on
-- decide_purchase_request in actions.ts) accepts or rejects it. What happens
-- after acceptance is Procurement's job, once it exists.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_purchase_requests
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_purchase_requests (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  code            text not null,
  store_id        uuid not null references public.inventory_stores(id) on delete restrict,
  requested_by    uuid references public.profiles(id) on delete set null,
  notes           text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by      uuid references public.profiles(id) on delete set null,
  decided_at      timestamptz,
  decision_notes  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_purchase_requests is
  'A department''s request for items — a store, a reason, a status. The header; lines are inventory_purchase_request_items.';

create index if not exists idx_inventory_purchase_requests_school
  on public.inventory_purchase_requests(school_id);
create index if not exists idx_inventory_purchase_requests_store
  on public.inventory_purchase_requests(store_id);
create index if not exists idx_inventory_purchase_requests_status
  on public.inventory_purchase_requests(status);

drop trigger if exists trg_inventory_purchase_requests_touch on public.inventory_purchase_requests;
create trigger trg_inventory_purchase_requests_touch before update on public.inventory_purchase_requests
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_purchase_requests', 'inventory');

-- ---------------------------------------------------------------------------
-- 2. inventory_purchase_request_items
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_purchase_request_items (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  request_id   uuid not null references public.inventory_purchase_requests(id) on delete cascade,
  item_id      uuid not null references public.inventory_items(id) on delete restrict,
  quantity     numeric not null check (quantity > 0),
  created_at   timestamptz not null default now()
);

comment on table public.inventory_purchase_request_items is
  'The items and quantities on one purchase request.';

create index if not exists idx_inventory_purchase_request_items_request
  on public.inventory_purchase_request_items(request_id);
create index if not exists idx_inventory_purchase_request_items_item
  on public.inventory_purchase_request_items(item_id);

select public.apply_tenant_rls('inventory_purchase_request_items', 'inventory');

-- ---------------------------------------------------------------------------
-- 3. Purchase request numbering + atomic create.
--
-- Added alongside the real Purchase Request UI. Mirrors
-- inventory_transfer_sequences/inventory_create_item_transfer (0078): one
-- counter row per school per year (incremented by the same atomic
-- insert..on conflict..returning pattern), and one function call inserts the
-- header and every line together rather than the two independent inserts the
-- original createPurchaseRequest action used (which could leave a
-- zero-line header behind if the second insert failed).
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_purchase_request_sequences (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  year_label   text not null,
  next_number  int  not null default 1 check (next_number >= 1),
  updated_at   timestamptz not null default now(),
  unique (school_id, year_label)
);

select public.apply_tenant_rls('inventory_purchase_request_sequences', 'inventory');

create or replace function public.next_inventory_purchase_request_no(p_school_id uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare
  v_year text := to_char(current_date, 'YYYY');
  v_next int;
begin
  insert into public.inventory_purchase_request_sequences (school_id, year_label, next_number)
  values (p_school_id, v_year, 2)
  on conflict (school_id, year_label)
  do update set next_number = inventory_purchase_request_sequences.next_number + 1,
                updated_at  = now()
  returning next_number - 1 into v_next;

  return 'PR-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $$;

revoke all on function public.next_inventory_purchase_request_no(uuid) from public;
grant execute on function public.next_inventory_purchase_request_no(uuid) to authenticated;

create or replace function public.inventory_create_purchase_request(
  p_store_id uuid,
  p_notes    text,
  p_items    jsonb
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_request_id uuid;
  v_code text;
  v_line jsonb;
  v_qty numeric;
begin
  if v_school_id is null then
    raise exception 'No active school in session';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;

  v_code := public.next_inventory_purchase_request_no(v_school_id);

  insert into public.inventory_purchase_requests (school_id, code, store_id, requested_by, notes)
  values (v_school_id, v_code, p_store_id, auth.uid(), p_notes)
  returning id into v_request_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line ->> 'quantity')::numeric;
    if v_qty <= 0 then
      raise exception 'Quantity must be positive';
    end if;

    insert into public.inventory_purchase_request_items (school_id, request_id, item_id, quantity)
    values (v_school_id, v_request_id, (v_line ->> 'item_id')::uuid, v_qty);
  end loop;

  return v_request_id;
end $$;

revoke all on function public.inventory_create_purchase_request(uuid, text, jsonb) from public;
grant execute on function public.inventory_create_purchase_request(uuid, text, jsonb) to authenticated;

notify pgrst, 'reload schema';

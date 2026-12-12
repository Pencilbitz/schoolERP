-- =============================================================================
-- 0078 — INVENTORY MODULE: Item Transfer (multi-item workflow).
--
-- Replaces the single-item, immediate-effect `inventory_transfer_stock` (0074)
-- with a real transfer document: multiple items, a draft → pending → approved
-- → in_transit → completed lifecycle (with cancel/reject side-paths), and
-- stock that only actually moves at Complete — the same discipline 0076 gives
-- Procurement, where a Purchase Order is a promise and only a GRN moves stock.
--
-- No new ledger. `inventory_stock_transactions` / `inventory_current_stock`
-- (0074) are reused exactly as they are: a completed transfer writes the same
-- transfer_out / transfer_in pair the old RPC did, just for every line instead
-- of one, and sharing the transfer's own id space for reference_id.
--
-- No separate "approver" permission. Every transition below is gated purely by
-- the `inventory` edit grant `apply_tenant_rls` already puts on these tables —
-- the same call decide_purchase_request (0075/actions.ts) makes, and for the
-- same reason: there is no approver role yet, and inventing a check here that
-- nothing else in the module honours would be a rule this table alone obeyed.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_transfer_sequences — the transfer-number counter.
--
-- One row per school per year. `insert … on conflict … do update … returning`
-- is a single atomic statement: the row lock it takes for its duration is what
-- makes two clerks creating a transfer at the same moment safe, the same
-- guarantee 0059's next_fee_receipt_no gets from `update … returning`. Not
-- reusing fee_number_sequences (fee-specific, template-linked) and not the
-- read-last-and-increment a client-side generator would have to do.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_transfer_sequences (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  year_label   text not null,
  next_number  int  not null default 1 check (next_number >= 1),
  updated_at   timestamptz not null default now(),
  unique (school_id, year_label)
);

comment on table public.inventory_transfer_sequences is
  'Per-school, per-year counter for transfer_number. Only touched from inside next_inventory_transfer_no.';

select public.apply_tenant_rls('inventory_transfer_sequences', 'inventory');

create or replace function public.next_inventory_transfer_no(p_school_id uuid)
returns text language plpgsql security invoker set search_path = public as $$
declare
  v_year text := to_char(current_date, 'YYYY');
  v_next int;
begin
  insert into public.inventory_transfer_sequences (school_id, year_label, next_number)
  values (p_school_id, v_year, 2)
  on conflict (school_id, year_label)
  do update set next_number = inventory_transfer_sequences.next_number + 1,
                updated_at  = now()
  returning next_number - 1 into v_next;

  return 'TRANSFER-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $$;

revoke all on function public.next_inventory_transfer_no(uuid) from public;
grant execute on function public.next_inventory_transfer_no(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. inventory_transfers — the header.
--
-- One `_at`/`_by` pair per stage the document can reach. That is what lets the
-- detail page's activity timeline be read straight off this row instead of
-- inventing a second table to log the same seven events — see 0011/audit for
-- where a real cross-module trail lives; this one document doesn't need it.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_transfers (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  transfer_number      text not null,

  from_store_id        uuid not null references public.inventory_stores(id) on delete restrict,
  to_store_id          uuid not null references public.inventory_stores(id) on delete restrict,

  transfer_date        date not null default current_date,
  priority             text not null default 'normal'
                          check (priority in ('normal', 'high', 'urgent')),
  status               text not null default 'draft'
                          check (status in
                            ('draft', 'pending', 'approved', 'in_transit', 'completed', 'cancelled', 'rejected')),

  notes                text,
  rejection_reason     text,
  cancellation_reason  text,

  created_by           uuid references public.profiles(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),

  submitted_at         timestamptz,
  submitted_by         uuid references public.profiles(id) on delete set null,
  approved_at          timestamptz,
  approved_by          uuid references public.profiles(id) on delete set null,
  in_transit_at        timestamptz,
  in_transit_by        uuid references public.profiles(id) on delete set null,
  completed_at         timestamptz,
  completed_by         uuid references public.profiles(id) on delete set null,
  cancelled_at         timestamptz,
  cancelled_by         uuid references public.profiles(id) on delete set null,
  rejected_at          timestamptz,
  rejected_by          uuid references public.profiles(id) on delete set null,

  unique (school_id, transfer_number),
  constraint inventory_transfers_different_stores check (from_store_id <> to_store_id)
);

comment on table public.inventory_transfers is
  'A stock transfer document between two stores. Stock only actually moves when inventory_transition_item_transfer runs the complete action — see that function.';

create index if not exists idx_inventory_transfers_school on public.inventory_transfers(school_id);
create index if not exists idx_inventory_transfers_status on public.inventory_transfers(school_id, status);
create index if not exists idx_inventory_transfers_from_store on public.inventory_transfers(from_store_id);
create index if not exists idx_inventory_transfers_to_store on public.inventory_transfers(to_store_id);
create index if not exists idx_inventory_transfers_date on public.inventory_transfers(transfer_date);

drop trigger if exists trg_inventory_transfers_touch on public.inventory_transfers;
create trigger trg_inventory_transfers_touch before update on public.inventory_transfers
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_transfers', 'inventory');

-- ---------------------------------------------------------------------------
-- 3. inventory_transfer_items — the lines.
--
-- No received_quantity: v1 completion is all-or-nothing per line (Complete
-- moves the full requested quantity, or the transaction fails and nothing
-- moves), so a column that would always equal quantity is not carried. Add it
-- alongside partial receiving if that gets scoped later.
--
-- No unique(transfer_id, item_id): same as every sibling lines table
-- (inventory_kit_items, inventory_purchase_order_items, …). Duplicate-item
-- prevention is a form/schema concern, not a database one, here as everywhere
-- else in this module.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_transfer_items (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  transfer_id   uuid not null references public.inventory_transfers(id) on delete cascade,
  item_id       uuid not null references public.inventory_items(id) on delete restrict,
  quantity      numeric not null check (quantity > 0),
  unit          text,
  batch_number  text,
  expiry_date   date,
  notes         text,
  created_at    timestamptz not null default now()
);

comment on table public.inventory_transfer_items is
  'The items and quantities on one transfer. unit is a display-time snapshot of the item''s UOM, not a source of truth.';

create index if not exists idx_inventory_transfer_items_transfer on public.inventory_transfer_items(transfer_id);
create index if not exists idx_inventory_transfer_items_item on public.inventory_transfer_items(item_id);

select public.apply_tenant_rls('inventory_transfer_items', 'inventory');

-- ---------------------------------------------------------------------------
-- 4. inventory_create_item_transfer — atomic header+lines insert.
--
-- Serves both "Save Draft" and "Submit Transfer": p_status is 'draft' or
-- 'pending', chosen by the caller, nothing else. school_id comes from
-- current_school_id() rather than a parameter — the caller's session is the
-- only source of truth for which tenant this write belongs to.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_create_item_transfer(
  p_from_store_id uuid,
  p_to_store_id   uuid,
  p_transfer_date date,
  p_priority      text,
  p_notes         text,
  p_status        text,
  p_items         jsonb
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id   uuid := public.current_school_id();
  v_transfer_id uuid;
  v_number      text;
  v_line        jsonb;
  v_qty         numeric;
begin
  if v_school_id is null then
    raise exception 'No active school in session';
  end if;
  if p_from_store_id = p_to_store_id then
    raise exception 'Source and destination store must be different';
  end if;
  if p_status not in ('draft', 'pending') then
    raise exception 'A new transfer must start as draft or pending';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;

  v_number := public.next_inventory_transfer_no(v_school_id);

  insert into public.inventory_transfers (
    school_id, transfer_number, from_store_id, to_store_id, transfer_date,
    priority, status, notes, created_by, submitted_at, submitted_by
  ) values (
    v_school_id, v_number, p_from_store_id, p_to_store_id, p_transfer_date,
    coalesce(p_priority, 'normal'), p_status, p_notes, auth.uid(),
    case when p_status = 'pending' then now() end,
    case when p_status = 'pending' then auth.uid() end
  ) returning id into v_transfer_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line ->> 'quantity')::numeric;
    if v_qty <= 0 then
      raise exception 'Quantity must be positive';
    end if;

    insert into public.inventory_transfer_items (
      school_id, transfer_id, item_id, quantity, unit, batch_number, expiry_date, notes
    ) values (
      v_school_id, v_transfer_id, (v_line ->> 'item_id')::uuid, v_qty,
      v_line ->> 'unit', nullif(v_line ->> 'batch_number', ''),
      nullif(v_line ->> 'expiry_date', '')::date, nullif(v_line ->> 'notes', '')
    );
  end loop;

  return v_transfer_id;
end $$;

revoke all on function public.inventory_create_item_transfer(uuid, uuid, date, text, text, text, jsonb) from public;
grant execute on function public.inventory_create_item_transfer(uuid, uuid, date, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. inventory_update_item_transfer_draft — draft-only, replace lines.
--
-- Locks the row first so a concurrent Submit and Edit cannot interleave; the
-- guard on v_status then makes the edit a no-op error instead of a silent
-- overwrite of a transfer that has already moved on.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_update_item_transfer_draft(
  p_id            uuid,
  p_from_store_id uuid,
  p_to_store_id   uuid,
  p_transfer_date date,
  p_priority      text,
  p_notes         text,
  p_status        text,
  p_items         jsonb
) returns void
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id uuid;
  v_status    text;
  v_line      jsonb;
  v_qty       numeric;
begin
  select school_id, status into v_school_id, v_status
    from public.inventory_transfers where id = p_id for update;

  if v_school_id is null then
    raise exception 'Transfer not found';
  end if;
  if v_status <> 'draft' then
    raise exception 'Only a draft transfer can be edited';
  end if;
  if p_from_store_id = p_to_store_id then
    raise exception 'Source and destination store must be different';
  end if;
  if p_status not in ('draft', 'pending') then
    raise exception 'Invalid status for a draft edit';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one item';
  end if;

  update public.inventory_transfers
     set from_store_id = p_from_store_id,
         to_store_id   = p_to_store_id,
         transfer_date = p_transfer_date,
         priority      = coalesce(p_priority, 'normal'),
         notes         = p_notes,
         status        = p_status,
         submitted_at  = case when p_status = 'pending' then now() else submitted_at end,
         submitted_by  = case when p_status = 'pending' then auth.uid() else submitted_by end
   where id = p_id;

  delete from public.inventory_transfer_items where transfer_id = p_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line ->> 'quantity')::numeric;
    if v_qty <= 0 then
      raise exception 'Quantity must be positive';
    end if;

    insert into public.inventory_transfer_items (
      school_id, transfer_id, item_id, quantity, unit, batch_number, expiry_date, notes
    ) values (
      v_school_id, p_id, (v_line ->> 'item_id')::uuid, v_qty,
      v_line ->> 'unit', nullif(v_line ->> 'batch_number', ''),
      nullif(v_line ->> 'expiry_date', '')::date, nullif(v_line ->> 'notes', '')
    );
  end loop;
end $$;

revoke all on function public.inventory_update_item_transfer_draft(uuid, uuid, uuid, date, text, text, text, jsonb) from public;
grant execute on function public.inventory_update_item_transfer_draft(uuid, uuid, uuid, date, text, text, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. inventory_transition_item_transfer — the state machine.
--
--   draft      --submit-->   pending
--   pending    --approve-->  approved
--   pending    --reject-->   rejected     (reason required)
--   pending    --cancel-->   cancelled    (reason required)
--   approved   --dispatch--> in_transit
--   approved   --cancel-->   cancelled    (reason required)
--   in_transit --complete--> completed    (moves stock)
--
-- in_transit has no cancel path: once dispatched, the only way forward is
-- Complete — the same point 0076 makes by only ever moving stock at GRN, never
-- at PO approval.
--
-- `select … for update` locks the header for the rest of the call. That lock
-- is the entire double-processing guard: two concurrent `complete` calls
-- serialise on it, the second sees status already 'completed' once it gets the
-- lock, and raises instead of moving stock twice. No separate idempotency
-- table needed — the row itself is the record of whether this already ran.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_transition_item_transfer(
  p_id     uuid,
  p_action text,
  p_reason text default null
) returns void
language plpgsql security invoker set search_path = public as $$
declare
  v public.inventory_transfers%rowtype;
  v_line record;
  v_available numeric;
  v_allow_negative boolean;
  v_ref_id uuid;
begin
  select * into v from public.inventory_transfers where id = p_id for update;
  if v.id is null then
    raise exception 'Transfer not found';
  end if;

  if p_action in ('reject', 'cancel') and (p_reason is null or btrim(p_reason) = '') then
    raise exception 'A reason is required';
  end if;

  if p_action = 'submit' then
    if v.status <> 'draft' then
      raise exception 'Only a draft transfer can be submitted';
    end if;
    update public.inventory_transfers
       set status = 'pending', submitted_at = now(), submitted_by = auth.uid()
     where id = p_id;

  elsif p_action = 'approve' then
    if v.status <> 'pending' then
      raise exception 'Only a pending transfer can be approved';
    end if;
    update public.inventory_transfers
       set status = 'approved', approved_at = now(), approved_by = auth.uid()
     where id = p_id;

  elsif p_action = 'reject' then
    if v.status <> 'pending' then
      raise exception 'Only a pending transfer can be rejected';
    end if;
    update public.inventory_transfers
       set status = 'rejected', rejected_at = now(), rejected_by = auth.uid(), rejection_reason = p_reason
     where id = p_id;

  elsif p_action = 'cancel' then
    if v.status not in ('pending', 'approved') then
      raise exception 'A transfer can only be cancelled while pending or approved';
    end if;
    update public.inventory_transfers
       set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), cancellation_reason = p_reason
     where id = p_id;

  elsif p_action = 'dispatch' then
    if v.status <> 'approved' then
      raise exception 'Only an approved transfer can be marked in transit';
    end if;
    update public.inventory_transfers
       set status = 'in_transit', in_transit_at = now(), in_transit_by = auth.uid()
     where id = p_id;

  elsif p_action = 'complete' then
    if v.status <> 'in_transit' then
      raise exception 'Only an in-transit transfer can be completed';
    end if;

    for v_line in
      select * from public.inventory_transfer_items where transfer_id = p_id
    loop
      select coalesce(sum(t.quantity), 0) into v_available
        from public.inventory_stock_transactions t
       where t.item_id = v_line.item_id and t.store_id = v.from_store_id;

      select ist.opening_qty + v_available, s.allow_negative_stock
        into v_available, v_allow_negative
        from public.inventory_item_stores ist
        join public.inventory_stores s on s.id = v.from_store_id
       where ist.item_id = v_line.item_id and ist.store_id = v.from_store_id and ist.is_active;

      if v_available is null then
        raise exception 'One of the items is not mapped to the source store';
      end if;
      if not v_allow_negative and v_available < v_line.quantity then
        raise exception 'Not enough stock for one of the items: % available, % requested', v_available, v_line.quantity;
      end if;

      v_ref_id := gen_random_uuid();

      insert into public.inventory_stock_transactions
        (school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by)
      values
        (v.school_id, v_line.item_id, v.from_store_id, 'transfer_out', -v_line.quantity,
         'Transfer ' || v.transfer_number, v_ref_id, auth.uid());

      insert into public.inventory_stock_transactions
        (school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by)
      values
        (v.school_id, v_line.item_id, v.to_store_id, 'transfer_in', v_line.quantity,
         'Transfer ' || v.transfer_number, v_ref_id, auth.uid());

      insert into public.inventory_item_stores (school_id, item_id, store_id, opening_qty, opening_rate)
      values (v.school_id, v_line.item_id, v.to_store_id, 0, 0)
      on conflict (item_id, store_id) do nothing;
    end loop;

    update public.inventory_transfers
       set status = 'completed', completed_at = now(), completed_by = auth.uid()
     where id = p_id;

  else
    raise exception 'Unknown action: %', p_action;
  end if;
end $$;

revoke all on function public.inventory_transition_item_transfer(uuid, text, text) from public;
grant execute on function public.inventory_transition_item_transfer(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Retire the single-item, immediate-effect transfer RPC it replaces.
--    Zero callers anywhere in the app (grepped before writing this migration),
--    and 0074-0077 are all unshipped, so this is cleanup, not a break.
-- ---------------------------------------------------------------------------
drop function if exists public.inventory_transfer_stock(uuid, uuid, uuid, numeric, text);

-- ---------------------------------------------------------------------------
-- Self-verification — catalogue only. 0059 explains why a do-block here
-- checks that things EXIST rather than asserting how they BEHAVE: it runs as
-- the migration owner, for whom RLS and `auth.uid()` aren't what a real
-- request would see, so a behavioural assertion here would prove the least
-- interesting half of the migration and pass even if RLS silently blocked
-- every real caller.
-- ---------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(needed.what, ', ')
    into v_missing
    from (values
            ('table inventory_transfer_sequences'),
            ('table inventory_transfers'),
            ('table inventory_transfer_items'),
            ('function next_inventory_transfer_no'),
            ('function inventory_create_item_transfer'),
            ('function inventory_update_item_transfer_draft'),
            ('function inventory_transition_item_transfer'),
            ('constraint inventory_transfers_different_stores'),
            ('index idx_inventory_transfers_status')
         ) as needed(what)
   where case needed.what
     when 'table inventory_transfer_sequences' then to_regclass('public.inventory_transfer_sequences') is null
     when 'table inventory_transfers' then to_regclass('public.inventory_transfers') is null
     when 'table inventory_transfer_items' then to_regclass('public.inventory_transfer_items') is null
     when 'function next_inventory_transfer_no' then
       to_regprocedure('public.next_inventory_transfer_no(uuid)') is null
     when 'function inventory_create_item_transfer' then
       to_regprocedure('public.inventory_create_item_transfer(uuid, uuid, date, text, text, text, jsonb)') is null
     when 'function inventory_update_item_transfer_draft' then
       to_regprocedure('public.inventory_update_item_transfer_draft(uuid, uuid, uuid, date, text, text, text, jsonb)') is null
     when 'function inventory_transition_item_transfer' then
       to_regprocedure('public.inventory_transition_item_transfer(uuid, text, text)') is null
     when 'constraint inventory_transfers_different_stores' then
       not exists (select 1 from pg_constraint where conname = 'inventory_transfers_different_stores')
     when 'index idx_inventory_transfers_status' then
       to_regclass('public.idx_inventory_transfers_status') is null
   end;

  if v_missing is not null then
    raise exception '0078: not applied: %', v_missing;
  end if;
end $$;

notify pgrst, 'reload schema';

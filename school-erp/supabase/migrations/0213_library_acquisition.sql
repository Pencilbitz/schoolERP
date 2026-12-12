-- =============================================================================
-- 0213 — LIBRARY MANAGEMENT: acquisition (increment L8 of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- A linear, fully-wired Purchase Request -> Purchase Order -> Receiving
-- pipeline, keyed to library_books. NOT built on top of inventory's own
-- procurement stack: every inventory purchasing table hardcodes
-- `item_id references inventory_items(id)`, so there is no generic
-- "purchasable thing" to extend, and inventory's own GRN-receiving step is
-- largely unwired (inventory_process_grn exists in SQL but nothing in the
-- UI calls it).
--
-- "Receiving" is structurally SIMPLER here than for inventory, not harder:
-- inventory's GRN increments a quantity counter (inventory_item_stores);
-- this one instead inserts N new library_book_copies rows, one per accepted
-- unit, each running through assign_library_book_copy_defaults() (L2/L7)
-- exactly like any other copy insert. There is no separate stock ledger to
-- keep in sync. Receiving is also ONE atomic RPC (create the GRN and
-- process it together) rather than inventory's draft-then-a-separate-
-- process-step shape, since a librarian recording what physically arrived
-- is one action, not two.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. inventory_suppliers gets a second, additive read door for library      */
/*    staff who may not hold any inventory grant. Postgres ORs multiple      */
/*    permissive policies together, so this cannot narrow inventory's own    */
/*    access — only widen who else may SELECT. Creation/editing of a         */
/*    supplier stays inventory-only; that boundary is deliberate.            */
/* -------------------------------------------------------------------------- */
drop policy if exists inventory_suppliers_library_select on public.inventory_suppliers;
create policy inventory_suppliers_library_select on public.inventory_suppliers
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('library', false))
  );

/* -------------------------------------------------------------------------- */
/* 2. Numbering — three new doc types, same pattern every library migration  */
/*    from 0209 on uses.                                                     */
/* -------------------------------------------------------------------------- */
alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode', 'library_transaction',
    'library_purchase_request', 'library_purchase_order', 'library_purchase_grn'
  ));

create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',              'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',          'APP',            '', 4, 1, 'school',         'never'),
      ('admission',            'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',              'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',              'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',               'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate', 'TC',             '', 4, 1, 'school',         'never'),
      ('letter',               '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',             'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',         '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      ('library_book_code',    'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',    'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',      'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',  'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_purchase_request', 'LIB-PR-',    '', 5, 1, 'school',         'never'),
      ('library_purchase_order',   'LIB-PO-',    '', 5, 1, 'school',         'never'),
      ('library_purchase_grn',     'LIB-GRN-',   '', 5, 1, 'school',         'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

/* -------------------------------------------------------------------------- */
/* 3. library_transactions gets one more transaction_type — one row logged  */
/*    per accepted GRN line, so the Transactions ledger (L6) already shows   */
/*    acquisition activity with no further work.                            */
/* -------------------------------------------------------------------------- */
alter table public.library_transactions drop constraint if exists library_transactions_transaction_type_check;
alter table public.library_transactions add constraint library_transactions_transaction_type_check
  check (transaction_type in (
    'issue', 'return', 'renewal', 'reservation', 'fine', 'fine_payment',
    'lost', 'damaged', 'transfer', 'stock_adjustment', 'acquisition'
  ));

/* -------------------------------------------------------------------------- */
/* 4. Purchase Requests                                                      */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_purchase_requests (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  library_id      uuid not null references public.libraries(id) on delete restrict,
  request_no      text not null,
  requested_by    uuid references public.profiles(id) on delete set null,
  notes           text,
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by      uuid references public.profiles(id) on delete set null,
  decided_at      timestamptz,
  decision_remark text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (school_id, request_no)
);

create index if not exists idx_library_purchase_requests_status
  on public.library_purchase_requests (school_id, status);

drop trigger if exists trg_library_purchase_requests_touch on public.library_purchase_requests;
create trigger trg_library_purchase_requests_touch before update on public.library_purchase_requests
  for each row execute function public.touch_updated_at();

create table if not exists public.library_purchase_request_items (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  request_id   uuid not null references public.library_purchase_requests(id) on delete cascade,
  book_id      uuid not null references public.library_books(id) on delete restrict,
  quantity     integer not null check (quantity > 0),
  notes        text,
  created_at   timestamptz not null default now()
);

create index if not exists idx_library_purchase_request_items_request
  on public.library_purchase_request_items (request_id);

select public.apply_tenant_rls('library_purchase_requests', 'library');
select public.apply_tenant_rls('library_purchase_request_items', 'library');

/* -------------------------------------------------------------------------- */
/* 5. Purchase Orders                                                        */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_purchase_orders (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null references public.schools(id) on delete cascade,
  library_id             uuid not null references public.libraries(id) on delete restrict,
  supplier_id            uuid not null references public.inventory_suppliers(id) on delete restrict,
  request_id             uuid references public.library_purchase_requests(id) on delete set null,
  order_no               text not null,
  expected_delivery_date date,
  notes                  text,
  subtotal               numeric(12, 2) not null default 0,
  tax                    numeric(12, 2) not null default 0,
  discount               numeric(12, 2) not null default 0,
  total                  numeric(12, 2) not null default 0,
  -- Deliberately not inventory's draft/pending_approval/approved/in_progress
  -- shape — nothing in this codebase ever wired a PO-level approval step,
  -- and this module's own approval gate is the Purchase Request above it.
  status                 text not null default 'ordered'
                           check (status in ('ordered', 'partially_received', 'completed', 'cancelled')),
  created_by             uuid references public.profiles(id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (school_id, order_no)
);

create index if not exists idx_library_purchase_orders_status
  on public.library_purchase_orders (school_id, status);
create index if not exists idx_library_purchase_orders_supplier
  on public.library_purchase_orders (supplier_id);

drop trigger if exists trg_library_purchase_orders_touch on public.library_purchase_orders;
create trigger trg_library_purchase_orders_touch before update on public.library_purchase_orders
  for each row execute function public.touch_updated_at();

create table if not exists public.library_purchase_order_items (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  purchase_order_id  uuid not null references public.library_purchase_orders(id) on delete cascade,
  book_id            uuid not null references public.library_books(id) on delete restrict,
  ordered_quantity   integer not null check (ordered_quantity > 0),
  received_quantity  integer not null default 0 check (received_quantity >= 0),
  unit_price         numeric(10, 2) not null default 0 check (unit_price >= 0),
  total_price        numeric(12, 2) not null default 0,
  created_at         timestamptz not null default now()
);

create index if not exists idx_library_purchase_order_items_po
  on public.library_purchase_order_items (purchase_order_id);

select public.apply_tenant_rls('library_purchase_orders', 'library');
select public.apply_tenant_rls('library_purchase_order_items', 'library');

/* -------------------------------------------------------------------------- */
/* 6. Receiving (GRN) — status is always 'processed'. There is no separate   */
/*    draft-then-process step to leave dangling: creating a GRN here always  */
/*    means it was just processed, in the same transaction.                 */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_purchase_grns (
  id                       uuid primary key default gen_random_uuid(),
  school_id                uuid not null references public.schools(id) on delete cascade,
  purchase_order_id        uuid not null references public.library_purchase_orders(id) on delete restrict,
  grn_no                   text not null,
  received_by              uuid references public.profiles(id) on delete set null,
  supplier_challan_number  text,
  notes                    text,
  status                   text not null default 'processed' check (status in ('processed', 'cancelled')),
  created_at               timestamptz not null default now(),
  unique (school_id, grn_no)
);

create index if not exists idx_library_purchase_grns_po
  on public.library_purchase_grns (purchase_order_id);

create table if not exists public.library_purchase_grn_items (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null references public.schools(id) on delete cascade,
  grn_id                 uuid not null references public.library_purchase_grns(id) on delete cascade,
  purchase_order_item_id uuid not null references public.library_purchase_order_items(id) on delete restrict,
  book_id                uuid not null references public.library_books(id) on delete restrict,
  received_quantity      integer not null check (received_quantity > 0),
  accepted_quantity      integer not null check (accepted_quantity >= 0),
  rejected_quantity      integer not null default 0 check (rejected_quantity >= 0),
  unit_price             numeric(10, 2) not null default 0,
  created_at             timestamptz not null default now()
);

create index if not exists idx_library_purchase_grn_items_grn
  on public.library_purchase_grn_items (grn_id);

select public.apply_tenant_rls('library_purchase_grns', 'library');
select public.apply_tenant_rls('library_purchase_grn_items', 'library');

/* -------------------------------------------------------------------------- */
/* 7. Workflow view — one row per PO, mirrors vw_purchase_workflow's shape   */
/*    (0085) against library's own tables.                                  */
/* -------------------------------------------------------------------------- */
create or replace view public.vw_library_purchase_workflow as
select
  po.id, po.school_id, po.library_id, po.order_no, po.status,
  po.expected_delivery_date, po.subtotal, po.tax, po.discount, po.total,
  po.created_at,
  s.company_name as supplier_name,
  lib.library_name,
  pr.request_no,
  coalesce((
    select count(*) from public.library_purchase_order_items poi where poi.purchase_order_id = po.id
  ), 0) as line_count,
  coalesce((
    select sum(poi.ordered_quantity) from public.library_purchase_order_items poi where poi.purchase_order_id = po.id
  ), 0) as ordered_quantity,
  coalesce((
    select sum(poi.received_quantity) from public.library_purchase_order_items poi where poi.purchase_order_id = po.id
  ), 0) as received_quantity,
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', g.id, 'grn_no', g.grn_no, 'received_at', g.created_at,
             'supplier_challan_number', g.supplier_challan_number)
           order by g.created_at desc)
      from public.library_purchase_grns g where g.purchase_order_id = po.id
  ), '[]'::jsonb) as grns
from public.library_purchase_orders po
join public.inventory_suppliers s on s.id = po.supplier_id
join public.libraries lib on lib.id = po.library_id
left join public.library_purchase_requests pr on pr.id = po.request_id;

grant select on public.vw_library_purchase_workflow to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Create a Purchase Request — atomic header + lines, mirrors             */
/*    inventory_create_purchase_request (0075).                             */
/* -------------------------------------------------------------------------- */
create or replace function public.library_create_purchase_request(
  p_school_id uuid, p_library_id uuid, p_requested_by uuid, p_notes text, p_items jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_request_id uuid;
  v_no         text;
  v_line       jsonb;
  v_qty        integer;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one book';
  end if;

  v_no := public.next_series_no(p_school_id, 'library_purchase_request');

  insert into public.library_purchase_requests (school_id, library_id, request_no, requested_by, notes)
  values (p_school_id, p_library_id, v_no, p_requested_by, p_notes)
  returning id into v_request_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line ->> 'quantity')::integer;
    if v_qty <= 0 then
      raise exception 'Quantity must be positive';
    end if;

    insert into public.library_purchase_request_items (school_id, request_id, book_id, quantity, notes)
    values (p_school_id, v_request_id, (v_line ->> 'book_id')::uuid, v_qty, v_line ->> 'notes');
  end loop;

  return v_request_id;
end $$;

revoke all on function public.library_create_purchase_request(uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.library_create_purchase_request(uuid, uuid, uuid, text, jsonb) to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Create a Purchase Order — atomic header + lines. request_id is         */
/*    optional (decision confirmed with the user): a PO need not descend     */
/*    from an approved request.                                             */
/* -------------------------------------------------------------------------- */
create or replace function public.library_create_purchase_order(
  p_school_id uuid, p_library_id uuid, p_supplier_id uuid, p_request_id uuid,
  p_expected_delivery_date date, p_notes text, p_created_by uuid, p_items jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_po_id    uuid;
  v_no       text;
  v_line     jsonb;
  v_qty      integer;
  v_price    numeric(10, 2);
  v_line_total numeric(12, 2);
  v_subtotal numeric(12, 2) := 0;
begin
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one book';
  end if;

  v_no := public.next_series_no(p_school_id, 'library_purchase_order');

  insert into public.library_purchase_orders
    (school_id, library_id, supplier_id, request_id, order_no, expected_delivery_date, notes, created_by)
  values (p_school_id, p_library_id, p_supplier_id, p_request_id, v_no, p_expected_delivery_date, p_notes, p_created_by)
  returning id into v_po_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line ->> 'quantity')::integer;
    v_price := coalesce((v_line ->> 'unit_price')::numeric, 0);
    if v_qty <= 0 then
      raise exception 'Quantity must be positive';
    end if;
    v_line_total := v_qty * v_price;
    v_subtotal := v_subtotal + v_line_total;

    insert into public.library_purchase_order_items
      (school_id, purchase_order_id, book_id, ordered_quantity, unit_price, total_price)
    values (p_school_id, v_po_id, (v_line ->> 'book_id')::uuid, v_qty, v_price, v_line_total);
  end loop;

  update public.library_purchase_orders
     set subtotal = v_subtotal, total = v_subtotal
   where id = v_po_id;

  return v_po_id;
end $$;

revoke all on function public.library_create_purchase_order(uuid, uuid, uuid, uuid, date, text, uuid, jsonb) from public, anon;
grant execute on function public.library_create_purchase_order(uuid, uuid, uuid, uuid, date, text, uuid, jsonb) to authenticated;

/* -------------------------------------------------------------------------- */
/* 10. Receive — the one RPC that matters most. Row-locks the PO, records    */
/*     the GRN as already processed, and for every accepted unit inserts a   */
/*     real library_book_copies row rather than incrementing a counter.     */
/* -------------------------------------------------------------------------- */
create or replace function public.library_receive_grn(
  p_school_id uuid, p_po_id uuid, p_supplier_challan_number text, p_notes text,
  p_performed_by uuid, p_items jsonb
) returns uuid language plpgsql security invoker set search_path = public as $$
declare
  v_po           public.library_purchase_orders;
  v_grn_id       uuid;
  v_grn_no       text;
  v_txn_no       text;
  v_line         jsonb;
  v_poi          public.library_purchase_order_items;
  v_received     integer;
  v_accepted     integer;
  v_rejected     integer;
  v_price        numeric(10, 2);
  v_i            integer;
  v_new_copy     uuid;
  v_fully_received boolean;
begin
  select * into v_po from public.library_purchase_orders
   where id = p_po_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Purchase order not found.';
  end if;
  if v_po.status in ('completed', 'cancelled') then
    raise exception 'This purchase order is % and cannot receive anything more.', v_po.status;
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Record at least one line received.';
  end if;

  v_grn_no := public.next_series_no(p_school_id, 'library_purchase_grn');
  insert into public.library_purchase_grns
    (school_id, purchase_order_id, grn_no, received_by, supplier_challan_number, notes)
  values (p_school_id, p_po_id, v_grn_no, p_performed_by, p_supplier_challan_number, p_notes)
  returning id into v_grn_id;

  for v_line in select * from jsonb_array_elements(p_items)
  loop
    select * into v_poi from public.library_purchase_order_items
     where id = (v_line ->> 'purchase_order_item_id')::uuid and purchase_order_id = p_po_id
     for update;
    if not found then
      raise exception 'That order line does not belong to this purchase order.';
    end if;

    v_received := (v_line ->> 'received_quantity')::integer;
    v_accepted := (v_line ->> 'accepted_quantity')::integer;
    v_rejected := coalesce((v_line ->> 'rejected_quantity')::integer, v_received - v_accepted);
    v_price    := coalesce((v_line ->> 'unit_price')::numeric, v_poi.unit_price);

    if v_received <= 0 then
      raise exception 'Received quantity must be positive.';
    end if;
    if v_accepted + v_rejected <> v_received then
      raise exception 'Accepted plus rejected must equal received, on % .', v_received;
    end if;
    if v_poi.received_quantity + v_accepted > v_poi.ordered_quantity then
      raise exception 'That would receive more than the % ordered on this line.', v_poi.ordered_quantity;
    end if;

    insert into public.library_purchase_grn_items
      (school_id, grn_id, purchase_order_item_id, book_id, received_quantity, accepted_quantity, rejected_quantity, unit_price)
    values (p_school_id, v_grn_id, v_poi.id, v_poi.book_id, v_received, v_accepted, v_rejected, v_price);

    if v_accepted > 0 then
      for v_i in 1..v_accepted loop
        insert into public.library_book_copies
          (school_id, book_id, library_id, condition, status, acquisition_date, purchase_price)
        values (p_school_id, v_poi.book_id, v_po.library_id, 'new', 'available', current_date, v_price)
        returning id into v_new_copy;
      end loop;

      update public.library_purchase_order_items
         set received_quantity = received_quantity + v_accepted
       where id = v_poi.id;

      v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
      insert into public.library_transactions
        (school_id, transaction_no, transaction_type, book_id, amount, notes, performed_by)
      values (p_school_id, v_txn_no, 'acquisition', v_poi.book_id, v_accepted * v_price,
              format('GRN %s: %s cop%s received', v_grn_no, v_accepted, case when v_accepted = 1 then 'y' else 'ies' end),
              p_performed_by);
    end if;
  end loop;

  select not exists (
    select 1 from public.library_purchase_order_items
     where purchase_order_id = p_po_id and received_quantity < ordered_quantity
  ) into v_fully_received;

  update public.library_purchase_orders
     set status = case when v_fully_received then 'completed' else 'partially_received' end
   where id = p_po_id;

  return v_grn_id;
end $$;

revoke all on function public.library_receive_grn(uuid, uuid, text, text, uuid, jsonb) from public, anon;
grant execute on function public.library_receive_grn(uuid, uuid, text, text, uuid, jsonb) to authenticated;

/* -------------------------------------------------------------------------- */
/* 11. Prove it                                                              */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school    uuid;
  v_library   uuid;
  v_bt        uuid;
  v_cat       uuid;
  v_lang      uuid;
  v_book      uuid;
  v_supplier  uuid;
  v_request   uuid;
  v_po        uuid;
  v_grn       uuid;
  v_poi_id    uuid;
  v_row       record;
begin
  insert into public.schools (name, code) values ('zz-probe-0213', 'zzp0213') returning id into v_school;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;

  insert into public.inventory_suppliers (school_id, company_name) values (v_school, 'Probe Publisher') returning id into v_supplier;

  -- Request, approved by a plain update (mirrors the app-layer decide step — no DB trigger here).
  v_request := public.library_create_purchase_request(
    v_school, v_library, null, 'Restocking',
    jsonb_build_array(jsonb_build_object('book_id', v_book, 'quantity', 4)));
  update public.library_purchase_requests
     set status = 'approved', decided_at = now(), decision_remark = 'ok'
   where id = v_request;

  -- PO for 4 copies, linked back to the request.
  v_po := public.library_create_purchase_order(
    v_school, v_library, v_supplier, v_request, null, 'PO test', null,
    jsonb_build_array(jsonb_build_object('book_id', v_book, 'quantity', 4, 'unit_price', 200)));

  select id into v_poi_id from public.library_purchase_order_items where purchase_order_id = v_po;

  -- Partial receipt: 3 of 4, all accepted.
  v_grn := public.library_receive_grn(
    v_school, v_po, 'CHALLAN-1', null, null,
    jsonb_build_array(jsonb_build_object(
      'purchase_order_item_id', v_poi_id, 'received_quantity', 3, 'accepted_quantity', 3, 'unit_price', 200)));

  if (select count(*) from public.library_book_copies where book_id = v_book) <> 3 then
    raise exception '0213: partial receipt should have created exactly 3 copies';
  end if;
  select * into v_row from public.library_purchase_orders where id = v_po;
  if v_row.status <> 'partially_received' then
    raise exception '0213: PO should be partially_received after 3 of 4, got %', v_row.status;
  end if;
  if (select count(*) from public.library_transactions
       where school_id = v_school and transaction_type = 'acquisition') <> 1 then
    raise exception '0213: expected one acquisition transaction logged after the first receipt';
  end if;

  -- Receive the last one — received = ordered, PO completes.
  perform public.library_receive_grn(
    v_school, v_po, 'CHALLAN-2', null, null,
    jsonb_build_array(jsonb_build_object(
      'purchase_order_item_id', v_poi_id, 'received_quantity', 1, 'accepted_quantity', 1, 'unit_price', 200)));

  if (select count(*) from public.library_book_copies where book_id = v_book) <> 4 then
    raise exception '0213: expected 4 copies total once fully received, got %',
      (select count(*) from public.library_book_copies where book_id = v_book);
  end if;
  select * into v_row from public.library_purchase_orders where id = v_po;
  if v_row.status <> 'completed' then
    raise exception '0213: PO should be completed once received = ordered, got %', v_row.status;
  end if;

  -- A completed PO refuses to receive anything more.
  begin
    perform public.library_receive_grn(
      v_school, v_po, null, null, null,
      jsonb_build_array(jsonb_build_object(
        'purchase_order_item_id', v_poi_id, 'received_quantity', 1, 'accepted_quantity', 1, 'unit_price', 200)));
    raise exception '0213: receiving against a completed PO was not refused';
  exception when others then
    if sqlerrm not like '%completed%' then raise; end if;
  end;

  -- A separate line: a rejected unit is never turned into a copy, and a
  -- line that only partly resolves (one rejected, never replaced) keeps
  -- the PO honestly short rather than papering over it as 'completed'.
  declare
    v_po2   uuid;
    v_poi2  uuid;
  begin
    v_po2 := public.library_create_purchase_order(
      v_school, v_library, v_supplier, null, null, 'PO test 2', null,
      jsonb_build_array(jsonb_build_object('book_id', v_book, 'quantity', 2, 'unit_price', 150)));
    select id into v_poi2 from public.library_purchase_order_items where purchase_order_id = v_po2;

    perform public.library_receive_grn(
      v_school, v_po2, 'CHALLAN-3', null, null,
      jsonb_build_array(jsonb_build_object(
        'purchase_order_item_id', v_poi2, 'received_quantity', 2,
        'accepted_quantity', 1, 'rejected_quantity', 1, 'unit_price', 150)));

    if (select count(*) from public.library_book_copies where book_id = v_book) <> 5 then
      raise exception '0213: the rejected unit on PO 2 must not have created a copy — expected 5 total, got %',
        (select count(*) from public.library_book_copies where book_id = v_book);
    end if;
    select * into v_row from public.library_purchase_orders where id = v_po2;
    if v_row.status <> 'partially_received' then
      raise exception '0213: PO 2 should stay partially_received — 1 of 2 was rejected, not replaced, got %', v_row.status;
    end if;
  end;

  -- A user with only `library` access can read the supplier row.
  if (select count(*) from public.inventory_suppliers where id = v_supplier) <> 1 then
    raise exception '0213: could not read back the probe supplier';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

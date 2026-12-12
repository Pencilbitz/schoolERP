-- =============================================================================
-- 0554 — a school chooses what a ticket number looks like
--
-- The help desk numbered its own tickets `TKT2026-0001`, drawn by a trigger from
-- a counter table of its own. That was a deliberate choice inherited from the
-- system this module was modelled on, whose reasoning was that a ticket number
-- should be plain and unbranded because it is read out over a telephone.
--
-- A school disagreed, which settles it: numbering is the school's decision, and
-- this product already has one screen where every other number is shaped —
-- /settings/numbering, backed by `number_series` (0089/0094). A second, bespoke
-- numbering scheme sitting outside it is exactly the "four unrelated places"
-- that screen was built to end.
--
-- So `ticket` becomes an ordinary series, and the help desk stops having an
-- opinion. A school sets its start text, its padding, its starting number and
-- whether the count restarts each session, in the place it already knows.
--
-- ── Why the trigger now CALLS the shared allocator ─────────────────────────
-- `tickets_assign_number()` formatted the number itself. That would have left
-- two copies of one format — the settings screen previewing through
-- `preview_series_no` and the trigger stamping through its own string building —
-- and the whole point of the preview is to show what will actually be written.
-- It calls `next_series_no` now, so the two cannot disagree: they are the same
-- function.
--
-- ── What changes for a school that has configured nothing ──────────────────
-- The default shape is `TKT-{session}-0001` rather than `TKT2026-0001`: the
-- academic session rather than the calendar year, following `library_accession`,
-- which is the closest thing already in the list — a number a person reads out
-- that starts again each year. Tickets already issued keep the number they have;
-- the prefixes differ, so nothing can collide.
--
-- `ticket_number_seq` is dropped. Its only reader was the old trigger, and a
-- counter table that nothing counts from is a trap for whoever finds it next.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The series exists
-- -----------------------------------------------------------------------------
alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check check (
  doc_type = any (array[
    'enquiry', 'application', 'admission', 'receipt', 'challan', 'refund',
    'cancellation', 'reconciliation', 'wallet_deposit', 'transfer_certificate',
    'letter', 'employee', 'staff_letter', 'fee_paid_certificate',
    'fee_due_certificate', 'library_book_code', 'library_accession',
    'library_barcode', 'library_transaction', 'library_stock_verification',
    'library_purchase_request', 'library_purchase_order', 'library_purchase_grn',
    'application_fee',
    -- 0554
    'ticket'
  ])
);

-- The built-in shape. Re-emitted from the live definition with one row added, so
-- that nothing already in this shared list is lost to a hand-typed replacement.
CREATE OR REPLACE FUNCTION public.number_series_defaults(p_doc_type text)
 RETURNS TABLE(prefix text, suffix text, padding integer, start_number integer, scope text, reset_period text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',                   'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',               'APP',            '', 4, 1, 'school',         'never'),
      ('admission',                 'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',                   'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',                   'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',                    'RF',             '', 4, 1, 'school',         'never'),
      ('cancellation',              'CAN',            '', 4, 1, 'school',         'never'),
      ('reconciliation',            'RECO',           '', 4, 1, 'school',         'never'),
      -- New in 0283. `WAL` rather than `W` or `WD`: it is read aloud over a
      -- telephone by a parent asking what happened to their advance.
      ('wallet_deposit',            'WAL',            '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- The two 0282 restored. DO NOT DROP THESE when widening this list.
      ('fee_paid_certificate',      'PFC',            '', 4, 1, 'school',         'never'),
      ('fee_due_certificate',       'FDC',            '', 4, 1, 'school',         'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never'),
      -- New in 0489. The library's procurement chain and its fines asked for
      -- numbers that this list did not know, so `next_series_no` raised
      -- "Unknown numbering series" and the whole chain refused at its first
      -- step, in every school. Prefixes follow the LIB- family already here.
      ('library_purchase_request',  'LIB-PR-',        '', 5, 1, 'school',         'never'),
      ('library_purchase_order',    'LIB-PO-',        '', 5, 1, 'school',         'never'),
      ('library_purchase_grn',      'LIB-GRN-',       '', 5, 1, 'school',         'never'),
      ('application_fee',           'APF-{session}-', '', 4, 1, 'school',         'yearly'),
      -- 0554. The help desk's own register. `{session}` and a yearly reset
      -- follow `library_accession`, which is the closest shape already here:
      -- a number a person reads out, that starts again each academic year.
      ('ticket',                    'TKT-{session}-', '', 4, 1, 'school',         'yearly')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$function$

;


-- -----------------------------------------------------------------------------
-- 2. The trigger asks the shared allocator
--
-- `next_series_no` resolves the school's own row, falls back to the built-in
-- shape above, expands `{session}`, applies the yearly reset and formats through
-- `format_series_no` — the same function `preview_series_no` calls. So what the
-- settings screen shows and what lands on the row are produced by one code path.
--
-- The session is resolved HERE rather than read off the row, because the stamping
-- trigger has not run yet: BEFORE triggers fire in name order, and
-- `trg_tickets_assign_number` sorts before `trg_tickets_stamp_session`. Reading
-- `new.academic_session_id` would give null on every insert and `{session}` would
-- expand to nothing, which is the kind of bug that produces `TKT--0001` in
-- production and nowhere else.
-- -----------------------------------------------------------------------------
create or replace function public.tickets_assign_number()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session uuid;
begin
  -- A restore or an import may carry its own number; it is unique per school
  -- either way.
  if new.ticket_no is not null and btrim(new.ticket_no) <> '' then
    return new;
  end if;

  v_session := coalesce(
    new.academic_session_id,
    public.academic_session_on(new.school_id, coalesce(new.created_at, now()))
  );

  new.ticket_no := public.next_series_no(
    new.school_id, 'ticket',
    null, null,            -- template, class: a ticket has neither
    null, null,            -- fee type, fee category
    null, null,            -- template id, class id
    v_session
  );

  return new;
end $$;

-- Nothing reads it any more.
drop table if exists public.ticket_number_seq;


-- -----------------------------------------------------------------------------
-- 3. Every school gets a row, so the screen has something to show
--
-- `next_series_no` works without one — it falls back to the built-in shape — but
-- a school opening /settings/numbering should see its ticket series listed
-- beside the other twenty-four rather than having to create it before it can be
-- read. The values are the defaults, so seeding changes no number.
-- -----------------------------------------------------------------------------
insert into public.number_series
  (school_id, doc_type, name, prefix, suffix, padding, start_number, reset_period, sort_order)
select s.id, 'ticket', null, d.prefix, d.suffix, d.padding, d.start_number, d.reset_period, 0
from public.schools s
cross join lateral public.number_series_defaults('ticket') d
on conflict (school_id, doc_type, name_key) do nothing;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* The allocator is asked for a real number, and the preview is asked what it  */
/* would show — because the entire reason the trigger was rewritten is that    */
/* those two must agree, and asserting the function exists would not check it. */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_preview  text;
  v_issued   text;
  v_ticket   record;
  v_queue    uuid;
  v_dupes    int;
begin
  if to_regclass('public.ticket_number_seq') is not null then
    raise exception '0554: ticket_number_seq is still here';
  end if;

  -- Every school can be numbered. A doc type the defaults do not know raises
  -- "Unknown numbering series" from inside the allocator, and it would do it on
  -- the first ticket rather than here.
  if exists (
    select 1 from public.schools s
    where not exists (select 1 from public.number_series ns
                       where ns.school_id = s.id and ns.doc_type = 'ticket')
  ) then
    raise exception '0554: some schools have no ticket series row';
  end if;

  select s.id into v_school
  from public.schools s
  join public.ticket_queues q on q.school_id = s.id and q.is_active
  order by s.created_at
  limit 1;

  if v_school is null then
    raise notice '0554: no school has a queue — numbering not exercised.';
    return;
  end if;

  select q.id into v_queue from public.ticket_queues q
   where q.school_id = v_school and q.is_active order by q.sort_order limit 1;

  v_session := public.academic_session_on(v_school, now());
  v_preview := public.preview_series_no(v_school, 'ticket', null, null, null, null, null, null, v_session);

  insert into public.tickets (school_id, subject, queue_id, raised_as)
  values (v_school, '0554 self-check — safe to delete', v_queue, 'office')
  returning id, ticket_no into v_ticket;

  v_issued := v_ticket.ticket_no;
  delete from public.tickets where id = v_ticket.id;

  if v_issued is null then
    raise exception '0554: the allocator returned no number';
  end if;

  /*
   * The preview and the issued number must be the SAME number — the preview is
   * a promise about the next one. Compared whole rather than by prefix: a
   * padding or a suffix that disagrees is exactly the drift this migration
   * exists to remove, and comparing only the front would not see it.
   */
  if v_issued is distinct from v_preview then
    raise exception '0554: the screen previews % and the trigger wrote % — they have drifted',
      v_preview, v_issued;
  end if;

  select count(*) into v_dupes
  from (
    select school_id, ticket_no from public.tickets
    group by school_id, ticket_no having count(*) > 1
  ) d;
  if v_dupes > 0 then
    raise exception '0554: % duplicated ticket number(s) after the change', v_dupes;
  end if;

  raise notice '0554: the desk numbers through the shared allocator — next is %.', v_preview;
end $$;

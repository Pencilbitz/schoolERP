-- =============================================================================
-- 0215 — LIBRARY MANAGEMENT: Stock Verification (increment L10 of the
-- Library delivery plan, docs/architecture/20-library-module.md).
--
-- This is the increment §2's own pattern table promised from day one:
-- "Session header + per-scan line + discrepancy rollup, with the actual
-- adjustment gated behind an explicit approval — NOT asset_verifications'
-- pattern of auto-adjusting the master on every scan with no approval step,
-- which this module deliberately does not copy" (inventory's own
-- asset_verifications, 0079: one RPC per physical check, writes straight to
-- `fixed_assets` immediately, no batching, no review step — confirmed by
-- re-reading it before writing this).
--
-- The shape instead mirrors inventory_transfers (0078): nothing is written to
-- a copy until the terminal, explicitly-approved action. A session is
-- Started, scanned against freely (`library_scan_stock_verification`, cheap,
-- no side effects beyond the log), then Completed — which locks the session,
-- computes every discrepancy ONCE, and freezes it as rows in
-- `library_stock_verification_discrepancies`. That freeze matters: an
-- approver reviewing the session two days later sees exactly what was true
-- at Complete time, not a live recomputation that could have drifted (a book
-- returned in the meantime, say). Only Approve applies anything, one pass
-- over the frozen rows, under the session's own row lock.
--
-- Three discrepancy types actually mutate a copy (missing, unexpected_location,
-- recovered); four are informational only (wrong_library, unexpected_issued,
-- unexpected_lost_damaged, unrecognized_code) — real anomalies worth a
-- librarian's attention, but not ones this migration automates a decision
-- for. No new transaction types: 'transfer' and 'stock_adjustment' were
-- already reserved for this exact increment (0209's own comment: "transfer/
-- stock_adjustment (L9/L10)").
--
-- One new copy status: 'missing' — softer than 'lost'. Nobody is charged (no
-- loan is involved; a stock-take miss is not evidence of who took it), and
-- it's not final (the next verification may recover it). A copy stuck at
-- 'missing' can be written off or replaced through the exact same L9 screen
-- (`library_resolve_lost_damaged_copy`, widened below) — no new UI for that.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. One more copy status, one more numbering doc_type.                     */
/* -------------------------------------------------------------------------- */
alter table public.library_book_copies drop constraint if exists library_book_copies_status_check;
alter table public.library_book_copies add constraint library_book_copies_status_check
  check (status in (
    'available', 'issued', 'reserved', 'overdue',
    'lost', 'damaged', 'repair', 'archived', 'withdrawn', 'missing'
  ));

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode', 'library_transaction',
    'library_stock_verification'
  ));

create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',                   'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',               'APP',            '', 4, 1, 'school',         'never'),
      ('admission',                 'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',                   'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',                   'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',                    'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

/* -------------------------------------------------------------------------- */
/* 2. Sessions — the header.                                                 */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_stock_verification_sessions (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  session_number    text not null,
  library_id        uuid not null references public.libraries(id) on delete restrict,
  -- The subtree being verified. Null means the whole library — every at-rest
  -- copy in it, regardless of shelf. Set means a specific node (a Room, a
  -- Rack, ...) and everything under it, walked recursively at Complete time.
  location_id       uuid references public.library_locations(id) on delete restrict,
  status            text not null default 'open'
                       check (status in ('open', 'pending_approval', 'approved', 'rejected', 'cancelled')),
  notes             text,

  started_at        timestamptz not null default now(),
  started_by        uuid references public.profiles(id) on delete set null,
  completed_at      timestamptz,
  completed_by      uuid references public.profiles(id) on delete set null,
  -- Shared by approve/reject/cancel — one "this session was decided" event,
  -- whichever way it went. decision_remark is required only to reject or
  -- cancel (enforced in the RPCs, not here — an approval note is optional).
  decided_at        timestamptz,
  decided_by        uuid references public.profiles(id) on delete set null,
  decision_remark   text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (school_id, session_number)
);

comment on table public.library_stock_verification_sessions is
  'One physical stock-take exercise: scan freely while open, Complete freezes '
  'the discrepancy set, Approve is the only thing that ever adjusts a copy.';

create index if not exists idx_library_sv_sessions_library on public.library_stock_verification_sessions (library_id);
create index if not exists idx_library_sv_sessions_status on public.library_stock_verification_sessions (school_id, status);

drop trigger if exists trg_library_sv_sessions_touch on public.library_stock_verification_sessions;
create trigger trg_library_sv_sessions_touch before update on public.library_stock_verification_sessions
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('library_stock_verification_sessions', 'library');

/* -------------------------------------------------------------------------- */
/* 3. Scans — one append-only row per scan. No side effects beyond the log:  */
/*    classification happens once, at Complete, against the whole session.  */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_stock_verification_scans (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  session_id     uuid not null references public.library_stock_verification_sessions(id) on delete cascade,
  scanned_code   text not null,
  -- Null when the code matched no copy at all — kept as a row anyway (not
  -- silently dropped) so Complete can report it as 'unrecognized_code'.
  copy_id        uuid references public.library_book_copies(id) on delete set null,
  scanned_at     timestamptz not null default now(),
  scanned_by     uuid references public.profiles(id) on delete set null
);

comment on table public.library_stock_verification_scans is
  'One row per scan during a session. Written only by library_scan_stock_verification.';

create index if not exists idx_library_sv_scans_session on public.library_stock_verification_scans (session_id);
create index if not exists idx_library_sv_scans_copy on public.library_stock_verification_scans (copy_id) where copy_id is not null;

select public.apply_tenant_rls('library_stock_verification_scans', 'library');

drop trigger if exists trg_library_sv_scans_no_delete on public.library_stock_verification_scans;
create trigger trg_library_sv_scans_no_delete before delete on public.library_stock_verification_scans
  for each row execute function public.refuse_library_delete(
    'A scan is never deleted — it is what a Complete''d session''s discrepancies were computed from.');

/* -------------------------------------------------------------------------- */
/* 4. Discrepancies — the frozen rollup. One row per (copy, finding), written */
/*    once by library_complete_stock_verification_scan, read (never          */
/*    recomputed) by library_decide_stock_verification.                     */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_stock_verification_discrepancies (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,
  session_id            uuid not null references public.library_stock_verification_sessions(id) on delete cascade,
  discrepancy_type      text not null check (discrepancy_type in (
                           'missing', 'unexpected_location', 'recovered',
                           'wrong_library', 'unexpected_issued', 'unexpected_lost_damaged',
                           'unrecognized_code'
                         )),
  copy_id               uuid references public.library_book_copies(id) on delete set null,
  book_id               uuid references public.library_books(id) on delete set null,
  expected_location_id  uuid references public.library_locations(id) on delete set null,
  observed_location_id  uuid references public.library_locations(id) on delete set null,
  notes                 text,
  created_at            timestamptz not null default now()
);

comment on table public.library_stock_verification_discrepancies is
  'A frozen finding from one session, written once at Complete. Only '
  'missing/unexpected_location/recovered are ever applied to a copy, and only '
  'at Approve — the rest are informational (wrong_library, unexpected_issued, '
  'unexpected_lost_damaged, unrecognized_code).';

create index if not exists idx_library_sv_discrepancies_session on public.library_stock_verification_discrepancies (session_id);
create index if not exists idx_library_sv_discrepancies_copy on public.library_stock_verification_discrepancies (copy_id) where copy_id is not null;

select public.apply_tenant_rls('library_stock_verification_discrepancies', 'library');

drop trigger if exists trg_library_sv_sessions_no_delete on public.library_stock_verification_sessions;
create trigger trg_library_sv_sessions_no_delete before delete on public.library_stock_verification_sessions
  for each row execute function public.refuse_library_delete(
    'A stock verification session is never deleted — cancel it while open, or leave a decided one as the record of what was found.');

drop trigger if exists trg_library_sv_discrepancies_no_delete on public.library_stock_verification_discrepancies;
create trigger trg_library_sv_discrepancies_no_delete before delete on public.library_stock_verification_discrepancies
  for each row execute function public.refuse_library_delete(
    'A frozen discrepancy is never deleted — it is the record of what Approve acted on.');

/* -------------------------------------------------------------------------- */
/* 5. Start a session.                                                       */
/* -------------------------------------------------------------------------- */
create or replace function public.library_start_stock_verification_session(
  p_school_id uuid, p_library_id uuid, p_location_id uuid, p_notes text, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_number text;
  v_id     uuid;
begin
  if not exists (select 1 from public.libraries where id = p_library_id and school_id = p_school_id) then
    raise exception 'Library not found.';
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.library_locations
     where id = p_location_id and school_id = p_school_id and library_id = p_library_id
  ) then
    raise exception 'That location does not belong to the chosen library.';
  end if;

  v_number := public.next_series_no(p_school_id, 'library_stock_verification');

  insert into public.library_stock_verification_sessions
    (school_id, session_number, library_id, location_id, notes, started_by)
  values (p_school_id, v_number, p_library_id, p_location_id, p_notes, p_performed_by)
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.library_start_stock_verification_session(uuid, uuid, uuid, text, uuid) from public, anon;
grant execute on function public.library_start_stock_verification_session(uuid, uuid, uuid, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Scan — resolves the code server-side (never trusts a client-resolved   */
/*    copy_id), logs the line, returns enough for immediate UI feedback.     */
/* -------------------------------------------------------------------------- */
create or replace function public.library_scan_stock_verification(
  p_session_id uuid, p_school_id uuid, p_code text, p_performed_by uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_copy   public.library_book_copies;
  v_book   public.library_books;
begin
  select status into v_status from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if v_status is null then
    raise exception 'Verification session not found.';
  end if;
  if v_status <> 'open' then
    raise exception 'This session is no longer open to scanning.';
  end if;

  select * into v_copy from public.library_book_copies
   where school_id = p_school_id and (barcode = p_code or accession_number = p_code)
   limit 1;

  if v_copy.id is not null then
    select * into v_book from public.library_books where id = v_copy.book_id;
  end if;

  insert into public.library_stock_verification_scans
    (school_id, session_id, scanned_code, copy_id, scanned_by)
  values (p_school_id, p_session_id, p_code, v_copy.id, p_performed_by);

  return jsonb_build_object(
    'matched', v_copy.id is not null,
    'copy_id', v_copy.id,
    'book_title', v_book.title,
    'status', v_copy.status,
    'same_library', v_copy.id is not null and v_copy.library_id = (
      select library_id from public.library_stock_verification_sessions where id = p_session_id
    )
  );
end $$;

revoke all on function public.library_scan_stock_verification(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.library_scan_stock_verification(uuid, uuid, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Complete scanning — computes and freezes the entire discrepancy set    */
/*    exactly once. Nothing here touches a copy; see §8 for the only place   */
/*    that does.                                                             */
/* -------------------------------------------------------------------------- */
create or replace function public.library_complete_stock_verification_scan(
  p_session_id uuid, p_school_id uuid, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_session   public.library_stock_verification_sessions;
  v_scope_ids uuid[];
  v_copy      record;
begin
  select * into v_session from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Verification session not found.';
  end if;
  if v_session.status <> 'open' then
    raise exception 'Only an open session can be completed.';
  end if;

  if v_session.location_id is not null then
    with recursive scope as (
      select id from public.library_locations where id = v_session.location_id
      union all
      select l.id from public.library_locations l join scope s on l.parent_id = s.id
    )
    select array_agg(id) into v_scope_ids from scope;
  end if;

  -- Missing: at-rest, in scope, never scanned in this session.
  insert into public.library_stock_verification_discrepancies
    (school_id, session_id, discrepancy_type, copy_id, book_id, expected_location_id)
  select p_school_id, p_session_id, 'missing', c.id, c.book_id, c.location_id
    from public.library_book_copies c
   where c.school_id = p_school_id
     and c.library_id = v_session.library_id
     and c.status in ('available', 'reserved', 'repair', 'missing')
     and (v_scope_ids is null or c.location_id = any(v_scope_ids))
     and not exists (
       select 1 from public.library_stock_verification_scans s
        where s.session_id = p_session_id and s.copy_id = c.id
     );

  -- Found copies, classified. distinct: a copy scanned twice is one finding.
  for v_copy in
    select distinct c.id, c.book_id, c.library_id, c.status, c.location_id
      from public.library_stock_verification_scans s
      join public.library_book_copies c on c.id = s.copy_id
     where s.session_id = p_session_id and s.copy_id is not null
  loop
    if v_copy.library_id <> v_session.library_id then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'wrong_library', v_copy.id, v_copy.book_id);
      continue;
    end if;

    if v_session.location_id is not null
       and (v_copy.location_id is null or not (v_copy.location_id = any(v_scope_ids))) then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id, expected_location_id, observed_location_id)
      values
        (p_school_id, p_session_id, 'unexpected_location', v_copy.id, v_copy.book_id,
         v_copy.location_id, v_session.location_id);
    end if;

    if v_copy.status = 'missing' then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'recovered', v_copy.id, v_copy.book_id);
    elsif v_copy.status = 'issued' then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'unexpected_issued', v_copy.id, v_copy.book_id);
    elsif v_copy.status in ('lost', 'damaged') then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'unexpected_lost_damaged', v_copy.id, v_copy.book_id);
    end if;
  end loop;

  -- Unrecognized scans: informational only, deduped by code.
  insert into public.library_stock_verification_discrepancies
    (school_id, session_id, discrepancy_type, notes)
  select distinct p_school_id, p_session_id, 'unrecognized_code', s.scanned_code
    from public.library_stock_verification_scans s
   where s.session_id = p_session_id and s.copy_id is null;

  update public.library_stock_verification_sessions
     set status = 'pending_approval', completed_at = now(), completed_by = p_performed_by
   where id = p_session_id;

  return p_session_id;
end $$;

revoke all on function public.library_complete_stock_verification_scan(uuid, uuid, uuid) from public, anon;
grant execute on function public.library_complete_stock_verification_scan(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Decide — the only place a copy is ever actually touched by this        */
/*    increment. One pass over the frozen rows from §7, under the session's  */
/*    own lock. Rejecting applies nothing — the session stands as a record   */
/*    that a verification happened and was not acted on.                    */
/* -------------------------------------------------------------------------- */
create or replace function public.library_decide_stock_verification(
  p_session_id uuid, p_school_id uuid, p_decision text, p_performed_by uuid, p_remark text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_session public.library_stock_verification_sessions;
  v_d       record;
  v_txn_no  text;
begin
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Unknown decision: %', p_decision;
  end if;

  select * into v_session from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Verification session not found.';
  end if;
  if v_session.status <> 'pending_approval' then
    raise exception 'Only a session awaiting approval can be decided.';
  end if;
  if p_decision = 'rejected' and (p_remark is null or btrim(p_remark) = '') then
    raise exception 'A reason is required to reject.';
  end if;

  if p_decision = 'approved' then
    for v_d in
      select * from public.library_stock_verification_discrepancies where session_id = p_session_id
    loop
      if v_d.discrepancy_type = 'missing' then
        update public.library_book_copies set status = 'missing'
         where id = v_d.copy_id and status in ('available', 'reserved', 'repair');
        if found then
          v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
          insert into public.library_transactions
            (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
          values (p_school_id, v_txn_no, 'stock_adjustment', v_d.copy_id, v_d.book_id,
                  'Not found — ' || v_session.session_number, p_performed_by);
        end if;

      elsif v_d.discrepancy_type = 'unexpected_location' then
        update public.library_book_copies set location_id = v_d.observed_location_id
         where id = v_d.copy_id;
        v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
        insert into public.library_transactions
          (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
        values (p_school_id, v_txn_no, 'transfer', v_d.copy_id, v_d.book_id,
                'Relocated per stock verification ' || v_session.session_number, p_performed_by);

      elsif v_d.discrepancy_type = 'recovered' then
        update public.library_book_copies set status = 'available'
         where id = v_d.copy_id and status = 'missing';
        if found then
          v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
          insert into public.library_transactions
            (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
          values (p_school_id, v_txn_no, 'stock_adjustment', v_d.copy_id, v_d.book_id,
                  'Found — ' || v_session.session_number, p_performed_by);
        end if;
      end if;
      -- wrong_library / unexpected_issued / unexpected_lost_damaged / unrecognized_code: no automatic action.
    end loop;
  end if;

  update public.library_stock_verification_sessions
     set status = p_decision, decided_at = now(), decided_by = p_performed_by, decision_remark = p_remark
   where id = p_session_id;
end $$;

revoke all on function public.library_decide_stock_verification(uuid, uuid, text, uuid, text) from public, anon;
grant execute on function public.library_decide_stock_verification(uuid, uuid, text, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Cancel — only while still open, before anything has been frozen.       */
/* -------------------------------------------------------------------------- */
create or replace function public.library_cancel_stock_verification_session(
  p_session_id uuid, p_school_id uuid, p_performed_by uuid, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
begin
  select status into v_status from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if v_status is null then
    raise exception 'Verification session not found.';
  end if;
  if v_status <> 'open' then
    raise exception 'Only an open session can be cancelled.';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required to cancel.';
  end if;

  update public.library_stock_verification_sessions
     set status = 'cancelled', decided_at = now(), decided_by = p_performed_by, decision_remark = p_reason
   where id = p_session_id;
end $$;

revoke all on function public.library_cancel_stock_verification_session(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.library_cancel_stock_verification_session(uuid, uuid, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 10. Widen L9's resolve RPC: a stalled 'missing' copy writes off or        */
/*     replaces through the exact same screen, not a new one.               */
/* -------------------------------------------------------------------------- */
create or replace function public.library_resolve_lost_damaged_copy(
  p_school_id uuid, p_copy_id uuid, p_action text, p_notes text, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_copy   public.library_book_copies;
  v_new_id uuid;
  v_txn_no text;
begin
  if p_action not in ('write_off', 'replace') then
    raise exception 'Unknown action: %', p_action;
  end if;

  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;
  if v_copy.status not in ('lost', 'damaged', 'missing') then
    raise exception 'Only a copy already reported lost, damaged, or missing can be resolved.';
  end if;

  update public.library_book_copies set status = 'withdrawn' where id = p_copy_id;

  if p_action = 'replace' then
    insert into public.library_book_copies (school_id, book_id, library_id, location_id, condition, status)
    values (p_school_id, v_copy.book_id, v_copy.library_id, v_copy.location_id, 'new', 'available')
    returning id into v_new_id;

    update public.library_book_copies set replaced_by_copy_id = v_new_id where id = p_copy_id;
  end if;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
  values (
    p_school_id, v_txn_no, 'stock_adjustment', p_copy_id, v_copy.book_id,
    coalesce(p_notes, '') || (case when p_action = 'replace' then ' (replaced)' else ' (written off)' end),
    p_performed_by
  );

  return coalesce(v_new_id, p_copy_id);
end $$;

revoke all on function public.library_resolve_lost_damaged_copy(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.library_resolve_lost_damaged_copy(uuid, uuid, text, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 11. Display view — session with resolved names, for the list screen.     */
/* -------------------------------------------------------------------------- */
create or replace view public.vw_library_stock_verification_sessions as
select
  s.id, s.school_id, s.session_number, s.library_id, s.location_id, s.status, s.notes,
  s.started_at, s.started_by, s.completed_at, s.completed_by,
  s.decided_at, s.decided_by, s.decision_remark,
  l.library_name,
  loc.name as location_name,
  (select count(*) from public.library_stock_verification_scans sc where sc.session_id = s.id) as scan_count,
  (select count(*) from public.library_stock_verification_discrepancies d where d.session_id = s.id) as discrepancy_count
from public.library_stock_verification_sessions s
join public.libraries l on l.id = s.library_id
left join public.library_locations loc on loc.id = s.location_id;

grant select on public.vw_library_stock_verification_sessions to authenticated;

/* -------------------------------------------------------------------------- */
/* 12. Prove it                                                              */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school     uuid;
  v_session    uuid;
  v_library    uuid;
  v_room       uuid;
  v_rackA      uuid;
  v_rackB      uuid;
  v_bt         uuid;
  v_cat        uuid;
  v_lang       uuid;
  v_book       uuid;
  v_copyFound  uuid;
  v_copyMiss   uuid;
  v_copyWrongLoc uuid;
  v_copyIssuedOnShelf uuid;
  v_svSession  uuid;
  v_row        record;
  v_scan       jsonb;
begin
  insert into public.schools (name, code) values ('zz-probe-0215', 'zzp0215') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_locations (school_id, library_id, location_type, name, code)
    values (v_school, v_library, 'room', 'Room 1', 'R1') returning id into v_room;
  insert into public.library_locations (school_id, library_id, parent_id, location_type, name, code)
    values (v_school, v_library, v_room, 'rack', 'Rack A', 'R1-A') returning id into v_rackA;
  insert into public.library_locations (school_id, library_id, location_type, name, code)
    values (v_school, v_library, 'rack', 'Rack B (outside scope)', 'R2-B') returning id into v_rackB;

  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;
  insert into public.library_membership_types
    (school_id, name, max_books, loan_period_days, max_renewals, renewal_allowed, reservation_allowed, overdue_restriction)
    values (v_school, 'Student', 3, 14, 1, true, true, true);
  insert into public.library_issue_rules (school_id) values (v_school);

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  -- Found, in scope (under Rack A, under Room 1).
  insert into public.library_book_copies (school_id, book_id, library_id, location_id)
    values (v_school, v_book, v_library, v_rackA) returning id into v_copyFound;
  -- Expected (in scope) but never scanned -> missing.
  insert into public.library_book_copies (school_id, book_id, library_id, location_id)
    values (v_school, v_book, v_library, v_rackA) returning id into v_copyMiss;
  -- System says Rack B (outside the Room 1 scope), but gets scanned inside Room 1 -> unexpected_location.
  insert into public.library_book_copies (school_id, book_id, library_id, location_id)
    values (v_school, v_book, v_library, v_rackB) returning id into v_copyWrongLoc;
  -- Currently issued, but shows up in the scan anyway -> unexpected_issued, not 'missing'.
  insert into public.library_book_copies (school_id, book_id, library_id, location_id, status)
    values (v_school, v_book, v_library, v_rackA, 'issued') returning id into v_copyIssuedOnShelf;

  -- Start, scoped to Room 1.
  v_svSession := public.library_start_stock_verification_session(v_school, v_library, v_room, 'annual check', null);
  select * into v_row from public.library_stock_verification_sessions where id = v_svSession;
  if v_row.status <> 'open' then
    raise exception '0215: new session should be open, got %', v_row.status;
  end if;

  -- Scanning after Complete must be refused, so scan first.
  v_scan := public.library_scan_stock_verification(v_svSession, v_school, (
    select barcode from public.library_book_copies where id = v_copyFound), null);
  if not (v_scan ->> 'matched')::boolean then
    raise exception '0215: a known barcode should resolve to a match';
  end if;
  perform public.library_scan_stock_verification(v_svSession, v_school, (
    select barcode from public.library_book_copies where id = v_copyWrongLoc), null);
  perform public.library_scan_stock_verification(v_svSession, v_school, (
    select barcode from public.library_book_copies where id = v_copyIssuedOnShelf), null);
  -- An unrecognized code.
  v_scan := public.library_scan_stock_verification(v_svSession, v_school, 'NOT-A-REAL-CODE', null);
  if (v_scan ->> 'matched')::boolean then
    raise exception '0215: an unknown code should not match anything';
  end if;

  if (select count(*) from public.library_stock_verification_scans where session_id = v_svSession) <> 4 then
    raise exception '0215: expected 4 scan lines logged';
  end if;

  -- Complete: freeze the discrepancy set.
  perform public.library_complete_stock_verification_scan(v_svSession, v_school, null);
  select * into v_row from public.library_stock_verification_sessions where id = v_svSession;
  if v_row.status <> 'pending_approval' then
    raise exception '0215: completed session should be pending_approval, got %', v_row.status;
  end if;

  -- Scanning a completed session must be refused.
  begin
    perform public.library_scan_stock_verification(v_svSession, v_school, 'X', null);
    raise exception '0215: scanning a non-open session was not refused';
  exception when others then
    if sqlerrm not like '%no longer open%' then raise; end if;
  end;

  if not exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and discrepancy_type = 'missing' and copy_id = v_copyMiss
  ) then
    raise exception '0215: expected copyMiss to be flagged missing';
  end if;
  if not exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and discrepancy_type = 'unexpected_location' and copy_id = v_copyWrongLoc
       and observed_location_id = v_room
  ) then
    raise exception '0215: expected copyWrongLoc to be flagged unexpected_location, observed at the room scope';
  end if;
  if not exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and discrepancy_type = 'unexpected_issued' and copy_id = v_copyIssuedOnShelf
  ) then
    raise exception '0215: expected copyIssuedOnShelf to be flagged unexpected_issued';
  end if;
  if not exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and discrepancy_type = 'unrecognized_code' and notes = 'NOT-A-REAL-CODE'
  ) then
    raise exception '0215: expected the unknown code to be logged as unrecognized_code';
  end if;
  -- The found-in-place copy must NOT appear as any discrepancy.
  if exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and copy_id = v_copyFound
  ) then
    raise exception '0215: a cleanly-found, in-scope copy should not be a discrepancy';
  end if;

  -- Reject requires a reason.
  begin
    perform public.library_decide_stock_verification(v_svSession, v_school, 'rejected', null, null);
    raise exception '0215: rejecting with no reason was not refused';
  exception when others then
    if sqlerrm not like '%reason is required%' then raise; end if;
  end;

  -- Approve: apply the frozen findings.
  perform public.library_decide_stock_verification(v_svSession, v_school, 'approved', null, 'reviewed, looks right');
  if (select status from public.library_book_copies where id = v_copyMiss) <> 'missing' then
    raise exception '0215: missing copy should now be status=missing';
  end if;
  if (select location_id from public.library_book_copies where id = v_copyWrongLoc) <> v_room then
    raise exception '0215: mislocated copy should be relocated to the scope location';
  end if;
  -- Issued copy is untouched — that discrepancy type is informational only.
  if (select status from public.library_book_copies where id = v_copyIssuedOnShelf) <> 'issued' then
    raise exception '0215: unexpected_issued must not itself change the copy''s status';
  end if;

  -- A copy stuck at 'missing' resolves through L9's existing screen (replace).
  if public.library_resolve_lost_damaged_copy(v_school, v_copyMiss, 'replace', 'gave up looking', null)
     = v_copyMiss then
    raise exception '0215: replacing a missing copy should return a NEW copy id';
  end if;
  if (select status from public.library_book_copies where id = v_copyMiss) <> 'withdrawn' then
    raise exception '0215: the old missing copy should now be withdrawn';
  end if;

  -- A decided session cannot be decided twice.
  begin
    perform public.library_decide_stock_verification(v_svSession, v_school, 'approved', null, 'again?');
    raise exception '0215: deciding an already-decided session was not refused';
  exception when others then
    if sqlerrm not like '%awaiting approval%' then raise; end if;
  end;

  -- A second session, whole-library (no location scope): scanning a copy
  -- that is currently 'missing' should recover it back to 'available'.
  insert into public.library_book_copies (school_id, book_id, library_id, status)
    values (v_school, v_book, v_library, 'missing') returning id into v_copyMiss;
  v_svSession := public.library_start_stock_verification_session(v_school, v_library, null, null, null);
  perform public.library_scan_stock_verification(v_svSession, v_school, (
    select barcode from public.library_book_copies where id = v_copyMiss), null);
  perform public.library_complete_stock_verification_scan(v_svSession, v_school, null);
  if not exists (
    select 1 from public.library_stock_verification_discrepancies
     where session_id = v_svSession and discrepancy_type = 'recovered' and copy_id = v_copyMiss
  ) then
    raise exception '0215: expected the missing copy to be flagged recovered once scanned';
  end if;
  perform public.library_decide_stock_verification(v_svSession, v_school, 'approved', null, null);
  if (select status from public.library_book_copies where id = v_copyMiss) <> 'available' then
    raise exception '0215: a recovered copy should be available again after approval';
  end if;

  -- A third session can be cancelled while still open, before anything scanned.
  v_svSession := public.library_start_stock_verification_session(v_school, v_library, null, null, null);
  begin
    perform public.library_cancel_stock_verification_session(v_svSession, v_school, null, null);
    raise exception '0215: cancelling with no reason was not refused';
  exception when others then
    if sqlerrm not like '%reason is required%' then raise; end if;
  end;
  perform public.library_cancel_stock_verification_session(v_svSession, v_school, null, 'started by mistake');
  if (select status from public.library_stock_verification_sessions where id = v_svSession) <> 'cancelled' then
    raise exception '0215: session should be cancelled';
  end if;
  begin
    perform public.library_scan_stock_verification(v_svSession, v_school, 'X', null);
    raise exception '0215: scanning a cancelled session was not refused';
  exception when others then
    if sqlerrm not like '%no longer open%' then raise; end if;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

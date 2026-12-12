-- =============================================================================
-- 0480 — a queued email can carry a file
--
-- ── Why OI-10 stopped moving without this ───────────────────────────────────
-- Nine of the eleven files that still send inline can be converted with what
-- `message_outbox` already holds. Two cannot, and both for the same reason:
--
--     src/features/communication/deliver.ts              a campaign's attachments
--     src/app/api/attendance/report-dispatch/route.ts    a generated workbook
--
-- `deliver.ts` is the one SCALE-PLAN calls "the big one" — a clerk pressing Send
-- to twelve hundred families is twelve hundred sequential gateway calls inside
-- one request — and a campaign may carry files. Queue the message without them
-- and the parent gets the circular with the circular missing, which is worse
-- than the bug being fixed. So the queue learns to carry them first.
--
-- ── Paths, never bytes ──────────────────────────────────────────────────────
-- What goes in this column is exactly what `communications.attachments` already
-- holds: `[{path, name, size, type}]`, where `path` addresses an object in
-- storage. The bytes stay there.
--
-- Holding bytes here instead would put a 2 MB circular in four hundred rows —
-- eight hundred megabytes of queue for one campaign — and `message_outbox` is
-- partitioned by month, so those megabytes would still be on disk long after
-- the message was delivered. `features/communication/attachments.ts` already
-- downloads a path set ONCE per campaign and attaches it from memory; the drain
-- does the same per pass.
--
-- ── Why there is no `channel = 'email'` constraint ──────────────────────────
-- It is the obvious invariant and it would be wrong. `finish_outbox_batch`
-- implements the 0440 fallback by rewriting a row IN PLACE — channel, body and
-- registration all swapped to the fallback — so an email row that falls back to
-- SMS becomes an SMS row still holding the attachment list it was queued with. A
-- constraint here would refuse that update and strand the row.
--
-- The drain reads this column on the email branch only. For SMS and WhatsApp a
-- link is appended to the body instead, which is what `deliverSegmented` has
-- always done and what `message_log.preview` records.
-- =============================================================================

alter table public.message_outbox
  add column if not exists attachments jsonb;

comment on column public.message_outbox.attachments is
  'Storage paths, never bytes: [{path, name, size, type}], the same shape as '
  'communications.attachments. Read on the email branch of the drain; a link in '
  'the body is what the other channels get. See 0480.';

-- An object, a number, or a bare string here would each fail somewhere further
-- along and in a way that named the wrong thing. The shape is checked once,
-- here, where a bad write happens.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.message_outbox'::regclass
       and conname = 'message_outbox_attachments_is_array'
  ) then
    alter table public.message_outbox
      add constraint message_outbox_attachments_is_array
      check (attachments is null or jsonb_typeof(attachments) = 'array');
  end if;
end $$;

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_school uuid;
  v_id uuid;
  v_failed boolean := false;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'message_outbox'
       and column_name = 'attachments' and data_type = 'jsonb'
  ) then
    raise exception '0480: message_outbox.attachments is not there, or is not jsonb';
  end if;

  -- The column has to reach the PARTITIONS, not just the parent, or every
  -- insert would answer "column does not exist" at the leaf.
  if exists (
    select 1
      from pg_inherits i
      join pg_class c on c.oid = i.inhrelid
     where i.inhparent = 'public.message_outbox'::regclass
       and not exists (
         select 1 from pg_attribute a
          where a.attrelid = c.oid and a.attname = 'attachments' and not a.attisdropped
       )
  ) then
    raise exception '0480: a message_outbox partition did not get the column';
  end if;

  -- And the shape check actually refuses. Written against a real school so the
  -- tenant trigger and the foreign key are exercised too, then removed.
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0480 ok — column and constraint in place (no school to probe the check with)';
    return;
  end if;

  begin
    insert into public.message_outbox (school_id, channel, recipient, body, purpose, attachments)
    values (v_school, 'email', 'probe@example.invalid', '0480 probe', 'probe', '"not an array"'::jsonb);
    v_failed := true;
  exception when check_violation then
    null;  -- what should happen
  end;

  if v_failed then
    raise exception '0480: the attachments check accepted a bare string';
  end if;

  insert into public.message_outbox (school_id, channel, recipient, body, purpose, attachments, status)
  values (
    v_school, 'email', 'probe@example.invalid', '0480 probe', 'probe',
    '[{"path":"a/b.pdf","name":"b.pdf","size":1,"type":"application/pdf"}]'::jsonb,
    'skipped'
  )
  returning id into v_id;

  if (select jsonb_array_length(attachments) from public.message_outbox where id = v_id) <> 1 then
    raise exception '0480: the array did not come back as one element';
  end if;

  delete from public.message_outbox where id = v_id;

  raise notice '0480 ok — a queued email can carry a file list, and cannot carry a non-array';
end $$;

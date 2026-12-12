-- =============================================================================
-- 0059 — NAMED RECEIPT NUMBERING SEQUENCES.
--
-- ── What exists today ──────────────────────────────────────────────────────
-- One counter per school, three columns on `admission_settings`:
-- `receipt_prefix`, `receipt_next`, `number_padding`. Every receipt the school
-- raises draws from it, whichever template prints it.
--
-- That is not what schools do. A school with a junior and a senior wing numbers
-- them apart so the two offices can reconcile separately; a school that takes
-- transport money at a different desk wants TPT/25-26/0001 to run on its own
-- series. Handing them one counter means either one office's numbers appear in
-- the other's register, or they keep the second series in a paper book — which
-- is where the receipt they cannot find later comes from.
--
-- ── The model ──────────────────────────────────────────────────────────────
-- A named sequence is a row here. A receipt TEMPLATE points at one, which is
-- what the Add Template wizard's third step has been asking about since it was
-- built. So the series a receipt is numbered from is decided by the same
-- template that decides how it is printed, and "which office issued this" and
-- "what does its paper look like" stop being two unrelated settings.
--
-- ── Why the resolution lives in SQL ────────────────────────────────────────
-- The number is stamped by a trigger as the row is written — that is what makes
-- two clerks collecting at the same moment safe — so the database has to be
-- able to work out which template applies. The application needs the SAME
-- answer to print it. Two copies of that rule would drift, and the symptom of
-- drift is a receipt NUMBERED by one template and PRINTED by another, which
-- nobody would notice until an auditor asked why RCP and TPT numbers were
-- interleaved. `receipt_template_for` below is the single copy; the print path
-- calls it too.
-- =============================================================================

create table if not exists public.fee_number_sequences (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  prefix      text not null default 'RCP',

  -- `next_number`, not `next`: the latter reads fine in English and badly in
  -- every query that has to quote it.
  next_number int  not null default 1 check (next_number >= 1),
  padding     int  not null default 4 check (padding between 1 and 10),

  -- The series used when a receipt's template names none, and by every receipt
  -- raised before a school designs any template at all.
  is_default  boolean not null default false,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (school_id, name),
  -- Same alphabet the application's schema enforces, so a prefix cannot smuggle
  -- a `%` or `_` into the LIKE the "already issued" guard runs.
  constraint fee_number_sequences_prefix_format check (prefix ~ '^[A-Za-z0-9/-]+$')
);

-- One default per school. A partial unique index rather than application logic,
-- because "which series does an unmapped receipt use" must have exactly one
-- answer at the moment the trigger asks, not eventually.
create unique index if not exists fee_number_sequences_one_default
  on public.fee_number_sequences (school_id) where is_default;

create index if not exists idx_fee_sequences_school
  on public.fee_number_sequences (school_id, name);

drop trigger if exists trg_fee_sequences_touch on public.fee_number_sequences;
create trigger trg_fee_sequences_touch before update on public.fee_number_sequences
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('fee_number_sequences', 'fees');

-- -----------------------------------------------------------------------------
-- Which series a receipt template draws from.
--
-- On `document_templates` even though only `kind = 'receipt'` can use it: that
-- table already carries `stage`, which only an admission form uses, for the
-- same reason. A side table would mean a join on every print and a second place
-- for the link to go missing.
--
-- `on delete set null` — deleting a sequence must not delete the design that
-- referenced it. The template falls back to the school default, which is the
-- behaviour it had before anybody made a sequence.
-- -----------------------------------------------------------------------------
alter table public.document_templates
  add column if not exists sequence_id uuid
    references public.fee_number_sequences(id) on delete set null;

-- -----------------------------------------------------------------------------
-- The one copy of "which receipt template applies here".
--
-- Ranking, not a chain of ifs, so the tie-break is written down:
--   0  mapped to this class          — an explicit decision
--   1  mapped to no class at all     — the school-wide default the mapping
--                                      dialog promises in its own words
--   2  mapped only to OTHER classes  — excluded entirely, never a fallback
-- and `name` breaks a tie between two templates of equal rank so the answer is
-- stable rather than whatever the planner returned first.
--
-- A template with an empty design is skipped: it would number a receipt into a
-- series and then print on the built-in layout.
-- -----------------------------------------------------------------------------
create or replace function public.receipt_template_for(p_school_id uuid, p_class_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select ranked.id
    from (
      select t.id,
             t.name,
             case
               when p_class_id is not null and exists (
                 select 1 from public.document_template_classes m
                  where m.template_id = t.id and m.class_id = p_class_id
               ) then 0
               when not exists (
                 select 1 from public.document_template_classes m
                  where m.template_id = t.id
               ) then 1
               else 2
             end as rank
        from public.document_templates t
       where t.school_id = p_school_id
         and t.kind = 'receipt'
         and t.is_active
         and length(btrim(t.html)) > 0
    ) ranked
   where ranked.rank < 2
   order by ranked.rank, ranked.name
   limit 1
$$;

revoke all on function public.receipt_template_for(uuid, uuid) from public, anon;
grant execute on function public.receipt_template_for(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Allocate the next receipt number.
--
-- The `update … returning` is what makes this safe under concurrency: the row
-- is locked for the duration, so two clerks pressing Collect at the same moment
-- take two different numbers rather than both reading the same one.
--
-- The fallback to `next_admission_number` is not tidiness. Every school running
-- today has receipts numbered from `admission_settings` and no sequences at
-- all; if this returned null or raised for them, the fee counter would stop.
-- A school that never opens the numbering screen must not be able to tell this
-- migration happened.
-- -----------------------------------------------------------------------------
create or replace function public.next_fee_receipt_no(p_school_id uuid, p_class_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_sequence uuid;
  v_next     int;
  v_prefix   text;
  v_pad      int;
begin
  select t.sequence_id
    into v_sequence
    from public.document_templates t
   where t.id = public.receipt_template_for(p_school_id, p_class_id);

  if v_sequence is null then
    select s.id into v_sequence
      from public.fee_number_sequences s
     where s.school_id = p_school_id and s.is_default
     limit 1;
  end if;

  if v_sequence is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  update public.fee_number_sequences
     set next_number = next_number + 1, updated_at = now()
   where id = v_sequence and school_id = p_school_id
   returning next_number - 1, prefix, padding
        into v_next, v_prefix, v_pad;

  -- The sequence vanished between the two statements: something deleted it
  -- mid-collection. Falling back beats handing the parent nothing.
  if v_next is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $$;

revoke all on function public.next_fee_receipt_no(uuid, uuid) from public, anon;
grant execute on function public.next_fee_receipt_no(uuid, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- The trigger now asks the sequence resolver instead of the single counter.
-- 0006 introduced this function and nothing has redefined it since; this is the
-- highest definition.
-- -----------------------------------------------------------------------------
create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    new.receipt_no := public.next_fee_receipt_no(new.school_id, new.class_id);
  end if;
  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Self-verification.
--
-- Catalogue only, and deliberately so. A do-block runs as the migration OWNER,
-- for whom RLS is not enforced and whose session is nothing like a clerk's, so
-- a behavioural check written here proves the least interesting half — see the
-- 0027–0029 episode, where three migrations shipped a trigger that was broken
-- for every real request while their own verification passed.
--
-- Worse for this one: `supabase db push` reports a failing do-block as
-- "Failed to execute statement: 14" and swallows the message the block raised,
-- so a behavioural assertion here fails *illegibly*. What that costs is an
-- afternoon guessing which of nine checks broke.
--
-- The behaviour — which template wins, which series a receipt takes, that two
-- clerks cannot take the same number — is proven by scripts/ci/receipt-
-- numbering.mjs, which runs against the live database and prints what failed.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
begin
  select string_agg(needed.what, ', ')
    into v_missing
    from (values
            ('function receipt_template_for'),
            ('function next_fee_receipt_no'),
            ('table fee_number_sequences'),
            ('column document_templates.sequence_id'),
            ('index fee_number_sequences_one_default')
         ) as needed(what)
   where case needed.what
     when 'function receipt_template_for' then
       to_regprocedure('public.receipt_template_for(uuid, uuid)') is null
     when 'function next_fee_receipt_no' then
       to_regprocedure('public.next_fee_receipt_no(uuid, uuid)') is null
     when 'table fee_number_sequences' then
       to_regclass('public.fee_number_sequences') is null
     when 'column document_templates.sequence_id' then
       not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'document_templates'
                      and column_name = 'sequence_id')
     when 'index fee_number_sequences_one_default' then
       to_regclass('public.fee_number_sequences_one_default') is null
   end;

  if v_missing is not null then
    raise exception '0059: not applied: %', v_missing;
  end if;

  -- The trigger must actually be calling the new allocator; leaving it on the
  -- old one would apply cleanly and silently ignore every sequence a school
  -- ever creates.
  if not exists (
    select 1 from pg_proc
     where proname = 'assign_receipt_no'
       and prosrc like '%next_fee_receipt_no%'
  ) then
    raise exception '0059: assign_receipt_no still calls the old allocator';
  end if;
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0062 — FEE CHALLANS.
--
-- ── What a challan is, and why it needs a table ────────────────────────────
-- A slip a parent carries to a bank: what is payable, by when, into which
-- account, in three copies — bank, school, student. The bank stamps them and
-- returns one, and the school reconciles.
--
-- Which is precisely why this cannot be printed and forgotten. A challan
-- carries a NUMBER, and a number that exists only on the paper in a parent's
-- hand is worse than no number at all: pressing print twice would produce two
-- documents claiming to be the same demand, and the stamped copy that comes
-- back would match nothing. So every challan issued is a row here, and the
-- number is stamped by a trigger as that row is written — the same mechanism,
-- and the same reason, as `fee_receipts`.
--
-- ── What this migration does NOT do ────────────────────────────────────────
-- There is no reconciliation yet: `status` starts at 'issued' and nothing moves
-- it. Marking a challan paid when the bank statement arrives, and matching it to
-- a receipt, is the next piece. The column exists now because adding it later
-- would mean backfilling a value for every challan already issued, and the
-- honest value for those is 'issued' — which is what this stores.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The kind, and the fee module's ownership of it.
-- -----------------------------------------------------------------------------
alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan'));

-- 0061 put the list in one place precisely so a fourth fee document would be a
-- one-line change rather than a hunt through twelve policies.
create or replace function public.is_fee_document(p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind in ('receipt', 'fee_paid_certificate', 'fee_due_certificate', 'fee_challan')
$$;

-- -----------------------------------------------------------------------------
-- "Which template applies here", generalised to any kind.
--
-- 0059 wrote this ranking for receipts, where it has to be in SQL because the
-- numbering trigger needs it. A challan is numbered by a trigger too, so it
-- needs the same answer — and a third copy of the ranking is how the two drift.
-- `receipt_template_for` now calls this and keeps its name, because the
-- receipt-numbering trigger and the print path both refer to it.
--
--   0  mapped to this class        — an explicit decision
--   1  mapped to no class at all   — the school-wide default
--   2  mapped only to OTHER classes — excluded, never a fallback
-- -----------------------------------------------------------------------------
create or replace function public.fee_document_template_for(
  p_school_id uuid, p_class_id uuid, p_kind text)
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
         and t.kind = p_kind
         and t.is_active
         and length(btrim(t.html)) > 0
    ) ranked
   where ranked.rank < 2
   order by ranked.rank, ranked.name
   limit 1
$$;

revoke all on function public.fee_document_template_for(uuid, uuid, text) from public, anon;
grant execute on function public.fee_document_template_for(uuid, uuid, text) to authenticated;

create or replace function public.receipt_template_for(p_school_id uuid, p_class_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select public.fee_document_template_for(p_school_id, p_class_id, 'receipt')
$$;

-- -----------------------------------------------------------------------------
-- The register.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_challans (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  student_id          uuid not null references public.students(id) on delete cascade,
  class_id            uuid references public.classes(id) on delete set null,

  challan_no          text,
  amount              numeric(12, 2) not null check (amount > 0),

  -- The date printed on the slip as the last day the bank should accept it.
  -- Null when the school prints an open-ended demand, which some do.
  valid_till          date,

  bank_account_id     uuid references public.bank_accounts(id) on delete set null,

  -- What it demanded, frozen at issue. A challan is a document handed over: it
  -- must still say what it said, even after the family part-pays and the live
  -- dues change underneath it.
  lines               jsonb not null default '[]'::jsonb,

  status              text not null default 'issued'
                        check (status in ('issued', 'paid', 'cancelled')),

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now()
);

-- Same shape as `fee_receipts_no_uq`: unique where present, so a row can exist
-- for the instant before the trigger stamps it.
create unique index if not exists fee_challans_no_uq
  on public.fee_challans (school_id, challan_no)
  where challan_no is not null;

create index if not exists idx_challans_student
  on public.fee_challans (student_id, created_at desc);
create index if not exists idx_challans_school
  on public.fee_challans (school_id, created_at desc);

select public.apply_tenant_rls('fee_challans', 'fees');

-- -----------------------------------------------------------------------------
-- The number.
--
-- Identical in structure to `next_fee_receipt_no`: the challan template's own
-- series, else the school default series, else the per-school counter on
-- `admission_settings`. The `update … returning` is what makes it safe when two
-- clerks print at once.
--
-- A school with no series at all shares the receipt counter, which is not ideal
-- and is also exactly what it asked for by not making a series: one run of
-- numbers, in issue order, is better than two documents both called RCP0042.
-- -----------------------------------------------------------------------------
create or replace function public.next_fee_challan_no(p_school_id uuid, p_class_id uuid)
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
   where t.id = public.fee_document_template_for(p_school_id, p_class_id, 'fee_challan');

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

  if v_next is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $$;

revoke all on function public.next_fee_challan_no(uuid, uuid) from public, anon;
grant execute on function public.next_fee_challan_no(uuid, uuid) to authenticated;

create or replace function public.assign_challan_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.challan_no is null then
    new.challan_no := public.next_fee_challan_no(new.school_id, new.class_id);
  end if;
  return new;
end $$;

drop trigger if exists trg_challan_no on public.fee_challans;
create trigger trg_challan_no before insert on public.fee_challans
  for each row execute function public.assign_challan_no();

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only. `supabase db push` swallows the message a
-- failing do-block raises, so behaviour is proven by scripts/ci/receipt-
-- numbering.mjs against the live database instead.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.fee_challans') is null then
    raise exception '0062: fee_challans was not created';
  end if;

  if to_regprocedure('public.fee_document_template_for(uuid, uuid, text)') is null then
    raise exception '0062: the generalised resolver was not created';
  end if;

  -- `receipt_template_for` must now delegate; leaving the old body in place
  -- would apply cleanly and quietly keep two copies of the ranking.
  if not exists (
    select 1 from pg_proc
     where proname = 'receipt_template_for'
       and prosrc like '%fee_document_template_for%'
  ) then
    raise exception '0062: receipt_template_for still carries its own copy of the ranking';
  end if;

  if not exists (
    select 1 from pg_proc
     where proname = 'assign_challan_no' and prosrc like '%next_fee_challan_no%'
  ) then
    raise exception '0062: the challan trigger is not wired to the allocator';
  end if;

  if not (select public.is_fee_document('fee_challan')) then
    raise exception '0062: fee_challan is not recognised as a fee document';
  end if;
end $$;

notify pgrst, 'reload schema';

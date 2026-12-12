-- =============================================================================
-- 0180 — A FINE MAY NAME SEVERAL HEADS.
--
-- ── What one column could not say ──────────────────────────────────────────
-- `fee_fines.fee_type_id` has been a single nullable head since 0055, and null
-- has meant "every head". Two answers, and a school's real one is usually
-- neither:
--
--   "We fine late tuition and late transport. We do not fine late hostel —
--    those families are already paying for a room they have left."
--
-- Today that is two rules with the same name, the same amount, the same grace
-- and the same ceiling, kept in step by hand. When the committee raises the
-- late fee in November, somebody updates one of them.
--
-- So the head becomes a LIST. `fee_fine_heads` holds it, and empty keeps its
-- old meaning exactly: every head, which is what most schools want and what
-- they should not have to enumerate to get.
--
-- ── Why the old column is dropped rather than kept in step ─────────────────
-- Leaving `fee_type_id` beside the new table would give one question two
-- answers, and the engine would have to pick — which is the drift this module
-- has a comment about on nearly every screen. It is backfilled into the table
-- and dropped in the same transaction, so there is never a moment where both
-- exist and disagree.
--
-- ── The list narrows every mapping, not just head-mapping ──────────────────
-- A rule mapped to instalments of classes may also name heads, and then it
-- charges only those heads on those lines. That is a refinement of the same
-- question — "where does this land" — rather than a second one, and the
-- exclusivity guard is untouched: a (class, instalment) line still carries one
-- rule. A school needing DIFFERENT amounts per head on one line writes two
-- head-mapped rules, which is what that shape is for.
-- =============================================================================

create table if not exists public.fee_fine_heads (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  fine_id     uuid not null references public.fee_fines(id) on delete cascade,
  fee_type_id uuid not null references public.fee_types(id) on delete cascade,
  created_at  timestamptz not null default now(),

  unique (fine_id, fee_type_id)
);

comment on table public.fee_fine_heads is
  'The fee heads a fine attaches to. NO ROWS means every head — a school with '
  'one blanket late fee should not have to enumerate its heads to get it, and '
  'that is the meaning fee_fines.fee_type_id carried as null before 0180.';

create index if not exists idx_fee_fine_heads_fine
  on public.fee_fine_heads (fine_id);

-- What the fee card asks: every head mapping in this school.
create index if not exists idx_fee_fine_heads_school
  on public.fee_fine_heads (school_id);


-- -----------------------------------------------------------------------------
-- The backfill, before the column goes.
--
-- A rule naming one head becomes a rule naming a list of one. A rule naming
-- none had no rows to write and keeps meaning every head by having none.
-- -----------------------------------------------------------------------------
insert into public.fee_fine_heads (school_id, fine_id, fee_type_id)
select f.school_id, f.id, f.fee_type_id
  from public.fee_fines f
 where f.fee_type_id is not null
on conflict (fine_id, fee_type_id) do nothing;

do $$
declare
  v_missed int;
begin
  select count(*) into v_missed
    from public.fee_fines f
   where f.fee_type_id is not null
     and not exists (
       select 1 from public.fee_fine_heads h
        where h.fine_id = f.id and h.fee_type_id = f.fee_type_id
     );

  if v_missed > 0 then
    raise exception
      '0180: % fine rule(s) named a head that did not survive the backfill', v_missed;
  end if;
end $$;

alter table public.fee_fines drop column if exists fee_type_id;

-- 0179 held a bounce fine to `mapping_mode = 'fee_type'` and to the simple
-- types. That constraint named no column that has moved, but it is re-stated
-- rather than left to be read against a table shape it was written before.
alter table public.fee_fines drop constraint if exists fee_fines_bounce_is_simple;
alter table public.fee_fines
  add constraint fee_fines_bounce_is_simple
  check (
    fine_kind <> 'cheque_bounce'
    or (grace_days = 0 and mapping_mode = 'fee_type' and fine_type in ('fixed', 'percent'))
  );


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_fine_heads', 'fees',
   'The fee heads a fine attaches to. No rows means every head.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_fine_heads', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_type_a uuid;
  v_type_b uuid;
  v_fine   uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0180 probe', 'ZZ0180') returning id into v_school;

  insert into public.fee_types (school_id, name)
  values (v_school, '0180 tuition') returning id into v_type_a;

  insert into public.fee_types (school_id, name)
  values (v_school, '0180 transport') returning id into v_type_b;

  -- The column is gone, so nothing can still be writing to it.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_fines'
       and column_name = 'fee_type_id'
  ) then
    raise exception '0180: fee_fines still carries a single head column';
  end if;

  insert into public.fee_fines (school_id, name, fine_type, value)
  values (v_school, '0180 two heads', 'fixed', 50) returning id into v_fine;

  -- A rule with no heads is the blanket rule, and that is a legal state.
  if exists (select 1 from public.fee_fine_heads where fine_id = v_fine) then
    raise exception '0180: a new rule was born with heads it was never given';
  end if;

  insert into public.fee_fine_heads (school_id, fine_id, fee_type_id)
  values (v_school, v_fine, v_type_a), (v_school, v_fine, v_type_b);

  if (select count(*) from public.fee_fine_heads where fine_id = v_fine) <> 2 then
    raise exception '0180: a rule could not name two heads';
  end if;

  -- The same head twice is one fact stated twice.
  begin
    insert into public.fee_fine_heads (school_id, fine_id, fee_type_id)
    values (v_school, v_fine, v_type_a);
    raise exception '0180: one head was named twice on one rule';
  exception when unique_violation then null;
  end;

  -- A head is retired, never deleted (0126), and retiring one LEAVES it on the
  -- rules that named it. It charges nothing meanwhile — a retired head bills no
  -- lines — and restoring it restores what the school meant, which dropping the
  -- row would have quietly thrown away.
  update public.fee_types set archived_at = now() where id = v_type_b;

  if (select count(*) from public.fee_fine_heads where fine_id = v_fine) <> 2 then
    raise exception '0180: retiring a head silently unpicked a fine rule';
  end if;

  -- The cascade is still the honest declaration: if a head ever could be
  -- deleted, a fine must not be left pointing at nothing.
  if not exists (
    select 1 from information_schema.referential_constraints rc
      join information_schema.key_column_usage k
        on k.constraint_name = rc.constraint_name
     where k.table_name = 'fee_fine_heads'
       and k.column_name = 'fee_type_id'
       and rc.delete_rule = 'CASCADE'
  ) then
    raise exception '0180: a fine could be left naming a head that no longer exists';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

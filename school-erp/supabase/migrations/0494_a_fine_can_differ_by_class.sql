-- =============================================================================
-- 0494 — A FINE CAN DIFFER BY CLASS.
--
-- 0178 gave a fine a map: it can name instalments of named classes, or whole
-- classes, or a head and every class that charges it. What it still cannot say
-- is the sentence almost every school says next:
--
--   "Ten rupees a day for the seniors, five for the primary."
--   "The same late fee everywhere, except we do not fine LKG at all."
--
-- Today both of those mean building a SECOND rule — a second name, a second
-- type, a second grace period, a second ceiling, a second effective date — and
-- then splitting the class map between the two so neither claims the other's
-- lines. A school with four rate bands keeps four rules that are the same rule
-- with a different number in it, and the day the grace period changes it has to
-- be changed four times or the bands quietly disagree.
--
-- Worse, the door is often shut before a school knows it wants it.
-- `fee_settings.options->fine->charge_on` decides whether a rule may be pointed
-- at classes at all, and it LOCKS the moment any live rule exists (0178). A
-- school that wrote one blanket late fee in April and discovers in July that
-- its senior classes need a different rate cannot get there without retiring
-- every rule it has.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- One table. A rule keeps its single name, type, grace and dates — the things
-- that are the same everywhere — and `fee_fine_class_rates` holds the one thing
-- that is not: what THIS class is charged, or that it is not charged at all.
--
--   value       The rate for this class, read exactly as `fee_fines.value` is
--               read — rupees on a flat or per-day rule, per cent on a
--               percentage one. Null means "whatever the rule says", which is
--               what every class means until somebody says otherwise.
--
--   max_amount  This class's ceiling. Null means the rule's own.
--
--   is_exempt   This class is not fined by this rule. Not expressible any other
--               way: a blanket head-mapped rule reaches every class that
--               charges the head, and there has never been a way to carve one
--               out short of abandoning head mapping altogether.
--
-- ── Why a table beside the map rather than columns on it ───────────────────
-- `fee_fine_targets` holds one row per class in `class` mode and one row per
-- LINE in `installment` mode. A rate put there would have to be written onto
-- every instalment of a class and kept in step across them, and the first time
-- a school added a fifth instalment half its rows would carry the old figure.
--
-- Keyed on the class alone, the rate is stated once and stays true however the
-- plan changes — and, the reason that matters most, it works in `fee_type` mode
-- too, where there are no target rows at all. A school with one blanket late
-- fee can now differ it by class without touching `charge_on`, which is the
-- lock that made this a support call rather than a setting.
--
-- ── Still computed, never stored ───────────────────────────────────────────
-- 0055's rule stands, and this does not bend it. What is stored here is the
-- RULE for a class. The figure is still derived from the due date and today,
-- every time it is asked for, so correcting a class's rate corrects every
-- figure it has produced.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The table.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_fine_class_rates (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  fine_id             uuid not null references public.fee_fines(id) on delete cascade,

  -- Session-scoped for the same reason the map is: a class belongs to a year,
  -- and 2026-27's Class VIII is a different row from 2025-26's. A rate written
  -- for one year must not repoint itself at the next.
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id            uuid not null,

  -- Null is NOT zero. Null is "this class has nothing special said about it",
  -- and it inherits the rule. Zero is a rate of nothing, which a school that
  -- wants a class spared should not have to write — `is_exempt` says that, and
  -- says it in a way the register can print.
  value               numeric(12,2) check (value is null or value >= 0),
  max_amount          numeric(12,2) check (max_amount is null or max_amount >= 0),

  is_exempt           boolean not null default false,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint fee_fine_class_rates_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade,

  -- A class spared is spared. Carrying a rate beside the exemption would leave
  -- two answers on one row, and the next reader of this table would have to
  -- guess which of them the school meant.
  constraint fee_fine_class_rates_exempt_is_alone
    check (not is_exempt or (value is null and max_amount is null)),

  -- A row that says nothing at all is a row somebody meant to fill in and did
  -- not. Refused rather than stored, because an empty override is invisible on
  -- every screen and indistinguishable from the class never having been touched
  -- — which is exactly the "it looked configured" failure this module is
  -- written against.
  constraint fee_fine_class_rates_says_something
    check (is_exempt or value is not null or max_amount is not null)
);

comment on table public.fee_fine_class_rates is
  'What ONE class is charged by a fine rule, when it differs from the rule''s '
  'own figures (0494). A class with no row here is charged the rule. Null '
  'columns inherit; is_exempt spares the class entirely.';

comment on column public.fee_fine_class_rates.value is
  'This class''s rate, read exactly as fee_fines.value is — rupees on a flat '
  'or per-day rule, per cent on a percentage one. Null inherits the rule.';

comment on column public.fee_fine_class_rates.max_amount is
  'This class''s ceiling on one instalment. Null inherits the rule''s ceiling, '
  'which may itself be null and therefore uncapped.';

comment on column public.fee_fine_class_rates.is_exempt is
  'This class is not fined by this rule at all. The only way to carve a class '
  'out of a head-mapped rule, which otherwise reaches every class that is '
  'billed the head.';


-- One statement per class, per rule, per year. Two rows would be two answers.
create unique index if not exists idx_fee_fine_class_rate_unique
  on public.fee_fine_class_rates (fine_id, academic_session_id, class_id);

-- What the editor and the fee card both ask: every rate this rule carries.
create index if not exists idx_fee_fine_class_rates_fine
  on public.fee_fine_class_rates (fine_id);

-- And what the dues register asks: every rate in this school, this year.
create index if not exists idx_fee_fine_class_rates_session
  on public.fee_fine_class_rates (school_id, academic_session_id);


-- -----------------------------------------------------------------------------
-- 2. A slab rule's rate is its bands, so a class cannot override it.
--
-- `fee_fine_slabs` carries a rate per day band. A single `value` on the class
-- would have nothing to replace — `lateFeeFor` never reads `fine.value` on a
-- slab rule — so a school typing one in would see a figure it had set being
-- ignored on every bill, which is the worst kind of setting to ship.
--
-- Exemption still applies: "we do not fine LKG" is a statement about the class,
-- not about how the rate climbs, and it means the same thing on every type.
-- -----------------------------------------------------------------------------
create or replace function public.check_fine_class_rate_shape()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_type text;
begin
  select f.fine_type into v_type
    from public.fee_fines f where f.id = new.fine_id;

  if v_type = 'slab' and (new.value is not null or new.max_amount is not null) then
    raise exception
      'A slab fine charges what its bands say, so a class cannot be given its own rate. Spare the class instead, or build a second rule for it.'
      using errcode = '23514';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_fine_class_rate_shape on public.fee_fine_class_rates;
create trigger trg_fine_class_rate_shape
  before insert or update on public.fee_fine_class_rates
  for each row execute function public.check_fine_class_rate_shape();


-- -----------------------------------------------------------------------------
-- 3. RLS. Read and written under `fees`, like every other fee table.
--
-- `apply_tenant_rls` regenerates policies wholesale (0061), so it is called for
-- the NEW table alone. Nothing else here gains or loses a column.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_fine_class_rates', 'fees',
   'What one class is charged by a fine rule, where it differs from the rule.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_fine_class_rates', 'fees');


-- -----------------------------------------------------------------------------
-- 4. `fee_config()` hands the rates over with everything else.
--
-- 0403 collapsed the fee configuration into one read and 0405 scoped it to a
-- year. A twelfth table read separately would put the second wave back — and
-- worse, it would put it back inside the class-dues loader, where it is paid
-- for once per class a clerk opens.
--
-- Only the new key is added. Every other line is 0405's, unchanged.
-- -----------------------------------------------------------------------------
create or replace function public.fee_config(
  p_session_id uuid,
  p_class_id   uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with fines as (
    select f.* from public.fee_fines f
     where f.is_active and f.archived_at is null
       and f.academic_session_id = p_session_id
  ),
  heads as (
    select t.* from public.fee_types t
     where t.academic_session_id = p_session_id
  )
  select jsonb_build_object(
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name))
        from public.student_fee_categories c
       where c.academic_session_id = p_session_id), '[]'::jsonb),

    'structures', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'category_id', s.category_id))
        from public.fee_structures s
       where s.academic_session_id = p_session_id
         and (p_class_id is null or s.class_id = p_class_id)), '[]'::jsonb),

    'types', coalesce((
      select jsonb_agg(to_jsonb(t.*)) from heads t), '[]'::jsonb),

    'type_categories', coalesce((
      select jsonb_agg(jsonb_build_object('fee_type_id', tc.fee_type_id, 'category_id', tc.category_id))
        from public.fee_type_categories tc
        join heads t on t.id = tc.fee_type_id), '[]'::jsonb),

    'session', (
      select jsonb_build_object('start_date', a.start_date, 'end_date', a.end_date)
        from public.academic_sessions a where a.id = p_session_id),

    'fines', coalesce((select jsonb_agg(to_jsonb(f.*)) from fines f), '[]'::jsonb),

    'fine_targets', coalesce((
      select jsonb_agg(to_jsonb(t.*))
        from public.fee_fine_targets t
        join fines f on f.id = t.fine_id
       where t.academic_session_id = p_session_id), '[]'::jsonb),

    /* 0494. Scoped to the class when one is given, for the same reason the
       price grid is: the dues register asks about one class and has no use for
       the other twenty rows. A null class means the whole year, which is what
       the module-wide screens ask for. */
    'fine_class_rates', coalesce((
      select jsonb_agg(to_jsonb(r.*))
        from public.fee_fine_class_rates r
        join fines f on f.id = r.fine_id
       where r.academic_session_id = p_session_id
         and (p_class_id is null or r.class_id = p_class_id)), '[]'::jsonb),

    'fine_slabs', coalesce((
      select jsonb_agg(to_jsonb(s.*) order by s.from_day)
        from public.fee_fine_slabs s
        join fines f on f.id = s.fine_id), '[]'::jsonb),

    'fine_heads', coalesce((
      select jsonb_agg(to_jsonb(h.*))
        from public.fee_fine_heads h
        join fines f on f.id = h.fine_id), '[]'::jsonb),

    'fine_due_dates', coalesce((
      select jsonb_agg(to_jsonb(d.*))
        from public.fee_fine_due_dates d
        join heads t on t.id = d.fee_type_id), '[]'::jsonb),

    'settings', (
      select jsonb_build_object('options', s.options, 'tax', s.tax)
        from public.fee_settings s
       where s.academic_session_id = p_session_id limit 1)
  );
$function$;

comment on function public.fee_config(uuid, uuid) is
  'The school''s fee configuration for ONE academic year — heads, categories, '
  'price grid, fines with their class-wise rates, and settings — in one read '
  'instead of twelve (0403, 0405, 0494). Security invoker: every table it '
  'touches keeps its own RLS.';


-- -----------------------------------------------------------------------------
-- 5. Verification.
--
-- Exercised, not read back from the catalogue. Every rule below is one an
-- `information_schema` check would pass while the constraint enforcing it did
-- nothing.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_fine    uuid;
  v_slab    uuid;
  v_ok      boolean;
begin
  insert into public.schools (name, code)
  values ('Probe 0494', 'ZZ0494') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0494', '2099-04-01', '2100-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'Probe VIII') returning id into v_class;

  insert into public.fee_fines (school_id, academic_session_id, name, fine_type, value)
  values (v_school, v_session, 'Probe late fee', 'daily', 10) returning id into v_fine;

  insert into public.fee_fines (school_id, academic_session_id, name, fine_type, value)
  values (v_school, v_session, 'Probe slab fee', 'slab', 0) returning id into v_slab;

  /* A rate is written and read back. */
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, value)
  values (v_school, v_fine, v_session, v_class, 25);

  select exists (
    select 1 from public.fee_fine_class_rates
     where fine_id = v_fine and class_id = v_class and value = 25) into v_ok;
  if not v_ok then raise exception '0494: a class rate did not store'; end if;

  /* One row per class per rule. */
  begin
    insert into public.fee_fine_class_rates
      (school_id, fine_id, academic_session_id, class_id, value)
    values (v_school, v_fine, v_session, v_class, 30);
    raise exception '0494: a second rate for the same class was accepted';
  exception when unique_violation then null;
  end;

  /* An exemption cannot also carry a rate. */
  begin
    update public.fee_fine_class_rates
       set is_exempt = true
     where fine_id = v_fine and class_id = v_class;
    raise exception '0494: an exemption kept its rate';
  exception when check_violation then null;
  end;

  /* But an exemption on its own is fine. */
  update public.fee_fine_class_rates
     set is_exempt = true, value = null, max_amount = null
   where fine_id = v_fine and class_id = v_class;

  /* A row that says nothing is refused. */
  begin
    update public.fee_fine_class_rates
       set is_exempt = false
     where fine_id = v_fine and class_id = v_class;
    raise exception '0494: an empty override was accepted';
  exception when check_violation then null;
  end;

  /* A slab rule takes no per-class rate. */
  begin
    insert into public.fee_fine_class_rates
      (school_id, fine_id, academic_session_id, class_id, value)
    values (v_school, v_slab, v_session, v_class, 15);
    raise exception '0494: a slab rule accepted a class rate';
  exception when check_violation then null;
  end;

  /* It does take an exemption. */
  insert into public.fee_fine_class_rates
    (school_id, fine_id, academic_session_id, class_id, is_exempt)
  values (v_school, v_slab, v_session, v_class, true);

  /* And `fee_config` hands them over. */
  if jsonb_array_length(
       (public.fee_config(v_session, v_class)) -> 'fine_class_rates') <> 2 then
    raise exception '0494: fee_config did not return the class rates';
  end if;

  /* 0286: a probe school cannot be plain-deleted — the fee tables refuse it. */
  perform public.purge_school(v_school);

  raise notice '0494 verified.';
end $$;

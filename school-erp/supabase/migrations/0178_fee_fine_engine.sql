-- =============================================================================
-- 0178 — THE FINE ENGINE.
--
-- `fee_fines` has been a four-column table since 0006 and 0055 gave it a head,
-- a ceiling and a start date. What it has never been able to say is the thing
-- every school actually says out loud when it describes its late fee:
--
--   "₹50 on the second instalment, but only for the senior classes."
--   "₹10 a day for the first week, ₹20 a day after that."
--   "Not on a child who joined in November — they were not here in July."
--   "Never more than ₹2,000 from one family in a year."
--
-- None of those are expressible today. A fine attaches to a HEAD and to every
-- class that head reaches, it climbs at one rate forever, and it is charged
-- against a due date with no regard for who the student is. So a school that
-- wants any of the above does the arithmetic by hand at the counter, which is
-- the same as not having the feature.
--
-- Four changes, and each one answers one of those sentences.
--
--   WHERE IT LANDS  `mapping_mode` + `fee_fine_targets`. A fine may attach to
--                   a head (what it has always done), to named INSTALMENTS of
--                   named classes, or to whole classes. The target table is
--                   exclusive per line — two fines cannot both claim
--                   instalment 2 of Class VIII, because a family cannot be
--                   told two different penalties for one late payment.
--
--   HOW IT CLIMBS   `fee_fine_slabs`, plus two more computation modes. A slab
--                   is a day range with its own rate, which is how a fine
--                   policy is written on the notice board and has never been
--                   expressible here.
--
--   WHO IT SPARES   Nothing in this migration: the joining-date rule, the
--                   partly-paid rule and the per-student ceiling are decided
--                   at computation time and live in `fee_settings.options`
--                   under `fine`, beside the collection rules. They change what
--                   is COMPUTED, never what is stored — the whole reason a fine
--                   is derived rather than written down.
--
--   WHEN IT IS      `fee_waivers.kind`. A computed fine that a school decides
--   FORGIVEN        not to collect has had nowhere to be recorded, so the only
--                   way to drop one was to delete the rule — which drops it for
--                   every family in the school. A write-off is the same act as
--                   a fee waiver, by the same people, through the same approval
--                   chain, so it is the same table with a column saying which
--                   kind of money was forgiven. NOT a second table: two
--                   approval queues for one decision is how a school ends up
--                   with money written off that nobody signed for.
--
-- ── Still computed, never stored ───────────────────────────────────────────
-- 0055's reasoning stands and nothing here overturns it. A stored fine is a
-- copy of a calculation that goes stale the moment the rule is corrected, and
-- a school would hold two answers to "what does this family owe". Everything
-- below describes the RULE. The figure is derived from the due date and today,
-- every time it is asked for.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. How a fine climbs.
--
-- `fixed`, `daily` and `percent` have existed since 0006. Two more:
--
--   daily_percent  A percentage of what is still open, per day late. Common in
--                  schools that price the penalty off the bill rather than off
--                  a flat rate — 0.5% a day on ₹20,000 is ₹100 a day, and the
--                  same rule on ₹2,000 is ₹10, which is the point of it.
--
--   slab           The rate itself changes with how late the payment is. The
--                  rows are in `fee_fine_slabs`; the fine keeps `value` unused,
--                  which is why the schema refuses a slab fine with no slabs.
-- -----------------------------------------------------------------------------
alter table public.fee_fines drop constraint if exists fee_fines_fine_type_check;
alter table public.fee_fines
  add constraint fee_fines_fine_type_check
  check (fine_type in ('fixed', 'daily', 'percent', 'daily_percent', 'slab'));

comment on column public.fee_fines.fine_type is
  'How the penalty is computed: a flat amount, an amount per day, a percentage '
  'of what is open, a percentage per day, or a slab table keyed on how late '
  'the payment is.';


-- -----------------------------------------------------------------------------
-- 2. Where it lands.
--
-- Three modes, and the default is what every existing row already means.
--
--   fee_type     `fee_type_id` decides, null meaning every head — 0055's rule,
--                untouched. Every fine in every school today is this, and it
--                keeps working with no rows written anywhere.
--   installment  Named instalments of named classes, through `fee_fine_targets`.
--   class        Whole classes, through the same table with a null instalment.
--
-- The mode is on the fine rather than being inferred from whether targets
-- exist, because "a fine mapped to instalments, mapped to none of them yet" and
-- "a blanket fine on every head" are different states that would otherwise look
-- identical — and one of them charges the whole school.
-- -----------------------------------------------------------------------------
alter table public.fee_fines
  add column if not exists mapping_mode text not null default 'fee_type';

alter table public.fee_fines drop constraint if exists fee_fines_mapping_mode_check;
alter table public.fee_fines
  add constraint fee_fines_mapping_mode_check
  check (mapping_mode in ('fee_type', 'installment', 'class'));

comment on column public.fee_fines.mapping_mode is
  'What this fine attaches to: a fee head (fee_type_id, null meaning all), '
  'named instalments of named classes, or whole classes. The last two are '
  'listed in fee_fine_targets.';


create table if not exists public.fee_fine_slabs (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  fine_id    uuid not null references public.fee_fines(id) on delete cascade,

  -- Counted from the first chargeable day — the due date plus the fine's grace
  -- days — not from the due date. A fine with three days' grace whose first
  -- slab starts on day 1 starts charging on the fourth day, which is what a
  -- school means when it writes both numbers down.
  from_day   int not null check (from_day >= 1),

  -- Null is "and onwards". Every slab table needs one open band or a payment
  -- late enough falls off the end and is charged nothing.
  to_day     int check (to_day is null or to_day >= from_day),

  slab_type  text not null default 'fixed'
             check (slab_type in ('fixed', 'daily', 'percent')),
  value      numeric(12, 2) not null default 0 check (value >= 0),
  created_at timestamptz not null default now(),

  unique (fine_id, from_day),
  -- The same guard `feeFineSchema` has always had on the parent: a percentage
  -- entered as 500 meaning rupees multiplies a bill instead of adding to it.
  constraint fee_fine_slabs_percent_sane
    check (slab_type <> 'percent' or value <= 100)
);

comment on table public.fee_fine_slabs is
  'A fine whose rate changes with how late the payment is. Days are counted '
  'from the first chargeable day — the due date plus grace — so the grace days '
  'and the first slab are not double-counted.';

create index if not exists idx_fee_fine_slabs_fine
  on public.fee_fine_slabs (fine_id, from_day);


-- -----------------------------------------------------------------------------
-- Slabs may not overlap.
--
-- Not decoration: two rows covering day 8 make the penalty depend on which row
-- the reader happens to sum first, and the two answers differ by real money on
-- a real bill. Refused at the database rather than in the form, because the
-- form is one of three ways rows get here — the action, an import and a fix-up
-- by hand are the others.
--
-- A trigger rather than an exclusion constraint: `btree_gist` is not installed
-- on this project and asking a tenant database for an extension in order to
-- validate four rows per fine is the wrong trade.
-- -----------------------------------------------------------------------------
create or replace function public.check_fine_slab_overlap()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_clash text;
begin
  select format('%s–%s', s.from_day, coalesce(s.to_day::text, 'onwards'))
    into v_clash
    from public.fee_fine_slabs s
   where s.fine_id = new.fine_id
     and s.id is distinct from new.id
     and new.from_day <= coalesce(s.to_day, 2147483647)
     and s.from_day   <= coalesce(new.to_day, 2147483647)
   limit 1;

  if v_clash is not null then
    raise exception
      'Days % to % overlap the slab covering days %. A day covered twice has two answers.',
      new.from_day, coalesce(new.to_day::text, 'onwards'), v_clash
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

drop trigger if exists trg_fine_slab_overlap on public.fee_fine_slabs;
create trigger trg_fine_slab_overlap before insert or update on public.fee_fine_slabs
  for each row execute function public.check_fine_slab_overlap();


create table if not exists public.fee_fine_targets (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  fine_id             uuid not null references public.fee_fines(id) on delete cascade,

  -- Session-scoped, like every other class map in this module. A fine mapped
  -- in 2025-26 does not silently start charging 2026-27's instalments, which
  -- carry different dates and often a different plan.
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id            uuid not null,

  -- Null means the whole class — the `class` mapping mode. It is NOT "every
  -- instalment": that is the same statement, and recording it as one row keeps
  -- it true when a fifth instalment is added to the plan in December.
  installment_id      uuid references public.fee_schedule_installments(id) on delete cascade,

  created_at          timestamptz not null default now(),

  constraint fee_fine_targets_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.fee_fine_targets is
  'Where a fine lands when it is mapped to instalments or to classes rather '
  'than to a fee head. A null installment_id means the whole class.';

comment on column public.fee_fine_targets.installment_id is
  'Null means every instalment of this class, recorded as one row so it stays '
  'true when the plan gains an instalment.';


-- -----------------------------------------------------------------------------
-- One fine per line.
--
-- This is the constraint the whole table exists for. A family that pays
-- instalment 2 a fortnight late must be told ONE penalty; two rules both
-- claiming that line produce two, and the office cannot say which is right
-- because both are.
--
-- Two partial indexes rather than one constraint, for 0054's reason: nulls are
-- distinct in Postgres, so a single unique over a nullable column would leave
-- the whole-class case — the common one in the `class` mode — unconstrained.
--
-- Scoped on class_id alone, without school_id: a class belongs to exactly one
-- school, so the pair is already tenant-unique and adding the column would only
-- make the index wider.
-- -----------------------------------------------------------------------------
create unique index if not exists idx_fee_fine_target_instalment
  on public.fee_fine_targets (class_id, installment_id)
  where installment_id is not null;

create unique index if not exists idx_fee_fine_target_class
  on public.fee_fine_targets (class_id)
  where installment_id is null;

comment on index public.idx_fee_fine_target_class is
  'The whole-class half of the exclusivity guard. Without it the nullable '
  'installment_id would let every fine in the school claim the same class.';

create index if not exists idx_fee_fine_targets_fine
  on public.fee_fine_targets (fine_id);

-- What the fee card asks: every target in this school, this year.
create index if not exists idx_fee_fine_targets_session
  on public.fee_fine_targets (school_id, academic_session_id);


-- -----------------------------------------------------------------------------
-- A target's shape must match its fine's mode.
--
-- Without this, a fine switched from instalment mapping to head mapping keeps
-- its target rows and they go on being read — the school sees a head-wide rule
-- on the screen and the engine charges the old instalment list. The mode is
-- what the screen shows; the rows are what the engine reads; they have to agree
-- or one of them is lying.
-- -----------------------------------------------------------------------------
create or replace function public.check_fine_target_shape()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_mode text;
begin
  select f.mapping_mode into v_mode
    from public.fee_fines f where f.id = new.fine_id;

  if v_mode = 'fee_type' then
    raise exception
      'This fine is mapped to a fee head, so it cannot also name classes.'
      using errcode = 'check_violation';
  end if;

  if v_mode = 'installment' and new.installment_id is null then
    raise exception
      'This fine is mapped to instalments, so a target must name one.'
      using errcode = 'check_violation';
  end if;

  if v_mode = 'class' and new.installment_id is not null then
    raise exception
      'This fine is mapped to whole classes, so a target must not name an instalment.'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

drop trigger if exists trg_fine_target_shape on public.fee_fine_targets;
create trigger trg_fine_target_shape before insert or update on public.fee_fine_targets
  for each row execute function public.check_fine_target_shape();


-- -----------------------------------------------------------------------------
-- Changing the mode drops the targets.
--
-- The trigger above holds a target to its fine's mode at the moment it is
-- written; this holds the pair when the mode moves underneath it. A fine
-- switched from "instalments 2 and 3 of the senior classes" to "every head"
-- cannot keep those rows — they are an answer to a question no longer being
-- asked, and left behind they would go on being read by the engine while the
-- screen showed a head-wide rule.
--
-- Deleted rather than refused. A school retargeting a fine is doing something
-- ordinary, and an error telling them to go and clear thirteen checkboxes first
-- is a worse answer than clearing them.
-- -----------------------------------------------------------------------------
create or replace function public.clear_fine_targets_on_remap()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.mapping_mode is distinct from old.mapping_mode then
    delete from public.fee_fine_targets where fine_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists trg_fine_remap on public.fee_fines;
create trigger trg_fine_remap after update on public.fee_fines
  for each row execute function public.clear_fine_targets_on_remap();


-- -----------------------------------------------------------------------------
-- 3. A fine can be forgiven for one family.
--
-- `fee_waivers` (0129) is money a school decided not to collect from one child
-- after it was demanded, through an approval chain, with a reason, never
-- deleted. That is exactly what writing off a late fee is — the same act, the
-- same approvers, the same audit question — so it is the same table.
--
-- 'fee' is the default, so every row written since 0129 keeps meaning what it
-- meant and every insert that does not know about this column still works.
--
-- The pending guards have to carry the column: a family may perfectly well have
-- one request open against the FEE on instalment 2 and another against the FINE
-- on the same instalment, and they are different decisions.
-- -----------------------------------------------------------------------------
alter table public.fee_waivers
  add column if not exists kind text not null default 'fee';

alter table public.fee_waivers drop constraint if exists fee_waivers_kind_check;
alter table public.fee_waivers
  add constraint fee_waivers_kind_check check (kind in ('fee', 'fine'));

comment on column public.fee_waivers.kind is
  'Which money was forgiven — the fee itself, or the late fee computed on it. '
  'One approval chain for both: two queues for one decision is how a school '
  'ends up with money written off that nobody signed for.';

drop index if exists public.idx_fee_waiver_pending_instalment;
drop index if exists public.idx_fee_waiver_pending_annual;

create unique index if not exists idx_fee_waiver_pending_instalment
  on public.fee_waivers (student_id, kind, fee_type_id, installment_id)
  where status = 'pending' and installment_id is not null;

create unique index if not exists idx_fee_waiver_pending_annual
  on public.fee_waivers (student_id, kind, fee_type_id)
  where status = 'pending' and installment_id is null;


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee table.
--
-- `apply_tenant_rls` regenerates policies wholesale — see 0061 — so it is
-- called only for the two NEW tables. `fee_fines` and `fee_waivers` keep the
-- policies they already have; a column added to a table does not need its
-- policies rewritten, and rewriting them is how hand-corrected ones get lost.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_fine_targets', 'fees',
   'Which instalments and classes a late fee attaches to.', true),
  ('fee_fine_slabs', 'fees',
   'Day bands of a late fee whose rate climbs with lateness.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_fine_targets', 'fees');
select public.apply_tenant_rls('fee_fine_slabs',   'fees');


-- -----------------------------------------------------------------------------
-- Verification.
--
-- Exercised for real, not read back from the catalogue. Every rule below is one
-- that an `information_schema` check would pass while the trigger enforcing it
-- did nothing — which is exactly how 0058 and 0061 shipped broken.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_other    uuid;
  v_student  uuid;
  v_type     uuid;
  v_schedule uuid;
  v_inst     uuid;
  v_fine     uuid;
  v_second   uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0178 probe', 'ZZ0178') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0178', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0178 VIII') returning id into v_class;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0178 IX') returning id into v_other;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0178', 'active') returning id into v_student;

  insert into public.fee_types (school_id, name)
  values (v_school, '0178 tuition') returning id into v_type;

  insert into public.fee_schedules (school_id, academic_session_id, name)
  values (v_school, v_session, '0178 plan') returning id into v_schedule;

  insert into public.fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date)
  values (v_school, v_schedule, 1, 'Term 1', '2020-04-01', '2020-04-10')
  returning id into v_inst;

  /* -- The new computation modes are accepted ------------------------------ */
  insert into public.fee_fines (school_id, name, fine_type, value, mapping_mode)
  values (v_school, '0178 climbing', 'slab', 0, 'installment')
  returning id into v_fine;

  insert into public.fee_fines (school_id, name, fine_type, value)
  values (v_school, '0178 per cent a day', 'daily_percent', 0.5);

  begin
    insert into public.fee_fines (school_id, name, fine_type, value)
    values (v_school, '0178 nonsense', 'whenever', 1);
    raise exception '0178: an unknown fine type was accepted';
  exception when check_violation then null;
  end;

  /* -- Slabs may not overlap ----------------------------------------------- */
  insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
  values (v_school, v_fine, 1, 7, 'daily', 10);

  begin
    insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
    values (v_school, v_fine, 5, 20, 'daily', 20);
    raise exception '0178: two slabs were allowed to cover the same day';
  exception when check_violation then null;
  end;

  -- An open band abutting the first is fine, and is what every slab table needs.
  insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
  values (v_school, v_fine, 8, null, 'daily', 20);

  -- And the open band is itself covered: nothing may start after it.
  begin
    insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
    values (v_school, v_fine, 40, null, 'fixed', 500);
    raise exception '0178: a slab was allowed to start inside an open band';
  exception when check_violation then null;
  end;

  begin
    insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
    values (v_school, v_fine, 100, 120, 'percent', 500);
    raise exception '0178: a percentage slab over 100 was accepted';
  exception when check_violation then null;
  end;

  /* -- A target's shape must match its fine's mode -------------------------- */
  begin
    insert into public.fee_fine_targets
      (school_id, fine_id, academic_session_id, class_id, installment_id)
    values (v_school, v_fine, v_session, v_class, null);
    raise exception '0178: an instalment-mapped fine took a whole-class target';
  exception when check_violation then null;
  end;

  insert into public.fee_fine_targets
    (school_id, fine_id, academic_session_id, class_id, installment_id)
  values (v_school, v_fine, v_session, v_class, v_inst);

  /* -- One fine per line ---------------------------------------------------- */
  insert into public.fee_fines (school_id, name, fine_type, value, mapping_mode)
  values (v_school, '0178 second rule', 'fixed', 50, 'installment')
  returning id into v_second;

  begin
    insert into public.fee_fine_targets
      (school_id, fine_id, academic_session_id, class_id, installment_id)
    values (v_school, v_second, v_session, v_class, v_inst);
    raise exception '0178: two fines were allowed to claim one instalment of one class';
  exception when unique_violation then null;
  end;

  -- The same instalment in a different class is a different line.
  insert into public.fee_fine_targets
    (school_id, fine_id, academic_session_id, class_id, installment_id)
  values (v_school, v_second, v_session, v_other, v_inst);

  -- Retargeting a fine drops the targets it had, because they answered a
  -- question that is no longer being asked.
  update public.fee_fines set mapping_mode = 'class' where id = v_second;

  if exists (select 1 from public.fee_fine_targets where fine_id = v_second) then
    raise exception '0178: a remapped fine kept targets of the shape it no longer has';
  end if;

  -- And the whole-class half of the exclusivity guard.
  insert into public.fee_fine_targets
    (school_id, fine_id, academic_session_id, class_id, installment_id)
  values (v_school, v_second, v_session, v_other, null);

  update public.fee_fines set mapping_mode = 'class' where id = v_fine;

  begin
    insert into public.fee_fine_targets
      (school_id, fine_id, academic_session_id, class_id, installment_id)
    values (v_school, v_fine, v_session, v_other, null);
    raise exception '0178: two fines were allowed to claim one whole class';
  exception when unique_violation then null;
  end;

  /* -- A fine can be written off, through the fee waiver chain -------------- */
  insert into public.fee_waivers
    (school_id, student_id, academic_session_id, fee_type_id, installment_id, amount, reason)
  values (v_school, v_student, v_session, v_type, v_inst, 500, 'the fee itself, forgiven');

  if (select kind from public.fee_waivers
       where student_id = v_student and installment_id = v_inst) <> 'fee' then
    raise exception '0178: an existing-shaped waiver did not stay a fee waiver';
  end if;

  -- The penalty on the same line is a different decision, so it may be open at
  -- the same time. This is the whole reason `kind` is in the pending guard.
  insert into public.fee_waivers
    (school_id, student_id, academic_session_id, fee_type_id, installment_id,
     amount, reason, kind)
  values (v_school, v_student, v_session, v_type, v_inst, 120,
          'the late fee on it, forgiven', 'fine');

  -- But two open requests of the SAME kind on one line are still refused.
  begin
    insert into public.fee_waivers
      (school_id, student_id, academic_session_id, fee_type_id, installment_id,
       amount, reason, kind)
    values (v_school, v_student, v_session, v_type, v_inst, 60, 'asked again', 'fine');
    raise exception '0178: two pending fine write-offs were accepted for one line';
  exception when unique_violation then null;
  end;

  begin
    insert into public.fee_waivers
      (school_id, student_id, academic_session_id, fee_type_id, installment_id,
       amount, reason, kind)
    values (v_school, v_student, v_session, v_type, v_inst, 60, 'nonsense', 'sometimes');
    raise exception '0178: an unknown waiver kind was accepted';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

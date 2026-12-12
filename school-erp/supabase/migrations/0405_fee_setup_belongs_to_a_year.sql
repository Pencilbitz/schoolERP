/*
 * Fee SETUP belongs to a year, the same way fee RECORDS already did.
 *
 * ── What was wrong ─────────────────────────────────────────────────────────
 * The fee module was scoped to the academic year in two layers. Records —
 * receipts, allocations, challans, refunds, waivers, adhoc charges — each
 * carried `academic_session_id`. So did the tables that APPLY setup to a year:
 * `fee_structures`, `fee_schedules`, `fee_type_classes`, `fee_category_classes`,
 * `fee_concession_targets`, `fee_fine_targets`, `fee_payment_routes`.
 *
 * But the setup itself — the heads, the categories, the concessions, the fines,
 * the chart of accounts, the module's settings and its numbering — was filed
 * under the school alone. One list of heads, shared by every year the school
 * had ever run. Renaming "Tuition Fee" to "Tuition & Lab" in 2027-28 renamed it
 * on every receipt printed in 2025-26, because there was only ever one row.
 * Retiring a head removed it from the years that had billed it. A school could
 * not hold two years' fee structures open with different heads in each, which
 * is exactly what March looks like in a school office.
 *
 * ── What this does ─────────────────────────────────────────────────────────
 * Every one of those seven tables gains `academic_session_id`. A head, a
 * category, a concession, a fine, a ledger, a settings row and a numbering
 * series now each belong to ONE year, and the year picker that already governs
 * the rest of the module governs them too.
 *
 * ── Lineage, and why it is not optional ────────────────────────────────────
 * `carried_from_id` points a row at its previous-year self. Without it this
 * change would break three things that currently work:
 *
 *   1. Cross-year reporting. "Tuition collected over three years" would see
 *      three unrelated heads that happen to share a name, and a school that
 *      renamed one in between would not even have the name to fall back on.
 *   2. `promote_students`. It copies `students.fee_category_id` into the new
 *      year's row verbatim. With per-year categories that copy would point a
 *      2027-28 child at a 2026-27 category — a silent mis-billing, because the
 *      id resolves and nothing complains. It now walks the lineage instead.
 *   3. Rollover itself. `carry_fee_setup_forward()` below is what makes a new
 *      year start with last year's setup rather than an empty module, and it
 *      needs to know what it has already carried so a second run tops up
 *      rather than duplicating.
 *
 * ── Nullable on purpose ────────────────────────────────────────────────────
 * The column is nullable, and the unique indexes below use `nulls not
 * distinct` so a school still gets exactly one row per name. A school with no
 * academic session at all — OAK is one today, with 5 heads and no year — would
 * otherwise have to lose its setup or block this migration. A null session
 * reads as "not yet filed under a year": it survives, and the first rollover
 * into a real year adopts it.
 */

/* -------------------------------------------------------------------------- */
/* 1. The columns                                                             */
/* -------------------------------------------------------------------------- */

alter table public.fee_types
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_types(id) on delete set null;

alter table public.student_fee_categories
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.student_fee_categories(id) on delete set null;

alter table public.fee_concessions
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_concessions(id) on delete set null;

alter table public.fee_fines
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_fines(id) on delete set null;

alter table public.fee_ledgers
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_ledgers(id) on delete set null;

alter table public.fee_number_sequences
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_number_sequences(id) on delete set null;

/*
 * `fee_settings` is the odd one: its PRIMARY KEY *is* `school_id`, so there was
 * structurally no way to hold two years of settings. It gains a surrogate key
 * and keeps a one-row-per-school-per-year unique index in place of the PK.
 */
alter table public.fee_settings
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists id uuid not null default gen_random_uuid();

do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.fee_settings'::regclass
       and contype = 'p' and conname = 'fee_settings_pkey'
  ) then
    alter table public.fee_settings drop constraint fee_settings_pkey;
    alter table public.fee_settings add constraint fee_settings_pkey primary key (id);
  end if;
end $$;


/* -------------------------------------------------------------------------- */
/* 2. Backfill — stamp what exists with the school's current year             */
/*                                                                            */
/* The school's active year, or its newest if none is marked active (GREEN is  */
/* in that state today). A school with no years at all keeps nulls, which the  */
/* indexes below allow exactly one of per name.                               */
/* -------------------------------------------------------------------------- */

create temporary table if not exists _fee_year_pick as
select s.id as school_id,
       coalesce(
         (select a.id from public.academic_sessions a
           where a.school_id = s.id and a.is_active
           order by a.start_date desc nulls last limit 1),
         (select a.id from public.academic_sessions a
           where a.school_id = s.id
           order by a.start_date desc nulls last limit 1)
       ) as session_id
  from public.schools s;

update public.fee_types t
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = t.school_id
   and t.academic_session_id is null and p.session_id is not null;

update public.student_fee_categories c
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = c.school_id
   and c.academic_session_id is null and p.session_id is not null;

update public.fee_concessions x
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = x.school_id
   and x.academic_session_id is null and p.session_id is not null;

update public.fee_fines f
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = f.school_id
   and f.academic_session_id is null and p.session_id is not null;

update public.fee_ledgers l
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = l.school_id
   and l.academic_session_id is null and p.session_id is not null;

update public.fee_number_sequences n
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = n.school_id
   and n.academic_session_id is null and p.session_id is not null;

update public.fee_settings s
   set academic_session_id = p.session_id
  from _fee_year_pick p
 where p.school_id = s.school_id
   and s.academic_session_id is null and p.session_id is not null;


/* -------------------------------------------------------------------------- */
/* 3. The uniqueness rules, restated per year                                 */
/*                                                                            */
/* `(school_id, name)` was the rule and it is now wrong: two years are ALLOWED */
/* to have a head called "Tuition Fee", and after a rollover they always will. */
/* `nulls not distinct` (PG15+) is what keeps the rule meaningful for a school */
/* that has no year yet — without it, two null-session rows of the same name   */
/* would both be accepted because SQL treats nulls as distinct.                */
/*                                                                            */
/* This runs BEFORE the split below, not after. The split deliberately writes  */
/* a second row named "Tuition Fee" into the same school, which is precisely   */
/* what the old constraint existed to forbid.                                  */
/* -------------------------------------------------------------------------- */

alter table public.fee_types drop constraint if exists fee_types_school_id_name_key;
create unique index if not exists fee_types_school_year_name_key
  on public.fee_types (school_id, academic_session_id, name) nulls not distinct;

alter table public.student_fee_categories
  drop constraint if exists student_fee_categories_school_id_name_key;
create unique index if not exists student_fee_categories_school_year_name_key
  on public.student_fee_categories (school_id, academic_session_id, name) nulls not distinct;

drop index if exists public.idx_student_fee_categories_code;
create unique index if not exists idx_student_fee_categories_code
  on public.student_fee_categories (school_id, academic_session_id, upper(code))
  nulls not distinct where code is not null;

alter table public.fee_concessions drop constraint if exists fee_concessions_school_id_name_key;
create unique index if not exists fee_concessions_school_year_name_key
  on public.fee_concessions (school_id, academic_session_id, name) nulls not distinct;

alter table public.fee_fines drop constraint if exists fee_fines_school_id_name_key;
create unique index if not exists fee_fines_school_year_name_key
  on public.fee_fines (school_id, academic_session_id, name) nulls not distinct;

alter table public.fee_ledgers drop constraint if exists fee_ledgers_school_id_name_key;
create unique index if not exists fee_ledgers_school_year_name_key
  on public.fee_ledgers (school_id, academic_session_id, name) nulls not distinct;

drop index if exists public.idx_fee_ledgers_code;
create unique index if not exists idx_fee_ledgers_code
  on public.fee_ledgers (school_id, academic_session_id, code)
  nulls not distinct where code is not null;

alter table public.fee_number_sequences
  drop constraint if exists fee_number_sequences_school_id_name_key;
create unique index if not exists fee_number_sequences_school_year_name_key
  on public.fee_number_sequences (school_id, academic_session_id, name) nulls not distinct;

/* One default series per school PER YEAR, not per school. */
drop index if exists public.fee_number_sequences_one_default;
create unique index if not exists fee_number_sequences_one_default
  on public.fee_number_sequences (school_id, academic_session_id)
  nulls not distinct where is_default;

/* One settings row per school per year, in place of the primary key it lost. */
create unique index if not exists fee_settings_school_year_key
  on public.fee_settings (school_id, academic_session_id) nulls not distinct;

/* The year filter is now on the read path of every fee setup screen. */
create index if not exists idx_fee_types_year on public.fee_types (school_id, academic_session_id);
create index if not exists idx_student_fee_categories_year on public.student_fee_categories (school_id, academic_session_id);
create index if not exists idx_fee_concessions_year on public.fee_concessions (school_id, academic_session_id);
create index if not exists idx_fee_fines_year on public.fee_fines (school_id, academic_session_id);
create index if not exists idx_fee_ledgers_year on public.fee_ledgers (school_id, academic_session_id);
create index if not exists idx_fee_number_sequences_year on public.fee_number_sequences (school_id, academic_session_id);


/* -------------------------------------------------------------------------- */
/* 4. Split the rows that two years were both using                           */
/*                                                                            */
/* Stamping alone would leave a lie behind. DEMO's "Tuition Fee" head is       */
/* referenced from 2026-27 AND 2027-28 — by both years' class maps, both       */
/* years' price grids and both years' receipt allocations. Stamped with the    */
/* active year and left there, 2027-28's structure items would point at a head */
/* belonging to 2026-27, and the year filter this migration exists to enable   */
/* would make 2027-28's own price grid disappear.                             */
/*                                                                            */
/* So: the original keeps its id and the current year, and every OTHER year    */
/* that referenced it gets a clone carrying the lineage. Then that year's      */
/* year-scoped children are repointed at the clone. Children that are not      */
/* filed under a year — `fee_type_categories`, `student_fee_concessions`,      */
/* transport slabs, template heads — keep pointing at the original, which is   */
/* the right answer: they are not making a claim about a year.                 */
/* -------------------------------------------------------------------------- */

do $$
declare
  r     record;
  v_new uuid;
begin
  for r in
    with refs as (
      select fee_type_id as id, academic_session_id as sess from public.fee_type_classes
      union select i.fee_type_id, st.academic_session_id
        from public.fee_structure_items i
        join public.fee_structures st on st.id = i.structure_id
      union select fee_type_id, academic_session_id from public.fee_receipt_allocations
      union select fee_type_id, academic_session_id from public.fee_adhoc_charges
      union select fee_type_id, academic_session_id from public.fee_concession_targets
      union select fee_type_id, academic_session_id from public.fee_payment_routes
      union select fee_type_id, academic_session_id from public.fee_refund_allocations
      union select fee_type_id, academic_session_id from public.fee_bounce_charges
      union select fee_type_id, academic_session_id from public.fee_waivers
    )
    select distinct ref.id as src, ref.sess
      from refs ref
      join public.fee_types t on t.id = ref.id
     where ref.sess is not null
       and t.academic_session_id is not null
       and ref.sess <> t.academic_session_id
  loop
    insert into public.fee_types (
      school_id, name, code, description, is_recurring, is_active, sort_order,
      label, colour, nature, show_in_parent_portal, payable_online,
      is_refundable_deposit, archived_at, archived_by, ledger_id,
      applies_to_gender, effective_from, effective_to, tax_mode, tax_percent,
      max_amount, academic_session_id, carried_from_id
    )
    select
      t.school_id, t.name, t.code, t.description, t.is_recurring, t.is_active,
      t.sort_order, t.label, t.colour, t.nature, t.show_in_parent_portal,
      t.payable_online, t.is_refundable_deposit, t.archived_at, t.archived_by,
      t.ledger_id, t.applies_to_gender, t.effective_from, t.effective_to,
      t.tax_mode, t.tax_percent, t.max_amount, r.sess, t.id
      from public.fee_types t where t.id = r.src
    returning id into v_new;

    update public.fee_type_classes set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;

    update public.fee_structure_items i set fee_type_id = v_new
      from public.fee_structures st
     where st.id = i.structure_id
       and i.fee_type_id = r.src and st.academic_session_id = r.sess;

    update public.fee_receipt_allocations set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_adhoc_charges set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_concession_targets set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_payment_routes set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_refund_allocations set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_bounce_charges set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_waivers set fee_type_id = v_new
     where fee_type_id = r.src and academic_session_id = r.sess;
    update public.fee_receipts set primary_fee_type_id = v_new
     where primary_fee_type_id = r.src and academic_session_id = r.sess;

    raise notice '0405: split fee head % into session %', r.src, r.sess;
  end loop;
end $$;

/* The same split for categories. DEMO's "RTE" is the live case: two years'
   class maps and two years' children both point at one row. `students` is the
   one that matters most — a child's category is read on every billing screen. */
do $$
declare
  r     record;
  v_new uuid;
begin
  for r in
    with refs as (
      select category_id as id, academic_session_id as sess from public.fee_category_classes
      union select category_id, academic_session_id from public.fee_structures
       where category_id is not null
      union select fee_category_id, academic_session_id from public.students
       where fee_category_id is not null
    )
    select distinct ref.id as src, ref.sess
      from refs ref
      join public.student_fee_categories c on c.id = ref.id
     where ref.sess is not null
       and c.academic_session_id is not null
       and ref.sess <> c.academic_session_id
  loop
    insert into public.student_fee_categories (
      school_id, name, description, code, colour, is_rte, archived_at,
      archived_by, academic_session_id, carried_from_id
    )
    select c.school_id, c.name, c.description, c.code, c.colour, c.is_rte,
           c.archived_at, c.archived_by, r.sess, c.id
      from public.student_fee_categories c where c.id = r.src
    returning id into v_new;

    update public.fee_category_classes set category_id = v_new
     where category_id = r.src and academic_session_id = r.sess;
    update public.fee_structures set category_id = v_new
     where category_id = r.src and academic_session_id = r.sess;
    update public.students set fee_category_id = v_new
     where fee_category_id = r.src and academic_session_id = r.sess;
    update public.fee_type_categories set category_id = v_new
     where category_id = r.src
       and fee_type_id in (select id from public.fee_types
                            where academic_session_id = r.sess);

    raise notice '0405: split fee category % into session %', r.src, r.sess;
  end loop;
end $$;

/*
 * A cloned head carries its parent's `ledger_id`, which still names the
 * ORIGINAL year's ledger. Re-point each head at the ledger of its own year,
 * matched by lineage first and by name second — name because a ledger that was
 * never cloned (the common case: one year, one chart) has no lineage to walk.
 */
update public.fee_types t
   set ledger_id = mine.id
  from public.fee_ledgers src, public.fee_ledgers mine
 where t.ledger_id = src.id
   and t.academic_session_id is not null
   and src.academic_session_id is distinct from t.academic_session_id
   and mine.school_id = t.school_id
   and mine.academic_session_id = t.academic_session_id
   and (mine.carried_from_id = src.id or mine.name = src.name);

drop table if exists _fee_year_pick;


/* -------------------------------------------------------------------------- */
/* 5. Rollover                                                                */
/*                                                                            */
/* Setup filed under a year means a new year opens EMPTY, and an empty fee     */
/* module is not a feature. This is what fills it: last year's heads,          */
/* categories, concessions, fines, chart of accounts, settings and numbering,  */
/* copied into the new year with the lineage recorded.                        */
/*                                                                            */
/* Idempotent by lineage. Run it twice and the second run copies nothing,      */
/* because every source row already has a descendant in the target year. Run   */
/* it again after adding one head in March and it carries only that head. That */
/* matters: rollover is not a one-shot event in a real school office, it is    */
/* something someone does in February and then again in April.                */
/*                                                                            */
/* `security invoker` deliberately — ADR-0287. The function is handed two      */
/* session ids and must not be trusted to decide what school they belong to;   */
/* RLS answers that, the same way it does for the eleven selects in 0403.      */
/* The same-school check below is a courtesy that turns a silent no-op into a  */
/* sentence, not the security boundary.                                        */
/* -------------------------------------------------------------------------- */

create or replace function public.carry_fee_setup_forward(
  p_from_session uuid,
  p_to_session   uuid
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path to 'public'
as $function$
declare
  v_from_school uuid;
  v_to_school   uuid;
  v_counts      jsonb := '{}'::jsonb;
  v_n           integer;
begin
  if p_from_session is null or p_to_session is null then
    raise exception 'Say which year to copy from and which year to copy into.';
  end if;
  if p_from_session = p_to_session then
    raise exception 'A year cannot be carried forward into itself.';
  end if;

  select school_id into v_from_school from public.academic_sessions where id = p_from_session;
  select school_id into v_to_school   from public.academic_sessions where id = p_to_session;

  if v_from_school is null or v_to_school is null then
    raise exception 'One of those academic years does not exist, or is not yours to read.';
  end if;
  if v_from_school <> v_to_school then
    raise exception 'Those two academic years belong to different schools.';
  end if;

  /* Ledgers first: a head names one, so the chart has to exist in the target
     year before the heads that point at it are written. */
  insert into public.fee_ledgers (
    school_id, name, code, ledger_group, description, is_active, sort_order,
    academic_session_id, carried_from_id
  )
  select l.school_id, l.name, l.code, l.ledger_group, l.description, l.is_active,
         l.sort_order, p_to_session, l.id
    from public.fee_ledgers l
   where l.academic_session_id = p_from_session
     and l.archived_at is null
     and not exists (
       select 1 from public.fee_ledgers d
        where d.academic_session_id = p_to_session and d.carried_from_id = l.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('ledgers', v_n);

  /* Heads, with `ledger_id` translated to the target year's own chart. */
  insert into public.fee_types (
    school_id, name, code, description, is_recurring, is_active, sort_order,
    label, colour, nature, show_in_parent_portal, payable_online,
    is_refundable_deposit, ledger_id, applies_to_gender, effective_from,
    effective_to, tax_mode, tax_percent, max_amount,
    academic_session_id, carried_from_id
  )
  select t.school_id, t.name, t.code, t.description, t.is_recurring, t.is_active,
         t.sort_order, t.label, t.colour, t.nature, t.show_in_parent_portal,
         t.payable_online, t.is_refundable_deposit,
         (select d.id from public.fee_ledgers d
           where d.academic_session_id = p_to_session
             and (d.carried_from_id = t.ledger_id
                  or d.name = (select l.name from public.fee_ledgers l where l.id = t.ledger_id))
           limit 1),
         t.applies_to_gender, t.effective_from, t.effective_to, t.tax_mode,
         t.tax_percent, t.max_amount, p_to_session, t.id
    from public.fee_types t
   where t.academic_session_id = p_from_session
     and t.archived_at is null
     and not exists (
       select 1 from public.fee_types d
        where d.academic_session_id = p_to_session and d.carried_from_id = t.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('heads', v_n);

  insert into public.student_fee_categories (
    school_id, name, description, code, colour, is_rte,
    academic_session_id, carried_from_id
  )
  select c.school_id, c.name, c.description, c.code, c.colour, c.is_rte,
         p_to_session, c.id
    from public.student_fee_categories c
   where c.academic_session_id = p_from_session
     and c.archived_at is null
     and not exists (
       select 1 from public.student_fee_categories d
        where d.academic_session_id = p_to_session and d.carried_from_id = c.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('categories', v_n);

  /*
   * `fee_type_categories` says which heads a category is billed. It is filed
   * under the school rather than a year, so it is not copied — it is RESTATED
   * against the target year's own heads and categories, walking both lineages.
   */
  insert into public.fee_type_categories (school_id, fee_type_id, category_id)
  select tc.school_id, nt.id, nc.id
    from public.fee_type_categories tc
    join public.fee_types nt
      on nt.academic_session_id = p_to_session and nt.carried_from_id = tc.fee_type_id
    join public.student_fee_categories nc
      on nc.academic_session_id = p_to_session and nc.carried_from_id = tc.category_id
   where not exists (
     select 1 from public.fee_type_categories d
      where d.fee_type_id = nt.id and d.category_id = nc.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('type_categories', v_n);

  /* Adhoc concessions are one child's arrangement, not the school's policy —
     they are not setup and are deliberately left behind. */
  insert into public.fee_concessions (
    school_id, name, concession_type, value, description, is_active, kind,
    applies_to, code, academic_session_id, carried_from_id
  )
  select x.school_id, x.name, x.concession_type, x.value, x.description,
         x.is_active, x.kind, x.applies_to, x.code, p_to_session, x.id
    from public.fee_concessions x
   where x.academic_session_id = p_from_session
     and x.archived_at is null
     and not x.is_adhoc
     and not exists (
       select 1 from public.fee_concessions d
        where d.academic_session_id = p_to_session and d.carried_from_id = x.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('concessions', v_n);

  insert into public.fee_fines (
    school_id, name, fine_type, value, grace_days, is_active, max_amount,
    effective_from, mapping_mode, fine_kind, slab_mode,
    academic_session_id, carried_from_id
  )
  select f.school_id, f.name, f.fine_type, f.value, f.grace_days, f.is_active,
         f.max_amount, f.effective_from, f.mapping_mode, f.fine_kind, f.slab_mode,
         p_to_session, f.id
    from public.fee_fines f
   where f.academic_session_id = p_from_session
     and f.archived_at is null
     and not exists (
       select 1 from public.fee_fines d
        where d.academic_session_id = p_to_session and d.carried_from_id = f.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fines', v_n);

  /* A fine's slabs are the fine — a late fee with no slabs charges nothing. */
  insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
  select s.school_id, nf.id, s.from_day, s.to_day, s.slab_type, s.value
    from public.fee_fine_slabs s
    join public.fee_fines nf
      on nf.academic_session_id = p_to_session and nf.carried_from_id = s.fine_id
   where not exists (
     select 1 from public.fee_fine_slabs d
      where d.fine_id = nf.id and d.from_day = s.from_day);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fine_slabs', v_n);

  insert into public.fee_fine_heads (school_id, fine_id, fee_type_id)
  select h.school_id, nf.id, nt.id
    from public.fee_fine_heads h
    join public.fee_fines nf
      on nf.academic_session_id = p_to_session and nf.carried_from_id = h.fine_id
    join public.fee_types nt
      on nt.academic_session_id = p_to_session and nt.carried_from_id = h.fee_type_id
   where not exists (
     select 1 from public.fee_fine_heads d
      where d.fine_id = nf.id and d.fee_type_id = nt.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fine_heads', v_n);

  /* Numbering: the series carries forward, but its counter does NOT. A new
     year starts at 1 — that is the whole reason a school wants the series
     filed under a year. `next_number` is reset rather than copied. */
  insert into public.fee_number_sequences (
    school_id, name, prefix, next_number, padding, is_default,
    academic_session_id, carried_from_id
  )
  select n.school_id, n.name, n.prefix, 1, n.padding, n.is_default,
         p_to_session, n.id
    from public.fee_number_sequences n
   where n.academic_session_id = p_from_session
     and n.archived_at is null
     and not exists (
       select 1 from public.fee_number_sequences d
        where d.academic_session_id = p_to_session and d.carried_from_id = n.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('sequences', v_n);

  /* Settings carry verbatim: tax treatment and the module's options are how
     the school works, not what it charged. */
  insert into public.fee_settings (school_id, tax, numbering, options, academic_session_id)
  select s.school_id, s.tax, s.numbering, s.options, p_to_session
    from public.fee_settings s
   where s.academic_session_id = p_from_session
     and not exists (
       select 1 from public.fee_settings d
        where d.school_id = s.school_id and d.academic_session_id = p_to_session);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('settings', v_n);

  return v_counts;
end;
$function$;

comment on function public.carry_fee_setup_forward(uuid, uuid) is
  'Copies one academic year''s fee SETUP — ledgers, heads, categories, their '
  'mapping, concessions, fines with their slabs and heads, numbering series and '
  'settings — into another year of the same school, recording lineage in '
  'carried_from_id (0405). Idempotent: a second run carries only what is new. '
  'Counters restart at 1; adhoc concessions and archived rows are left behind.';

grant execute on function public.carry_fee_setup_forward(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 6. `fee_config()` reads ONE year's configuration                           */
/*                                                                            */
/* 0403 collapsed eleven reads into one function. Five of those eleven —       */
/* categories, heads, their mapping, the fines and the settings — were         */
/* school-wide selects with no year in them, because there was no year to put  */
/* in. There is now, and this function already takes it. Without these filters */
/* the dues register and every billing screen would price a child from every   */
/* year's heads at once, which is the exact bug this migration exists to fix,  */
/* arriving through the one door that bypasses the query layer.               */
/* -------------------------------------------------------------------------- */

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

    /* Scoped to the class when one is given, because the price grid is
       per class. A null class means "every structure this year", which is what
       the module-wide screens ask for. */
    'structures', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'category_id', s.category_id))
        from public.fee_structures s
       where s.academic_session_id = p_session_id
         and (p_class_id is null or s.class_id = p_class_id)), '[]'::jsonb),

    'types', coalesce((
      select jsonb_agg(to_jsonb(t.*)) from heads t), '[]'::jsonb),

    /* `fee_type_categories` is school-filed, so the year comes from the heads
       it names — join, do not filter on a column it has not got. */
    'type_categories', coalesce((
      select jsonb_agg(jsonb_build_object('fee_type_id', tc.fee_type_id, 'category_id', tc.category_id))
        from public.fee_type_categories tc
        join heads t on t.id = tc.fee_type_id), '[]'::jsonb),

    'session', (
      select jsonb_build_object('start_date', a.start_date, 'end_date', a.end_date)
        from public.academic_sessions a where a.id = p_session_id),

    'fines', coalesce((select jsonb_agg(to_jsonb(f.*)) from fines f), '[]'::jsonb),

    /* The three that used to wait for the ids above. A join, not a wave. */
    'fine_targets', coalesce((
      select jsonb_agg(to_jsonb(t.*))
        from public.fee_fine_targets t
        join fines f on f.id = t.fine_id
       where t.academic_session_id = p_session_id), '[]'::jsonb),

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
  'price grid, fines and settings — in one read instead of eleven (0403), '
  'scoped to the year the setup itself now belongs to (0405). Security '
  'INVOKER: RLS decides. Carries nothing student-scoped and no arithmetic.';

grant execute on function public.fee_config(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 7. Promotion carries the child onto the NEW year's category                */
/*                                                                            */
/* Re-created rather than altered: the body below is the live function with    */
/* one select-list entry changed. Everything else about promotion — the run    */
/* record, the provisional kind, the section reset — is untouched.             */
/* -------------------------------------------------------------------------- */

CREATE OR REPLACE FUNCTION public.promote_students(p_student_ids uuid[], p_to_session_id uuid, p_to_class_name text, p_kind text DEFAULT 'permanent'::text, p_reason text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_school_id    uuid := public.current_school_id();
  v_count        int  := 0;
  v_from_session uuid;
  v_from_class   text;
  v_kind         text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'permanent');
  v_reason       text := nullif(btrim(coalesce(p_reason, '')), '');
  v_run_id       uuid;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to promote students';
  end if;
  if v_kind not in ('permanent', 'provisional') then
    raise exception 'Unknown promotion kind: %', p_kind;
  end if;
  if p_student_ids is null or array_length(p_student_ids, 1) is null then
    return 0;
  end if;

  -- The target session must belong to the caller's school.
  if not exists (
    select 1 from public.academic_sessions
    where id = p_to_session_id and school_id = v_school_id
  ) then
    raise exception 'Target session does not belong to this school';
  end if;

  select academic_session_id, class_name into v_from_session, v_from_class
  from public.students
  where id = p_student_ids[1] and school_id = v_school_id;

  -- Promoting into the year the child is already in puts two rows for one
  -- child inside one session, which no amount of undoing tidies afterwards.
  if v_from_session is not distinct from p_to_session_id then
    raise exception 'These students are already in that academic session';
  end if;

  -- The run is written first so every row it creates can name it, which is
  -- what lets one batch be found again and undone as a batch.
  insert into public.promotion_runs (
    school_id, from_session_id, to_session_id, from_class_name, to_class_name,
    student_count, performed_by, action, kind, note)
  values (v_school_id, v_from_session, p_to_session_id, v_from_class, p_to_class_name,
          0, auth.uid(), 'promote', v_kind, v_reason)
  returning id into v_run_id;

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name, gender,
    dob, email, phone, guardian_name, guardian_phone, father_name, mother_name,
    class_name, section, religion, blood_group, date_of_admission, status,
    promoted, username, login_enabled, photo_url, details, custom_fields,
    promoted_from_id, promotion_run_id, promotion_kind, provisional_reason,
    -- 0118: the allocations that belong to the child, not to the year.
    fee_category_id, house_id
  )
  select
    s.school_id, p_to_session_id, s.admission_no, s.first_name, s.last_name, s.gender,
    s.dob, s.email, s.phone, s.guardian_name, s.guardian_phone, s.father_name, s.mother_name,
    p_to_class_name,
    null,              -- section is re-assigned in the new year
    s.religion, s.blood_group, s.date_of_admission, 'active',
    false, s.username, s.login_enabled, s.photo_url, s.details, s.custom_fields,
    s.id, v_run_id, v_kind,
    case when v_kind = 'provisional' then v_reason end,
    /*
     * 0405: the category the child is on, IN THE YEAR THEY MOVE TO.
     *
     * Categories are filed under a year now. Copying the id verbatim would put
     * a 2027-28 child on a 2026-27 category — an id that resolves, so no
     * constraint complains and nothing shows red, while every billing screen
     * quietly prices them off last year's grid. Walk the lineage first; fall
     * back to the same name, for a target year whose setup was keyed in by
     * hand rather than carried forward; and leave it null rather than guess,
     * because an unbilled child is a visible problem and a wrongly-billed one
     * is not.
     */
    coalesce(
      (select d.id
         from public.student_fee_categories d
        where d.academic_session_id = p_to_session_id
          and d.carried_from_id = s.fee_category_id
        limit 1),
      (select d.id
         from public.student_fee_categories d
         join public.student_fee_categories o on o.id = s.fee_category_id
        where d.academic_session_id = p_to_session_id
          and d.school_id = o.school_id
          and d.name = o.name
        limit 1)
    ),
    s.house_id
  from public.students s
  where s.id = any (p_student_ids)
    and s.school_id = v_school_id
    and not s.promoted;

  get diagnostics v_count = row_count;

  update public.students
     set promoted = true
   where id = any (p_student_ids)
     and school_id = v_school_id
     and not promoted;

  update public.promotion_runs set student_count = v_count where id = v_run_id;

  return v_count;
end $function$;


/* -------------------------------------------------------------------------- */
/* 8. Self-verification                                                       */
/*                                                                            */
/* Four things must hold after this runs, and each of them is a bug that would */
/* otherwise be found by a bursar rather than by this block.                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_orphans  integer;
  v_crossed  integer;
  v_dupes    integer;
  v_cfg      jsonb;
begin
  /* (a) Every row in a school that HAS a year must now be filed under one.
         Nulls are legitimate only where the school has no year at all. */
  select count(*) into v_orphans
    from (
      select t.school_id, t.academic_session_id from public.fee_types t
      union all select c.school_id, c.academic_session_id from public.student_fee_categories c
      union all select x.school_id, x.academic_session_id from public.fee_concessions x
      union all select f.school_id, f.academic_session_id from public.fee_fines f
      union all select l.school_id, l.academic_session_id from public.fee_ledgers l
      union all select n.school_id, n.academic_session_id from public.fee_number_sequences n
      union all select s.school_id, s.academic_session_id from public.fee_settings s
    ) unfiled
   where unfiled.academic_session_id is null
     and exists (select 1 from public.academic_sessions a where a.school_id = unfiled.school_id);

  if v_orphans > 0 then
    raise exception '0405: % fee setup rows are still unfiled in a school that has academic years', v_orphans;
  end if;

  /* (b) No year-scoped child may point at setup belonging to a DIFFERENT year.
         This is what section 3 exists to prevent, and the whole change is
         worthless if one slipped through: the year filter would then hide a
         school's own price grid from it. */
  select count(*) into v_crossed
    from (
      select tc.academic_session_id as child, t.academic_session_id as parent
        from public.fee_type_classes tc join public.fee_types t on t.id = tc.fee_type_id
      union all
      select st.academic_session_id, t.academic_session_id
        from public.fee_structure_items i
        join public.fee_structures st on st.id = i.structure_id
        join public.fee_types t on t.id = i.fee_type_id
      union all
      select ra.academic_session_id, t.academic_session_id
        from public.fee_receipt_allocations ra join public.fee_types t on t.id = ra.fee_type_id
      union all
      select cc.academic_session_id, c.academic_session_id
        from public.fee_category_classes cc
        join public.student_fee_categories c on c.id = cc.category_id
      union all
      select s.academic_session_id, c.academic_session_id
        from public.students s
        join public.student_fee_categories c on c.id = s.fee_category_id
    ) pair
   where pair.child is not null and pair.parent is not null and pair.child <> pair.parent;

  if v_crossed > 0 then
    raise exception '0405: % fee records still reference setup from another academic year', v_crossed;
  end if;

  /* (c) The uniqueness rule must still bite. Two heads of one name in one year
         would mean the swap in section 4 silently dropped the old rule. */
  select count(*) into v_dupes
    from (
      select school_id, academic_session_id, name from public.fee_types
       group by 1,2,3 having count(*) > 1
    ) d;

  if v_dupes > 0 then
    raise exception '0405: % duplicate head names within a single year survived the index swap', v_dupes;
  end if;

  /* (d) `fee_config()` must still answer with every key its loader
         destructures. A key that vanished here is a silently empty screen. */
  select public.fee_config(
    (select id from public.academic_sessions order by start_date desc nulls last limit 1),
    null
  ) into v_cfg;

  if v_cfg is null
     or not (v_cfg ? 'types') or not (v_cfg ? 'categories')
     or not (v_cfg ? 'fines') or not (v_cfg ? 'settings')
     or not (v_cfg ? 'type_categories') or not (v_cfg ? 'fine_due_dates') then
    raise exception '0405: fee_config() lost a key the fee loader reads';
  end if;

  raise notice '0405: fee setup is filed under a year — checks (a)-(d) passed';
end $$;

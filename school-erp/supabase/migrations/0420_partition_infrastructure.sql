-- 0420 — the machinery that monthly partitioning needs before any table uses it.
--
-- Three things live here and nothing else:
--
--   1. The `part` schema. Every partition of every table is created *there*,
--      never in `public`. PostgREST exposes `public`, so a partition sitting in
--      `public` would be a second, policy-free door onto the same rows: a
--      request for `attendance_2026_09` would answer with every school's
--      register. Postgres checks privileges and row policies on the table named
--      in the query, so reads through `public.attendance` still see the
--      partitions and still obey its policies — `authenticated` needs no rights
--      on `part` at all, and is deliberately given none.
--
--   2. A registry and a partition-maker. Adding a month is mechanical, so it is
--      written once here rather than five times in the migrations that follow.
--      Partitions run two months ahead of today (0426 schedules the job) because
--      a missing partition does not degrade an insert — it rejects it.
--
--   3. Capture/replay for row policies. The policies on these tables are long,
--      and a partitioned table has to be built new and swapped in rather than
--      altered in place. Reading each policy back out of the catalogue and
--      replaying it verbatim is the only way to be sure the rebuilt table is
--      guarding exactly what the old one guarded.

create schema if not exists part;

comment on schema part is
  'Partitions of public tables. Deliberately outside the PostgREST-exposed '
  'schemas: reads go through the partitioned parent in public, which is where '
  'privileges and row policies are enforced.';

revoke all on schema part from public;
grant usage on schema part to postgres, service_role;

-- ---------------------------------------------------------------------------
-- Registry
-- ---------------------------------------------------------------------------

create table if not exists part.partitioned_tables (
  table_name   text primary key,
  key_column   text not null,
  key_type     text not null check (key_type in ('date', 'timestamptz')),
  months_ahead integer not null default 2 check (months_ahead between 1 and 24),
  registered_at timestamptz not null default now()
);

comment on table part.partitioned_tables is
  'One row per monthly-partitioned table in public. part.ensure_upcoming_partitions() '
  'walks this list, so registering a table is what puts it under the cron job.';

alter table part.partitioned_tables enable row level security;

-- ---------------------------------------------------------------------------
-- Making partitions
-- ---------------------------------------------------------------------------

-- Creates every monthly partition from p_from's month through p_to's month that
-- does not already exist, and returns how many it made. Safe to re-run.
--
-- A `date` key gets plain date bounds. A `timestamptz` key gets bounds at IST
-- midnight, not UTC midnight, because every query that filters these tables by
-- day does so in IST: aligning the boundary to the same clock is what lets a
-- one-month query touch one partition instead of two.
create or replace function part.ensure_month_partitions(
  p_table text,
  p_from  date,
  p_to    date
) returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_reg   record;
  v_month date;
  v_name  text;
  v_lo    text;
  v_hi    text;
  v_made  integer := 0;
begin
  select * into v_reg
    from part.partitioned_tables
   where table_name = p_table;

  if not found then
    raise exception 'part.ensure_month_partitions: % is not registered', p_table;
  end if;

  v_month := pg_catalog.date_trunc('month', p_from)::date;

  while v_month <= pg_catalog.date_trunc('month', p_to)::date loop
    v_name := p_table || '_' || pg_catalog.to_char(v_month, 'YYYY_MM');

    if pg_catalog.to_regclass('part.' || pg_catalog.quote_ident(v_name)) is null then
      if v_reg.key_type = 'date' then
        v_lo := pg_catalog.quote_literal(v_month::text);
        v_hi := pg_catalog.quote_literal((v_month + interval '1 month')::date::text);
      else
        v_lo := pg_catalog.quote_literal(
                  pg_catalog.to_char(v_month, 'YYYY-MM-DD') || ' 00:00:00+05:30');
        v_hi := pg_catalog.quote_literal(
                  pg_catalog.to_char((v_month + interval '1 month')::date, 'YYYY-MM-DD')
                  || ' 00:00:00+05:30');
      end if;

      execute pg_catalog.format(
        'create table part.%I partition of public.%I for values from (%s) to (%s)',
        v_name, p_table, v_lo, v_hi);

      v_made := v_made + 1;
    end if;

    v_month := (v_month + interval '1 month')::date;
  end loop;

  return v_made;
end
$$;

-- What the cron job runs. Every registered table is brought up to its own
-- months_ahead, independently: one table failing must not stop the rest, so each
-- is attempted on its own and its failure is reported rather than raised.
create or replace function part.ensure_upcoming_partitions()
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_reg    record;
  v_made   integer;
  v_report text := '';
begin
  for v_reg in select * from part.partitioned_tables order by table_name loop
    begin
      v_made := part.ensure_month_partitions(
        v_reg.table_name,
        pg_catalog.now()::date,
        (pg_catalog.now()::date + (v_reg.months_ahead || ' months')::interval)::date
      );
      if v_made > 0 then
        v_report := v_report || pg_catalog.format('%s:+%s ', v_reg.table_name, v_made);
      end if;
    exception when others then
      -- Reported, never swallowed: a table that stops getting partitions starts
      -- rejecting inserts a month later, and the only warning is this line.
      v_report := v_report || pg_catalog.format('%s:FAILED(%s) ', v_reg.table_name, sqlerrm);
      raise warning 'part.ensure_upcoming_partitions: % failed: %', v_reg.table_name, sqlerrm;
    end;
  end loop;

  if v_report = '' then
    v_report := 'nothing to add';
  end if;

  raise log 'part.ensure_upcoming_partitions: %', v_report;
  return v_report;
end
$$;

revoke all on function part.ensure_month_partitions(text, date, date) from public;
revoke all on function part.ensure_upcoming_partitions() from public;
grant execute on function part.ensure_upcoming_partitions() to postgres, service_role;

-- ---------------------------------------------------------------------------
-- Carrying row policies across the rebuild
-- ---------------------------------------------------------------------------

-- Reads every policy on a table back out of the catalogue as JSON. Called on the
-- old table before it is renamed away; the result is replayed onto the new one.
create or replace function part.capture_policies(p_src regclass)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'name', p.polname,
        'cmd',  case p.polcmd
                  when 'r' then 'select' when 'a' then 'insert'
                  when 'w' then 'update' when 'd' then 'delete'
                  else 'all' end,
        'permissive', case when p.polpermissive then 'permissive' else 'restrictive' end,
        'roles', (select coalesce(pg_catalog.string_agg(pg_catalog.quote_ident(r.rolname), ', '), 'public')
                    from pg_catalog.pg_roles r
                   where r.oid = any (p.polroles)),
        'using', pg_catalog.pg_get_expr(p.polqual, p.polrelid),
        'check', pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
      )
      order by p.polname
    ),
    '[]'::jsonb
  )
  from pg_catalog.pg_policy p
  where p.polrelid = p_src;
$$;

-- Replays captured policies onto a table and returns how many it created.
create or replace function part.replay_policies(p_dst regclass, p_policies jsonb)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_pol jsonb;
  v_sql text;
  v_n   integer := 0;
begin
  for v_pol in select * from jsonb_array_elements(p_policies) loop
    v_sql := pg_catalog.format(
      'create policy %I on %s as %s for %s to %s',
      v_pol->>'name', p_dst::text, v_pol->>'permissive', v_pol->>'cmd', v_pol->>'roles');

    if v_pol->>'using' is not null then
      v_sql := v_sql || pg_catalog.format(' using (%s)', v_pol->>'using');
    end if;
    if v_pol->>'check' is not null then
      v_sql := v_sql || pg_catalog.format(' with check (%s)', v_pol->>'check');
    end if;

    execute v_sql;
    v_n := v_n + 1;
  end loop;

  return v_n;
end
$$;

revoke all on function part.capture_policies(regclass) from public;
revoke all on function part.replay_policies(regclass, jsonb) from public;

-- ---------------------------------------------------------------------------
-- Renaming a table out of the way
-- ---------------------------------------------------------------------------

-- Index names are unique per schema, so the old table's indexes have to move
-- aside before the new table can claim the real names. Constraint names are
-- per-table and need no prefix, but renaming a unique or primary-key constraint
-- is what renames the index underneath it, so constraints go first.
--
-- Names are cut to leave room for the suffix rather than cut after it: an
-- identifier already at the 63-character limit would otherwise come back
-- unchanged and the rename would be to itself.
create or replace function part.rename_out_of_the_way(p_table text, p_suffix text)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_old text := p_table || p_suffix;
  v_rec record;
  v_room integer := 63 - pg_catalog.length(p_suffix);
begin
  execute pg_catalog.format('alter table public.%I rename to %I', p_table, v_old);

  for v_rec in
    select c.conname
      from pg_catalog.pg_constraint c
     where c.conrelid = ('public.' || pg_catalog.quote_ident(v_old))::regclass
       and c.contype in ('p', 'u')
  loop
    execute pg_catalog.format('alter table public.%I rename constraint %I to %I',
      v_old, v_rec.conname, pg_catalog.left(v_rec.conname, v_room) || p_suffix);
  end loop;

  for v_rec in
    select ic.relname
      from pg_catalog.pg_index i
      join pg_catalog.pg_class ic on ic.oid = i.indexrelid
     where i.indrelid = ('public.' || pg_catalog.quote_ident(v_old))::regclass
       -- The loop above already moved the indexes that sit under a constraint;
       -- picking them up again would suffix them twice.
       and not exists (
         select 1 from pg_catalog.pg_constraint c where c.conindid = i.indexrelid
       )
  loop
    execute pg_catalog.format('alter index public.%I rename to %I',
      v_rec.relname, pg_catalog.left(v_rec.relname, v_room) || p_suffix);
  end loop;

  return v_old;
end
$$;

revoke all on function part.rename_out_of_the_way(text, text) from public;

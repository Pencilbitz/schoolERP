-- =============================================================================
-- 0476 — the half of partitioning that pays for itself
--
-- Session A split five time-series tables into a partition a month and wrote the
-- half that CREATES them. Its own log says what was left:
--
--     "Retention is now possible but not configured. Dropping a retired month is
--      a `drop table part.<name>` and nothing has been written to do it. That is
--      the half of partitioning that pays for itself."
--
-- Session E left the same debt for the outbox: "Terminal rows are never
-- deleted." Both are OI-20.
--
-- ── What this does NOT decide ───────────────────────────────────────────────
-- **How long a school must keep its records.** That is a legal and contractual
-- question, it differs by board and by state, and it is not a decision to take
-- in a migration. So `keep_months` is NULL for every table holding school data —
-- attendance, the staff register, the punch log and the delivery history are
-- registered, reported on, and never dropped until somebody sets a number:
--
--     update part.partitioned_tables set keep_months = 84 where table_name = 'attendance';
--
-- ── What it does decide ─────────────────────────────────────────────────────
-- Three tables whose contents are OPERATIONAL rather than a school record, where
-- keeping them for ever is cost with no owner:
--
--     app_errors      6 months   diagnostics; 0345 built it to find live bugs
--     school_runs     6 months   per-school job history
--     message_outbox  3 months   a QUEUE. `message_log` is the permanent record
--                                of what was sent; a terminal outbox row is a
--                                receipt for work already recorded elsewhere
--
-- ── Why dropping a partition and not deleting rows ─────────────────────────
-- `delete from attendance where date < …` at 2.5 billion rows a year is hours of
-- work, a table-sized write to the WAL, and a bloated heap afterwards. Dropping
-- the month is a catalogue update: instant, and it gives the disk back. That is
-- the entire reason those tables were partitioned.
--
-- ── Safety ──────────────────────────────────────────────────────────────────
-- It only ever drops a table that is CURRENTLY A PARTITION of a table in the
-- registry, whose upper bound is strictly older than the cutoff. It cannot touch
-- a parent, a partition of something unregistered, or the current month. Tables
-- with a NULL `keep_months` are skipped entirely, which is the default and is
-- what every school-data table has.
-- =============================================================================

begin;

alter table part.partitioned_tables
  add column if not exists keep_months integer;

comment on column part.partitioned_tables.keep_months is
  'Months of history to keep before a retired partition may be dropped. NULL —
   the default — means NEVER DROP, which is correct for anything holding school
   records: how long those are kept is a legal decision, not a schema one.';

-- Operational data only. Every school-record table is deliberately left NULL.
update part.partitioned_tables set keep_months = 6 where table_name = 'app_errors';
update part.partitioned_tables set keep_months = 6 where table_name = 'school_runs';
update part.partitioned_tables set keep_months = 3 where table_name = 'message_outbox';

/**
 * What WOULD be dropped, and what is being kept for ever.
 *
 * A report rather than a side effect, because the first question anybody asks of
 * a retention job is "what is it about to do to my data".
 */
create or replace function part.retention_report()
returns table (
  table_name   text,
  keep_months  integer,
  partition    text,
  covers_until timestamptz,
  verdict      text
)
language sql
stable
security definer
set search_path to ''
as $$
  select reg.table_name,
         reg.keep_months,
         child.relname::text,
         (pg_catalog.regexp_match(
            pg_catalog.pg_get_expr(child.relpartbound, child.oid),
            'TO \(''([^'']+)''')
         )[1]::timestamptz,
         case
           when reg.keep_months is null then 'kept — no retention set'
           when (pg_catalog.regexp_match(
                   pg_catalog.pg_get_expr(child.relpartbound, child.oid),
                   'TO \(''([^'']+)''')
                )[1]::timestamptz
                < pg_catalog.now() - (reg.keep_months || ' months')::interval
             then 'DROPPABLE'
           else 'kept — inside the window'
         end
  from part.partitioned_tables reg
  join pg_catalog.pg_class parent
    on parent.relname = reg.table_name and parent.relnamespace = 'public'::regnamespace
  join pg_catalog.pg_inherits inh on inh.inhparent = parent.oid
  join pg_catalog.pg_class child on child.oid = inh.inhrelid
  order by reg.table_name, child.relname;
$$;

comment on function part.retention_report() is
  'What a retention run would drop, keep, and never touch. Read this before
   setting `keep_months` on anything holding school records.';

/**
 * Drop the months that have aged out.
 *
 * Reports what it did in the same shape `ensure_upcoming_partitions` does, and
 * for the same reason: a job that silently does nothing and a job that silently
 * does everything look identical in a cron log.
 */
create or replace function part.drop_retired_partitions()
returns text
language plpgsql
volatile
security definer
set search_path to ''
as $$
declare
  v_row    record;
  v_report text := '';
begin
  for v_row in
    select table_name, partition from part.retention_report() where verdict = 'DROPPABLE'
  loop
    begin
      execute pg_catalog.format('drop table part.%I', v_row.partition);
      v_report := v_report || pg_catalog.format('%s ', v_row.partition);
    exception when others then
      -- Reported, never swallowed: a partition that will not drop is a disk that
      -- keeps filling, and this line is the only warning anybody gets.
      v_report := v_report || pg_catalog.format('%s:FAILED(%s) ', v_row.partition, sqlerrm);
      raise warning 'part.drop_retired_partitions: % failed: %', v_row.partition, sqlerrm;
    end;
  end loop;

  if v_report = '' then return 'nothing to retire'; end if;
  return 'dropped ' || v_report;
end $$;

revoke all on function part.drop_retired_partitions() from public, anon, authenticated;

-- 20:55 UTC — after the partition CREATOR at 20:40, so a month is never dropped
-- in the same minute the next one is being made.
select cron.unschedule(jobid) from cron.job where command like '%drop_retired_partitions%';
select cron.schedule('partition-retention', '55 20 * * *', $$select part.drop_retired_partitions()$$);

commit;

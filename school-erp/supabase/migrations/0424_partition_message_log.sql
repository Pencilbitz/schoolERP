-- 0424 — `message_log` becomes one table per month.
--
-- 500k–1M rows a day is the number this plan is built for: roughly 300 million a
-- year, all of it write-once and read by recent window. Every reader asks
-- "this school, lately" or "this campaign", and a retired quarter should leave
-- by DROP rather than by a delete that rewrites the indexes.
--
-- The partition key is `created_at`, with month boundaries at IST midnight so a
-- month here is the month the console shows.
--
-- `vw_communication_reach` counts rows in this table, so it holds a dependency
-- on it and has to be released before the swap. It is read back out of the
-- catalogue and put back verbatim rather than retyped here — including
-- security_invoker, which is what makes the view obey the reader's policies
-- instead of its owner's.

begin;

create temporary table _message_log_check on commit drop as
select (select count(*) from public.message_log)             as row_count,
       part.capture_policies('public.message_log'::regclass) as policies,
       pg_get_viewdef('public.vw_communication_reach'::regclass, true) as view_def,
       (select reloptions from pg_class where oid = 'public.vw_communication_reach'::regclass)
                                                             as view_opts,
       (select coalesce(
                 jsonb_agg(jsonb_build_object('grantee', grantee, 'priv', privilege_type)),
                 '[]'::jsonb)
          from information_schema.role_table_grants
         where table_schema = 'public'
           and table_name = 'vw_communication_reach')        as view_grants;

drop view public.vw_communication_reach;

select part.rename_out_of_the_way('message_log', '_unpart');

create table public.message_log (
  like public.message_log_unpart
    including defaults
    including constraints
    including comments
    including generated
    including storage
    including compression
) partition by range (created_at);

alter table public.message_log
  add constraint message_log_pkey primary key (id, created_at);

create index idx_message_log_entity
  on public.message_log (entity_type, entity_id);

create index idx_message_log_school
  on public.message_log (school_id, created_at desc);

alter table public.message_log
  add constraint message_log_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

alter table public.message_log
  add constraint message_log_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('message_log', 'created_at', 'timestamptz');

select part.ensure_month_partitions(
  'message_log',
  coalesce(
    (select (min(created_at) at time zone 'Asia/Kolkata')::date from public.message_log_unpart),
    now()::date),
  (now()::date + interval '6 months')::date
);

insert into public.message_log select * from public.message_log_unpart;

alter table public.message_log enable row level security;

select part.replay_policies('public.message_log'::regclass, policies)
  from _message_log_check;

grant all on table public.message_log to postgres, anon, authenticated, service_role;

do $$
declare
  v_expected bigint;
  v_actual   bigint;
  v_policies integer;
  v_replayed integer;
begin
  select row_count, jsonb_array_length(policies) into v_expected, v_policies
    from _message_log_check;
  select count(*) into v_actual from public.message_log;
  select count(*) into v_replayed from pg_policy where polrelid = 'public.message_log'::regclass;

  if v_actual <> v_expected then
    raise exception 'message_log: copied % rows, expected %', v_actual, v_expected;
  end if;
  if v_replayed <> v_policies then
    raise exception 'message_log: replayed % policies, expected %', v_replayed, v_policies;
  end if;
end
$$;

drop table public.message_log_unpart;

-- ---------------------------------------------------------------------------
-- The view, back as it was
-- ---------------------------------------------------------------------------

do $$
declare
  v_row   record;
  v_opts  text := '';
  v_grant jsonb;
begin
  select view_def, view_opts, view_grants into v_row from _message_log_check;

  if v_row.view_opts is not null then
    v_opts := ' with (' || array_to_string(v_row.view_opts, ', ') || ')';
  end if;

  execute 'create view public.vw_communication_reach' || v_opts || ' as ' || v_row.view_def;

  for v_grant in select * from jsonb_array_elements(v_row.view_grants) loop
    execute format('grant %s on public.vw_communication_reach to %s',
      v_grant->>'priv',
      case when upper(v_grant->>'grantee') = 'PUBLIC'
           then 'public' else quote_ident(v_grant->>'grantee') end);
  end loop;
end
$$;

commit;

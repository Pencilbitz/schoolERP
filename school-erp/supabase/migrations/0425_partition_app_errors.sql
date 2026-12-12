-- 0425 — `app_errors` becomes one table per month.
--
-- The one table in this batch that nobody reads by school: /master/monitoring
-- reads it by time. That is also what makes it the easiest to retire — a quarter
-- of stale dev noise leaves by DROP instead of by a delete across the whole
-- table.
--
-- The partition key is `created_at`, with month boundaries at IST midnight.
-- `last_seen_at` moves after insert and `created_at` does not, which is what
-- makes created_at the right key: a folded row never has to change partition.
--
-- The primary key becomes (id, created_at), and record_app_error() is amended at
-- the foot of this file to carry the date through its fold.

begin;

create temporary table _app_errors_check on commit drop as
select (select count(*) from public.app_errors)             as row_count,
       part.capture_policies('public.app_errors'::regclass) as policies;

select part.rename_out_of_the_way('app_errors', '_unpart');

create table public.app_errors (
  like public.app_errors_unpart
    including defaults
    including constraints
    including comments
    including generated
    including storage
    including compression
) partition by range (created_at);

alter table public.app_errors
  add constraint app_errors_pkey primary key (id, created_at);

create index idx_app_errors_school
  on public.app_errors (school_id, created_at desc);

create index idx_app_errors_signature
  on public.app_errors (signature, last_seen_at desc);

create index idx_app_errors_time
  on public.app_errors (created_at desc);

alter table public.app_errors
  add constraint app_errors_actor_id_fkey
  foreign key (actor_id) references public.profiles(id) on delete set null;

alter table public.app_errors
  add constraint app_errors_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('app_errors', 'created_at', 'timestamptz');

select part.ensure_month_partitions(
  'app_errors',
  coalesce(
    (select (min(created_at) at time zone 'Asia/Kolkata')::date from public.app_errors_unpart),
    now()::date),
  (now()::date + interval '6 months')::date
);

insert into public.app_errors select * from public.app_errors_unpart;

alter table public.app_errors enable row level security;

select part.replay_policies('public.app_errors'::regclass, policies)
  from _app_errors_check;

grant all on table public.app_errors to postgres, anon, authenticated, service_role;

do $$
declare
  v_expected bigint;
  v_actual   bigint;
  v_policies integer;
  v_replayed integer;
begin
  select row_count, jsonb_array_length(policies) into v_expected, v_policies
    from _app_errors_check;
  select count(*) into v_actual from public.app_errors;
  select count(*) into v_replayed from pg_policy where polrelid = 'public.app_errors'::regclass;

  if v_actual <> v_expected then
    raise exception 'app_errors: copied % rows, expected %', v_actual, v_expected;
  end if;
  if v_replayed <> v_policies then
    raise exception 'app_errors: replayed % policies, expected %', v_replayed, v_policies;
  end if;
end
$$;

drop table public.app_errors_unpart;

-- ---------------------------------------------------------------------------
-- The fold learns which month it is bumping
-- ---------------------------------------------------------------------------
--
-- Unchanged from 0345 apart from three lines, marked below: the folded row's
-- `created_at` is read out with its id and used in the UPDATE. Without it the
-- bump would visit every month, and a render loop is exactly when it runs.

CREATE OR REPLACE FUNCTION public.record_app_error(p_source text, p_message text, p_route text DEFAULT NULL::text, p_url text DEFAULT NULL::text, p_digest text DEFAULT NULL::text, p_stack text DEFAULT NULL::text, p_context jsonb DEFAULT '{}'::jsonb, p_user_agent text DEFAULT NULL::text, p_ip text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor  uuid;
  v_school uuid;
  v_role   text;
  v_name   text;
  v_route  text;
  v_msg    text;
  v_sig    text;
  v_id     uuid;
  v_created timestamptz;               -- 0425: which month v_id lives in
  v_ip     inet;
begin
  v_msg := left(btrim(coalesce(p_message, '')), 2000);
  if v_msg = '' then
    return null;                       -- nothing to record, and nothing to fail over
  end if;

  if p_source is null or p_source not in ('client', 'server') then
    return null;
  end if;

  -- Identity comes from the session, never from the arguments.
  v_actor := auth.uid();
  begin
    v_school := public.active_school_id();
    v_role   := public.active_role();
  exception when others then
    v_school := null;                  -- signed out, or a token this row outlived
    v_role   := null;
  end;

  -- `actor_id` is a FK onto profiles. An auth user with no profile row is a
  -- real state here (mid-provisioning, or an operator), and must not turn a
  -- reported error into a constraint violation.
  select p.full_name into v_name from public.profiles p where p.id = v_actor;
  if not found then
    v_actor := null;
  end if;

  begin
    v_ip := nullif(btrim(coalesce(p_ip, '')), '')::inet;
  exception when others then
    v_ip := null;                      -- a proxy chain we could not parse
  end;

  v_route := left(coalesce(nullif(btrim(p_route), ''), 'unknown'), 200);
  v_sig   := public.app_error_signature(v_route, v_msg);

  -- A ceiling, because this function is granted to `anon` and PostgREST
  -- exposes it. The two-minute fold below stops a render LOOP, but it groups on
  -- the signature, so it does not stop somebody varying the message on purpose.
  -- Four schools do not produce 500 distinct faults in a minute; anything that
  -- does is not a school. Dropped silently — a reporter must never answer the
  -- caller with an error, and the console shows the rate it did record.
  if (select count(*) from public.app_errors
       where created_at > now() - interval '1 minute') >= 500 then
    return null;
  end if;

  -- A render loop reports the same failure many times a second. Fold it.
  -- 0425: created_at comes back with the id, to key the UPDATE below.
  select e.id, e.created_at into v_id, v_created
    from public.app_errors e
   where e.signature = v_sig
     and e.actor_id is not distinct from v_actor
     and e.school_id is not distinct from v_school
     and e.last_seen_at > now() - interval '2 minutes'
   order by e.last_seen_at desc
   limit 1;

  if v_id is not null then
    update public.app_errors
       set repeat_count = repeat_count + 1,
           last_seen_at = now()
     where id = v_id
       -- 0425: the table is partitioned on created_at, and without this the
       -- bump would open every month instead of one.
       and created_at = v_created;
    return v_id;
  end if;

  insert into public.app_errors (
    school_id, actor_id, actor_name, actor_role,
    source, route, url, digest, message, stack, context,
    user_agent, ip_address, signature
  ) values (
    v_school, v_actor, v_name, v_role,
    p_source, v_route, left(p_url, 500), left(p_digest, 100),
    v_msg, left(p_stack, 8000), coalesce(p_context, '{}'::jsonb),
    left(p_user_agent, 500), v_ip, v_sig
  )
  returning id into v_id;

  return v_id;
exception when others then
  -- Last resort. The caller is already showing the user an error screen; it
  -- must not also fail on the attempt to say so.
  return null;
end;
$function$;

commit;

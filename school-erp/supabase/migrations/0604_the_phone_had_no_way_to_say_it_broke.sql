-- =============================================================================
-- 0604 — the phone had no way to say it broke.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- 0345 gave this platform an error log and 0425 made it a table per month.
-- Both are about the WEB app. The Flutter app — which is what a parent actually
-- holds, and which is now the only way most families reach the school at all —
-- had no reporter of any kind: no `FlutterError.onError`, no zone handler, no
-- crash reporting. A crash on a phone produced a grey screen and, on Android, a
-- line in a logcat buffer nobody will ever read. There was no artefact.
--
-- That is a worse blind spot than the one 0345 closed, because the web at least
-- had a `digest` on screen. The app had a parent saying "it closed itself".
--
-- ── What this changes, and what it deliberately does not ───────────────────
-- Exactly one thing: `source` learns a third value, 'mobile'. That is all the
-- database needed.
--
--   * No new COLUMNS. The platform, the OS version and the app's build number
--     go into `context`, which is already jsonb, already read by
--     /master/monitoring, and already carries `boundary`, `code` and `hint`.
--     Adding real columns would mean an ALTER on a partitioned parent and every
--     month beneath it, to hold three strings that are never filtered on.
--
--   * No new ARGUMENTS. This is the important one. Adding `p_platform` and
--     `p_app_version` would create a SECOND function of a different arity, and
--     the old one keeps its grants — so PostgREST would see two overloads of
--     `record_app_error` and refuse to choose, with "Could not choose the best
--     candidate function". That failure has bitten this project before (0295's
--     group permissions). A reporter is the last place to introduce it: the
--     error it raises could only ever be reported through itself.
--
-- So the signature is byte-for-byte the one 0425 left, the grants carry over
-- untouched, and the web app's reporter does not change behaviour at all.
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. `source` learns 'mobile'                                               */
/*                                                                            */
/* The constraint is found rather than named. 0345 created it inline on a      */
/* plain table, and 0425 re-created the table with `like … including          */
/* constraints` before partitioning it — so the name it ended up with depends  */
/* on which of those two paths the environment took, and the partitions may    */
/* each hold an inherited copy. Dropping from the partitioned PARENT removes   */
/* the inherited ones with it, which is why the parent is handled first.       */
/* -------------------------------------------------------------------------- */
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl, con.conname as name
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
     where con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%source%'
       and (
         c.oid = 'public.app_errors'::regclass
         or c.oid in (
           select inhrelid from pg_inherits
            where inhparent = 'public.app_errors'::regclass
         )
       )
     -- Parent ('p') before partition ('r'): dropping it on the parent takes the
     -- children's inherited copies with it, and dropping an inherited
     -- constraint directly on a child raises instead.
     order by case when c.relkind = 'p' then 0 else 1 end
  loop
    begin
      execute format('alter table %s drop constraint %I', r.tbl, r.name);
    exception when others then
      -- Already gone with the parent's. Not a failure.
      raise notice '0604: % on % was already removed (%)', r.name, r.tbl, sqlerrm;
    end;
  end loop;
end $$;

alter table public.app_errors
  add constraint app_errors_source_check
  check (source in ('client', 'server', 'mobile'));

comment on column public.app_errors.source is
  'Where it failed: ''client'' a browser render, ''server'' an action or loader, ''mobile'' the Flutter app. Platform and build live in context.';

/* -------------------------------------------------------------------------- */
/* 2. The writer accepts it                                                   */
/*                                                                            */
/* Unchanged from 0425 apart from ONE line — the guard below, marked. The      */
/* whole body is restated rather than patched because `create or replace` has  */
/* no other form, and a reader comparing this against 0425 should be able to   */
/* see that nothing else moved.                                               */
/*                                                                            */
/* Note what is still absent: a `p_school` argument. The identity comes from   */
/* the session here exactly as it does for the web, which is what makes the    */
/* console's "which schools" count trustworthy — a PHONE, which is a far       */
/* easier thing to tamper with than a browser, cannot claim to be somewhere    */
/* else. The app sends the message; the database decides whose it is.          */
/* -------------------------------------------------------------------------- */
create or replace function public.record_app_error(
  p_source     text,
  p_message    text,
  p_route      text default null,
  p_url        text default null,
  p_digest     text default null,
  p_stack      text default null,
  p_context    jsonb default '{}'::jsonb,
  p_user_agent text default null,
  p_ip         text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $function$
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

  -- 0604: 'mobile' joins the two 0345 knew about. The ONLY changed line.
  if p_source is null or p_source not in ('client', 'server', 'mobile') then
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

comment on function public.record_app_error is
  'The only writer of app_errors. Takes the failure from the caller and the identity from the session. Sources: client, server, mobile.';

/*
 * Re-granted although `create or replace` preserves privileges, because the
 * phone is a NEW caller and this is the line that says it is allowed. `anon`
 * matters more here than it does for the web: the app opens on a stored
 * session that may have expired overnight, and a crash during that refresh is
 * precisely the one worth seeing.
 */
grant execute on function public.record_app_error(
  text, text, text, text, text, text, jsonb, text, text
) to anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Prove it, here, rather than finding out from a phone                    */
/*                                                                            */
/* The guard this migration edits is a silent one: `record_app_error` returns  */
/* null for a source it does not know, and the app is fire-and-forget, so a    */
/* typo in the string above would present as "the mobile reporter does not     */
/* work" with nothing anywhere to say why. Checked at migration time instead.  */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_id  uuid;
  v_src text;
begin
  v_id := public.record_app_error(
    'mobile',
    '0604 self-test — if this row is in the console, the cleanup below failed',
    'selftest:0604'
  );

  if v_id is null then
    raise exception
      '0604: record_app_error refused source ''mobile''. (If app_errors took '
      'more than 500 rows in the last minute, the throttle returns null too — '
      're-run.)';
  end if;

  select source into v_src from public.app_errors where id = v_id;

  if v_src is distinct from 'mobile' then
    raise exception '0604: row % landed with source %, expected ''mobile''', v_id, v_src;
  end if;

  -- Plain delete, because app_errors has no delete trigger — `purge_app_errors`
  -- removes rows the same way.
  delete from public.app_errors where id = v_id;

  raise notice '0604: source ''mobile'' is accepted, was verified, and the probe row is gone.';
end $$;

commit;

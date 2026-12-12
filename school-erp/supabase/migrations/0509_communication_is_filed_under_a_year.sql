-- =============================================================================
-- 0509 — a message is filed under the year it was sent in
--
-- ── What 0508 left ─────────────────────────────────────────────────────────
-- 0508 gave the Inbox its missing half of the tenancy rule: this post is mine
-- AND it was raised in the school this session is standing in. The second half
-- of the same question is the year, and the communication module had no answer
-- to it at all — not one of its eleven tables carries `academic_session_id`,
-- and not one of its screens narrows by the year in the header.
--
-- Everywhere else in this system a record is filed under a year: a child is
-- enrolled in one, a receipt is raised in one, a mark is entered in one, and
-- 48 tables carry the column to say which. Communication alone answered "show
-- me 2027-28" with every notice the school has ever sent. Switch the year and
-- the whole app moves except this module, which keeps showing the same 698 log
-- rows and the same 80 campaigns under every year on the list.
--
-- ── Where the year comes from, and why nothing has to remember it ──────────
-- For a student or a fee structure the year is a CHOICE — you enrol a child
-- into a year, and the form asks. For a message it is not: a notice sent on
-- 24 September 2026 happened in whatever year contains that date, and no
-- composer should be asked to confirm it.
--
-- So it is derived, by `academic_session_on()` below, and stamped by a BEFORE
-- INSERT trigger rather than by the writers. That matters more than it looks:
-- `communications` alone is written from nine call sites, `message_log` from
-- three, `notifications` from three more, and a rule that has to be repeated in
-- fifteen places is a rule that will be missed in the sixteenth — this codebase
-- has already paid for that once, in the report cards that were built in five
-- places and printed empty from the one that forgot.
--
-- The trigger fills only when the column is null, so a future screen that
-- genuinely wants to compose INTO next year can still say so.
--
-- ── Dates are read in the school's own timezone ────────────────────────────
-- `created_at` is a timestamptz and a session's boundaries are plain dates. A
-- notice sent at 00:30 IST on 1 April is in the new year; compared in UTC it is
-- 19:00 on 31 March and lands in the old one. Every boundary-night message in
-- an Indian school would be filed a year early. So the comparison goes through
-- `school_settings.timezone`, which every school on this database has set.
--
-- ── A row that belongs to no year stays unfiled, and says so ───────────────
-- If the school has defined no year containing that date, the column stays
-- null rather than being rounded into the nearest one. An unfiled row does not
-- appear under a year — which is the honest answer, not a lost one: it happened
-- outside every year the school has declared, and giving that year its dates
-- files it. The backfill below counts what it could not place instead of
-- reporting a clean sweep it did not make.
--
-- Schools with no academic year at all are unaffected in practice: the year
-- picker has nothing to select, so the screens do not narrow.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The year containing a moment, in the school's own clock                 */
/* -------------------------------------------------------------------------- */

create or replace function public.academic_session_on(p_school uuid, p_at timestamptz)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
    from public.academic_sessions a
   where a.school_id = p_school
     and a.start_date is not null
     and a.end_date is not null
     and (p_at at time zone coalesce(
           (select s.timezone from public.school_settings s where s.school_id = p_school),
           'Asia/Kolkata'))::date between a.start_date and a.end_date
   limit 1
$$;

comment on function public.academic_session_on(uuid, timestamptz) is
  'The academic year of a school that contains this moment, read in that '
  'school''s own timezone. At most one by construction — academic_sessions '
  'carries an exclusion constraint forbidding overlapping date ranges. Null '
  'when no declared year contains it. See 0509.';

grant execute on function public.academic_session_on(uuid, timestamptz) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The stamp                                                               */
/*                                                                            */
/* One trigger function for all four tables: each carries `school_id` and      */
/* `created_at`, which is the whole of what the rule needs. Column defaults    */
/* have already been applied by the time a BEFORE INSERT trigger runs, so      */
/* `new.created_at` is the row's real timestamp even when the insert omitted   */
/* it — which every one of them does.                                         */
/* -------------------------------------------------------------------------- */

create or replace function public.stamp_academic_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.academic_session_id is null and new.school_id is not null then
    new.academic_session_id :=
      public.academic_session_on(new.school_id, coalesce(new.created_at, now()));
  end if;
  return new;
end $$;

comment on function public.stamp_academic_session() is
  'Files a communication row under the year containing its own created_at, '
  'unless the writer named one. Fifteen insert sites across four tables, and '
  'none of them has to know. See 0509.';

/* -------------------------------------------------------------------------- */
/* 3. The column, the trigger and the index, on each of the four record       */
/*    tables                                                                  */
/*                                                                            */
/* Records of what happened, all four. The module's CONFIGURATION tables —     */
/* templates, alert rules, routing and approval settings — are deliberately    */
/* left alone: a notice design is not a thing that happened in a year, any     */
/* more than a report card design is, and filing them would make a school      */
/* re-create every template each April.                                        */
/*                                                                            */
/* `message_outbox` is left alone too. It is a queue that drains into          */
/* `message_log` within minutes and is never listed under a year; the row that */
/* outlives the send is the log row, and that one is filed.                    */
/* -------------------------------------------------------------------------- */

do $$
declare
  t text;
begin
  foreach t in array array[
    'communications', 'message_log', 'notifications', 'communication_alert_log'
  ] loop
    execute format(
      'alter table public.%I add column if not exists academic_session_id uuid
         references public.academic_sessions(id) on delete set null', t);

    execute format(
      'comment on column public.%I.academic_session_id is %L', t,
      'The academic year containing this row''s created_at, stamped on insert '
      'by stamp_academic_session(). Null only where the school has declared no '
      'year covering that date. See 0509.');

    execute format('drop trigger if exists trg_%s_academic_session on public.%I', t, t);
    execute format(
      'create trigger trg_%s_academic_session before insert on public.%I
         for each row execute function public.stamp_academic_session()', t, t);

    -- Every narrowed read is "this school, this year, newest first".
    execute format(
      'create index if not exists idx_%s_school_session_time
         on public.%I (school_id, academic_session_id, created_at desc)', t, t);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 4. Backfill                                                                */
/* -------------------------------------------------------------------------- */

update public.communications set academic_session_id =
  public.academic_session_on(school_id, created_at) where academic_session_id is null;

update public.message_log set academic_session_id =
  public.academic_session_on(school_id, created_at) where academic_session_id is null;

update public.notifications set academic_session_id =
  public.academic_session_on(school_id, created_at) where academic_session_id is null;

update public.communication_alert_log set academic_session_id =
  public.academic_session_on(school_id, created_at) where academic_session_id is null;

/* -------------------------------------------------------------------------- */
/* 5. The module dashboard learns to ask about one year                       */
/*                                                                            */
/* `communication_dashboard()` counted every campaign the school had ever      */
/* sent, under whatever year was on screen. It takes the year now.            */
/*                                                                            */
/* The zero-argument form is DROPPED rather than left beside the new one. A    */
/* `create or replace ... (p_session_id uuid default null)` makes a SECOND     */
/* function, and PostgREST cannot then tell which one a no-argument call       */
/* means — it answers PGRST203 and the whole dashboard goes blank. Chat's      */
/* group-permission RPC has already been through exactly this.                */
/*                                                                            */
/* Null means "every year", which is what a school with no declared year sees  */
/* and what the sweepers get. Body otherwise 0092's, with one predicate added. */
/* -------------------------------------------------------------------------- */

drop function if exists public.communication_dashboard();

create or replace function public.communication_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  msgs as (
    select c.channel, c.status, c.audience, c.delivered_count, c.failed_count,
           to_char((c.created_at at time zone sc.tz), 'YYYY-MM') as ym
    from public.communications c, scope sc
    where c.school_id = sc.school_id
      and (p_session_id is null or c.academic_session_id = p_session_id)
  ),
  months as (
    select to_char(m, 'YYYY-MM') as ym, to_char(m, 'Mon') as label, m as month_start
    from scope sc,
         generate_series(
           date_trunc('month', (now() at time zone sc.tz)) - interval '11 months',
           date_trunc('month', (now() at time zone sc.tz)),
           interval '1 month'
         ) as m
  )
  select jsonb_build_object(
    'total',     (select count(*) from msgs),
    'sent',      (select count(*) from msgs where status = 'sent'),
    'draft',     (select count(*) from msgs where status = 'draft'),
    'failed',    (select count(*) from msgs where status = 'failed'),
    'delivered', (select coalesce(sum(delivered_count), 0) from msgs),
    'failures',  (select coalesce(sum(failed_count), 0) from msgs),

    'by_channel', (
      select coalesce(jsonb_agg(jsonb_build_object('name', channel, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (select channel, count(*) as n from msgs group by channel) q
    ),
    'by_audience', (
      select coalesce(jsonb_agg(jsonb_build_object('name', audience, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (select audience, count(*) as n from msgs group by audience) q
    ),
    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.n, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select ym, count(*) as n from msgs group by ym) t on t.ym = mo.ym
    ),

    -- What this month has spent against what the plan allows. Not narrowed by
    -- year: a quota is billed per calendar month against the school's plan, and
    -- it is spent whichever year the notices were filed under.
    'usage', (
      select coalesce(jsonb_build_object(
        'sms', u.sms_count, 'email', u.email_count, 'push', u.push_count
      ), '{}'::jsonb)
      from public.tenant_usage u, scope sc
      where u.school_id = sc.school_id
        and u.period = date_trunc('month', (now() at time zone sc.tz))::date
    ),
    'quota', (
      select coalesce(jsonb_build_object('sms', p.sms_quota, 'email', p.email_quota), '{}'::jsonb)
      from public.school_subscriptions s
      join public.subscription_plans p on p.id = s.plan_id
      cross join scope sc
      where s.school_id = sc.school_id
    ),
    'channels_configured', (
      select coalesce(jsonb_agg(i.kind order by i.kind), '[]'::jsonb)
      from public.school_integrations i, scope sc
      where i.school_id = sc.school_id and i.is_enabled and i.is_verified
    )
  )
$$;

grant execute on function public.communication_dashboard(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Self-check                                                              */
/*                                                                            */
/* Three claims, on real rows: the backfill left nothing placeable unfiled, a  */
/* fresh insert files itself without being told, and a writer who names a year */
/* keeps it.                                                                  */
/* -------------------------------------------------------------------------- */

do $$
declare
  t           text;
  v_unfiled   bigint;
  v_placeable bigint;
  v_school    uuid;
  v_year      uuid;
  v_other     uuid;
  v_id        uuid;
  v_got       uuid;
begin
  foreach t in array array[
    'communications', 'message_log', 'notifications', 'communication_alert_log'
  ] loop
    execute format(
      'select count(*) filter (where academic_session_id is null),
              count(*) filter (where academic_session_id is null
                               and public.academic_session_on(school_id, created_at) is not null)
         from public.%I', t)
      into v_unfiled, v_placeable;

    if v_placeable > 0 then
      raise exception '0509 FAILED: % row(s) in % could have been filed and were not',
        v_placeable, t;
    end if;
    raise notice '0509: % — % row(s) left unfiled, none of them placeable', t, v_unfiled;
  end loop;

  -- A school with a year, so the stamp has something to find.
  select a.school_id, a.id into v_school, v_year
    from public.academic_sessions a
   where a.start_date <= (now() at time zone 'Asia/Kolkata')::date
     and a.end_date   >= (now() at time zone 'Asia/Kolkata')::date
   limit 1;

  if v_school is null then
    raise notice '0509: no school has a year covering today — stamp not exercised';
    return;
  end if;

  insert into public.notifications (school_id, user_id, title, kind)
  select v_school, p.id, 'zz-0509 stamp probe', 'info'
    from public.profiles p where p.school_id = v_school limit 1
  returning id, academic_session_id into v_id, v_got;

  if v_id is null then
    raise notice '0509: no profile in that school — stamp not exercised';
  elsif v_got is distinct from v_year then
    delete from public.notifications where id = v_id;
    raise exception '0509 FAILED: a new row was filed under %, expected %', v_got, v_year;
  else
    raise notice '0509: a new message files itself under the current year unasked';
  end if;
  delete from public.notifications where id = v_id;

  -- ...and a writer that names a year is not overruled.
  select a.id into v_other from public.academic_sessions a
   where a.school_id = v_school and a.id <> v_year limit 1;

  if v_other is not null then
    insert into public.notifications (school_id, user_id, title, kind, academic_session_id)
    select v_school, p.id, 'zz-0509 explicit probe', 'info', v_other
      from public.profiles p where p.school_id = v_school limit 1
    returning id, academic_session_id into v_id, v_got;

    if v_got is distinct from v_other then
      delete from public.notifications where id = v_id;
      raise exception '0509 FAILED: an explicit year was overwritten by the trigger';
    end if;
    delete from public.notifications where id = v_id;
    raise notice '0509: a writer that names a year keeps it';
  end if;
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0656 — a parent is named by their child
--
-- ── The ask ─────────────────────────────────────────────────────────────────
-- "show student name with father or mother name" — a school knows a family by
-- the CHILD. "Rajesh Agarwal" in a read list or a chat means nothing to a class
-- teacher with forty families; "Nitya Agarwal · Father (Rajesh Agarwal)" is
-- who they are looking for. And the father and the mother each hold their own
-- login (`guardians.relation`, 0133), so each is named by their own relation.
--
-- ── What this adds ─────────────────────────────────────────────────────────
--   family_label(profile, school)  internal: the label, or null for anybody
--                                  who is not an active guardian there.
--                                  Not callable by clients.
--   family_labels(profile ids)     the labels for a list of logins, for the
--                                  chat list and the app. Staff of the
--                                  caller's school may ask about anyone in it;
--                                  anybody else only about themselves.
--   campaign_recipients            (0596) re-made so the read list names a
--                                  parent by their child, and says 'parent'.
-- =============================================================================

begin;

create or replace function public.family_label(p_profile uuid, p_school uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  with g as (
    select g.id, g.full_name, g.relation
      from public.guardians g
     where g.profile_id = p_profile
       and g.school_id = p_school
       and g.is_active
     limit 1
  ),
  kids as (
    select btrim(concat_ws(' ', s.first_name, s.last_name)) as name, gs.relation, gs.is_primary
      from g
      join public.guardian_students gs on gs.guardian_id = g.id
      join public.students s on s.id = gs.student_id
     where coalesce(s.status, 'active') = 'active'
     order by gs.is_primary desc, s.first_name
     limit 3
  )
  select concat(
           (select string_agg(k.name, ' & ') from kids k),
           ' · ',
           initcap(coalesce((select k.relation::text from kids k limit 1), g.relation::text, 'parent')),
           ' (', g.full_name, ')'
         )
    from g
   where exists (select 1 from kids)
$$;

revoke all on function public.family_label(uuid, uuid) from public, anon, authenticated;

create or replace function public.family_labels(p_profiles uuid[])
returns table (profile_id uuid, label text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid := public.current_school_id();
  v_staff  boolean;
begin
  if v_uid is null or v_school is null or p_profiles is null then return; end if;

  select exists (
    select 1 from public.staff s where s.profile_id = v_uid and s.school_id = v_school
  ) or public.is_school_admin() into v_staff;

  return query
  select x.id, public.family_label(x.id, v_school)
    from (select distinct unnest(p_profiles[1:500]) as id) x
   where (v_staff or x.id = v_uid)
     and public.family_label(x.id, v_school) is not null;
end
$$;

revoke all on function public.family_labels(uuid[]) from public, anon;
grant execute on function public.family_labels(uuid[]) to authenticated;

-- ── campaign_recipients, with parents named by their child ─────────────────
create or replace function public.campaign_recipients(
  p_campaign uuid,
  p_limit int default 500
)
returns table (
  source     text,
  name       text,
  kind       text,
  channel    text,
  status     text,
  error      text,
  at         timestamptz,
  read_at    timestamptz
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_school uuid;
  v_limit  int := least(greatest(coalesce(p_limit, 500), 1), 2000);
begin
  if auth.uid() is null or p_campaign is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  if not exists (
    select 1 from public.communications c
     where c.id = p_campaign and c.school_id = v_school
  ) then
    return;
  end if;
  if not public.can_access('communication', false) then
    return;
  end if;

  return query
  select t.source, t.name, t.kind, t.channel, t.status, t.error, t.at, t.read_at
  from (
  select
    'log'::text,
    coalesce(public.family_label(p.id, v_school), nullif(btrim(p.full_name), ''), ml.recipient),
    coalesce(ml.recipient_kind, 'other'),
    ml.channel,
    ml.status,
    ml.error,
    ml.created_at,
    null::timestamptz
  from public.message_log ml
  left join public.profiles p on p.id = ml.recipient_profile_id
  where ml.school_id = v_school
    and ml.entity_type = 'communications'
    and ml.entity_id = p_campaign

  union all

  select
    'bell'::text,
    coalesce(public.family_label(p.id, v_school), nullif(btrim(p.full_name), ''), 'Somebody with a login'),
    -- A guardian login is a parent whatever else it is; anybody else's hat
    -- stays unknown (see 0596).
    case when public.family_label(p.id, v_school) is not null then 'parent' else 'other' end,
    'app'::text,
    case when n.read_at is null then 'unread' else 'read' end,
    null::text,
    n.created_at,
    n.read_at
  from public.notifications n
  left join public.profiles p on p.id = n.user_id
  where n.school_id = v_school
    and n.entity_type = 'communications'
    and n.entity_id = p_campaign

  union all

  select
    'notice'::text,
    coalesce(public.family_label(p.id, v_school), nullif(btrim(p.full_name), ''), 'Somebody with a login'),
    case when public.family_label(p.id, v_school) is not null then 'parent' else 'other' end,
    'board'::text,
    'read'::text,
    null::text,
    r.read_at,
    r.read_at
  from public.communication_reads r
  left join public.profiles p on p.id = r.profile_id
  where r.school_id = v_school
    and r.communication_id = p_campaign
  ) as t(source, name, kind, channel, status, error, at, read_at)
  order by t.at desc nulls last
  limit v_limit;
end $$;

revoke all on function public.campaign_recipients(uuid, int) from public, anon;
grant execute on function public.campaign_recipients(uuid, int) to authenticated;

do $$
declare
  v_def text := pg_get_functiondef('public.campaign_recipients(uuid, integer)'::regprocedure);
begin
  if has_function_privilege('anon', 'public.family_labels(uuid[])', 'EXECUTE') then
    raise exception '0656: anon can read family labels';
  end if;
  if has_function_privilege('authenticated', 'public.family_label(uuid, uuid)', 'EXECUTE') then
    raise exception '0656: the internal label helper is callable by clients';
  end if;
  if has_function_privilege('anon', 'public.campaign_recipients(uuid, integer)', 'EXECUTE') then
    raise exception '0656: anon can execute campaign_recipients';
  end if;
  if v_def not like '%c.school_id = v_school%' or v_def not like '%can_access(''communication'', false)%' then
    raise exception '0656: campaign_recipients lost its gate';
  end if;
  -- The helper plans and answers null for nobody.
  if public.family_label(null, null) is not null then
    raise exception '0656: family_label named nobody';
  end if;
  raise notice '0656 ok — a parent is named by their child';
end $$;

commit;

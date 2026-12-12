-- =============================================================================
-- 0020 — SHADOW MODE: run both permission engines, use the old answer, record
--        every disagreement.
--
-- Phase I-1 of docs/architecture/iam/18-data-model-and-delivery.md §18.9.
--
-- A permission cutover cannot be tested into confidence with fixtures, because
-- the dangerous cases are the ones nobody thought to write a fixture for. The
-- only evidence that means anything is a week of real traffic answering both
-- ways, with every disagreement written down.
--
-- The old answer always wins while this is on. Nothing a user experiences
-- depends on `iam.can()` until the flag flips in I-2.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists iam.shadow_disagreements (
  id            bigserial primary key,
  school_id     uuid,
  profile_id    uuid,
  role_text     text,             -- profiles.role at the time
  role_id       uuid,

  resource_path text not null,
  action        text not null,
  legacy_page   text,

  legacy_says   boolean not null,
  iam_says      boolean not null,

  route         text,             -- where it was observed
  occurred_at   timestamptz not null default now(),

  -- One row per distinct disagreement per user, with a count. A single wrong
  -- answer on a page a user opens forty times a day is one defect, not forty
  -- rows — and an unbounded log is one nobody reads.
  hit_count     integer not null default 1,
  last_seen_at  timestamptz not null default now()
);

create unique index if not exists uq_shadow_distinct
  on iam.shadow_disagreements (profile_id, resource_path, action, legacy_says, iam_says);

create index if not exists idx_shadow_recent on iam.shadow_disagreements (last_seen_at desc);
create index if not exists idx_shadow_school on iam.shadow_disagreements (school_id);

comment on table iam.shadow_disagreements is
  'Every case where can_do() and iam.can() answered differently on real '
  'traffic. The I-2 exit gate is that this table is empty for a full week.';

-- -----------------------------------------------------------------------------
-- Recorder.
--
-- Security definer so an ordinary user can append without holding a write
-- policy on the table — they must not be able to read, update or delete it,
-- and a user tripping a disagreement is exactly the user who must not be able
-- to hide it.
--
-- Never raises. A failure to record a disagreement must not fail the request
-- that surfaced it; the whole point is to observe production without changing
-- it. (This is the opposite of the audit trail's rule in M15 — there, a lost
-- row is a hole in evidence. Here it is a lost sample.)
-- -----------------------------------------------------------------------------
create or replace function public.iam_record_shadow(
  p_resource_path text,
  p_action        text,
  p_legacy_says   boolean,
  p_iam_says      boolean,
  p_legacy_page   text default null,
  p_route         text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles%rowtype;
begin
  select * into v_profile from public.profiles where id = (select auth.uid());
  if not found then return; end if;

  insert into iam.shadow_disagreements (
    school_id, profile_id, role_text, role_id,
    resource_path, action, legacy_page, legacy_says, iam_says, route
  ) values (
    v_profile.school_id, v_profile.id, v_profile.role, v_profile.role_id,
    p_resource_path, p_action, p_legacy_page, p_legacy_says, p_iam_says, p_route
  )
  on conflict (profile_id, resource_path, action, legacy_says, iam_says)
  do update set
    hit_count    = iam.shadow_disagreements.hit_count + 1,
    last_seen_at = now(),
    route        = coalesce(excluded.route, iam.shadow_disagreements.route);

exception when others then
  -- Observation must never break the thing being observed.
  return;
end $$;

grant execute on function public.iam_record_shadow(text, text, boolean, boolean, text, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Reader. The cutover gate: this must return zero rows for a week.
-- -----------------------------------------------------------------------------
create or replace function public.iam_shadow_report()
returns table (
  school_id     uuid,
  role_text     text,
  resource_path text,
  action        text,
  legacy_says   boolean,
  iam_says      boolean,
  users         bigint,
  hits          bigint,
  last_seen_at  timestamptz
)
language sql stable security definer set search_path = '' as $$
  select
    d.school_id, d.role_text, d.resource_path, d.action,
    d.legacy_says, d.iam_says,
    count(distinct d.profile_id),
    sum(d.hit_count),
    max(d.last_seen_at)
  from iam.shadow_disagreements d
  group by 1,2,3,4,5,6
  order by sum(d.hit_count) desc
$$;

revoke execute on function public.iam_shadow_report() from authenticated, anon;
grant execute on function public.iam_shadow_report() to service_role;

alter table iam.shadow_disagreements enable row level security;
-- No policy: no direct access. Both paths above are security definer.

notify pgrst, 'reload schema';

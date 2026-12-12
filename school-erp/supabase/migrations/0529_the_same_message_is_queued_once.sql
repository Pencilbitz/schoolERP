-- =============================================================================
-- 0529 — the same message is queued once
--
-- ── What §19 asks for, and what is actually here ───────────────────────────
-- Two modules already prevent their own duplicates, each in its own way: chat
-- has `client_token` with a unique index on `messages`, and the library has
-- `library_notification_log` with two partial unique indexes. Everything else
-- has nothing. A fee event whose originating request is retried queues the
-- message again, and the parent is told twice.
--
-- ── Why this is not a column on `message_outbox` ───────────────────────────
-- Because that table is PARTITIONED — `RANGE (created_at)`, seven monthly
-- partitions today. Postgres requires a unique index on a partitioned table to
-- include every partition key column, so the best available there would be
-- `unique (school_id, idempotency_key, created_at)` — which permits the same
-- key twice a second apart and is therefore not idempotency at all. It would
-- have looked exactly like a working constraint.
--
-- So the claim lives in its own small unpartitioned table with a real primary
-- key, and the outbox is written only for the keys that were actually claimed.
--
-- ── Why a claim and not a check ────────────────────────────────────────────
-- "Does this key exist? No — then insert" is two statements and a race: the
-- retry that idempotency exists to defeat is, by definition, the request
-- arriving twice at once. `insert … on conflict do nothing returning key` is
-- one statement and decides the winner in the database, which is the only
-- place that can.
--
-- ── Why the claim must be RELEASABLE ───────────────────────────────────────
-- A claim taken and then not used is worse than no claim: the key is spent,
-- and every retry of a send that genuinely failed is refused as a duplicate
-- of a message nobody ever received. So `enqueue` deletes the claims it took
-- if the outbox insert fails — see `outbox.ts`.
--
-- ── Retention ─────────────────────────────────────────────────────────────
-- A key is only interesting while a retry could still arrive. Thirty days is
-- far beyond any provider or queue retry window, and a replay older than that
-- is a new intent rather than a duplicate. Swept by `purge_idempotency()`,
-- scheduled beside the partition maintenance that already runs nightly.
-- =============================================================================

create table if not exists public.notification_idempotency (
  school_id  uuid not null references public.schools(id) on delete cascade,
  /**
   * Composed by the caller from the facts §19 names — event, entity, recipient,
   * channel. Opaque here on purpose: a column per part would have to change
   * every time a module found a new thing worth keying on.
   */
  key        text not null,
  /** What the claim produced, so a duplicate can be explained rather than guessed. */
  outbox_id  uuid,
  created_at timestamptz not null default now(),

  constraint notification_idempotency_pkey primary key (school_id, key)
);

comment on table public.notification_idempotency is
  'One row per message intent (0529). The claim that stops a retried ERP '
  'request queueing the same notification twice. NOT a column on '
  'message_outbox: that table is range-partitioned, so any unique index there '
  'must include created_at and would permit the same key twice.';

-- Retention only. The primary key already serves the claim.
create index if not exists idx_notification_idempotency_age
  on public.notification_idempotency (created_at);

alter table public.notification_idempotency enable row level security;

/*
 * No policy, deliberately.
 *
 * RLS is ON and nothing grants access, so `authenticated` and `anon` can do
 * nothing at all with this table. It is written and read only by `enqueue`,
 * which runs with the service role — the same boundary `message_outbox` keeps
 * and for the same reason: a queue is not a tenant's data to browse, and a key
 * is only ever meaningful to the code that composed it.
 */

-- =============================================================================
-- The sweep
-- =============================================================================

create or replace function public.purge_idempotency(p_days integer default 30)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted integer;
begin
  delete from public.notification_idempotency
   where created_at < now() - make_interval(days => greatest(coalesce(p_days, 30), 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

comment on function public.purge_idempotency(integer) is
  'Drops idempotency claims older than p_days (0529). A key is only interesting '
  'while a retry could still arrive; a replay a month later is a new intent.';

revoke all on function public.purge_idempotency(integer) from public;
revoke all on function public.purge_idempotency(integer) from anon;
revoke all on function public.purge_idempotency(integer) from authenticated;

select cron.schedule(
  'purge-idempotency',
  '25 20 * * *',
  $job$select public.purge_idempotency(30)$job$
);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_school uuid;
  v_first  integer;
  v_second integer;
begin
  select id into v_school from public.schools order by code limit 1;

  -- The claim is atomic and the second attempt wins nothing.
  insert into public.notification_idempotency (school_id, key)
  values (v_school, 'zz-0529-probe') on conflict do nothing;
  get diagnostics v_first = row_count;

  insert into public.notification_idempotency (school_id, key)
  values (v_school, 'zz-0529-probe') on conflict do nothing;
  get diagnostics v_second = row_count;

  if v_first <> 1 or v_second <> 0 then
    raise exception '0529: the claim is not idempotent (first=%, second=%)', v_first, v_second;
  end if;

  -- And releasing it makes the key usable again, which is what lets a failed
  -- enqueue be retried at all.
  delete from public.notification_idempotency where school_id = v_school and key = 'zz-0529-probe';
  insert into public.notification_idempotency (school_id, key)
  values (v_school, 'zz-0529-probe') on conflict do nothing;
  get diagnostics v_first = row_count;
  if v_first <> 1 then
    raise exception '0529: a released claim could not be retaken';
  end if;

  delete from public.notification_idempotency where school_id = v_school and key = 'zz-0529-probe';

  if not exists (select 1 from cron.job where jobname = 'purge-idempotency' and active) then
    raise exception '0529: nothing sweeps the claims, so the table grows for ever';
  end if;

  raise notice '0529 ok — one intent, one claim, releasable and swept';
end $$;

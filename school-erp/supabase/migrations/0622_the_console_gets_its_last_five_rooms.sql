-- 0622 — the console gets its last five rooms.
--
-- Five modules shipped as `PlannedModule` placeholders: features, licenses,
-- notifications, security and support. Each had a nav entry, a "Soon" chip and
-- a page listing what it would one day do. This migration gives the five of
-- them the tables they were waiting for.
--
-- They are one migration rather than five because they share one shape — a
-- platform-owned table that no tenant may write and most may not read — and
-- because the RLS block at the end is the same eleven lines for all of them.
-- Splitting it would copy that block five times, which is five chances to
-- leave one table open.
--
-- What is deliberately NOT here: anything that needs a provider. A broadcast
-- records who it was aimed at and what happened; it does not send. Sending is
-- the existing communication dispatch, and duplicating it here would create a
-- second outbox with its own idea of what a bounce means.

-- =============================================================================
-- 1. FEATURES — a switch, who it is on for, and why this school sees it.
-- =============================================================================
create table if not exists public.platform_feature_flags (
  id             uuid primary key default gen_random_uuid(),
  key            text not null unique
                   check (key ~ '^[a-z][a-z0-9_.]{1,62}$'),
  name           text not null,
  description    text,

  -- `off` and `on` are absolute. `partial` is the interesting one: the flag is
  -- on for a rollout percentage, a set of plans, and whatever overrides say.
  status         text not null default 'off'
                   check (status in ('off','on','partial')),
  rollout_percent smallint not null default 0
                   check (rollout_percent between 0 and 100),
  -- Plan codes rather than ids: a plan can be rebuilt, and a flag that silently
  -- detaches when somebody re-creates "Enterprise" is worse than one that keeps
  -- pointing at the name everybody says out loud.
  target_plans   text[] not null default '{}',

  -- A switch nobody reads is dead code nobody can find. Stamped by
  -- `feature_enabled`, so the console can list flags to delete.
  last_read_at   timestamptz,
  is_archived    boolean not null default false,

  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists idx_platform_feature_flags_live
  on public.platform_feature_flags(is_archived, key);

drop trigger if exists trg_platform_feature_flags_touch on public.platform_feature_flags;
create trigger trg_platform_feature_flags_touch before update on public.platform_feature_flags
  for each row execute function public.touch_updated_at();

-- One school, one answer, with a reason and an end date. The reason is NOT
-- optional in practice: an override with no note is a mystery in six weeks,
-- and the commonest cause of a flag nobody dares remove.
create table if not exists public.platform_feature_overrides (
  id          uuid primary key default gen_random_uuid(),
  flag_id     uuid not null references public.platform_feature_flags(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  enabled     boolean not null,
  reason      text not null check (length(trim(reason)) >= 5),
  expires_on  date,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (flag_id, school_id)
);

create index if not exists idx_platform_feature_overrides_school
  on public.platform_feature_overrides(school_id);

/*
  "Why does this school see this?"

  The spec asks for that question to be answerable, so the resolver returns the
  REASON alongside the verdict rather than a bare boolean. Every branch names
  itself, in the order they are checked — an override beats a plan, a plan
  beats a percentage, and the percentage is the last word.

  The percentage hashes the school id WITH the flag key. Hashing the school
  alone would put the same unlucky tenth of tenants in every 10% rollout, so
  one school would be the guinea pig for everything at once and another would
  never see anything early. Salting by key decorrelates them.

  `md5` and not `random()`: the answer has to be the same on every call, or a
  school flickers in and out of a feature between two page loads.
*/
create or replace function public.feature_enabled(p_key text, p_school uuid default null)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_flag  public.platform_feature_flags;
  v_over  public.platform_feature_overrides;
  v_plan  text;
  v_bucket int;
begin
  select * into v_flag from public.platform_feature_flags
   where key = p_key and not is_archived;

  if not found then
    return jsonb_build_object('on', false, 'because', 'no such flag');
  end if;

  if v_flag.status = 'off' then
    return jsonb_build_object('on', false, 'because', 'the flag is off for everyone');
  end if;

  if p_school is not null then
    select * into v_over from public.platform_feature_overrides
     where flag_id = v_flag.id and school_id = p_school
       and (expires_on is null or expires_on >= current_date);
    if found then
      return jsonb_build_object(
        'on', v_over.enabled,
        'because', 'an override for this school: ' || v_over.reason);
    end if;
  end if;

  if v_flag.status = 'on' then
    return jsonb_build_object('on', true, 'because', 'the flag is on for everyone');
  end if;

  -- status = 'partial'
  if array_length(v_flag.target_plans, 1) is not null and p_school is not null then
    select pl.code into v_plan
      from public.school_subscriptions sub
      join public.subscription_plans pl on pl.id = sub.plan_id
     where sub.school_id = p_school
     limit 1;
    if v_plan is not null and v_plan = any(v_flag.target_plans) then
      return jsonb_build_object('on', true, 'because', 'this school is on the ' || v_plan || ' plan');
    end if;
  end if;

  if p_school is null or v_flag.rollout_percent = 0 then
    return jsonb_build_object('on', false, 'because', 'not in the rollout');
  end if;

  v_bucket := ('x' || substr(md5(p_school::text || ':' || v_flag.key), 1, 8))::bit(32)::bigint % 100;

  return jsonb_build_object(
    'on', v_bucket < v_flag.rollout_percent,
    'because', case when v_bucket < v_flag.rollout_percent
                    then 'in the first ' || v_flag.rollout_percent || '% of the rollout'
                    else 'outside the ' || v_flag.rollout_percent || '% rollout' end);
end $$;

comment on function public.feature_enabled(text, uuid) is
  'Whether a flag is on for a school, AND why — override, then plan, then a '
  'stable percentage bucket salted by the flag key so the same tenants are not '
  'the guinea pig for every rollout at once.';

-- =============================================================================
-- 2. LICENSES — seats bought, and when they lapse.
-- =============================================================================
-- Distinct from a subscription, which is what a school PAYS. A licence is what
-- it is ENTITLED to, and the two come apart the moment somebody is given sixty
-- days' grace or an extra twenty seats for a term.
create table if not exists public.platform_licenses (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  license_key   text not null unique,
  status        text not null default 'active'
                  check (status in ('active','suspended','revoked','expired')),

  seats         integer not null default 0 check (seats >= 0),
  -- What happens when the roll exceeds the seats. `warn` is the sane default:
  -- blocking a school mid-term because it enrolled four children is a support
  -- call, not a policy.
  over_seat_policy text not null default 'warn'
                  check (over_seat_policy in ('warn','block')),

  issued_on     date not null default current_date,
  expires_on    date,
  -- Days past expiry before access actually stops. The spec's staged lapse —
  -- warned, grace, read-only, locked — starts here.
  grace_days    smallint not null default 14 check (grace_days >= 0),

  notes         text,
  issued_by     uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint platform_license_dates_sane
    check (expires_on is null or expires_on >= issued_on)
);

-- One LIVE licence per school. A revoked or expired one stays for the record.
create unique index if not exists idx_platform_licenses_one_live
  on public.platform_licenses(school_id)
  where status in ('active','suspended');

create index if not exists idx_platform_licenses_expiry
  on public.platform_licenses(expires_on)
  where status = 'active';

drop trigger if exists trg_platform_licenses_touch on public.platform_licenses;
create trigger trg_platform_licenses_touch before update on public.platform_licenses
  for each row execute function public.touch_updated_at();

-- Every change to a licence, kept. "When was this suspended, and by whom" is
-- the whole reason anybody opens a licence record.
create table if not exists public.platform_license_events (
  id          uuid primary key default gen_random_uuid(),
  license_id  uuid not null references public.platform_licenses(id) on delete cascade,
  kind        text not null check (kind in
                ('issued','renewed','suspended','resumed','revoked','seats_changed','expired','note')),
  detail      text,
  actor_id    uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_platform_license_events
  on public.platform_license_events(license_id, created_at desc);

/*
  A licence key that is readable down a phone line.

  Crockford's alphabet minus the four characters that are misread aloud — I, L,
  O and U — so "is that a one or an I" never happens. Grouped in fives because
  that is how somebody reads a key back.
*/
create or replace function public.mint_license_key()
returns text language plpgsql volatile set search_path = public as $$
declare
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_out text := '';
  i int;
begin
  for i in 1..20 loop
    v_out := v_out || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    if i % 5 = 0 and i < 20 then
      v_out := v_out || '-';
    end if;
  end loop;
  return v_out;
end $$;

-- Where a licence actually stands today: seats against the real roll, and how
-- far through its grace it is. Computed rather than stored, because both move
-- on their own with nobody touching the row.
create or replace function public.license_standing(p_license uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_lic   public.platform_licenses;
  v_used  int;
  v_days  int;
begin
  select * into v_lic from public.platform_licenses where id = p_license;
  if not found then
    return jsonb_build_object('known', false);
  end if;

  select count(*) into v_used
    from public.students where school_id = v_lic.school_id and status = 'active';

  v_days := case when v_lic.expires_on is null then null
                 else v_lic.expires_on - current_date end;

  return jsonb_build_object(
    'known', true,
    'seats', v_lic.seats,
    'used', v_used,
    'over_by', greatest(0, v_used - v_lic.seats),
    'days_to_expiry', v_days,
    'phase', case
               when v_lic.status <> 'active' then v_lic.status
               when v_lic.expires_on is null then 'perpetual'
               when v_days >= 30 then 'current'
               when v_days >= 0  then 'expiring'
               when v_days >= -v_lic.grace_days then 'grace'
               else 'lapsed'
             end);
end $$;

-- =============================================================================
-- 3. NOTIFICATIONS — one message, many schools, and who got it.
-- =============================================================================
create table if not exists public.platform_broadcasts (
  id            uuid primary key default gen_random_uuid(),
  subject       text not null,
  body          text not null,
  channel       text not null default 'email'
                  check (channel in ('email','sms','in_app')),

  -- Who it is aimed at, resolved to recipient rows when it is sent so the
  -- audience is a FACT afterwards rather than a filter that may since have
  -- changed its mind.
  audience      text not null default 'all'
                  check (audience in ('all','active','trial','overdue','plan','selected')),
  audience_plan text,
  audience_schools uuid[] not null default '{}',

  status        text not null default 'draft'
                  check (status in ('draft','scheduled','sending','sent','cancelled','failed')),
  scheduled_for timestamptz,
  sent_at       timestamptz,

  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_platform_broadcasts_status
  on public.platform_broadcasts(status, created_at desc);

drop trigger if exists trg_platform_broadcasts_touch on public.platform_broadcasts;
create trigger trg_platform_broadcasts_touch before update on public.platform_broadcasts
  for each row execute function public.touch_updated_at();

-- A sent broadcast is frozen. Editing the body of something already delivered
-- makes the record disagree with what landed in somebody's inbox, which is the
-- one thing a delivery log exists to prevent.
create or replace function public.platform_broadcast_frozen()
returns trigger language plpgsql set search_path = public as $$
begin
  if old.status in ('sending','sent') then
    if new.subject is distinct from old.subject
       or new.body is distinct from old.body
       or new.channel is distinct from old.channel
       or new.audience is distinct from old.audience then
      raise exception
        'EO_BROADCAST_SENT: a broadcast that has been sent cannot be edited — copy it into a new one';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_platform_broadcast_frozen on public.platform_broadcasts;
create trigger trg_platform_broadcast_frozen before update on public.platform_broadcasts
  for each row execute function public.platform_broadcast_frozen();

create table if not exists public.platform_broadcast_recipients (
  id            uuid primary key default gen_random_uuid(),
  broadcast_id  uuid not null references public.platform_broadcasts(id) on delete cascade,
  school_id     uuid references public.schools(id) on delete set null,
  address       text,
  -- 'skipped' means there was nobody to write to, which is a setup gap and not
  -- a failure — the same distinction `message_log` draws, for the same reason.
  status        text not null default 'queued'
                  check (status in ('queued','sent','failed','skipped')),
  error         text,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  unique (broadcast_id, school_id)
);
create index if not exists idx_platform_broadcast_recipients
  on public.platform_broadcast_recipients(broadcast_id, status);

/*
  Resolve the audience into recipient rows.

  Called when a broadcast is sent, and also for a dry count before it — the
  spec wants "see, as you pick, how many it reaches", and a count taken from a
  different query than the send is a count that can be wrong.
*/
create or replace function public.resolve_broadcast_audience(p_broadcast uuid, p_commit boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_b     public.platform_broadcasts;
  v_count int;
begin
  select * into v_b from public.platform_broadcasts where id = p_broadcast;
  if not found then
    raise exception 'EO_BROADCAST_MISSING: no such broadcast';
  end if;

  create temporary table if not exists _bcast_targets (school_id uuid, address text) on commit drop;
  delete from _bcast_targets;

  insert into _bcast_targets (school_id, address)
  select s.id, coalesce(nullif(ba.billing_email, ''), s.email)
    from public.schools s
    left join public.billing_accounts ba on ba.school_id = s.id
    left join public.school_subscriptions sub on sub.school_id = s.id
    left join public.subscription_plans pl on pl.id = sub.plan_id
   where s.is_active
     and case v_b.audience
           when 'all'      then true
           when 'active'   then coalesce(sub.status, '') = 'active'
           when 'trial'    then coalesce(sub.status, '') = 'trial'
           when 'plan'     then pl.code is not distinct from v_b.audience_plan
           when 'selected' then s.id = any(v_b.audience_schools)
           when 'overdue'  then exists (
                                 select 1 from public.billing_invoices i
                                  where i.school_id = s.id
                                    and i.balance > 0
                                    and i.due_date < current_date
                                    and i.status not in ('void','draft','pending_approval','rejected'))
           else false
         end;

  select count(*) into v_count from _bcast_targets;

  if p_commit then
    insert into public.platform_broadcast_recipients (broadcast_id, school_id, address, status)
    select p_broadcast, t.school_id, t.address,
           -- No address is a setup gap, recorded as one rather than attempted
           -- and reported as a bounce.
           case when coalesce(t.address, '') = '' then 'skipped' else 'queued' end
      from _bcast_targets t
    on conflict (broadcast_id, school_id) do nothing;
  end if;

  return v_count;
end $$;

-- =============================================================================
-- 4. SECURITY — keys that expire, and addresses that may connect.
-- =============================================================================
-- The key itself is NEVER stored. `key_hash` is a SHA-256 of the full secret
-- and `key_prefix` is the first eight characters, which is enough to recognise
-- a key in a log without the log containing one. A console that can show an
-- operator an existing key is a console whose database contains every key.
create table if not exists public.platform_api_keys (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  key_prefix  text not null,
  key_hash    text not null unique,
  -- Null means platform-wide. A key scoped to one school cannot read another.
  school_id   uuid references public.schools(id) on delete cascade,
  scopes      text[] not null default '{}',
  status      text not null default 'active'
                check (status in ('active','revoked','expired')),
  expires_on  date,
  last_used_at timestamptz,
  -- Requests per minute. Null means the global default applies.
  rate_limit  integer check (rate_limit is null or rate_limit > 0),
  created_by  uuid references public.profiles(id) on delete set null,
  revoked_at  timestamptz,
  revoked_reason text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_platform_api_keys_live
  on public.platform_api_keys(status, created_at desc);

create table if not exists public.platform_ip_rules (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('allow','deny')),
  cidr        cidr not null,
  note        text not null check (length(trim(note)) >= 3),
  is_active   boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (kind, cidr)
);
create index if not exists idx_platform_ip_rules_live
  on public.platform_ip_rules(is_active, kind);

-- When each secret was last changed, against a rule. Read by the security
-- screen so "our SMTP password is four years old" is a thing somebody is told
-- rather than a thing somebody eventually notices.
create table if not exists public.platform_secret_rotations (
  id           uuid primary key default gen_random_uuid(),
  secret_key   text not null unique,
  label        text not null,
  rotated_on   date,
  -- How often it is supposed to change. Null means no rule.
  interval_days integer check (interval_days is null or interval_days > 0),
  note         text,
  updated_at   timestamptz not null default now()
);

insert into public.platform_secret_rotations (secret_key, label, interval_days)
values
  ('SUPABASE_SERVICE_ROLE_KEY', 'Supabase service role key', 365),
  ('BILLING_INVOICE_DISPATCH_SECRET', 'Invoice sweep dispatch secret', 180),
  ('SES_SMTP', 'Amazon SES credentials', 365),
  ('SMS_GATEWAY', 'SMS gateway API key', 180),
  ('RAZORPAY', 'Razorpay keys', 365)
on conflict (secret_key) do nothing;

-- =============================================================================
-- 5. SUPPORT — a ticket, its clock, and the conversation.
-- =============================================================================
create table if not exists public.platform_support_tickets (
  id          uuid primary key default gen_random_uuid(),
  reference   text unique,
  school_id   uuid references public.schools(id) on delete set null,

  subject     text not null,
  category    text not null default 'other'
                check (category in ('billing','technical','onboarding','feature_request','bug','other')),
  priority    text not null default 'normal'
                check (priority in ('low','normal','high','urgent')),
  status      text not null default 'open'
                check (status in ('open','pending','resolved','closed')),

  -- Who asked. Not a profile id: a ticket routinely arrives from a bursar who
  -- has no login, and a nullable FK would quietly lose their name.
  requester_name  text,
  requester_email text,

  assigned_to uuid references public.profiles(id) on delete set null,

  /*
    The reply clock.

    `first_response_at` is stamped once, by the first NON-internal message from
    our side — an internal note is not a reply to the customer, and counting it
    would make every SLA look met. `pending_since` is when we last handed the
    ball back; the spec wants the clock to PAUSE while we wait on the school,
    and that is the timestamp it pauses from.
  */
  first_response_at timestamptz,
  pending_since     timestamptz,
  resolved_at       timestamptz,
  closed_at         timestamptz,

  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_platform_tickets_queue
  on public.platform_support_tickets(status, priority, created_at desc);
create index if not exists idx_platform_tickets_school
  on public.platform_support_tickets(school_id, created_at desc);

drop trigger if exists trg_platform_tickets_touch on public.platform_support_tickets;
create trigger trg_platform_tickets_touch before update on public.platform_support_tickets
  for each row execute function public.touch_updated_at();

create table if not exists public.platform_support_messages (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references public.platform_support_tickets(id) on delete cascade,
  body        text not null check (length(trim(body)) > 0),
  -- The column that stops a career-ending mistake: an internal note must be
  -- impossible to send to a customer BY ACCIDENT, so it is a property of the
  -- message rather than of how somebody chose to send it.
  is_internal boolean not null default false,
  -- Our side or theirs.
  from_school boolean not null default false,
  author_id   uuid references public.profiles(id) on delete set null,
  author_name text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_platform_support_messages
  on public.platform_support_messages(ticket_id, created_at);

-- Ticket references, from the same gapless machinery the invoices use.
--
-- The list is REBUILT from what is already in the table plus 'ticket', not
-- retyped from 0582's original five. 0588 added 'purchase_order' and
-- 'application' without widening this constraint in a file anybody would think
-- to look at, so a hand-written list drops two live kinds and the ALTER is
-- refused by rows that have been there for months.
alter table public.billing_number_series drop constraint if exists billing_number_series_kind_check;
alter table public.billing_number_series
  add constraint billing_number_series_kind_check
  check (kind in ('invoice','credit_note','debit_note','payment',
                  'purchase_order','application','ticket'));

/*
  The clock, maintained by the messages rather than by whoever remembers.

  Stamping `first_response_at` in the server action would mean every other way
  a message can arrive — a backfill, an import, a future email ingest — leaves
  the SLA permanently unmet. It belongs to the row.
*/
create or replace function public.platform_ticket_after_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.from_school then
    -- They have replied, so the ball is ours and the clock runs again.
    update public.platform_support_tickets
       set status = case when status in ('resolved','closed') then 'open' else status end,
           pending_since = null,
           updated_at = now()
     where id = new.ticket_id;
  elsif not new.is_internal then
    update public.platform_support_tickets
       set first_response_at = coalesce(first_response_at, new.created_at),
           status = case when status = 'open' then 'pending' else status end,
           pending_since = coalesce(pending_since, new.created_at),
           updated_at = now()
     where id = new.ticket_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_platform_ticket_after_message on public.platform_support_messages;
create trigger trg_platform_ticket_after_message
  after insert on public.platform_support_messages
  for each row execute function public.platform_ticket_after_message();

-- =============================================================================
-- 6. RLS — platform-owned, every one.
-- =============================================================================
do $$
declare t text;
begin
  foreach t in array array[
    'platform_feature_flags','platform_feature_overrides',
    'platform_licenses','platform_license_events',
    'platform_broadcasts','platform_broadcast_recipients',
    'platform_api_keys','platform_ip_rules','platform_secret_rotations',
    'platform_support_tickets','platform_support_messages'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_super', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t || '_super', t);
  end loop;
end $$;

/*
  Two narrow tenant reads, and no more.

  A school may see its own licence — it is what the school bought, and "how
  many seats do we have" is a question its administrator may answer without
  ringing us. And it may read its own tickets and their NON-INTERNAL messages,
  which is the whole point of a support desk.

  Everything else here stays operator-only: a tenant has no business reading
  the flag table (it describes what every other school gets early), the API
  keys, the IP rules, or the broadcast audience.
*/
drop policy if exists platform_licenses_read_own on public.platform_licenses;
create policy platform_licenses_read_own on public.platform_licenses
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists platform_tickets_read_own on public.platform_support_tickets;
create policy platform_tickets_read_own on public.platform_support_tickets
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists platform_support_messages_read_own on public.platform_support_messages;
create policy platform_support_messages_read_own on public.platform_support_messages
  for select to authenticated
  using (
    (select public.is_super_admin())
    or (not is_internal and exists (
      select 1 from public.platform_support_tickets t
       where t.id = ticket_id
         and t.school_id = (select public.current_school_id()))));

-- =============================================================================
-- 7. Grants.
-- =============================================================================
-- `resolve_broadcast_audience` is a definer that writes recipient rows for
-- every school on the platform; `platform_ticket_after_message` is a trigger
-- and is never called directly. Service role only, per 0588 §9.
revoke all on function public.resolve_broadcast_audience(uuid, boolean) from public, authenticated;
grant execute on function public.resolve_broadcast_audience(uuid, boolean) to service_role;

-- Invoker-rights and harmless: `feature_enabled` and `license_standing` read
-- rows the caller can already reach, and `mint_license_key` is a random string
-- generator that touches no table.
grant execute on function public.feature_enabled(text, uuid) to authenticated, service_role;
grant execute on function public.license_standing(uuid) to authenticated, service_role;
grant execute on function public.mint_license_key() to service_role;

-- =============================================================================
-- 8. Self-verification.
-- =============================================================================
do $$
declare
  v_flag uuid;
  v_key  text;
  v_r1   jsonb;
  v_r2   jsonb;
begin
  -- A flag that is off is off, whatever else is true of it.
  insert into public.platform_feature_flags (key, name, status, rollout_percent)
    values ('zz_probe_0622', 'Probe', 'off', 100)
    returning id into v_flag;

  v_r1 := public.feature_enabled('zz_probe_0622', null);
  if (v_r1 ->> 'on')::boolean then
    raise exception '0622: an off flag reported on: %', v_r1;
  end if;

  -- A 100% rollout reaches everybody; 0% reaches nobody. Both with a school,
  -- since the bucket needs one.
  update public.platform_feature_flags set status = 'partial', rollout_percent = 100
   where id = v_flag;
  v_r1 := public.feature_enabled('zz_probe_0622', gen_random_uuid());
  update public.platform_feature_flags set rollout_percent = 0 where id = v_flag;
  v_r2 := public.feature_enabled('zz_probe_0622', gen_random_uuid());

  if not (v_r1 ->> 'on')::boolean or (v_r2 ->> 'on')::boolean then
    raise exception '0622: rollout boundaries wrong — 100%% gave %, 0%% gave %', v_r1, v_r2;
  end if;

  -- The verdict always explains itself.
  if coalesce(v_r1 ->> 'because', '') = '' then
    raise exception '0622: a verdict arrived with no reason';
  end if;

  delete from public.platform_feature_flags where id = v_flag;

  -- A licence key is 20 characters in four groups, with no misread letters.
  v_key := public.mint_license_key();
  if v_key !~ '^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$' then
    raise exception '0622: licence key is malformed: %', v_key;
  end if;

  raise notice '0622: five modules have their tables; flags resolve and keys mint';
end $$;

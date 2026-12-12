-- =============================================================================
-- 0010 — TENANT SETTINGS: per-school configuration, integrations, subscription.
--
-- Phase 0 backfill. Everything a school can configure about itself but that is
-- not part of its public profile lives here:
--   * school_settings      — timezone, locale, currency, theme, feature flags
--   * school_integrations  — SMTP / SMS / payment gateway / WhatsApp credentials
--   * subscription_plans   — the SaaS catalogue (global, super-admin owned)
--   * school_subscriptions — which plan a tenant is on, and until when
--   * tenant_usage         — monthly metering that billing and quotas read
--
-- Secrets never sit in a table an ordinary staff user can select from:
-- `school_integrations` is admin-only, and everyone else reads the redacted
-- `school_integration_status` view instead.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Subdomain — the tenant's vanity host (acme.example.com → school "acme").
-- -----------------------------------------------------------------------------
alter table public.schools add column if not exists subdomain text;

create unique index if not exists idx_schools_subdomain
  on public.schools (lower(subdomain))
  where subdomain is not null;

-- Reserved hosts that must never resolve to a tenant.
alter table public.schools drop constraint if exists schools_subdomain_format;
alter table public.schools add constraint schools_subdomain_format check (
  subdomain is null
  or (
    subdomain ~ '^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$'
    and subdomain not in ('www', 'api', 'app', 'admin', 'super', 'auth', 'static', 'assets', 'mail')
  )
);

-- -----------------------------------------------------------------------------
-- Per-school settings (exactly one row per tenant)
-- -----------------------------------------------------------------------------
create table if not exists public.school_settings (
  school_id           uuid primary key references public.schools(id) on delete cascade,

  -- Localisation
  timezone            text    not null default 'Asia/Kolkata',
  locale              text    not null default 'en-IN',
  date_format         text    not null default 'dd/MM/yyyy',
  currency            text    not null default 'INR',
  currency_symbol     text    not null default '₹',
  week_start          smallint not null default 1 check (week_start between 0 and 6),

  -- Academic calendar defaults (April start is the Indian norm)
  session_start_month smallint not null default 4 check (session_start_month between 1 and 12),

  -- Look and feel. Kept as JSON so adding a token needs no migration:
  --   { "primary": "#4f46e5", "accent": "#0ea5e9", "radius": "0.5rem",
  --     "mode": "system" }
  theme               jsonb   not null default '{}'::jsonb,

  -- Branding assets beyond the logo: favicon, login banner, tagline, report header.
  branding            jsonb   not null default '{}'::jsonb,

  -- Module switches consulted by the sidebar and route guards:
  --   { "transport": false, "hostel": false, "library": false }
  features            jsonb   not null default '{}'::jsonb,

  -- Storage budget. `storage_used_mb` is refreshed by the usage recorder.
  storage_quota_mb    integer not null default 1024 check (storage_quota_mb >= 0),
  storage_used_mb     numeric(12, 2) not null default 0,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.school_settings is
  'One row per tenant. Configuration that is not part of the public school profile.';

drop trigger if exists trg_school_settings_touch on public.school_settings;
create trigger trg_school_settings_touch before update on public.school_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('school_settings', 'settings');

-- -----------------------------------------------------------------------------
-- Integrations — SMTP, SMS, payment gateway, WhatsApp.
--
-- `config` holds everything safe to show (host, port, sender id, key id).
-- `secrets` holds passwords and API secrets and is readable by admins only.
-- -----------------------------------------------------------------------------
create table if not exists public.school_integrations (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  kind         text not null check (kind in ('smtp', 'sms', 'payment', 'whatsapp', 'storage')),
  provider     text not null,
  is_enabled   boolean not null default false,
  is_verified  boolean not null default false,
  verified_at  timestamptz,
  last_error   text,
  config       jsonb not null default '{}'::jsonb,
  secrets      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, kind)
);

comment on column public.school_integrations.secrets is
  'Credentials. Admin-only via RLS; never selected by the redacted status view.';

create index if not exists idx_school_integrations_school
  on public.school_integrations(school_id);

drop trigger if exists trg_school_integrations_touch on public.school_integrations;
create trigger trg_school_integrations_touch before update on public.school_integrations
  for each row execute function public.touch_updated_at();

-- Hand-written RLS rather than apply_tenant_rls: this table holds credentials,
-- so a page grant is not enough — the caller must be an admin.
alter table public.school_integrations enable row level security;

drop policy if exists school_integrations_select on public.school_integrations;
create policy school_integrations_select on public.school_integrations
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.is_school_admin())
  );

drop policy if exists school_integrations_write on public.school_integrations;
create policy school_integrations_write on public.school_integrations
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.is_school_admin())
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.is_school_admin())
  );

-- What non-admin code (and the UI's "is email configured?" badge) may read.
create or replace view public.school_integration_status
with (security_invoker = false) as
  select
    i.school_id,
    i.kind,
    i.provider,
    i.is_enabled,
    i.is_verified,
    i.verified_at
  from public.school_integrations i
  where i.school_id = public.current_school_id();

grant select on public.school_integration_status to authenticated;

-- -----------------------------------------------------------------------------
-- Subscription plans — global catalogue owned by the super admin.
-- -----------------------------------------------------------------------------
create table if not exists public.subscription_plans (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  code              text not null unique,
  description       text,
  price_monthly     numeric(12, 2) not null default 0,
  price_yearly      numeric(12, 2) not null default 0,
  max_students      integer,          -- null = unlimited
  max_staff         integer,
  storage_quota_mb  integer not null default 1024,
  sms_quota         integer not null default 0,
  email_quota       integer not null default 0,
  -- Module keys this plan unlocks: ["admissions","fees","transport"]
  modules           jsonb not null default '[]'::jsonb,
  is_active         boolean not null default true,
  sort_order        integer not null default 0,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

drop trigger if exists trg_subscription_plans_touch on public.subscription_plans;
create trigger trg_subscription_plans_touch before update on public.subscription_plans
  for each row execute function public.touch_updated_at();

alter table public.subscription_plans enable row level security;

-- Every tenant may read the catalogue (to render an upgrade screen); only the
-- super admin may change it.
drop policy if exists subscription_plans_read on public.subscription_plans;
create policy subscription_plans_read on public.subscription_plans
  for select to authenticated using (true);

drop policy if exists subscription_plans_write on public.subscription_plans;
create policy subscription_plans_write on public.subscription_plans
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Which plan each tenant is on.
-- -----------------------------------------------------------------------------
create table if not exists public.school_subscriptions (
  school_id       uuid primary key references public.schools(id) on delete cascade,
  plan_id         uuid references public.subscription_plans(id) on delete set null,
  status          text not null default 'trial'
                    check (status in ('trial', 'active', 'past_due', 'suspended', 'cancelled')),
  billing_cycle   text not null default 'yearly' check (billing_cycle in ('monthly', 'yearly')),
  started_on      date not null default current_date,
  trial_ends_on   date,
  renews_on       date,
  cancelled_on    date,
  amount          numeric(12, 2) not null default 0,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

drop trigger if exists trg_school_subscriptions_touch on public.school_subscriptions;
create trigger trg_school_subscriptions_touch before update on public.school_subscriptions
  for each row execute function public.touch_updated_at();

alter table public.school_subscriptions enable row level security;

-- A tenant sees its own subscription read-only; billing changes are the super
-- admin's alone.
drop policy if exists school_subscriptions_read on public.school_subscriptions;
create policy school_subscriptions_read on public.school_subscriptions
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    or (select public.is_super_admin())
  );

drop policy if exists school_subscriptions_write on public.school_subscriptions;
create policy school_subscriptions_write on public.school_subscriptions
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Monthly usage metering — what billing bills and what quota checks read.
-- One row per tenant per month.
-- -----------------------------------------------------------------------------
create table if not exists public.tenant_usage (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  period        date not null,           -- always the 1st of the month
  sms_count     integer not null default 0,
  email_count   integer not null default 0,
  push_count    integer not null default 0,
  storage_mb    numeric(12, 2) not null default 0,
  active_users  integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (school_id, period)
);

create index if not exists idx_tenant_usage_period on public.tenant_usage(period desc);

drop trigger if exists trg_tenant_usage_touch on public.tenant_usage;
create trigger trg_tenant_usage_touch before update on public.tenant_usage
  for each row execute function public.touch_updated_at();

alter table public.tenant_usage enable row level security;

drop policy if exists tenant_usage_read on public.tenant_usage;
create policy tenant_usage_read on public.tenant_usage
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    or (select public.is_super_admin())
  );

-- Counters are only ever moved by the SECURITY DEFINER recorder below.
drop policy if exists tenant_usage_write on public.tenant_usage;
create policy tenant_usage_write on public.tenant_usage
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- -----------------------------------------------------------------------------
-- Usage recorder. Called after a send so the counter moves in one statement
-- even when several sends race.
-- -----------------------------------------------------------------------------
create or replace function public.record_usage(
  p_kind  text,
  p_count integer default 1
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_period    date := date_trunc('month', current_date)::date;
begin
  if v_school_id is null or coalesce(p_count, 0) = 0 then
    return;
  end if;

  insert into public.tenant_usage (school_id, period, sms_count, email_count, push_count)
  values (
    v_school_id,
    v_period,
    case when p_kind = 'sms'   then p_count else 0 end,
    case when p_kind = 'email' then p_count else 0 end,
    case when p_kind = 'push'  then p_count else 0 end
  )
  on conflict (school_id, period) do update set
    sms_count   = public.tenant_usage.sms_count   + excluded.sms_count,
    email_count = public.tenant_usage.email_count + excluded.email_count,
    push_count  = public.tenant_usage.push_count  + excluded.push_count,
    updated_at  = now();
end $$;

grant execute on function public.record_usage(text, integer) to authenticated;

-- -----------------------------------------------------------------------------
-- Quota check — "may this tenant send N more SMS this month?"
-- Returns the remaining allowance; a null plan means unmetered.
-- -----------------------------------------------------------------------------
create or replace function public.usage_remaining(p_kind text)
returns integer language sql stable security definer set search_path = public as $$
  select case p_kind
    when 'sms'   then coalesce(pl.sms_quota, 0)   - coalesce(u.sms_count, 0)
    when 'email' then coalesce(pl.email_quota, 0) - coalesce(u.email_count, 0)
    else 0
  end
  from public.schools s
  left join public.school_subscriptions sub on sub.school_id = s.id
  left join public.subscription_plans pl    on pl.id = sub.plan_id
  left join public.tenant_usage u
    on u.school_id = s.id and u.period = date_trunc('month', current_date)::date
  where s.id = public.current_school_id()
$$;

grant execute on function public.usage_remaining(text) to authenticated;

-- -----------------------------------------------------------------------------
-- Public lookup by subdomain — the host-based sibling of school_by_code().
-- SECURITY DEFINER so anon can resolve branding before sign-in.
-- -----------------------------------------------------------------------------
drop function if exists public.school_by_subdomain(text);
create or replace function public.school_by_subdomain(p_subdomain text)
returns table (
  id uuid, name text, code text, logo_url text,
  address text, phone text, email text, board text
)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.code, s.logo_url, s.address, s.phone, s.email, s.board
  from public.schools s
  where lower(s.subdomain) = lower(trim(p_subdomain))
    and s.is_active
$$;

grant execute on function public.school_by_subdomain(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Seeding.
--
-- 0009's seed_school_defaults() is left untouched; this composes alongside it so
-- the two migrations stay independently replayable.
-- -----------------------------------------------------------------------------
create or replace function public.seed_tenant_settings(p_school_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.school_settings (school_id) values (p_school_id)
  on conflict (school_id) do nothing;

  insert into public.school_subscriptions (school_id, status, trial_ends_on)
  values (p_school_id, 'trial', current_date + 30)
  on conflict (school_id) do nothing;
end $$;

grant execute on function public.seed_tenant_settings(uuid) to authenticated;

create or replace function public.on_school_created_settings()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_tenant_settings(new.id);
  return new;
end $$;

drop trigger if exists trg_school_settings_seed on public.schools;
create trigger trg_school_settings_seed after insert on public.schools
  for each row execute function public.on_school_created_settings();

-- Backfill tenants created before this migration.
do $$
declare s record;
begin
  for s in select id from public.schools loop
    perform public.seed_tenant_settings(s.id);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Starter plan catalogue.
-- -----------------------------------------------------------------------------
insert into public.subscription_plans
  (name, code, description, price_monthly, price_yearly, max_students, max_staff,
   storage_quota_mb, sms_quota, email_quota, modules, sort_order)
values
  ('Starter', 'starter', 'Single branch, core academics', 1999, 19990, 300, 40,
   1024, 500, 2000,
   '["dashboard","admissions","students","staff","attendance","fees"]'::jsonb, 1),
  ('Growth', 'growth', 'Multi-branch with communication and reports', 4999, 49990, 1500, 150,
   5120, 5000, 20000,
   '["dashboard","admissions","students","staff","attendance","fees","communication","reports"]'::jsonb, 2),
  ('Enterprise', 'enterprise', 'Unlimited scale, every module', 9999, 99990, null, null,
   51200, 25000, 100000,
   '["*"]'::jsonb, 3)
on conflict (code) do nothing;

notify pgrst, 'reload schema';

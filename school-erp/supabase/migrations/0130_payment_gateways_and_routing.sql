-- =============================================================================
-- 0130 — MORE THAN ONE GATEWAY, AND A RULE FOR WHICH ONE.
--
-- ── What one gateway per school cannot express ─────────────────────────────
-- `school_integrations` is `unique (school_id, kind)`. One row of kind
-- 'payment', therefore one gateway, therefore one merchant account, therefore
-- ONE BANK ACCOUNT for every rupee the school collects online.
--
-- That is not how the schools this product is for actually bank. The ones that
-- asked for this have, at minimum:
--
--   * a separate account for the hostel or the bus, because transport income is
--     accounted for apart from tuition and often belongs to a different entity;
--   * a separate account per branch or wing, where "Class I–V" and "Class VI–XII"
--     are run as different units under one trust;
--   * a second gateway kept live as a fallback, because the first one's
--     settlement cycle is slow at admission time.
--
-- Today all of that money lands in one place and is unpicked by hand from a
-- settlement report at the end of the month.
--
-- ── The model: accounts, and rules that point at them ──────────────────────
--   `payment_gateways`     — a merchant account. Many per school. Each carries
--                            its own credentials and its own settlement bank.
--   `fee_payment_routes`   — "money for THIS goes THERE", where THIS is any
--                            combination of class, fee head and instalment.
--
-- Kept apart because they change on different clocks: credentials are set up
-- once and rotated rarely, and routing is re-cut whenever the school changes
-- how it banks. Folding the rule into the gateway row would mean a school with
-- twelve routing rules and two gateways needed twelve copies of two secrets.
--
-- ── Most specific wins, and the specificity is counted, not ranked ─────────
-- A route names class, head and instalment, and any of them may be null meaning
-- "any". The winner is the route matching the most non-null columns:
--
--     class + head + instalment   (3)  beats
--     class + head                (2)  beats
--     head                        (1)  beats
--     nothing at all              (0)  — the school-wide default
--
-- Counting rather than ordering by column matters because the alternative —
-- "class beats head" — is a preference this migration would be inventing. A
-- school that writes {Transport → Bus account} and {Class X → Wing account} has
-- said two things and not said which wins for Class X's transport fee; the
-- count says "neither, they tie", and `sort_order` is what the school uses to
-- break it deliberately rather than having it broken for them.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No routing by student, or by fee category. Both were considered and both make
-- the resolution ambiguous in a way nobody could debug from a settlement
-- report: a category-scoped route and a class-scoped route tie at one column
-- each, and the school has no way to see which fired. Class, head and
-- instalment are the three axes the fee structure itself is built on, so a
-- route can always be read against the price list it applies to.
--
-- No per-route credentials override. A route points at a gateway; if the money
-- needs different credentials, that is a different gateway.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The merchant accounts                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.payment_gateways (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,

  /** What the office calls it. "Razorpay — Transport", not "razorpay". */
  name            text not null,
  provider        text not null,
  mode            text not null default 'test' check (mode in ('test', 'live')),

  /** Publishable half. `key_id`, `display_name`. Reaches the browser. */
  config          jsonb not null default '{}'::jsonb,
  /** `key_secret`, `webhook_secret`. Never selected by anything client-facing. */
  secrets         jsonb not null default '{}'::jsonb,

  /**
   * Where money taken through this gateway is settled.
   *
   * Advisory rather than enforced — the actual settlement is decided by the
   * merchant account's own configuration at the gateway, which this product
   * cannot see or change. Recorded so a receipt can say which bank the money
   * went to, which is the whole point of running more than one.
   */
  bank_account_id uuid references public.bank_accounts(id),

  is_active       boolean not null default false,
  /** Tried first when two routes tie. Lower is earlier. */
  sort_order      integer not null default 0,

  archived_at     timestamptz,
  archived_by     uuid references public.profiles(id) on delete set null,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  unique (school_id, name)
);

comment on table public.payment_gateways is
  'A merchant account. Many per school, so transport money and tuition money '
  'can land in different banks. Replaces the single school_integrations row of '
  'kind = payment, which is migrated in below.';

comment on column public.payment_gateways.bank_account_id is
  'Where this gateway settles. Advisory — the gateway decides for itself — and '
  'recorded so a receipt can say which bank received the money.';

create index if not exists idx_payment_gateways_live
  on public.payment_gateways (school_id, sort_order)
  where archived_at is null and is_active;

drop trigger if exists trg_payment_gateways_touch on public.payment_gateways;
create trigger trg_payment_gateways_touch before update on public.payment_gateways
  for each row execute function public.touch_updated_at();


/* -------------------------------------------------------------------------- */
/* 2. The rules                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.fee_payment_routes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  /**
   * Session scoped, because `classes` are.
   *
   * The same composite-key discipline `fee_concession_targets` uses (0047): a
   * route naming a class must name that class's own session, or a rule written
   * for last year's Class X silently starts applying to this year's.
   */
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  /* Each null means "any". All three null is the school-wide default. */
  class_id            uuid,
  fee_type_id         uuid references public.fee_types(id) on delete cascade,
  installment_id      uuid references public.fee_schedule_installments(id) on delete cascade,

  /** Which merchant account takes it. */
  gateway_id          uuid not null references public.payment_gateways(id),

  /**
   * Where it should land, when that differs from the gateway's own default.
   *
   * Null means "whatever the gateway settles into". Present so a school running
   * one merchant account across two banks — which some gateways support by
   * settlement account id — can still record the intent per route.
   */
  bank_account_id     uuid references public.bank_accounts(id),

  /** Breaks a tie between two routes of equal specificity. Lower wins. */
  sort_order          integer not null default 0,

  note                text,
  archived_at         timestamptz,
  archived_by         uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),

  constraint fee_payment_routes_class_fk
    foreign key (class_id, academic_session_id)
    references public.classes (id, academic_session_id) on delete cascade
);

comment on table public.fee_payment_routes is
  'Which gateway and bank a payment goes to, by class, fee head and instalment. '
  'Any column null means "any". The route matching the most non-null columns '
  'wins; sort_order breaks a tie.';

create index if not exists idx_fee_routes_lookup
  on public.fee_payment_routes (school_id, academic_session_id)
  where archived_at is null;

-- One rule per combination. Four indexes rather than one constraint, for the
-- reason 0054 wrote down at length: nulls are distinct in Postgres, and here
-- EVERY scoping column is nullable — so a single unique constraint would
-- constrain only the rows where all three happen to be set, which is the rarest
-- case rather than the common one.
create unique index if not exists idx_fee_route_all_three
  on public.fee_payment_routes (school_id, academic_session_id, class_id, fee_type_id, installment_id)
  where archived_at is null
    and class_id is not null and fee_type_id is not null and installment_id is not null;

create unique index if not exists idx_fee_route_class_head
  on public.fee_payment_routes (school_id, academic_session_id, class_id, fee_type_id)
  where archived_at is null
    and class_id is not null and fee_type_id is not null and installment_id is null;

create unique index if not exists idx_fee_route_class_only
  on public.fee_payment_routes (school_id, academic_session_id, class_id)
  where archived_at is null
    and class_id is not null and fee_type_id is null and installment_id is null;

create unique index if not exists idx_fee_route_head_only
  on public.fee_payment_routes (school_id, academic_session_id, fee_type_id)
  where archived_at is null
    and class_id is null and fee_type_id is not null and installment_id is null;

create unique index if not exists idx_fee_route_default
  on public.fee_payment_routes (school_id, academic_session_id)
  where archived_at is null
    and class_id is null and fee_type_id is null and installment_id is null;

comment on index public.idx_fee_route_default is
  'A school-wide default route is unique per session. Two of them would tie at '
  'zero specificity and be resolved by sort_order, which reads as arbitrary.';


/* -------------------------------------------------------------------------- */
/* 3. Resolving one line                                                      */
/* -------------------------------------------------------------------------- */

create or replace function public.resolve_payment_route(
  p_school_id   uuid,
  p_session_id  uuid,
  p_class_id    uuid default null,
  p_fee_type    uuid default null,
  p_installment uuid default null
)
returns table (gateway_id uuid, bank_account_id uuid, route_id uuid)
language sql stable security definer set search_path = '' as $$
  select r.gateway_id,
         -- The route's own bank if it names one, else the gateway's.
         coalesce(r.bank_account_id, g.bank_account_id),
         r.id
    from public.fee_payment_routes r
    join public.payment_gateways g on g.id = r.gateway_id
   where r.school_id = p_school_id
     and r.academic_session_id = p_session_id
     and r.archived_at is null
     -- A gateway that is archived or switched off routes nothing. Without this
     -- a school that retires a merchant account keeps sending parents to it.
     and g.archived_at is null
     and g.is_active
     -- Null on the route means "any"; a set value must match what was asked.
     and (r.class_id       is null or r.class_id       = p_class_id)
     and (r.fee_type_id    is null or r.fee_type_id    = p_fee_type)
     and (r.installment_id is null or r.installment_id = p_installment)
   order by
     (case when r.class_id       is not null then 1 else 0 end
    + case when r.fee_type_id    is not null then 1 else 0 end
    + case when r.installment_id is not null then 1 else 0 end) desc,
     r.sort_order,
     r.created_at
   limit 1
$$;

comment on function public.resolve_payment_route(uuid, uuid, uuid, uuid, uuid) is
  'The gateway and bank for one billable line. Most specific route wins, '
  'counted as the number of non-null scoping columns; sort_order breaks a tie. '
  'Returns no row when nothing matches — the caller falls back to the school''s '
  'default gateway.';

revoke all on function public.resolve_payment_route(uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.resolve_payment_route(uuid, uuid, uuid, uuid, uuid) to authenticated, service_role;


/* -------------------------------------------------------------------------- */
/* 4. Which gateway raised the order                                          */
/*                                                                            */
/* 0056 stored `provider` per order and explained why: a school that switches  */
/* from Razorpay to Cashfree on Tuesday still has Monday's orders to settle.   */
/* With several gateways live at once the provider NAME is no longer enough to */
/* find the credentials — two rows can share it — so the row itself is named.  */
/* -------------------------------------------------------------------------- */
alter table public.fee_payment_orders
  add column if not exists gateway_id uuid references public.payment_gateways(id),
  add column if not exists bank_account_id uuid references public.bank_accounts(id);

comment on column public.fee_payment_orders.gateway_id is
  'The merchant account that raised this order. Null on orders predating 0130, '
  'which are settled by matching provider alone.';

comment on column public.fee_payment_orders.bank_account_id is
  'Where the routing said this money should land, recorded at the moment the '
  'order was raised rather than looked up later — the route may be re-cut.';


/* -------------------------------------------------------------------------- */
/* 5. Carrying the existing single gateway across                             */
/*                                                                            */
/* Every school already configured keeps working without anybody opening a     */
/* settings screen. The migrated row is named for its provider and marked      */
/* active only if the integration was enabled, so a school that had payment    */
/* switched off does not find it switched on.                                  */
/* -------------------------------------------------------------------------- */
insert into public.payment_gateways
  (school_id, name, provider, mode, config, secrets, is_active, bank_account_id)
select
  i.school_id,
  initcap(i.provider),
  i.provider,
  case when i.config->>'mode' = 'live' then 'live' else 'test' end,
  i.config,
  i.secrets,
  i.is_enabled,
  -- The school's default bank, so a migrated gateway can already say where its
  -- money goes. Null if the school never set one.
  (select b.id from public.bank_accounts b
    where b.school_id = i.school_id and b.is_default and b.is_active
    limit 1)
from public.school_integrations i
where i.kind = 'payment'
  and not exists (
    select 1 from public.payment_gateways g
     where g.school_id = i.school_id and g.provider = i.provider
  );


/* -------------------------------------------------------------------------- */
/* 6. RLS                                                                     */
/*                                                                            */
/* Routing is fee configuration and answers to `fees`. The GATEWAY table holds */
/* secrets, so it answers to `settings` — the same grant `school_integrations` */
/* has always been behind. A bursar may say where money should go; only an     */
/* administrator may hold the keys it goes through.                            */
/* -------------------------------------------------------------------------- */
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('payment_gateways', 'settings.integrations',
   'Merchant accounts and their credentials. Same grant as school_integrations; read names via payment_gateway_options.', true),
  ('fee_payment_routes', 'fees',
   'Which gateway and bank each class/head/instalment settles into.', true)
on conflict (table_name) do nothing;

-- `integrations`, not `settings`: this table holds API secrets, and
-- `integrations` is the grant whose own description is "Email, SMS, payment
-- gateway credentials". `settings` is the school profile.
select public.apply_tenant_rls('payment_gateways', 'integrations');
select public.apply_tenant_rls('fee_payment_routes', 'fees');


-- -----------------------------------------------------------------------------
-- Naming a gateway without being able to read it.
--
-- ── The problem the grant split creates ────────────────────────────────────
-- Routing is a fee decision and answers to `fees`. The accounts it points at
-- answer to `integrations`, because they hold secrets. So the bursar who writes
-- a routing rule cannot read the table whose rows the rule names — and the
-- routing screen, which has to offer a picker of account names, would show an
-- empty list and say "No payment account is switched on" to a school with two.
--
-- That is precisely the failure 0058 had and 0132 had to repair: a screen that
-- is not read-only but EMPTY, for exactly the person whose job it is.
--
-- Widening the table's select policy to `fees` would fix the picker and hand
-- every bursar the API secrets, because RLS grants rows and not columns. So
-- this function returns the four fields a picker needs and does not read
-- `secrets` at all — the same shape, and the same reasoning, as `payment_link`
-- in 0057.
-- -----------------------------------------------------------------------------
create or replace function public.payment_gateway_options()
returns table (
  id              uuid,
  name            text,
  provider        text,
  is_active       boolean,
  bank_account_id uuid
)
language sql stable security definer set search_path = '' as $$
  select g.id, g.name, g.provider, g.is_active, g.bank_account_id
    from public.payment_gateways g
   where g.school_id = (select public.current_school_id())
     and g.archived_at is null
     -- Either grant. Whoever may route money may name the accounts it goes to;
     -- whoever holds the credentials may obviously see them listed.
     and (
       (select public.can_access('fees', false))
       or (select public.can_access('integrations', false))
     )
   order by g.sort_order, g.name
$$;

comment on function public.payment_gateway_options() is
  'Merchant accounts as a picker needs them: id, name, provider, active, bank. '
  'Deliberately does NOT read `secrets` — the routing screen answers to `fees` '
  'and must be able to name an account without being able to read its keys.';

revoke all on function public.payment_gateway_options() from public, anon;
grant execute on function public.payment_gateway_options() to authenticated;

-- The secrets column must never be readable by a non-admin, which the page
-- grant above already decides. Restated as a comment because the next person to
-- add a view over this table is the risk.
comment on column public.payment_gateways.secrets is
  'Credentials. Reachable only under the settings grant; read server-side by '
  'src/lib/payments/gateway.ts with the service role and never returned to a '
  'browser. Do not select this column from anything client-facing.';


/* -------------------------------------------------------------------------- */
/* 7. Verification                                                            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_other   uuid;
  v_head    uuid;
  v_sched   uuid;
  v_inst    uuid;
  v_bank_a  uuid;
  v_bank_b  uuid;
  v_gw_a    uuid;
  v_gw_b    uuid;
  v_got     record;
begin
  insert into public.schools (name, code) values ('ZZ 0130 probe', 'ZZ0130')
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0130', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'X') returning id into v_class;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'I') returning id into v_other;

  insert into public.fee_types (school_id, name)
  values (v_school, 'Transport') returning id into v_head;

  insert into public.fee_schedules (school_id, academic_session_id, name)
  values (v_school, v_session, 'Termly') returning id into v_sched;
  insert into public.fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date)
  values (v_school, v_sched, 1, 'T1', '2020-04-01', '2020-04-10')
  returning id into v_inst;

  insert into public.bank_accounts (school_id, name) values (v_school, 'Main')
  returning id into v_bank_a;
  insert into public.bank_accounts (school_id, name) values (v_school, 'Bus')
  returning id into v_bank_b;

  insert into public.payment_gateways (school_id, name, provider, is_active, bank_account_id)
  values (v_school, 'Razorpay Main', 'razorpay', true, v_bank_a) returning id into v_gw_a;
  insert into public.payment_gateways (school_id, name, provider, is_active, bank_account_id)
  values (v_school, 'Razorpay Bus', 'razorpay', true, v_bank_b) returning id into v_gw_b;

  -- School-wide default, and a head-scoped override.
  insert into public.fee_payment_routes (school_id, academic_session_id, gateway_id)
  values (v_school, v_session, v_gw_a);
  insert into public.fee_payment_routes
    (school_id, academic_session_id, fee_type_id, gateway_id)
  values (v_school, v_session, v_head, v_gw_b);

  -- A head with no rule falls to the default.
  select * into v_got from public.resolve_payment_route(v_school, v_session, v_other, null, null);
  if v_got.gateway_id <> v_gw_a then
    raise exception '0130: an unrouted line did not fall to the school default';
  end if;
  if v_got.bank_account_id <> v_bank_a then
    raise exception '0130: the default route did not inherit its gateway bank';
  end if;

  -- The head-scoped rule beats the default.
  select * into v_got from public.resolve_payment_route(v_school, v_session, v_other, v_head, null);
  if v_got.gateway_id <> v_gw_b then
    raise exception '0130: a head-scoped route lost to the school default';
  end if;
  if v_got.bank_account_id <> v_bank_b then
    raise exception '0130: transport money did not route to the transport bank';
  end if;

  -- And a class+head+instalment rule beats the head-scoped one.
  insert into public.fee_payment_routes
    (school_id, academic_session_id, class_id, fee_type_id, installment_id, gateway_id, bank_account_id)
  values (v_school, v_session, v_class, v_head, v_inst, v_gw_a, v_bank_a);

  select * into v_got
    from public.resolve_payment_route(v_school, v_session, v_class, v_head, v_inst);
  if v_got.gateway_id <> v_gw_a or v_got.bank_account_id <> v_bank_a then
    raise exception '0130: the most specific route did not win';
  end if;

  -- The same line for a DIFFERENT class still takes the head-scoped rule.
  select * into v_got
    from public.resolve_payment_route(v_school, v_session, v_other, v_head, v_inst);
  if v_got.gateway_id <> v_gw_b then
    raise exception '0130: a class-scoped route leaked to another class';
  end if;

  -- A switched-off gateway routes nothing.
  update public.payment_gateways set is_active = false where id = v_gw_b;
  select * into v_got from public.resolve_payment_route(v_school, v_session, v_other, v_head, null);
  if v_got.gateway_id is distinct from v_gw_a then
    raise exception '0130: a route through a switched-off gateway was still returned';
  end if;

  -- The picker function must not expose credentials, whatever else changes.
  if exists (
    select 1 from information_schema.routines
     where routine_schema = 'public'
       and routine_name = 'payment_gateway_options'
       and routine_definition like '%secrets%'
  ) then
    raise exception '0130: payment_gateway_options reads the secrets column';
  end if;

  -- Two school-wide defaults in one session are refused.
  begin
    insert into public.fee_payment_routes (school_id, academic_session_id, gateway_id)
    values (v_school, v_session, v_gw_a);
    raise exception '0130: a second school-wide default was accepted';
  exception when unique_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

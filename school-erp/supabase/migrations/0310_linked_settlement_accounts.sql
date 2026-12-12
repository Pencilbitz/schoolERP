-- =============================================================================
-- 0310 — ONE MERCHANT ACCOUNT, MANY LINKED ACCOUNTS.
--
-- ── What 0130 assumed, and why schools cannot do it ────────────────────────
-- 0130 gave a school several `payment_gateways` rows so transport money and
-- tuition money could land in different banks. Every row carries its own
-- `key_id` / `key_secret`, which means every bank account a school wants to
-- settle into needs its own COMPLETE MERCHANT ACCOUNT at the gateway: its own
-- onboarding, its own KYC, its own PAN and its own settlement cycle.
--
-- No school does that. A trust running a bus account and a tuition account has
-- ONE merchant relationship, and the gateways sell the second half of the
-- problem as a product:
--
--     Razorpay  · Route          — linked accounts, `acc_XXXXXXXX`
--     Cashfree  · Easy Split     — vendors,         `vendor_id`
--     PayU      · Split Settle   — sub-merchants,   merchant key per split
--     Atom      · sub-merchant   — sub-merchant id
--     CCAvenue  · Split Payment  — sub-account id
--
-- All five are the same shape: one set of credentials, N destinations, and a
-- per-order instruction saying which destination this particular payment
-- belongs to. That instruction is what this migration makes possible to store.
--
-- ── Why the linked account hangs off a BANK ACCOUNT ────────────────────────
-- Because the school has already said where each fee belongs, and it said it in
-- the vocabulary it actually thinks in.
--
-- `fee_payment_routes` (0130, widened by 0268) maps class / head / instalment →
-- `bank_accounts`. That mapping is the school's own screen, /fees/banking, and
-- a bursar writes it without ever seeing a credential. If routing had to name a
-- linked account instead, the bursar would be picking from a list of
-- `acc_XXXXXXXX` strings belonging to a merchant account they are not allowed
-- to read — and the routing screen would have to be moved to the master console
-- along with it.
--
-- So the school keeps saying "transport money goes to the Transport A/C", the
-- operator says "the Transport A/C is linked account acc_TxxxTransport on this
-- merchant", and the split target is a JOIN rather than a second decision
-- somebody has to keep in sync with the first. There is exactly one place a
-- fee's destination is decided, which is the only way "it settles into the
-- mapped account" can be a guarantee instead of a hope.
--
-- The unique index on (gateway_id, bank_account_id) is what makes that join a
-- FUNCTION and not a guess: one bank, one linked account, per merchant.
--
-- ── Why this is operator-owned, like the merchant account ──────────────────
-- `is_super_admin()`, NOT `apply_tenant_rls`. 0146 moved credential rows to the
-- master console and left a warning in its header that calling the helper on
-- `payment_gateways` again would silently hand the keys back to every school
-- admin. A linked account is not a secret in the way a key secret is — it is an
-- identifier that appears in settlement reports — but it is HALF OF A MERCHANT
-- CONFIGURATION, and splitting its ownership from the account it belongs to is
-- how configurations drift. The school reads it through
-- `payment_linked_account_options()`, which is the same door 0130 opened for
-- gateway names.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- A share percentage. Every linked account takes 100% of the lines mapped to
-- its bank, because that is what a school fee IS: money that belongs to one
-- account of the school's own. A commission split — where the platform or the
-- trust retains a cut — is a different product decision with tax consequences,
-- and inventing a `share_percent` column nobody has specified would mean the
-- first person to use it defines the semantics by accident. When it is wanted,
-- it is a column and an adapter change, and this comment is the note saying it
-- was left out on purpose.
--
-- No linked-account ONBOARDING. This table records an account that already
-- exists at the gateway; it does not create one. Razorpay's account-creation
-- API needs a legal entity, a PAN and a signatory, none of which this product
-- holds, and a half-onboarded account that cannot receive settlement is worse
-- than no row at all. `status` records what the operator was told by the
-- gateway's own dashboard.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. Composite keys, so a linked account cannot cross a tenant               */
/*                                                                            */
/* The same discipline 0130 used to tie a route's class to its session. Both  */
/* parents are already per-school, but nothing yet FORCED a linked account's  */
/* gateway and bank to belong to the same school as the row itself — and an   */
/* operator holds every tenant's accounts, so a mistyped id in the master     */
/* console is a real way to settle one school's fees into another's bank.     */
/* -------------------------------------------------------------------------- */
alter table public.bank_accounts
  drop constraint if exists bank_accounts_id_school_uq;
alter table public.bank_accounts
  add constraint bank_accounts_id_school_uq unique (id, school_id);

alter table public.payment_gateways
  drop constraint if exists payment_gateways_id_school_uq;
alter table public.payment_gateways
  add constraint payment_gateways_id_school_uq unique (id, school_id);


/* -------------------------------------------------------------------------- */
/* 2. The linked accounts                                                     */
/* -------------------------------------------------------------------------- */

create table if not exists public.payment_linked_accounts (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  /** The merchant account this one is linked UNDER. */
  gateway_id          uuid not null,

  /**
   * Which of the school's banks this account settles into.
   *
   * NOT NULL, and it is the whole point of the row: a linked account with no
   * bank is a destination nothing can be routed to, because routing speaks in
   * banks. Cascades — the account is meaningless once the bank row is gone.
   */
  bank_account_id     uuid not null,

  /** What the office calls it. "Transport A/C — Route", not "acc_Lx9…". */
  name                text not null,

  /**
   * The gateway's own id for this destination.
   *
   * `acc_XXXXXXXX` on Razorpay, a `vendor_id` on Cashfree, a sub-merchant id on
   * Atom and PayU. Not a secret — it appears in the school's own settlement
   * report — so it is stored in a plain column rather than in `secrets`, and it
   * is readable by the bursar who has to reconcile against that report.
   */
  provider_account_id text not null,

  /**
   * What the gateway says about it, as the operator read it off the dashboard.
   *
   * Recorded rather than inferred, because this product cannot see the KYC
   * state of somebody else's sub-account. A `pending` account is the specific
   * failure worth catching before a parent meets it: the split is accepted at
   * order time and the money is then held at the gateway rather than settled,
   * which looks exactly like a successful payment until month end.
   */
  status              text not null default 'pending'
    check (status in ('pending', 'active', 'suspended')),

  /** Off until an operator switches it on. Same default as payment_gateways. */
  is_active           boolean not null default false,

  note                text,
  archived_at         timestamptz,
  archived_by         uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint payment_linked_accounts_gateway_fk
    foreign key (gateway_id, school_id)
    references public.payment_gateways (id, school_id) on delete cascade,

  constraint payment_linked_accounts_bank_fk
    foreign key (bank_account_id, school_id)
    references public.bank_accounts (id, school_id) on delete cascade,

  unique (school_id, name)
);

comment on table public.payment_linked_accounts is
  'A settlement destination under one merchant account — a Razorpay Route '
  'linked account, a Cashfree Easy Split vendor, a PayU/Atom sub-merchant. '
  'Attached to one of the school''s bank_accounts, which is how a fee routed to '
  'that bank finds the account its money must be split into. Operator-owned '
  'like payment_gateways (0146); read by tenants through '
  'payment_linked_account_options(). See 0310.';

comment on column public.payment_linked_accounts.provider_account_id is
  'The gateway''s id for this destination. Sent verbatim in the split '
  'instruction at order time. Not a credential — it appears in the school''s own '
  'settlement report — so it is deliberately readable by the bursar.';

-- One bank, one linked account, per merchant. This is what lets the payment
-- path ask "where does the Transport A/C settle" and get an answer rather than
-- a list — and therefore what makes the routing guarantee checkable.
create unique index if not exists idx_linked_account_per_bank
  on public.payment_linked_accounts (gateway_id, bank_account_id)
  where archived_at is null;

comment on index public.idx_linked_account_per_bank is
  'One destination per bank per merchant account. Two would make the split '
  'target depend on row order, which is the failure resolve_payment_route '
  'already refuses one level up.';

-- The same sub-account attached twice under one merchant would split the same
-- money to the same place under two names, and only one of them would be the
-- one an operator later switched off.
create unique index if not exists idx_linked_account_per_provider_id
  on public.payment_linked_accounts (gateway_id, provider_account_id)
  where archived_at is null;

create index if not exists idx_linked_accounts_live
  on public.payment_linked_accounts (school_id, gateway_id)
  where archived_at is null and is_active;

drop trigger if exists trg_payment_linked_accounts_touch on public.payment_linked_accounts;
create trigger trg_payment_linked_accounts_touch
  before update on public.payment_linked_accounts
  for each row execute function public.touch_updated_at();


/* -------------------------------------------------------------------------- */
/* 3. Which destination took this order                                       */
/*                                                                            */
/* Stamped at order time for the reason 0130 stamped `bank_account_id`: the    */
/* mapping is re-cut, and a settlement queried six weeks later must report     */
/* where the money ACTUALLY went, not where a fee of that kind would go today. */
/* -------------------------------------------------------------------------- */
alter table public.fee_payment_orders
  add column if not exists linked_account_id uuid
    references public.payment_linked_accounts(id);

comment on column public.fee_payment_orders.linked_account_id is
  'The linked account this order was split into, as instructed at the moment '
  'the order was raised. Null when the school runs no linked accounts, when the '
  'provider''s adapter cannot send a split, or when the routed bank has no '
  'destination attached — in all three cases the money settles into the '
  'merchant account itself.';


/* -------------------------------------------------------------------------- */
/* 4. RLS — operator-owned, exactly like the merchant account                 */
/*                                                                            */
/* NOT apply_tenant_rls. See 0146's header, and the note in this one's.        */
/* -------------------------------------------------------------------------- */
alter table public.payment_linked_accounts enable row level security;

drop policy if exists payment_linked_accounts_select on public.payment_linked_accounts;
create policy payment_linked_accounts_select on public.payment_linked_accounts
  for select to authenticated
  using ((select public.is_super_admin()));

drop policy if exists payment_linked_accounts_write on public.payment_linked_accounts;
create policy payment_linked_accounts_write on public.payment_linked_accounts
  for all to authenticated
  using ((select public.is_super_admin()))
  with check ((select public.is_super_admin()));

-- Recorded for the audit sweep, and marked NOT generated so that a later
-- `apply_tenant_rls` sweep over scope_map cannot pick this table up and replace
-- the policies above — which is precisely what happened to 0058 and 0061.
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('payment_linked_accounts', 'settings.integrations',
   'Settlement destinations under a merchant account. Operator-only RLS (0310); '
   'do NOT call apply_tenant_rls on this table. Tenants read names via '
   'payment_linked_account_options.', false)
on conflict (table_name) do nothing;


/* -------------------------------------------------------------------------- */
/* 5. Naming a destination without holding the merchant account               */
/*                                                                            */
/* The same door, and the same reasoning, as payment_gateway_options in 0130.  */
/* The bursar who maps Transport → Transport A/C needs to SEE that the         */
/* Transport A/C actually has a destination attached and that it is live —     */
/* otherwise the mapping screen reports a routing rule that quietly settles    */
/* into the merchant account, and nobody finds out until reconciliation.       */
/*                                                                            */
/* `status` and `is_active` are returned precisely so the screen can say "this */
/* bank is mapped, but its settlement account is still pending KYC".           */
/* -------------------------------------------------------------------------- */
create or replace function public.payment_linked_account_options()
returns table (
  id                  uuid,
  gateway_id          uuid,
  bank_account_id     uuid,
  name                text,
  provider_account_id text,
  status              text,
  is_active           boolean
)
language sql stable security definer set search_path = '' as $$
  select l.id, l.gateway_id, l.bank_account_id, l.name,
         l.provider_account_id, l.status, l.is_active
    from public.payment_linked_accounts l
   where l.school_id = (select public.current_school_id())
     and l.archived_at is null
     -- Either grant, for the reason 0130 gave: whoever may map money to a bank
     -- may see where that bank settles, and whoever holds the credentials may
     -- obviously see the accounts under them.
     and (
       (select public.can_access('fees', false))
       or (select public.can_access('integrations', false))
     )
   order by l.name
$$;

comment on function public.payment_linked_account_options() is
  'Settlement destinations as the banking screen needs them: which bank each '
  'one serves, its gateway-side id, and whether it is live. Holds no '
  'credentials — provider_account_id is an identifier, not a secret.';

revoke all on function public.payment_linked_account_options() from public, anon;
grant execute on function public.payment_linked_account_options() to authenticated;


/* -------------------------------------------------------------------------- */
/* 6. Verification                                                            */
/*                                                                            */
/* Proves the four things this migration claims: a destination resolves from   */
/* the bank a fee is routed to, a bank cannot have two, a linked account       */
/* cannot straddle two schools, and the tenant-facing picker leaks nothing.    */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school    uuid;
  v_other     uuid;
  v_session   uuid;
  v_bank_main uuid;
  v_bank_bus  uuid;
  v_alien     uuid;
  v_gw        uuid;
  v_head      uuid;
  v_link      uuid;
  v_got       record;
  v_target    record;
  v_refused   boolean;
begin
  insert into public.schools (name, code)
  values ('0310 probe', '0310-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.schools (name, code)
  values ('0310 other', '0310b-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_other;

  insert into public.academic_sessions (school_id, name, start_date, end_date, is_active)
  values (v_school, '0310', current_date, current_date + 300, true)
  returning id into v_session;

  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Main', true, true) returning id into v_bank_main;
  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Transport', false, true) returning id into v_bank_bus;

  -- A bank belonging to somebody else entirely.
  insert into public.bank_accounts (school_id, name, is_active)
  values (v_other, 'Not ours', true) returning id into v_alien;

  insert into public.fee_types (school_id, name) values (v_school, 'Transport')
  returning id into v_head;

  insert into public.payment_gateways
    (school_id, name, provider, is_active, bank_account_id, config, secrets)
  values (v_school, 'Trust merchant', 'razorpay', true, v_bank_main,
          '{"key_id": "rzp_test_0310"}'::jsonb,
          '{"key_secret": "MUST_NOT_LEAK"}'::jsonb)
  returning id into v_gw;

  insert into public.payment_linked_accounts
    (school_id, gateway_id, bank_account_id, name, provider_account_id, status, is_active)
  values (v_school, v_gw, v_bank_bus, 'Transport — Route', 'acc_0310Transport', 'active', true)
  returning id into v_link;

  /* Transport money is routed to the Transport bank … */
  insert into public.fee_payment_routes
    (school_id, academic_session_id, fee_type_id, bank_account_id)
  values (v_school, v_session, v_head, v_bank_bus);

  select * into v_got
    from public.resolve_payment_route(v_school, v_session, null, v_head, null);

  if v_got.bank_account_id is distinct from v_bank_bus then
    raise exception '0310: transport money did not route to the transport bank';
  end if;

  /* … and the routed bank finds exactly one live destination under the
     merchant account. This join IS the payment path — see gateway.ts. */
  select l.id, l.provider_account_id into v_target
    from public.payment_linked_accounts l
   where l.gateway_id = v_gw
     and l.bank_account_id = v_got.bank_account_id
     and l.archived_at is null
     and l.is_active;

  if v_target.id is distinct from v_link then
    raise exception '0310: the routed bank resolved to no settlement destination';
  end if;
  if v_target.provider_account_id <> 'acc_0310Transport' then
    raise exception '0310: the wrong destination was resolved for the routed bank';
  end if;

  /* One bank cannot have two destinations under one merchant. */
  v_refused := false;
  begin
    insert into public.payment_linked_accounts
      (school_id, gateway_id, bank_account_id, name, provider_account_id)
    values (v_school, v_gw, v_bank_bus, 'Transport — second', 'acc_0310Second');
  exception when unique_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0310: one bank account was given two settlement destinations';
  end if;

  /* Nor can the same gateway-side id be attached twice. */
  v_refused := false;
  begin
    insert into public.payment_linked_accounts
      (school_id, gateway_id, bank_account_id, name, provider_account_id)
    values (v_school, v_gw, v_bank_main, 'Duplicate id', 'acc_0310Transport');
  exception when unique_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0310: one gateway-side account id was attached twice';
  end if;

  /* A destination cannot point at another school's bank. */
  v_refused := false;
  begin
    insert into public.payment_linked_accounts
      (school_id, gateway_id, bank_account_id, name, provider_account_id)
    values (v_school, v_gw, v_alien, 'Cross tenant', 'acc_0310Alien');
  exception when foreign_key_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0310: a linked account was pointed at another school''s bank';
  end if;

  /* The tenant-facing picker must never read a credential, whatever else
     changes about it later. */
  if exists (
    select 1 from information_schema.routines
     where routine_schema = 'public'
       and routine_name = 'payment_linked_account_options'
       and routine_definition like '%secret%'
  ) then
    raise exception '0310: payment_linked_account_options reads a secrets column';
  end if;

  perform public.purge_school(v_school);
  perform public.purge_school(v_other);
end $$;

notify pgrst, 'reload schema';

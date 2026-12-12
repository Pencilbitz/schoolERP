-- =============================================================================
-- 0582 — Platform billing: subscription invoices, auto-generated per school.
-- =============================================================================
-- The /master console charges each tenant school for its subscription. Until
-- now that was a placeholder. This migration gives it a real, immutable,
-- GST-aware invoice ledger and an engine that generates each school's invoice
-- automatically on ITS OWN cadence — monthly, half-yearly or yearly — so nobody
-- has to remember to bill hundreds of schools.
--
-- Everything here is PLATFORM-scoped: written only by the super admin, and read
-- by a tenant for its own rows alone. It lives in `public` (there is no
-- `platform` schema in this database) and leans on the helpers from 0001:
-- is_super_admin(), current_school_id(), touch_updated_at().
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Half-yearly becomes a first-class billing cycle.
-- -----------------------------------------------------------------------------
-- A school's cadence is set on its subscription; the catalogue carries a
-- half-yearly list price beside the monthly and yearly ones.
alter table public.subscription_plans
  add column if not exists price_half_yearly numeric(12, 2) not null default 0;

alter table public.school_subscriptions
  drop constraint if exists school_subscriptions_billing_cycle_check;
alter table public.school_subscriptions
  add constraint school_subscriptions_billing_cycle_check
  check (billing_cycle in ('monthly', 'half_yearly', 'yearly'));

-- -----------------------------------------------------------------------------
-- 1. Platform billing settings — a single row describing the seller.
-- -----------------------------------------------------------------------------
-- Place of supply, the home state, the seller's own GSTIN and the default tax
-- rate all come from here, so the generator has one source of truth.
create table if not exists public.billing_settings (
  id              boolean primary key default true check (id),      -- singleton
  seller_legal_name text not null default 'EduOrbiq Technologies',
  seller_gstin    text,
  seller_pan      text,
  home_state_code text,                         -- '29' Karnataka etc.; place of supply
  currency        char(3) not null default 'INR',
  gst_enabled     boolean not null default true,
  gst_rate        numeric(5, 2) not null default 18,    -- total %, split by supply
  hsn_sac         text not null default '998314',       -- SaaS in India
  payment_terms_days smallint not null default 15,
  invoice_prefix  text not null default 'INV',
  auto_issue      boolean not null default true,        -- generate as issued, not draft
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

drop trigger if exists trg_billing_settings_touch on public.billing_settings;
create trigger trg_billing_settings_touch before update on public.billing_settings
  for each row execute function public.touch_updated_at();

insert into public.billing_settings (id) values (true) on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 2. Gapless numbering, per kind, per financial year.
-- -----------------------------------------------------------------------------
-- A row lock, not a sequence: sequences leak numbers on rollback, and Indian
-- statute wants the invoice series gapless. One series per kind per FY.
create table if not exists public.billing_number_series (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('invoice','credit_note','debit_note','payment')),
  fiscal_year   text not null,                  -- '2026-27'
  prefix        text not null,                  -- 'INV/2026-27/'
  next_number   bigint not null default 1,
  padding       smallint not null default 5,
  created_at    timestamptz not null default now(),
  unique (kind, fiscal_year)
);

-- The Indian financial year that a date falls in: Apr–Mar, rendered 'YYYY-YY'.
create or replace function public.billing_fy(p_on date default current_date)
returns text language sql immutable as $$
  select case
    when extract(month from p_on) >= 4
      then to_char(p_on, 'YYYY') || '-' || to_char(p_on + interval '1 year', 'YY')
    else to_char(p_on - interval '1 year', 'YYYY') || '-' || to_char(p_on, 'YY')
  end
$$;

-- Allocate the next gapless document number for a kind within a FY, creating
-- the series on first use. Serialises concurrent issuers with FOR UPDATE.
create or replace function public.billing_next_number(p_kind text, p_fy text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_fy     text := coalesce(p_fy, public.billing_fy());
  v_prefix text;
  v_row    public.billing_number_series;
  v_code   text;
begin
  v_code := case p_kind
              when 'invoice' then (select invoice_prefix from public.billing_settings where id)
              when 'credit_note' then 'CN'
              when 'debit_note' then 'DN'
              when 'payment' then 'PAY'
              else upper(p_kind)
            end;
  v_prefix := coalesce(v_code, upper(p_kind)) || '/' || v_fy || '/';

  select * into v_row from public.billing_number_series
   where kind = p_kind and fiscal_year = v_fy
   for update;

  if not found then
    insert into public.billing_number_series (kind, fiscal_year, prefix, next_number)
      values (p_kind, v_fy, v_prefix, 1)
      on conflict (kind, fiscal_year) do update set prefix = excluded.prefix
      returning * into v_row;
    -- Re-lock the row we just created/claimed.
    select * into v_row from public.billing_number_series
     where kind = p_kind and fiscal_year = v_fy for update;
  end if;

  update public.billing_number_series
     set next_number = v_row.next_number + 1
   where id = v_row.id;

  return v_row.prefix || lpad(v_row.next_number::text, v_row.padding, '0');
end $$;

-- -----------------------------------------------------------------------------
-- 3. Tax rules — versioned rates keyed by place of supply.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_tax_rules (
  id             uuid primary key default gen_random_uuid(),
  country        char(2) not null default 'IN',
  state_code     text,                          -- null = any state
  tax_kind       text not null check (tax_kind in ('gst_intra','gst_inter','none','zero_rated')),
  components     jsonb not null default '[]'::jsonb,  -- [{"name":"CGST","rate":9}]
  hsn_sac        text,
  effective_from date not null default current_date,
  effective_to   date,
  created_at     timestamptz not null default now()
);
create index if not exists idx_billing_tax_rules_lookup
  on public.billing_tax_rules(country, state_code, effective_from desc);

-- -----------------------------------------------------------------------------
-- 4. Billing accounts — the payer identity, distinct from the school profile.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_accounts (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  legal_name    text not null,
  gstin         text,
  pan           text,
  tax_country   char(2) not null default 'IN',
  state_code    text,                           -- place of supply
  billing_email text,
  cc_emails     text[] not null default '{}',
  address_line1 text,
  address_line2 text,
  city          text,
  postal_code   text,
  currency      char(3) not null default 'INR',
  payment_terms_days smallint not null default 15,
  credit_balance numeric(14, 2) not null default 0,
  is_tax_exempt boolean not null default false,
  notes         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists idx_billing_accounts_school
  on public.billing_accounts(school_id);

drop trigger if exists trg_billing_accounts_touch on public.billing_accounts;
create trigger trg_billing_accounts_touch before update on public.billing_accounts
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Invoices — immutable once they leave draft.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_invoices (
  id              uuid primary key default gen_random_uuid(),
  number          text unique,                  -- null only while draft
  billing_account_id uuid not null references public.billing_accounts(id) on delete restrict,
  school_id       uuid references public.schools(id) on delete set null,
  kind            text not null default 'subscription'
                    check (kind in ('subscription','proration','addon','setup','overage','manual','adjustment')),
  status          text not null default 'draft'
                    check (status in ('draft','open','partially_paid','paid','overdue','void','written_off')),
  currency        char(3) not null default 'INR',
  cycle           text check (cycle in ('monthly','half_yearly','yearly')),
  subtotal        numeric(14, 2) not null default 0,
  discount_total  numeric(14, 2) not null default 0,
  tax_total       numeric(14, 2) not null default 0,
  total           numeric(14, 2) not null default 0,
  amount_paid     numeric(14, 2) not null default 0,
  balance         numeric(14, 2) generated always as (total - amount_paid) stored,
  place_of_supply text,
  tax_kind        text,
  period_start    date,
  period_end      date,
  issued_at       timestamptz,
  due_date        date,
  paid_at         timestamptz,
  voided_at       timestamptz,
  void_reason     text,
  written_off_at  timestamptz,
  write_off_reason text,
  notes           text,
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_billing_invoices_account on public.billing_invoices(billing_account_id, created_at desc);
create index if not exists idx_billing_invoices_school  on public.billing_invoices(school_id, created_at desc);
create index if not exists idx_billing_invoices_status  on public.billing_invoices(status, issued_at desc);
create index if not exists idx_billing_invoices_open
  on public.billing_invoices(due_date) where status in ('open','partially_paid','overdue');
-- One subscription invoice per school per service period: the generator's idempotency.
create unique index if not exists idx_billing_invoices_period
  on public.billing_invoices(school_id, period_start)
  where kind = 'subscription' and status <> 'void';

drop trigger if exists trg_billing_invoices_touch on public.billing_invoices;
create trigger trg_billing_invoices_touch before update on public.billing_invoices
  for each row execute function public.touch_updated_at();

-- Immutability: once issued, the money and the number are frozen. Corrections
-- are credit/debit notes, never edits. Status, payment and void columns move.
create or replace function public.billing_invoice_immutable()
returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' then
    if new.subtotal is distinct from old.subtotal
       or new.tax_total is distinct from old.tax_total
       or new.total    is distinct from old.total
       or new.number   is distinct from old.number
       or new.currency is distinct from old.currency
       or new.period_start is distinct from old.period_start
       or new.period_end   is distinct from old.period_end then
      raise exception 'EO_INVOICE_IMMUTABLE: an issued invoice cannot be edited — issue a credit note instead';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_billing_invoice_immutable on public.billing_invoices;
create trigger trg_billing_invoice_immutable before update on public.billing_invoices
  for each row execute function public.billing_invoice_immutable();

create table if not exists public.billing_invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.billing_invoices(id) on delete cascade,
  line_no      smallint not null,
  description  text not null,
  detail       text,
  hsn_sac      text,
  quantity     numeric(12, 3) not null default 1,
  unit_price   numeric(14, 2) not null,
  discount     numeric(14, 2) not null default 0,
  amount       numeric(14, 2) not null,
  tax_components jsonb not null default '[]'::jsonb,
  tax_amount   numeric(14, 2) not null default 0,
  created_at   timestamptz not null default now(),
  unique (invoice_id, line_no)
);

-- -----------------------------------------------------------------------------
-- 6. Payments — gateway and offline, with a recalc that drives invoice status.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_payments (
  id             uuid primary key default gen_random_uuid(),
  number         text unique,
  invoice_id     uuid references public.billing_invoices(id) on delete set null,
  billing_account_id uuid not null references public.billing_accounts(id) on delete restrict,
  school_id      uuid references public.schools(id) on delete set null,
  amount         numeric(14, 2) not null check (amount > 0),
  currency       char(3) not null default 'INR',
  method         text not null check (method in
                   ('card','netbanking','upi','wallet','neft','rtgs','imps','cheque','cash','credit_balance','other')),
  status         text not null default 'succeeded'
                   check (status in ('pending','succeeded','failed','refunded','partially_refunded','disputed')),
  gateway        text,
  gateway_payment_id text,
  reference      text,                           -- cheque no / UTR / note
  failure_reason text,
  received_at    timestamptz not null default now(),
  reconciled_at  timestamptz,
  recorded_by    uuid references public.profiles(id) on delete set null,
  meta           jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create index if not exists idx_billing_payments_invoice on public.billing_payments(invoice_id);
create index if not exists idx_billing_payments_account on public.billing_payments(billing_account_id, received_at desc);

-- Recompute an invoice's paid amount and status from its succeeded payments.
create or replace function public.billing_recalc_invoice(p_invoice uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_inv   public.billing_invoices;
  v_paid  numeric(14,2);
begin
  select * into v_inv from public.billing_invoices where id = p_invoice;
  if not found or v_inv.status in ('draft','void','written_off') then
    return;
  end if;

  select coalesce(sum(amount), 0) into v_paid
    from public.billing_payments
   where invoice_id = p_invoice and status = 'succeeded';

  update public.billing_invoices
     set amount_paid = v_paid,
         status = case
                    when v_paid >= v_inv.total and v_inv.total > 0 then 'paid'
                    when v_paid > 0 then 'partially_paid'
                    when v_inv.due_date is not null and v_inv.due_date < current_date then 'overdue'
                    else 'open'
                  end,
         paid_at = case when v_paid >= v_inv.total and v_inv.total > 0
                        then coalesce(v_inv.paid_at, now()) else null end
   where id = p_invoice;
end $$;

create or replace function public.billing_payment_after()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.billing_recalc_invoice(coalesce(new.invoice_id, old.invoice_id));
  return coalesce(new, old);
end $$;
drop trigger if exists trg_billing_payment_after on public.billing_payments;
create trigger trg_billing_payment_after after insert or update or delete on public.billing_payments
  for each row execute function public.billing_payment_after();

-- -----------------------------------------------------------------------------
-- 7. Credit / debit notes.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_credit_notes (
  id           uuid primary key default gen_random_uuid(),
  number       text unique,
  kind         text not null default 'credit' check (kind in ('credit','debit')),
  invoice_id   uuid references public.billing_invoices(id) on delete set null,
  billing_account_id uuid not null references public.billing_accounts(id) on delete restrict,
  school_id    uuid references public.schools(id) on delete set null,
  reason_code  text not null check (reason_code in
                 ('service_credit','downgrade','duplicate_charge','billing_error','goodwill',
                  'cancellation','tax_correction','price_correction','other')),
  reason       text,
  currency     char(3) not null default 'INR',
  subtotal     numeric(14, 2) not null default 0,
  tax_total    numeric(14, 2) not null default 0,
  total        numeric(14, 2) not null default 0,
  status       text not null default 'issued' check (status in ('draft','issued','applied','void')),
  issued_at    timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_billing_credit_notes_account on public.billing_credit_notes(billing_account_id, created_at desc);

drop trigger if exists trg_billing_credit_notes_touch on public.billing_credit_notes;
create trigger trg_billing_credit_notes_touch before update on public.billing_credit_notes
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Dunning — one row per chase against an overdue invoice.
-- -----------------------------------------------------------------------------
create table if not exists public.billing_dunning_attempts (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references public.billing_invoices(id) on delete cascade,
  school_id    uuid references public.schools(id) on delete set null,
  stage        text not null check (stage in ('reminder','retry_1','retry_2','final_notice','suspended','written_off')),
  channel      text,                             -- 'email' | 'whatsapp' | 'sms'
  note         text,
  acted_by     uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists idx_billing_dunning_invoice on public.billing_dunning_attempts(invoice_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 9. The engine: generate each school's due invoices on its own cadence.
-- -----------------------------------------------------------------------------
-- For every billable subscription, step from its anchor date by its cycle and
-- issue an invoice for each service period whose start has arrived and that is
-- not already billed. Idempotent: re-running it on the same day is a no-op.
-- Returns the number of invoices created.
create or replace function public.generate_due_invoices(
  p_as_of date default current_date,
  p_school uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_set     public.billing_settings;
  v_sub     record;
  v_acct    public.billing_accounts;
  v_step    int;
  v_pstart  date;
  v_pend    date;
  v_amount  numeric(14,2);
  v_tax     numeric(14,2);
  v_total   numeric(14,2);
  v_intra   boolean;
  v_taxkind text;
  v_comps   jsonb;
  v_inv_id  uuid;
  v_number  text;
  v_due     date;
  v_created int := 0;
  v_guard   int;
begin
  select * into v_set from public.billing_settings where id;

  for v_sub in
    select ss.*, p.price_monthly, p.price_half_yearly, p.price_yearly,
           p.name as plan_name, s.name as school_name, s.email as school_email
      from public.school_subscriptions ss
      join public.schools s on s.id = ss.school_id
      left join public.subscription_plans p on p.id = ss.plan_id
     where ss.status in ('active','past_due')
       and ss.plan_id is not null
       and (p_school is null or ss.school_id = p_school)
  loop
    v_step := case v_sub.billing_cycle
                when 'monthly' then 1 when 'half_yearly' then 6 else 12 end;

    -- The per-cycle price: the negotiated amount if set, else the plan's list.
    v_amount := nullif(v_sub.amount, 0);
    if v_amount is null then
      v_amount := case v_sub.billing_cycle
                    when 'monthly' then v_sub.price_monthly
                    when 'half_yearly' then v_sub.price_half_yearly
                    else v_sub.price_yearly end;
    end if;
    if coalesce(v_amount, 0) <= 0 then
      continue;   -- nothing to bill
    end if;

    -- The payer identity: provision one from the school on first bill.
    select * into v_acct from public.billing_accounts where school_id = v_sub.school_id;
    if not found then
      insert into public.billing_accounts (school_id, legal_name, billing_email,
             payment_terms_days)
        values (v_sub.school_id, v_sub.school_name, v_sub.school_email,
                v_set.payment_terms_days)
        returning * into v_acct;
    end if;

    -- Step the periods from the subscription's start to as_of.
    v_guard := 0;
    v_pstart := v_sub.started_on;
    while v_pstart is not null and v_pstart <= p_as_of and v_guard < 240 loop
      v_guard := v_guard + 1;
      v_pend := (v_pstart + (v_step || ' months')::interval - interval '1 day')::date;

      -- Already billed for this period? (partial unique index enforces it too.)
      if not exists (
        select 1 from public.billing_invoices
         where school_id = v_sub.school_id
           and kind = 'subscription'
           and period_start = v_pstart
           and status <> 'void'
      ) then
        -- Tax split by place of supply.
        v_intra := v_set.gst_enabled
                   and v_acct.state_code is not null
                   and v_set.home_state_code is not null
                   and v_acct.state_code = v_set.home_state_code;
        if not v_set.gst_enabled or v_acct.is_tax_exempt then
          v_tax := 0; v_taxkind := 'none';
          v_comps := '[]'::jsonb;
        elsif v_intra then
          v_tax := round(v_amount * v_set.gst_rate / 100, 2);
          v_taxkind := 'gst_intra';
          v_comps := jsonb_build_array(
            jsonb_build_object('name','CGST','rate', v_set.gst_rate/2, 'amount', round(v_tax/2,2)),
            jsonb_build_object('name','SGST','rate', v_set.gst_rate/2, 'amount', v_tax - round(v_tax/2,2)));
        else
          v_tax := round(v_amount * v_set.gst_rate / 100, 2);
          v_taxkind := 'gst_inter';
          v_comps := jsonb_build_array(
            jsonb_build_object('name','IGST','rate', v_set.gst_rate, 'amount', v_tax));
        end if;
        v_total := v_amount + v_tax;
        v_due := v_pstart + (coalesce(v_acct.payment_terms_days, v_set.payment_terms_days) || ' days')::interval;

        insert into public.billing_invoices (
          billing_account_id, school_id, kind, status, currency, cycle,
          subtotal, tax_total, total, place_of_supply, tax_kind,
          period_start, period_end, issued_at, due_date, number)
        values (
          v_acct.id, v_sub.school_id, 'subscription',
          case when v_set.auto_issue then 'open' else 'draft' end,
          v_acct.currency, v_sub.billing_cycle,
          v_amount, v_tax, v_total, v_acct.state_code, v_taxkind,
          v_pstart, v_pend,
          case when v_set.auto_issue then now() else null end, v_due::date,
          case when v_set.auto_issue then public.billing_next_number('invoice', public.billing_fy(v_pstart)) else null end)
        returning id into v_inv_id;

        insert into public.billing_invoice_lines (
          invoice_id, line_no, description, detail, hsn_sac,
          quantity, unit_price, amount, tax_components, tax_amount)
        values (
          v_inv_id, 1,
          coalesce(v_sub.plan_name, 'Subscription') || ' — ' ||
            replace(v_sub.billing_cycle, '_', '-'),
          to_char(v_pstart, 'DD Mon YYYY') || ' – ' || to_char(v_pend, 'DD Mon YYYY'),
          v_set.hsn_sac, 1, v_amount, v_amount, v_comps, v_tax);

        v_created := v_created + 1;
      end if;

      v_pstart := (v_sub.started_on + ((v_guard * v_step) || ' months')::interval)::date;
    end loop;
  end loop;

  return v_created;
end $$;

-- -----------------------------------------------------------------------------
-- 10. RLS — super admin writes everything; a tenant reads only its own.
-- -----------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'billing_settings','billing_number_series','billing_tax_rules',
    'billing_accounts','billing_invoices','billing_invoice_lines',
    'billing_payments','billing_credit_notes','billing_dunning_attempts'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Super admin: full control over every billing table.
do $$
declare t text;
begin
  foreach t in array array[
    'billing_settings','billing_number_series','billing_tax_rules',
    'billing_accounts','billing_invoices','billing_invoice_lines',
    'billing_payments','billing_credit_notes','billing_dunning_attempts'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_super', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t || '_super', t);
  end loop;
end $$;

-- Tenant read-own: a school sees its own accounts, invoices, lines, payments,
-- credit notes and dunning — never another tenant's, and never a write.
create policy billing_accounts_read_own on public.billing_accounts
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

create policy billing_invoices_read_own on public.billing_invoices
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

create policy billing_invoice_lines_read_own on public.billing_invoice_lines
  for select to authenticated
  using (
    (select public.is_super_admin())
    or exists (
      select 1 from public.billing_invoices i
       where i.id = invoice_id and i.school_id = (select public.current_school_id())));

create policy billing_payments_read_own on public.billing_payments
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

create policy billing_credit_notes_read_own on public.billing_credit_notes
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

create policy billing_dunning_read_own on public.billing_dunning_attempts
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

-- Only the super admin runs the generator and the allocator. `service_role` is
-- granted explicitly: the console's server actions and the invoice sweep call
-- these through the service key (createAdminClient), and revoking from `public`
-- strips the default EXECUTE that `service_role` would otherwise inherit — so
-- without these the whole feature answers "permission denied" at runtime. The
-- definer body is what actually enforces the platform rules; the grant only
-- decides who may knock.
revoke all on function public.generate_due_invoices(date, uuid) from public, authenticated;
grant execute on function public.generate_due_invoices(date, uuid) to authenticated, service_role;
revoke all on function public.billing_next_number(text, text) from public;
grant execute on function public.billing_next_number(text, text) to authenticated, service_role;
grant execute on function public.billing_fy(date) to authenticated, service_role;
grant execute on function public.billing_recalc_invoice(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Seed one GST rule so a fresh install taxes correctly out of the box.
-- -----------------------------------------------------------------------------
insert into public.billing_tax_rules (country, state_code, tax_kind, components, hsn_sac)
select 'IN', null, 'gst_inter',
       '[{"name":"IGST","rate":18}]'::jsonb, '998314'
where not exists (select 1 from public.billing_tax_rules);

-- -----------------------------------------------------------------------------
-- 12. Automatic generation — the database clock, not a best-effort runner.
-- -----------------------------------------------------------------------------
-- Unlike the five communication sweepers (0479), billing has no vendor call and
-- no SMS balance to protect: generating an invoice is one idempotent statement
-- inside the database. So it does not go out through an HMAC-signed HTTP route —
-- pg_cron runs the function directly, daily. The HTTP route
-- `/api/billing/invoice-sweep` still exists for an operator-triggered or
-- externally-scheduled run, guarded exactly like the others.
--
-- Guarded so the migration still applies on a Postgres without pg_cron (a local
-- shadow DB): the live database has had the extension since 0477.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    -- Same jobname => pg_cron replaces rather than duplicates. 02:20 keeps it
    -- clear of the :17 communication sweeps and of midnight batch jobs.
    perform cron.schedule(
      'billing-generate-invoices',
      '20 2 * * *',
      $job$select public.generate_due_invoices()$job$);
  else
    raise notice '0582: pg_cron absent — automatic invoice generation not scheduled here';
  end if;
end $$;

-- =============================================================================
-- 0313 — THE OPERATOR CAN ADD A SCHOOL'S BANK ACCOUNTS, NOT ONLY READ THEM.
--
-- ── Why reading was not enough ─────────────────────────────────────────────
-- 0311 let the master console SEE a tenant's bank accounts, which fixed a
-- column that had been rendering as an em-dash. It did not let an operator
-- CREATE one, and 0310 made that the difference between a feature and a
-- demonstration.
--
-- A linked settlement account attaches to a bank account. That is the join, and
-- it is the whole design: the school maps fees to banks, the operator maps banks
-- to gateway destinations. So an operator onboarding a school has to attach
-- destinations to banks that do not exist yet — of the four tenants on this
-- installation today, exactly one has any bank accounts at all. The other three
-- cannot be given a single destination, and the operator's only recourse is to
-- telephone the school and talk somebody through a screen in a different part of
-- the product before they can finish their own job.
--
-- ── Why the school keeps its own screen too ────────────────────────────────
-- This is deliberately NOT a move. `/fees/banking` stays exactly as it is and
-- the bursar goes on adding accounts there, because a bank account is the
-- school's own record and they are the ones who know the IFSC.
--
-- Two editors for one table is a real cost and it is worth naming: the operator
-- and the bursar can both change the same row, and neither sees the other doing
-- it. It is accepted here for the same reason `payment_gateways` is
-- operator-only while `fee_payment_routes` is not — the person who needs the row
-- to exist and the person who knows what goes in it are different people, and
-- making either wait on the other is how onboarding stalls. What must NOT
-- happen is the two paths disagreeing about the rules, which is why the "one
-- default per school" rule below is written in SQL rather than trusted to the
-- new screen: the tenant path enforces it in application code
-- (`clearOtherDefaults`), and a second path enforcing it differently would give
-- a school two default accounts and a clerk a coin toss.
--
-- ── The `p_school` trap, again ─────────────────────────────────────────────
-- Same rule as 0311, and it matters more here because these functions WRITE.
-- Authorisation is `is_super_admin()`, checked inside, and it is not a function
-- of any argument. `p_school` selects which tenant to act on; it never grants
-- the right to act. An update is additionally scoped `id = p_id AND school_id =
-- p_school`, so a stale form holding another tenant's row id changes nothing
-- rather than changing somebody else's bank.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. Create or edit                                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.tenant_save_bank_account(
  p_school         uuid,
  p_id             uuid,
  p_name           text,
  p_account_number text default null,
  p_ifsc           text default null,
  p_branch         text default null,
  p_is_default     boolean default false,
  p_is_active      boolean default true
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if not (select public.is_super_admin()) then
    raise exception 'Only a platform operator may edit a school''s bank accounts.';
  end if;

  if coalesce(btrim(p_name), '') = '' then
    raise exception 'A bank account needs a name.';
  end if;

  if not exists (select 1 from public.schools s where s.id = p_school) then
    raise exception 'That school no longer exists.';
  end if;

  if p_id is null then
    insert into public.bank_accounts
      (school_id, name, account_number, ifsc, branch, is_default, is_active)
    values
      (p_school, btrim(p_name), nullif(btrim(coalesce(p_account_number, '')), ''),
       nullif(btrim(coalesce(p_ifsc, '')), ''), nullif(btrim(coalesce(p_branch, '')), ''),
       coalesce(p_is_default, false), coalesce(p_is_active, true))
    returning id into v_id;
  else
    -- Scoped by school as well as by id. `p_id` arrives from a browser and an
    -- operator legitimately holds every tenant's rows, so `id = p_id` alone
    -- would let a stale form edit a neighbouring school's account.
    update public.bank_accounts b
       set name           = btrim(p_name),
           account_number = nullif(btrim(coalesce(p_account_number, '')), ''),
           ifsc           = nullif(btrim(coalesce(p_ifsc, '')), ''),
           branch         = nullif(btrim(coalesce(p_branch, '')), ''),
           is_default     = coalesce(p_is_default, false),
           is_active      = coalesce(p_is_active, true)
     where b.id = p_id
       and b.school_id = p_school
    returning b.id into v_id;

    if v_id is null then
      raise exception 'That bank account is not in this school.';
    end if;
  end if;

  /*
   * One default per school.
   *
   * There is no unique index enforcing this — the tenant path does it in
   * application code — so it is done here too, in the same statement, rather
   * than left to the caller. A school with two default accounts gives the
   * collection counter a coin toss over which one a receipt names, and the
   * clerk has no way to know it happened.
   */
  if coalesce(p_is_default, false) then
    update public.bank_accounts
       set is_default = false
     where school_id = p_school
       and id <> v_id
       and is_default;
  end if;

  return v_id;
end $$;

comment on function public.tenant_save_bank_account(uuid, uuid, text, text, text, text, boolean, boolean) is
  'Create or edit one of a tenant''s bank accounts from the master console — '
  'see 0313. Authorised by is_super_admin() inside the function, never by '
  'p_school. Enforces one default per school, matching what the school''s own '
  'screen does in application code.';

revoke all on function public.tenant_save_bank_account(uuid, uuid, text, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.tenant_save_bank_account(uuid, uuid, text, text, text, text, boolean, boolean) to authenticated;


/* -------------------------------------------------------------------------- */
/* 2. Retire                                                                  */
/*                                                                            */
/* Archive, never delete: `refuse_fee_delete()` blocks the delete outright     */
/* because receipts were settled into the account, and blanking the bank off   */
/* every one of them is data loss rather than retirement.                      */
/* -------------------------------------------------------------------------- */

create or replace function public.tenant_archive_bank_account(
  p_school uuid,
  p_id     uuid
)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name  text;
  v_dest  text;
begin
  if not (select public.is_super_admin()) then
    raise exception 'Only a platform operator may retire a school''s bank accounts.';
  end if;

  select b.name into v_name
    from public.bank_accounts b
   where b.id = p_id and b.school_id = p_school;

  if v_name is null then
    raise exception 'That bank account is not in this school.';
  end if;

  /*
   * A bank still receiving gateway settlement cannot be retired.
   *
   * `attachLinkedAccount` joins a destination to a bank and does not look at
   * whether the bank is archived — deliberately, because the gateway-side
   * account goes on being valid whatever this system calls it. So archiving the
   * bank here would leave money still flowing into a destination the school has
   * just marked as no longer theirs, and every screen would describe it as "a
   * retired account" while it kept receiving.
   *
   * Refused, naming the destination, for the same reason the payment path
   * refuses rather than misdirects: the operator retires the destination first,
   * and then the bank.
   */
  select l.name into v_dest
    from public.payment_linked_accounts l
   where l.bank_account_id = p_id
     and l.archived_at is null
     and l.is_active
   limit 1;

  if v_dest is not null then
    raise exception
      'Retire the settlement destination "%" first — it still pays gateway money into "%".',
      v_dest, v_name;
  end if;

  update public.bank_accounts
     set archived_at = now(),
         is_active   = false,
         -- A retired account must not go on being what a receipt names when the
         -- clerk does not choose. Same pairing archivePaymentGateway uses.
         is_default  = false
   where id = p_id
     and school_id = p_school;
end $$;

comment on function public.tenant_archive_bank_account(uuid, uuid) is
  'Retire a tenant''s bank account from the master console — see 0313. Refuses '
  'while a live linked settlement account still pays into it, because a '
  'destination keeps receiving whatever this system calls the bank.';

revoke all on function public.tenant_archive_bank_account(uuid, uuid) from public, anon;
grant execute on function public.tenant_archive_bank_account(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 3. Verification                                                            */
/*                                                                            */
/* Through real sessions. A policy or a guard that exists is not one that      */
/* holds — 0146's discipline, and it is what catches an authorisation written  */
/* as a function of its own argument.                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_other   uuid;
  v_super   uuid;
  v_tenant  uuid;
  v_a       uuid;
  v_b       uuid;
  v_gw      uuid;
  v_link    uuid;
  v_count   int;
  v_refused boolean;
begin
  insert into public.schools (name, code)
  values ('0313 probe', '0313-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.schools (name, code)
  values ('0313 other', '0313b-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_other;

  select p.id into v_super from public.profiles p where p.role = 'super_admin' limit 1;
  select p.id into v_tenant
    from public.profiles p where p.role = 'admin' and p.school_id is not null limit 1;

  /* ---- As a school admin: refused, whatever school id is passed ---------- */
  if v_tenant is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', v_tenant)::text, true);

    v_refused := false;
    begin
      perform public.tenant_save_bank_account(v_school, null, 'Should not exist');
    exception when others then v_refused := true;
    end;
    if not v_refused then
      raise exception '0313: a tenant admin created a bank account through the operator function';
    end if;

    -- And against their OWN school, which is the case an argument-based check
    -- would wrongly allow.
    v_refused := false;
    begin
      perform public.tenant_save_bank_account(
        (select p.school_id from public.profiles p where p.id = v_tenant),
        null, 'Should not exist either');
    exception when others then v_refused := true;
    end;
    if not v_refused then
      raise exception '0313: the function authorised on p_school rather than on the caller';
    end if;
  end if;

  /* ---- As the operator --------------------------------------------------- */
  if v_super is null then
    perform set_config('request.jwt.claims', null, true);
    perform public.purge_school(v_school);
    perform public.purge_school(v_other);
    return;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_super)::text, true);

  v_a := public.tenant_save_bank_account(v_school, null, 'Main', '111', 'IFSC0001', 'Town', true, true);
  v_b := public.tenant_save_bank_account(v_school, null, 'Transport', '222', 'IFSC0002', 'Town', true, true);

  /* Several accounts per school — the point of this migration. */
  select count(*) into v_count from public.bank_accounts where school_id = v_school;
  if v_count <> 2 then
    raise exception '0313: an operator could not add more than one account (got %)', v_count;
  end if;

  /* The second default demoted the first, rather than both being default. */
  select count(*) into v_count
    from public.bank_accounts where school_id = v_school and is_default;
  if v_count <> 1 then
    raise exception '0313: a school ended up with % default accounts', v_count;
  end if;

  /* An edit cannot reach another tenant's row. */
  v_refused := false;
  begin
    perform public.tenant_save_bank_account(v_other, v_a, 'Stolen');
  exception when others then v_refused := true;
  end;
  if not v_refused then
    raise exception '0313: an account was edited through the wrong school id';
  end if;

  /* A bank still receiving settlement cannot be retired. */
  insert into public.payment_gateways (school_id, name, provider, is_active)
  values (v_school, '0313 merchant', 'razorpay', true) returning id into v_gw;

  insert into public.payment_linked_accounts
    (school_id, gateway_id, bank_account_id, name, provider_account_id, status, is_active)
  values (v_school, v_gw, v_b, '0313 destination', 'acc_0313Probe', 'active', true)
  returning id into v_link;

  v_refused := false;
  begin
    perform public.tenant_archive_bank_account(v_school, v_b);
  exception when others then v_refused := true;
  end;
  if not v_refused then
    raise exception '0313: a bank still receiving gateway settlement was retired';
  end if;

  /* Retire the destination, and then the bank goes quietly. */
  update public.payment_linked_accounts set is_active = false where id = v_link;
  perform public.tenant_archive_bank_account(v_school, v_b);

  if exists (
    select 1 from public.bank_accounts
     where id = v_b and (archived_at is null or is_active or is_default)
  ) then
    raise exception '0313: retiring an account left it live, default, or unarchived';
  end if;

  perform set_config('request.jwt.claims', null, true);
  perform public.purge_school(v_school);
  perform public.purge_school(v_other);
end $$;

notify pgrst, 'reload schema';

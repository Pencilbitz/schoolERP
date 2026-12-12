/* ==========================================================================
   0268 — Mapping a fee to a BANK ACCOUNT, not only to a merchant account
   ==========================================================================

   ── What was wrong ──────────────────────────────────────────────────────
   0130 built routing for online payment, and it shows in one column:
   `gateway_id` was NOT NULL. So the only question the table could answer was
   "which merchant account takes this money", and a school could not record the
   far more common decision — "Class IX transport money belongs in the transport
   account" — without first configuring a payment gateway it may never use.

   In practice that meant the mapping screen was unusable for every school that
   collects at a counter. With no gateway there was nothing to point a rule at,
   so the button that adds one was disabled and the screen said, truthfully and
   uselessly, that every fee goes to the same account.

   A bank mapping is a bookkeeping decision. It is meaningful with no gateway at
   all, because it is what the counter should deposit into, and it stays
   meaningful when a gateway exists, because it is where that gateway's
   settlement is expected to land. So the gateway becomes optional and the bank
   becomes the point of the row.

   ── What a row must still say ───────────────────────────────────────────
   Something. A rule naming neither a gateway nor a bank decides nothing and
   would resolve to a silent no-op that looks configured — the check constraint
   below refuses it.
   ========================================================================== */

/* -------------------------------------------------------------------------- */
/* 1. The gateway becomes optional                                            */
/* -------------------------------------------------------------------------- */
alter table public.fee_payment_routes
  alter column gateway_id drop not null;

comment on column public.fee_payment_routes.gateway_id is
  'Which merchant account takes this money online. Null since 0268: a route may '
  'name only a bank, which is a decision about where money is deposited and is '
  'meaningful to a school that has no gateway at all. When null, an online '
  'payment falls to the school''s default gateway but is still settled into '
  'this route''s bank.';

comment on column public.fee_payment_routes.bank_account_id is
  'Where this money belongs. Since 0268 this is the point of the row rather '
  'than an override: null means "whatever the gateway settles into", and a '
  'route with no gateway must name one.';

alter table public.fee_payment_routes
  drop constraint if exists fee_payment_routes_decides_something;

alter table public.fee_payment_routes
  add constraint fee_payment_routes_decides_something
  check (gateway_id is not null or bank_account_id is not null);

comment on constraint fee_payment_routes_decides_something on public.fee_payment_routes is
  'A rule naming neither a merchant account nor a bank decides nothing. It would '
  'resolve to a row that changes no outcome while reading as configuration.';


/* -------------------------------------------------------------------------- */
/* 2. One scope, one account — the gaps 0130 left                             */
/*                                                                            */
/* 0130 wrote five partial unique indexes and covered five of the eight shapes */
/* a scope can take. The three it missed are the ones that name an instalment  */
/* without naming all three columns — so a school could, and this is the whole */
/* complaint, map "Tuition · Term 1" to two different accounts and get         */
/* whichever `sort_order` happened to sort first. Every shape is covered now,  */
/* so one combination resolves to exactly one account or the insert is         */
/* refused.                                                                   */
/* -------------------------------------------------------------------------- */
create unique index if not exists idx_fee_route_head_instalment
  on public.fee_payment_routes (school_id, academic_session_id, fee_type_id, installment_id)
  where archived_at is null
    and class_id is null and fee_type_id is not null and installment_id is not null;

create unique index if not exists idx_fee_route_class_instalment
  on public.fee_payment_routes (school_id, academic_session_id, class_id, installment_id)
  where archived_at is null
    and class_id is not null and fee_type_id is null and installment_id is not null;

create unique index if not exists idx_fee_route_instalment_only
  on public.fee_payment_routes (school_id, academic_session_id, installment_id)
  where archived_at is null
    and class_id is null and fee_type_id is null and installment_id is not null;

comment on index public.idx_fee_route_instalment_only is
  'The last of the eight scope shapes. With 0130''s five and 0268''s three, '
  'every combination of set and null scoping columns is unique per session — '
  'so one fee never maps to two accounts.';


/* -------------------------------------------------------------------------- */
/* 3. Resolving, with the gateway optional                                    */
/*                                                                            */
/* The join becomes a LEFT join, and the liveness test moves into the WHERE as */
/* a condition that only bites when a gateway is actually named. A route with  */
/* no gateway is always eligible; a route naming a dead one is still skipped,  */
/* which is 0130's rule and the reason it exists — a school that retires a     */
/* merchant account must not go on sending parents to it.                      */
/*                                                                            */
/* The signature is unchanged, so `gateway_id` in the result may now be null.  */
/* Every caller has to handle that, and src/lib/payments/gateway.ts does: a    */
/* null means "no opinion about the merchant account, but this bank".          */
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
         -- The route's own bank if it names one, else the gateway's. A route
         -- with no gateway and no bank cannot exist — see the check above.
         coalesce(r.bank_account_id, g.bank_account_id),
         r.id
    from public.fee_payment_routes r
    left join public.payment_gateways g on g.id = r.gateway_id
   where r.school_id = p_school_id
     and r.academic_session_id = p_session_id
     and r.archived_at is null
     -- Only bites on a route that names a gateway. A bank-only route is not
     -- disqualified by a merchant account it never mentioned.
     and (r.gateway_id is null or (g.archived_at is null and g.is_active))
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
  'Since 0268 `gateway_id` may be null, meaning the route names only a bank: '
  'the caller uses the school default gateway and settles it into that bank. '
  'Returns no row when nothing matches — the caller falls back to the school''s '
  'default gateway and its own account.';

revoke all on function public.resolve_payment_route(uuid, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.resolve_payment_route(uuid, uuid, uuid, uuid, uuid) to authenticated, service_role;


/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/*                                                                            */
/* Runs against a probe school and rolls itself back. It proves the three      */
/* things this migration claims: a bank-only route resolves, a rule naming     */
/* neither is refused, and one scope cannot be mapped twice.                   */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_bank_a  uuid;
  v_bank_b  uuid;
  v_head    uuid;
  v_inst    uuid;
  v_sched   uuid;
  v_got     record;
  v_refused boolean;
begin
  insert into public.schools (name, code)
  values ('0268 probe', '0268-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date, is_active)
  values (v_school, '0268', current_date, current_date + 300, true)
  returning id into v_session;

  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Main', true, true) returning id into v_bank_a;
  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Transport', false, true) returning id into v_bank_b;

  insert into public.fee_types (school_id, name) values (v_school, 'Transport')
  returning id into v_head;

  insert into public.fee_schedules (school_id, academic_session_id, name)
  values (v_school, v_session, 'Plan') returning id into v_sched;
  insert into public.fee_schedule_installments
    (school_id, schedule_id, seq, name, due_start_date, due_end_date)
  values (v_school, v_sched, 1, 'Term 1', current_date, current_date + 30)
  returning id into v_inst;

  /* A bank-only route — the whole point of this migration. */
  insert into public.fee_payment_routes
    (school_id, academic_session_id, fee_type_id, bank_account_id)
  values (v_school, v_session, v_head, v_bank_b);

  select * into v_got
    from public.resolve_payment_route(v_school, v_session, null, v_head, null);

  if v_got.route_id is null then
    raise exception '0268: a bank-only route did not resolve at all';
  end if;
  if v_got.gateway_id is not null then
    raise exception '0268: a bank-only route invented a gateway';
  end if;
  if v_got.bank_account_id <> v_bank_b then
    raise exception '0268: transport money did not resolve to the transport bank';
  end if;

  /* A rule that decides nothing is refused. */
  v_refused := false;
  begin
    insert into public.fee_payment_routes (school_id, academic_session_id, class_id)
    values (v_school, v_session, null);
  exception when check_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0268: a route naming neither a gateway nor a bank was accepted';
  end if;

  /* One scope, one account: the instalment-only shape 0130 left open. */
  insert into public.fee_payment_routes
    (school_id, academic_session_id, installment_id, bank_account_id)
  values (v_school, v_session, v_inst, v_bank_a);

  v_refused := false;
  begin
    insert into public.fee_payment_routes
      (school_id, academic_session_id, installment_id, bank_account_id)
    values (v_school, v_session, v_inst, v_bank_b);
  exception when unique_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0268: one instalment was mapped to two accounts';
  end if;

  -- A probe school cannot be plain-deleted; purge_school() is what unpicks the
  -- rows every trigger on the way down refuses to release.
  perform public.purge_school(v_school);
end $$;

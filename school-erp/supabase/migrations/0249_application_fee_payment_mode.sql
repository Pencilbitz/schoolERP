-- =============================================================================
-- 0249 — How an application fee may be paid, and the switch that cannot lie
--
-- `application_fees` (0233) says what a fee is called, what it costs and when it
-- falls due. It has never said HOW it may be paid, and the public form has had
-- to guess — which means it has been guessing wrong in one of two directions for
-- every school: offering a "pay now" button to a school that takes cash at the
-- counter, or saying nothing to a school that has a gateway and wanted to be
-- paid before the parent got as far as the gate.
--
-- ── The switch ─────────────────────────────────────────────────────────────
--   offline   the office takes it. The portal says what is due and how to pay.
--   online    the parent pays through the school's gateway.
--   both      either, and the parent chooses.
--
-- ── The rule that makes the switch honest ──────────────────────────────────
-- A school cannot choose `online` or `both` without a live payment gateway.
--
-- Not "should not" — CANNOT, enforced by a trigger, because the failure it
-- prevents is the worst kind this product has: a parent taps Pay, nothing
-- happens or something half-happens, and the school finds out when the family
-- telephones to ask why their money has gone. A setting that promises a
-- capability the tenant has not configured is a promise made to somebody who is
-- not in the room.
--
-- The screen checks the same thing first and explains it, so the ordinary path
-- is a disabled control with a reason next to it rather than a refusal after a
-- save. This is the copy that cannot be bypassed, which is why it is here too.
--
-- ── What this migration deliberately does not do ───────────────────────────
-- It does not make the charge happen. `fee_payment_orders` is keyed on a
-- STUDENT (`student_id not null`, 0056) and an applicant does not have one yet,
-- so raising a real gateway order for an enquiry needs that table to learn about
-- enquiries and the settle path to learn to write an application-fee receipt.
-- That is money code with its own guards and it is its own change.
--
-- So `payment_mode` is the school's DECISION, recorded and enforced, and
-- `portal_journey` publishes it. What the portal does with it today is show the
-- parent the right thing; what it will do tomorrow is send them to a gateway.
-- Recording the decision first is the right order — the alternative is a
-- payment path with no way for a school to say it does not want one.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The column
--
-- Defaults to `offline`, which is what every existing fee is: the schools
-- running this take the application fee at the counter, and a migration must
-- never switch a tenant into accepting money by a route they have not set up.
-- -----------------------------------------------------------------------------
alter table public.application_fees
  add column if not exists payment_mode text not null default 'offline';

alter table public.application_fees
  drop constraint if exists application_fees_payment_mode_check;
alter table public.application_fees
  add constraint application_fees_payment_mode_check
    check (payment_mode in ('offline', 'online', 'both'));

comment on column public.application_fees.payment_mode is
  'How this fee may be paid: offline (the office takes it), online (through the '
  'school''s gateway) or both. Online requires a live payment gateway — see '
  'guard_application_fee_payment_mode (0249).';


-- -----------------------------------------------------------------------------
-- 2. Whether this school can take money online at all
--
-- One function, because three places need the answer and they must not be able
-- to disagree: the trigger below, the settings screen, and the public form.
--
-- "Live" means active and not archived, which is exactly what
-- `fee_payment_routes` and `payment_link` already mean by it (0130/0135). A
-- gateway a school has switched off is a gateway that will refuse the payment,
-- and offering it is the same failure as having none.
-- -----------------------------------------------------------------------------
create or replace function public.school_takes_payments_online(p_school_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.payment_gateways g
     where g.school_id = p_school_id
       and g.is_active
       and g.archived_at is null)
$$;

comment on function public.school_takes_payments_online(uuid) is
  'Whether this school has a live payment gateway. The single answer the fee '
  'guard, the settings screen and the public form all read (0249).';

revoke all on function public.school_takes_payments_online(uuid) from public;
grant execute on function public.school_takes_payments_online(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. The guard
--
-- Fires on the fee, not on the gateway. Deliberate: a school that switches its
-- only gateway off should be told about it when it next touches a fee, rather
-- than having its fees silently rewritten underneath it by a trigger on another
-- table. The public form reads `school_takes_payments_online` live, so an
-- online fee whose gateway has gone away stops offering the button immediately
-- either way — the record is stale, the behaviour is not.
-- -----------------------------------------------------------------------------
create or replace function public.guard_application_fee_payment_mode()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.payment_mode in ('online', 'both')
     and not public.school_takes_payments_online(new.school_id) then
    raise exception
      'Online payment cannot be switched on until a payment gateway is set up and active.'
      using hint = 'Add one under Settings → Payment gateways, then set this fee to online.';
  end if;

  return new;
end $$;

drop trigger if exists trg_application_fee_payment_mode on public.application_fees;
create trigger trg_application_fee_payment_mode
  before insert or update of payment_mode, school_id on public.application_fees
  for each row execute function public.guard_application_fee_payment_mode();


-- -----------------------------------------------------------------------------
-- 4. The public form is told, rather than left to guess
--
-- `portal_journey` (0248) gains three fields. The amount was already summed
-- there; what was missing was any statement of how it may be settled, which is
-- why the fee panel could only ever say "the office takes this".
--
-- `fee_online` is computed from the fee's mode AND the gateway being live, in
-- SQL, so a school whose gateway lapsed cannot show a parent a button that
-- would fail. The mode alone is a stored intention; this is the fact.
-- -----------------------------------------------------------------------------
create or replace function public.portal_journey(
  p_school_id uuid,
  p_phone     text,
  p_reference text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e      record;
  v_needs  boolean;
  v_fee    numeric;
  v_paid   numeric;
  v_docs   jsonb;
  v_mode   text;
  v_online boolean;
begin
  select a.portal_requires_approval into v_needs
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_needs is null then return null; end if;

  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then return null; end if;

  -- Every fee that reaches this child. 0233 made the class list its own table,
  -- and "no rows in the list" means every class in the session.
  select coalesce(sum(f.amount), 0),
         -- The most permissive mode among them, because the panel is one panel.
         -- A school charging an online form fee and an offline prospectus can
         -- take one of them online, and saying "offline" would be wrong about
         -- the half that is not.
         max(case f.payment_mode when 'both' then 3 when 'online' then 2 else 1 end)
    into v_fee, v_mode
    from public.application_fees f
   where f.academic_session_id = v_e.academic_session_id
     and (
       not exists (select 1 from public.application_fee_classes fc
                    where fc.application_fee_id = f.id)
       or exists (select 1 from public.application_fee_classes fc
                    join public.classes c on c.id = fc.class_id
                   where fc.application_fee_id = f.id
                     and c.name = v_e.class_applied)
     );

  v_mode := case v_mode when '3' then 'both' when '2' then 'online' else 'offline' end;

  if coalesce(v_fee, 0) = 0 then v_fee := null; end if;

  -- Stored intention AND live capability. A gateway switched off yesterday must
  -- not leave a parent looking at a button that cannot work.
  v_online := v_mode in ('online', 'both')
              and public.school_takes_payments_online(p_school_id);

  select coalesce(sum(r.amount), 0) into v_paid
    from public.fee_receipts r
   where r.enquiry_id = v_e.id and r.deleted_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          d.id,
           'name',        d.name,
           'is_required', d.is_required,
           'status',      coalesce(ed.status, 'pending'),
           'uploaded',    ed.file_url is not null)
         order by d.sort_order, d.name), '[]'::jsonb)
    into v_docs
    from public.admission_documents d
    left join public.admission_enquiry_documents ed
           on ed.enquiry_id = v_e.id and ed.document_id = d.id
   where d.school_id = p_school_id
     and (d.class_names is null
          or cardinality(d.class_names) = 0
          or v_e.class_applied = any (d.class_names));

  return jsonb_build_object(
    'reference',        v_e.enquiry_no,
    'student_name',     v_e.student_name,
    'class_applied',    v_e.class_applied,
    'stage',            v_e.status,
    'outcome',          v_e.outcome,
    'submitted_on',     v_e.created_at::date,
    'updated_on',       v_e.updated_at::date,
    'requires_approval', v_needs,
    'can_apply',        (not v_needs or v_e.status <> 'enquiry')
                        and v_e.status in ('enquiry', 'application')
                        and v_e.outcome is null,
    'awaiting_approval', v_needs and v_e.status = 'enquiry',
    'fee_amount',       v_fee,
    'fee_paid',         v_paid,
    'fee_due',          greatest(coalesce(v_fee, 0) - coalesce(v_paid, 0), 0),
    -- 0249: what the school decided, and whether it is currently true.
    'fee_mode',         v_mode,
    'fee_online',       v_online,
    'documents',        v_docs);
end $$;


-- =============================================================================
-- 5. Verification — the refusal is the point
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_fee     uuid;
  v_gw      uuid;
  v_leaked  boolean := false;
  v_had_gw  boolean;
begin
  select s.id into v_school
    from public.schools s
    join public.academic_sessions ses on ses.school_id = s.id
   where s.is_active
   limit 1;

  if v_school is null then
    raise notice '0249: no school with a session — verification skipped.';
    return;
  end if;

  select ses.id into v_session
    from public.academic_sessions ses where ses.school_id = v_school
   order by ses.start_date desc nulls last limit 1;

  v_had_gw := public.school_takes_payments_online(v_school);

  -- 5a. Every existing fee is offline, because a migration must not switch a
  --     tenant into taking money by a route it has not set up.
  if exists (select 1 from public.application_fees where payment_mode <> 'offline') then
    raise exception '0249: a pre-existing fee was migrated to something other than offline';
  end if;

  insert into public.application_fees (school_id, academic_session_id, name, amount)
  values (v_school, v_session, 'ZZ 0249 probe fee', 100)
  returning id into v_fee;

  -- 5b. With no live gateway, online is refused. This is the whole migration.
  if not v_had_gw then
    begin
      update public.application_fees set payment_mode = 'online' where id = v_fee;
      v_leaked := true;
    exception
      when others then null;
    end;

    if v_leaked then
      raise exception '0249: online payment was accepted with no live gateway';
    end if;
  end if;

  -- 5c. With one, it is allowed — and taking the gateway away again does not
  --     retrospectively rewrite the fee, but DOES stop the portal offering it.
  insert into public.payment_gateways (school_id, name, provider, is_active)
  values (v_school, 'ZZ 0249 probe gateway', 'razorpay', true)
  returning id into v_gw;

  update public.application_fees set payment_mode = 'both' where id = v_fee;
  if (select payment_mode from public.application_fees where id = v_fee) <> 'both' then
    raise exception '0249: a live gateway did not allow online payment';
  end if;

  update public.payment_gateways set is_active = false where id = v_gw;
  if public.school_takes_payments_online(v_school) and not v_had_gw then
    raise exception '0249: a switched-off gateway still counted as live';
  end if;

  delete from public.application_fees where id = v_fee;
  delete from public.payment_gateways where id = v_gw;

  raise notice '0249: verified — the mode is recorded, and online is refused without a gateway.';
exception
  when others then
    delete from public.application_fees where id = v_fee;
    delete from public.payment_gateways where id = v_gw;
    raise;
end $$;

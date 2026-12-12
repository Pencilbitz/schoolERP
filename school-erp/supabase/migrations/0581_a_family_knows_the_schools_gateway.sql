-- ─────────────────────────────────────────────────────────────────────────────
-- 0581 — a family knows the school's gateway
--
-- Which gateway a school collects through is the school's setting
-- (`payment_gateways`, 0310/0314) — Razorpay today, Atom or Cashfree
-- tomorrow — and the paying app must follow the setting, not hard-code a
-- brand. The table is staff-gated, so the portal gets a definer in the
-- 0580 shape that answers ONLY what a payer may know: the provider, the
-- mode, the display name and the publishable key id. Secrets stay in
-- `secrets`, which this function never touches.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.my_payment_gateway()
returns table(
  provider text,
  mode     text,
  name     text,
  key_id   text
)
language sql
stable security definer
set search_path to ''
as $function$
  select g.provider,
         g.mode,
         g.name,
         g.config->>'key_id'
    from public.payment_gateways g
   where g.school_id = (select public.current_school_id())
     and g.is_active
     and g.archived_at is null
   order by g.sort_order
   limit 1
$function$;

revoke all on function public.my_payment_gateway() from public, anon;
grant execute on function public.my_payment_gateway() to authenticated;

comment on function public.my_payment_gateway() is
  'The active gateway a payer may know: provider, mode, name, publishable key — 0581. Never the secrets.';

-- ── Verification ────────────────────────────────────────────────────────────
do $$
declare
  v_rows int;
begin
  /* No identity, no school — silence, not an error. */
  select count(*) into v_rows from public.my_payment_gateway();
  if v_rows <> 0 then
    raise exception '0581: an anonymous caller read % gateway rows', v_rows;
  end if;

  raise notice '0581 verified: the gateway answers only a signed-in school.';
end $$;

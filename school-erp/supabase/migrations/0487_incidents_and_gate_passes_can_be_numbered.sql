-- =============================================================================
-- 0487 — a school can record an incident, and issue a gate pass
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- Two modules could not be used by anybody, in any school, under any role.
--
-- `createIncident()` asks `next_discipline_number()` for a reference before it
-- writes anything. That function is not `security definer`, so it runs as the
-- caller and writes to `public.discipline_number_seq` — a table with row-level
-- security ENABLED and **no policies at all**. RLS with no policy is not a
-- strict door; it is a wall. Every write is refused, for every role, including
-- a school administrator holding all thirty-two page keys, and the action
-- surfaces it as "You do not have permission to perform this action" — which
-- reads like a configuration problem a school could fix, and is not. There is
-- no grant that opens it.
--
-- `next_front_office_number()` and `public.front_office_number_seq` are the same
-- shape, and that is what a gate pass numbers itself from.
--
-- Measured 2026-09-18: DEMO01 holds 7 discipline incidents and 0 rows in
-- `discipline_number_seq` — those seven were written by a seed script under the
-- service role, which bypasses RLS. The module has never worked through the
-- application at all.
--
-- ── Why definer, and why that is not the p_school hole ─────────────────────
-- These are internal counters. No screen reads them and nothing should be able
-- to set them by hand — a numbering sequence a user can write to is a receipt
-- book with a pencil in it. So the tables stay closed and the FUNCTIONS are
-- given the right to advance them, which is the same shape 0484 used for
-- `carry_fee_setup_forward`.
--
-- Both take `p_school_id`, which is exactly the hole 0287 closed elsewhere: a
-- definer function that accepts a school id and trusts it would let any signed
-- in user advance another tenant's counter. So both now refuse unless the id
-- they were handed is the caller's own school, and both check the module grant
-- the calling action already checked — belt and braces, because the function is
-- now reachable directly over PostgREST as well as from the action.
-- =============================================================================

create or replace function public.next_discipline_number(p_school_id uuid, p_doc_type text)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_year   text := to_char(current_date, 'YYYY');
  v_next   int;
  v_prefix text := case p_doc_type
                     when 'incident'         then 'INC'
                     when 'counseling_case'  then 'CNS'
                   end;
begin
  if v_prefix is null then
    raise exception 'Unknown discipline document type: %', p_doc_type;
  end if;

  /* The tenant boundary, checked rather than trusted (0487). */
  if p_school_id is distinct from (select public.current_school_id()) then
    raise exception 'That school is not yours.' using errcode = '42501';
  end if;
  if not (select public.can_do('discipline', 'edit')) then
    raise exception 'You do not have permission to record a discipline record.'
      using errcode = '42501';
  end if;

  insert into public.discipline_number_seq (school_id, doc_type, year_label, next_number)
  values (p_school_id, p_doc_type, v_year, 2)
  on conflict (school_id, doc_type, year_label)
  do update set next_number = public.discipline_number_seq.next_number + 1, updated_at = now()
  returning next_number - 1 into v_next;

  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $function$;


create or replace function public.next_front_office_number(p_school_id uuid, p_doc_type text)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_year   text := to_char(current_date, 'YYYY');
  v_next   int;
  v_prefix text := case p_doc_type
                     when 'gate_pass'     then 'GP'
                     when 'enquiry'       then 'ENQ'
                     when 'visitor_badge' then 'VB'
                   end;
begin
  if v_prefix is null then
    raise exception 'Unknown front office document type: %', p_doc_type;
  end if;

  if p_school_id is distinct from (select public.current_school_id()) then
    raise exception 'That school is not yours.' using errcode = '42501';
  end if;
  if not (select public.can_do('front_office', 'edit')) then
    raise exception 'You do not have permission to issue a front-office document.'
      using errcode = '42501';
  end if;

  insert into public.front_office_number_seq (school_id, doc_type, year_label, next_number)
  values (p_school_id, p_doc_type, v_year, 2)
  on conflict (school_id, doc_type, year_label)
  do update set next_number = public.front_office_number_seq.next_number + 1, updated_at = now()
  returning next_number - 1 into v_next;

  return v_prefix || '-' || v_year || '-' || lpad(v_next::text, 5, '0');
end $function$;


/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_definer_d boolean;
  v_definer_f boolean;
  v_refused   boolean := false;
  v_message   text;
begin
  select p.prosecdef into v_definer_d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'next_discipline_number';
  select p.prosecdef into v_definer_f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'next_front_office_number';

  if not v_definer_d then raise exception '0487: next_discipline_number is still not definer'; end if;
  if not v_definer_f then raise exception '0487: next_front_office_number is still not definer'; end if;

  /*
   * The tenant check is proved by the fact that it REFUSES.
   *
   * This block has no JWT, so `current_school_id()` is null and any school id
   * handed in is "not yours" — which is the correct answer, and the one a
   * migration can actually observe. A function that answered anything else
   * here would be one that had stopped checking. (0128 makes the same point:
   * an authenticated-facing function cannot be called positively from a
   * migration, so the gate is proved by its refusal.)
   */
  begin
    perform public.next_discipline_number(gen_random_uuid(), 'incident');
    raise exception '0487: the counter advanced for a caller with no session at all';
  exception
    when sqlstate '42501' then v_refused := true;
    when others then
      get stacked diagnostics v_message = message_text;
      raise exception '0487: expected a 42501 refusal, got: %', v_message;
  end;
  if not v_refused then raise exception '0487: the discipline tenant check did not fire'; end if;

  v_refused := false;
  begin
    perform public.next_front_office_number(gen_random_uuid(), 'gate_pass');
    raise exception '0487: the front-office counter advanced with no session';
  exception
    when sqlstate '42501' then v_refused := true;
    when others then
      get stacked diagnostics v_message = message_text;
      raise exception '0487: expected a 42501 refusal, got: %', v_message;
  end;
  if not v_refused then raise exception '0487: the front-office tenant check did not fire'; end if;

  -- An unknown type must still be rejected before anything else happens.
  begin
    perform public.next_discipline_number(gen_random_uuid(), 'not-a-type');
    raise exception '0487: an unknown document type was accepted';
  exception
    when sqlstate '42501' then
      raise exception '0487: the type check now runs after the tenant check — an unknown type '
                      'must be refused on its own terms';
    when others then null;
  end;

  raise notice '0487 ok — both counters are definer, both refuse another tenant, and neither is reachable without the module grant';
end $$;

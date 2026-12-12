-- =============================================================================
-- 0484 — the year rollover stops blaming the data for a missing grant
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `carry_fee_setup_forward()` is what makes a new academic year start with last
-- year's fee setup instead of an empty module. It was NOT `security definer`,
-- so it ran under the caller's own RLS — and its first two statements read
-- `academic_sessions`, whose SELECT policy is gated on `can_access('academics')`.
--
-- An accountant granted the entire Fees module — view, edit, approve, export,
-- print — holds no reason to have `academics`, reads zero rows there, and both
-- lookups come back null. The function then raises:
--
--     One of those academic years does not exist, or is not yours to read.
--
-- which is a sentence about missing or foreign data, for a missing permission.
-- A school reading it goes looking for a deleted year, or suspects the tenant
-- boundary. Measured 2026-09-18: the same call succeeds the moment `academics`
-- is added to the role and nothing else changes.
--
-- ── Why definer is the fix and not the risk ────────────────────────────────
-- The hole 0287 closed was definer functions that TAKE a school id and trust
-- it. This one takes none. It now reads both sessions with RLS bypassed and
-- then refuses unless:
--
--   * the caller has a school in session at all,
--   * the caller holds `fees` edit — checked explicitly, by `can_do`,
--   * and BOTH sessions belong to the caller's own school.
--
-- So a session id from another tenant is refused by an explicit test with its
-- own sentence, where before it was refused by silently reading nothing and
-- then blaming the data. The tenant boundary is enforced more clearly after
-- this change than before it, not less.
--
-- ── What the caller sees now ───────────────────────────────────────────────
--   no grant          → "You do not have permission to carry fee setup forward.
--                        It needs the Fees module with edit."  (42501)
--   another school    → "Those academic years belong to another school."  (42501)
--   a deleted year    → "One of those academic years does not exist."
--
-- Three different problems, three different sentences, none of them pointing at
-- the wrong screen.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.carry_fee_setup_forward(p_from_session uuid, p_to_session uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_from_school   uuid;
  v_to_school     uuid;
  v_caller_school uuid;
  v_counts      jsonb := '{}'::jsonb;
  v_n           integer;
begin
  if p_from_session is null or p_to_session is null then
    raise exception 'Say which year to copy from and which year to copy into.';
  end if;
  if p_from_session = p_to_session then
    raise exception 'A year cannot be carried forward into itself.';
  end if;

  /*
   * ── Authorisation, done here because the function is now SECURITY DEFINER ──
   *
   * It used to run as the caller, which sounds safer and behaved worse. Its
   * first two statements read `academic_sessions`, whose SELECT policy is gated
   * on `can_access('academics')` — a key the Fees module has no reason to hold.
   * So an accountant granted the whole of Fees read NOTHING here, both lookups
   * came back null, and the function raised "One of those academic years does
   * not exist, or is not yours to read": a sentence about missing data, for a
   * missing grant, pointing the school at the wrong screen entirely.
   *
   * Definer plus an explicit check is the pattern 0287 established for the fee
   * RPCs, and the hole it exists to close is the `p_school` one — a definer
   * function that takes a school id and trusts it. This one takes no school id:
   * it reads both sessions with RLS bypassed and then refuses unless BOTH
   * belong to the caller's own school, so a session id from another tenant is
   * rejected by the same test that used to return an empty row.
   */
  v_caller_school := (select public.current_school_id());
  if v_caller_school is null then
    raise exception 'There is no school in this session.' using errcode = '42501';
  end if;

  if not (select public.can_do('fees', 'edit')) then
    raise exception 'You do not have permission to carry fee setup forward. It needs the Fees module with edit.'
      using errcode = '42501';
  end if;

  select school_id into v_from_school from public.academic_sessions where id = p_from_session;
  select school_id into v_to_school   from public.academic_sessions where id = p_to_session;

  if v_from_school is null or v_to_school is null then
    raise exception 'One of those academic years does not exist.';
  end if;
  if v_from_school <> v_to_school then
    raise exception 'Those two academic years belong to different schools.';
  end if;
  if v_from_school <> v_caller_school then
    -- The definer bypass stops at the tenant boundary, and says so plainly
    -- rather than pretending the row was never there.
    raise exception 'Those academic years belong to another school.' using errcode = '42501';
  end if;

  /* Ledgers first: a head names one, so the chart has to exist in the target
     year before the heads that point at it are written. */
  insert into public.fee_ledgers (
    school_id, name, code, ledger_group, description, is_active, sort_order,
    academic_session_id, carried_from_id
  )
  select l.school_id, l.name, l.code, l.ledger_group, l.description, l.is_active,
         l.sort_order, p_to_session, l.id
    from public.fee_ledgers l
   where l.academic_session_id = p_from_session
     and l.archived_at is null
     and not exists (
       select 1 from public.fee_ledgers d
        where d.academic_session_id = p_to_session and d.carried_from_id = l.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('ledgers', v_n);

  /* Heads, with `ledger_id` translated to the target year's own chart. */
  insert into public.fee_types (
    school_id, name, code, description, is_recurring, is_active, sort_order,
    label, colour, nature, show_in_parent_portal, payable_online,
    is_refundable_deposit, ledger_id, applies_to_gender, effective_from,
    effective_to, tax_mode, tax_percent, max_amount,
    academic_session_id, carried_from_id
  )
  select t.school_id, t.name, t.code, t.description, t.is_recurring, t.is_active,
         t.sort_order, t.label, t.colour, t.nature, t.show_in_parent_portal,
         t.payable_online, t.is_refundable_deposit,
         (select d.id from public.fee_ledgers d
           where d.academic_session_id = p_to_session
             and (d.carried_from_id = t.ledger_id
                  or d.name = (select l.name from public.fee_ledgers l where l.id = t.ledger_id))
           limit 1),
         t.applies_to_gender, t.effective_from, t.effective_to, t.tax_mode,
         t.tax_percent, t.max_amount, p_to_session, t.id
    from public.fee_types t
   where t.academic_session_id = p_from_session
     and t.archived_at is null
     and not exists (
       select 1 from public.fee_types d
        where d.academic_session_id = p_to_session and d.carried_from_id = t.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('heads', v_n);

  insert into public.student_fee_categories (
    school_id, name, description, code, colour, is_rte,
    academic_session_id, carried_from_id
  )
  select c.school_id, c.name, c.description, c.code, c.colour, c.is_rte,
         p_to_session, c.id
    from public.student_fee_categories c
   where c.academic_session_id = p_from_session
     and c.archived_at is null
     and not exists (
       select 1 from public.student_fee_categories d
        where d.academic_session_id = p_to_session and d.carried_from_id = c.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('categories', v_n);

  /*
   * `fee_type_categories` says which heads a category is billed. It is filed
   * under the school rather than a year, so it is not copied — it is RESTATED
   * against the target year's own heads and categories, walking both lineages.
   */
  insert into public.fee_type_categories (school_id, fee_type_id, category_id)
  select tc.school_id, nt.id, nc.id
    from public.fee_type_categories tc
    join public.fee_types nt
      on nt.academic_session_id = p_to_session and nt.carried_from_id = tc.fee_type_id
    join public.student_fee_categories nc
      on nc.academic_session_id = p_to_session and nc.carried_from_id = tc.category_id
   where not exists (
     select 1 from public.fee_type_categories d
      where d.fee_type_id = nt.id and d.category_id = nc.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('type_categories', v_n);

  /* Adhoc concessions are one child's arrangement, not the school's policy —
     they are not setup and are deliberately left behind. */
  insert into public.fee_concessions (
    school_id, name, concession_type, value, description, is_active, kind,
    applies_to, code, academic_session_id, carried_from_id
  )
  select x.school_id, x.name, x.concession_type, x.value, x.description,
         x.is_active, x.kind, x.applies_to, x.code, p_to_session, x.id
    from public.fee_concessions x
   where x.academic_session_id = p_from_session
     and x.archived_at is null
     and not x.is_adhoc
     and not exists (
       select 1 from public.fee_concessions d
        where d.academic_session_id = p_to_session and d.carried_from_id = x.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('concessions', v_n);

  insert into public.fee_fines (
    school_id, name, fine_type, value, grace_days, is_active, max_amount,
    effective_from, mapping_mode, fine_kind, slab_mode,
    academic_session_id, carried_from_id
  )
  select f.school_id, f.name, f.fine_type, f.value, f.grace_days, f.is_active,
         f.max_amount, f.effective_from, f.mapping_mode, f.fine_kind, f.slab_mode,
         p_to_session, f.id
    from public.fee_fines f
   where f.academic_session_id = p_from_session
     and f.archived_at is null
     and not exists (
       select 1 from public.fee_fines d
        where d.academic_session_id = p_to_session and d.carried_from_id = f.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fines', v_n);

  /* A fine's slabs are the fine — a late fee with no slabs charges nothing. */
  insert into public.fee_fine_slabs (school_id, fine_id, from_day, to_day, slab_type, value)
  select s.school_id, nf.id, s.from_day, s.to_day, s.slab_type, s.value
    from public.fee_fine_slabs s
    join public.fee_fines nf
      on nf.academic_session_id = p_to_session and nf.carried_from_id = s.fine_id
   where not exists (
     select 1 from public.fee_fine_slabs d
      where d.fine_id = nf.id and d.from_day = s.from_day);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fine_slabs', v_n);

  insert into public.fee_fine_heads (school_id, fine_id, fee_type_id)
  select h.school_id, nf.id, nt.id
    from public.fee_fine_heads h
    join public.fee_fines nf
      on nf.academic_session_id = p_to_session and nf.carried_from_id = h.fine_id
    join public.fee_types nt
      on nt.academic_session_id = p_to_session and nt.carried_from_id = h.fee_type_id
   where not exists (
     select 1 from public.fee_fine_heads d
      where d.fine_id = nf.id and d.fee_type_id = nt.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('fine_heads', v_n);

  /* Numbering: the series carries forward, but its counter does NOT. A new
     year starts at 1 — that is the whole reason a school wants the series
     filed under a year. `next_number` is reset rather than copied. */
  insert into public.fee_number_sequences (
    school_id, name, prefix, next_number, padding, is_default,
    academic_session_id, carried_from_id
  )
  select n.school_id, n.name, n.prefix, 1, n.padding, n.is_default,
         p_to_session, n.id
    from public.fee_number_sequences n
   where n.academic_session_id = p_from_session
     and n.archived_at is null
     and not exists (
       select 1 from public.fee_number_sequences d
        where d.academic_session_id = p_to_session and d.carried_from_id = n.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('sequences', v_n);

  /* Settings carry verbatim: tax treatment and the module's options are how
     the school works, not what it charged. */
  insert into public.fee_settings (school_id, tax, numbering, options, academic_session_id)
  select s.school_id, s.tax, s.numbering, s.options, p_to_session
    from public.fee_settings s
   where s.academic_session_id = p_from_session
     and not exists (
       select 1 from public.fee_settings d
        where d.school_id = s.school_id and d.academic_session_id = p_to_session);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('settings', v_n);

  return v_counts;
end;
$function$;

/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_definer boolean;
  v_path    text;
  v_refused boolean := false;
  v_message text;
begin
  select p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '')
    into v_definer, v_path
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'carry_fee_setup_forward';

  if not v_definer then
    raise exception '0484: carry_fee_setup_forward is still not security definer';
  end if;
  if v_path not like '%search_path=%' then
    raise exception '0484: a definer function without a pinned search_path is a hole, not a fix';
  end if;

  /*
   * The gate is proved by the fact that it REFUSES.
   *
   * This block has no JWT, so `can_do('fees','edit')` is false for it exactly
   * as it is for an unauthorised caller — which is the only way a migration can
   * exercise an authenticated-facing function at all (see 0128's note on the
   * same problem). A function that answered anything other than 42501 here
   * would be one that had stopped checking.
   */
  begin
    perform public.carry_fee_setup_forward(gen_random_uuid(), gen_random_uuid());
    raise exception '0484: the function ran for a caller with no session at all';
  exception
    when sqlstate '42501' then
      v_refused := true;
    when others then
      get stacked diagnostics v_message = message_text;
      raise exception '0484: expected a 42501 refusal, got: %', v_message;
  end;

  if not v_refused then
    raise exception '0484: the permission gate did not fire';
  end if;

  /*
   * And the sentence that sent schools to the wrong screen is gone.
   *
   * Matched on the RAISE, not on the words. `prosrc` includes the comments, and
   * the block above quotes the old message while explaining why it went — so a
   * bare substring test reports the explanation as the bug. It did, on the first
   * run of this migration.
   */
  select p.prosrc into v_message
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'carry_fee_setup_forward';

  if v_message like '%raise exception ''One of those academic years does not exist, or is not yours to read.''%' then
    raise exception '0484: the misleading refusal is still raised';
  end if;
  if v_message not like '%can_do(''fees'', ''edit'')%' then
    raise exception '0484: the explicit permission check is missing';
  end if;
  if v_message not like '%belong to another school.%' then
    raise exception '0484: nothing names the tenant boundary';
  end if;

  raise notice '0484 ok — the rollover checks the grant, names the tenant boundary, and no longer blames the data';
end $$;

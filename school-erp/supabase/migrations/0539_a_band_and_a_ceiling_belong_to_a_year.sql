-- =============================================================================
-- 0539 — A BAND AND A CEILING BELONG TO A YEAR.
--
-- The Approvals tab of Settings → Fee Collection is one screen made of two
-- kinds of row that disagreed about what they belong to.
--
-- The seven switches — does a concession need approval, does a write-off, does
-- cancelling a receipt wait — live in `fee_settings.options`, which 0405 filed
-- under an academic year. The amount bands beneath them (`fee_approval_bands`)
-- and the named ceilings beside them (`fee_discount_limits`) were filed under
-- the school alone. Switch the year picker and half that tab changed while the
-- other half did not.
--
-- This moves the bands and the ceilings into the year, which is the direction
-- asked for on 2026-09-28.
--
-- ---------------------------------------------------------------------------
-- Why `fee_approval_steps` is NOT touched
--
-- It looks like a third table of the same kind and it is not one. A step is a
-- signature on ONE request — `request_id`, `status`, `decided_by`, `decided_at`
-- — so it is a record of something that happened, not a rule about what should.
-- It already belongs to a year, transitively and correctly: the year of the
-- refund or write-off it signs. Stamping it again would give a decision two
-- years and let them drift.
--
-- ---------------------------------------------------------------------------
-- Why `carry_fee_setup_forward` is extended in the same migration
--
-- Because without it this change is a trap, and a quiet one. A year-scoped band
-- means a new year opens with NO bands, and the settings that reference them
-- carry on as though they were there: the switch still says a refund needs
-- approving, `bandedApprovalFrom` finds no band to match the amount, and the
-- request routes to nobody. A queue with no approver at the end of it looks
-- exactly like a working queue until the first family asks about their refund.
--
-- The same is true of a ceiling, but it fails the other way and is worse for
-- it: a counter clerk whose ₹1,000 limit did not carry forward has no limit at
-- all in the new year. "No row" has to mean "unlimited" — it is what it has
-- meant since 0336 and what every screen reads it as — so the only defence is
-- that the rows actually arrive. They are carried here, with the membership.
--
-- ---------------------------------------------------------------------------
-- Nullable, `nulls not distinct`, and a backfill to the active year: all three
-- are 0405's, for 0405's reasons. A school with no academic session keeps its
-- rows under a null year rather than losing them, and the first rollover into a
-- real year adopts them.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The columns                                                             */
/* -------------------------------------------------------------------------- */

alter table public.fee_approval_bands
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_approval_bands(id) on delete set null;

alter table public.fee_discount_limits
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade,
  add column if not exists carried_from_id uuid
    references public.fee_discount_limits(id) on delete set null;

/*
 * The membership carries the year too, though it could be reached through its
 * limit in one join.
 *
 * Not for reading — for the unique index. "A person is on one limit at a time"
 * is enforced by a unique index on (school_id, profile_id), and that rule has
 * to become per-year or a school that carries its groups forward cannot have
 * the same clerk on Counter staff in both years. An index cannot join, so the
 * year has to be on the row.
 *
 * No `carried_from_id`: a membership is not a thing with a history, it is an
 * edge between two rows that each have one.
 */
alter table public.fee_discount_limit_members
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade;


/* -------------------------------------------------------------------------- */
/* 2. Backfill — existing rows belong to the year the school is running        */
/* -------------------------------------------------------------------------- */

create temporary table _band_year_pick on commit drop as
select s.id as school_id,
       (select a.id
          from public.academic_sessions a
         where a.school_id = s.id
         order by a.is_active desc, a.start_date desc nulls last
         limit 1) as session_id
  from public.schools s;

update public.fee_approval_bands b
   set academic_session_id = p.session_id
  from _band_year_pick p
 where p.school_id = b.school_id
   and b.academic_session_id is null and p.session_id is not null;

update public.fee_discount_limits l
   set academic_session_id = p.session_id
  from _band_year_pick p
 where p.school_id = l.school_id
   and l.academic_session_id is null and p.session_id is not null;

/* Membership follows its limit rather than the pick, so the two can never
   disagree even if a school's active year changed between them. */
update public.fee_discount_limit_members m
   set academic_session_id = l.academic_session_id
  from public.fee_discount_limits l
 where l.id = m.limit_id
   and m.academic_session_id is null;


/* -------------------------------------------------------------------------- */
/* 3. The uniqueness rules, restated per year                                 */
/*                                                                            */
/* Every one of these was `(school_id, …)` and is now wrong in the same way:   */
/* after a rollover two years are ALLOWED to have a band stopping at ₹5,000,   */
/* a group called "Counter staff", and the same clerk on it.                   */
/* -------------------------------------------------------------------------- */

drop index if exists public.idx_fee_band_ceiling;
create unique index if not exists idx_fee_band_ceiling
  on public.fee_approval_bands (school_id, academic_session_id, action_key, upper_amount)
  nulls not distinct where upper_amount is not null;

drop index if exists public.idx_fee_band_open_top;
create unique index if not exists idx_fee_band_open_top
  on public.fee_approval_bands (school_id, academic_session_id, action_key)
  nulls not distinct where upper_amount is null;

drop index if exists public.fee_discount_limits_name_idx;
create unique index if not exists fee_discount_limits_name_idx
  on public.fee_discount_limits (school_id, academic_session_id, lower(name))
  nulls not distinct;

drop index if exists public.fee_discount_limit_members_person_idx;
create unique index if not exists fee_discount_limit_members_person_idx
  on public.fee_discount_limit_members (school_id, academic_session_id, profile_id)
  nulls not distinct;

/* The year filter is now on the read path of both screens that show these. */
create index if not exists idx_fee_approval_bands_year
  on public.fee_approval_bands (school_id, academic_session_id);
create index if not exists idx_fee_discount_limits_year
  on public.fee_discount_limits (school_id, academic_session_id);


/* -------------------------------------------------------------------------- */
/* 4. The ceiling lookup gains a year                                         */
/*                                                                            */
/* Replaced rather than overloaded. Two functions of the same name differing   */
/* only in arity is a shape PostgREST resolves by guessing at the argument     */
/* names it was sent, and a caller that omits one silently reaches the old     */
/* body — which here would mean reading a ceiling from whichever year happened  */
/* to sort first.                                                              */
/*                                                                            */
/* The school guard added by 0538 is kept, unchanged and for its own reasons.  */
/* -------------------------------------------------------------------------- */

drop function if exists public.fee_discount_ceiling(uuid);

create or replace function public.fee_discount_ceiling(p_profile uuid, p_session uuid)
returns table (limit_name text, max_amount numeric, max_percent numeric)
language sql
stable
security definer
set search_path to ''
as $function$
  select l.name, l.max_amount, l.max_percent
    from public.fee_discount_limit_members m
    join public.fee_discount_limits l on l.id = m.limit_id
   where m.profile_id = p_profile
     and l.is_active
     and l.academic_session_id is not distinct from p_session
     and (
       -- Not a signed-in tenant user: no school of their own to compare
       -- against. See `assert_tenant` in 0287, and 0538 for this clause.
       coalesce((select auth.role()), '') <> 'authenticated'
       or l.school_id = (select public.current_school_id())
     )
   limit 1
$function$;

comment on function public.fee_discount_ceiling(uuid, uuid) is
  'The ceiling on what one person may give away, in one academic year. '
  'SECURITY DEFINER: answers only for a group in the caller''s own school '
  '(0538) and only for the year asked about (0539). `is not distinct from` '
  'rather than `=` so a school with no academic year still resolves its own '
  'unfiled groups. See 0287.';

revoke all on function public.fee_discount_ceiling(uuid, uuid) from public, anon;
grant execute on function public.fee_discount_ceiling(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 5. Rollover carries them                                                   */
/*                                                                            */
/* Appended to 0405's function, in its own idiom: idempotent by lineage, so a  */
/* second run in April tops up rather than duplicating. Everything above the   */
/* two new blocks is 0405's, unaltered.                                        */
/* -------------------------------------------------------------------------- */

create or replace function public.carry_fee_approvals_forward(
  p_from_session uuid,
  p_to_session   uuid
)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_counts jsonb := '{}'::jsonb;
  v_n      integer;
begin
  /*
   * No authorisation of its own. It is called from inside
   * `carry_fee_setup_forward`, which has already established that both years
   * exist, belong to one school, and belong to the CALLER'S school, and that
   * the caller holds fees-edit. Repeating those four checks here would be a
   * second place for them to drift apart; this function is not granted to
   * anybody, so there is no other way in.
   */

  /* Bands. `approver_ids` are profiles, which are not year-scoped, so the
     people named carry across unchanged — a school that has since replaced a
     signatory edits the new year's band, which is the point of it being a
     separate row. */
  insert into public.fee_approval_bands (
    school_id, action_key, upper_amount, approver_ids,
    academic_session_id, carried_from_id
  )
  select b.school_id, b.action_key, b.upper_amount, b.approver_ids,
         p_to_session, b.id
    from public.fee_approval_bands b
   where b.academic_session_id = p_from_session
     and not exists (
       select 1 from public.fee_approval_bands d
        where d.academic_session_id = p_to_session and d.carried_from_id = b.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('approval_bands', v_n);

  /* Ceilings, including the inactive ones: `is_active` is a school's own
     switch and turning a group off is not the same as retiring it. */
  insert into public.fee_discount_limits (
    school_id, name, max_amount, max_percent, is_active,
    academic_session_id, carried_from_id
  )
  select l.school_id, l.name, l.max_amount, l.max_percent, l.is_active,
         p_to_session, l.id
    from public.fee_discount_limits l
   where l.academic_session_id = p_from_session
     and not exists (
       select 1 from public.fee_discount_limits d
        where d.academic_session_id = p_to_session and d.carried_from_id = l.id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('discount_limits', v_n);

  /* And who is on each, restated against the target year's own groups. A
     person who has since left is dropped by the join on `profiles`: carrying
     a ceiling for somebody who no longer works there would put a name on a
     control nobody can exercise. */
  insert into public.fee_discount_limit_members (
    school_id, limit_id, profile_id, academic_session_id
  )
  select m.school_id, nl.id, m.profile_id, p_to_session
    from public.fee_discount_limit_members m
    join public.fee_discount_limits nl
      on nl.academic_session_id = p_to_session and nl.carried_from_id = m.limit_id
    join public.profiles pr
      on pr.id = m.profile_id and pr.is_active
   where not exists (
     select 1 from public.fee_discount_limit_members d
      where d.academic_session_id = p_to_session and d.profile_id = m.profile_id);
  get diagnostics v_n = row_count;
  v_counts := v_counts || jsonb_build_object('discount_limit_members', v_n);

  return v_counts;
end;
$function$;

revoke all on function public.carry_fee_approvals_forward(uuid, uuid) from public, anon, authenticated;

comment on function public.carry_fee_approvals_forward(uuid, uuid) is
  'The approvals half of a fee-setup rollover — bands, ceilings and who is on '
  'them. Called only by `carry_fee_setup_forward`, which does the '
  'authorisation for both. Not granted to anybody. See 0539.';


/* -------------------------------------------------------------------------- */
/* 6. …and `carry_fee_setup_forward` calls it                                 */
/*                                                                            */
/* Reproduced in full because `create or replace function` has no way to add  */
/* one statement to a body. Everything here is 0405's, taken from the         */
/* deployed definition so the untouched parts are byte-identical; the only    */
/* change is the two lines above `return v_counts`.                           */
/* -------------------------------------------------------------------------- */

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

  /* The approvals half — bands, ceilings and who is on them (0539). Last,
     because it depends on nothing above it and nothing above it on it. */
  v_counts := v_counts || public.carry_fee_approvals_forward(p_from_session, p_to_session);

  return v_counts;
end;
$function$;

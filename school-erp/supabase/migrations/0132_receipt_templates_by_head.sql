-- =============================================================================
-- 0132 — A RECEIPT BOOK PER FEE HEAD, AND THE GALLERY VISIBLE TO THE PERSON
--        WHO DESIGNS IT.
--
-- Two things, in one migration because the second makes the first reachable.
--
-- ══ PART ONE: the policies reverted ═══════════════════════════════════════
--
-- 0058 taught `document_templates` and its child tables that a receipt is
-- reachable by `fees` as well as by `admission_forms`, because the bursar who
-- designs a fee receipt does not hold the admission grant. 0061 widened that to
-- the two fee certificates and put the list in one function, `is_fee_document`,
-- so a thirteenth kind would not have to find twelve copies of the condition.
--
-- 0058 also wrote down, in capitals, what would undo it:
--
--     "Calling `apply_tenant_rls` on any of these three tables again will
--      silently revert this migration and empty the receipt gallery for
--      fees-only staff."
--
-- That is what happened. All twelve policies on the three tables have been
-- regenerated and not one of them mentions `is_fee_document` any more. Verified
-- against the live database, not inferred: a receipt template inserted into the
-- demo school is visible to `admin@demo.school` and INVISIBLE to
-- `accounts@demo.school`, whose role grants `fees` and no `admission_forms` at
-- all.
--
-- The symptom is the one 0058 described. Not a read-only gallery — an EMPTY
-- one. The bursar sees "No fee receipt templates" for a school that has
-- several, the Add Template wizard writes a row its author cannot then see, and
-- every save is refused by the database rather than by anything that could
-- explain itself. Invisible to an administrator, who holds every page. Total
-- for everybody else.
--
-- This restores them, and `scripts/ci/receipt-numbering.mjs` now signs in as a
-- fees-only user and asserts it, so the next regeneration fails CI instead of
-- being discovered by a bursar.
--
-- ══ PART TWO: which receipt book a head is issued from ════════════════════
--
-- A receipt template already resolves by CLASS (0059) and carries its own
-- numbering series, which is what lets a junior and a senior wing reconcile
-- separately. The axis schools ask for next is the fee head: transport money is
-- taken at a different desk, on different paper, in a TPT series, and the
-- office wants it out of the main receipt book entirely.
--
-- `document_template_heads` is that mapping, on exactly the same terms as
-- `document_template_classes`.
--
-- ── The problem this has to solve first: WHEN is the head known ────────────
-- The number is stamped by `assign_receipt_no`, a BEFORE INSERT trigger on
-- `fee_receipts`. What a receipt settles lives in `fee_receipt_allocations`,
-- which reference the receipt and are therefore written AFTER it. At the moment
-- the number is allocated, the allocations do not exist. A resolver that tried
-- to read them would find none and silently number every receipt from the
-- default series.
--
-- So the head has to be on the receipt row itself. `primary_fee_type_id` is set
-- by the application from the allocations it is about to write, and it is
-- deliberately NULL when they span more than one head — see below.
--
-- ── Why a mixed receipt has no head, rather than its largest one ───────────
-- A parent paying tuition and transport in one go produces one receipt against
-- two heads. Picking the bigger of the two would put a transport-heavy payment
-- in the transport book and a tuition-heavy one in the main book, on a rule
-- nobody could predict from the counter and nobody could explain from the
-- register afterwards. Null means "no single head", the head-mapped templates
-- are skipped, and it falls to the class or school-wide book — which is the
-- honest place for a receipt that is not wholly one thing.
--
-- ── Why there is no mapping by instalment ──────────────────────────────────
-- Considered and rejected, unlike the payment routing in 0130 where it is
-- offered. A payment ORDER settles one line and can sensibly be routed by it. A
-- RECEIPT routinely settles several instalments of the same head at once —
-- that is the ordinary case, a family clearing two terms — so an
-- instalment-scoped receipt book would be null for most receipts and would
-- resolve unpredictably for the rest. The two features differ here because the
-- things being scoped differ, not because one is less finished.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The fee-aware policies, restored                                        */
/*                                                                            */
/* Written as a loop over the three tables and four commands rather than       */
/* twelve near-identical statements, because twelve copies is how 0058's       */
/* version drifted from 0061's in the first place. `is_fee_document` remains   */
/* the single copy of WHICH kinds the fee module owns.                        */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_kind_expr text;
  v_table     text;
  v_cmd       text;
  v_name      text;
  v_read      text;
  v_write     text;
  v_expr      text;
begin
  foreach v_table in array array[
    'document_templates', 'document_template_classes', 'document_template_versions'
  ] loop
    -- The parent names its own `kind`; the children have to look theirs up.
    v_kind_expr := case
      when v_table = 'document_templates' then 'kind'
      else 'public.document_template_kind(template_id)'
    end;

    v_read := format(
      'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_forms'', false))
         or (public.is_fee_document(%s) and (select public.can_access(''fees'', false)))
       )', v_kind_expr);

    v_write := format(
      'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_forms'', true))
         or (public.is_fee_document(%s) and (select public.can_access(''fees'', true)))
       )', v_kind_expr);

    foreach v_cmd in array array['select', 'insert', 'update', 'delete'] loop
      v_name := v_table || '_' || v_cmd;
      -- Read is the only one that asks for view rather than edit.
      v_expr := case when v_cmd = 'select' then v_read else v_write end;

      execute format('drop policy if exists %I on public.%I', v_name, v_table);
      -- An earlier draft of this migration built the CREATE name as
      -- `%I_select` while already passing the suffixed name, producing
      -- `document_templates_select_select`. Harmless to behaviour — a policy's
      -- name decides nothing — but it made the migration fail on a second run,
      -- so the doubled form is dropped too.
      execute format('drop policy if exists %I on public.%I', v_name || '_' || v_cmd, v_table);

      -- USING decides which rows may be reached; WITH CHECK what they may
      -- become. Both name the kind on write, so `fees` alone cannot relabel an
      -- admission form as a receipt to reach it, nor the reverse.
      if v_cmd = 'select' then
        execute format('create policy %I on public.%I for select to authenticated using (%s)',
                       v_name, v_table, v_expr);
      elsif v_cmd = 'insert' then
        execute format('create policy %I on public.%I for insert to authenticated with check (%s)',
                       v_name, v_table, v_expr);
      elsif v_cmd = 'update' then
        execute format('create policy %I on public.%I for update to authenticated using (%s) with check (%s)',
                       v_name, v_table, v_expr, v_expr);
      else
        execute format('create policy %I on public.%I for delete to authenticated using (%s)',
                       v_name, v_table, v_expr);
      end if;
    end loop;
  end loop;
end $$;


/* -------------------------------------------------------------------------- */
/* 2. Which heads a receipt design serves                                     */
/* -------------------------------------------------------------------------- */

create table if not exists public.document_template_heads (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references public.document_templates(id) on delete cascade,
  fee_type_id uuid not null references public.fee_types(id) on delete cascade,
  created_at  timestamptz not null default now(),

  unique (template_id, fee_type_id)
);

comment on table public.document_template_heads is
  'Which fee heads a receipt design is issued for. No rows means the design '
  'serves every head — the same "unmapped is universal" rule '
  'document_template_classes uses for classes.';

create index if not exists idx_template_heads_template
  on public.document_template_heads (template_id);

create index if not exists idx_template_heads_head
  on public.document_template_heads (fee_type_id);

-- Same fee-aware policies as its sibling. Written out rather than looped
-- because this table is new and the loop above reads the three that existed.
do $$
declare
  v_read text := 'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_forms'', false))
         or (public.is_fee_document(public.document_template_kind(template_id))
             and (select public.can_access(''fees'', false)))
       )';
  v_write text := 'school_id = (select public.current_school_id())
       and (
         (select public.can_access(''admission_forms'', true))
         or (public.is_fee_document(public.document_template_kind(template_id))
             and (select public.can_access(''fees'', true)))
       )';
begin
  execute 'alter table public.document_template_heads enable row level security';

  execute 'drop policy if exists document_template_heads_select on public.document_template_heads';
  execute 'drop policy if exists document_template_heads_insert on public.document_template_heads';
  execute 'drop policy if exists document_template_heads_update on public.document_template_heads';
  execute 'drop policy if exists document_template_heads_delete on public.document_template_heads';

  execute format('create policy document_template_heads_select on public.document_template_heads for select to authenticated using (%s)', v_read);
  execute format('create policy document_template_heads_insert on public.document_template_heads for insert to authenticated with check (%s)', v_write);
  execute format('create policy document_template_heads_update on public.document_template_heads for update to authenticated using (%s) with check (%s)', v_write, v_write);
  execute format('create policy document_template_heads_delete on public.document_template_heads for delete to authenticated using (%s)', v_write);
end $$;

insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('document_template_heads', 'fees',
   'Which fee heads a receipt design is issued for. Hand-written policies — do NOT call apply_tenant_rls on this table.', true)
on conflict (table_name) do nothing;


/* -------------------------------------------------------------------------- */
/* 3. The head a receipt is for                                               */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists primary_fee_type_id uuid references public.fee_types(id);

comment on column public.fee_receipts.primary_fee_type_id is
  'The single head this receipt settles, or NULL when it settles more than one '
  '(or none). Written by the application at insert, because the numbering '
  'trigger fires BEFORE fee_receipt_allocations exist and so cannot work it '
  'out. Null deliberately falls to the class or school-wide receipt book.';

create index if not exists idx_receipts_primary_head
  on public.fee_receipts (school_id, primary_fee_type_id)
  where primary_fee_type_id is not null;


/* -------------------------------------------------------------------------- */
/* 4. Resolution, now counting specificity                                    */
/*                                                                            */
/* 0059 ranked 0/1/2 over one axis. Two axes need a rule saying which of       */
/* "mapped to this class" and "mapped to this head" wins:                     */
/*                                                                            */
/*   class + head  (3)  beats  head only (2)  beats  class only (1)  beats    */
/*   neither (0)                                                              */
/*                                                                            */
/* ── Why the head outranks the class, rather than tying with it ────────────  */
/* An earlier draft of this scored both axes at one and let the tie fall to    */
/* the name, matching `resolve_payment_route` in 0130. G12 caught what that    */
/* means in practice, and it is wrong for receipts.                           */
/*                                                                            */
/* Take the ordinary setup: a "Main receipt" mapped to Classes I–V, and a      */
/* "Bus book" mapped to the Transport head. A Class III transport payment ties */
/* at one apiece and is decided by which design happens to sort first — so     */
/* the school's transport receipts come out of the main book roughly half the  */
/* time, depending on what somebody called it.                                 */
/*                                                                            */
/* The two mappings are not equivalent statements. A class mapping separates   */
/* WINGS — a junior office and a senior office reconciling apart. A head       */
/* mapping separates KINDS OF MONEY, which is what a receipt book fundamentally*/
/* is: a school that creates a Bus book has said transport money leaves the    */
/* main series, and it means that in Class III as much as anywhere. So the     */
/* head is the stronger claim and wins, and a school wanting the class to win  */
/* for one head maps both axes on that design, which scores 3.                 */
/*                                                                            */
/* `resolve_payment_route` still counts its axes evenly, and that stays right  */
/* there: its three axes are alternative ways of naming a BANK, none of which  */
/* is inherently a stronger claim than another.                               */
/*                                                                            */
/* Old behaviour is preserved exactly when no head mapping exists: a design    */
/* mapped to this class scores 1, one mapped to nothing scores 0, one mapped   */
/* only to other classes is excluded. G12's original assertions all hold.     */
/* -------------------------------------------------------------------------- */

-- Dropped rather than replaced: adding a defaulted third argument to an
-- existing two-argument function would make `receipt_template_for(a, b)`
-- ambiguous between the two, and Postgres refuses the call rather than picking.
drop function if exists public.next_fee_receipt_no(uuid, uuid);
drop function if exists public.receipt_template_for(uuid, uuid);

create or replace function public.receipt_template_for(
  p_school_id uuid,
  p_class_id  uuid,
  p_fee_type  uuid default null
)
returns uuid language sql stable security definer set search_path = '' as $$
  select ranked.id
    from (
      select t.id,
             t.name,
             -- The head is weighted above the class deliberately; see the
             -- block comment above for why they are not equivalent claims.
             (case when has_class and p_class_id is not null
                        and exists (select 1 from public.document_template_classes m
                                     where m.template_id = t.id and m.class_id = p_class_id)
                   then 1 else 0 end)
           + (case when has_head and p_fee_type is not null
                        and exists (select 1 from public.document_template_heads h
                                     where h.template_id = t.id and h.fee_type_id = p_fee_type)
                   then 2 else 0 end) as specificity,
             -- A design that names classes and does not name THIS one is out,
             -- and the same for heads. "Mapped elsewhere" was never a fallback.
             (not has_class
               or (p_class_id is not null
                   and exists (select 1 from public.document_template_classes m
                                where m.template_id = t.id and m.class_id = p_class_id)))
             and
             (not has_head
               or (p_fee_type is not null
                   and exists (select 1 from public.document_template_heads h
                                where h.template_id = t.id and h.fee_type_id = p_fee_type)))
             as eligible
        from public.document_templates t
        cross join lateral (
          select exists (select 1 from public.document_template_classes m where m.template_id = t.id) as has_class,
                 exists (select 1 from public.document_template_heads   h where h.template_id = t.id) as has_head
        ) maps
       where t.school_id = p_school_id
         and t.kind = 'receipt'
         and t.is_active
         -- A design with no layout would number a receipt into a series and
         -- then print on the built-in one.
         and length(btrim(t.html)) > 0
    ) ranked
   where ranked.eligible
   order by ranked.specificity desc, ranked.name
   limit 1
$$;

comment on function public.receipt_template_for(uuid, uuid, uuid) is
  'Which receipt design applies to a class and head. class+head (3) beats head '
  'alone (2) beats class alone (1) beats an unmapped design (0); name breaks a '
  'tie. A design mapped to other classes or other heads is excluded, never a '
  'fallback. The single copy of this rule — the print path and the numbering '
  'trigger both call it.';

revoke all on function public.receipt_template_for(uuid, uuid, uuid) from public, anon;
grant execute on function public.receipt_template_for(uuid, uuid, uuid) to authenticated;


create or replace function public.next_fee_receipt_no(
  p_school_id uuid,
  p_class_id  uuid,
  p_fee_type  uuid default null
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_sequence uuid;
  v_next     int;
  v_prefix   text;
  v_pad      int;
begin
  select t.sequence_id
    into v_sequence
    from public.document_templates t
   where t.id = public.receipt_template_for(p_school_id, p_class_id, p_fee_type);

  if v_sequence is null then
    select s.id into v_sequence
      from public.fee_number_sequences s
     where s.school_id = p_school_id
       and s.is_default
       -- An archived run stops being the default (0126 clears the flag), but a
       -- school restored from an older dump could still have both set.
       and s.archived_at is null
     limit 1;
  end if;

  -- Every school running before 0059 numbers from `admission_settings` and has
  -- no sequences at all. If this returned null the fee counter would stop.
  if v_sequence is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  -- `update … returning` holds the row lock for the duration, so two clerks
  -- pressing Collect at the same moment take two different numbers.
  update public.fee_number_sequences
     set next_number = next_number + 1, updated_at = now()
   where id = v_sequence and school_id = p_school_id
   returning next_number - 1, prefix, padding
        into v_next, v_prefix, v_pad;

  if v_next is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $$;

revoke all on function public.next_fee_receipt_no(uuid, uuid, uuid) from public, anon;
grant execute on function public.next_fee_receipt_no(uuid, uuid, uuid) to authenticated;


-- The trigger now hands the head across. `new.primary_fee_type_id` is null on
-- a mixed receipt, which resolves to the class or school-wide book.
create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    new.receipt_no := public.next_fee_receipt_no(
      new.school_id, new.class_id, new.primary_fee_type_id);
  end if;
  return new;
end $$;


/* -------------------------------------------------------------------------- */
/* 5. Verification                                                            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_sess   uuid;
  v_class  uuid;
  v_other  uuid;
  v_tuit   uuid;
  v_tpt    uuid;
  v_main   uuid;
  v_bus    uuid;
  v_both   uuid;
  v_wing   uuid;
  v_got    uuid;
  v_polic  int;
begin
  -- The policies must mention the fee-document test again, on all four
  -- commands of all four tables.
  select count(*) into v_polic
    from pg_policy p join pg_class c on c.oid = p.polrelid
   where c.relname in ('document_templates', 'document_template_classes',
                       'document_template_versions', 'document_template_heads')
     and (pg_get_expr(p.polqual, p.polrelid) like '%is_fee_document%'
       or pg_get_expr(p.polwithcheck, p.polrelid) like '%is_fee_document%');

  if v_polic <> 16 then
    raise exception '0132: expected 16 fee-aware template policies, found %', v_polic;
  end if;

  insert into public.schools (name, code) values ('ZZ 0132 probe', 'ZZ0132')
  returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0132', '2020-04-01', '2021-03-31') returning id into v_sess;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'X') returning id into v_class;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'I') returning id into v_other;

  insert into public.fee_types (school_id, name) values (v_school, 'Tuition')
  returning id into v_tuit;
  insert into public.fee_types (school_id, name) values (v_school, 'Transport')
  returning id into v_tpt;

  -- Three designs: a school-wide one, a transport one, and one for Class X
  -- transport specifically. Named so the name tie-break is not what decides.
  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'A Main book', '<p>x</p>', true) returning id into v_main;
  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'B Bus book', '<p>x</p>', true) returning id into v_bus;
  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'C Class X bus book', '<p>x</p>', true) returning id into v_both;

  insert into public.document_template_heads (school_id, template_id, fee_type_id)
  values (v_school, v_bus, v_tpt);

  insert into public.document_template_heads (school_id, template_id, fee_type_id)
  values (v_school, v_both, v_tpt);
  insert into public.document_template_classes (school_id, template_id, class_id)
  values (v_school, v_both, v_class);

  -- Nothing known: only the unmapped design is eligible.
  v_got := public.receipt_template_for(v_school, null, null);
  if v_got <> v_main then
    raise exception '0132: an unmapped receipt did not fall to the school-wide book';
  end if;

  -- Tuition in Class X: the transport books are mapped elsewhere, so out.
  v_got := public.receipt_template_for(v_school, v_class, v_tuit);
  if v_got <> v_main then
    raise exception '0132: a tuition receipt was issued from a transport book';
  end if;

  -- Transport in Class I: the head-mapped book wins over the school-wide one.
  v_got := public.receipt_template_for(v_school, v_other, v_tpt);
  if v_got <> v_bus then
    raise exception '0132: a transport receipt did not come from the transport book';
  end if;

  -- Transport in Class X: class+head beats head alone.
  v_got := public.receipt_template_for(v_school, v_class, v_tpt);
  if v_got <> v_both then
    raise exception '0132: the class-and-head book lost to the head-only one';
  end if;

  -- And a head-mapped design beats one mapped only to the class. This is the
  -- case an even weighting got wrong: it tied, and the name decided.
  insert into public.document_templates (school_id, kind, name, html, is_active)
  values (v_school, 'receipt', 'A Junior wing book', '<p>x</p>', true)
  returning id into v_wing;
  insert into public.document_template_classes (school_id, template_id, class_id)
  values (v_school, v_wing, v_other);

  v_got := public.receipt_template_for(v_school, v_other, v_tpt);
  if v_got <> v_bus then
    raise exception
      '0132: a class-mapped design beat the transport book (got %, wanted %)', v_got, v_bus;
  end if;

  -- With no head in play, the class-mapped design is still the right answer.
  v_got := public.receipt_template_for(v_school, v_other, null);
  if v_got <> v_wing then
    raise exception '0132: a class-mapped design lost when no head was named';
  end if;

  -- A MIXED receipt has no head, so the head-mapped books are skipped even in
  -- the class they are mapped to. This is the case the column exists for.
  v_got := public.receipt_template_for(v_school, v_class, null);
  if v_got <> v_main then
    raise exception '0132: a mixed receipt was issued from a head-specific book';
  end if;

  -- And 0059's original rules still hold. With the transport book out of the
  -- running the answer is the WING design, not the school-wide one: a
  -- class-mapped design still outranks an unmapped one, which is 0059's rule
  -- unchanged.
  update public.document_templates set is_active = false where id = v_bus;
  v_got := public.receipt_template_for(v_school, v_other, v_tpt);
  if v_got <> v_wing then
    raise exception '0132: a switched-off design was still chosen (got %)', v_got;
  end if;
  update public.document_templates set is_active = true where id = v_bus;

  update public.document_templates set html = '   ' where id = v_bus;
  v_got := public.receipt_template_for(v_school, v_other, v_tpt);
  if v_got <> v_wing then
    raise exception '0132: a design with no layout was still chosen (got %)', v_got;
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

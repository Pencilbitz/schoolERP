-- =============================================================================
-- 0287 — THE TENANT BOUNDARY, APPLIED TO THE FUNCTIONS THAT RUN PAST IT.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Every fee table is protected. RLS is on, every SELECT/UPDATE/DELETE policy
-- compares `school_id` against `current_school_id()`, and no policy anywhere in
-- the module says `using (true)`. That boundary was audited and it holds.
--
-- It holds for TABLES. A `security definer` function runs as its owner, which
-- means RLS does not apply to anything it touches — and nine of them took the
-- school to act on as an ARGUMENT and never once asked whether the caller had
-- any business naming it. They are reachable directly: PostgREST exposes every
-- function in `public` at `/rest/v1/rpc/<name>`, the anon key that reaches it
-- ships in the browser bundle, and all nine were granted to `authenticated`.
--
-- So the school id was the only secret keeping tenants apart in these paths,
-- and the school id is not a secret: `school_by_subdomain` is granted to `anon`
-- and returns it for any address anybody can read off a link.
--
-- Demonstrated against this database before the fix, as bare role
-- `authenticated` with no tenant context at all:
--
--     select public.next_fee_receipt_no('<DEMO school id>', null);
--     -> 'RCP0012'
--
-- A receipt number out of another school's series, handed to a caller who is
-- not in that school. It was read-only on that particular school only because
-- no school has configured a numbering sequence yet; the branch above the
-- fallback is `update fee_number_sequences set next_number = next_number + 1`,
-- so the first school to use the Numbering workbench arms it. The damage there
-- is not a leak, it is worse to explain: silent, permanent gaps in a statutory
-- receipt series that the school cannot account for at audit.
--
-- ── The three shapes, and why they are fixed three different ways ──────────
-- Not one blanket change, because the right fix depends on who legitimately
-- calls the function, and a guard on a function the app calls from a trigger
-- is a guard that breaks collection.
--
--   REVOKED    The three numbering functions. Nothing in `src/` calls them —
--              their only callers are `assign_receipt_no`, `assign_challan_no`
--              and `assign_refund_no`, which are themselves `security definer`
--              owned by `postgres` and therefore call them on the OWNER's
--              privileges, not the clerk's. Taking the grant away closes the
--              door completely and costs the application nothing. This is
--              stronger than a guard: there is no argument to get wrong.
--
--   GUARDED    The three that move or open money and ARE called from `src/`
--              with `session.schoolId`. They keep their grant and gain
--              `assert_tenant`, which refuses when a signed-in caller names a
--              school that is not their own.
--
--   LEFT       The three `*_template_for` functions. Also callable with any
--              school, and deliberately not changed here: each returns a bare
--              template UUID, and every path that reads what is BEHIND that id
--              goes through `document_templates` on the caller's own client,
--              where RLS refuses it. What leaks is an opaque identifier with
--              nothing readable on the end of it. Recorded rather than fixed
--              because they are `language sql` and rewriting three functions on
--              the admission and fee print paths to close a UUID disclosure is
--              more risk than the disclosure is worth.
--
-- ── Why `assert_tenant` lets some callers through ──────────────────────────
-- It refuses exactly one thing: a caller whose JWT says `authenticated` naming
-- a school that is not the one their profile points at. Everything else passes,
-- and each exemption is load-bearing rather than lazy:
--
--   service_role  the admin client and the seed scripts, which have no profile
--                 and are trusted by construction.
--   no JWT        migrations, `db query`, psql, and trigger work done inside a
--                 definer chain — none of which carry a tenant of their own.
--
-- A tenant user always has a profile with a `school_id` (parents and students
-- included — `parent-session` resolves through `profiles` and refuses a row
-- without one), so the exemptions cannot be reached by anybody the guard is
-- meant to stop.
-- =============================================================================

create or replace function public.assert_tenant(p_school uuid)
returns void
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  -- Not a signed-in tenant user: service_role, a migration, psql, or a trigger
  -- running inside a definer chain. None of these has a school of their own to
  -- compare against, and all of them are trusted for the reasons in the header.
  if coalesce((select auth.role()), '') <> 'authenticated' then
    return;
  end if;

  if p_school is null
     or p_school is distinct from (select public.current_school_id()) then
    raise exception 'That school is not yours.'
      using errcode = '42501';
  end if;
end $$;

comment on function public.assert_tenant(uuid) is
  'Refuses a signed-in caller who names a school other than their own. For '
  '`security definer` functions, which run past RLS and therefore cannot rely '
  'on it to keep tenants apart. See 0287.';

revoke all on function public.assert_tenant(uuid) from public;
grant execute on function public.assert_tenant(uuid) to authenticated, service_role;


-- ── 1. The numbering functions: revoked, not guarded ────────────────────────
-- Called only by the three `assign_*_no` triggers, which are `security
-- definer` owned by `postgres` and so do not consult these grants at all.

revoke execute on function public.next_fee_receipt_no(uuid, uuid, uuid) from anon, authenticated;
revoke execute on function public.next_fee_challan_no(uuid, uuid)       from anon, authenticated;
revoke execute on function public.next_fee_targeted_no(uuid, text, uuid, uuid, uuid) from anon, authenticated;


-- ── 2. Opening a wallet ─────────────────────────────────────────────────────
-- Two faults, and the second is the one that would have been hard to see.
--
-- The guard is the obvious one. The other is the lookup: it found a wallet by
-- `student_id` ALONE, with no school in the predicate, on a function that runs
-- past RLS. It was correct only because `uq_student_fee_wallets_student` makes
-- the student unique — but "correct because of an index on another table" is
-- not a tenant boundary, and it returned another school's wallet id to anyone
-- who asked with the right student. The school is now part of the question,
-- which is what it was always meant to be.

create or replace function public.student_wallet_id(p_school uuid, p_student uuid, p_actor uuid default null::uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  perform public.assert_tenant(p_school);

  -- The child must be on THIS school's roll before a wallet is opened in their
  -- name. `assert_tenant` proves the caller owns `p_school`; this proves
  -- `p_student` belongs to it, which is the other half of the same question.
  if not exists (
    select 1 from public.students s
     where s.id = p_student and s.school_id = p_school
  ) then
    raise exception 'That student is not on this school''s roll.'
      using errcode = 'check_violation';
  end if;

  select id into v_id
    from public.student_fee_wallets
   where student_id = p_student
     and school_id = p_school;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.student_fee_wallets (school_id, student_id, created_by)
  values (p_school, p_student, p_actor)
  on conflict (student_id) do update set updated_at = now()
  returning id into v_id;

  return v_id;
end $$;


-- ── 3. Moving a balance between two children ────────────────────────────────
-- 0286 already checked that both children are on `p_school`'s roll, and its
-- comment is right that money must not cross a tenant boundary. What it did not
-- check is whether the CALLER has anything to do with `p_school` — so the
-- money could not cross between schools, but a stranger could still move it
-- inside one, with `p_actor` supplied by the same stranger and therefore
-- naming whoever they liked in the audit trail.
--
-- Body unchanged below the guard.

create or replace function public.transfer_student_wallet(p_school uuid, p_from uuid, p_to uuid, p_amount numeric, p_note text, p_actor uuid, p_session uuid default null::uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_from_wallet uuid;
  v_to_wallet   uuid;
  v_transfer    uuid := gen_random_uuid();
  v_from_name   text;
  v_to_name     text;
  v_balance     numeric(12, 2);
  v_closed      timestamptz;
  v_reason      text;
begin
  perform public.assert_tenant(p_school);

  if p_from = p_to then
    raise exception 'A balance cannot be moved to the same student.'
      using errcode = 'check_violation';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount greater than zero.'
      using errcode = 'check_violation';
  end if;

  if length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'Say why the balance is moving — it is the only record of it.'
      using errcode = 'check_violation';
  end if;

  /*
   * Both children must be on THIS school's roll.
   *
   * Checked here and not left to RLS, because this function is `security
   * definer` and therefore runs past it. Two students at two schools sharing
   * one transfer would be money crossing a tenant boundary, which is the one
   * thing multi-tenancy may never allow.
   */
  select s.first_name || coalesce(' ' || s.last_name, '') into v_from_name
    from public.students s where s.id = p_from and s.school_id = p_school;

  select s.first_name || coalesce(' ' || s.last_name, '') into v_to_name
    from public.students s where s.id = p_to and s.school_id = p_school;

  if v_from_name is null or v_to_name is null then
    raise exception 'Both students have to be on this school''s roll.'
      using errcode = 'check_violation';
  end if;

  /*
   * The giving wallet must already exist. A transfer out of a wallet nobody has
   * ever put money into is not a transfer — `student_wallet_id` would helpfully
   * open an empty one and the overdraw guard would then refuse it with a
   * sentence about balances, which is a confusing way to say "that child has no
   * wallet".
   */
  select w.id, w.balance_amount, w.closed_at, w.close_reason
    into v_from_wallet, v_balance, v_closed, v_reason
    from public.student_fee_wallets w
   where w.student_id = p_from
     and w.school_id = p_school;

  if v_from_wallet is null then
    raise exception '% has no fee wallet, so there is no balance to move.', v_from_name
      using errcode = 'check_violation';
  end if;

  if v_closed is not null then
    raise exception '%''s wallet was closed — %. Nothing more goes in or out of it.',
      v_from_name, coalesce(v_reason, 'no reason recorded')
      using errcode = 'check_violation';
  end if;

  /*
   * Checked here for a sentence naming the child, and enforced anyway by
   * `sync_student_wallet` under the row lock it takes — which is the only place
   * two clerks at two windows can be told apart. This one arrives first and
   * reads better; that one is what makes it true.
   */
  if v_balance < p_amount then
    raise exception '%''s wallet holds % and % is being moved off it.',
      v_from_name,
      to_char(v_balance, 'FM999999990.00'),
      to_char(p_amount, 'FM999999990.00')
      using errcode = 'check_violation';
  end if;

  -- Opened on demand, exactly as a deposit opens one: the receiving child is
  -- very often one who has never had money left with the school.
  v_to_wallet := public.student_wallet_id(p_school, p_to, p_actor);

  /*
   * OUT first, and it matters.
   *
   * Writing the credit first would leave a window — inside the transaction, but
   * visible to the trigger that recomputes the receiving balance — in which the
   * school's total liability had risen without anything falling. Taking it off
   * first means the worst intermediate state is money that has left and not yet
   * arrived, which the debit's own guard has already proved is affordable.
   */
  insert into public.student_wallet_entries
    (school_id, wallet_id, direction, kind, amount, academic_session_id,
     transfer_id, note, created_by)
  values (p_school, v_from_wallet, 'out', 'transfer_out', p_amount, p_session,
          v_transfer, 'To ' || v_to_name || ' — ' || btrim(p_note), p_actor);

  insert into public.student_wallet_entries
    (school_id, wallet_id, direction, kind, amount, academic_session_id,
     transfer_id, note, created_by)
  values (p_school, v_to_wallet, 'in', 'transfer_in', p_amount, p_session,
          v_transfer, 'From ' || v_from_name || ' — ' || btrim(p_note), p_actor);

  return v_transfer;
end $$;


-- ── 4. Taking a library fine ────────────────────────────────────────────────
-- Same shape as the wallet transfer: the loan was scoped to `p_school_id`, so
-- the money could not cross schools, but nothing asked whether the caller was
-- in `p_school_id` to begin with. It writes a `library_transactions` row —
-- money the school is recorded as having taken — with `p_performed_by` named by
-- the caller. Body unchanged below the guard.

create or replace function public.library_collect_fine(p_school_id uuid, p_loan_id uuid, p_amount numeric, p_performed_by uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_loan        public.library_loans;
  v_outstanding numeric;
  v_txn_no      text;
  v_txn_id      uuid;
begin
  perform public.assert_tenant(p_school_id);

  select * into v_loan from public.library_loans
   where id = p_loan_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Loan not found.';
  end if;
  if v_loan.status not in ('returned', 'lost') then
    raise exception 'A fine can only be collected once the book has been returned or reported lost.';
  end if;

  select fine_outstanding into v_outstanding from public.vw_library_loans where id = p_loan_id;

  if p_amount is null or p_amount <= 0 then
    raise exception 'The amount collected must be greater than zero.';
  end if;
  if p_amount > v_outstanding then
    raise exception 'Only % is outstanding on this loan — % cannot be collected.', v_outstanding, p_amount;
  end if;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, amount, performed_by)
  values (p_school_id, v_txn_no, 'fine_payment', v_loan.member_id, v_loan.copy_id, v_loan.book_id,
          v_loan.id, p_amount, p_performed_by)
  returning id into v_txn_id;

  return v_txn_id;
end $$;

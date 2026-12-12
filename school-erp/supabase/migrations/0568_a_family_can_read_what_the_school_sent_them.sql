-- =============================================================================
-- 0568 — a family can read what the school sent them
--
-- ── The report ──────────────────────────────────────────────────────────────
-- "in parent portal add communication page where can see all notification, sms,
-- email, whatsapp send through erp in portal itself with tabs"
--
-- Everything this system sends a family is already written down. `message_log`
-- (0051) holds one row per attempt — channel, purpose, a redacted first line,
-- and what the provider did with it — and `notifications` (0012) holds the
-- in-app bell. The family is the one party that could not read either.
--
-- That is a real gap and not a cosmetic one. A school sends a fee reminder by
-- SMS, the gateway refuses it ("Invalid Template Match" — 334 such rows on this
-- database), and the only two parties who know are the office and the log. The
-- parent is told nothing, is assumed to have been told, and finds out when the
-- due date has passed. A family that can see "we tried to text you on the 15th
-- and it did not go" can act on it; a family that cannot, cannot.
--
-- ── Why a function and not a policy arm ────────────────────────────────────
-- 0133 §5 OR'd a `self_select_expr` into a dozen SELECT policies and that is the
-- house idiom for portal reads. It is the wrong tool here for two reasons.
--
-- `message_log.recipient` stores what was DIALLED — a phone number, an email
-- address — because that is the only thing the gateway was handed. "Is this row
-- mine" is therefore a question about a SET of address spellings (`9845010201`,
-- `+91 9845010201`, `+91 8015355674` all appear in this table), and a policy
-- clause that normalised each row's address per row would be a sequential scan
-- of the school's whole history on every read. Resolving the caller's addresses
-- ONCE and asking the table for an exact match is the same answer against an
-- index.
--
-- And the table is partitioned (0424). An `alter policy` here means replaying a
-- policy set across every partition; a function leaves the partitioning alone.
--
-- ── Who a row belongs to, and the one case this gets honestly wrong ────────
-- 0517 recorded WHO a message was for, because an address is not a person: on
-- this database one mailbox belongs to a teacher who is also a parent whose
-- child is also on the roll. So the predicate reads that column first and only
-- falls back to matching the address where it is null — which is every row
-- written before 0517, and every message to somebody with no login.
--
-- The fallback can over-match: a pre-0517 row addressed to a number a parent
-- shares with somebody else will appear in both their lists. 0517's own header
-- settled what that means and it still holds — "if a message went to an address
-- somebody controls, they received it; showing it tells them nothing the mail
-- did not". What would be wrong is ATTRIBUTION, so the one kind that cannot be
-- the family's business is excluded outright: `recipient_kind = 'staff'` never
-- matches by address, because a circular to a teacher who happens to share a
-- parent's phone is the school's internal mail and not this family's.
--
-- ── Why it takes no school and no ids ──────────────────────────────────────
-- The fifth shape in the definer-function audit: a function that takes
-- `p_exam_id` and no school at all is just as open as one taking `p_school_id`,
-- because possessing the uuid becomes the permission. This one takes a LIMIT and
-- nothing else. The school comes from `current_school_id()` and the person from
-- `auth.uid()`, so there is no argument a caller can lie about, and it is
-- revoked from `public` so the anon key cannot reach it at all.
-- =============================================================================

-- ── The index the address arm needs ────────────────────────────────────────
--
-- `idx_message_log_recipient_profile` (0517) already answers the first arm. The
-- second one asks "this school, these four address spellings, newest first",
-- which the school index cannot narrow past the school. Created on the
-- partitioned parent so every partition gets it, present and future.
create index if not exists idx_message_log_school_recipient
  on public.message_log (school_id, recipient, created_at desc);


-- ── What the school sent me ────────────────────────────────────────────────
create or replace function public.my_message_history(p_limit int default 200)
returns table (
  id             uuid,
  channel        text,
  status         text,
  purpose        text,
  recipient      text,
  preview        text,
  error          text,
  created_at     timestamptz,
  campaign_id    uuid,
  campaign_title text,
  about          text
)
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_school uuid;
  v_limit  int  := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_addr   text[] := '{}';
  v_one    text;
  v_trim   text;
  v_digits text;
  v_ten    text;
begin
  -- No login, no mail. Returns an empty set rather than raising: this is a
  -- read, and a page that has lost its session should render empty and let the
  -- middleware do the redirecting.
  if v_uid is null then return; end if;

  v_school := public.current_school_id();
  if v_school is null then return; end if;

  /*
    Every spelling of every address this login owns.

    Both halves are needed. `guardians` is where a family's real phone and email
    live — the number the office keys and the gateway dials — and `profiles` is
    where the LOGIN's own address is, which for a portal account minted by 0316
    is a synthetic `…@demo.parent.local` that no message ever goes to but which
    costs nothing to include and covers an account created the other way round.

    Scoped to the active school on the guardians side: one person is a parent in
    three schools on this database, and a message from one of them is not a
    record the other two should hand over.
  */
  for v_one in
    select value from (
      select g.phone as value
        from public.guardians g
       where g.profile_id = v_uid and g.school_id = v_school
      union
      select g.email
        from public.guardians g
       where g.profile_id = v_uid and g.school_id = v_school
      union
      select p.phone from public.profiles p where p.id = v_uid
      union
      select p.email from public.profiles p where p.id = v_uid
    ) t
    where value is not null and btrim(value) <> ''
  loop
    v_trim := btrim(v_one);

    -- As stored, and folded — an email is one address in any case, and the
    -- column is case-sensitive text.
    v_addr := v_addr || v_trim || lower(v_trim);

    /*
      And the four ways an Indian mobile is written. The last ten digits are
      the only part two spellings agree on, so they are what the alternatives
      are built from — but they are built as LITERAL strings rather than
      normalised per row, because `right(regexp_replace(recipient, …), 10)` on
      the left of a comparison is an index the planner cannot use.
    */
    v_digits := regexp_replace(v_trim, '\D', '', 'g');
    if length(v_digits) >= 10 then
      v_ten  := right(v_digits, 10);
      v_addr := v_addr || array[
        v_ten, '0' || v_ten, '91' || v_ten,
        '+91' || v_ten, '+91 ' || v_ten, '0091' || v_ten
      ];
    end if;
  end loop;

  return query
  select
    ml.id,
    ml.channel,
    ml.status,
    ml.purpose,
    ml.recipient,
    ml.preview,
    ml.error,
    ml.created_at,
    c.id,
    c.title,
    case
      when st.id is not null
        then btrim(st.first_name || ' ' || coalesce(st.last_name, ''))
    end
  from public.message_log ml
  /*
    A campaign's own title, where the message was one.

    `preview` holds a redacted first line and for an alert that IS the message —
    "₹1,950.00 is due for Nitya Agarwal as on 2026-10-15" is the whole SMS. A
    campaign's first line is not its subject, though, so the row is given the
    title the office composed it under rather than leaving a family to infer the
    point of a circular from its opening clause.
  */
  left join public.communications c
    on ml.entity_type = 'communications'
   and c.id = ml.entity_id
   and c.school_id = v_school
  /*
    And which child it was about, where the alert said so — but only where the
    child is actually this login's. The `exists` is not belt-and-braces: the
    address fallback above can match a row somebody else shares the number for,
    and naming another family's child in the sentence would turn an
    over-matched row into a disclosure.
  */
  left join public.students st
    on ml.entity_type = 'students'
   and st.id = ml.entity_id
   and st.school_id = v_school
   and exists (
     select 1
       from public.guardian_students gs
       join public.guardians g on g.id = gs.guardian_id
      where gs.student_id = st.id
        and g.profile_id = v_uid
   )
  where ml.school_id = v_school
    and (
      -- Who the sender MEANT (0517). Also the only arm that can answer for a
      -- push, whose `recipient` is a profile id rather than an address.
      ml.recipient_profile_id = v_uid
      or (
        ml.recipient_profile_id is null
        and coalesce(ml.recipient_kind, 'guardian') <> 'staff'
        and ml.recipient = any(v_addr)
      )
    )
  order by ml.created_at desc
  limit v_limit;
end $$;

comment on function public.my_message_history(int) is
  'Every SMS, email, WhatsApp and push this school sent the CALLER, newest '
  'first (0568). Takes no school and no ids: the school is current_school_id() '
  'and the person is auth.uid(). Read by /parent/messages.';

/*
  The grant, and the assertion that the revoke took.

  `pg_default_acl` grants EXECUTE to `anon` on every function created in
  `public`, so a new definer function is anon-callable the moment it exists and
  the revoke is the only thing between that and a caller. `revoke … from anon`
  alone is a no-op — the privilege comes from PUBLIC, not from a direct grant —
  so `public` is named, and the result is asserted below rather than trusted.
*/
revoke all on function public.my_message_history(int) from public, anon;
grant execute on function public.my_message_history(int) to authenticated;


-- -----------------------------------------------------------------------------
-- The portal page, on by default for every Parent role
--
-- `create or replace` rather than an amendment, because this is the function a
-- trigger on `schools` calls and a school created tomorrow has to get the new
-- row too. The signature is unchanged on purpose: a changed one forces
-- drop+create, which resets the ACL to Supabase's defaults and hands `anon`
-- execute on a definer writer (0545).
--
-- ── Why it is on by default ────────────────────────────────────────────────
-- Same reasoning as `parent_helpdesk` in 0549, one step stronger. This page is
-- a RECORD of messages the school already chose to send this family — every row
-- on it is something they were already told, or something the school tried to
-- tell them and failed. There is no decision for a school to make about whether
-- a parent may re-read their own mail, so the default is open and a school that
-- disagrees unticks it.
--
-- `view` only. Nothing on the page writes; the one control that does — marking
-- the bell read — is the reader's own row and has never been a page grant.
-- -----------------------------------------------------------------------------
create or replace function public.ensure_parent_role_unchecked(p_school_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    array['parent_helpdesk',   't', 't', 'f'],
    -- 0568. Read-only: a delivery record is history, and history is not edited.
    array['parent_messages',   't', 'f', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, code, description, is_system, scope)
    values (p_school_id, 'Parent', 'parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

-- And the Parent roles that already exist — every school on this system was
-- created before this migration, so without this the page would ship invisible
-- in every tenant. `do nothing`, so a school that has already made up its mind
-- keeps its decision.
insert into public.role_permissions
  (school_id, role_id, page_key, can_view, can_edit, can_print)
select r.school_id, r.id, 'parent_messages', true, false, false
from public.roles r
where r.scope = 'parent'
on conflict (role_id, page_key) do nothing;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* This block runs as the OWNER, for whom `auth.uid()` is null and every       */
/* policy is bypassed — so it can prove the DDL and the GRANTS and nothing     */
/* about what a parent sees. The reading half is `ci:parent` (G11), which      */
/* signs in as a real family and asks the function itself.                    */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid     oid;
  v_parents int;
  v_missing int;
begin
  v_oid := to_regprocedure('public.my_message_history(integer)');
  if v_oid is null then
    raise exception '0568: my_message_history(int) is missing';
  end if;

  if not exists (
    select 1 from pg_proc
     where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0568: my_message_history must be security definer and stable';
  end if;

  -- Asserted rather than trusted: `revoke` reports success and changes nothing
  -- when the privilege came from PUBLIC and PUBLIC was not named.
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0568: anon can execute my_message_history';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0568: authenticated cannot execute my_message_history';
  end if;

  if not exists (
    select 1 from pg_class where relname = 'idx_message_log_school_recipient'
  ) then
    raise exception '0568: the address index was not created';
  end if;

  -- The replaced role seeder must not have lost 0316's revoke. `create or
  -- replace` preserves an ACL; `drop` + `create` resets it to the defaults.
  v_oid := to_regprocedure('public.ensure_parent_role_unchecked(uuid)');
  if v_oid is null then
    raise exception '0568: ensure_parent_role_unchecked(uuid) is missing';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0568: replacing ensure_parent_role_unchecked restored anon execute';
  end if;

  select count(*) into v_parents from public.roles where scope = 'parent';
  select count(*) into v_missing
    from public.roles r
   where r.scope = 'parent'
     and not exists (
           select 1 from public.role_permissions rp
            where rp.role_id = r.id and rp.page_key = 'parent_messages');
  if v_missing > 0 then
    raise exception '0568: % of % Parent roles cannot open their messages',
      v_missing, v_parents;
  end if;

  raise notice '0568 ok — % Parent roles can read their own message history', v_parents;
end $$;

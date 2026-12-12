-- =============================================================================
-- 0389 — Creating a school, in one statement that cannot half-happen
--
-- 0388 fixed the first half of `/setup`: the create trigger no longer refuses
-- the insert. The wizard still failed, one error later and for a different
-- reason.
--
-- `createSchool` does `insert(...).select('id').single()`, because it needs the
-- new id to bind the founder to it. PostgREST asks for the row back, and
-- `schools_read` says a caller may read the school whose id equals their own
-- `current_school_id()` — which is null, because binding them is the very next
-- statement. So the read was refused, and with `returning=representation` the
-- refused read takes the insert down with it:
--
--   new row violates row-level security policy for table "schools"
--
-- Loosening `schools_read` to fix that would be the wrong trade: it is the
-- policy that keeps one tenant out of another's row, and there is no ownership
-- column on `schools` that could safely widen it.
--
-- The deeper problem is that this was ever two statements. Between the insert
-- and the profile update sits a school with no administrator — and if the
-- second statement fails, that is the state left behind: a tenant nobody can
-- sign in to, holding a school code that is now taken. A `security definer`
-- function does both in one transaction, or neither.
-- =============================================================================

create or replace function public.create_school_for_current_user(
  p_name    text,
  p_code    text,
  p_board   text default null,
  p_address text default null,
  p_phone   text default null,
  p_email   text default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_profile record;
  v_school  uuid;
  v_admin   uuid;
begin
  if v_uid is null then
    raise exception 'You must be signed in to create a school.'
      using errcode = '42501';
  end if;

  select id, school_id into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'This login has no profile yet.' using errcode = '42501';
  end if;

  /*
   * One school per founder, enforced here rather than only in the action.
   * The action checks it too and says it in a sentence; this is the half that
   * holds when somebody calls the RPC directly.
   */
  if v_profile.school_id is not null then
    raise exception 'Your account is already linked to a school.'
      using errcode = '42501';
  end if;

  if btrim(coalesce(p_name, '')) = '' or btrim(coalesce(p_code, '')) = '' then
    raise exception 'A school needs a name and a code.' using errcode = '22023';
  end if;

  -- Fires the create triggers: merge fields, the four staff roles, the parent
  -- role and the chat settings row (0388).
  insert into public.schools (name, code, board, address, phone, email)
  values (btrim(p_name), btrim(p_code),
          nullif(btrim(coalesce(p_board, '')), ''),
          nullif(btrim(coalesce(p_address, '')), ''),
          nullif(btrim(coalesce(p_phone, '')), ''),
          nullif(btrim(coalesce(p_email, '')), ''))
  returning id into v_school;

  select id into v_admin
    from public.roles
   where school_id = v_school and name = 'Administrator';

  -- Bound in the same transaction as the insert. A school without an
  -- administrator is not a state this function can leave behind.
  update public.profiles
     set school_id = v_school,
         role      = 'admin',
         role_id   = v_admin
   where id = v_uid;

  return v_school;
end $$;

comment on function public.create_school_for_current_user(text, text, text, text, text, text) is
  'First-run: create a school and bind the signed-in founder to it as its '
  'administrator, atomically. Replaces an insert+select that RLS refused, and '
  'a two-statement sequence that could leave a school with no admin. See 0389.';

revoke all on function public.create_school_for_current_user(text, text, text, text, text, text) from public, anon;
grant execute on function public.create_school_for_current_user(text, text, text, text, text, text) to authenticated;

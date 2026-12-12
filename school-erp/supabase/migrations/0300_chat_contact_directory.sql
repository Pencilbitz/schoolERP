-- =============================================================================
-- 0300 — A browsable contact directory for the chat recipient picker.
--
-- `chat_search_contacts` (0125) returns nothing at all for a query shorter
-- than two characters, so the "New conversation" picker opened onto the words
-- "Type at least two characters" and no way forward. You could not see who you
-- were allowed to message, and there was no way to say "show me the staff" —
-- you had to already know a name and spell enough of it.
--
-- This adds the same query with two things the picker needs:
--
--   * an EMPTY query is legal and means "list them", so the picker opens on a
--     directory instead of on a dead end; and
--   * `p_group` narrows to staff / students / parents server-side, so the row
--     limit is spent on the group being browsed rather than on whoever happens
--     to sort first across the whole school.
--
-- `group_key` is derived here rather than in the client because the client
-- would have to hard-code the same role list to bucket the rows, and that list
-- has already moved once (0297). Anything that is not a parent or a student is
-- somebody who works at the school, which is the bucketing an administrator
-- actually reasons about.
--
-- Reachability is unchanged and still comes from `chat_roles_may_interact`,
-- which 0297 pointed at `chat_settings` — so browsing can never surface a
-- person the create path would then refuse. The school comes from
-- `current_school_id()` and never from an argument: a `security definer`
-- function that took a school id would be a tenant hole.
--
-- `chat_search_contacts` is left in place. It has one caller, which moves to
-- this function in the same change, but dropping a function is the one step
-- here that a peer checkout mid-rebase cannot survive.
-- =============================================================================

create or replace function public.chat_directory(
  p_query text default '',
  p_group text default null
)
returns table (
  id uuid,
  full_name text,
  role text,
  avatar_url text,
  last_seen_at timestamptz,
  group_key text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_school  uuid := public.current_school_id();
  v_trimmed text := btrim(coalesce(p_query, ''));
  v_group   text := nullif(btrim(coalesce(p_group, '')), '');
begin
  if v_school is null then
    return;
  end if;

  return query
    select p.id,
           p.full_name,
           p.role,
           p.avatar_url,
           p.last_seen_at,
           case p.role
             when 'parent'  then 'parent'
             when 'student' then 'student'
             else 'staff'
           end
      from public.profiles p
     where p.school_id = v_school
       and p.id <> v_uid
       and p.is_active = true
       -- An empty query is a browse, not a refusal.
       and (v_trimmed = '' or p.full_name ilike '%' || v_trimmed || '%')
       and (
         v_group is null
         or v_group = 'all'
         or (v_group = 'parent'  and p.role = 'parent')
         or (v_group = 'student' and p.role = 'student')
         or (v_group = 'staff'   and p.role not in ('parent', 'student'))
       )
       and public.chat_roles_may_interact(v_uid, p.id)
     order by p.full_name
     limit 60;
end $$;

grant execute on function public.chat_directory(text, text) to authenticated;

comment on function public.chat_directory(text, text) is
  'Chat recipient directory (0300): reachable profiles in the caller''s school, browsable with an empty query and narrowable to staff/student/parent. Supersedes chat_search_contacts.';

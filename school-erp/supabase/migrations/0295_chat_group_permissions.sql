-- =============================================================================
-- 0295 — Group permissions: who may add members, who may edit the group.
--
-- `send_policy` (0116) already answers "who may post". The other two halves of
-- the familiar three-switch group-permissions screen had no setting at all:
-- `add_group_member` and `update_group_conversation` both hard-required an
-- admin, so "only admins can add participants" was true but not a *choice*,
-- and a group could not be opened up to let any member bring someone in.
--
-- Both new columns default to 'admins_only', which is exactly what the RPCs
-- enforced before this migration — so every existing group keeps the behaviour
-- it already had and nothing loosens by upgrade.
-- =============================================================================

alter table public.conversations
  add column if not exists add_policy  text not null default 'admins_only',
  add column if not exists edit_policy text not null default 'admins_only';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.conversations'::regclass and conname = 'conversations_add_policy_check'
  ) then
    alter table public.conversations
      add constraint conversations_add_policy_check
      check (add_policy in ('everyone', 'admins_only'));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.conversations'::regclass and conname = 'conversations_edit_policy_check'
  ) then
    alter table public.conversations
      add constraint conversations_edit_policy_check
      check (edit_policy in ('everyone', 'admins_only'));
  end if;

  -- A broadcast list is a one-way announcement channel: it is already pinned
  -- to admins-only posting by `conversations_broadcast_admins_only`, and
  -- letting any recipient add people to it or rename it would undo that.
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.conversations'::regclass and conname = 'conversations_broadcast_admin_managed'
  ) then
    alter table public.conversations
      add constraint conversations_broadcast_admin_managed
      check ((not is_broadcast) or (add_policy = 'admins_only' and edit_policy = 'admins_only'));
  end if;
end $$;

-- ── add_group_member — honour add_policy ────────────────────────────────────
create or replace function public.add_group_member(p_conversation_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid  uuid := auth.uid();
  v_conv record;
begin
  select * into v_conv from public.conversations where id = p_conversation_id and kind = 'group';
  if not found then
    raise exception 'Group not found';
  end if;
  if v_conv.group_kind <> 'custom' then
    raise exception 'This group''s membership is managed automatically';
  end if;

  -- The caller must be IN the group either way; `add_policy` only decides
  -- whether being an admin is additionally required.
  if not exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid
  ) then
    raise exception 'Only a member of this group can add people to it';
  end if;

  if v_conv.add_policy = 'admins_only' and not exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid and cp.role = 'admin'
  ) then
    raise exception 'Only a group admin can add members';
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_profile_id and p.school_id = v_conv.school_id) then
    raise exception 'That person is not part of this school';
  end if;

  if exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id
       and not public.chat_roles_may_interact(p_profile_id, cp.profile_id)
  ) then
    raise exception 'Your school''s chat policy does not allow this person to join this group';
  end if;

  insert into public.conversation_participants (conversation_id, profile_id)
  values (p_conversation_id, p_profile_id)
  on conflict do nothing;
end
$function$;

-- ── update_group_conversation — honour edit_policy, and carry the two new
--    switches.
--
--    The old 4-argument signature must be DROPPED, not left alongside: adding
--    parameters makes `create or replace` define an OVERLOAD, and a call that
--    does not name every argument then fails with "function ... is not
--    unique" instead of running. Dropped before the new one is created so a
--    replay of this file cannot leave both behind. Changing a PERMISSION is always an admin act, whatever
--    `edit_policy` says: otherwise a group opened up for editing could be
--    taken over by any member flipping the switches back.
drop function if exists public.update_group_conversation(uuid, text, text, text);

create or replace function public.update_group_conversation(
  p_conversation_id uuid,
  p_name            text default null,
  p_description     text default null,
  p_send_policy     text default null,
  p_add_policy      text default null,
  p_edit_policy     text default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_uid       uuid := auth.uid();
  v_conv      record;
  v_is_admin  boolean;
  v_policies  boolean := (p_send_policy is not null or p_add_policy is not null or p_edit_policy is not null);
begin
  select * into v_conv from public.conversations where id = p_conversation_id and kind = 'group';
  if not found then
    raise exception 'Group not found';
  end if;
  if v_conv.group_kind <> 'custom' then
    raise exception 'This group''s details are managed automatically';
  end if;

  select exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid and cp.role = 'admin'
  ) into v_is_admin;

  if v_policies and not v_is_admin then
    raise exception 'Only a group admin can change who may post, add members or edit this group';
  end if;

  if not v_is_admin then
    if v_conv.edit_policy = 'admins_only' then
      raise exception 'Only a group admin can edit this group';
    end if;
    if not exists (
      select 1 from public.conversation_participants cp
       where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid
    ) then
      raise exception 'Only a member of this group can edit it';
    end if;
  end if;

  if p_send_policy is not null and p_send_policy not in ('everyone', 'admins_only') then
    raise exception 'Invalid send policy';
  end if;
  if p_add_policy is not null and p_add_policy not in ('everyone', 'admins_only') then
    raise exception 'Invalid add policy';
  end if;
  if p_edit_policy is not null and p_edit_policy not in ('everyone', 'admins_only') then
    raise exception 'Invalid edit policy';
  end if;

  if v_conv.is_broadcast and p_send_policy = 'everyone' then
    raise exception 'A broadcast list always stays admins-only';
  end if;
  if v_conv.is_broadcast and (p_add_policy = 'everyone' or p_edit_policy = 'everyone') then
    raise exception 'A broadcast list stays admin-managed';
  end if;

  update public.conversations
     set name        = coalesce(nullif(btrim(p_name), ''), name),
         description = case when p_description is not null then nullif(btrim(p_description), '') else description end,
         send_policy = coalesce(p_send_policy, send_policy),
         add_policy  = coalesce(p_add_policy,  add_policy),
         edit_policy = coalesce(p_edit_policy, edit_policy)
   where id = p_conversation_id;
end
$function$;

notify pgrst, 'reload schema';

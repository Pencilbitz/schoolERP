-- =============================================================================
-- 0052 — `portal_apply` says which record it created
--
-- 0049 returned `{reference, duplicate, requires_approval, login}`. The
-- reference is `enquiry_no` — 'ENQ0025' — which is the right thing to show a
-- parent and the wrong thing to file a delivery record against:
-- `message_log.entity_id` is a uuid, and `message_log`'s insert error is
-- deliberately swallowed so a lost log row cannot turn a delivered message into
-- a failed one. Those two together mean an invalid uuid would have produced a
-- log that silently recorded nothing, for exactly the messages this feature
-- exists to account for.
--
-- So the id travels with the login, and only with the login: it is added inside
-- the branch that issues one, which 0049 already restricts to a record created
-- by that very call for the person who has just been handed its passcode.
-- Nothing is disclosed that the same caller does not already hold.
--
-- The body is restated because `create or replace` demands it. It is otherwise
-- 0049's, unchanged — and 0049 is the current definition, checked rather than
-- assumed.
-- =============================================================================

create or replace function public.portal_apply(
  p_school_id uuid,
  p_payload   jsonb,
  p_ip_hash   text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result    jsonb;
  v_reference text;
  v_requires  bool;
  v_id        uuid;
  v_login     jsonb := null;
begin
  -- Every rule about whether this application may exist at all lives in there,
  -- and it raises the sentences the parent reads.
  v_result := public.portal_submit_enquiry(p_school_id, p_payload, p_ip_hash);
  v_reference := v_result->>'reference';

  select coalesce(s.portal_requires_approval, false) into v_requires
    from public.admission_settings s
   where s.school_id = p_school_id;
  v_requires := coalesce(v_requires, false);

  -- Only for a record this call created. A folded duplicate is somebody else's
  -- application as far as this is concerned.
  if not v_requires and coalesce((v_result->>'duplicate')::bool, false) = false then
    select e.id into v_id
      from public.admission_enquiries e
     where e.school_id = p_school_id and e.enquiry_no = v_reference;

    if v_id is not null
       and not exists (
         select 1 from public.admission_portal_credentials c where c.enquiry_id = v_id
       ) then
      v_login := public.portal_issue_credential_raw(v_id, p_school_id, null)
                 || jsonb_build_object('enquiry_id', v_id);
    end if;
  end if;

  return v_result || jsonb_build_object(
    'requires_approval', v_requires,
    -- Null when the school reviews first, when this was a repeat submission, or
    -- when a login already exists. The screen says which.
    'login', v_login
  );
end $$;

comment on function public.portal_apply(uuid, jsonb, text) is
  'Submits a public application and, unless the school reviews enquiries first, '
  'issues the family their login in the same transaction. The login carries the '
  'enquiry id so the delivery can be filed against the record it belongs to.';

grant execute on function public.portal_apply(uuid, jsonb, text) to anon, authenticated;

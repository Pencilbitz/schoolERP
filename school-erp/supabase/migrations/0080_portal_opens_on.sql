-- =============================================================================
-- 0080 — The date the form opens, not only the date it shuts.
--
-- `portal_closes_on` has gated the public form since 0035. There was no opening
-- date, so a school preparing next year's admissions had two choices: leave the
-- portal switched off and remember to switch it on at 9am on the day, or switch
-- it on early and take applications before it meant to. Both are the same bug —
-- a date the school knows, held in somebody's head instead of the system.
--
-- ── Gated in portal_config, beside the closing date ────────────────────────
-- Not in the page, and not in a second function. `portal_config` returning no
-- row is already how "this form is not available" is expressed — the apply
-- page, the status lookup and the submit function each re-check it. Putting the
-- opening date anywhere else would leave one of those three able to accept an
-- application on a date the other two would refuse.
--
-- ── `options` is returned too ──────────────────────────────────────────────
-- 0079 added the column; nothing could read it. The form needs it to know
-- whether to show terms, so it comes back with the rest of the configuration
-- rather than through a second round trip that could see a different school.
-- =============================================================================

drop function if exists public.portal_config(uuid);

create function public.portal_config(p_school_id uuid)
returns table (
  school_id    uuid,
  school_name  text,
  logo_url     text,
  board        text,
  address      text,
  phone        text,
  email        text,
  intro        text,
  thank_you    text,
  opens_on     date,
  closes_on    date,
  session_id   uuid,
  session_name text,
  classes      jsonb,
  options      jsonb
)
language sql stable security definer set search_path = '' as $$
  select
    s.id, s.name, s.logo_url, s.board, s.address, s.phone, s.email,
    a.portal_intro, a.portal_thank_you, a.portal_opens_on, a.portal_closes_on,
    ses.id, ses.name,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                       order by c.sort_order, c.name)
        from public.classes c
       where c.academic_session_id = ses.id
         and c.admission_open), '[]'::jsonb),
    coalesce(a.options, '{}'::jsonb)
  from public.schools s
  join public.admission_settings a on a.school_id = s.id
  -- The session taking admissions, which is routinely next year rather than
  -- the one currently running.
  left join lateral (
    select v.id, v.name
      from public.academic_sessions v
     where v.school_id = s.id and v.admission_enabled
     order by v.start_date desc nulls last
     limit 1
  ) ses on true
  where s.id = p_school_id
    and s.is_active
    and a.portal_enabled
    -- Both ends of the window, inclusive. A form that opens on the 1st is open
    -- ON the 1st, which is what a parent reading the date assumes.
    and (a.portal_opens_on is null or a.portal_opens_on <= current_date)
    and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
$$;

comment on function public.portal_config(uuid) is
  'The public admission form''s configuration, or no row when it is not '
  'available: portal off, school inactive, or today outside the open window.';

revoke all on function public.portal_config(uuid) from public;
grant execute on function public.portal_config(uuid) to anon, authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_rows   int;
begin
  insert into public.schools (name, code) values ('zz-probe-0080', 'zzp0080')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active, admission_enabled)
    values (v_school, '2026-27', true, true);
  update public.admission_settings set portal_enabled = true where school_id = v_school;

  -- No window at all: open.
  select count(*) into v_rows from public.portal_config(v_school);
  if v_rows <> 1 then raise exception '0080: a portal with no dates was not open'; end if;

  -- Opens tomorrow: shut, and shut for the same reason a closed one is — no row.
  update public.admission_settings
     set portal_opens_on = current_date + 1 where school_id = v_school;
  select count(*) into v_rows from public.portal_config(v_school);
  if v_rows <> 0 then raise exception '0080: the form was open before its opening date'; end if;

  -- Opens today: open. The boundary is inclusive.
  update public.admission_settings
     set portal_opens_on = current_date where school_id = v_school;
  select count(*) into v_rows from public.portal_config(v_school);
  if v_rows <> 1 then raise exception '0080: the form was shut on the day it opens'; end if;

  -- Inside a full window.
  update public.admission_settings
     set portal_opens_on = current_date - 5, portal_closes_on = current_date + 5
   where school_id = v_school;
  select count(*) into v_rows from public.portal_config(v_school);
  if v_rows <> 1 then raise exception '0080: the form was shut inside its own window'; end if;

  -- And the options column reaches the caller.
  update public.admission_settings
     set options = '{"terms_enabled": true}'::jsonb where school_id = v_school;
  if (select options->>'terms_enabled' from public.portal_config(v_school)) <> 'true' then
    raise exception '0080: options did not reach the form';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0080: the opening date gates the form, probe school removed';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0561 — A CLASS MAPS ITS TRANSPORT INSTALMENTS ONCE.
--
-- `transport_fee_settings.class_schedule_mappings` says which instalments of a
-- fee schedule each class pays transport in. Its own type comment has always
-- read `classId -> scheduleId -> installmentIds`, and the settings screen wrote
-- every entry TWICE — once under the class id and once under the class NAME —
-- on the note that "the pricing grid still reads either".
--
-- It did not need to. Both readers (`slabs-manager` and `billableAxes`) take
-- the id first and fall back to the name, so the second copy was never load
-- bearing. What it bought was two records of one decision, free to drift:
--
--   • Rename a class and the name-keyed half is orphaned — still holding the
--     mapping exactly as it was, still reachable by any reader that misses the
--     id, and invisible on every screen.
--   • The settings grid read `mappings[id]?.[schedule] || mappings[name]?.[schedule]`,
--     which falls back per SCHEDULE rather than per class. A class whose
--     id-keyed entry carried no row for a schedule — which is what unticking
--     every instalment for it produces — dropped through to the name copy and
--     got back the instalments that had just been removed.
--
-- The screen no longer writes the name key and resolves the class before the
-- schedule; `saveTransportFeeSettings` normalises whatever a client posts. This
-- migration is the third part: the rows already written.
--
-- ── Which copy wins ────────────────────────────────────────────────────────
-- The id. It is the record the screen has been maintaining; the name copy is
-- the one that goes stale when a class is renamed. A name matching no live
-- class is DROPPED — it names a class that has been renamed or removed, so the
-- mapping it holds can never be reached, and carrying it forward only preserves
-- the chance of it winning later.
--
-- Nothing is lost where only a name key exists: it is folded onto the class it
-- names, which is the mapping the school actually made.
-- =============================================================================

create or replace function public.normalise_class_schedule_mappings(
  p_school_id uuid,
  p_mappings  jsonb
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  k   text;
  v   jsonb;
  cid uuid;
  out jsonb := '{}'::jsonb;
begin
  if p_mappings is null or jsonb_typeof(p_mappings) <> 'object' then
    return '{}'::jsonb;
  end if;

  -- Ids first, so a name key can never overwrite the live record.
  for k, v in select key, value from jsonb_each(p_mappings) loop
    if exists (
      select 1 from public.classes c
       where c.school_id = p_school_id and c.id::text = k
    ) then
      out := out || jsonb_build_object(k, v);
    end if;
  end loop;

  -- Then names, only where the class has no id-keyed entry already.
  for k, v in select key, value from jsonb_each(p_mappings) loop
    select c.id into cid
      from public.classes c
     where c.school_id = p_school_id and c.name = k
     limit 1;

    if cid is not null and not (out ? cid::text) then
      out := out || jsonb_build_object(cid::text, v);
    end if;
  end loop;

  return out;
end $$;

comment on function public.normalise_class_schedule_mappings(uuid, jsonb) is
  'transport_fee_settings.class_schedule_mappings keyed by class id alone. An '
  'id-keyed entry beats a name-keyed one; a name matching no live class is '
  'dropped. See 0561.';

revoke all on function public.normalise_class_schedule_mappings(uuid, jsonb) from public, anon;
grant execute on function public.normalise_class_schedule_mappings(uuid, jsonb) to authenticated;


/* -------------------------------------------------------------------------- */
/* The rows already written                                                   */
/* -------------------------------------------------------------------------- */
do $$
declare
  r       record;
  v_fixed int := 0;
begin
  for r in
    select ss.school_id,
           ss.features -> 'transport_fee_settings' -> 'class_schedule_mappings' as m
      from public.school_settings ss
     where jsonb_typeof(
             ss.features -> 'transport_fee_settings' -> 'class_schedule_mappings'
           ) = 'object'
  loop
    update public.school_settings
       set features = jsonb_set(
             features,
             '{transport_fee_settings,class_schedule_mappings}',
             public.normalise_class_schedule_mappings(r.school_id, r.m)
           )
     where school_id = r.school_id;
    v_fixed := v_fixed + 1;
  end loop;

  raise notice '0561: normalised class_schedule_mappings for % school(s)', v_fixed;
end $$;


/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_sess   uuid;
  v_c1     uuid;
  v_c2     uuid;
  v_got    jsonb;
begin
  insert into public.schools (name, code) values ('ZZ 0561 probe', 'ZZ0561')
  returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0561', '2020-04-01', '2021-03-31') returning id into v_sess;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'Class 1') returning id into v_c1;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_sess, 'Class 2') returning id into v_c2;

  /*
    The shape the old screen left behind, made to DISAGREE on purpose: the
    id-keyed copy of Class 1 says one instalment, the name-keyed copy says two.
    Class 2 exists only under its name. And a third key names a class that is
    not there any more.
  */
  v_got := public.normalise_class_schedule_mappings(v_school, jsonb_build_object(
    v_c1::text,    jsonb_build_object('sch', jsonb_build_array('i1')),
    'Class 1',     jsonb_build_object('sch', jsonb_build_array('i1', 'i2')),
    'Class 2',     jsonb_build_object('sch', jsonb_build_array('i3')),
    'Class 9',     jsonb_build_object('sch', jsonb_build_array('i9'))
  ));

  if not (v_got ? v_c1::text) then
    raise exception '0561: the id-keyed class was dropped';
  end if;

  -- The ID copy wins, not the name copy that says two instalments.
  if v_got -> v_c1::text -> 'sch' <> jsonb_build_array('i1') then
    raise exception '0561: the stale name-keyed copy beat the id one (got %)',
      v_got -> v_c1::text -> 'sch';
  end if;

  -- A name-only class is folded onto its id rather than lost.
  if v_got -> v_c2::text -> 'sch' <> jsonb_build_array('i3') then
    raise exception '0561: a name-only mapping was not carried onto its class';
  end if;

  -- The names themselves are gone, and so is the class that no longer exists.
  if v_got ? 'Class 1' or v_got ? 'Class 2' or v_got ? 'Class 9' then
    raise exception '0561: a name key survived normalisation (%)', v_got;
  end if;

  if (select count(*) from jsonb_object_keys(v_got)) <> 2 then
    raise exception '0561: expected exactly two class keys, got %', v_got;
  end if;

  -- Nothing at all stays nothing, rather than becoming null.
  if public.normalise_class_schedule_mappings(v_school, null) <> '{}'::jsonb then
    raise exception '0561: a null mapping did not normalise to an empty object';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

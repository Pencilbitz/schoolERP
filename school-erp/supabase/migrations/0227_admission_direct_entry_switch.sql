-- =============================================================================
-- 0227 — one switch over the list of starting points.
--
-- 0082 gave a school the list of stages a new record may START at, and said
-- plainly why it was a list rather than a switch: a school that takes completed
-- applications at the counter has no wish to let anybody create a record
-- already sitting in Evaluation. That reasoning holds and the list stays.
--
-- What it left the school without is the OTHER half of the same decision — the
-- one an office actually makes at the start of an admission season, and again
-- at the end of it:
--
--   "For now, nobody types a record in halfway. Everything comes in as an
--    enquiry and is walked forward."
--
-- Today the only way to say that is to untick every stage but the enquiry, and
-- the untick is destructive in the way that matters: the school's own answer to
-- "which counters do we take completed forms at" is gone, and when direct entry
-- is wanted again somebody has to remember what it used to be. A school that
-- turns a policy off for six weeks should get its configuration back, not a
-- blank card.
--
-- ── So: a switch ABOVE the list, not instead of it ─────────────────────────
-- `direct_entry_enabled` decides whether the list is consulted at all. Off, and
-- `admission_entry_stages()` answers `{enquiry}` for every caller — the New
-- button, the /admission/new route, the create action and the INSERT trigger
-- from 0082 alike, because all four already read that one function. The list
-- itself is untouched and comes back exactly as it was.
--
-- This is the same shape as the intersection 0082 chose over a cross-column
-- CHECK, and for the same reason: the school's preference is preserved and the
-- restriction is applied where the question is asked, so no save on one card
-- has to destroy a preference set on another to get itself through.
--
-- ── Why the default is TRUE ────────────────────────────────────────────────
-- The column is a new veto, and a veto that arrives switched on changes what
-- every existing school accepts without anybody asking for it. A school that
-- ticked Application in 0082 means it: defaulting to `true` means this
-- migration changes no behaviour anywhere, and the off state is only ever
-- reached by somebody deciding it on the card.
--
-- Note that for the vast majority — the schools that never ticked anything —
-- both states are identical anyway, since the list is `{enquiry}` either way.
-- =============================================================================

alter table public.admission_settings
  add column if not exists direct_entry_enabled boolean not null default true;

comment on column public.admission_settings.direct_entry_enabled is
  'Whether entry_stages is consulted at all. False means every new record is '
  'taken as an enquiry, whatever the list says — the list is kept, not '
  'cleared, so switching this back on restores the school''s choice. See 0227.';

/* -------------------------------------------------------------------------- */
/* The one function every caller already reads                                */
/* -------------------------------------------------------------------------- */

-- Unchanged from 0082 apart from the guard: the school's list, intersected with
-- the stages it actually runs, and only when direct entry is switched on. A
-- school with no settings row keeps the answer it has always had.
create or replace function public.admission_entry_stages(p_school_id uuid)
returns text[] language sql stable set search_path = '' as $$
  select case
    when coalesce((select a.direct_entry_enabled
                     from public.admission_settings a
                    where a.school_id = p_school_id), true)
    then coalesce(
      (select array_agg(s.stage order by s.ord)
         from unnest(public.admission_stages()) with ordinality as s(stage, ord)
        where s.stage = any (public.admission_active_stages(p_school_id))
          and s.stage = any (
            coalesce((select a.entry_stages
                        from public.admission_settings a
                       where a.school_id = p_school_id),
                     array['enquiry']))),
      array['enquiry'])
    else array['enquiry']
  end
$$;

comment on function public.admission_entry_stages(uuid) is
  'The stages this school may create a record at, in pipeline order: its '
  'chosen list, intersected with the stages it actually runs — or just '
  '{enquiry} when direct entry is switched off (0227). A school with no '
  'settings row starts records at the enquiry, as every school did before 0082.';

revoke all on function public.admission_entry_stages(uuid) from public, anon;
grant execute on function public.admission_entry_stages(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0227', 'zzp0227')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  -- A school that has configured nothing is unaffected by the new column.
  if public.admission_entry_stages(v_school) <> array['enquiry'] then
    raise exception '0227: a school that has configured nothing starts records at %',
      public.admission_entry_stages(v_school);
  end if;

  /* ---- Switched on: 0082 behaviour, unchanged --------------------------- */
  update public.admission_settings
     set entry_stages = array['enquiry', 'application'],
         direct_entry_enabled = true
   where school_id = v_school;

  if not ('application' = any (public.admission_entry_stages(v_school))) then
    raise exception '0227: a ticked starting point was not offered with direct entry on';
  end if;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Applicant', 'I', 'application');

  /* ---- Switched off: everything lands on the enquiry -------------------- */
  update public.admission_settings
     set direct_entry_enabled = false
   where school_id = v_school;

  if public.admission_entry_stages(v_school) <> array['enquiry'] then
    raise exception '0227: direct entry is off and records may still start at %',
      public.admission_entry_stages(v_school);
  end if;

  -- The trigger from 0082 reads the same function, so the refusal is real and
  -- not merely a button that stopped being drawn.
  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, status)
    values (v_school, v_session, 'Probe Direct', 'I', 'application');
    raise exception '0227: a record was created at application with direct entry off';
  exception when others then
    if sqlerrm not like '%cannot be created at%' then raise; end if;
  end;

  -- The enquiry is never refused, whatever this switch says.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Walk-in', 'I', 'enquiry');

  /* ---- And back on: the list was kept, not cleared ---------------------- */
  update public.admission_settings
     set direct_entry_enabled = true
   where school_id = v_school;

  if not ('application' = any (public.admission_entry_stages(v_school))) then
    raise exception '0227: switching direct entry back on did not restore the chosen starting points';
  end if;

  -- `purge_school` rather than a plain delete: since 0126 a school carries a
  -- fee ledger no delete may touch, and 0128 made this the one supported way
  -- past it. A probe school left behind would be a tenant nobody owns.
  perform public.purge_school(v_school);
  raise notice '0227: the direct-entry switch verified, probe school removed';
end $$;

notify pgrst, 'reload schema';

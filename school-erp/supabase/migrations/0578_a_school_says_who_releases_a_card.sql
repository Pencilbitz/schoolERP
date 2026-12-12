/*
 * 0578 — a school says who releases a report card.
 *
 * ── The question this answers ──────────────────────────────────────────────
 * Releasing results to families was gated on one thing: the `exams:approve`
 * grant. That is a ROLE-level permission, so a school that wanted its class
 * teachers to release their own class's cards had exactly two options, both
 * wrong — grant `exams:approve` to every class teacher, which also hands them
 * the whole school's results and the mark-approval queue; or keep releasing in
 * the office and have thirty teachers queue at one desk.
 *
 * Schools genuinely differ here. A small school's class teacher owns their
 * class end to end; a larger one releases centrally so the figures are checked
 * once. So this is a setting, not a new default, and the default is exactly
 * what every school is running today.
 *
 * ── Where the setting lives ────────────────────────────────────────────────
 * On `exam_approval_settings`, beside the mark-approval policy, because they
 * are the same question asked at two moments — who signs the marks, and who
 * sends the card — and a school setting one will look for the other next to
 * it. One row per school, as before.
 *
 * ── The authority, and why the screen is not it ───────────────────────────
 * `exam_may_publish()` is what actually decides, in the same shape as 0563's
 * `exam_may_key` and `exam_may_approve`: the server action asks it, so a tab
 * left open across a policy change cannot release anything. The screen asks
 * the same question only to decide which buttons to draw.
 */

alter table public.exam_approval_settings
  add column if not exists rc_publish_mode text not null default 'admins_only';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'exam_approval_settings_rc_publish_mode_check'
  ) then
    alter table public.exam_approval_settings
      add constraint exam_approval_settings_rc_publish_mode_check
      check (rc_publish_mode in ('admins_only', 'class_teacher'));
  end if;
end $$;

comment on column public.exam_approval_settings.rc_publish_mode is
  'Who may release report cards to families. admins_only (default) keeps it to '
  'the exams:approve grant, which is what every school ran before 0578. '
  'class_teacher additionally lets the class teacher of a section release that '
  'section''s own cards — and nobody else''s. Read by exam_may_publish().';

/**
 * May the caller release THIS class-section's results?
 *
 * ── Why both a class and a section are taken ──────────────────────────────
 * A run is created for a class and optionally one section. A whole-class run
 * carries no section, and the honest reading of "the class teacher may release
 * it" there is "any section's class teacher may", because the run covers all
 * of them — the same reading `exam_may_key` takes for a whole-class roll.
 */
create or replace function public.exam_may_publish(
  p_class_id uuid,
  p_section_id uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_mode  text;
  v_staff uuid;
begin
  -- No session: the sweeps, the seeds, the service role. Not a teacher.
  if (select auth.uid()) is null then return true; end if;

  -- The office keeps what it had: an administrator, or the exams:approve
  -- grant, releases anything in the school whatever the setting says.
  if public.exam_keys_whole_school() then return true; end if;

  select s.rc_publish_mode into v_mode
    from public.exam_approval_settings s
   where s.school_id = (select public.current_school_id());

  if coalesce(v_mode, 'admins_only') <> 'class_teacher' then return false; end if;

  /*
    A floor under the setting: releasing is still an examination act, so it
    takes at least the module's edit grant. Without this, switching the mode on
    would let ANY signed-in staff member who happens to be a class teacher —
    including one whose role has had Examinations withdrawn — release cards.
  */
  if not public.can_do('exams', 'edit') then return false; end if;

  select s.id into v_staff
    from public.staff s where s.profile_id = (select auth.uid());
  if v_staff is null then return false; end if;

  return exists (
    select 1 from public.sections sec
     where (sec.id = p_section_id
            or (p_section_id is null and sec.class_id = p_class_id))
       and sec.class_id = p_class_id
       and (sec.class_teacher_id = v_staff
            or sec.assistant_class_teacher_id = v_staff));
end $function$;

revoke all on function public.exam_may_publish(uuid, uuid) from public, anon;
grant execute on function public.exam_may_publish(uuid, uuid) to authenticated;

comment on function public.exam_may_publish(uuid, uuid) is
  'Whether the caller may release one class-section''s report cards: the '
  'office always, and the section''s own class teacher when the school has set '
  'rc_publish_mode to class_teacher (0578).';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'exam_approval_settings'
       and column_name = 'rc_publish_mode'
  ) then
    raise exception '0578: rc_publish_mode did not land';
  end if;

  /* The default must be the behaviour every school is already running, or
     this migration quietly changes who may release results. */
  if exists (
    select 1 from public.exam_approval_settings where rc_publish_mode <> 'admins_only'
  ) then
    raise exception '0578: an existing school was moved off admins_only';
  end if;

  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_may_publish';

  if v_def is null then
    raise exception '0578: exam_may_publish was not created';
  end if;
  if v_def not like '%exam_keys_whole_school%' then
    raise exception '0578: exam_may_publish no longer lets the office through';
  end if;
  if v_def not like '%can_do(''exams'', ''edit'')%' then
    raise exception '0578: exam_may_publish lost the examination-grant floor';
  end if;
end $$;

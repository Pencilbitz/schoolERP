-- 0662 — A school switches on only what it bought.
--
-- A school set up from the EduOrbiq CRM is given the modules on its purchase
-- order, and the rest switched off in `features`. The administrator could
-- switch them straight back on at Settings → Localisation → Modules, so the
-- purchase order limited nothing.
--
-- `licensed_modules` is the list the company sold. NULL — every school that
-- was not set up from the CRM, and every school before this — means every
-- module, so nothing changes for them.
--
-- Two rules, held here rather than in the app, because the settings row is
-- written with the administrator's own client and row security lets them
-- write it:
--   1. Only the platform (the service role, or a migration) sets the licence.
--      A signed-in user's change to it is quietly put back.
--   2. A module outside the licence is off, whatever `features` was sent.

alter table public.school_settings
  add column if not exists licensed_modules text[];

comment on column public.school_settings.licensed_modules is
  'Module keys the school bought (set by the EduOrbiq CRM). NULL = every module. '
  'Keys outside it are forced off in features. Writable only by the service role.';

create or replace function public.school_settings_hold_licence()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  -- Mirrors MODULE_CATALOGUE in src/features/settings/modules.ts.
  catalogue constant text[] := array[
    'admissions', 'fees', 'attendance', 'exams', 'timetable', 'communication',
    'transport', 'library', 'inventory', 'payroll', 'front_office',
    'discipline', 'health'
  ];
  key text;
begin
  -- 1. Signed-in users cannot grant themselves a licence, or lift one.
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'UPDATE' then
      new.licensed_modules := old.licensed_modules;
    else
      new.licensed_modules := null;
    end if;
  end if;

  -- 2. What was not bought stays off.
  if new.licensed_modules is not null then
    new.features := coalesce(new.features, '{}'::jsonb);
    foreach key in array catalogue loop
      if not key = any (new.licensed_modules) then
        new.features := new.features || jsonb_build_object(key, false);
      end if;
    end loop;
  end if;

  return new;
end;
$$;

drop trigger if exists school_settings_hold_licence on public.school_settings;
create trigger school_settings_hold_licence
  before insert or update on public.school_settings
  for each row execute function public.school_settings_hold_licence();

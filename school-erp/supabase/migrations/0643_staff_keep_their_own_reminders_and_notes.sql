-- =============================================================================
-- 0643 — a member of staff keeps their own reminders and notes
--
-- ── What is missing ────────────────────────────────────────────────────────
-- The app's staff Planner (mobile/lib/staff_planner.dart) shows one day of the
-- school: the calendar, the date sheet, and the person's own reminders. Those
-- reminders lived in the phone's SharedPreferences, so they were lost with the
-- phone, never followed a teacher to a second device, and could not be shown
-- anywhere else. A day had no place for a free-standing note at all.
--
-- ── The two tables ─────────────────────────────────────────────────────────
--   planner_reminders — something to do on a day, optionally at a time. The
--                       phone rings for it (a local notification, placed by
--                       each device that signs in; nothing server-side sends).
--   planner_notes     — a note pinned to a day: a title, a body, a colour.
--
-- Two tables rather than one with a `kind`: they share an owner and a day and
-- nothing else. A reminder has an hour and a done state; a note has a body and
-- a colour. One table would be half nulls and two sets of checks.
--
-- ── Whose they are ─────────────────────────────────────────────────────────
-- The person's own, in the school this session is standing in — the
-- `notification_preferences_own` rule from 0525, for the same reason: an
-- account is not confined to one school, so "mine" without a school is another
-- tenant's business. No administrator read: a teacher's reminder to herself is
-- not school data, and nothing in the product lists it.
-- =============================================================================

begin;

create table if not exists public.planner_reminders (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,

  /* The day it belongs to, and the minute the phone rings — null is all day. */
  remind_on   date not null,
  remind_at   time,

  title       text not null,
  note        text not null default '',
  is_done     boolean not null default false,
  done_at     timestamptz,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint planner_reminders_title_check check (length(btrim(title)) between 1 and 120),
  constraint planner_reminders_note_check  check (length(note) <= 1000)
);

comment on table public.planner_reminders is
  'A member of staff''s own reminders, one day each, optionally timed (0643). '
  'Own rows only, in the session''s school. The phone rings for them locally.';

create table if not exists public.planner_notes (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  profile_id  uuid not null references public.profiles(id) on delete cascade,

  note_on     date not null,
  title       text not null default '',
  body        text not null default '',
  colour      text not null default 'yellow',

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint planner_notes_title_check  check (length(title) <= 120),
  constraint planner_notes_body_check   check (length(body) <= 4000),
  -- A note with neither a title nor a body is not a note.
  constraint planner_notes_not_empty    check (length(btrim(title)) > 0 or length(btrim(body)) > 0),
  constraint planner_notes_colour_check check (colour in ('yellow', 'green', 'blue', 'pink', 'purple', 'grey'))
);

comment on table public.planner_notes is
  'A member of staff''s own notes, pinned to a day (0643). Own rows only, in '
  'the session''s school.';

-- The only read either table serves: this person's rows in this school, by day.
create index if not exists idx_planner_reminders_owner_day
  on public.planner_reminders (profile_id, school_id, remind_on);
create index if not exists idx_planner_notes_owner_day
  on public.planner_notes (profile_id, school_id, note_on);

drop trigger if exists trg_planner_reminders_touch on public.planner_reminders;
create trigger trg_planner_reminders_touch
  before update on public.planner_reminders
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_planner_notes_touch on public.planner_notes;
create trigger trg_planner_notes_touch
  before update on public.planner_notes
  for each row execute function public.touch_updated_at();

alter table public.planner_reminders enable row level security;
alter table public.planner_notes enable row level security;

drop policy if exists planner_reminders_own on public.planner_reminders;
create policy planner_reminders_own on public.planner_reminders
  for all to authenticated
  using (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()))
  with check (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()));

drop policy if exists planner_notes_own on public.planner_notes;
create policy planner_notes_own on public.planner_notes
  for all to authenticated
  using (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()))
  with check (profile_id = (select auth.uid()) and school_id = (select public.current_school_id()));

-- Nobody signed out reads or writes either.
revoke all on public.planner_reminders from anon;
revoke all on public.planner_notes from anon;
grant select, insert, update, delete on public.planner_reminders to authenticated;
grant select, insert, update, delete on public.planner_notes to authenticated;

commit;

-- ── Self-check ───────────────────────────────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['planner_reminders', 'planner_notes'] loop
    if to_regclass('public.' || t) is null then
      raise exception '0643: % was not created', t;
    end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception '0643: row level security is off on %', t;
    end if;
    if not exists (select 1 from pg_policies
                    where schemaname = 'public' and tablename = t and policyname = t || '_own') then
      raise exception '0643: % has no owner policy', t;
    end if;
    if (select count(*) from pg_policies where schemaname = 'public' and tablename = t) <> 1 then
      raise exception '0643: % has a policy besides its owner''s', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select') then
      raise exception '0643: % is readable signed out', t;
    end if;
  end loop;
end $$;

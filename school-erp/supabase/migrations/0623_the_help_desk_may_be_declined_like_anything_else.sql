/*
  The sixteenth module was never allowed to hold a preference.

  ── What is wrong ──────────────────────────────────────────────────────────
  `notification_preferences_module_check` (0525) lists the fifteen modules that
  existed when it was written. `ALERT_MODULES` has sixteen: 'helpdesk' was added
  afterwards, and the constraint was not.

  Both preference screens derive their rows from the catalogue rather than from
  a hand-kept list — deliberately, so that a new module cannot be forgotten.
  That worked exactly as intended and surfaced a "Help desk" row on
  /settings/profile and on the family's /parent/profile, because
  `helpdesk.ticket_replied` is a live event with a `parents` audience.

  The row renders, the switch moves, and the write is refused:

      23514  new row for relation "notification_preferences"
             violates check constraint "notification_preferences_module_check"

  The screens handle a failed save honestly — the switch springs back and a
  toast says the choice was not saved — so this is not silent. It is simply a
  setting nobody in the product has ever been able to keep: a parent who did not
  want to be told about every reply on their own ticket had no way to say so,
  and the only module whose notices are a back-and-forth conversation is the one
  module that could not be declined.

  ── Why the constraint is restated rather than dropped ─────────────────────
  A CHECK is how this table refuses a module the catalogue has never heard of —
  a typo in a server action, or a stale client posting a module that was renamed
  — so it is worth keeping. It is rebuilt with the full sixteen rather than
  loosened to `text`.

  The existing rows are all drawn from the old fifteen, so there is nothing to
  migrate and the rebuild cannot fail on data already present.
*/

begin;

alter table public.notification_preferences
  drop constraint if exists notification_preferences_module_check;

alter table public.notification_preferences
  add constraint notification_preferences_module_check check (module in (
    'fees','students','attendance','staff','front_office','admission','exams',
    'transport','library','health','discipline','academics','portal',
    'inventory','payroll','helpdesk'
  ));

comment on constraint notification_preferences_module_check
  on public.notification_preferences is
  'The sixteen ALERT_MODULES. 0623 added ''helpdesk'', which had been a module '
  'in the catalogue — and therefore a row on both preference screens — since '
  'before this constraint allowed it to be saved.';

commit;

-- ── Verification ────────────────────────────────────────────────────────────
-- Proves the thing the bug was about: the value the screens post is accepted.
do $$
declare
  v_allowed boolean;
begin
  select pg_get_constraintdef(oid) like '%helpdesk%'
    into v_allowed
    from pg_constraint
   where conrelid = 'public.notification_preferences'::regclass
     and conname = 'notification_preferences_module_check';

  if not coalesce(v_allowed, false) then
    raise exception '0623: the module check still refuses ''helpdesk''';
  end if;

  raise notice '0623: notification_preferences accepts all sixteen modules';
end $$;

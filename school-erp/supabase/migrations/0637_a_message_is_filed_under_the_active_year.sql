-- =============================================================================
-- 0637 — a message is filed under the year the school is working in
--
-- ── What a school saw ────────────────────────────────────────────────────────
-- Demo School 1 has 27-28 as its active year. It sent SMS on 2026-12-02, opened
-- SMS & Notices and the communication dashboard — both open on the active year
-- — and found nothing. The messages were under 2026-27: 0509 files a message
-- under the year whose DATES contain the moment it was sent, and 2 December
-- 2026 is inside 2026-27's dates. The school was told, in effect, that it had
-- sent its messages in a year it had already moved on from.
--
-- ── The rule now ─────────────────────────────────────────────────────────────
-- A message belongs to the year that was ACTIVE when it was written — the year
-- the school says it is working in, the one every screen opens on, and the one
-- a composer is looking at when they press Send. The date decides only for a
-- school with no active year, which keeps 0509's answer where there is no
-- better one.
--
-- 0509's reasoning was that nobody should have to confirm a message's year.
-- That still holds — the year is still stamped by a trigger, not asked for —
-- but the year a school is working in is a fact the school has already stated,
-- and the calendar is only a guess at it.
--
-- ── Only the message tables ──────────────────────────────────────────────────
-- `stamp_academic_session()` is shared: 0547 put help-desk `tickets` on it.
-- This migration gives the four communication tables a stamp of their own
-- instead of changing that one, so tickets keep 0509's rule until somebody
-- decides they should not.
--
-- ── What was already sent ────────────────────────────────────────────────────
-- Nothing recorded WHEN a year became active (`activateSession` writes no audit
-- row), so there is no telling, for an older message, which year was active
-- when it went. Re-filed: messages written since 2026-12-01 (IST) that are not
-- under their school's active year — the school's choice, 2026-12-03. Older
-- history stays where the date put it. A school whose active year is the one
-- containing today is untouched: its rows are already under that year.
--
-- Safe to run twice.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The stamp                                                               */
/* -------------------------------------------------------------------------- */

create or replace function public.stamp_message_session()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.academic_session_id is null and new.school_id is not null then
    new.academic_session_id := coalesce(
      -- One at most: `enforce_single_active_session` (0002).
      (select a.id from public.academic_sessions a
        where a.school_id = new.school_id and a.is_active
        limit 1),
      public.academic_session_on(new.school_id, coalesce(new.created_at, now()))
    );
  end if;
  return new;
end $$;

comment on function public.stamp_message_session() is
  'Files a communication row under the school''s ACTIVE year, falling back to '
  'the year containing its created_at when none is active. A writer that names '
  'a year keeps it. See 0637 (0509 filed by date alone).';

/* -------------------------------------------------------------------------- */
/* 2. The four message tables move to it                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  t text;
begin
  foreach t in array array[
    'communications', 'message_log', 'notifications', 'communication_alert_log'
  ] loop
    execute format('drop trigger if exists trg_%s_academic_session on public.%I', t, t);
    execute format(
      'create trigger trg_%s_academic_session before insert on public.%I
         for each row execute function public.stamp_message_session()', t, t);

    execute format(
      'comment on column public.%I.academic_session_id is %L', t,
      'The academic year this row is filed under: the school''s active year when '
      'it was written, or the year containing created_at for a school with none '
      'active. Stamped on insert by stamp_message_session(). See 0509, 0637.');
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 3. This month's messages, re-filed under the active year                   */
/*                                                                            */
/* `message_log` is partitioned by `created_at` (0424); the bound keeps the    */
/* update inside December's partition. Changing only `academic_session_id`     */
/* trips none of the communications guards (0303), which watch status and      */
/* approval.                                                                  */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_since constant timestamptz := timestamptz '2026-12-01 00:00:00 Asia/Kolkata';
  t text;
  v_moved bigint;
begin
  foreach t in array array[
    'communications', 'message_log', 'notifications', 'communication_alert_log'
  ] loop
    execute format(
      'update public.%I r
          set academic_session_id = a.id
         from public.academic_sessions a
        where a.school_id = r.school_id
          and a.is_active
          and r.created_at >= $1
          and r.academic_session_id is distinct from a.id', t)
      using v_since;
    get diagnostics v_moved = row_count;
    raise notice '0637: % — % row(s) since 2026-12-01 moved to their school''s active year', t, v_moved;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 4. Self-check                                                              */
/*                                                                            */
/* Two claims: nothing written since 1 December is left off its school's       */
/* active year, and a fresh insert lands on the active year unasked. The probe */
/* row is written inside a block that is then rolled back, so no notification  */
/* survives the check — not even for an instant anybody could see.             */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_since constant timestamptz := timestamptz '2026-12-01 00:00:00 Asia/Kolkata';
  t        text;
  v_left   bigint;
  v_school uuid;
  v_active uuid;
  v_got    uuid;
begin
  foreach t in array array[
    'communications', 'message_log', 'notifications', 'communication_alert_log'
  ] loop
    execute format(
      'select count(*) from public.%I r
         join public.academic_sessions a on a.school_id = r.school_id and a.is_active
        where r.created_at >= $1 and r.academic_session_id is distinct from a.id', t)
      into v_left using v_since;
    if v_left > 0 then
      raise exception '0637 FAILED: % row(s) in % since 2026-12-01 are not under the active year',
        v_left, t;
    end if;
  end loop;

  select a.school_id, a.id into v_school, v_active
    from public.academic_sessions a
   where a.is_active
     and exists (select 1 from public.profiles p where p.school_id = a.school_id)
   limit 1;

  if v_school is null then
    raise notice '0637: no school has an active year and a profile — stamp not exercised';
    return;
  end if;

  begin
    insert into public.notifications (school_id, user_id, title, kind)
    select v_school, p.id, 'zz-0637 stamp probe', 'info'
      from public.profiles p where p.school_id = v_school limit 1
    returning academic_session_id into v_got;
    raise exception 'zz-0637-rollback';
  exception when others then
    if sqlerrm <> 'zz-0637-rollback' then
      raise;
    end if;
  end;

  if v_got is distinct from v_active then
    raise exception '0637 FAILED: a new message was filed under %, expected the active year %',
      v_got, v_active;
  end if;

  raise notice '0637: a new message files itself under its school''s active year';
end $$;

notify pgrst, 'reload schema';

/*
 * 0361 — attendance on a report card.
 *
 * Every printed card a school arrives with carries "Attendance 205 / 220", and
 * nothing in the report card path could reach the attendance module. The marks
 * were one table away with no reader, exactly as the subject components were.
 *
 * ── Why an RPC and not a select ─────────────────────────────────────────────
 * A class of forty over a 220-day year is 8,800 rows. PostgREST caps an
 * unranged select at a thousand, so reading the register and counting it in
 * TypeScript would silently report a fraction of the year — the same failure
 * 0356 fixed on the assessment list, where the last exam reported 280 of its
 * 360 marks. This returns one row per child.
 *
 * ── The arithmetic is NOT invented here ─────────────────────────────────────
 * `src/features/attendance/register-data.ts` already defines it, on screen,
 * for the register a school reconciles against:
 *
 *     attended = present + late            a child marked late was in the room
 *     working  = present + late + absent + leave
 *     %        = attended / working
 *
 * `holiday` is excluded from both sides. Leave counts against the percentage
 * and is reported separately, because "away with permission" and "did not turn
 * up" are different conversations even though they are one figure in the total.
 *
 * A second definition of "attendance percentage" is how a card and the register
 * come to disagree about the same child in the same week, so this composes that
 * rule rather than restating it.
 *
 * ── Why a working day is a day that was MARKED ──────────────────────────────
 * There is no calendar of teaching days to check against. Counting every date
 * would make a Sunday an absence and a fortnight's closure a room full of
 * defaulters. And each child's window opens at their admission date, so a
 * November joiner does not read as 8% for the year — `register-data.ts` makes
 * both points at length and this follows them.
 *
 * SECURITY INVOKER: `attendance` has its own scope-aware policy, and a class
 * teacher's figures should describe the classes they can see — the same choice
 * 0356 made for the mark counts.
 */

create or replace function public.exam_card_attendance(
  p_class_id uuid,
  p_section_id uuid default null,
  p_from date default null,
  p_to date default null
)
returns table (
  student_id uuid,
  present_days integer,
  absent_days integer,
  leave_days integer,
  working_days integer
)
language sql
stable
security invoker
set search_path to ''
as $$
  select
    a.student_id,
    -- Late is present: the child was in the room.
    count(*) filter (where a.status in ('present', 'late'))::int    as present_days,
    count(*) filter (where a.status = 'absent')::int                as absent_days,
    count(*) filter (where a.status = 'leave')::int                 as leave_days,
    count(*) filter (where a.status <> 'holiday')::int              as working_days
  from public.attendance a
  join public.students s on s.id = a.student_id
  where a.class_id = p_class_id
    and (p_section_id is null or a.section_id = p_section_id)
    and (p_from is null or a.date >= p_from)
    and (p_to   is null or a.date <= p_to)
    /*
      Not counted against a child before they arrived. Without this a November
      joiner reads as a defaulter for the whole year, and the card says the
      school has a crisis rather than a new pupil.
    */
    and (s.date_of_admission is null or a.date >= s.date_of_admission)
  group by a.student_id
$$;

grant execute on function public.exam_card_attendance(uuid, uuid, date, date) to authenticated;

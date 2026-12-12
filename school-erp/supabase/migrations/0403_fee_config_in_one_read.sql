/*
 * The fee module's configuration, in ONE read.
 *
 * ── The cost this exists to remove ─────────────────────────────────────────
 * `loadClassDues()` — the dues register, and the heaviest screen in the
 * product — issued 61 database calls for one page. Measured 2026-09-16 against
 * a production build, on a platform whose whole ceiling is ~220 PostgREST calls
 * a second shared by every tenant.
 *
 * Eleven of those calls are not about the class at all. They are the school's
 * fee CONFIGURATION — the heads, their category mappings, the price grid, the
 * fines and everything hanging off them, the year's dates and the module's
 * settings. The same eleven answers, read again for every class a clerk opens,
 * and read again by every other screen in the module.
 *
 * Worse, they were two waves rather than one: `fee_fine_targets`, `_slabs` and
 * `_heads` are keyed on the ids that come back from `fee_fines`, so the second
 * group could not be issued until the first had returned. Inside one statement
 * that dependency is a join and costs nothing.
 *
 * ── What it deliberately does NOT do ───────────────────────────────────────
 * It moves no arithmetic. Every sum, proration, concession and fine
 * calculation stays exactly where it is, in `student-fee-data.ts`, under
 * `ci:money`'s guard. This function only fetches — the same rows, the same
 * columns, in the same shapes the loader already destructures — so the change
 * is in the number of round trips and in nothing else.
 *
 * It also carries nothing student-scoped. Concessions, receipts and waivers are
 * read per class as before, because those ARE about the children on screen.
 *
 * ── Why `security invoker` ─────────────────────────────────────────────────
 * Deliberately not definer. These eleven reads were subject to RLS a moment
 * ago and they must stay subject to it, row for row — a definer here would be
 * precisely ADR-0287's hole, since the function takes a session and a class id
 * and would otherwise answer about whichever ones it was handed. Invoker means
 * the policies decide, exactly as they did when this was eleven selects.
 */

create or replace function public.fee_config(
  p_session_id uuid,
  p_class_id   uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path to 'public'
as $function$
  with fines as (
    select f.* from public.fee_fines f
     where f.is_active and f.archived_at is null
  )
  select jsonb_build_object(
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name))
        from public.student_fee_categories c), '[]'::jsonb),

    /* Scoped to the class when one is given, because the price grid is
       per class. A null class means "every structure this year", which is what
       the module-wide screens ask for. */
    'structures', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'category_id', s.category_id))
        from public.fee_structures s
       where s.academic_session_id = p_session_id
         and (p_class_id is null or s.class_id = p_class_id)), '[]'::jsonb),

    'types', coalesce((
      select jsonb_agg(to_jsonb(t.*)) from public.fee_types t), '[]'::jsonb),

    'type_categories', coalesce((
      select jsonb_agg(jsonb_build_object('fee_type_id', tc.fee_type_id, 'category_id', tc.category_id))
        from public.fee_type_categories tc), '[]'::jsonb),

    'session', (
      select jsonb_build_object('start_date', a.start_date, 'end_date', a.end_date)
        from public.academic_sessions a where a.id = p_session_id),

    'fines', coalesce((select jsonb_agg(to_jsonb(f.*)) from fines f), '[]'::jsonb),

    /* The three that used to wait for the ids above. A join, not a wave. */
    'fine_targets', coalesce((
      select jsonb_agg(to_jsonb(t.*))
        from public.fee_fine_targets t
        join fines f on f.id = t.fine_id
       where t.academic_session_id = p_session_id), '[]'::jsonb),

    'fine_slabs', coalesce((
      select jsonb_agg(to_jsonb(s.*) order by s.from_day)
        from public.fee_fine_slabs s
        join fines f on f.id = s.fine_id), '[]'::jsonb),

    'fine_heads', coalesce((
      select jsonb_agg(to_jsonb(h.*))
        from public.fee_fine_heads h
        join fines f on f.id = h.fine_id), '[]'::jsonb),

    'fine_due_dates', coalesce((
      select jsonb_agg(to_jsonb(d.*)) from public.fee_fine_due_dates d), '[]'::jsonb),

    'settings', (
      select jsonb_build_object('options', s.options, 'tax', s.tax)
        from public.fee_settings s limit 1)
  );
$function$;

comment on function public.fee_config(uuid, uuid) is
  'The school''s fee configuration — heads, categories, price grid, fines and '
  'settings — in one read instead of eleven, for loaders that were paying two '
  'sequential waves of them per page (0403). Security INVOKER: RLS decides, '
  'exactly as it did when this was eleven selects. Carries nothing '
  'student-scoped and no arithmetic; see @/features/fees/student-fee-data.';

grant execute on function public.fee_config(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Every key the loader destructures must be present, and the array-valued     */
/* ones must be arrays rather than null — the loader does `?? []` but a key    */
/* that vanished entirely would be a silent empty screen.                      */
/* -------------------------------------------------------------------------- */
do $$
declare
  result jsonb;
  missing text;
begin
  select public.fee_config(null, null) into result;

  if result is null then
    raise exception '0403: fee_config() returned NULL rather than an object';
  end if;

  select string_agg(k, ', ')
    into missing
    from unnest(array['categories','structures','types','type_categories','session',
                      'fines','fine_targets','fine_slabs','fine_heads',
                      'fine_due_dates','settings']) k
   where not (result ? k);

  if missing is not null then
    raise exception '0403: fee_config() is missing key(s): %', missing;
  end if;

  select string_agg(k, ', ')
    into missing
    from unnest(array['categories','structures','types','type_categories','fines',
                      'fine_targets','fine_slabs','fine_heads','fine_due_dates']) k
   where jsonb_typeof(result -> k) <> 'array';

  if missing is not null then
    raise exception '0403: these must be arrays, never null: %', missing;
  end if;
end $$;

-- =============================================================================
-- 0231 — the age refusal says what the range actually is.
--
-- 0081 built the age check and enforced it on the enquiry itself, which is the
-- right place: an age that is wrong is wrong the moment the record is created,
-- and waiting for the stage change means the school has already taken a fee
-- from a family it was never going to admit.
--
-- What it did not do is tell anybody what the rule was. The refusal reads:
--
--     This date of birth is outside the age range set for Nursery.
--
-- Every word of that is true and none of it is useful. The person reading it —
-- a parent on a phone, or a clerk with a queue at the counter — now knows only
-- that the date they typed is wrong. They do not know whether it is a year out
-- or a day out, whether the child is too old or too young, or what date would
-- have worked. The available responses are to guess, or to ring the school and
-- ask somebody to open Settings.
--
-- ── What it says now ───────────────────────────────────────────────────────
--     Nursery takes children born on or after 01 Apr 2020 and on or before
--     31 Mar 2021. The date entered, 12 Jun 2019, is outside that.
--
-- and in age mode, where the school states an age rather than a window:
--
--     Nursery takes children aged 5 to 6 as on 01 Apr 2026. This child would
--     be 7 years 2 months.
--
-- Both name the rule and the value that broke it, in that order, because the
-- reader is holding a birth certificate and needs to know which of the two to
-- doubt. The one-sided cases are worded as one-sided rather than padded with a
-- null: a school that set only a lower bound has not said anything about how
-- old is too old, and the message should not imply that it has.
--
-- ── Why the message is built here and not in the application ───────────────
-- This is the only place that sees every write. The office form, the public
-- form, a bulk import and a screen written next year all end up at this
-- trigger, and a message assembled in one of them is a message the other three
-- do not have. The forms DO now show the range before submitting — that is what
-- the `portal_config` change below is for — but that is a courtesy in front of
-- the rule, not the rule, and the sentence a refusal produces has to stand on
-- its own for the caller that never rendered a form at all.
--
-- ── The second half: the public form can now show the range up front ───────
-- `portal_config` returns the school's classes to an anonymous parent. Each one
-- now carries its own age window, and only when the school has actually
-- switched the check on — a range that is not being enforced is not a rule, and
-- publishing it would have the form refuse dates the database happily accepts.
--
-- The return SHAPE is unchanged: the fields are added inside each object in the
-- existing `classes` array, so every existing caller keeps working and the one
-- that wants the window reaches one level further in. `options` already comes
-- back, and it carries `age_mode`, `age_reference` and `age_reference_date`, so
-- the form has everything it needs to say the rule in the same words the
-- trigger would.
--
-- Nothing about what is ACCEPTED changes in this migration. `admission_age_ok`
-- is untouched; a date that was refused yesterday is refused today, with a
-- sentence somebody can act on.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* The refusal                                                                */
/* -------------------------------------------------------------------------- */

/**
 * An age as a school writes it: `5`, not `5.00`, and `5.5` when it means it.
 *
 * `min_age` is `numeric(4,2)` because a school may admit at five and a half,
 * and `to_char(5.00, 'FM9990.99')` renders that as `5.` — the trailing point
 * `FM` leaves behind once it has dropped the zeros. A message that says
 * "aged 5. to 6." reads as a typo in the product, which is the opposite of the
 * confidence a refusal needs.
 */
create or replace function public.trim_age(p_value numeric)
returns text language sql immutable set search_path = '' as $$
  select rtrim(rtrim(to_char(p_value, 'FM9990.99'), '0'), '.')
$$;

revoke all on function public.trim_age(numeric) from public;
grant execute on function public.trim_age(numeric) to anon, authenticated;

create or replace function public.guard_enquiry_age()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_on     boolean;
  v_ok     boolean;
  v_class  uuid;
  v_row    public.admission_age_criteria%rowtype;
  v_opts   jsonb;
  v_mode   text;
  v_ref    date;
  v_rule   text;
  v_actual text;
  v_years  int;
  v_months int;
begin
  select coalesce(a.options, '{}'::jsonb) into v_opts
    from public.admission_settings a where a.school_id = new.school_id;

  v_on := coalesce((v_opts->>'age_criteria')::boolean, false);
  if not v_on then return new; end if;

  -- The enquiry names its class in words; the criteria are keyed on the class
  -- itself, so it is resolved within the session the enquiry belongs to.
  select c.id into v_class
    from public.classes c
   where c.academic_session_id = new.academic_session_id
     and c.name = new.class_applied
   limit 1;

  v_ok := public.admission_age_ok(new.school_id, v_class, new.dob);

  -- Null is no opinion: no criteria for this class, or no date of birth.
  if v_ok is not false then return new; end if;

  -- Past this point the record IS being refused, so the row is read a second
  -- time purely to say why. Deliberately not folded into `admission_age_ok`:
  -- that function answers yes/no for callers that only want the answer, and it
  -- is on the happy path of every insert. This costs one lookup on the rare
  -- write that is about to fail anyway.
  select * into v_row
    from public.admission_age_criteria
   where school_id = new.school_id and class_id = v_class;

  v_mode := coalesce(v_opts->>'age_mode', 'dob');

  if v_mode = 'dob' then
    v_rule := case
      when v_row.dob_from is not null and v_row.dob_to is not null then
        format('born on or after %s and on or before %s',
               to_char(v_row.dob_from, 'DD Mon YYYY'), to_char(v_row.dob_to, 'DD Mon YYYY'))
      when v_row.dob_from is not null then
        format('born on or after %s', to_char(v_row.dob_from, 'DD Mon YYYY'))
      else
        format('born on or before %s', to_char(v_row.dob_to, 'DD Mon YYYY'))
    end;
    v_actual := format('The date entered, %s, is outside that.',
                       to_char(new.dob, 'DD Mon YYYY'));
  else
    v_ref := case
               when coalesce(v_opts->>'age_reference', 'today') = 'date'
                    and nullif(v_opts->>'age_reference_date', '') is not null
               then (v_opts->>'age_reference_date')::date
               else current_date
             end;

    v_rule := case
      when v_row.min_age is not null and v_row.max_age is not null then
        format('aged %s to %s as on %s',
               public.trim_age(v_row.min_age),
               public.trim_age(v_row.max_age),
               to_char(v_ref, 'DD Mon YYYY'))
      when v_row.min_age is not null then
        format('aged %s or over as on %s',
               public.trim_age(v_row.min_age), to_char(v_ref, 'DD Mon YYYY'))
      else
        format('aged %s or under as on %s',
               public.trim_age(v_row.max_age), to_char(v_ref, 'DD Mon YYYY'))
    end;

    -- Years and whole months, which is the resolution the check itself has:
    -- `admission_age_ok` compares years + months/12 and looks no finer.
    v_years  := extract(year  from age(v_ref, new.dob));
    v_months := extract(month from age(v_ref, new.dob));
    v_actual := format('This child would be %s year%s%s.',
                       v_years,
                       case when v_years = 1 then '' else 's' end,
                       case when v_months = 0 then ''
                            else format(' %s month%s', v_months,
                                        case when v_months = 1 then '' else 's' end)
                       end);
  end if;

  raise exception '% takes children %. %', new.class_applied, v_rule, v_actual
    using hint = 'Check the date of birth, choose a different class, or change '
                 'the range under Settings → Age criteria.';
end $$;

comment on function public.guard_enquiry_age() is
  'Refuses an enquiry whose date of birth is outside the class''s age range, '
  'naming the range and the value that broke it (0231).';

/* -------------------------------------------------------------------------- */
/* The public form can say the rule before the parent submits                 */
/* -------------------------------------------------------------------------- */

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
      select jsonb_agg(
               jsonb_build_object('id', c.id, 'name', c.name)
               -- Merged in rather than nested, so a caller that never asked for
               -- an age window sees the object it has always seen.
               || case
                    when coalesce((a.options->>'age_criteria')::boolean, false)
                         and ac.class_id is not null
                    then jsonb_build_object(
                           'dob_from', ac.dob_from,
                           'dob_to',   ac.dob_to,
                           'min_age',  ac.min_age,
                           'max_age',  ac.max_age)
                    else '{}'::jsonb
                  end
               order by c.sort_order, c.name)
        from public.classes c
        left join public.admission_age_criteria ac
               on ac.class_id = c.id and ac.school_id = s.id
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
  'available: portal off, school inactive, or today outside the open window. '
  'Each class carries its age window when the school enforces one (0231).';

revoke all on function public.portal_config(uuid) from public;
grant execute on function public.portal_config(uuid) to anon, authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_msg     text;
  v_classes jsonb;
begin
  insert into public.schools (name, code) values ('zz-probe-0231', 'zzp0231')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active, admission_enabled)
    values (v_school, '2026-27', true, true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name, admission_open)
    values (v_school, v_session, 'Nursery', true) returning id into v_class;

  update public.admission_settings
     set portal_enabled = true,
         options = jsonb_build_object('age_criteria', true, 'age_mode', 'dob')
   where school_id = v_school;

  insert into public.admission_age_criteria (school_id, class_id, dob_from, dob_to)
    values (v_school, v_class, date '2020-04-01', date '2021-03-31');

  -- ── The refusal names both ends and the date that broke it ──────────────
  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, phone, class_applied, dob)
      values (v_school, v_session, 'Probe', '9000000000', 'Nursery', date '2019-06-12');
    raise exception '0231: an out-of-range date of birth was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like '%an out-of-range date of birth was accepted%' then raise; end if;
    if v_msg not like '%01 Apr 2020%' then
      raise exception '0231: the refusal did not name the lower bound: %', v_msg;
    end if;
    if v_msg not like '%31 Mar 2021%' then
      raise exception '0231: the refusal did not name the upper bound: %', v_msg;
    end if;
    if v_msg not like '%12 Jun 2019%' then
      raise exception '0231: the refusal did not name the date entered: %', v_msg;
    end if;
  end;

  -- ── A date inside the window still goes in ──────────────────────────────
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, phone, class_applied, dob)
    values (v_school, v_session, 'Probe ok', '9000000001', 'Nursery', date '2020-09-01');

  -- ── Age mode names the age, the reference date and the child's own age ──
  update public.admission_settings
     set options = jsonb_build_object('age_criteria', true, 'age_mode', 'age',
                                      'age_reference', 'date',
                                      'age_reference_date', '2026-04-01')
   where school_id = v_school;
  update public.admission_age_criteria
     set min_age = 5, max_age = 6 where school_id = v_school;

  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, phone, class_applied, dob)
      values (v_school, v_session, 'Probe old', '9000000002', 'Nursery', date '2019-02-01');
    raise exception '0231: an over-age child was accepted';
  exception when others then
    get stacked diagnostics v_msg = message_text;
    if v_msg like '%an over-age child was accepted%' then raise; end if;
    if v_msg not like '%aged 5 to 6%' then
      raise exception '0231: the refusal did not name the age range: %', v_msg;
    end if;
    if v_msg not like '%01 Apr 2026%' then
      raise exception '0231: the refusal did not name the reference date: %', v_msg;
    end if;
    if v_msg not like '%7 years 2 months%' then
      raise exception '0231: the refusal did not name the child''s age: %', v_msg;
    end if;
  end;

  -- ── The public form is handed the window, inside the class object ───────
  update public.admission_settings
     set options = jsonb_build_object('age_criteria', true, 'age_mode', 'dob')
   where school_id = v_school;

  select classes into v_classes from public.portal_config(v_school);
  if v_classes->0->>'name' is distinct from 'Nursery' then
    raise exception '0231: portal_config stopped returning classes: %', v_classes;
  end if;
  if v_classes->0->>'dob_from' is distinct from '2020-04-01' then
    raise exception '0231: portal_config did not carry the age window: %', v_classes;
  end if;

  -- ── With the check off, the window is not published ─────────────────────
  update public.admission_settings
     set options = jsonb_build_object('age_criteria', false)
   where school_id = v_school;

  select classes into v_classes from public.portal_config(v_school);
  if v_classes->0 ? 'dob_from' then
    raise exception '0231: an unenforced window was published to the form: %', v_classes;
  end if;

  raise notice '0231: age refusals name the range, and the form is told it.';
  -- `purge_school` rather than a plain delete: since 0126 a school carries a
  -- fee ledger no delete may touch, and 0128 made this the one supported way
  -- past it. A probe school left behind would be a tenant nobody owns.
  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';

/*
 * 0364 — the six tokens 0363's list was short of, and why it was short.
 *
 * 0363 built the vocabulary from a complete tenant. It turned out not to be
 * complete: `seed_school_defaults` — called by the school-created trigger —
 * ALSO inserts merge fields, and it holds six the migrations never gave to the
 * older tenants. So DEMO had 205 and a freshly created school had 211, with the
 * two lists disagreeing in both directions.
 *
 * That is the same fault 0363 set out to fix, one layer down: two functions
 * owning one vocabulary. The six are added here, which makes
 * `seed_template_merge_fields` a strict SUPERSET of what `seed_school_defaults`
 * inserts — so whichever runs first, every school ends on the same 211, and the
 * order of the triggers stops mattering.
 *
 * ── Read this before adding a token ─────────────────────────────────────────
 * `seed_school_defaults` still carries its own copy. It is now harmless — every
 * token it inserts is in the list below and both use `on conflict do nothing` —
 * but it is a second list, and a token added THERE and not here would start the
 * drift again. Add tokens to `seed_template_merge_fields` and nowhere else.
 * Removing the block from `seed_school_defaults` is the right follow-up; it is
 * not done here because that function seeds a good deal more than merge fields
 * and rewriting it belongs in its own change.
 */

create or replace function public.seed_template_merge_fields_extra(p_school_id uuid)
returns void
language sql
security definer
set search_path to ''
as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Student-Personal-Details', 'Roll No',       'roll_no',       'roll_no',        3),
    (p_school_id, 'Student-Personal-Details', 'Class',         'class_name',    'class_name',     4),
    (p_school_id, 'Student-Personal-Details', 'Aadhaar No',    'aadhaar_no',    'aadhaar_no',     9),
    (p_school_id, 'Parent-Contact-Details',   'Guardian Name', 'guardian_name', 'guardian_name', 22),
    (p_school_id, 'Parent-Contact-Details',   'Mobile',        'mobile',        'mobile',        23),
    (p_school_id, 'Parent-Contact-Details',   'Father Mobile', 'father_mobile', 'father_mobile', 25)
  on conflict (school_id, token) do nothing;
$$;

/* Folded into the one entry point, so callers still have a single function. */
create or replace function public.on_school_created_tokens()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.seed_template_merge_fields(new.id);
  perform public.seed_template_merge_fields_extra(new.id);
  perform public.seed_signatory_tokens(new.id);
  return new;
end $$;

do $$
declare v_school uuid;
begin
  for v_school in select id from public.schools loop
    perform public.seed_template_merge_fields(v_school);
    perform public.seed_template_merge_fields_extra(v_school);
  end loop;

  raise notice 'Vocabulary sizes now: %',
    (select string_agg(distinct n::text, ', ')
       from (select count(*) n from public.template_merge_fields group by school_id) x);
end $$;

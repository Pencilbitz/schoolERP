-- =============================================================================
-- 0066 — SIGNATORY AND ADDRESS TOKENS.
--
-- Fee Settings → General now holds who signs a fee certificate, and whether
-- the family's address is printed. Both reach a document as merge tokens, and
-- the designer's field palette is read from `template_merge_fields` — so a
-- token the palette does not list is one a school can only use if somebody
-- tells them it exists.
--
-- Backfilled for every existing school as well as added to the seed, because a
-- palette that only new schools get is the same problem one migration later.
-- =============================================================================

insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, v.category, v.label, v.token, v.source_key, v.sort_order
  from public.schools s
 cross join (values
   ('School-Details', 'Signatory Name',      'signatory_name',  'signatory_name',  42),
   ('School-Details', 'Signatory Designation', 'signatory_role', 'signatory_role', 43),
   ('Parent-Contact-Details', 'Student Address', 'student_address', 'student_address', 28)
 ) as v(category, label, token, source_key, sort_order)
 on conflict (school_id, token) do nothing;

-- And for schools created from here on.
create or replace function public.seed_signatory_tokens(p_school_id uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'School-Details', 'Signatory Name',        'signatory_name',  'signatory_name',  42),
    (p_school_id, 'School-Details', 'Signatory Designation', 'signatory_role',  'signatory_role',  43),
    (p_school_id, 'Parent-Contact-Details', 'Student Address', 'student_address', 'student_address', 28)
  on conflict (school_id, token) do nothing;
$$;

revoke all on function public.seed_signatory_tokens(uuid) from public, anon;
grant execute on function public.seed_signatory_tokens(uuid) to authenticated;

-- Fired on insert, composed alongside 0009's and 0010's own seed triggers
-- rather than folded into them, so the three migrations stay independently
-- replayable — the pattern 0010 established and gave its reason for.
create or replace function public.on_school_created_tokens()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_signatory_tokens(new.id);
  return new;
end $$;

drop trigger if exists trg_school_signatory_tokens on public.schools;
create trigger trg_school_signatory_tokens after insert on public.schools
  for each row execute function public.on_school_created_tokens();

do $$
declare
  v_missing int;
begin
  select count(*) into v_missing
    from public.schools s
   where not exists (
     select 1 from public.template_merge_fields f
      where f.school_id = s.id and f.token = 'signatory_name'
   );

  if v_missing > 0 then
    raise exception '0066: % schools cannot see the signatory token', v_missing;
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_school_signatory_tokens') then
    raise exception '0066: a new school would not get the signatory token';
  end if;
end $$;

notify pgrst, 'reload schema';

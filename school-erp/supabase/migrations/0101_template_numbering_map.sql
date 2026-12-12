-- =============================================================================
-- 0101 — THE NUMBERING CHOSEN WHERE THE DESIGN IS MADE.
--
-- ── What 0094 left one-sided ───────────────────────────────────────────────
-- Since 0094 a document type may run several named series, and a run claims the
-- documents it numbers through `number_series_targets` — by design, by class, by
-- fee head, by student fee category. All of that is set on ONE screen: Settings
-- → Document numbering, which is reached with the `settings` grant.
--
-- The person who makes the design is not that person. A clerk who lays out a
-- bonafide certificate holds `admission_forms`; a bursar who builds a challan
-- holds `fees`. Neither can open the numbering screen, so neither can say which
-- run their new design belongs on — and the design they just created silently
-- falls to the default run, which is right often enough that nobody notices the
-- times it is wrong.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- The same mapping, readable and writable from the gallery the design lives in,
-- under the grant that gallery already answers to:
--
--   `template_series_doc_type`  which series numbers a design of this kind —
--                               the SQL copy of SERIES_FOR_TEMPLATE_KIND.
--   `template_page_key`         the grant that kind's gallery answers to — the
--                               SQL copy of PAGE_FOR_KIND.
--   `template_number_runs`      the runs a design of this kind may be put on,
--                               with what each would produce.
--   `template_number_claims`    which run currently claims each design.
--   `set_template_series`       put this design on that run, or back on the
--                               default one.
--
-- Nothing here invents a second mechanism. A claim written from the gallery is
-- the same `number_series_targets` row the numbering screen writes, resolved by
-- the same `resolve_number_series`, so the two screens are two windows onto one
-- fact rather than two settings that can disagree.
--
-- ── The two copies, and why they are guarded rather than avoided ───────────
-- `template_series_doc_type` and `template_page_key` restate maps that already
-- exist in TypeScript. They have to exist here: a definer function cannot ask
-- the application which grant to check, and a function that checked the wrong
-- one would hand the person who designs letters the power to renumber the fee
-- book. G14 round-trips both maps through these functions so a kind added to
-- one copy and not the other fails CI rather than production.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No cleanup of targets when a design is deleted. 0094 chose that on purpose —
-- "a target whose row is gone simply stops matching" — and removing the orphan
-- would do the opposite of what it looks like: a run claiming {this design, and
-- Class V} would stop claiming one design and start claiming EVERY design in
-- Class V. A claim that quietly widens is worse than one that quietly lapses.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The two maps the application already holds, in the form SQL can use     */
/* -------------------------------------------------------------------------- */

-- Which document type numbers a design of this kind.
--
-- Null for a design nothing counts: an identity card and a report card are
-- printed, not issued, and an admission form carries a number that belongs to
-- the enquiry rather than to the paper.
--
-- Must agree with SERIES_FOR_TEMPLATE_KIND, built from `templateKinds` in
-- src/features/numbering/catalogue.ts.
create or replace function public.template_series_doc_type(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
           when 'letter'               then 'letter'
           when 'transfer_certificate' then 'transfer_certificate'
           when 'receipt'              then 'receipt'
           when 'fee_challan'          then 'challan'
           when 'fee_paid_certificate' then 'fee_paid_certificate'
           when 'fee_due_certificate'  then 'fee_due_certificate'
           when 'staff_letter'         then 'staff_letter'
         end;
$$;

comment on function public.template_series_doc_type(text) is
  'Which number series numbers a design of this kind. The SQL copy of '
  'SERIES_FOR_TEMPLATE_KIND; G14 checks the two agree. See 0101.';

grant execute on function public.template_series_doc_type(text) to authenticated;

-- The grant a design of this kind answers to.
--
-- Must agree with PAGE_FOR_KIND in src/features/templates/actions.ts — the same
-- map, for the same reason it exists there: a receipt is the bursar's paper and
-- an experience certificate is the staff office's, and neither belongs to
-- whoever designs the children's letters.
create or replace function public.template_page_key(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case
           when p_kind in ('receipt', 'fee_paid_certificate',
                           'fee_due_certificate', 'fee_challan') then 'fees'
           when p_kind in ('staff_letter', 'staff_id_card')      then 'staff'
           else 'admission_forms'
         end;
$$;

comment on function public.template_page_key(text) is
  'The page grant a design of this kind answers to. The SQL copy of '
  'PAGE_FOR_KIND; G14 checks the two agree. See 0101.';

grant execute on function public.template_page_key(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The runs a design may be put on                                         */
/* -------------------------------------------------------------------------- */

-- Every named run of the series that numbers this kind of design.
--
-- The default run is deliberately absent: it is not something a design is put
-- ON, it is where a design falls when no run claims it, and offering it as a
-- choice alongside the others would invite somebody to "select" it and expect a
-- row to be written. The gallery offers it as the empty choice instead.
--
-- `claims` is how many OTHER things the run already claims — designs, classes,
-- fee heads, categories. A school moving a design onto a run wants to know it
-- is joining something rather than founding it, and a run that also claims two
-- classes will not number this design for a child in a third.
--
-- Definer, and gated on the grant the design's own gallery answers to: the
-- series lives under `settings`, which the person laying out the certificate
-- does not hold and does not need in order to say which register it is filed in.
create or replace function public.template_number_runs(
  p_school_id uuid, p_kind text, p_template_id uuid default null)
returns table (id uuid, name text, sort_order int, preview text, claims int)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_doc      text := public.template_series_doc_type(p_kind);
  v_template text;
begin
  if v_doc is null then
    return;
  end if;

  if p_school_id is distinct from (select public.current_school_id()) then
    return;
  end if;

  if not (select public.can_access(public.template_page_key(p_kind), false)) then
    return;
  end if;

  -- The design's own name, so a run counting per design previews under the
  -- register this design would actually be filed in rather than a blank one.
  if p_template_id is not null then
    select d.name into v_template
      from public.document_templates d
     where d.id = p_template_id and d.school_id = p_school_id;
  end if;

  return query
    select s.id,
           s.name,
           s.sort_order,
           public.preview_series_run(s.id, v_template, null, null, null),
           (select count(*)::int
              from public.number_series_targets t
             where t.series_id = s.id
               and not (t.kind = 'template' and t.ref_id is not distinct from p_template_id))
      from public.number_series s
     where s.school_id = p_school_id
       and s.doc_type = v_doc
       and s.name is not null
     order by s.sort_order, s.name;
end $$;

comment on function public.template_number_runs(uuid, text, uuid) is
  'The named number series runs a design of this kind may be put on, with what '
  'each would produce for it. Read under the design gallery''s own grant. See 0101.';

revoke all on function public.template_number_runs(uuid, text, uuid) from public, anon;
grant execute on function public.template_number_runs(uuid, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Which run claims each design                                            */
/* -------------------------------------------------------------------------- */

-- Joined back to `document_templates` and to `number_series` so a claim only
-- appears against a design of the kind asked for. `ref_id` is polymorphic by
-- design (0094), so a class id and a design id are the same four bytes of
-- nothing until something says which table they point at.
create or replace function public.template_number_claims(p_school_id uuid, p_kind text)
returns table (template_id uuid, series_id uuid, series_name text)
language sql stable security definer set search_path = '' as $$
  select t.ref_id, s.id, s.name
    from public.number_series_targets t
    join public.number_series s      on s.id = t.series_id
    join public.document_templates d on d.id = t.ref_id
   where t.school_id = p_school_id
     and p_school_id = (select public.current_school_id())
     and (select public.can_access(public.template_page_key(p_kind), false))
     and t.kind = 'template'
     and d.kind = p_kind
     and d.school_id = p_school_id
     and s.doc_type = public.template_series_doc_type(p_kind);
$$;

comment on function public.template_number_claims(uuid, text) is
  'Which named run claims each design of one kind, for the gallery to show '
  'where its numbers come from. See 0101.';

revoke all on function public.template_number_claims(uuid, text) from public, anon;
grant execute on function public.template_number_claims(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Putting a design on a run                                               */
/* -------------------------------------------------------------------------- */

-- One design, one run of its own document type — or none, which is the default
-- run.
--
-- ── Why the delete is scoped by doc_type rather than by design alone ───────
-- A design has exactly one document type today, so the two are the same set.
-- They stop being the same set the moment a kind is numbered from two series,
-- and a delete written against `ref_id` alone would then quietly drop the other
-- series' claim while saving this one. Scoping it costs a join and removes a
-- whole class of future surprise.
--
-- ── Why the default run cannot be chosen explicitly ───────────────────────
-- It claims nothing, by construction (see `saveNumberSeries`): it is what an
-- unclaimed document falls back to. A target on it would put it in competition
-- with the runs it exists to back up.
create or replace function public.set_template_series(p_template_id uuid, p_series_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_tpl public.document_templates;
  v_run public.number_series;
  v_doc text;
begin
  select * into v_tpl from public.document_templates d where d.id = p_template_id;

  if not found or v_tpl.school_id is distinct from (select public.current_school_id()) then
    raise exception 'That design is not one of this school''s.';
  end if;

  if not (select public.can_access(public.template_page_key(v_tpl.kind), true)) then
    raise exception 'You do not have permission to change how this design is numbered.';
  end if;

  v_doc := public.template_series_doc_type(v_tpl.kind);
  if v_doc is null then
    raise exception 'Nothing numbers this kind of design, so there is no run to put it on.';
  end if;

  if p_series_id is not null then
    select * into v_run from public.number_series s where s.id = p_series_id;

    if not found or v_run.school_id is distinct from v_tpl.school_id then
      raise exception 'That numbering run is no longer there.';
    end if;

    if v_run.doc_type is distinct from v_doc then
      raise exception 'That run numbers a different kind of document.';
    end if;

    if v_run.name is null then
      raise exception 'The default run claims nothing — leave a design unclaimed to number it from there.';
    end if;
  end if;

  delete from public.number_series_targets t
   using public.number_series s
   where t.series_id = s.id
     and t.kind = 'template'
     and t.ref_id = p_template_id
     and s.school_id = v_tpl.school_id
     and s.doc_type = v_doc;

  if p_series_id is not null then
    insert into public.number_series_targets (series_id, school_id, kind, ref_id)
    values (p_series_id, v_tpl.school_id, 'template', p_template_id);
  end if;

  return v_run.name;
end $$;

comment on function public.set_template_series(uuid, uuid) is
  'Put one design on one named number series run, or back on the default run '
  'with null. Writes the same target row the numbering screen writes. See 0101.';

revoke all on function public.set_template_series(uuid, uuid) from public, anon;
grant execute on function public.set_template_series(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Verification                                                            */
/* -------------------------------------------------------------------------- */

-- What can be checked without a session behind it: that the maps answer for
-- every kind the product has, and that the doc types they name are ones the
-- series table will actually accept. The half that needs a signed-in caller —
-- the grant checks, and a letter coming out numbered from the run its design
-- was put on — is round-tripped through the client by G14, because a do-block
-- runs as the owner and would pass with every grant check inverted.
do $$
declare
  v_kind    text;
  v_doc     text;
  v_page    text;
  v_missing text;
begin
  for v_kind in
    select unnest(array['admission', 'letter', 'receipt', 'fee_paid_certificate',
                        'fee_due_certificate', 'fee_challan', 'staff_letter',
                        'staff_id_card', 'transfer_certificate', 'id_card', 'report_card'])
  loop
    v_page := public.template_page_key(v_kind);
    if v_page not in ('admission_forms', 'fees', 'staff') then
      raise exception '0101: % answers to grant %, which is not one this product has', v_kind, v_page;
    end if;

    v_doc := public.template_series_doc_type(v_kind);
    if v_doc is not null then
      -- The check constraint on `number_series.doc_type` is the enforcing copy.
      -- A doc type named here that it would refuse is a design that can never
      -- be put on a run, and the failure would be a 400 in a dialog rather
      -- than anything a school could act on.
      begin
        insert into public.number_series (school_id, doc_type, name, prefix, suffix, padding, start_number)
        values ('00000000-0000-0000-0000-000000000000', v_doc, '0101 probe', '', '', 4, 1);
        raise exception '0101: the probe insert for % should have failed on its school reference', v_doc;
      exception
        when foreign_key_violation then
          null;  -- The doc type passed its check; only the school was refused.
        when check_violation then
          raise exception '0101: `%` is not a doc type `number_series` accepts (kind %)', v_doc, v_kind;
      end;
    end if;
  end loop;

  -- Every series that says it numbers a design must be reachable from at least
  -- one kind, or a gallery exists whose numbering nothing can be mapped to.
  select string_agg(t.doc, ', ') into v_missing
    from (values ('letter'), ('transfer_certificate'), ('receipt'), ('challan'),
                 ('fee_paid_certificate'), ('fee_due_certificate'), ('staff_letter')) as t(doc)
   where not exists (
     select 1
       from unnest(array['letter', 'transfer_certificate', 'receipt', 'fee_challan',
                         'fee_paid_certificate', 'fee_due_certificate', 'staff_letter']) as k(kind)
      where public.template_series_doc_type(k.kind) = t.doc);

  if v_missing is not null then
    raise exception '0101: no design kind maps to %', v_missing;
  end if;

  raise notice '0101 verified — every design kind names a grant, and every design series is reachable.';
end $$;

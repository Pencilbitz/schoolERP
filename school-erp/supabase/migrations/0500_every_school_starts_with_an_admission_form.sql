-- =============================================================================
-- 0500 — every school starts with an enquiry form and an application form
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `template_library` holds twelve document kinds and ships designs for eleven
-- of them. The twelfth is `admission`, and it is empty. Not unmarked, not
-- inactive — there has never been a single admission design in the library, so
-- 0490 could not mark one as a starter even while it was going through the
-- library kind by kind doing exactly that for the other six.
--
-- The consequence, measured 2026-09-23 across the estate:
--
--   * one admission design exists anywhere, on DEMO, hand-drawn, called
--     "Application Forum", stage `application`
--   * DEMO01 holds a copy of it with **zero bytes** of HTML — listed by every
--     picker, refused by every print path ([[demo-document-templates-are-empty]])
--   * NO school has an enquiry-stage design at all
--
-- So "print the enquiry form" was not a broken button. There was no enquiry
-- form. A registrar reaching for one got a Print menu that listed the
-- application form and nothing else, and a parent whose record was still at
-- enquiry got no form offered at all — `portal_printable` filters to the stage
-- the record has actually reached, correctly, and at that stage the answer was
-- an empty list.
--
-- ── Why the library needs a `stage` ────────────────────────────────────────
-- Because `admission` is the one kind where a school legitimately holds TWO
-- designs, and the thing that tells them apart is `document_templates.stage`
-- — which the seeder never set, so every copied design would have taken the
-- column default, `application`. An enquiry form stamped `application` is
-- offered on exactly the records it does not fit.
--
-- The column is nullable and every existing library row keeps null, which the
-- seeder reads as `application` — the same column default, so nothing that has
-- already been copied changes meaning.
--
-- ── Why the "already has one" rule had to change ───────────────────────────
-- `seed_school_starter_templates()` skips any KIND a school already holds, so
-- a school with an application form would have been skipped for the enquiry
-- form too — which is DEMO and DEMO01, the two tenants this is most needed on.
-- The rule is now per kind AND, for admission only, per stage. Every other kind
-- stays one design per school, unchanged.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. A library design can say which step it belongs to                       */
/* -------------------------------------------------------------------------- */

alter table public.template_library
  add column if not exists stage text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'template_library_stage_check'
  ) then
    alter table public.template_library
      add constraint template_library_stage_check
      check (stage is null or stage in ('enquiry', 'application', 'both'));
  end if;
end $$;

comment on column public.template_library.stage is
  'For admission designs, which step the form is printed at. Null everywhere '
  'else, and read as the column default `application` when copied (0500).';


/* -------------------------------------------------------------------------- */
/* 2. The two designs                                                         */
/* -------------------------------------------------------------------------- */
--
-- Written in the Card Code spelling — `$!{student_name}` — because that is what
-- the form designer's own field palette inserts and what every admission design
-- a school has actually drawn in this product uses.
--
-- A handful of tokens are deliberately ones the record cannot answer:
-- `enquiry_source`, `follow_up_on`, `office_remarks`, `interview_remarks`,
-- `recommendation`. Those are not mistakes. The preview draws a typing box on
-- the page for every token the record cannot fill, so they become the lines the
-- clerk fills in on screen before printing — which is what the paper versions of
-- these forms have always had ruled space for. On the family's own copy they
-- render blank, which is a ruled line, which is correct.

insert into public.template_library
  (kind, stage, name, description, html, page_size, is_active, is_starter, sort_order)
select
  'admission',
  'enquiry',
  'Admission Enquiry Form',
  'What the office takes down when a family first asks: the child, the class '
    || 'they are asking about, how to reach them, and space for the follow-up.',
  $enq$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px">
<div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
  <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">$!{school_name}</div>
  <div style="font-size:11px">$!{school_address}</div>
  <div style="font-size:11px">Tel: $!{school_phone}&nbsp;&nbsp;&nbsp;&nbsp;Email: $!{school_email}</div>
</div>

<div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:16px;margin-bottom:6px">Admission Enquiry</div>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px"><tr><td style="width:50%;text-align:left;padding:0"><strong>Enquiry No.:</strong> $!{enquiry_no}</td><td style="width:50%;text-align:right;padding:0"><strong>Date:</strong> $!{date}</td></tr></table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333">The child</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:30%;font-weight:bold">Name of the child</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{student_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Date of birth</td><td style="border:1px solid #333;padding:5px 8px;width:20%">$!{dob}</td><td style="border:1px solid #333;padding:5px 8px;width:20%;font-weight:bold">Age</td><td style="border:1px solid #333;padding:5px 8px">$!{age_as_on}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Gender</td><td style="border:1px solid #333;padding:5px 8px">$!{gender}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Class enquired for</td><td style="border:1px solid #333;padding:5px 8px">$!{class}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Academic session</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{academic_year}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">Parent or guardian</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:30%;font-weight:bold">Name</td><td style="border:1px solid #333;padding:5px 8px">$!{parent_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Father&rsquo;s name</td><td style="border:1px solid #333;padding:5px 8px">$!{father_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Mother&rsquo;s name</td><td style="border:1px solid #333;padding:5px 8px">$!{mother_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Mobile</td><td style="border:1px solid #333;padding:5px 8px">$!{phone}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Email</td><td style="border:1px solid #333;padding:5px 8px">$!{email}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold;vertical-align:top">Address</td><td style="border:1px solid #333;padding:5px 8px;height:38px;vertical-align:top">$!{address}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">Present school</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:30%;font-weight:bold">School last attended</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{previous_school}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Class</td><td style="border:1px solid #333;padding:5px 8px;width:20%">$!{passout_class}</td><td style="border:1px solid #333;padding:5px 8px;width:20%;font-weight:bold">Board</td><td style="border:1px solid #333;padding:5px 8px">$!{board}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">For office use</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:30%;font-weight:bold">How they heard of us</td><td style="border:1px solid #333;padding:5px 8px">$!{enquiry_source}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Follow up on</td><td style="border:1px solid #333;padding:5px 8px">$!{follow_up_on}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold;vertical-align:top">Remarks</td><td style="border:1px solid #333;padding:5px 8px;height:48px;vertical-align:top">$!{office_remarks}</td></tr>
</table>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-top:40px"><tr><td style="width:50%;text-align:left;padding:0">Signature of the parent</td><td style="width:50%;text-align:right;padding:0">For $!{school_name}</td></tr></table>

<p style="font-size:10px;color:#444;margin-top:22px;border-top:1px dotted #999;padding-top:6px">This is a record of an enquiry and is not an offer of a seat. Please quote enquiry number $!{enquiry_no} when you contact the office.</p>
</div>$enq$,
  'A4', true, true, 0
where not exists (
  select 1 from public.template_library
   where kind = 'admission' and name = 'Admission Enquiry Form');

insert into public.template_library
  (kind, stage, name, description, html, page_size, is_active, is_starter, sort_order)
select
  'admission',
  'application',
  'Application for Admission',
  'The full application: the child&rsquo;s particulars, both parents, the '
    || 'previous school with marks, and the declaration a parent signs.',
  $app$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px">
<div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
  <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">$!{school_name}</div>
  <div style="font-size:11px">$!{school_address}</div>
  <div style="font-size:11px">Tel: $!{school_phone}&nbsp;&nbsp;&nbsp;&nbsp;Email: $!{school_email}&nbsp;&nbsp;&nbsp;&nbsp;Affiliated to: $!{school_board}</div>
</div>

<div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:16px;margin-bottom:6px">Application for Admission</div>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px"><tr><td style="width:33.33%;text-align:left;padding:0"><strong>Application No.:</strong> $!{application_no}</td><td style="width:33.33%;text-align:center;padding:0"><strong>Enquiry No.:</strong> $!{enquiry_no}</td><td style="width:33.33%;text-align:right;padding:0"><strong>Date:</strong> $!{date}</td></tr></table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333">1. The child</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:28%;font-weight:bold">Name in full</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{student_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Date of birth</td><td style="border:1px solid #333;padding:5px 8px;width:22%">$!{dob}</td><td style="border:1px solid #333;padding:5px 8px;width:22%;font-weight:bold">Age</td><td style="border:1px solid #333;padding:5px 8px">$!{age_as_on}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Place of birth</td><td style="border:1px solid #333;padding:5px 8px">$!{birth_place}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Gender</td><td style="border:1px solid #333;padding:5px 8px">$!{gender}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Nationality</td><td style="border:1px solid #333;padding:5px 8px">$!{nationality}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Religion</td><td style="border:1px solid #333;padding:5px 8px">$!{religion}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Category</td><td style="border:1px solid #333;padding:5px 8px">$!{category}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Mother tongue</td><td style="border:1px solid #333;padding:5px 8px">$!{mother_tongue}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Blood group</td><td style="border:1px solid #333;padding:5px 8px">$!{blood_group}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Class applied for</td><td style="border:1px solid #333;padding:5px 8px">$!{class}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Academic session</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{academic_year}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">2. Parents and guardian</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:28%;font-weight:bold">Father&rsquo;s name</td><td style="border:1px solid #333;padding:5px 8px">$!{father_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Mother&rsquo;s name</td><td style="border:1px solid #333;padding:5px 8px">$!{mother_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Guardian (if any)</td><td style="border:1px solid #333;padding:5px 8px">$!{parent_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Occupation</td><td style="border:1px solid #333;padding:5px 8px">$!{occupation}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Annual income</td><td style="border:1px solid #333;padding:5px 8px">$!{annual_income}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Mobile</td><td style="border:1px solid #333;padding:5px 8px">$!{phone}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Email</td><td style="border:1px solid #333;padding:5px 8px">$!{email}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold;vertical-align:top">Residential address</td><td style="border:1px solid #333;padding:5px 8px;height:44px;vertical-align:top">$!{address}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">3. Previous school</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:28%;font-weight:bold">Name of the school</td><td style="border:1px solid #333;padding:5px 8px" colspan="3">$!{previous_school}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Class last passed</td><td style="border:1px solid #333;padding:5px 8px;width:22%">$!{passout_class}</td><td style="border:1px solid #333;padding:5px 8px;width:22%;font-weight:bold">Year</td><td style="border:1px solid #333;padding:5px 8px">$!{passout_year}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Board</td><td style="border:1px solid #333;padding:5px 8px">$!{board}</td><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Marks obtained</td><td style="border:1px solid #333;padding:5px 8px">$!{percentage}</td></tr>
</table>

<div style="font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;background:#f0f0f0;padding:4px 8px;border:1px solid #333;border-top:0">4. For office use</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:5px 8px;width:28%;font-weight:bold;vertical-align:top">Interview remarks</td><td style="border:1px solid #333;padding:5px 8px;height:44px;vertical-align:top">$!{interview_remarks}</td></tr>
  <tr><td style="border:1px solid #333;padding:5px 8px;font-weight:bold">Recommendation</td><td style="border:1px solid #333;padding:5px 8px">$!{recommendation}</td></tr>
</table>

<p style="font-size:11px;margin-top:14px;line-height:1.7">I declare that the particulars given above are true to the best of my knowledge. I have read the rules of the school and undertake that my child will abide by them. I understand that the submission of this application does not by itself confer any right to admission.</p>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-top:44px"><tr><td style="width:50%;text-align:left;padding:0"><div>Signature of the parent or guardian</div><div style="margin-top:4px">Date: $!{date}</div></td><td style="width:50%;text-align:right;padding:0;vertical-align:bottom">For $!{school_name}</td></tr></table>
</div>$app$,
  'A4', true, true, 1
where not exists (
  select 1 from public.template_library
   where kind = 'admission' and name = 'Application for Admission');


/* -------------------------------------------------------------------------- */
/* 3. Copy them into a school — per kind, and for admission per step           */
/* -------------------------------------------------------------------------- */

create or replace function public.seed_school_starter_templates(p_school_id uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_added integer := 0;
begin
  insert into public.document_templates
    (school_id, kind, name, html, page_size, is_active, stage, source_library_id)
  select
    p_school_id, l.kind, l.name, l.html, l.page_size, true,
    -- Null everywhere but admission, and the column default is what null meant
    -- before this column existed — so nothing already copied changes meaning.
    coalesce(l.stage, 'application'),
    l.id
    from public.template_library l
   where l.is_active
     and l.is_starter
     /*
      * Never a second copy of something the school already has.
      *
      * By KIND for eleven of the twelve kinds: a school that has designed its
      * own report card must not be handed ours underneath it.
      *
      * By kind AND STEP for `admission`, which is the one kind where holding
      * two designs is normal and correct — an enquiry form and an application
      * form are different pieces of paper asked for at different moments. The
      * by-kind rule alone meant a school with an application form was ruled to
      * already have an enquiry form, which is how DEMO and DEMO01 — the two
      * tenants with an admission design — were the two that could never be
      * given the missing one.
      */
     and not exists (
       select 1 from public.document_templates d
        where d.school_id = p_school_id
          and d.kind = l.kind
          -- And it has to be a design. A row with no body satisfies every
          -- picker and is refused by every print path, so treating one as
          -- "the school already has this" is how DEMO01 would have kept its
          -- zero-byte application form and been given nothing to replace it.
          -- Switched off still counts: that is a school's decision about a
          -- design it drew, and handing ours back would overrule it.
          and coalesce(btrim(d.html), '') <> ''
          and (
            l.kind <> 'admission'
            or d.stage is not distinct from coalesce(l.stage, 'application')
          ));

  get diagnostics v_added = row_count;
  return v_added;
end $$;

revoke all on function public.seed_school_starter_templates(uuid) from public, anon, authenticated;

comment on function public.seed_school_starter_templates(uuid) is
  'Copies every active starter design from the template library into a school, '
  'skipping any kind the school already has — and for admission, any kind AND '
  'step it already has. Safe to re-run. See 0391, 0500.';


/* -------------------------------------------------------------------------- */
/* 4. A design with no HTML is not a design                                    */
/* -------------------------------------------------------------------------- */
--
-- DEMO01 carries "Application Forum" with zero bytes in `html`. Every picker
-- lists it and every print path refuses it, which is worse than having nothing:
-- the school is told it has a form. Now that the same school is being given a
-- real one by section 3, an empty row left switched on is a second entry in the
-- Print menu that can only ever fail — and on the parent portal it is a button
-- with a child's name on it that produces an error.
--
-- Switched off rather than deleted. It is somebody's row, it may have been a
-- draft, and the designer can turn it back on the moment it has a body.

update public.document_templates
   set is_active = false
 where kind = 'admission'
   and is_active
   and coalesce(btrim(html), '') = '';


/* -------------------------------------------------------------------------- */
/* 5. Backfill the estate                                                     */
/* -------------------------------------------------------------------------- */

do $$
declare
  r       record;
  v_total integer := 0;
begin
  for r in select s.id from public.schools s loop
    v_total := v_total + public.seed_school_starter_templates(r.id);
  end loop;
  raise notice '0500: seeded % starter design(s) across the estate', v_total;
end $$;


/* -------------------------------------------------------------------------- */
/* 6. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_html   text;
  v_n      integer;
  v_token  text;
begin
  insert into public.schools (name, code) values ('zz-probe-0500', 'ZZ0500')
  returning id into v_school;

  -- Both steps, on a school minutes old.
  select count(*) into v_n
    from public.document_templates
   where school_id = v_school and kind = 'admission' and is_active;
  if v_n <> 2 then
    raise exception '0500: a new school got % admission design(s), expected 2', v_n;
  end if;

  select count(*) into v_n
    from public.document_templates
   where school_id = v_school and kind = 'admission' and stage = 'enquiry';
  if v_n <> 1 then
    raise exception '0500: a new school has % enquiry-stage form(s), expected 1', v_n;
  end if;

  select count(*) into v_n
    from public.document_templates
   where school_id = v_school and kind = 'admission' and stage = 'application';
  if v_n <> 1 then
    raise exception '0500: a new school has % application-stage form(s), expected 1', v_n;
  end if;

  -- Not merely present — printable. A row with empty `html` satisfies every
  -- picker and is refused by every print path, which is the state section 4
  -- exists to clean up; seeding another one would be absurd.
  for v_html in
    select html from public.document_templates
     where school_id = v_school and kind = 'admission'
  loop
    if coalesce(length(v_html), 0) < 800 then
      raise exception '0500: a seeded admission form has % bytes of HTML',
        coalesce(length(v_html), 0);
    end if;
  end loop;

  -- The lines the form is useless without, in the spelling the renderer reads.
  foreach v_token in array array['student_name', 'school_name', 'class', 'phone'] loop
    select count(*) into v_n
      from public.document_templates
     where school_id = v_school and kind = 'admission'
       and position('$!{' || v_token || '}' in html) > 0;
    if v_n <> 2 then
      raise exception '0500: only % of 2 admission forms print %', v_n, v_token;
    end if;
  end loop;

  -- The reference each step is quoted by.
  if not exists (
    select 1 from public.document_templates
     where school_id = v_school and kind = 'admission' and stage = 'enquiry'
       and position('$!{enquiry_no}' in html) > 0)
  then
    raise exception '0500: the enquiry form does not print its enquiry number';
  end if;
  if not exists (
    select 1 from public.document_templates
     where school_id = v_school and kind = 'admission' and stage = 'application'
       and position('$!{application_no}' in html) > 0)
  then
    raise exception '0500: the application form does not print its application number';
  end if;

  -- Re-running must add nothing. The seeder is called on every school by
  -- section 5 and by every future backfill; a second copy per run would fill
  -- the Print menu with duplicates.
  v_n := public.seed_school_starter_templates(v_school);
  if v_n <> 0 then
    raise exception '0500: re-seeding added % more design(s)', v_n;
  end if;

  perform public.purge_school(v_school);

  raise notice '0500 ok — a new school starts with both admission forms';
end $$;

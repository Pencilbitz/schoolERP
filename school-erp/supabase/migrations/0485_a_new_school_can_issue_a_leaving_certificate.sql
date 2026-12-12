-- =============================================================================
-- 0485 — a new school can issue a leaving certificate
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `seed_school_starter_templates()` gives every new school the designs marked
-- `is_starter` in `template_library`. There were two: a fee receipt and a
-- report card. There was no transfer certificate in the library AT ALL — not
-- an unmarked one, not an inactive one — so no school has ever been provisioned
-- with a way to print the one document a child cannot leave without.
--
-- The exit flow itself is sound. Measured 2026-09-18 on two fresh tenants:
-- `initiateExit` records the request, `decideExit` approves it, and the child
-- correctly stays on the roll until the certificate is issued. Issuing is where
-- it stops:
--
--     No transfer certificate has been designed yet.
--     Design one under Settings → Transfer Certificate.
--
-- Accurate, and it arrives at the counter with the family standing there.
--
-- ── Where this design comes from ───────────────────────────────────────────
-- It is not newly written. It is the transfer certificate DEMO and DEMO01 have
-- been carrying since they were seeded — the same 4,508 bytes, a design that
-- has rendered — promoted into the library so that every school gets what those
-- two were given by hand. Copying a proven design is the point: a starter
-- nobody has printed is how [[demo-document-templates-are-empty]] happened,
-- where pickers listed designs with no HTML and every print path refused them.
--
-- ── Why existing schools are seeded too ────────────────────────────────────
-- `seed_school_starter_templates()` skips any kind the school already holds, so
-- a school that has designed its own TC keeps it. The backfill below calls that
-- same function rather than inserting directly, so the two cannot disagree
-- about what "already has one" means.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The design                                                              */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, is_active, is_starter, sort_order)
select
  'transfer_certificate',
  'Transfer Certificate — Classic',
  'The standard leaving certificate: school masthead, the child''s particulars, '
    || 'dates of admission and leaving, conduct, dues position and a signatory block.',
  $tcstarter$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.7;color:#111;padding:6px">
<div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
  <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">$!{school_name}</div>
  <div style="font-size:11px">$!{school_address}</div>
  <div style="font-size:11px">Tel: $!{school_phone}    Email: $!{school_email}</div>
</div>

<div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:18px;margin-bottom:4px">Transfer Certificate</div>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px"><tr><td style="width:33.33%;text-align:left;padding:0;vertical-align:top"><strong>T.C. No.:</strong> $!{tc_no}</td><td style="width:33.33%;text-align:center;padding:0;vertical-align:top"><strong>Admission No.:</strong> $!{admission_no}</td><td style="width:33.33%;text-align:right;padding:0;vertical-align:top"><strong>Date of issue:</strong> $!{issue_date}</td></tr></table>

<table style="width:100%;border-collapse:collapse;margin-top:6px">
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Name of the student</td><td style="border:1px solid #333;padding:6px 8px">$!{student_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Father’s name</td><td style="border:1px solid #333;padding:6px 8px">$!{father_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Mother’s name</td><td style="border:1px solid #333;padding:6px 8px">$!{mother_name}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Date of birth (in figures)</td><td style="border:1px solid #333;padding:6px 8px">$!{dob}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Nationality</td><td style="border:1px solid #333;padding:6px 8px">$!{nationality}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Date of admission</td><td style="border:1px solid #333;padding:6px 8px">$!{admission_date}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Class in which admitted</td><td style="border:1px solid #333;padding:6px 8px">$!{admission_class}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Class in which studying when leaving</td><td style="border:1px solid #333;padding:6px 8px">$!{class} $!{section}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Academic session</td><td style="border:1px solid #333;padding:6px 8px">$!{academic_year}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Date on which the student left</td><td style="border:1px solid #333;padding:6px 8px">$!{leaving_date}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Reason for leaving</td><td style="border:1px solid #333;padding:6px 8px">$!{leaving_reason}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Whether all dues have been paid</td><td style="border:1px solid #333;padding:6px 8px">$!{dues_status}</td></tr>
  <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">General conduct</td><td style="border:1px solid #333;padding:6px 8px">$!{conduct}</td></tr>
</table>

<table style="width:100%;border-collapse:collapse;font-size:11px;margin-top:48px"><tr><td style="width:33.33%;text-align:left;padding:0;vertical-align:top">Prepared by</td><td style="width:33.33%;text-align:center;padding:0;vertical-align:top">Checked by</td><td style="width:33.33%;text-align:right;padding:0;vertical-align:top"><div>For $!{school_name}</div><div style="margin-top:34px;font-weight:bold">$!{signatory_name}</div><div>$!{signatory_role}</div></td></tr></table>

<p style="font-size:10px;color:#444;margin-top:18px;border-top:1px dotted #999;padding-top:6px">This certificate is issued at the request of the parent or guardian. Any erasure or alteration renders it invalid. Issued on $!{issue_date}.</p>
</div>$tcstarter$,
  'A4',
  true,
  true,
  0
where not exists (
  select 1 from public.template_library
   where kind = 'transfer_certificate' and name = 'Transfer Certificate — Classic'
);


/* -------------------------------------------------------------------------- */
/* 2. Give it to the schools that were provisioned without one                */
/* -------------------------------------------------------------------------- */

do $$
declare
  r       record;
  v_added integer;
  v_total integer := 0;
begin
  for r in select id, code from public.schools loop
    v_added := public.seed_school_starter_templates(r.id);
    v_total := v_total + coalesce(v_added, 0);
  end loop;
  raise notice '0485: % starter design(s) added across existing schools', v_total;
end $$;


/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_html     text;
  v_kinds    text[];
  v_tokens   int;
begin
  insert into public.schools (name, code) values ('zz-probe-0485', 'ZZ0485')
  returning id into v_school;

  select array_agg(kind order by kind) into v_kinds
    from public.document_templates where school_id = v_school;

  if not ('transfer_certificate' = any (v_kinds)) then
    raise exception '0485: a new school still has no transfer certificate (got: %)', v_kinds;
  end if;

  select html into v_html
    from public.document_templates
   where school_id = v_school and kind = 'transfer_certificate';

  /*
   * Not merely present — printable.
   *
   * A row with an empty `html` satisfies every picker and is refused by every
   * print path, which is worse than having no design at all: the school is told
   * it has one. So the body is checked for length and for the merge tokens the
   * certificate is useless without.
   */
  if coalesce(length(v_html), 0) < 500 then
    raise exception '0485: the seeded certificate has % bytes of HTML', coalesce(length(v_html), 0);
  end if;

  select count(*) into v_tokens from (
    select regexp_matches(v_html, '\$!\{[a-z_0-9]+\}', 'g')
  ) t;
  if v_tokens < 10 then
    raise exception '0485: the seeded certificate carries only % merge tokens', v_tokens;
  end if;

  foreach v_html in array array['student_name', 'tc_no', 'leaving_date', 'admission_no'] loop
    if position('$!{' || v_html || '}' in (
      select html from public.document_templates
       where school_id = v_school and kind = 'transfer_certificate')) = 0 then
      raise exception '0485: the certificate does not print %', v_html;
    end if;
  end loop;

  perform public.purge_school(v_school);

  raise notice '0485 ok — a new school is born able to issue a leaving certificate';
end $$;

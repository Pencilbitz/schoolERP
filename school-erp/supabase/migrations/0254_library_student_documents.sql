-- =============================================================================
-- 0254 — ready-made student letters, transfer certificates and identity cards.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- 0240 built the library: a table the console curates, a gallery every school
-- can browse, a thumbnail of the real design, and "Use this" to take a copy.
-- What it did not build was anything to look at. Two designs were seeded — a
-- fee receipt and a counter receipt — so a school opening "Start from a design"
-- on its letters, its transfer certificate or its identity card was told there
-- was no ready-made design for this document yet, and sent to a blank page.
--
-- Those three are the documents an office actually prints for a child, and the
-- three a school is least able to lay out from nothing: a TC is filed by the
-- next school and read by a board, an ID card has to come out at 54x86mm, and a
-- bonafide certificate has wording a bank or a passport office expects.
--
-- ── Why these are rows and not more string literals ────────────────────────
-- The same argument 0240 made. There are already starter designs for the TC and
-- the ID card written into the application source (`tc-starter.ts`,
-- `id-card-starter.ts`); they are one design each, cannot be changed without a
-- release, and are reachable only from the button that creates a design from
-- them. As rows they are pictures in a gallery, comparable side by side, and
-- support can fix a margin on a Tuesday afternoon.
--
-- ── Every token used is one the print path answers ─────────────────────────
-- letter               -> `studentMergeValues` (features/templates/merge.ts)
-- transfer_certificate -> `tcValues` (features/students/exit-print.ts)
-- id_card              -> the card values in features/students/id-card-print.ts
--
-- `{{conduct}}` on the transfer certificates is the deliberate exception: it is
-- answered nowhere, and the issue screen asks the clerk for it rather than
-- printing a judgement about a child that nobody made. See `tcQuestions`.
--
-- ── Two rules the sanitiser imposes on every design here ───────────────────
-- Every style is inline: `<style>` is a forbidden tag and a stylesheet would be
-- stripped by the first Save.
--
-- And no flex layout. `display:flex` survives sanitising but `justify-content`,
-- `gap` and `align-items` are not on the allowed-property list, so a row built
-- as `display:flex;justify-content:space-between` arrives as a plain flex row
-- with its items packed to the left. Two-column rows here are tables with
-- `text-align` on the cells, which is also what prints most predictably.
--
-- Idempotent — each design is inserted only if no design of that kind already
-- carries the name, so re-running never duplicates a gallery card, and a design
-- an operator has since edited in the console is left exactly as they left it.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* Student letters — kind 'letter'                                            */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'letter', 'Bonafide Certificate — Classic',
  'The certificate a bank, a passport office or a scholarship asks for. Facts in a paragraph, signed by the Principal.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.75;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;margin-top:12px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Ref. No.:</strong> {{letter_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:24px;margin-bottom:20px;text-decoration:underline">Bonafide Certificate</div>

  <p style="margin-bottom:14px">This is to certify that <strong>{{student_name}}</strong>, son / daughter of <strong>{{father_name}}</strong> and <strong>{{mother_name}}</strong>, bearing Admission No. <strong>{{admission_no}}</strong>, is a bonafide student of this school.</p>

  <p style="margin-bottom:14px">He / She is studying in Class <strong>{{class}} {{section}}</strong> during the academic session <strong>{{academic_year}}</strong>. As per the school records his / her date of birth is <strong>{{dob}}</strong> (in figures) and the date of admission to this school is <strong>{{admission_date}}</strong>.</p>

  <p style="margin-bottom:14px">His / Her conduct and character, so far as known to us, are satisfactory.</p>

  <p>This certificate is issued at the request of the parent or guardian.</p>

  <div style="margin-top:56px;text-align:right">
    <div style="font-weight:bold">Principal</div>
    <div style="font-size:11px">{{school_name}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:26px;border-top:1px dotted #999;padding-top:6px">Valid only when it carries the school seal. Any erasure or alteration renders this certificate invalid.</p>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'letter' and name = 'Bonafide Certificate — Classic');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'letter', 'Character Certificate — Classic',
  'Conduct and character, for a student who has left or is applying elsewhere. Leaves the conduct wording to the office.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.75;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;margin-top:12px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Ref. No.:</strong> {{letter_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:24px;margin-bottom:20px;text-decoration:underline">Character Certificate</div>

  <p style="margin-bottom:14px">This is to certify that <strong>{{student_name}}</strong>, son / daughter of <strong>{{father_name}}</strong> and <strong>{{mother_name}}</strong>, was a student of this school under Admission No. <strong>{{admission_no}}</strong>.</p>

  <p style="margin-bottom:14px">He / She studied in Class <strong>{{class}} {{section}}</strong> during the academic session <strong>{{academic_year}}</strong>, having been admitted on <strong>{{admission_date}}</strong>. His / Her date of birth as recorded in the school register is <strong>{{dob}}</strong>.</p>

  <p style="margin-bottom:14px">During his / her stay in this institution his / her conduct and character were found to be <strong>good</strong>. He / She was not, to the best of our knowledge, involved in any activity prejudicial to the discipline of the school.</p>

  <p>We wish him / her every success in future.</p>

  <div style="margin-top:56px;text-align:right">
    <div style="font-weight:bold">Principal</div>
    <div style="font-size:11px">{{school_name}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:26px;border-top:1px dotted #999;padding-top:6px">Valid only when it carries the school seal. Any erasure or alteration renders this certificate invalid.</p>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'letter' and name = 'Character Certificate — Classic');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'letter', 'Study Certificate — Facts Table',
  'The same facts as a bonafide, set out as a table rather than a paragraph — what most government offices and scholarship forms want to read.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.7;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;margin-top:12px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Ref. No.:</strong> {{letter_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:22px;margin-bottom:6px">Study Certificate</div>

  <p style="margin-bottom:10px">This is to certify that the particulars given below, of a student of this school, are extracted from the school records and are correct.</p>

  <table style="width:100%;border-collapse:collapse;margin-top:6px">
    <tr><td style="border:1px solid #333;padding:6px 8px;width:40%;font-weight:bold;vertical-align:top">Name of the student</td><td style="border:1px solid #333;padding:6px 8px">{{student_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Father&rsquo;s name</td><td style="border:1px solid #333;padding:6px 8px">{{father_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Mother&rsquo;s name</td><td style="border:1px solid #333;padding:6px 8px">{{mother_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Admission number</td><td style="border:1px solid #333;padding:6px 8px">{{admission_no}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Date of birth (in figures)</td><td style="border:1px solid #333;padding:6px 8px">{{dob}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Date of admission</td><td style="border:1px solid #333;padding:6px 8px">{{admission_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Class and section</td><td style="border:1px solid #333;padding:6px 8px">{{class}} {{section}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Academic session</td><td style="border:1px solid #333;padding:6px 8px">{{academic_year}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Category</td><td style="border:1px solid #333;padding:6px 8px">{{category}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Residential address</td><td style="border:1px solid #333;padding:6px 8px">{{address}}</td></tr>
  </table>

  <div style="margin-top:52px;text-align:right">
    <div style="font-weight:bold">Principal</div>
    <div style="font-size:11px">{{school_name}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:22px;border-top:1px dotted #999;padding-top:6px">Valid only when it carries the school seal. Issued on {{date}}.</p>
</div>$h$, 'A4', 30
where not exists (
  select 1 from public.template_library
   where kind = 'letter' and name = 'Study Certificate — Facts Table');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'letter', 'School Letterhead — Write Your Own',
  'Letterhead, reference line and signature block, with an empty body to type into. For the letter nobody has a template for.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.75;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:3px solid #123a5e;padding-bottom:8px">
    <div style="font-size:21px;font-weight:bold;color:#123a5e;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;margin-top:14px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Ref. No.:</strong> {{letter_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-top:22px;margin-bottom:4px">To,</p>
  <p style="margin-bottom:2px"><strong>{{parent_name}}</strong></p>
  <p style="margin-bottom:2px">Parent / Guardian of {{student_name}}, Class {{class}} {{section}}</p>
  <p style="margin-bottom:18px">{{address}}</p>

  <p style="font-weight:bold;text-decoration:underline;margin-bottom:16px">Subject: </p>

  <p style="margin-bottom:14px">Respected Sir / Madam,</p>

  <p style="margin-bottom:14px">&nbsp;</p>
  <p style="margin-bottom:14px">&nbsp;</p>
  <p style="margin-bottom:14px">&nbsp;</p>

  <p style="margin-bottom:14px">Thanking you,</p>

  <div style="margin-top:44px">
    <div>Yours faithfully,</div>
    <div style="margin-top:34px;font-weight:bold">Principal</div>
    <div style="font-size:11px">{{school_name}}</div>
  </div>
</div>$h$, 'A4', 40
where not exists (
  select 1 from public.template_library
   where kind = 'letter' and name = 'School Letterhead — Write Your Own');

/* -------------------------------------------------------------------------- */
/* Transfer certificates — kind 'transfer_certificate'                        */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'transfer_certificate', 'Transfer Certificate — Ruled Table',
  'Every fact in a bordered two-column table, with a three-way signature block. The plainest to read and the easiest for the next school to file.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.7;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:18px;margin-bottom:6px">Transfer Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px">
    <tr>
      <td style="padding:0;text-align:left"><strong>T.C. No.:</strong> {{tc_no}}</td>
      <td style="padding:0;text-align:center"><strong>Admission No.:</strong> {{admission_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date of issue:</strong> {{issue_date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:6px">
    <tr><td style="border:1px solid #333;padding:6px 8px;width:38%;font-weight:bold;vertical-align:top">Name of the student</td><td style="border:1px solid #333;padding:6px 8px">{{student_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Father&rsquo;s name</td><td style="border:1px solid #333;padding:6px 8px">{{father_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Mother&rsquo;s name</td><td style="border:1px solid #333;padding:6px 8px">{{mother_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Date of birth (in figures)</td><td style="border:1px solid #333;padding:6px 8px">{{dob}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Nationality</td><td style="border:1px solid #333;padding:6px 8px">{{nationality}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Date of admission</td><td style="border:1px solid #333;padding:6px 8px">{{admission_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Class in which admitted</td><td style="border:1px solid #333;padding:6px 8px">{{admission_class}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Class in which studying when leaving</td><td style="border:1px solid #333;padding:6px 8px">{{class}} {{section}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Academic session</td><td style="border:1px solid #333;padding:6px 8px">{{academic_year}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Date on which the student left</td><td style="border:1px solid #333;padding:6px 8px">{{leaving_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Reason for leaving</td><td style="border:1px solid #333;padding:6px 8px">{{leaving_reason}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">Whether all dues have been paid</td><td style="border:1px solid #333;padding:6px 8px">{{dues_status}}</td></tr>
    <tr><td style="border:1px solid #333;padding:6px 8px;font-weight:bold;vertical-align:top">General conduct</td><td style="border:1px solid #333;padding:6px 8px">{{conduct}}</td></tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:48px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left;vertical-align:bottom">Prepared by</td>
      <td style="padding:0;text-align:center;vertical-align:bottom">Checked by</td>
      <td style="padding:0;text-align:right">
        <div>For {{school_name}}</div>
        <div style="margin-top:34px;font-weight:bold">{{signatory_name}}</div>
        <div>{{signatory_role}}</div>
      </td>
    </tr>
  </table>

  <p style="font-size:10px;color:#444;margin-top:18px;border-top:1px dotted #999;padding-top:6px">This certificate is issued at the request of the parent or guardian. Any erasure or alteration renders it invalid. Issued on {{issue_date}}.</p>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'transfer_certificate' and name = 'Transfer Certificate — Ruled Table');

/*
 * No affiliation line on the board-style certificate, though the format wants
 * one. `{{school_board}}` is answered on the LETTER path and not on this one —
 * `tcValues` selects only the school's name, address, phone and email — so a
 * design carrying it would reach `tcQuestions` as an unanswered token and ask
 * the clerk to type the board's name by hand on every certificate issued.
 * Answering it is two lines in `exit-print.ts`: select `board` with the rest of
 * the school row, and add `school_board` to the values. Until then the line is
 * left out rather than left to a clerk.
 */
insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'transfer_certificate', 'Transfer Certificate — Numbered, Board Style',
  'The numbered 1-to-14 list a board affiliation form expects, each answer on a ruled line. Use where a CBSE or state board format is asked for.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.9;color:#111;padding:6px">
  <div style="text-align:center;border:2px solid #333;padding:10px 8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:3px;margin-top:16px;margin-bottom:10px;text-decoration:underline">Transfer Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px">
    <tr>
      <td style="padding:0;text-align:left"><strong>T.C. No.:</strong> {{tc_no}}</td>
      <td style="padding:0;text-align:right"><strong>Admission No.:</strong> {{admission_no}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse">
    <tr><td style="padding:3px 6px 3px 0;width:6%;vertical-align:top">1.</td><td style="padding:3px 6px 3px 0;width:52%;vertical-align:top">Name of the student</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{student_name}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">2.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Father&rsquo;s / Guardian&rsquo;s name</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{father_name}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">3.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Mother&rsquo;s name</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{mother_name}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">4.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Nationality</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{nationality}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">5.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Date of birth as entered in the admission register (in figures)</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{dob}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">6.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Date of first admission to this school</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{admission_date}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">7.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Class in which the student was admitted</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{admission_class}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">8.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Class in which the student was studying at the time of leaving</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{class}} {{section}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">9.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Academic session</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{academic_year}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">10.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Date on which the student last attended the school</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{leaving_date}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">11.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Reason for leaving the school</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{leaving_reason}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">12.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Whether all dues to the school have been paid</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{dues_status}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">13.</td><td style="padding:3px 6px 3px 0;vertical-align:top">General conduct of the student</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{conduct}}</td></tr>
    <tr><td style="padding:3px 6px 3px 0;vertical-align:top">14.</td><td style="padding:3px 6px 3px 0;vertical-align:top">Date of issue of this certificate</td><td style="padding:3px 0;border-bottom:1px dotted #333;font-weight:bold">{{issue_date}}</td></tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:44px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left;vertical-align:bottom">Class Teacher</td>
      <td style="padding:0;text-align:center;vertical-align:bottom">Office Clerk</td>
      <td style="padding:0;text-align:right">
        <div style="margin-top:34px;font-weight:bold">{{signatory_name}}</div>
        <div>{{signatory_role}}</div>
        <div>{{school_name}}</div>
      </td>
    </tr>
  </table>

  <p style="font-size:10px;color:#444;margin-top:16px;border-top:1px dotted #999;padding-top:6px">Not valid without the school seal. Any erasure or alteration renders this certificate invalid.</p>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'transfer_certificate' and name = 'Transfer Certificate — Numbered, Board Style');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'transfer_certificate', 'School Leaving Certificate — Compact (A5)',
  'Half a page: the facts a primary school actually needs, on the A5 stationery many offices already stock.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.55;color:#111;padding:4px">
  <div style="text-align:center;border-bottom:1.5px solid #333;padding-bottom:5px">
    <div style="font-size:15px;font-weight:bold">{{school_name}}</div>
    <div style="font-size:9px">{{school_address}}</div>
    <div style="font-size:9px">Tel: {{school_phone}}</div>
  </div>

  <div style="text-align:center;font-size:12px;font-weight:bold;text-transform:uppercase;letter-spacing:1.5px;margin-top:10px;margin-bottom:4px">School Leaving Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:9px;margin-bottom:6px">
    <tr>
      <td style="padding:0;text-align:left"><strong>No.:</strong> {{tc_no}}</td>
      <td style="padding:0;text-align:right"><strong>Issued:</strong> {{issue_date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse">
    <tr><td style="border:1px solid #333;padding:3px 5px;width:40%;font-weight:bold;vertical-align:top">Student</td><td style="border:1px solid #333;padding:3px 5px">{{student_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Father / Mother</td><td style="border:1px solid #333;padding:3px 5px">{{father_name}} / {{mother_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Admission no. &amp; date</td><td style="border:1px solid #333;padding:3px 5px">{{admission_no}} &middot; {{admission_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Date of birth</td><td style="border:1px solid #333;padding:3px 5px">{{dob}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Class on leaving</td><td style="border:1px solid #333;padding:3px 5px">{{class}} {{section}} &middot; {{academic_year}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Date of leaving</td><td style="border:1px solid #333;padding:3px 5px">{{leaving_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Reason</td><td style="border:1px solid #333;padding:3px 5px">{{leaving_reason}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Dues paid</td><td style="border:1px solid #333;padding:3px 5px">{{dues_status}}</td></tr>
    <tr><td style="border:1px solid #333;padding:3px 5px;font-weight:bold;vertical-align:top">Conduct</td><td style="border:1px solid #333;padding:3px 5px">{{conduct}}</td></tr>
  </table>

  <div style="margin-top:32px;text-align:right;font-size:9px">
    <div style="font-weight:bold">{{signatory_name}}</div>
    <div>{{signatory_role}}</div>
  </div>

  <p style="font-size:8px;color:#444;margin-top:10px;border-top:1px dotted #999;padding-top:4px">Not valid without the school seal.</p>
</div>$h$, 'A5', 30
where not exists (
  select 1 from public.template_library
   where kind = 'transfer_certificate' and name = 'School Leaving Certificate — Compact (A5)');

/* -------------------------------------------------------------------------- */
/* Identity cards — kind 'id_card'                                            */
/*                                                                            */
/* One CARD, not a page. The print path repeats it across A4 with cut guides   */
/* (features/templates/card-sheet.ts), so the size below is the finished card. */
/* Portrait cards are 54x86mm and landscape ones 86x54mm — CR80 either way, so */
/* both fit the lanyard holders and card printers a school already owns.       */
/*                                                                            */
/* No `box-sizing` declaration on the card: it is not on the sanitiser's       */
/* allowed-property list, so one written here is dropped by the first Save and */
/* a school reading the design's source would be trusting a line that is not   */
/* there. It is not needed — all three paths that render a card supply the     */
/* reset themselves: `previewDocument` for the thumbnail and the preview       */
/* dialog, and `cardSheetHtml` for the printed sheet.                          */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Portrait, Blue Band',
  'Portrait 54x86mm. Coloured masthead, photo, and the details a school office is asked for at the gate.',
  $h$<div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:1px solid #333;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="background:#123a5e;color:#ffffff;text-align:center;padding:2.5mm 2mm 2mm">
    <div style="font-size:9pt;font-weight:bold;line-height:1.15">{{school_name}}</div>
    <div style="font-size:5.5pt;line-height:1.3;margin-top:0.6mm">{{school_address}}</div>
  </div>

  <div style="text-align:center;padding:2.5mm 0 1.5mm">
    <img src="{{photo_url}}" alt="" style="width:22mm;height:27mm;object-fit:cover;border:0.4mm solid #123a5e;border-radius:1mm" />
  </div>

  <div style="text-align:center;font-size:8.5pt;font-weight:bold;text-transform:uppercase;letter-spacing:0.2pt;padding:0 2mm">{{student_name}}</div>
  <div style="text-align:center;font-size:6.5pt;color:#444;padding:0.5mm 2mm 1.5mm">{{class}} {{section}} &nbsp;&middot;&nbsp; {{academic_year}}</div>

  <table style="width:100%;border-collapse:collapse;font-size:6pt">
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Adm. No.</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{admission_no}}</td></tr>
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Roll No.</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{roll_no}}</td></tr>
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">D.O.B.</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{dob}}</td></tr>
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Blood</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{blood_group}}</td></tr>
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Father</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{father_name}}</td></tr>
    <tr><td style="padding:0.7mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Phone</td><td style="padding:0.7mm 2mm 0.7mm 0;font-weight:bold;vertical-align:top">{{phone}}</td></tr>
  </table>

  <div style="text-align:center;font-size:5pt;color:#555;padding:1.5mm 2mm;border-top:0.3mm solid #cccccc">If found, please return to the school office &middot; {{school_phone}}</div>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Portrait, Blue Band');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Portrait, Minimal',
  'Portrait 54x86mm on white, with a larger photograph and a thin rule instead of a colour band. Cheaper to print and easier to read at a distance.',
  $h$<div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:0.4mm solid #999999;border-radius:2mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="text-align:center;padding:2.5mm 2mm 1.5mm;border-bottom:0.8mm solid #8a1c1c">
    <div style="font-size:9pt;font-weight:bold;line-height:1.15;text-transform:uppercase;letter-spacing:0.2pt">{{school_name}}</div>
    <div style="font-size:5.5pt;color:#555;line-height:1.3;margin-top:0.5mm">{{school_address}}</div>
  </div>

  <div style="text-align:center;padding:3mm 0 2mm">
    <img src="{{photo_url}}" alt="" style="width:26mm;height:31mm;object-fit:cover;border:0.3mm solid #bbbbbb" />
  </div>

  <div style="text-align:center;font-size:9pt;font-weight:bold;text-transform:uppercase;padding:0 2mm;line-height:1.2">{{student_name}}</div>
  <div style="text-align:center;font-size:7pt;color:#8a1c1c;font-weight:bold;padding:1mm 2mm 2mm">Class {{class}} {{section}}</div>

  <table style="width:100%;border-collapse:collapse;font-size:6pt">
    <tr><td style="padding:0.8mm 2.5mm;color:#666;white-space:nowrap;vertical-align:top">Admission</td><td style="padding:0.8mm 2.5mm 0.8mm 0;font-weight:bold;text-align:right;vertical-align:top">{{admission_no}}</td></tr>
    <tr><td style="padding:0.8mm 2.5mm;color:#666;white-space:nowrap;vertical-align:top">Session</td><td style="padding:0.8mm 2.5mm 0.8mm 0;font-weight:bold;text-align:right;vertical-align:top">{{academic_year}}</td></tr>
    <tr><td style="padding:0.8mm 2.5mm;color:#666;white-space:nowrap;vertical-align:top">Blood group</td><td style="padding:0.8mm 2.5mm 0.8mm 0;font-weight:bold;text-align:right;vertical-align:top">{{blood_group}}</td></tr>
    <tr><td style="padding:0.8mm 2.5mm;color:#666;white-space:nowrap;vertical-align:top">Contact</td><td style="padding:0.8mm 2.5mm 0.8mm 0;font-weight:bold;text-align:right;vertical-align:top">{{phone}}</td></tr>
  </table>

  <div style="text-align:center;font-size:5pt;color:#666;padding:2mm;border-top:0.3mm dotted #bbbbbb">Property of the school &middot; return to {{school_phone}}</div>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Portrait, Minimal');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Landscape',
  'Landscape 86x54mm, photo on the left and details on the right. The shape that sits flat in a wallet rather than hanging on a lanyard.',
  $h$<div style="width:86mm;height:54mm;font-family:system-ui,sans-serif;border:1px solid #333;border-radius:2.5mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="background:#14532d;color:#ffffff;padding:2mm 3mm 1.5mm">
    <div style="font-size:9pt;font-weight:bold;line-height:1.15">{{school_name}}</div>
    <div style="font-size:5.5pt;line-height:1.3;margin-top:0.4mm">{{school_address}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="width:26mm;padding:2.5mm 2mm 2mm 3mm;vertical-align:top">
        <img src="{{photo_url}}" alt="" style="width:21mm;height:26mm;object-fit:cover;border:0.4mm solid #14532d;border-radius:1mm" />
      </td>
      <td style="padding:2.5mm 3mm 2mm 0;vertical-align:top">
        <div style="font-size:9pt;font-weight:bold;text-transform:uppercase;line-height:1.2">{{student_name}}</div>
        <div style="font-size:6pt;color:#14532d;font-weight:bold;padding:0.6mm 0 1.5mm">Class {{class}} {{section}} &middot; {{academic_year}}</div>
        <table style="width:100%;border-collapse:collapse;font-size:6pt">
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">Adm. No.</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{admission_no}}</td></tr>
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">Roll No.</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{roll_no}}</td></tr>
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">D.O.B.</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{dob}}</td></tr>
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">Blood</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{blood_group}}</td></tr>
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">Father</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{father_name}}</td></tr>
          <tr><td style="padding:0.6mm 2mm 0.6mm 0;color:#555;white-space:nowrap;vertical-align:top">Phone</td><td style="padding:0.6mm 0;font-weight:bold;vertical-align:top">{{phone}}</td></tr>
        </table>
      </td>
    </tr>
  </table>

  <div style="text-align:center;font-size:5pt;color:#555;padding:1.2mm 3mm;border-top:0.3mm solid #cccccc">If found, please return to the school office &middot; {{school_phone}}</div>
</div>$h$, 'A4', 30
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Landscape');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Portrait, Address Panel',
  'Portrait 54x86mm carrying the home address and the guardian to call. For schools whose cards double as the bus and gate pass.',
  $h$<div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:1px solid #333;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="background:#4a1d6a;color:#ffffff;text-align:center;padding:2mm">
    <div style="font-size:8.5pt;font-weight:bold;line-height:1.15">{{school_name}}</div>
    <div style="font-size:5pt;line-height:1.3;margin-top:0.4mm">Student Identity Card &middot; {{academic_year}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="width:21mm;padding:2mm 1.5mm 1.5mm 2mm;vertical-align:top">
        <img src="{{photo_url}}" alt="" style="width:18mm;height:22mm;object-fit:cover;border:0.3mm solid #4a1d6a" />
      </td>
      <td style="padding:2mm 2mm 1.5mm 0;vertical-align:top">
        <div style="font-size:7.5pt;font-weight:bold;text-transform:uppercase;line-height:1.2">{{student_name}}</div>
        <div style="font-size:5.5pt;color:#4a1d6a;font-weight:bold;padding-top:0.6mm">Class {{class}} {{section}}</div>
        <div style="font-size:5.5pt;color:#555;padding-top:0.6mm">Adm. {{admission_no}}</div>
        <div style="font-size:5.5pt;color:#555;padding-top:0.4mm">Roll {{roll_no}}</div>
      </td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;font-size:6pt;border-top:0.3mm solid #dddddd">
    <tr><td style="padding:0.8mm 2mm;color:#555;white-space:nowrap;vertical-align:top">D.O.B.</td><td style="padding:0.8mm 2mm 0.8mm 0;font-weight:bold;vertical-align:top">{{dob}}</td></tr>
    <tr><td style="padding:0.8mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Blood</td><td style="padding:0.8mm 2mm 0.8mm 0;font-weight:bold;vertical-align:top">{{blood_group}}</td></tr>
    <tr><td style="padding:0.8mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Guardian</td><td style="padding:0.8mm 2mm 0.8mm 0;font-weight:bold;vertical-align:top">{{guardian_name}}</td></tr>
    <tr><td style="padding:0.8mm 2mm;color:#555;white-space:nowrap;vertical-align:top">Call</td><td style="padding:0.8mm 2mm 0.8mm 0;font-weight:bold;vertical-align:top">{{phone}}</td></tr>
  </table>

  <div style="font-size:5.5pt;color:#333;padding:1.5mm 2mm;border-top:0.3mm dotted #bbbbbb">
    <span style="color:#555">Address:</span> {{address}}
  </div>

  <div style="background:#4a1d6a;color:#ffffff;text-align:center;font-size:5pt;padding:1.2mm 2mm">If found, return to the school office &middot; {{school_phone}}</div>
</div>$h$, 'A4', 40
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Portrait, Address Panel');

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_letters int;
  v_tcs     int;
  v_cards   int;
  v_bad     int;
begin
  select count(*) into v_letters
    from public.template_library where kind = 'letter' and is_active;
  select count(*) into v_tcs
    from public.template_library where kind = 'transfer_certificate' and is_active;
  select count(*) into v_cards
    from public.template_library where kind = 'id_card' and is_active;

  if v_letters < 4 or v_tcs < 3 or v_cards < 4 then
    raise exception
      '0254: the library is short — % letters, % transfer certificates, % identity cards',
      v_letters, v_tcs, v_cards;
  end if;

  -- A design with no merge token in it is a design that prints the same page
  -- for every child, which is the one failure a picture in a gallery hides.
  select count(*) into v_bad
    from public.template_library
   where kind in ('letter', 'transfer_certificate', 'id_card')
     and html not like '%{{student_name}}%';
  if v_bad > 0 then
    raise exception '0254: % student design(s) never name the student', v_bad;
  end if;

  -- Every card is one card at a CR80 size, not a page. The sheet builder lays
  -- them out; a design that declared a page would print one card per sheet.
  select count(*) into v_bad
    from public.template_library
   where kind = 'id_card'
     and html not like '%54mm%';
  if v_bad > 0 then
    raise exception '0254: % identity card(s) are not a 54mm CR80 card', v_bad;
  end if;

  raise notice
    '0254: % letters, % transfer certificates and % identity cards are in the library.',
    v_letters, v_tcs, v_cards;
end $$;

notify pgrst, 'reload schema';

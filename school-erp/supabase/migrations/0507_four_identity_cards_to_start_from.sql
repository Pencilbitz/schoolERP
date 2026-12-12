-- =============================================================================
-- 0507 — four identity cards a school can start from
--
-- The gallery had four student cards, all portrait or landscape variations of
-- the same square photograph and the same six-row table, and all of them
-- one-sided. A school that wanted the parents' names on a card had nowhere to
-- put them: the front is already full at 54x86mm.
--
-- These four add the two things schools kept asking for.
--
-- ── A round photograph ─────────────────────────────────────────────────────
-- `border-radius: 50%` over `object-fit: cover`, so whatever a parent uploaded
-- fills a circle without stretching a child's face. Both properties are on the
-- sanitiser's allow-list already; neither is new machinery.
--
-- ── A second face ──────────────────────────────────────────────────────────
-- A card template is ONE card, and the print sheet repeats it. So a two-sided
-- card is one template holding both faces side by side, with 4mm between them:
-- the office cuts out the pair and glues them back to back, which is how a
-- school without a duplex card printer has always made a two-sided card. The
-- back carries father, mother, guardian, phone and the home address — the
-- things somebody who finds a lost child needs, and the reason a card has a
-- back at all.
--
-- ── Two of them print at card size ─────────────────────────────────────────
-- 0506 named CR80 as a page. The single-face designs use it, so a school with
-- a card printer gets one card per page, edge to edge, rather than a card in
-- the corner of an A4 sheet. The two-sided pair stays on A4, because a pair is
-- wider than a blank.
--
-- Every token used is one the card path actually answers — see `toCardValues`
-- in `id-card-print.ts`. A card handed to a child with an unresolved token
-- printed on it is worse than a card with nothing there.
-- =============================================================================


insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Portrait, Circular Photo',
  'Portrait 54x86mm with a round photograph. Printed one card per page at card size, for a school that feeds blanks through a card printer.',
  $h$<div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:0.4mm solid #1f3a5f;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="background:#1f3a5f;color:#ffffff;text-align:center;padding:3mm 2mm 2.5mm">
    <div style="font-size:9pt;font-weight:bold;line-height:1.15;text-transform:uppercase;letter-spacing:0.3pt">{{school_name}}</div>
    <div style="font-size:5pt;line-height:1.3;margin-top:0.8mm">{{school_address}}</div>
  </div>

  <div style="text-align:center;padding:3mm 0 0">
    <img src="{{photo_url}}" alt="" style="width:26mm;height:26mm;object-fit:cover;border-radius:50%;border:0.6mm solid #1f3a5f" />
  </div>

  <div style="text-align:center;font-size:9.5pt;font-weight:bold;text-transform:uppercase;padding:2.5mm 2mm 0;line-height:1.2">{{student_name}}</div>
  <div style="text-align:center;font-size:6.5pt;color:#1f3a5f;font-weight:bold;padding:1mm 2mm 2.5mm">Class {{class}} {{section}} &middot; {{academic_year}}</div>

  <table style="width:100%;border-collapse:collapse;font-size:6pt">
    <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Admission No.</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{admission_no}}</td></tr>
    <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Roll No.</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{roll_no}}</td></tr>
    <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Date of birth</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{dob}}</td></tr>
    <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Blood group</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{blood_group}}</td></tr>
  </table>

  <div style="text-align:center;font-size:5pt;color:#666;padding:2mm;border-top:0.3mm dotted #bbbbbb">Valid for the session shown &middot; {{school_phone}}</div>
</div>$h$, 'ID Card', 40
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Portrait, Circular Photo');


insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Portrait, Circular Photo, Two Sides',
  'The same portrait card with a second face: father, mother, guardian, phone and home address. Laid on A4 in pairs — cut both out and glue them back to back.',
  $h$<table style="border-collapse:collapse">
  <tr>
    <td style="width:54mm;vertical-align:top;padding:0">
      <div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:0.4mm solid #1f3a5f;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111">
        <div style="background:#1f3a5f;color:#ffffff;text-align:center;padding:3mm 2mm 2.5mm">
          <div style="font-size:9pt;font-weight:bold;line-height:1.15;text-transform:uppercase;letter-spacing:0.3pt">{{school_name}}</div>
          <div style="font-size:5pt;line-height:1.3;margin-top:0.8mm">{{school_address}}</div>
        </div>

        <div style="text-align:center;padding:3mm 0 0">
          <img src="{{photo_url}}" alt="" style="width:26mm;height:26mm;object-fit:cover;border-radius:50%;border:0.6mm solid #1f3a5f" />
        </div>

        <div style="text-align:center;font-size:9.5pt;font-weight:bold;text-transform:uppercase;padding:2.5mm 2mm 0;line-height:1.2">{{student_name}}</div>
        <div style="text-align:center;font-size:6.5pt;color:#1f3a5f;font-weight:bold;padding:1mm 2mm 2.5mm">Class {{class}} {{section}} &middot; {{academic_year}}</div>

        <table style="width:100%;border-collapse:collapse;font-size:6pt">
          <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Admission No.</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{admission_no}}</td></tr>
          <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Roll No.</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{roll_no}}</td></tr>
          <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Date of birth</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{dob}}</td></tr>
          <tr><td style="padding:0.9mm 3mm;color:#666;white-space:nowrap">Blood group</td><td style="padding:0.9mm 3mm 0.9mm 0;font-weight:bold;text-align:right">{{blood_group}}</td></tr>
        </table>

        <div style="text-align:center;font-size:5pt;color:#666;padding:2mm;border-top:0.3mm dotted #bbbbbb">Valid for the session shown &middot; {{school_phone}}</div>
      </div>
    </td>
    <td style="width:4mm"></td>
    <td style="width:54mm;vertical-align:top;padding:0">
      <div style="width:54mm;height:86mm;font-family:system-ui,sans-serif;border:0.4mm solid #1f3a5f;border-radius:3mm;overflow:hidden;background:#ffffff;color:#111">
        <div style="background:#1f3a5f;color:#ffffff;text-align:center;padding:2mm">
          <div style="font-size:6.5pt;font-weight:bold;letter-spacing:0.4pt;text-transform:uppercase">Family &amp; contact</div>
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:6pt">
          <tr><td style="padding:1.6mm 3mm 0.4mm;color:#666">Father</td></tr>
          <tr><td style="padding:0 3mm 1.4mm;font-weight:bold;font-size:7pt">{{father_name}}</td></tr>
          <tr><td style="padding:0.4mm 3mm 0.4mm;color:#666">Mother</td></tr>
          <tr><td style="padding:0 3mm 1.4mm;font-weight:bold;font-size:7pt">{{mother_name}}</td></tr>
          <tr><td style="padding:0.4mm 3mm 0.4mm;color:#666">Guardian</td></tr>
          <tr><td style="padding:0 3mm 1.4mm;font-weight:bold;font-size:7pt">{{guardian_name}}</td></tr>
          <tr><td style="padding:0.4mm 3mm 0.4mm;color:#666">Phone</td></tr>
          <tr><td style="padding:0 3mm 1.4mm;font-weight:bold;font-size:7.5pt">{{phone}}</td></tr>
          <tr><td style="padding:0.4mm 3mm 0.4mm;color:#666">Address</td></tr>
          <tr><td style="padding:0 3mm 2mm;font-weight:bold;line-height:1.35">{{address}}</td></tr>
        </table>

        <div style="padding:0 3mm">
          <div style="border-top:0.3mm dotted #bbbbbb;padding-top:2mm;font-size:5pt;color:#555;line-height:1.4">This card is the property of the school and must be produced on demand. If found, please return it to the school office.</div>
        </div>

        <table style="width:100%;border-collapse:collapse;margin-top:4mm">
          <tr><td style="padding:0 3mm;text-align:right;font-size:5pt;color:#555;border-top:0.3mm solid #333333">Principal</td></tr>
        </table>
      </div>
    </td>
  </tr>
</table>$h$, 'A4', 50
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Portrait, Circular Photo, Two Sides');


insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Landscape, Circular Photo',
  'Landscape 86x54mm with a round photograph, one card per page at card size. The shape that sits flat in a wallet.',
  $h$<div style="width:86mm;height:54mm;font-family:system-ui,sans-serif;border:0.4mm solid #14532d;border-radius:2.5mm;overflow:hidden;background:#ffffff;color:#111">
  <div style="background:#14532d;color:#ffffff;padding:2mm 3mm 1.6mm">
    <div style="font-size:8.5pt;font-weight:bold;line-height:1.15;text-transform:uppercase;letter-spacing:0.3pt">{{school_name}}</div>
    <div style="font-size:5pt;line-height:1.3;margin-top:0.4mm">{{school_address}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="width:28mm;padding:2.5mm 1mm 2mm 3mm;vertical-align:top;text-align:center">
        <img src="{{photo_url}}" alt="" style="width:23mm;height:23mm;object-fit:cover;border-radius:50%;border:0.6mm solid #14532d" />
      </td>
      <td style="padding:2.5mm 3mm 2mm 0;vertical-align:top">
        <div style="font-size:9pt;font-weight:bold;text-transform:uppercase;line-height:1.2">{{student_name}}</div>
        <div style="font-size:6pt;color:#14532d;font-weight:bold;padding:0.7mm 0 1.6mm">Class {{class}} {{section}} &middot; {{academic_year}}</div>
        <table style="width:100%;border-collapse:collapse;font-size:6pt">
          <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Adm. No.</td><td style="padding:0.7mm 0;font-weight:bold">{{admission_no}}</td></tr>
          <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Roll No.</td><td style="padding:0.7mm 0;font-weight:bold">{{roll_no}}</td></tr>
          <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">D.O.B.</td><td style="padding:0.7mm 0;font-weight:bold">{{dob}}</td></tr>
          <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Blood</td><td style="padding:0.7mm 0;font-weight:bold">{{blood_group}}</td></tr>
        </table>
      </td>
    </tr>
  </table>
</div>$h$, 'ID Card Landscape', 60
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Landscape, Circular Photo');


insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'id_card', 'Identity Card — Landscape, Circular Photo, Two Sides',
  'The landscape card with a family face behind it — parents, phone and address. Laid on A4 in pairs to be cut and glued back to back.',
  $h$<table style="border-collapse:collapse">
  <tr>
    <td style="width:86mm;vertical-align:top;padding:0">
      <div style="width:86mm;height:54mm;font-family:system-ui,sans-serif;border:0.4mm solid #14532d;border-radius:2.5mm;overflow:hidden;background:#ffffff;color:#111">
        <div style="background:#14532d;color:#ffffff;padding:2mm 3mm 1.6mm">
          <div style="font-size:8.5pt;font-weight:bold;line-height:1.15;text-transform:uppercase;letter-spacing:0.3pt">{{school_name}}</div>
          <div style="font-size:5pt;line-height:1.3;margin-top:0.4mm">{{school_address}}</div>
        </div>

        <table style="width:100%;border-collapse:collapse">
          <tr>
            <td style="width:28mm;padding:2.5mm 1mm 2mm 3mm;vertical-align:top;text-align:center">
              <img src="{{photo_url}}" alt="" style="width:23mm;height:23mm;object-fit:cover;border-radius:50%;border:0.6mm solid #14532d" />
            </td>
            <td style="padding:2.5mm 3mm 2mm 0;vertical-align:top">
              <div style="font-size:9pt;font-weight:bold;text-transform:uppercase;line-height:1.2">{{student_name}}</div>
              <div style="font-size:6pt;color:#14532d;font-weight:bold;padding:0.7mm 0 1.6mm">Class {{class}} {{section}} &middot; {{academic_year}}</div>
              <table style="width:100%;border-collapse:collapse;font-size:6pt">
                <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Adm. No.</td><td style="padding:0.7mm 0;font-weight:bold">{{admission_no}}</td></tr>
                <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Roll No.</td><td style="padding:0.7mm 0;font-weight:bold">{{roll_no}}</td></tr>
                <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">D.O.B.</td><td style="padding:0.7mm 0;font-weight:bold">{{dob}}</td></tr>
                <tr><td style="padding:0.7mm 2mm 0.7mm 0;color:#666;white-space:nowrap">Blood</td><td style="padding:0.7mm 0;font-weight:bold">{{blood_group}}</td></tr>
              </table>
            </td>
          </tr>
        </table>
      </div>
    </td>
    <td style="width:4mm"></td>
    <td style="width:86mm;vertical-align:top;padding:0">
      <div style="width:86mm;height:54mm;font-family:system-ui,sans-serif;border:0.4mm solid #14532d;border-radius:2.5mm;overflow:hidden;background:#ffffff;color:#111">
        <div style="background:#14532d;color:#ffffff;padding:1.6mm 3mm">
          <div style="font-size:6pt;font-weight:bold;letter-spacing:0.4pt;text-transform:uppercase">Family &amp; contact</div>
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:6pt">
          <tr>
            <td style="width:43mm;padding:2mm 2mm 0 3mm;vertical-align:top">
              <div style="color:#666">Father</div>
              <div style="font-weight:bold;font-size:7pt;padding-bottom:1.2mm">{{father_name}}</div>
              <div style="color:#666">Mother</div>
              <div style="font-weight:bold;font-size:7pt;padding-bottom:1.2mm">{{mother_name}}</div>
              <div style="color:#666">Guardian</div>
              <div style="font-weight:bold;font-size:7pt">{{guardian_name}}</div>
            </td>
            <td style="padding:2mm 3mm 0 0;vertical-align:top">
              <div style="color:#666">Phone</div>
              <div style="font-weight:bold;font-size:7.5pt;padding-bottom:1.2mm">{{phone}}</div>
              <div style="color:#666">Address</div>
              <div style="font-weight:bold;line-height:1.35">{{address}}</div>
            </td>
          </tr>
        </table>

        <table style="width:100%;border-collapse:collapse;margin-top:2mm">
          <tr>
            <td style="padding:1.5mm 3mm 0;vertical-align:bottom;font-size:5pt;color:#555;line-height:1.35;border-top:0.3mm dotted #bbbbbb">Property of the school &middot; if found, return to {{school_phone}}</td>
            <td style="width:24mm;padding:1.5mm 3mm 0;text-align:right;font-size:5pt;color:#555;border-top:0.3mm solid #333333">Principal</td>
          </tr>
        </table>
      </div>
    </td>
  </tr>
</table>$h$, 'A4', 70
where not exists (
  select 1 from public.template_library
   where kind = 'id_card' and name = 'Identity Card — Landscape, Circular Photo, Two Sides');


/* -------------------------------------------------------------------------- */
/* Installed for every school, not only offered                               */
/* -------------------------------------------------------------------------- */

-- The gallery is global and a school picks from it, which is the normal route.
-- These four are ALSO copied into every school's own designs, because a school
-- cannot compare four cards it has not installed: the picker shows a thumbnail
-- and the real question — does my logo fit, is the address too long for the
-- band, does this child's photograph crop badly as a circle — is only answerable
-- once the design is filled with that school's own record.
--
-- `source_library_id` records where each came from, so a school that edits one
-- and later wants the original back can see which gallery entry it started as.
--
-- ── INACTIVE, and that is the whole care of it ─────────────────────────────
-- `loadIdCardTemplate` takes the first ACTIVE design ordered by name. Four new
-- designs all beginning "Identity Card — L…" or "Identity Card — P…, Circular"
-- sort ahead of "Identity Card — Portrait, Minimal", so installing them switched
-- on would have quietly changed the card every school in this database prints —
-- a different design on eight hundred children's cards, with nothing anywhere
-- saying why. The designs screen lists an inactive design with an "Inactive"
-- badge, so they are there to be opened, previewed against the school's own
-- record and switched on deliberately. Until one is, nothing changes.
insert into public.document_templates
  (school_id, kind, name, page_size, html, is_active, source_library_id)
select s.id, 'id_card', l.name, l.page_size, l.html, false, l.id
  from public.schools s
  cross join public.template_library l
 where l.kind = 'id_card'
   and l.name in (
     'Identity Card — Portrait, Circular Photo',
     'Identity Card — Portrait, Circular Photo, Two Sides',
     'Identity Card — Landscape, Circular Photo',
     'Identity Card — Landscape, Circular Photo, Two Sides'
   )
on conflict (school_id, kind, name) do nothing;

do $$
declare
  v_schools int;
  v_cards   int;
begin
  select count(*) into v_schools from public.schools;
  select count(*) into v_cards
    from public.document_templates
   where kind = 'id_card' and name like 'Identity Card — %Circular Photo%';

  if v_cards < v_schools * 4 then
    raise exception '0507: expected % card designs across % schools, found %',
      v_schools * 4, v_schools, v_cards;
  end if;

  raise notice '0507: % circular-photo card designs installed across % schools',
    v_cards, v_schools;
end $$;

-- And the check that matters: no school's printed card moved. Whatever answered
-- `loadIdCardTemplate` before this migration must still answer it.
do $$
declare
  v_hijacked int;
begin
  select count(*) into v_hijacked
    from public.document_templates t
   where t.kind = 'id_card'
     and t.is_active
     and t.name like 'Identity Card — %Circular Photo%';

  if v_hijacked > 0 then
    raise exception
      '0507: % circular-photo design(s) are active — they sort ahead of the '
      'cards schools already print and would silently replace them', v_hijacked;
  end if;
end $$;

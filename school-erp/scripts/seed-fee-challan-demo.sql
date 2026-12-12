-- =============================================================================
-- Dummy fee-challan fixture for the DEMO tenant.
--
-- Part 1 of 2: the DESIGN. Part 2 (the challans themselves) is not SQL — a
-- challan's lines are what `payableLines` computes from the fee card, arrears,
-- concessions, waivers and tax, and re-deriving that in SQL would produce a
-- fixture that disagrees with the screen it is meant to demonstrate. It is
-- issued through the application's own `issueChallan` instead; see
-- scripts/seed-fee-challan-demo.mjs.
--
-- Why a design has to exist first: `issueFeeChallan` resolves the template
-- BEFORE it writes anything, on purpose — a school with no design gets a plain
-- refusal rather than a burnt challan number and a demand nobody was handed.
-- DEMO had no `fee_challan` row at all, so every challan path in the tenant
-- refused at that first check.
--
-- The HTML is the rendered output of `src/features/fees/challan-starter.ts`
-- (CHALLAN_STARTER), passed through `sanitizeTemplateHtml` — the same layout
-- the in-app "start from a sample" button produces, so the fixture cannot drift
-- into being a design the product itself would never make. Three copies on one
-- A4 sheet: Bank, School, Student.
--
-- Re-runnable: no-ops if DEMO already has an active fee challan design.
-- =============================================================================

do $seed$
declare
  v_school uuid;
  v_id     uuid;
begin
  select id into v_school from public.schools where code = 'DEMO';
  if v_school is null then
    raise exception 'seed: no school coded DEMO';
  end if;

  select id into v_id
    from public.document_templates
   where school_id = v_school and kind = 'fee_challan' and is_active
   limit 1;

  if v_id is not null then
    raise notice 'seed: DEMO already has fee challan design %; nothing to do', v_id;
    return;
  end if;

  insert into public.document_templates (school_id, kind, name, page_size, html, is_active)
  values (v_school, 'fee_challan', 'Fee Challan — Three Copy', 'A4', $challan$<div><div style="border:1px solid #333;padding:7px 9px;margin-bottom:7px;font-family:system-ui,sans-serif;font-size:10px;line-height:1.4;color:#111">
<div style="text-align:right;font-size:9px;font-weight:bold">Bank Copy</div>
<div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
<div style="text-align:center;font-size:9px">{{school_address}}</div>
<div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN   {{academic_year}}</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
</table>
<table style="width:100%;border-collapse:collapse;margin-top:4px">
  <thead><tr><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">S.No</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Fee Head</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Instalment</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Due Date</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Amount</th></tr></thead>
  <tbody>
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;width:7%">{{line_no}}</td>
      
      <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}<span style="display:block;font-size:9px;text-transform:uppercase;color:#666">{{line_session}}</span></td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
      <td style="border:1px solid #333;padding:2px 4px;text-align:right;width:18%">{{line_amount}}</td>
    </tr>
    <tr><td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td><td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td></tr>
  </tbody>
</table>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">Bank: {{bank_name}}   A/c: {{bank_account_no}}   IFSC: {{bank_ifsc}}   Branch: {{bank_branch}}</div>
<div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
</div><div style="border:1px solid #333;padding:7px 9px;margin-bottom:7px;font-family:system-ui,sans-serif;font-size:10px;line-height:1.4;color:#111">
<div style="text-align:right;font-size:9px;font-weight:bold">School Copy</div>
<div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
<div style="text-align:center;font-size:9px">{{school_address}}</div>
<div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN   {{academic_year}}</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
</table>
<table style="width:100%;border-collapse:collapse;margin-top:4px">
  <thead><tr><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">S.No</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Fee Head</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Instalment</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Due Date</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Amount</th></tr></thead>
  <tbody>
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;width:7%">{{line_no}}</td>
      
      <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}<span style="display:block;font-size:9px;text-transform:uppercase;color:#666">{{line_session}}</span></td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
      <td style="border:1px solid #333;padding:2px 4px;text-align:right;width:18%">{{line_amount}}</td>
    </tr>
    <tr><td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td><td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td></tr>
  </tbody>
</table>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">Bank: {{bank_name}}   A/c: {{bank_account_no}}   IFSC: {{bank_ifsc}}   Branch: {{bank_branch}}</div>
<div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
</div><div style="border:1px solid #333;padding:7px 9px;margin-bottom:7px;font-family:system-ui,sans-serif;font-size:10px;line-height:1.4;color:#111">
<div style="text-align:right;font-size:9px;font-weight:bold">Student Copy</div>
<div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
<div style="text-align:center;font-size:9px">{{school_address}}</div>
<div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN   {{academic_year}}</div>
<table style="width:100%;border-collapse:collapse">
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
  <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
</table>
<table style="width:100%;border-collapse:collapse;margin-top:4px">
  <thead><tr><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">S.No</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Fee Head</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Instalment</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Due Date</th><th style="border:1px solid #333;padding:2px 4px;background:#111;color:#fff;font-size:9px">Amount</th></tr></thead>
  <tbody>
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;width:7%">{{line_no}}</td>
      
      <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}<span style="display:block;font-size:9px;text-transform:uppercase;color:#666">{{line_session}}</span></td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
      <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
      <td style="border:1px solid #333;padding:2px 4px;text-align:right;width:18%">{{line_amount}}</td>
    </tr>
    <tr><td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td><td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td></tr>
  </tbody>
</table>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
<div style="border:1px solid #333;padding:2px 4px;font-weight:bold">Bank: {{bank_name}}   A/c: {{bank_account_no}}   IFSC: {{bank_ifsc}}   Branch: {{bank_branch}}</div>
<div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
</div></div>$challan$, true)
  returning id into v_id;

  raise notice 'seed: designed fee challan % for DEMO', v_id;

  -- The mapping table is deliberately left empty: a template mapped to NO class
  -- is the school-wide default (rank 1 in `fee_document_template_for`), which is
  -- what a demo tenant wants. Mapping it to LKG would silently exclude every
  -- other class and the next person would read that as a broken resolver.

  if public.fee_document_template_for(v_school, null, 'fee_challan') is null then
    raise exception 'seed: the design was written but does not resolve';
  end if;
end $seed$;

-- =============================================================================
-- The bank the challan is payable into.
--
-- DEMO's only bank account was keyed by hand while somebody was clicking
-- around: its name is "56429366526735487" and its IFSC is "hgf6752786e". A
-- challan prints bank name, account number, IFSC and branch in a band across
-- all three copies, so a sample slip drawn on that account demonstrates
-- nothing — it reads as a rendering bug rather than as a bank challan.
--
-- The hand-keyed row is LEFT ALONE (it is somebody's test data, and archiving
-- it would change a screen they may be mid-way through). A realistic account is
-- added alongside and marked default, which is the one `issueChallan` picks:
-- it orders by `is_default desc` and takes the first active row.
-- =============================================================================

do $bank$
declare
  v_school uuid;
  v_id     uuid;
begin
  select id into v_school from public.schools where code = 'DEMO';

  select id into v_id
    from public.bank_accounts
   where school_id = v_school and name = 'State Bank of India — Fee Collection A/c';

  if v_id is not null then
    raise notice 'seed: DEMO already banks at %; nothing to do', v_id;
    return;
  end if;

  insert into public.bank_accounts
    (school_id, name, account_number, ifsc, branch, is_default, is_active)
  values
    (v_school, 'State Bank of India — Fee Collection A/c',
     '39104728615', 'SBIN0001234', 'Civil Lines', true, true)
  returning id into v_id;

  raise notice 'seed: added default bank account % for DEMO', v_id;
end $bank$;

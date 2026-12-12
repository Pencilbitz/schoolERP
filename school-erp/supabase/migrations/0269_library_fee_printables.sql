-- =============================================================================
-- 0269 — ready-made fee receipts, challans and the two fee certificates.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- 0240 built the library and 0254 filled it for the documents a school prints
-- for a CHILD — letters, transfer certificates, identity cards. The documents a
-- school prints for MONEY were left with one design between the four of them:
-- `receipt` had "Fee Receipt — Bordered", and the challan and the two fee
-- certificates had nothing at all. A bursar opening "Start from a design" on
-- the challan tab was told there was no ready-made design for this document
-- yet, and sent to a blank CKEditor page to lay out a three-copy bank slip by
-- hand — which is the single hardest thing to lay out in this product, and the
-- one where getting it wrong is discovered at a bank counter.
--
-- ── Why several per document, and in four sizes ────────────────────────────
-- Stationery is a decision a school has already made, usually decades ago, and
-- the size is most of it: an office with a pre-cut receipt book wants A6, one
-- printing two copies to keep in a file wants them side by side on A4, and a
-- school abroad wants US Letter. Offering one A4 design per document means
-- every school that does not print on A4 starts from blank anyway, which is the
-- state this migration exists to end.
--
-- So: sixteen designs across `receipt`, `fee_challan`, `fee_paid_certificate`
-- and `fee_due_certificate`, spanning A4, A5, A6 and Letter — the four sizes
-- `template_library.page_size` accepts (0240) and the four `PAGE_SIZE_CSS`
-- renders. `sort_order` groups them by size within a kind, smallest last, so
-- the gallery opens on the full-page designs most schools want.
--
-- ── Every token used is one the print path answers ─────────────────────────
-- receipt              -> `receiptValues` / `receiptLines` (features/fees/receipt-print.ts)
-- fee_challan          -> `renderChallan` (features/fees/challan-print.ts)
-- fee_paid_certificate -> `certificateData` + `certificate_no` (features/fees/certificate-print.ts)
-- fee_due_certificate  -> the same, with the due-side lines
--
-- The row tokens are the ones `LINE_FIELDS_BY_KIND` declares for that kind and
-- no others: `{{line_mode}}` on a due certificate has no payment to name, and a
-- token that resolves to nothing on every document ever printed is worse than a
-- token that is absent — the first is discovered by a parent.
--
-- The challan designs carry no `{{signatory_name}}`. That token comes from
-- `documentValues`, which the receipt and certificate paths call and the challan
-- path does not; a challan is signed by the BANK, and the stamp box is where
-- that signature goes.
--
-- ── Three rules the sanitiser imposes on every design here ─────────────────
-- Every style is inline: `<style>` is a forbidden tag and a stylesheet would be
-- stripped by the first Save.
--
-- No flex layout. `display:flex` survives sanitising but `justify-content`,
-- `gap` and `align-items` are not on the allowed-property list, so a row built
-- that way arrives with its items packed against the left margin. Every split
-- row here is a table with `text-align` on the cells — which is also what
-- prints most predictably, and what `starter-chrome.ts` calls `spread()`.
--
-- One `<tr>` per repeating line. `expandRows` (features/templates/merge.ts)
-- turns any row mentioning a `{{line_…}}` token into as many rows as the
-- document has lines, so the total belongs in a row of its OWN that mentions
-- none — otherwise the total repeats once per line.
--
-- Idempotent — each design is inserted only if no design of that kind already
-- carries the name, so re-running never duplicates a gallery card, and a design
-- an operator has since edited in the console is left exactly as they left it.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* Fee receipts — kind 'receipt'                                              */
/*                                                                            */
/* Joins "Fee Receipt — Bordered (A5)", seeded by 0240.                       */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'receipt', 'Fee Receipt — Letterhead, Full Page',
  'A full A4 page: letterhead, the payer''s particulars boxed, one line per fee head, and the amount in words. For a school that files its office copy.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:16px;margin-bottom:10px">Fee Receipt</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:10px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Receipt No.:</strong> {{receipt_no}}</td>
      <td style="padding:0;text-align:center"><strong>Session:</strong> {{academic_year}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{payment_date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;width:20%;font-weight:bold">Received from</td>
      <td style="border:1px solid #333;padding:5px 7px;width:30%">{{parent_name}}</td>
      <td style="border:1px solid #333;padding:5px 7px;width:20%;font-weight:bold">Student</td>
      <td style="border:1px solid #333;padding:5px 7px">{{student_name}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Admission No.</td>
      <td style="border:1px solid #333;padding:5px 7px">{{admission_no}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Class &amp; Section</td>
      <td style="border:1px solid #333;padding:5px 7px">{{class}} {{section}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Paid by</td>
      <td style="border:1px solid #333;padding:5px 7px">{{payment_mode}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Cheque / UTR</td>
      <td style="border:1px solid #333;padding:5px 7px">{{reference_no}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:12px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:5px 7px;background:#eeeeee;text-align:left;font-size:11px;width:8%">S.No</th>
        <th style="border:1px solid #333;padding:5px 7px;background:#eeeeee;text-align:left;font-size:11px">Particulars</th>
        <th style="border:1px solid #333;padding:5px 7px;background:#eeeeee;text-align:left;font-size:11px;width:24%">Instalment</th>
        <th style="border:1px solid #333;padding:5px 7px;background:#eeeeee;text-align:right;font-size:11px;width:20%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:5px 7px">{{line_no}}</td>
        <td style="border:1px solid #333;padding:5px 7px">{{line_particular}}</td>
        <td style="border:1px solid #333;padding:5px 7px">{{line_installment}}</td>
        <td style="border:1px solid #333;padding:5px 7px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="3" style="border:1px solid #333;padding:6px 7px;text-align:right;font-weight:bold">Total received</td>
        <td style="border:1px solid #333;padding:6px 7px;text-align:right;font-weight:bold">{{fee_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:10px"><strong>In words:</strong> {{amount_words}}</p>
  <p style="font-size:11px">{{remark}}</p>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-top:44px">
    <tr>
      <td style="padding:0;text-align:left;vertical-align:top">Received with thanks</td>
      <td style="padding:0;text-align:right;vertical-align:top">
        <div>For {{school_name}}</div>
        <div style="margin-top:30px;font-weight:bold">{{signatory_name}}</div>
        <div>{{signatory_role}}</div>
      </td>
    </tr>
  </table>

  <p style="font-size:10px;color:#444;margin-top:18px;border-top:1px dotted #999;padding-top:6px">Fees once paid are not refundable. Cheques are subject to realisation. This receipt is valid only when it carries the school seal.</p>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'receipt' and name = 'Fee Receipt — Letterhead, Full Page');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'receipt', 'Fee Receipt — Two Copies on A4',
  'The same receipt twice on one sheet, marked Office Copy and Parent Copy, with a cut line between. What a counter with one printer actually wants.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:11px;line-height:1.5;color:#111;padding:6px">
  <div style="border:1px solid #333;padding:8px 10px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px">OFFICE COPY</div>
    <div style="text-align:center;font-size:16px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:10px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px;letter-spacing:1px">FEE RECEIPT &nbsp; {{academic_year}}</div>

    <table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Receipt No.:</strong> {{receipt_no}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Date:</strong> {{payment_date}}</td>
      </tr>
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Adm. No.:</strong> {{admission_no}}</td>
      </tr>
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Class:</strong> {{class}} {{section}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Mode:</strong> {{payment_mode}}</td>
      </tr>
    </table>

    <table style="width:100%;border-collapse:collapse;margin-top:6px">
      <thead>
        <tr>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px;width:8%">#</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px">Particulars</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px;width:24%">Instalment</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:right;font-size:10px;width:20%">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:3px 5px">{{line_no}}</td>
          <td style="border:1px solid #333;padding:3px 5px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:3px 5px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:3px 5px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="3" style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">Total</td>
          <td style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">{{fee_amount}}</td>
        </tr>
      </tbody>
    </table>

    <p style="margin-top:5px;font-size:10px"><strong>In words:</strong> {{amount_words}}</p>
    <div style="text-align:right;font-size:10px;font-weight:bold;margin-top:22px">{{signatory_name}} — {{signatory_role}}</div>
  </div>

  <p style="text-align:center;font-size:9px;color:#666;border-top:1px dashed #999;margin-top:10px;padding-top:4px;margin-bottom:10px">✂ cut here</p>

  <div style="border:1px solid #333;padding:8px 10px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px">PARENT COPY</div>
    <div style="text-align:center;font-size:16px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:10px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px;letter-spacing:1px">FEE RECEIPT &nbsp; {{academic_year}}</div>

    <table style="width:100%;border-collapse:collapse;font-size:10px">
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Receipt No.:</strong> {{receipt_no}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Date:</strong> {{payment_date}}</td>
      </tr>
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Adm. No.:</strong> {{admission_no}}</td>
      </tr>
      <tr>
        <td style="padding:1px 0;text-align:left"><strong>Class:</strong> {{class}} {{section}}</td>
        <td style="padding:1px 0;text-align:right"><strong>Mode:</strong> {{payment_mode}}</td>
      </tr>
    </table>

    <table style="width:100%;border-collapse:collapse;margin-top:6px">
      <thead>
        <tr>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px;width:8%">#</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px">Particulars</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;font-size:10px;width:24%">Instalment</th>
          <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:right;font-size:10px;width:20%">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:3px 5px">{{line_no}}</td>
          <td style="border:1px solid #333;padding:3px 5px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:3px 5px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:3px 5px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="3" style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">Total</td>
          <td style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">{{fee_amount}}</td>
        </tr>
      </tbody>
    </table>

    <p style="margin-top:5px;font-size:10px"><strong>In words:</strong> {{amount_words}}</p>
    <div style="text-align:right;font-size:10px;font-weight:bold;margin-top:22px">{{signatory_name}} — {{signatory_role}}</div>
    <p style="font-size:9px;color:#444;margin-top:8px">Fees once paid are not refundable. Cheques are subject to realisation.</p>
  </div>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'receipt' and name = 'Fee Receipt — Two Copies on A4');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'receipt', 'Fee Receipt — US Letter',
  'The full-page receipt on US Letter, for schools outside India. Same fields, wider margins, no rupee assumptions in the wording.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:10px">
  <table style="width:100%;border-collapse:collapse;border-bottom:3px solid #123a5e;padding-bottom:6px">
    <tr>
      <td style="padding:0 0 6px 0;text-align:left;vertical-align:bottom">
        <div style="font-size:19px;font-weight:bold;color:#123a5e">{{school_name}}</div>
        <div style="font-size:11px">{{school_address}}</div>
      </td>
      <td style="padding:0 0 6px 0;text-align:right;vertical-align:bottom;font-size:11px">
        <div>{{school_phone}}</div>
        <div>{{school_email}}</div>
      </td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:18px;margin-bottom:14px">Official Fee Receipt</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Receipt No.:</strong> {{receipt_no}}</td>
      <td style="padding:0;text-align:center"><strong>Academic year:</strong> {{academic_year}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{payment_date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="border:1px solid #123a5e;padding:6px 8px;width:22%;font-weight:bold;background:#f4f7fa">Received from</td>
      <td style="border:1px solid #123a5e;padding:6px 8px">{{parent_name}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #123a5e;padding:6px 8px;font-weight:bold;background:#f4f7fa">On behalf of</td>
      <td style="border:1px solid #123a5e;padding:6px 8px">{{student_name}} &nbsp;·&nbsp; Adm. No. {{admission_no}} &nbsp;·&nbsp; Grade {{class}} {{section}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #123a5e;padding:6px 8px;font-weight:bold;background:#f4f7fa">Payment method</td>
      <td style="border:1px solid #123a5e;padding:6px 8px">{{payment_mode}} &nbsp;·&nbsp; Reference {{reference_no}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:14px">
    <thead>
      <tr>
        <th style="border-bottom:2px solid #123a5e;padding:6px 8px;text-align:left;font-size:11px;width:8%">#</th>
        <th style="border-bottom:2px solid #123a5e;padding:6px 8px;text-align:left;font-size:11px">Description</th>
        <th style="border-bottom:2px solid #123a5e;padding:6px 8px;text-align:left;font-size:11px;width:24%">Period</th>
        <th style="border-bottom:2px solid #123a5e;padding:6px 8px;text-align:right;font-size:11px;width:20%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border-bottom:1px solid #cccccc;padding:6px 8px">{{line_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px 8px">{{line_particular}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px 8px">{{line_installment}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px 8px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="3" style="border-bottom:2px solid #123a5e;padding:7px 8px;text-align:right;font-weight:bold">Total paid</td>
        <td style="border-bottom:2px solid #123a5e;padding:7px 8px;text-align:right;font-weight:bold">{{fee_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:12px"><strong>Amount in words:</strong> {{amount_words}}</p>
  <p style="font-size:11px">{{remark}}</p>

  <div style="margin-top:48px;text-align:right">
    <div style="font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}, {{school_name}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:22px;border-top:1px dotted #999;padding-top:6px">Retain this receipt for your records. Payments by cheque are credited subject to clearance.</p>
</div>$h$, 'Letter', 30
where not exists (
  select 1 from public.template_library
   where kind = 'receipt' and name = 'Fee Receipt — US Letter');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'receipt', 'Fee Receipt — Counter Slip (A6)',
  'The small slip torn off at a busy counter. Name, class, what was paid and the total — nothing that needs a second read.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.45;color:#111;padding:4px">
  <div style="text-align:center;font-size:14px;font-weight:bold">{{school_name}}</div>
  <div style="text-align:center;font-size:9px">{{school_address}}</div>
  <div style="text-align:center;font-size:9px">Tel: {{school_phone}}</div>

  <div style="text-align:center;font-weight:bold;letter-spacing:1px;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE RECEIPT</div>

  <table style="width:100%;border-collapse:collapse;font-size:9px">
    <tr>
      <td style="padding:1px 0;text-align:left"><strong>No.:</strong> {{receipt_no}}</td>
      <td style="padding:1px 0;text-align:right">{{payment_date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:4px;font-size:9px">
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:32%">Student</td>
      <td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Adm. No.</td>
      <td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Class</td>
      <td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:4px;font-size:9px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:2px 4px;background:#eeeeee;text-align:left">Particulars</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#eeeeee;text-align:right;width:34%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:2px 4px">{{line_particular}} {{line_installment}}</td>
        <td style="border:1px solid #333;padding:2px 4px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td style="border:1px solid #333;padding:3px 4px;text-align:right;font-weight:bold">Total</td>
        <td style="border:1px solid #333;padding:3px 4px;text-align:right;font-weight:bold">{{fee_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:4px;font-size:9px">Mode: {{payment_mode}} {{reference_no}}</p>
  <div style="text-align:right;font-size:9px;font-weight:bold;margin-top:18px">{{signatory_role}}</div>
  <p style="font-size:8px;color:#444;margin-top:6px">Fees once paid are not refundable.</p>
</div>$h$, 'A6', 40
where not exists (
  select 1 from public.template_library
   where kind = 'receipt' and name = 'Fee Receipt — Counter Slip (A6)');

/* -------------------------------------------------------------------------- */
/* Fee challans — kind 'fee_challan'                                          */
/*                                                                            */
/* The library had nothing for this kind. A challan is the hardest of the four */
/* to lay out from blank: the copies have to be identical, the bank details    */
/* have to be on every one of them, and the stamp box has to survive being     */
/* folded. Every design here carries {{challan_no}} on every copy — a number   */
/* that appears on the parent's copy alone matches nothing when the stamped    */
/* slip comes back (0062).                                                    */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_challan', 'Fee Challan — Three Copies (A4)',
  'Bank, School and Student copies down one A4 sheet, each with the full particulars, the bank account and its own stamp box. The standard Indian bank challan.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.4;color:#111;padding:4px">
  <div style="border:1px solid #333;padding:7px 9px;margin-bottom:7px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px">BANK COPY</div>
    <div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse">
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:4px">
      <thead><tr>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left;width:7%">S.No</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Fee Head</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Instalment</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Due Date</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:right;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:2px 4px">{{line_no}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">Bank: {{bank_name}} &nbsp; A/c: {{bank_account_no}} &nbsp; IFSC: {{bank_ifsc}} &nbsp; Branch: {{bank_branch}}</div>
    <div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
  </div>

  <div style="border:1px solid #333;padding:7px 9px;margin-bottom:7px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px">SCHOOL COPY</div>
    <div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse">
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:4px">
      <thead><tr>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left;width:7%">S.No</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Fee Head</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Instalment</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Due Date</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:right;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:2px 4px">{{line_no}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">Bank: {{bank_name}} &nbsp; A/c: {{bank_account_no}} &nbsp; IFSC: {{bank_ifsc}} &nbsp; Branch: {{bank_branch}}</div>
    <div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
  </div>

  <div style="border:1px solid #333;padding:7px 9px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px">STUDENT COPY</div>
    <div style="text-align:center;font-size:13px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:5px;margin-bottom:5px;padding-top:2px;padding-bottom:2px">FEE CHALLAN &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse">
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Challan No.</td><td style="border:1px solid #333;padding:2px 4px">{{challan_no}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold;width:18%">Issued</td><td style="border:1px solid #333;padding:2px 4px">{{issue_date}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Student</td><td style="border:1px solid #333;padding:2px 4px">{{student_name}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Admission No.</td><td style="border:1px solid #333;padding:2px 4px">{{admission_no}}</td></tr>
      <tr><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Class</td><td style="border:1px solid #333;padding:2px 4px">{{class}} {{section}}</td><td style="border:1px solid #333;padding:2px 4px;font-weight:bold">Pay by</td><td style="border:1px solid #333;padding:2px 4px">{{valid_till}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:4px">
      <thead><tr>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left;width:7%">S.No</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Fee Head</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Instalment</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:left">Due Date</th>
        <th style="border:1px solid #333;padding:2px 4px;background:#111111;color:#ffffff;font-size:9px;text-align:right;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:2px 4px">{{line_no}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:2px 4px">{{line_due_date}}</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">Total payable</td>
          <td style="border:1px solid #333;padding:2px 4px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">In words: {{total_words}}</div>
    <div style="border:1px solid #333;border-top:0;padding:2px 4px;font-weight:bold">Bank: {{bank_name}} &nbsp; A/c: {{bank_account_no}} &nbsp; IFSC: {{bank_ifsc}} &nbsp; Branch: {{bank_branch}}</div>
    <div style="margin-top:14px;font-size:9px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
    <p style="font-size:8px;color:#444;margin-top:5px">Keep this copy. The school will credit the payment once the bank reports it.</p>
  </div>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'fee_challan' and name = 'Fee Challan — Three Copies (A4)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_challan', 'Fee Challan — Three Copies (US Letter)',
  'The same three-copy challan on US Letter, with the bank block worded for an account number and a routing code rather than an IFSC.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.45;color:#111;padding:6px">
  <div style="border:1px solid #123a5e;padding:8px 10px;margin-bottom:8px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px;color:#123a5e">BANK COPY</div>
    <div style="text-align:center;font-size:14px;font-weight:bold;color:#123a5e">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;letter-spacing:1px;border-top:1px solid #123a5e;border-bottom:1px solid #123a5e;margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px">TUITION PAYMENT SLIP &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse;font-size:9px">
      <tr><td style="padding:1px 0;text-align:left"><strong>Slip No.:</strong> {{challan_no}}</td><td style="padding:1px 0;text-align:center"><strong>Issued:</strong> {{issue_date}}</td><td style="padding:1px 0;text-align:right"><strong>Pay by:</strong> {{valid_till}}</td></tr>
      <tr><td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td><td style="padding:1px 0;text-align:center"><strong>ID:</strong> {{admission_no}}</td><td style="padding:1px 0;text-align:right"><strong>Grade:</strong> {{class}} {{section}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:5px">
      <thead><tr>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px;width:7%">#</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Description</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Period</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Due</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-size:9px;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_no}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_particular}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_installment}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_due_date}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">Total due</td>
          <td style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <p style="font-size:9px;margin-top:4px"><strong>In words:</strong> {{total_words}}</p>
    <p style="font-size:9px;margin-top:2px"><strong>Remit to:</strong> {{bank_name}} · Account {{bank_account_no}} · Code {{bank_ifsc}} · {{bank_branch}}</p>
    <div style="margin-top:16px;font-size:9px;text-align:right;font-weight:bold">Teller Stamp &amp; Signature</div>
  </div>

  <div style="border:1px solid #123a5e;padding:8px 10px;margin-bottom:8px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px;color:#123a5e">SCHOOL COPY</div>
    <div style="text-align:center;font-size:14px;font-weight:bold;color:#123a5e">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;letter-spacing:1px;border-top:1px solid #123a5e;border-bottom:1px solid #123a5e;margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px">TUITION PAYMENT SLIP &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse;font-size:9px">
      <tr><td style="padding:1px 0;text-align:left"><strong>Slip No.:</strong> {{challan_no}}</td><td style="padding:1px 0;text-align:center"><strong>Issued:</strong> {{issue_date}}</td><td style="padding:1px 0;text-align:right"><strong>Pay by:</strong> {{valid_till}}</td></tr>
      <tr><td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td><td style="padding:1px 0;text-align:center"><strong>ID:</strong> {{admission_no}}</td><td style="padding:1px 0;text-align:right"><strong>Grade:</strong> {{class}} {{section}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:5px">
      <thead><tr>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px;width:7%">#</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Description</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Period</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Due</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-size:9px;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_no}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_particular}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_installment}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_due_date}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">Total due</td>
          <td style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <p style="font-size:9px;margin-top:4px"><strong>In words:</strong> {{total_words}}</p>
    <p style="font-size:9px;margin-top:2px"><strong>Remit to:</strong> {{bank_name}} · Account {{bank_account_no}} · Code {{bank_ifsc}} · {{bank_branch}}</p>
    <div style="margin-top:16px;font-size:9px;text-align:right;font-weight:bold">Teller Stamp &amp; Signature</div>
  </div>

  <div style="border:1px solid #123a5e;padding:8px 10px">
    <div style="text-align:right;font-size:9px;font-weight:bold;letter-spacing:1px;color:#123a5e">FAMILY COPY</div>
    <div style="text-align:center;font-size:14px;font-weight:bold;color:#123a5e">{{school_name}}</div>
    <div style="text-align:center;font-size:9px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;letter-spacing:1px;border-top:1px solid #123a5e;border-bottom:1px solid #123a5e;margin-top:6px;margin-bottom:6px;padding-top:2px;padding-bottom:2px">TUITION PAYMENT SLIP &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse;font-size:9px">
      <tr><td style="padding:1px 0;text-align:left"><strong>Slip No.:</strong> {{challan_no}}</td><td style="padding:1px 0;text-align:center"><strong>Issued:</strong> {{issue_date}}</td><td style="padding:1px 0;text-align:right"><strong>Pay by:</strong> {{valid_till}}</td></tr>
      <tr><td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td><td style="padding:1px 0;text-align:center"><strong>ID:</strong> {{admission_no}}</td><td style="padding:1px 0;text-align:right"><strong>Grade:</strong> {{class}} {{section}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:5px">
      <thead><tr>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px;width:7%">#</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Description</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Period</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:left;font-size:9px">Due</th>
        <th style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-size:9px;width:18%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_no}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_particular}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_installment}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px">{{line_due_date}}</td>
          <td style="border-bottom:1px solid #cccccc;padding:3px 5px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="4" style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">Total due</td>
          <td style="border-bottom:2px solid #123a5e;padding:3px 5px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <p style="font-size:9px;margin-top:4px"><strong>In words:</strong> {{total_words}}</p>
    <p style="font-size:9px;margin-top:2px"><strong>Remit to:</strong> {{bank_name}} · Account {{bank_account_no}} · Code {{bank_ifsc}} · {{bank_branch}}</p>
    <div style="margin-top:16px;font-size:9px;text-align:right;font-weight:bold">Teller Stamp &amp; Signature</div>
    <p style="font-size:8px;color:#444;margin-top:5px">Keep this copy. The payment is credited once the bank reports it.</p>
  </div>
</div>$h$, 'Letter', 20
where not exists (
  select 1 from public.template_library
   where kind = 'fee_challan' and name = 'Fee Challan — Three Copies (US Letter)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_challan', 'Fee Challan — Two Copies (A5)',
  'Bank copy and student copy on a half sheet, for a school that keeps its record in the ERP rather than on paper. Half the stationery of the three-copy design.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:9px;line-height:1.35;color:#111;padding:4px">
  <div style="border:1px solid #333;padding:6px 7px;margin-bottom:6px">
    <div style="text-align:right;font-size:8px;font-weight:bold;letter-spacing:1px">BANK COPY</div>
    <div style="text-align:center;font-size:12px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:8px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:4px;margin-bottom:4px;padding-top:1px;padding-bottom:1px">FEE CHALLAN &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse;font-size:8px">
      <tr><td style="padding:1px 0;text-align:left"><strong>Challan:</strong> {{challan_no}}</td><td style="padding:1px 0;text-align:right"><strong>Pay by:</strong> {{valid_till}}</td></tr>
      <tr><td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td><td style="padding:1px 0;text-align:right"><strong>Adm:</strong> {{admission_no}} · {{class}} {{section}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:3px">
      <thead><tr>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:left;font-size:8px">Fee Head</th>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:left;font-size:8px;width:24%">Instalment</th>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:right;font-size:8px;width:22%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:1px 3px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:1px 3px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:1px 3px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="2" style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">Total payable</td>
          <td style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <div style="border:1px solid #333;border-top:0;padding:1px 3px;font-weight:bold;font-size:8px">{{bank_name}} &nbsp; A/c {{bank_account_no}} &nbsp; IFSC {{bank_ifsc}}</div>
    <div style="margin-top:12px;font-size:8px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
  </div>

  <div style="border:1px solid #333;padding:6px 7px">
    <div style="text-align:right;font-size:8px;font-weight:bold;letter-spacing:1px">STUDENT COPY</div>
    <div style="text-align:center;font-size:12px;font-weight:bold">{{school_name}}</div>
    <div style="text-align:center;font-size:8px">{{school_address}}</div>
    <div style="text-align:center;font-weight:bold;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:4px;margin-bottom:4px;padding-top:1px;padding-bottom:1px">FEE CHALLAN &nbsp; {{academic_year}}</div>
    <table style="width:100%;border-collapse:collapse;font-size:8px">
      <tr><td style="padding:1px 0;text-align:left"><strong>Challan:</strong> {{challan_no}}</td><td style="padding:1px 0;text-align:right"><strong>Pay by:</strong> {{valid_till}}</td></tr>
      <tr><td style="padding:1px 0;text-align:left"><strong>Student:</strong> {{student_name}}</td><td style="padding:1px 0;text-align:right"><strong>Adm:</strong> {{admission_no}} · {{class}} {{section}}</td></tr>
    </table>
    <table style="width:100%;border-collapse:collapse;margin-top:3px">
      <thead><tr>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:left;font-size:8px">Fee Head</th>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:left;font-size:8px;width:24%">Instalment</th>
        <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:right;font-size:8px;width:22%">Amount</th>
      </tr></thead>
      <tbody>
        <tr>
          <td style="border:1px solid #333;padding:1px 3px">{{line_particular}}</td>
          <td style="border:1px solid #333;padding:1px 3px">{{line_installment}}</td>
          <td style="border:1px solid #333;padding:1px 3px;text-align:right">{{line_amount}}</td>
        </tr>
        <tr>
          <td colspan="2" style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">Total payable</td>
          <td style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">{{total_amount}}</td>
        </tr>
      </tbody>
    </table>
    <div style="border:1px solid #333;border-top:0;padding:1px 3px;font-weight:bold;font-size:8px">{{bank_name}} &nbsp; A/c {{bank_account_no}} &nbsp; IFSC {{bank_ifsc}}</div>
    <div style="margin-top:12px;font-size:8px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
    <p style="font-size:7px;color:#444;margin-top:4px">In words: {{total_words}}</p>
  </div>
</div>$h$, 'A5', 30
where not exists (
  select 1 from public.template_library
   where kind = 'fee_challan' and name = 'Fee Challan — Two Copies (A5)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_challan', 'Fee Challan — Bank Counter Slip (A6)',
  'One copy, the size of a paying-in slip: who is paying, for what, into which account, and a stamp box. For a school whose bank keeps its own record.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:9px;line-height:1.4;color:#111;padding:4px">
  <div style="text-align:center;font-size:12px;font-weight:bold">{{school_name}}</div>
  <div style="text-align:center;font-size:8px">{{school_address}}</div>
  <div style="text-align:center;font-weight:bold;letter-spacing:1px;border-top:1px solid #333;border-bottom:1px solid #333;margin-top:4px;margin-bottom:4px;padding-top:1px;padding-bottom:1px">FEE CHALLAN</div>

  <table style="width:100%;border-collapse:collapse;font-size:8px">
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold;width:34%">Challan No.</td><td style="border:1px solid #333;padding:2px 3px">{{challan_no}}</td></tr>
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold">Issued</td><td style="border:1px solid #333;padding:2px 3px">{{issue_date}}</td></tr>
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold">Pay on or before</td><td style="border:1px solid #333;padding:2px 3px">{{valid_till}}</td></tr>
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold">Student</td><td style="border:1px solid #333;padding:2px 3px">{{student_name}}</td></tr>
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold">Admission No.</td><td style="border:1px solid #333;padding:2px 3px">{{admission_no}}</td></tr>
    <tr><td style="border:1px solid #333;padding:2px 3px;font-weight:bold">Class</td><td style="border:1px solid #333;padding:2px 3px">{{class}} {{section}}</td></tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:4px;font-size:8px">
    <thead><tr>
      <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:left">Fee Head</th>
      <th style="border:1px solid #333;padding:1px 3px;background:#eeeeee;text-align:right;width:32%">Amount</th>
    </tr></thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:1px 3px">{{line_particular}} {{line_installment}}</td>
        <td style="border:1px solid #333;padding:1px 3px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">Total payable</td>
        <td style="border:1px solid #333;padding:2px 3px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="font-size:8px;margin-top:3px"><strong>In words:</strong> {{total_words}}</p>
  <div style="border:1px solid #333;padding:2px 3px;font-size:8px;font-weight:bold;margin-top:3px">{{bank_name}} · A/c {{bank_account_no}} · IFSC {{bank_ifsc}} · {{bank_branch}}</div>
  <div style="margin-top:16px;font-size:8px;text-align:right;font-weight:bold">Bank Stamp &amp; Signature</div>
</div>$h$, 'A6', 40
where not exists (
  select 1 from public.template_library
   where kind = 'fee_challan' and name = 'Fee Challan — Bank Counter Slip (A6)');

/* -------------------------------------------------------------------------- */
/* Paid fee certificates — kind 'fee_paid_certificate'                        */
/*                                                                            */
/* Nothing prints until a design exists (`issueFeeCertificate` says so), so a  */
/* school with an empty library had the print button refusing and a blank      */
/* editor as the only way out. One line per receipt, because that is how a     */
/* parent's accountant matches it against a bank statement.                    */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_paid_certificate', 'Paid Fee Certificate — Statement (A4)',
  'The plain statement: the child''s particulars, then every receipt of the session with its date, mode and amount, totalled and set out in words.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:18px;margin-bottom:10px">Paid Fee Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date of issue:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-bottom:8px">This is to certify that the fees listed below have been received from the parent or guardian of:</p>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;width:22%;font-weight:bold">Student</td>
      <td style="border:1px solid #333;padding:5px 7px">{{student_name}}</td>
      <td style="border:1px solid #333;padding:5px 7px;width:22%;font-weight:bold">Admission No.</td>
      <td style="border:1px solid #333;padding:5px 7px">{{admission_no}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Father / Guardian</td>
      <td style="border:1px solid #333;padding:5px 7px">{{father_name}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Class &amp; Section</td>
      <td style="border:1px solid #333;padding:5px 7px">{{class}} {{section}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Academic session</td>
      <td style="border:1px solid #333;padding:5px 7px">{{academic_year}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Fee category</td>
      <td style="border:1px solid #333;padding:5px 7px">{{fee_category}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:12px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px;width:7%">S.No</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Receipt No.</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Date</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Towards</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Mode</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:right;font-size:11px;width:18%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:5px 6px">{{line_no}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_receipt_no}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_date}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_particular}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_mode}}</td>
        <td style="border:1px solid #333;padding:5px 6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="5" style="border:1px solid #333;padding:6px;text-align:right;font-weight:bold">Total received</td>
        <td style="border:1px solid #333;padding:6px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:10px"><strong>In words:</strong> {{total_words}}</p>
  <p>Of {{total_charged}} charged for the session, {{total_paid}} has been received as at the date of this certificate.</p>
  <p>Issued at the request of the parent or guardian.</p>

  <div style="margin-top:44px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:32px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:20px;border-top:1px dotted #999;padding-top:6px">This certificate reflects payments received and not subsequently reversed as at {{date}}. Valid only when it carries the school seal.</p>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'fee_paid_certificate' and name = 'Paid Fee Certificate — Statement (A4)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_paid_certificate', 'Paid Fee Certificate — Income Tax Claim (A4)',
  'The version a parent files with an employer or a tax return: the tuition total called out in a box, the declaration paragraph, and the receipts underneath as the supporting schedule.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.7;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:3px solid #123a5e;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;color:#123a5e;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-top:12px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <div style="text-align:center;font-size:14px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:20px;margin-bottom:16px;text-decoration:underline">Certificate of Fees Paid</div>

  <p style="margin-bottom:12px">This is to certify that <strong>{{father_name}}</strong>, parent or guardian of <strong>{{student_name}}</strong> (Admission No. <strong>{{admission_no}}</strong>), a student of Class <strong>{{class}} {{section}}</strong> of this school during the academic session <strong>{{academic_year}}</strong>, has paid the school fees detailed in the schedule below.</p>

  <table style="width:100%;border-collapse:collapse;margin-top:6px;margin-bottom:14px">
    <tr>
      <td style="border:2px solid #123a5e;padding:10px 12px;text-align:center;background:#f4f7fa">
        <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase">Total fees paid in the session</div>
        <div style="font-size:22px;font-weight:bold;color:#123a5e">{{total_amount}}</div>
        <div style="font-size:11px">({{total_words}})</div>
      </td>
    </tr>
  </table>

  <p style="margin-bottom:6px;font-weight:bold">Schedule of payments</p>

  <table style="width:100%;border-collapse:collapse">
    <thead>
      <tr>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:left;font-size:11px;width:7%">S.No</th>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:left;font-size:11px">Receipt No.</th>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:left;font-size:11px">Date</th>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:left;font-size:11px">Towards</th>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:left;font-size:11px">Mode / Ref.</th>
        <th style="border-bottom:2px solid #123a5e;padding:5px 6px;text-align:right;font-size:11px;width:18%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px">{{line_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px">{{line_receipt_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px">{{line_date}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px">{{line_particular}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px">{{line_mode}} {{line_reference}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:5px 6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="5" style="border-bottom:2px solid #123a5e;padding:6px;text-align:right;font-weight:bold">Total</td>
        <td style="border-bottom:2px solid #123a5e;padding:6px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:14px">The amounts shown above are exclusive of any late fee, fine or refundable deposit unless stated in the particulars. No part of this amount has been refunded as at the date of this certificate.</p>

  <div style="margin-top:44px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:32px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:20px;border-top:1px dotted #999;padding-top:6px">Issued for the purpose of income tax or reimbursement claims. Valid only when it carries the school seal; any alteration renders it invalid.</p>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'fee_paid_certificate' and name = 'Paid Fee Certificate — Income Tax Claim (A4)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_paid_certificate', 'Paid Fee Certificate — US Letter',
  'The statement on US Letter, worded for a school outside India: tuition paid, the payment schedule, and a signature block.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.65;color:#111;padding:10px">
  <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #333">
    <tr>
      <td style="padding:0 0 6px 0;text-align:left;vertical-align:bottom">
        <div style="font-size:19px;font-weight:bold">{{school_name}}</div>
        <div style="font-size:11px">{{school_address}}</div>
      </td>
      <td style="padding:0 0 6px 0;text-align:right;vertical-align:bottom;font-size:11px">
        <div>{{school_phone}}</div>
        <div>{{school_email}}</div>
      </td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:20px;margin-bottom:12px">Statement of Tuition Paid</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:14px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Issued:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-bottom:12px">This statement confirms the tuition and fees received by this school for <strong>{{student_name}}</strong> (Student ID <strong>{{admission_no}}</strong>, Grade <strong>{{class}} {{section}}</strong>) for the academic year <strong>{{academic_year}}</strong>, paid by <strong>{{parent_name}}</strong>.</p>

  <table style="width:100%;border-collapse:collapse">
    <thead>
      <tr>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px;width:7%">#</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Receipt</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Date</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Description</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Method</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:right;font-size:11px;width:18%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_receipt_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_date}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_particular}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_mode}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="5" style="border-bottom:2px solid #333;padding:7px;text-align:right;font-weight:bold">Total received</td>
        <td style="border-bottom:2px solid #333;padding:7px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:12px"><strong>In words:</strong> {{total_words}}</p>
  <p>Assessed for the year: {{total_charged}} &nbsp;·&nbsp; Received to date: {{total_paid}} &nbsp;·&nbsp; Outstanding: {{total_due}}</p>

  <div style="margin-top:48px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:32px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:20px;border-top:1px dotted #999;padding-top:6px">This statement reflects payments received and not subsequently reversed as at {{date}}.</p>
</div>$h$, 'Letter', 30
where not exists (
  select 1 from public.template_library
   where kind = 'fee_paid_certificate' and name = 'Paid Fee Certificate — US Letter');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_paid_certificate', 'Paid Fee Certificate — Compact (A5)',
  'Half a sheet, handed over at the counter while the parent waits. The receipts and the total, and nothing that has to be read twice.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.5;color:#111;padding:5px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:5px">
    <div style="font-size:15px;font-weight:bold">{{school_name}}</div>
    <div style="font-size:9px">{{school_address}}</div>
  </div>

  <div style="text-align:center;font-size:12px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;margin-top:10px;margin-bottom:6px">Paid Fee Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:9px;margin-bottom:6px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;font-size:9px">
    <tr>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold;width:26%">Student</td>
      <td style="border:1px solid #333;padding:3px 5px">{{student_name}}</td>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold;width:22%">Adm. No.</td>
      <td style="border:1px solid #333;padding:3px 5px">{{admission_no}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold">Class</td>
      <td style="border:1px solid #333;padding:3px 5px">{{class}} {{section}}</td>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold">Session</td>
      <td style="border:1px solid #333;padding:3px 5px">{{academic_year}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:9px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;width:7%">#</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Receipt</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Date</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Towards</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:right;width:20%">Amount</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:3px 5px">{{line_no}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_receipt_no}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_date}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_particular}}</td>
        <td style="border:1px solid #333;padding:3px 5px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="4" style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">Total received</td>
        <td style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:5px;font-size:9px"><strong>In words:</strong> {{total_words}}</p>

  <div style="margin-top:26px;text-align:right;font-size:9px">
    <div style="font-weight:bold">{{signatory_name}}</div>
    <div>{{signatory_role}}, {{school_name}}</div>
  </div>

  <p style="font-size:8px;color:#444;margin-top:10px">Reflects payments received and not reversed as at {{date}}. Valid with the school seal.</p>
</div>$h$, 'A5', 40
where not exists (
  select 1 from public.template_library
   where kind = 'fee_paid_certificate' and name = 'Paid Fee Certificate — Compact (A5)');

/* -------------------------------------------------------------------------- */
/* Fee due certificates — kind 'fee_due_certificate'                          */
/*                                                                            */
/* Only instalments that still owe something are listed, so `{{line_charged}}` */
/* and `{{line_paid}}` are the two columns that make a part-paid instalment    */
/* legible — without them a parent who has paid half reads a certificate       */
/* saying they owe the whole thing.                                           */
/* -------------------------------------------------------------------------- */

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_due_certificate', 'Fee Due Certificate — Instalment Table (A4)',
  'Head by head and instalment by instalment: what was charged, what has been paid against it, and what is still owed. The version asked for before a transfer certificate is issued.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.6;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:18px;margin-bottom:10px">Fee Due Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:12px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date of issue:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-bottom:8px">This is to certify that the fees listed below remain outstanding against:</p>

  <table style="width:100%;border-collapse:collapse">
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;width:22%;font-weight:bold">Student</td>
      <td style="border:1px solid #333;padding:5px 7px">{{student_name}}</td>
      <td style="border:1px solid #333;padding:5px 7px;width:22%;font-weight:bold">Admission No.</td>
      <td style="border:1px solid #333;padding:5px 7px">{{admission_no}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Father / Guardian</td>
      <td style="border:1px solid #333;padding:5px 7px">{{father_name}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Class &amp; Section</td>
      <td style="border:1px solid #333;padding:5px 7px">{{class}} {{section}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Academic session</td>
      <td style="border:1px solid #333;padding:5px 7px">{{academic_year}}</td>
      <td style="border:1px solid #333;padding:5px 7px;font-weight:bold">Fee category</td>
      <td style="border:1px solid #333;padding:5px 7px">{{fee_category}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:12px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px;width:7%">S.No</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Fee Head</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Instalment</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:left;font-size:11px">Due Date</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:right;font-size:11px">Charged</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:right;font-size:11px">Paid</th>
        <th style="border:1px solid #333;padding:5px 6px;background:#eeeeee;text-align:right;font-size:11px;width:16%">Still Due</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:5px 6px">{{line_no}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_particular}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_installment}}</td>
        <td style="border:1px solid #333;padding:5px 6px">{{line_due_date}}</td>
        <td style="border:1px solid #333;padding:5px 6px;text-align:right">{{line_charged}}</td>
        <td style="border:1px solid #333;padding:5px 6px;text-align:right">{{line_paid}}</td>
        <td style="border:1px solid #333;padding:5px 6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="6" style="border:1px solid #333;padding:6px;text-align:right;font-weight:bold">Total outstanding</td>
        <td style="border:1px solid #333;padding:6px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:10px"><strong>In words:</strong> {{total_words}}</p>
  <p>Of {{total_charged}} charged for the session, {{total_paid}} has been received.</p>

  <div style="margin-top:44px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:32px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:20px;border-top:1px dotted #999;padding-top:6px">Late fees, if any, are calculated to the date of issue and may change. This certificate reflects the position as at {{date}}.</p>
</div>$h$, 'A4', 10
where not exists (
  select 1 from public.template_library
   where kind = 'fee_due_certificate' and name = 'Fee Due Certificate — Instalment Table (A4)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_due_certificate', 'Fee Due Certificate — Reminder to Parent (A4)',
  'The same figures written as a letter to the parent, addressed and dated, with the outstanding amount in a box and the schedule underneath. For posting or sending home in a bag.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.75;color:#111;padding:6px">
  <div style="text-align:center;border-bottom:3px solid #7a2e0e;padding-bottom:8px">
    <div style="font-size:20px;font-weight:bold;color:#7a2e0e;letter-spacing:0.5px">{{school_name}}</div>
    <div style="font-size:11px">{{school_address}}</div>
    <div style="font-size:11px">Tel: {{school_phone}} &nbsp;&nbsp; Email: {{school_email}}</div>
  </div>

  <table style="width:100%;border-collapse:collapse;margin-top:12px;font-size:11px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Ref. No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-top:18px;margin-bottom:2px">To,</p>
  <p style="margin-bottom:2px"><strong>{{parent_name}}</strong></p>
  <p style="margin-bottom:2px">Parent / Guardian of {{student_name}}, Class {{class}} {{section}}</p>
  <p style="margin-bottom:16px">{{student_address}}</p>

  <p style="font-weight:bold;text-decoration:underline;margin-bottom:14px">Subject: Fees outstanding for the session {{academic_year}}</p>

  <p style="margin-bottom:12px">Respected Sir / Madam,</p>

  <p style="margin-bottom:12px">Our records show that the following fees remain unpaid in respect of your ward <strong>{{student_name}}</strong> (Admission No. <strong>{{admission_no}}</strong>). We request you to settle the amount at the school office at your earliest convenience.</p>

  <table style="width:100%;border-collapse:collapse;margin-bottom:14px">
    <tr>
      <td style="border:2px solid #7a2e0e;padding:9px 12px;text-align:center;background:#fdf6f2">
        <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase">Total outstanding as at {{date}}</div>
        <div style="font-size:21px;font-weight:bold;color:#7a2e0e">{{total_amount}}</div>
        <div style="font-size:11px">({{total_words}})</div>
      </td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse">
    <thead>
      <tr>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:left;font-size:11px;width:7%">S.No</th>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:left;font-size:11px">Fee Head</th>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:left;font-size:11px">Instalment</th>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:left;font-size:11px">Was due on</th>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:right;font-size:11px">Paid</th>
        <th style="border-bottom:2px solid #7a2e0e;padding:5px 6px;text-align:right;font-size:11px;width:18%">Still due</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px">{{line_no}}</td>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px">{{line_particular}}</td>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px">{{line_installment}}</td>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px">{{line_due_date}}</td>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px;text-align:right">{{line_paid}}</td>
        <td style="border-bottom:1px solid #dddddd;padding:5px 6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="5" style="border-bottom:2px solid #7a2e0e;padding:6px;text-align:right;font-weight:bold">Total</td>
        <td style="border-bottom:2px solid #7a2e0e;padding:6px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:14px">If the payment has already been made, kindly ignore this letter and send us the receipt number so that our records may be corrected. For any clarification please contact the fee counter on {{school_phone}}.</p>

  <p style="margin-top:14px">Thanking you,</p>

  <div style="margin-top:34px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:30px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:18px;border-top:1px dotted #999;padding-top:6px">Late fees, if any, are calculated to the date of this letter and may increase. Position as at {{date}}.</p>
</div>$h$, 'A4', 20
where not exists (
  select 1 from public.template_library
   where kind = 'fee_due_certificate' and name = 'Fee Due Certificate — Reminder to Parent (A4)');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_due_certificate', 'Fee Due Certificate — US Letter',
  'The outstanding-balance statement on US Letter, worded for a school outside India: assessed, received and the balance carried.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:12px;line-height:1.65;color:#111;padding:10px">
  <table style="width:100%;border-collapse:collapse;border-bottom:2px solid #333">
    <tr>
      <td style="padding:0 0 6px 0;text-align:left;vertical-align:bottom">
        <div style="font-size:19px;font-weight:bold">{{school_name}}</div>
        <div style="font-size:11px">{{school_address}}</div>
      </td>
      <td style="padding:0 0 6px 0;text-align:right;vertical-align:bottom;font-size:11px">
        <div>{{school_phone}}</div>
        <div>{{school_email}}</div>
      </td>
    </tr>
  </table>

  <div style="text-align:center;font-size:15px;font-weight:bold;text-transform:uppercase;letter-spacing:2px;margin-top:20px;margin-bottom:12px">Statement of Outstanding Fees</div>

  <table style="width:100%;border-collapse:collapse;font-size:11px;margin-bottom:14px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Statement No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Issued:</strong> {{date}}</td>
    </tr>
  </table>

  <p style="margin-bottom:12px">This statement sets out the tuition and fees still owing for <strong>{{student_name}}</strong> (Student ID <strong>{{admission_no}}</strong>, Grade <strong>{{class}} {{section}}</strong>) for the academic year <strong>{{academic_year}}</strong>.</p>

  <table style="width:100%;border-collapse:collapse">
    <thead>
      <tr>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px;width:7%">#</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Description</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Period</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:left;font-size:11px">Due date</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:right;font-size:11px">Assessed</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:right;font-size:11px">Received</th>
        <th style="border-bottom:2px solid #333;padding:6px;text-align:right;font-size:11px;width:16%">Balance</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_no}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_particular}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_installment}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px">{{line_due_date}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px;text-align:right">{{line_charged}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px;text-align:right">{{line_paid}}</td>
        <td style="border-bottom:1px solid #cccccc;padding:6px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="6" style="border-bottom:2px solid #333;padding:7px;text-align:right;font-weight:bold">Balance owing</td>
        <td style="border-bottom:2px solid #333;padding:7px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:12px"><strong>In words:</strong> {{total_words}}</p>
  <p>Assessed for the year: {{total_charged}} &nbsp;·&nbsp; Received to date: {{total_paid}}</p>

  <div style="margin-top:48px;text-align:right">
    <div>For {{school_name}}</div>
    <div style="margin-top:32px;font-weight:bold">{{signatory_name}}</div>
    <div style="font-size:11px">{{signatory_role}}</div>
  </div>

  <p style="font-size:10px;color:#444;margin-top:20px;border-top:1px dotted #999;padding-top:6px">Late fees, where applicable, are calculated to the date of issue and may change. Position as at {{date}}.</p>
</div>$h$, 'Letter', 30
where not exists (
  select 1 from public.template_library
   where kind = 'fee_due_certificate' and name = 'Fee Due Certificate — US Letter');

insert into public.template_library (kind, name, description, html, page_size, sort_order)
select 'fee_due_certificate', 'Fee Due Certificate — Counter Slip (A5)',
  'Half a sheet handed across the counter when a parent asks what is left to pay. Head, instalment, amount, total — signed and dated.',
  $h$<div style="font-family:system-ui,sans-serif;font-size:10px;line-height:1.5;color:#111;padding:5px">
  <div style="text-align:center;border-bottom:2px solid #333;padding-bottom:5px">
    <div style="font-size:15px;font-weight:bold">{{school_name}}</div>
    <div style="font-size:9px">{{school_address}}</div>
  </div>

  <div style="text-align:center;font-size:12px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;margin-top:10px;margin-bottom:6px">Fee Due Certificate</div>

  <table style="width:100%;border-collapse:collapse;font-size:9px;margin-bottom:6px">
    <tr>
      <td style="padding:0;text-align:left"><strong>Certificate No.:</strong> {{certificate_no}}</td>
      <td style="padding:0;text-align:right"><strong>Date:</strong> {{date}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;font-size:9px">
    <tr>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold;width:26%">Student</td>
      <td style="border:1px solid #333;padding:3px 5px">{{student_name}}</td>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold;width:22%">Adm. No.</td>
      <td style="border:1px solid #333;padding:3px 5px">{{admission_no}}</td>
    </tr>
    <tr>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold">Class</td>
      <td style="border:1px solid #333;padding:3px 5px">{{class}} {{section}}</td>
      <td style="border:1px solid #333;padding:3px 5px;font-weight:bold">Session</td>
      <td style="border:1px solid #333;padding:3px 5px">{{academic_year}}</td>
    </tr>
  </table>

  <table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:9px">
    <thead>
      <tr>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left;width:7%">#</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Fee Head</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Instalment</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:left">Due date</th>
        <th style="border:1px solid #333;padding:3px 5px;background:#eeeeee;text-align:right;width:22%">Still due</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="border:1px solid #333;padding:3px 5px">{{line_no}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_particular}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_installment}}</td>
        <td style="border:1px solid #333;padding:3px 5px">{{line_due_date}}</td>
        <td style="border:1px solid #333;padding:3px 5px;text-align:right">{{line_amount}}</td>
      </tr>
      <tr>
        <td colspan="4" style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">Total outstanding</td>
        <td style="border:1px solid #333;padding:3px 5px;text-align:right;font-weight:bold">{{total_amount}}</td>
      </tr>
    </tbody>
  </table>

  <p style="margin-top:5px;font-size:9px"><strong>In words:</strong> {{total_words}}</p>

  <div style="margin-top:26px;text-align:right;font-size:9px">
    <div style="font-weight:bold">{{signatory_name}}</div>
    <div>{{signatory_role}}, {{school_name}}</div>
  </div>

  <p style="font-size:8px;color:#444;margin-top:10px">Late fees, if any, are calculated to {{date}} and may change.</p>
</div>$h$, 'A5', 40
where not exists (
  select 1 from public.template_library
   where kind = 'fee_due_certificate' and name = 'Fee Due Certificate — Counter Slip (A5)');

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* Cheap, and it catches the two ways this file could be wrong in a way        */
/* nobody notices for a release: a design landing under the wrong kind (the    */
/* gallery is then empty and the operator assumes the migration did not run),  */
/* and a size the gallery cannot lay out.                                     */
/* -------------------------------------------------------------------------- */

do $verify$
declare
  v_missing text;
begin
  select string_agg(kind || ': ' || n, ', ')
    into v_missing
    from (
      select kind, count(*) as n
        from public.template_library
       where kind in ('receipt', 'fee_challan', 'fee_paid_certificate', 'fee_due_certificate')
       group by kind
      having count(*) < 4
    ) as short_galleries;

  if v_missing is not null then
    raise exception '0269: a fee gallery has fewer than four designs — %', v_missing;
  end if;

  if exists (
    select 1 from public.template_library
     where kind in ('receipt', 'fee_challan', 'fee_paid_certificate', 'fee_due_certificate')
       and page_size not in ('A4', 'A5', 'A6', 'Letter')
  ) then
    raise exception '0269: a fee design carries a page size the designer cannot lay out';
  end if;
end
$verify$;

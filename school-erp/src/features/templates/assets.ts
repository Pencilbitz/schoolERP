/**
 * Assets — reusable blocks the designer inserts as HTML.
 *
 * docs/architecture/admission/14-form-designer.md §14.6. The first four are
 * ported verbatim from the Flutter reference; the rest are the additions that
 * document names, and they exist because every one of them is something a
 * school otherwise builds by hand in the Source view and gets subtly wrong.
 *
 * Every block is plain, inline-styled HTML with no classes. A printed page has
 * no stylesheet beyond the page rules in §14.8, so a class would style nothing
 * and the school would conclude the block is broken.
 */

/**
 * What a block is FOR, which is how somebody looks for one.
 *
 * Eleven blocks in one unbroken column read as eleven unrelated things, and a
 * designer hunting for the signature line scanned all of them. Grouped by the
 * job they do, the list is four short answers to "what part of the page am I
 * building".
 */
export type TemplateAssetGroup = 'Page' | 'Letterhead' | 'Tables' | 'Footers';

/** The order the groups are offered in — the order a page is built in. */
export const TEMPLATE_ASSET_GROUPS: TemplateAssetGroup[] = [
  'Letterhead',
  'Tables',
  'Footers',
  'Page',
];

export interface TemplateAsset {
  key: string;
  label: string;
  description: string;
  group: TemplateAssetGroup;
  html: string;
}

export const TEMPLATE_ASSETS: TemplateAsset[] = [
  {
    key: 'page_break',
    label: 'Page break',
    description: 'Everything after this starts on a new sheet.',
    group: 'Page',
    html: '<div style="page-break-after:always;"></div>',
  },
  {
    key: 'label_value_table',
    label: 'Two-column table',
    description: 'Label on the left and value on the right, which is the layout used by most forms.',
    group: 'Tables',
    html:
      '<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%;">' +
      '<tr><td style="width:35%;">Label</td><td>Value</td></tr>' +
      '<tr><td>Label</td><td>Value</td></tr>' +
      '</table>',
  },
  {
    key: 'signature',
    label: 'Signature line',
    description: 'A ruled line with a caption underneath.',
    group: 'Footers',
    html:
      '<p style="margin-top:36px;">Signature: ____________________</p>' +
      '<p style="font-size:11px;color:#555;margin-top:2px;">Parent / Guardian</p>',
  },
  {
    key: 'photo_box',
    label: 'Photo box',
    description: 'Passport-size box, floated right.',
    group: 'Letterhead',
    html:
      '<div style="width:90px;height:110px;border:1px solid #999;float:right;' +
      'text-align:center;font-size:10px;color:#888;padding-top:48px;">Photo</div>',
  },
  {
    key: 'school_header',
    label: 'School header',
    description: 'Crest, name and address, pre-merged from school details.',
    group: 'Letterhead',
    html:
      '<table style="width:100%;border-collapse:collapse;margin-bottom:12px;"><tr>' +
      '<td style="width:70px;"><div style="width:64px;height:64px;border:1px solid #ccc;' +
      'text-align:center;font-size:9px;color:#999;padding-top:26px;">Logo</div></td>' +
      '<td style="text-align:center;">' +
      '<div style="font-size:20px;font-weight:bold;">$!{school_name}</div>' +
      '<div style="font-size:12px;color:#444;">$!{school_address}</div>' +
      '<div style="font-size:12px;color:#444;">$!{school_phone} · $!{school_email}</div>' +
      '</td><td style="width:70px;"></td></tr></table>' +
      '<hr style="border:none;border-top:2px solid #333;margin:0 0 12px;" />',
  },
  {
    key: 'declaration',
    label: 'Declaration block',
    description: 'The undertaking a parent signs. Edit the wording to match your prospectus.',
    group: 'Footers',
    html:
      '<div style="border:1px solid #999;padding:10px;margin-top:14px;font-size:12px;">' +
      '<p style="font-weight:bold;margin:0 0 6px;">Declaration</p>' +
      '<p style="margin:0;">I declare that the information given above is true to the best of my ' +
      'knowledge. I have read the rules of the school and undertake to abide by them.</p>' +
      '<table style="width:100%;margin-top:24px;border-collapse:collapse;"><tr>' +
      '<td>Date: $!{date}</td>' +
      '<td style="text-align:right;">Signature of Parent / Guardian</td>' +
      '</tr></table></div>',
  },
  {
    key: 'fee_table',
    label: 'Fee table',
    description: 'Particulars and amount, with a total row.',
    group: 'Tables',
    html:
      '<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%;">' +
      '<tr><th style="text-align:left;">Particulars</th><th style="text-align:right;width:30%;">Amount (₹)</th></tr>' +
      '<tr><td>$!{fee_for}</td><td style="text-align:right;">$!{fee_amount}</td></tr>' +
      '<tr><td style="font-weight:bold;">Total</td>' +
      '<td style="text-align:right;font-weight:bold;">$!{fee_amount}</td></tr>' +
      '</table>' +
      '<p style="font-size:12px;margin-top:6px;">Rupees $!{amount_words} only.</p>',
  },
  {
    key: 'parent_grid',
    label: 'Parent details grid',
    description: 'Father, mother and guardian side by side.',
    group: 'Tables',
    html:
      '<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%;">' +
      '<tr><th></th><th>Father</th><th>Mother</th><th>Guardian</th></tr>' +
      '<tr><td>Name</td><td>$!{father_name}</td><td>$!{mother_name}</td><td>$!{guardian_name}</td></tr>' +
      '<tr><td>Occupation</td><td>$!{occupation}</td><td></td><td></td></tr>' +
      '<tr><td>Phone</td><td>$!{phone}</td><td></td><td>$!{guardian_phone}</td></tr>' +
      '</table>',
  },
  {
    key: 'page_frame',
    label: 'Bordered page frame',
    description: 'A ruled border around the whole sheet.',
    group: 'Page',
    html: '<div style="border:2px solid #333;padding:14px;min-height:240mm;">Content</div>',
  },
  {
    key: 'office_use',
    label: 'For office use',
    description: 'The strip the registrar fills in by hand.',
    group: 'Footers',
    html:
      '<div style="border:1px dashed #999;padding:8px;margin-top:14px;font-size:11px;">' +
      '<p style="font-weight:bold;margin:0 0 4px;">For office use only</p>' +
      '<table style="width:100%;border-collapse:collapse;"><tr>' +
      '<td>Application No: $!{application_no}</td>' +
      '<td>Received on: ____________</td>' +
      '<td>Received by: ____________</td>' +
      '</tr></table></div>',
  },
];

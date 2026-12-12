/**
 * Open one seeded school's public admission form for NEXT year — the link
 * parents use, `<site>/admission-login/<CODE>`.
 *
 * Kept out of the numbered stages on purpose: run-all re-runs every stage for
 * whichever school it is pointed at, and a public form is not something a
 * re-run should open for a tenant that had it closed.
 *
 * A running school takes next year's admissions from November while this year
 * is still on: `portal_config` files the form into the most recent session
 * flagged for admissions, "routinely next year rather than the one currently
 * running" (0231). So this does what the office does, in the order it does it:
 *
 *   1. Settings → Academic years: add next year — not active, admissions on.
 *   2. Copy this year's structure into it (classes, sections, terms), the same
 *      rows `copySessionStructure` writes, classes closed to admission.
 *   3. Open the entry classes, Nursery to Grade 9 (a CBSE school does not
 *      take Grade 10 from outside — registration is done in Grade 9).
 *   4. The age windows for the entry classes, a year on from this year's, and
 *      next year's application and assessment fees on the same classes.
 *   5. Settings → Admission → Online form: on, an intro and a thank-you note,
 *      the window, office approval before the full form, a downloadable copy.
 *
 * Which questions the form asks (the CBSE question set, Settings → Form fields
 * → Portal) is applied in the app itself, by the admin, as a school would.
 *
 *   SCHOOL=DEMOSCHOOL node scripts/seed-running-school/open-admission-portal.mjs
 *   DRY=1 …                                         — say what it would do
 */
import { AS_OF, SCHOOL_CODE, banner, db, getSchool, must } from './lib.mjs';

const DRY = Boolean(process.env.DRY);
const CLOSED_CLASSES = ['Grade 10'];
const ENTRY_AGE = ['Nursery', 'LKG', 'UKG', 'Grade 1'];
// When the office did each step — after Deepavali, before the form opened on 2 Nov.
const SET_UP_AT = '2026-10-28T06:10:00Z';

const yearOn = (iso) => (iso ? `${Number(iso.slice(0, 4)) + 1}${iso.slice(4)}` : iso);

async function main() {
  const school = await getSchool();
  const sid = school.id;
  banner(`admission portal — ${school.code}${DRY ? ' (DRY)' : ''}`);

  /* 1. Next year ------------------------------------------------------- */
  const sessions = must('years', await db.from('academic_sessions').select('*').eq('school_id', sid).order('start_date'));
  const active = sessions.find((s) => s.is_active);
  if (!active) throw new Error('no active year');
  const nextName = `${Number(active.name.slice(0, 4)) + 1}-${Number(active.name.slice(5, 9)) + 1}`;
  let next = sessions.find((s) => s.name === nextName);
  if (!next) {
    const row = {
      school_id: sid,
      name: nextName,
      start_date: yearOn(active.start_date),
      end_date: yearOn(active.end_date),
      is_active: false,
      admission_enabled: true,
      created_at: SET_UP_AT,
    };
    console.log(`+ year ${row.name} (${row.start_date} → ${row.end_date}), admissions on`);
    if (!DRY) next = must('next year', await db.from('academic_sessions').insert(row).select('*').single());
  } else {
    console.log(`· ${next.name} exists${next.admission_enabled ? '' : ' — turning admissions on'}`);
    if (!next.admission_enabled && !DRY) must('admissions on', await db.from('academic_sessions').update({ admission_enabled: true }).eq('id', next.id));
  }
  if (DRY && !next) {
    console.log('DRY — stopping before the structure, which needs the year to exist');
    return;
  }

  /* 2. Structure, as copySessionStructure copies it ------------------- */
  const srcClasses = must('classes', await db.from('classes').select('id, name, class_type, total_capacity, sort_order, stream_id').eq('academic_session_id', active.id).order('sort_order'));
  let classes = must('next classes', await db.from('classes').select('id, name, admission_open').eq('academic_session_id', next.id));
  if (!classes.length) {
    console.log(`+ ${srcClasses.length} classes copied from ${active.name}`);
    if (!DRY) {
      classes = must('copy classes', await db.from('classes').insert(srcClasses.map((c) => ({
        school_id: sid, academic_session_id: next.id, name: c.name, class_type: c.class_type, total_capacity: c.total_capacity,
        stream_id: c.stream_id, sort_order: c.sort_order, admission_open: false, created_at: SET_UP_AT,
      }))).select('id, name, admission_open'));
      const byName = new Map(classes.map((c) => [c.name, c.id]));
      const nameOf = new Map(srcClasses.map((c) => [c.id, c.name]));
      const srcSections = must('sections', await db.from('sections').select('class_id, name, capacity, sort_order').in('class_id', srcClasses.map((c) => c.id)));
      must('copy sections', await db.from('sections').insert(srcSections.map((s) => ({
        school_id: sid, class_id: byName.get(nameOf.get(s.class_id)), name: s.name, capacity: s.capacity, sort_order: s.sort_order,
      }))));
      console.log(`+ ${srcSections.length} sections`);
    }
  } else console.log(`· ${next.name} already has ${classes.length} classes`);

  const srcTerms = must('terms', await db.from('terms').select('name, code, start_date, end_date, sort_order, weightage').eq('academic_session_id', active.id));
  const haveTerms = new Set(must('next terms', await db.from('terms').select('name').eq('academic_session_id', next.id)).map((t) => t.name));
  const terms = srcTerms.filter((t) => !haveTerms.has(t.name)).map((t) => ({
    school_id: sid, academic_session_id: next.id, name: t.name, code: t.code, start_date: yearOn(t.start_date), end_date: yearOn(t.end_date), sort_order: t.sort_order, weightage: t.weightage,
  }));
  if (terms.length) {
    console.log(`+ ${terms.length} terms`);
    if (!DRY) must('copy terms', await db.from('terms').insert(terms));
  }

  /* 3. Entry classes ---------------------------------------------------- */
  for (const c of classes) {
    const open = !CLOSED_CLASSES.includes(c.name);
    if (c.admission_open !== open && !DRY) must(`class ${c.name}`, await db.from('classes').update({ admission_open: open }).eq('id', c.id));
  }
  console.log(`✓ ${next.name}: ${classes.filter((c) => !CLOSED_CLASSES.includes(c.name)).length} classes take applications (${CLOSED_CLASSES.join(', ')} closed)`);

  /* 4. Age windows and fees, a year on ---------------------------------- */
  const thisYearIds = new Map(srcClasses.map((c) => [c.name, c.id]));
  const nextIds = new Map(classes.map((c) => [c.name, c.id]));
  const ages = must('age criteria', await db.from('admission_age_criteria').select('class_id, dob_from, dob_to, min_age, max_age').eq('school_id', sid));
  const ageRows = [];
  for (const name of ENTRY_AGE) {
    const src = ages.find((a) => a.class_id === thisYearIds.get(name));
    if (!src || !nextIds.get(name) || ages.some((a) => a.class_id === nextIds.get(name))) continue;
    ageRows.push({ school_id: sid, class_id: nextIds.get(name), dob_from: yearOn(src.dob_from), dob_to: yearOn(src.dob_to), min_age: src.min_age, max_age: src.max_age, created_at: SET_UP_AT });
  }
  if (ageRows.length) {
    console.log(`+ age windows: ${ageRows.map((a) => `${[...nextIds].find(([, id]) => id === a.class_id)[0]} ${a.dob_from}…${a.dob_to}`).join(', ')}`);
    if (!DRY) must('age criteria', await db.from('admission_age_criteria').insert(ageRows));
  }

  const fees = must('fees', await db.from('application_fees').select('id, name, amount, collect_at_stage, payment_mode, academic_session_id').eq('school_id', sid).in('academic_session_id', [active.id, next.id]));
  const feeClasses = must('fee classes', await db.from('application_fee_classes').select('application_fee_id, class_id').eq('school_id', sid));
  const receipt = must('receipt design', await db.from('document_templates').select('id').eq('school_id', sid).eq('kind', 'admission_receipt').eq('is_active', true).order('name').limit(1));
  for (const f of fees.filter((x) => x.academic_session_id === active.id)) {
    if (fees.some((x) => x.academic_session_id === next.id && x.name === f.name)) continue;
    console.log(`+ fee ${f.name} ₹${f.amount} for ${next.name}`);
    if (DRY) continue;
    const row = must('fee', await db.from('application_fees').insert({
      school_id: sid, academic_session_id: next.id, name: f.name, amount: f.amount, collect_at_stage: f.collect_at_stage, payment_mode: f.payment_mode, created_at: SET_UP_AT,
    }).select('id').single());
    const nameOfThis = new Map(srcClasses.map((c) => [c.id, c.name]));
    const on = feeClasses.filter((x) => x.application_fee_id === f.id).map((x) => nextIds.get(nameOfThis.get(x.class_id))).filter(Boolean);
    if (on.length) must('fee classes', await db.from('application_fee_classes').insert(on.map((class_id) => ({ school_id: sid, application_fee_id: row.id, class_id, academic_session_id: next.id }))));
    if (receipt.length) must('receipt link', await db.from('document_template_application_fees').insert({ school_id: sid, template_id: receipt[0].id, application_fee_id: row.id }));
  }

  /* 5. The online form ------------------------------------------------- */
  const row = must('school', await db.from('schools').select('name, phone, email').eq('id', sid).single());
  const contact = [row.phone, row.email].filter(Boolean).join(' or ');
  const existing = must('settings', await db.from('admission_settings').select('options').eq('school_id', sid).maybeSingle());
  const settings = {
    school_id: sid,
    portal_enabled: true,
    portal_intro:
      `Admissions for ${next.name} are open at ${row.name}, a co-educational CBSE school from Nursery to Grade 10. ` +
      'Fill in this form to apply. Our admissions office will call you within two working days to arrange a campus visit and, ' +
      'for Grade 1 upwards, a short entrance assessment. Please keep the child’s birth certificate, Aadhaar card, a recent passport-size ' +
      'photograph and the last report card (Grade 1 upwards) ready. The application fee of ₹750 is paid at the school office.',
    portal_thank_you:
      `Thank you for applying to ${row.name}. Please note your application number. Our admissions office will contact you within two ` +
      `working days${contact ? ` — for anything urgent, call or write to us at ${contact} (9 am to 4 pm, Monday to Saturday)` : ''}.`,
    portal_opens_on: '2026-11-02',
    portal_closes_on: '2027-03-31',
    portal_requires_approval: true,
    options: { ...(existing?.options ?? {}), portal_pdf: 'download' },
  };
  if (!DRY) must('portal settings', await db.from('admission_settings').upsert(settings, { onConflict: 'school_id' }));
  console.log(`✓ online form on, open ${settings.portal_opens_on} → ${settings.portal_closes_on}, office approves before the full form`);

  // The same check the public page makes: no row means the form is not live.
  const { data: live, error } = await db.rpc('portal_config', { p_school_id: sid });
  if (error) throw new Error(`portal_config: ${error.message}`);
  if (!live?.length) throw new Error('portal_config returned nothing — the form is not live');
  console.log(`✓ live: ${live[0].session_name}, ${live[0].classes.length} classes on the form (as of ${AS_OF})`);
  console.log(`  link: <site>/admission-login/${SCHOOL_CODE}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});

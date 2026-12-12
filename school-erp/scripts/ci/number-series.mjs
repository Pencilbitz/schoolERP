/**
 * G14 — document numbering, against the live database.
 *
 * Migration 0089 put every number the product issues behind one allocator, and
 * the interesting half of that claim cannot be read out of the application: the
 * numbers are stamped by triggers and by a definer function, under a row lock,
 * as records are written. It has to be exercised.
 *
 * This builds a throwaway school, drives the allocator through every case, and
 * deletes it. Nothing here touches a real school's data.
 *
 * The seven rules under test:
 *
 *   1. A school that has configured nothing numbers exactly as it did before —
 *      ADM0001, ENQ0001, RCP0001. The migration must be invisible to it.
 *   2. What the screen previews is what the allocator stamps. Two copies of a
 *      formatting rule is the failure this whole design exists to prevent.
 *   3. A configured prefix, width and starting number are honoured.
 *   4. {session} expands to the active academic session, and a yearly series
 *      restarts EXACTLY ONCE when that session changes — not on every call.
 *   5. A transfer certificate no longer advances the admission counter, and a
 *      refund no longer advances the receipt counter. This is the defect the
 *      migration was written for: before it, issuing four TCs put a gap of four
 *      in the admission register that nobody could explain.
 *   6. Certificates count per design and per class, and a school's existing
 *      letter counters keep counting rather than restarting under a new key.
 *   7. The two fee certificates (0093) run on counters of their own, and the
 *      function that issues one refuses a caller with no school behind them.
 *   8. A document type may run SEVERAL named series (0094): a run claims
 *      documents by design, class, fee head or student fee category, the most
 *      specific claim wins, and anything unclaimed still falls to the default
 *      run on the counter it has always used.
 *   9. A series may count separately per fee head and per student category, and
 *      {fee_type} / {category} expand in a prefix.
 *  10. Two callers at the same moment cannot be handed the same number.
 *  11. A design can be put on a run from its OWN gallery (0101), by somebody
 *      holding that gallery's grant and not `settings` — and the two maps that
 *      makes possible, kind → series and kind → grant, say the same thing in
 *      SQL as they do in TypeScript. A copy that drifts here hands the person
 *      who lays out a bonafide the power to renumber the fee book.
 *
 *   node scripts/ci/number-series.mjs
 *
 * Exits non-zero on any failure. Deletes its probe school even when it fails.
 */
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { dbEnvForFixtures } from './db-env.mjs';

const env = dbEnvForFixtures('G14 number series');

const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

let failures = 0;
function check(condition, description, detail = '') {
  if (condition) console.log(`  ✓ ${description}`);
  else {
    failures += 1;
    console.log(`  ✗ ${description}${detail ? ` — ${detail}` : ''}`);
  }
}

async function must(promise, what) {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

const next = (schoolId, docType, template = null, className = null) =>
  must(
    db.rpc('next_series_no', {
      p_school_id: schoolId,
      p_doc_type: docType,
      p_template: template,
      p_class: className,
    }),
    `allocate ${docType}`,
  );

/**
 * The 0094 signature — the one that carries a fee head, a student category and
 * the ids a named run is matched on. Spelled out separately rather than folded
 * into `next()` because the four-argument form above is what every trigger in
 * the product calls, and the tests above it are the proof that it still means
 * what it meant.
 */
const nextWide = (schoolId, docType, opts = {}) =>
  must(
    db.rpc('next_series_no', {
      p_school_id: schoolId,
      p_doc_type: docType,
      p_template: opts.template ?? null,
      p_class: opts.className ?? null,
      p_fee_type: opts.feeType ?? null,
      p_fee_category: opts.feeCategory ?? null,
      p_template_id: opts.templateId ?? null,
      p_class_id: opts.classId ?? null,
    }),
    `allocate ${docType}`,
  );

const preview = (schoolId, docType, template = null, className = null) =>
  must(
    db.rpc('preview_series_no', {
      p_school_id: schoolId,
      p_doc_type: docType,
      p_template: template,
      p_class: className,
    }),
    `preview ${docType}`,
  );

const configure = (schoolId, row) =>
  must(
    db
      .from('number_series')
      .upsert({ school_id: schoolId, ...row }, { onConflict: 'school_id,doc_type,name_key' }),
    `configure ${row.doc_type}`,
  );

const CODE = `zz-g14-${process.pid}`;
let school = null;
/** Signed-in probes, deleted with the school. See section 11. */
const probeUsers = [];

// LF only: with core.autocrlf a Windows checkout has CRLF, and the splits below match `\n`.
const source = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

/**
 * A signed-in caller in the probe school.
 *
 * Sections 1-10 run as the service role, which is the right instrument for a
 * counter: it proves what the allocator does regardless of who asked. Section
 * 11 is about who may ask, and the service role answers that question wrong by
 * construction — it satisfies every grant and belongs to no school, so a
 * definer function's `current_school_id()` reads null and every check passes or
 * fails for the wrong reason. So that section signs in.
 */
async function signedIn(label, patch) {
  const email = `${CODE}-${label}@example.test`;
  const created = await db.auth.admin.createUser({
    email,
    password: 'Probe@12345',
    email_confirm: true,
  });
  if (created.error) throw new Error(`create the ${label} probe: ${created.error.message}`);
  probeUsers.push(created.data.user.id);

  await must(db.from('profiles').update(patch).eq('id', created.data.user.id), `attach ${label}`);

  const client = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const signed = await client.auth.signInWithPassword({ email, password: 'Probe@12345' });
  if (signed.error) throw new Error(`sign the ${label} probe in: ${signed.error.message}`);
  return client;
}

try {
  console.log('G14 — document numbering\n');

  school = await must(
    db.from('schools').insert({ name: 'ZZ G14 probe', code: CODE }).select('id').single(),
    'create the probe school',
  );
  const session = await must(
    db
      .from('academic_sessions')
      .insert({ school_id: school.id, name: '2097-2098', is_active: true })
      .select('id')
      .single(),
    'create a session',
  );

  /* 1 — a school that configured nothing --------------------------------- */
  console.log('A school that has configured nothing');
  check((await next(school.id, 'admission')) === 'ADM0001', 'admission numbers start at ADM0001');
  check((await next(school.id, 'enquiry')) === 'ENQ0001', 'enquiry numbers start at ENQ0001');
  check((await next(school.id, 'receipt')) === 'RCP0001', 'receipt numbers start at RCP0001');
  check((await next(school.id, 'admission')) === 'ADM0002', 'the counter moves forward');

  /* 2 — the preview and the allocator agree ------------------------------ */
  console.log('\nThe preview and the allocator');
  const promised = await preview(school.id, 'admission');
  check(promised === (await next(school.id, 'admission')), 'the preview is what gets stamped', promised);

  /* 3 — a configured series ---------------------------------------------- */
  console.log('\nA configured series');
  await configure(school.id, { doc_type: 'receipt', prefix: 'FEE/', padding: 5, start_number: 400 });
  await must(
    db
      .from('document_counters')
      .upsert({ school_id: school.id, series: 'receipt||', next: 400 }, { onConflict: 'school_id,series' }),
    'move the receipt counter',
  );
  check((await next(school.id, 'receipt')) === 'FEE/00400', 'prefix, width and start are honoured');

  /* 4 — {session} and the yearly restart ---------------------------------- */
  console.log('\nSession tokens and the yearly restart');
  await configure(school.id, {
    doc_type: 'admission',
    prefix: 'ADM/{session}/',
    padding: 4,
    start_number: 1,
    reset_period: 'yearly',
  });
  const first = await next(school.id, 'admission');
  check(first === 'ADM/2097-98/0004', '{session} expands and the counter carries on', first);
  check(
    first.endsWith('0004'),
    'switching the yearly restart on does not restart anything today',
    first,
  );

  // A second session, made active. The single-active-session trigger closes the
  // first, so this is how a school actually rolls over.
  await must(
    db
      .from('academic_sessions')
      .insert({ school_id: school.id, name: '2098-2099', is_active: true })
      .select('id')
      .single(),
    'roll over to a new session',
  );

  const rolled = await next(school.id, 'admission');
  check(rolled === 'ADM/2098-99/0001', 'the series restarts in the new session', rolled);
  const after = await next(school.id, 'admission');
  check(after === 'ADM/2098-99/0002', 'and restarts ONCE, not on every call', after);

  /* 5 — the borrowers have their own counters ----------------------------- */
  console.log('\nDocuments that used to borrow a counter');
  const beforeTc = await preview(school.id, 'admission');
  await must(db.rpc('next_tc_no', { p_school_id: school.id }), 'issue a TC');
  await must(db.rpc('next_tc_no', { p_school_id: school.id }), 'issue another TC');
  check(
    (await preview(school.id, 'admission')) === beforeTc,
    'issuing a transfer certificate leaves the admission counter alone',
    `${beforeTc} → ${await preview(school.id, 'admission')}`,
  );

  const beforeRefund = await preview(school.id, 'receipt');
  await next(school.id, 'refund');
  check(
    (await preview(school.id, 'receipt')) === beforeRefund,
    'a refund leaves the receipt counter alone',
  );

  /* 6 — certificates count per design and per class ------------------------ */
  console.log('\nCertificates');
  const bonaFive = await next(school.id, 'letter', 'Bonafide Certificate', 'V');
  const bonaEight = await next(school.id, 'letter', 'Bonafide Certificate', 'VIII');
  const charFive = await next(school.id, 'letter', 'Character Certificate', 'V');
  check(bonaFive === 'BON/V/001', 'a bonafide for Class V is BON/V/001', bonaFive);
  check(bonaEight === 'BON/VIII/001', 'Class VIII counts separately', bonaEight);
  check(charFive === 'CHA/V/001', 'a different design counts separately', charFive);
  check(
    (await next(school.id, 'letter', 'Bonafide Certificate', 'V')) === 'BON/V/002',
    'and each run moves forward on its own',
  );

  // The key a letter counter is stored under must be the one 0084 used, or
  // every school's certificate register silently restarts at 001.
  const counters = await must(
    db.from('document_counters').select('series').eq('school_id', school.id).like('series', 'letter|%'),
    'read the letter counters',
  );
  check(
    counters.some((row) => row.series === 'letter|Bonafide Certificate|V'),
    "letters keep 0084's counter key",
    counters.map((row) => row.series).join(', '),
  );

  /* 6b — staff letters keep 0088's numbering ------------------------------- */
  console.log('\nStaff letters');
  // 0088 numbered these itself: three initials of the design, then six
  // characters of the department, off a counter keyed the same way. The claim
  // under test is that routing them through the shared allocator produces the
  // same string off the same counter — a school mid-register must not see its
  // relieving letters change shape.
  const legacyKey = 'staff_letter|Experience Certificate|Science';
  await must(
    db
      .from('document_counters')
      .upsert({ school_id: school.id, series: legacyKey, next: 7 }, { onConflict: 'school_id,series' }),
    'plant a counter 0088 would have left behind',
  );
  const staffLetter = await next(school.id, 'staff_letter', 'Experience Certificate', 'Science');
  check(staffLetter === 'EXP/SCIENC/007', "a staff letter continues 0088's counter", staffLetter);
  check(
    (await next(school.id, 'staff_letter', 'Experience Certificate', 'Mathematics')) ===
      'EXP/MATHEM/001',
    'a different department counts separately',
  );

  /* 7 — the fee certificates get their own runs (0093) --------------------- */
  console.log('\nFee certificates');
  // These printed unnumbered until 0093. The claim under test is that each has
  // a run of its own — not each other's, and not the receipt's, which is the
  // mistake every other borrower in this product made before 0089.
  const beforeReceipt = await preview(school.id, 'receipt');
  const paidOne = await next(school.id, 'fee_paid_certificate');
  const dueOne = await next(school.id, 'fee_due_certificate');
  check(paidOne === 'PFC0001', 'a paid fee certificate starts at PFC0001', paidOne);
  check(dueOne === 'FDC0001', 'a fee due certificate starts at FDC0001', dueOne);
  check(
    (await next(school.id, 'fee_paid_certificate')) === 'PFC0002',
    'and the paid run moves forward on its own',
  );
  check(
    (await preview(school.id, 'fee_due_certificate')) === 'FDC0002',
    'without the due run having been touched',
  );
  check(
    (await preview(school.id, 'receipt')) === beforeReceipt,
    'and without either of them advancing the receipt counter',
  );

  // The prefix a school types is honoured here as everywhere else. Checked
  // because these are the two newest entries in the check constraint, and a
  // doc_type the constraint rejects would fail on this upsert rather than on
  // the allocation, which is a very different-looking error.
  await configure(school.id, {
    doc_type: 'fee_due_certificate',
    prefix: 'DUE/{session}/',
    padding: 3,
    start_number: 21,
  });
  await must(
    db
      .from('document_counters')
      .upsert(
        { school_id: school.id, series: 'fee_due_certificate||', next: 21 },
        { onConflict: 'school_id,series' },
      ),
    'move the due certificate counter',
  );
  const configured = await next(school.id, 'fee_due_certificate');
  check(configured === 'DUE/2098-99/021', 'a configured certificate series is honoured', configured);

  // The register write goes through a definer function, so the check it makes
  // in place of an RLS policy is the only thing standing between a caller and
  // somebody else's register. The service role has no profile, so
  // `current_school_id()` is null and the call must be refused — if this ever
  // starts succeeding, the function is writing rows for a school nobody is in.
  const orphan = await db.rpc('issue_fee_certificate_no', {
    p_student_id: '00000000-0000-0000-0000-000000000000',
    p_kind: 'fee_paid_certificate',
    p_template_id: null,
    p_template_name: 'Paid Fee Certificate',
  });
  check(
    orphan.error !== null,
    'a caller with no school behind them cannot issue a certificate',
    orphan.error ? '' : `returned ${orphan.data}`,
  );

  /* 8 — several named runs for one document (0094) -------------------------- */
  console.log('\nNamed runs');

  // Upserted, not inserted: a new school is seeded with a starter set of fee
  // heads and categories, and 'Transport Fee' is one of them.
  //
  // Keyed on the YEAR as well since 0405. Fee setup is filed under an academic
  // year now, so `(school_id, name)` is no longer unique — two years are
  // allowed a head of the same name, and after a rollover they always have one.
  const feeHead = async (name) =>
    must(
      db
        .from('fee_types')
        .upsert(
          { school_id: school.id, academic_session_id: session.id, name },
          { onConflict: 'school_id,academic_session_id,name' },
        )
        .select('id')
        .single(),
      `find or create the ${name} head`,
    );
  const transport = await feeHead('Transport Fee');
  const tuition = await feeHead('Tuition Fee');
  const rte = await must(
    db
      .from('student_fee_categories')
      .upsert(
        { school_id: school.id, academic_session_id: session.id, name: 'RTE' },
        { onConflict: 'school_id,academic_session_id,name' },
      )
      .select('id')
      .single(),
    'find or create a student fee category',
  );
  // The class a target points at needs no row of its own: `ref_id` carries no
  // foreign key, on purpose, so a run survives the class being renamed away.
  const seniorClassId = '11111111-1111-1111-1111-111111111111';

  const addRun = async (row, targets) => {
    const run = await must(
      db
        .from('number_series')
        .insert({ school_id: school.id, ...row })
        .select('id')
        .single(),
      `create the ${row.name} run`,
    );
    if (targets?.length) {
      await must(
        db.from('number_series_targets').insert(
          targets.map((t) => ({ series_id: run.id, school_id: school.id, ...t })),
        ),
        `target the ${row.name} run`,
      );
    }
    return run.id;
  };

  await addRun(
    { doc_type: 'receipt', name: 'Transport desk', prefix: 'TPT/', padding: 4, start_number: 1 },
    [{ kind: 'fee_type', ref_id: transport.id }],
  );

  const beforeDefault = await preview(school.id, 'receipt');
  check(
    (await nextWide(school.id, 'receipt', { feeType: transport.id })) === 'TPT/0001',
    'a transport receipt draws from the transport run',
  );
  check(
    (await preview(school.id, 'receipt')) === beforeDefault,
    'and the school default run has not moved',
    `${beforeDefault} -> ${await preview(school.id, 'receipt')}`,
  );
  check(
    (await nextWide(school.id, 'receipt', { feeType: tuition.id })) === beforeDefault,
    'a tuition receipt, claimed by nothing, still falls to the default run',
  );
  // Where the default run stands once that one deliberate allocation is in.
  // Everything below must leave it exactly here.
  const settledDefault = await preview(school.id, 'receipt');

  // Two kinds of target is an AND: senior transport, and nothing else.
  await addRun(
    { doc_type: 'receipt', name: 'Senior transport', prefix: 'TPT/SR/', padding: 3, start_number: 1 },
    [
      { kind: 'fee_type', ref_id: transport.id },
      { kind: 'class', ref_id: seniorClassId },
    ],
  );
  check(
    (await nextWide(school.id, 'receipt', { feeType: transport.id, classId: seniorClassId })) ===
      'TPT/SR/001',
    'the more specific run wins where both claim the document',
  );
  check(
    (await nextWide(school.id, 'receipt', { feeType: transport.id })) === 'TPT/0002',
    'and the less specific one carries on for everything else',
  );

  /* 9 — counting separately per fee head and per category ------------------- */
  console.log('\nFee heads and student categories as counters');
  await addRun(
    {
      doc_type: 'challan',
      name: 'Per head',
      prefix: 'CH/{fee_type}/',
      padding: 3,
      start_number: 1,
      by_fee_type: true,
    },
    [
      { kind: 'fee_type', ref_id: transport.id },
      { kind: 'fee_type', ref_id: tuition.id },
    ],
  );
  const chTransport = await nextWide(school.id, 'challan', { feeType: transport.id });
  const chTuition = await nextWide(school.id, 'challan', { feeType: tuition.id });
  check(chTransport === 'CH/TRANSPORTFEE/001', '{fee_type} expands in a prefix', chTransport);
  check(chTuition === 'CH/TUITIONFEE/001', 'and each fee head counts on its own', chTuition);
  check(
    (await nextWide(school.id, 'challan', { feeType: transport.id })) === 'CH/TRANSPORTFEE/002',
    'each head then moves forward independently',
  );

  await addRun(
    {
      doc_type: 'refund',
      name: 'By category',
      prefix: 'RF/{category}/',
      padding: 3,
      start_number: 1,
      by_fee_category: true,
    },
    [{ kind: 'fee_category', ref_id: rte.id }],
  );
  check(
    (await nextWide(school.id, 'refund', { feeCategory: rte.id })) === 'RF/RTE/001',
    '{category} expands and counts on its own',
  );

  // The whole point of the compatibility rule: none of the above touched a
  // counter that existed before the named runs were added.
  check(
    (await preview(school.id, 'receipt')) === settledDefault,
    'after four named runs, the default receipt counter is untouched',
    `${settledDefault} -> ${await preview(school.id, 'receipt')}`,
  );

  /* 9b — a run claimed by a DESIGN, which is the letter path ---------------- */
  console.log('\nA run claimed by a design');
  const design = await must(
    db
      .from('document_templates')
      .insert({
        school_id: school.id,
        kind: 'letter',
        name: 'Character Certificate',
        html: '<p>{{letter_no}}</p>',
      })
      .select('id')
      .single(),
    'create a design',
  );
  await addRun(
    { doc_type: 'letter', name: 'Conduct book', prefix: 'CON/', padding: 4, start_number: 1 },
    [{ kind: 'template', ref_id: design.id }],
  );
  // Matched on the design's ID and numbered from its NAME, which is the split
  // the letter action relies on: a class may be renamed without its register
  // starting again, but the counter key must not move.
  check(
    (await nextWide(school.id, 'letter', {
      template: 'Character Certificate',
      className: 'V',
      templateId: design.id,
      classId: seniorClassId,
    })) === 'CON/0001',
    'a letter from the claimed design draws from its own run',
  );
  check(
    (await next(school.id, 'letter', 'Bonafide Certificate', 'V')) === 'BON/V/003',
    'and a letter from any other design carries on where it was',
  );

  // Removing a run releases what it claimed, and leaves its counter alone.
  const conduct = await must(
    db
      .from('number_series')
      .select('id')
      .eq('school_id', school.id)
      .eq('doc_type', 'letter')
      .eq('name', 'Conduct book')
      .single(),
    'find the conduct run',
  );
  await must(db.from('number_series').delete().eq('id', conduct.id), 'remove the conduct run');
  check(
    (await nextWide(school.id, 'letter', {
      template: 'Character Certificate',
      className: 'V',
      templateId: design.id,
      classId: seniorClassId,
      // CHA/V/001 went out in the certificates section above, so the default
      // run for this design and class is at 002 — which is the point: falling
      // back means rejoining the register where it stands, not restarting it.
    })) === 'CHA/V/002',
    'once removed, its documents fall back to the default run',
  );
  const targetsLeft = await must(
    db.from('number_series_targets').select('series_id').eq('series_id', conduct.id),
    'read the removed run targets',
  );
  check(targetsLeft.length === 0, 'and its targets went with it');

  /* 10 — concurrency ------------------------------------------------------- */
  console.log('\nTwo callers at once');
  const taken = await Promise.all(Array.from({ length: 12 }, () => next(school.id, 'enquiry')));
  check(new Set(taken).size === taken.length, 'twelve simultaneous callers get twelve numbers');

  /* 11 — the design's own gallery (0101) ---------------------------------- */
  //
  // Two claims are under test here, and only one of them is about numbers.
  //
  // The first is the pair of maps 0101 had to write in SQL because a definer
  // function cannot ask the application which grant to check: kind → series,
  // and kind → grant. Both already exist in TypeScript. Read from the source
  // rather than restated here, so this is a comparison of the two copies that
  // actually ship rather than a third one agreeing with itself.
  console.log('\nThe two maps, in SQL and in TypeScript');

  const kinds = [
    ...source('src/types/database.ts')
      .split('export type TemplateKind =')[1]
      // Comments first. The ones inside this union carry both semicolons and
      // apostrophes — "Designed as ONE card; the print path…" — and either
      // would end the union early and quietly test nine kinds out of eleven.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(';')[0]
      .matchAll(/'([a-z_]+)'/g),
  ].map((match) => match[1]);
  check(kinds.length >= 11, `every design kind is read from the union (${kinds.length})`);

  // `templateKinds: [...]` on each catalogue entry, read back the other way:
  // which series numbers a design of that kind.
  const catalogue = source('src/features/numbering/catalogue.ts');
  const docTypeInTs = {};
  for (const entry of catalogue.split(/\n  \{\n    key: /).slice(1)) {
    const key = entry.match(/^'([a-z_]+)'/)?.[1];
    const listed = entry.match(/templateKinds: \[([^\]]*)\]/)?.[1] ?? '';
    for (const kind of [...listed.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])) {
      docTypeInTs[kind] = key;
    }
  }

  const pageInTs = Object.fromEntries(
    [
      ...source('src/features/templates/actions.ts')
        .split('const PAGE_FOR_KIND: Record<TemplateKind, PageKey> = {')[1]
        .split('};')[0]
        .matchAll(/([a-z_]+):\s*'([a-z_]+)'/g),
    ].map((match) => [match[1], match[2]]),
  );

  for (const kind of kinds) {
    const doc = await must(
      db.rpc('template_series_doc_type', { p_kind: kind }),
      `ask which series numbers a ${kind}`,
    );
    check(
      (doc ?? null) === (docTypeInTs[kind] ?? null),
      `${kind} is numbered by ${docTypeInTs[kind] ?? 'nothing'} in both copies`,
      `sql ${doc ?? 'null'} vs catalogue ${docTypeInTs[kind] ?? 'null'}`,
    );

    const page = await must(
      db.rpc('template_page_key', { p_kind: kind }),
      `ask which grant a ${kind} answers to`,
    );
    check(
      page === pageInTs[kind],
      `${kind} answers to ${pageInTs[kind]} in both copies`,
      `sql ${page} vs actions.ts ${pageInTs[kind]}`,
    );
  }

  // The second claim is the one that made 0101 worth writing: the person who
  // designs the certificate can say which register it is filed in, WITHOUT
  // holding `settings` — and what they say is the same row the numbering screen
  // writes, honoured by the same allocator.
  console.log('\nA design put on a run from its own gallery');

  const conductDesign = await must(
    db
      .from('document_templates')
      .insert({ school_id: school.id, kind: 'letter', name: 'Conduct Certificate', html: '' })
      .select('id')
      .single(),
    'create the conduct design',
  );
  const galleryRun = await addRun({
    doc_type: 'letter',
    name: 'Conduct register',
    prefix: 'CON/',
    padding: 3,
    start_number: 1,
  });

  // `admission_forms`, granted through the coarse role rather than a role row:
  // what is under test is the FUNCTION's check, and an admin satisfies it the
  // same way the clerk this is standing in for does.
  const clerk = await signedIn('clerk', { school_id: school.id, role: 'admin' });

  const offered = await must(
    clerk.rpc('template_number_runs', { p_school_id: school.id, p_kind: 'letter' }),
    'list the runs a letter design may be put on',
  );
  check(
    offered.some((run) => run.id === galleryRun),
    'the gallery is offered its own document type\u2019s runs',
    JSON.stringify(offered.map((run) => run.name)),
  );
  check(
    !offered.some((run) => run.name === 'Transport desk'),
    'and not another document type\u2019s',
  );

  const put = await clerk.rpc('set_template_series', {
    p_template_id: conductDesign.id,
    p_series_id: galleryRun,
  });
  check(!put.error && put.data === 'Conduct register', 'the design is put on the run', put.error?.message);

  const readBack = await must(
    clerk.rpc('template_number_claims', { p_school_id: school.id, p_kind: 'letter' }),
    'read the claim back',
  );
  check(
    readBack.some((row) => row.template_id === conductDesign.id && row.series_id === galleryRun),
    'and the gallery reads it back on the card',
  );

  check(
    (await nextWide(school.id, 'letter', {
      template: 'Conduct Certificate',
      className: 'V',
      templateId: conductDesign.id,
    })) === 'CON/001',
    'a letter from that design is numbered from the run',
  );
  check(
    (await preview(school.id, 'letter', 'Conduct Certificate', 'V')) !== 'CON/002',
    'the four-argument preview, which knows no design id, cannot see the claim',
  );
  check(
    (await must(
      db.rpc('preview_series_no', {
        p_school_id: school.id,
        p_doc_type: 'letter',
        p_template: 'Conduct Certificate',
        p_class: 'V',
        p_fee_type: null,
        p_fee_category: null,
        p_template_id: conductDesign.id,
        p_class_id: null,
      }),
      'preview the claimed design',
    )) === 'CON/002',
    'and the gallery, which passes it, shows what the design will really get',
  );

  // A receipt run, to be refused: the guard that matters is that a design
  // cannot be filed in another document's register, and the shape of the two
  // ids is identical, so nothing but the doc type check stands between them.
  const feeRun = await must(
    db
      .from('number_series')
      .select('id')
      .eq('school_id', school.id)
      .eq('doc_type', 'receipt')
      .eq('name', 'Transport desk')
      .single(),
    'find the transport run',
  );
  const wrongDoc = await clerk.rpc('set_template_series', {
    p_template_id: conductDesign.id,
    p_series_id: feeRun.id,
  });
  check(!!wrongDoc.error, 'a run for another document is refused', wrongDoc.error?.message);

  // Where the default letter register stands before the design is handed back
  // to it — it must rejoin there, not restart.
  const defaultStands = await preview(school.id, 'letter', 'Conduct Certificate', 'V');
  const cleared = await clerk.rpc('set_template_series', {
    p_template_id: conductDesign.id,
    p_series_id: null,
  });
  check(!cleared.error && cleared.data === null, 'a design can be returned to the default run');
  check(
    (await nextWide(school.id, 'letter', {
      template: 'Conduct Certificate',
      className: 'V',
      templateId: conductDesign.id,
    })) === defaultStands,
    'and rejoins the default register where that register stands',
    defaultStands,
  );

  console.log('\nSomebody without that gallery\u2019s grant');
  const outsider = await signedIn('outsider', { school_id: school.id, role: 'staff' });
  const refused = await outsider.rpc('set_template_series', {
    p_template_id: conductDesign.id,
    p_series_id: galleryRun,
  });
  check(!!refused.error, 'cannot put a design on a run', refused.error?.message ?? 'NOT REFUSED');
  check(
    (await must(
      outsider.rpc('template_number_runs', { p_school_id: school.id, p_kind: 'letter' }),
      'list runs without the grant',
    )).length === 0,
    'and is shown none to choose from',
  );

} catch (error) {
  failures += 1;
  console.log(`\n  ✗ ${error.message}`);
} finally {
  for (const id of probeUsers) await db.auth.admin.deleteUser(id);

  /*
    `purge_school` (0128), not a plain delete.

    A plain `delete` from `schools` cascades into `fee_types`, and every fee
    table has refused DELETE since 0126 — "A fee head is never deleted; archive
    it instead." The cascade hits that trigger and the whole delete is refused.
    Nothing here checked the result, so the failure was silent and this file
    left its probe school behind on EVERY run: fifty-six of them had
    accumulated between 29 August and 16 September before anybody counted.

    `purge_school` is the one door through — it sets `app.purge_tenant` and
    removes the tenant in the same transaction, which a PostgREST caller cannot
    do unaided. The leftover check below is the part that would have caught this
    eighteen days ago.
  */
  if (school) {
    const removed = await db.rpc('purge_school', { p_school: school.id });
    if (removed.error) console.log(`  … cleanup: ${removed.error.message}`);
  }

  const { data: leftovers } = await db.from('schools').select('id').eq('code', CODE);
  if (leftovers?.length) {
    console.log(`  … cleanup: ${leftovers.length} probe school(s) still in the database as ${CODE}`);
  }
}

console.log(failures === 0 ? '\nG14 passed.' : `\nG14 failed: ${failures} check(s).`);
process.exit(failures === 0 ? 0 : 1);

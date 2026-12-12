/**
 * G12 — receipt numbering, against the live database.
 *
 * A receipt number is the one thing on the paper that has to be unique, has to
 * be sequential, and can never be issued twice. It is stamped by a trigger as
 * the row is written, which is what makes two clerks collecting at the same
 * moment safe — and which also means nothing about it can be checked by reading
 * the application. It has to be exercised.
 *
 * This builds a throwaway school, drives the resolver and the allocator through
 * every case, and deletes it. Nothing here touches a real school's data.
 *
 * The four rules under test:
 *
 *   1. Which template applies — mapped to this class, else mapped to no class
 *      at all, and NEVER one mapped only to other classes. The print path calls
 *      the same SQL function, so this is also what stops a receipt being
 *      numbered by one template and printed by another.
 *   2. Which series it draws from — the template's own, else the school
 *      default, else the pre-existing per-school counter.
 *   3. That a school which never opens the numbering screen cannot tell any of
 *      this was added.
 *   4. That concurrent collection cannot hand out the same number twice.
 *
 *   node scripts/ci/receipt-numbering.mjs
 */
import { createClient } from '@supabase/supabase-js';
import { dbEnvForFixtures } from './db-env.mjs';

const env = dbEnvForFixtures('G12 receipt numbering');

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

/** Throws with the database's own message rather than a silent null. */
async function must(promise, what) {
  const { data, error } = await promise;
  if (error) throw new Error(`${what}: ${error.message}`);
  return data;
}

const CODE = `zz-g12-${process.pid}`;
let school = null;

try {
  console.log('G12 — receipt numbering\n');

  school = await must(
    db.from('schools').insert({ name: 'ZZ G12 probe', code: CODE }).select('id').single(),
    'create the probe school',
  );
  const session = await must(
    db
      .from('academic_sessions')
      .insert({ school_id: school.id, name: '2099-2100' })
      .select('id')
      .single(),
    'create a session',
  );
  const [classA, classB] = await must(
    db
      .from('classes')
      .insert([
        { school_id: school.id, academic_session_id: session.id, name: 'Probe A' },
        { school_id: school.id, academic_session_id: session.id, name: 'Probe B' },
      ])
      .select('id, name')
      .order('name'),
    'create two classes',
  );

  /*
    Clear what the school was BORN with.

    0391 seeds every new school a starter set — a report card and a fee receipt
    — so that a school can print on its first day instead of meeting an empty
    picker. That is deliberate, and it means "a school that has designed
    nothing" no longer exists: the probe school arrives with an unmapped,
    school-wide receipt template already in it, which is precisely the shape
    this file's first two checks assert is absent.

    The checks are about the RESOLVER — which template wins for which class —
    and that question is independent of what a school starts with. So the
    starters are removed here rather than the assertions being loosened, which
    would have blunted the only test of the fallback order.
  */
  await db.from('document_templates').delete().eq('school_id', school.id);

  const resolve = (classId) =>
    db.rpc('receipt_template_for', { p_school_id: school.id, p_class_id: classId });
  const allocate = (classId) =>
    db.rpc('next_fee_receipt_no', { p_school_id: school.id, p_class_id: classId });

  const template = async (name, extra = {}) =>
    must(
      db
        .from('document_templates')
        .insert({
          school_id: school.id,
          kind: 'receipt',
          name,
          html: '<p>x</p>',
          is_active: true,
          ...extra,
        })
        .select('id')
        .single(),
      `create template ${name}`,
    );
  const mapTo = (templateId, classId) =>
    must(
      db
        .from('document_template_classes')
        .insert({ school_id: school.id, template_id: templateId, class_id: classId }),
      'map a template',
    );

  /* ---------------------------------------------------------------------- */
  console.log('1. A school that has designed nothing keeps the numbering it had');
  check((await resolve(classA.id)).data === null, 'no template resolves');
  check(
    (await allocate(classA.id)).data === 'RCP0001',
    'the first receipt is RCP0001, from the per-school counter',
    JSON.stringify((await allocate(classA.id)).data),
  );

  /* ---------------------------------------------------------------------- */
  console.log('\n2. Which template applies');
  const bOnly = await template('B only');
  await mapTo(bOnly.id, classB.id);
  check(
    (await resolve(classA.id)).data === null,
    'a template mapped only to another class is never a fallback',
  );

  const everywhere = await template('Everywhere');
  check(
    (await resolve(classA.id)).data === everywhere.id,
    'a template mapped to no class serves a class nobody mapped',
  );

  await mapTo(bOnly.id, classA.id);
  check(
    (await resolve(classA.id)).data === bOnly.id,
    'an explicit class mapping beats the school-wide one',
  );

  await must(
    db.from('document_templates').update({ is_active: false }).eq('id', bOnly.id),
    'switch a template off',
  );
  check((await resolve(classA.id)).data === everywhere.id, 'a switched-off template is skipped');
  await must(
    db.from('document_templates').update({ is_active: true }).eq('id', bOnly.id),
    'switch it back on',
  );

  const blank = await template('Never designed', { html: '' });
  await mapTo(blank.id, classB.id);
  check(
    (await resolve(classB.id)).data === bOnly.id,
    'a template with no design is skipped rather than numbering into a series it cannot print',
  );

  /* ---------------------------------------------------------------------- */
  console.log('\n3. Which series the number comes from');
  const transport = await must(
    db
      .from('fee_number_sequences')
      .insert({ school_id: school.id, name: 'Transport', prefix: 'TPT/', next_number: 7 })
      .select('id')
      .single(),
    'create the Transport series',
  );
  await must(
    db.from('document_templates').update({ sequence_id: transport.id }).eq('id', bOnly.id),
    'point the template at it',
  );

  check((await allocate(classA.id)).data === 'TPT/0007', "the template's own series is used");
  check((await allocate(classA.id)).data === 'TPT/0008', 'and it advances');

  await must(
    db
      .from('fee_number_sequences')
      .insert({ school_id: school.id, name: 'Main', prefix: 'MAIN', next_number: 21, is_default: true })
      .select('id')
      .single(),
    'create the default series',
  );
  check(
    (await allocate(null)).data === 'MAIN0021',
    'a receipt with no class falls to the school default',
  );

  const second = await db
    .from('fee_number_sequences')
    .insert({ school_id: school.id, name: 'Another default', prefix: 'ALT', is_default: true });
  check(second.error?.code === '23505', 'a school cannot have two default series', second.error?.message ?? 'accepted');

  /* ---------------------------------------------------------------------- */
  console.log('\n4. Two clerks collecting at the same moment');
  const AT_ONCE = 12;
  const taken = await Promise.all(Array.from({ length: AT_ONCE }, () => allocate(classA.id)));
  const numbers = taken.map((row) => row.data);
  check(
    new Set(numbers).size === AT_ONCE,
    `${AT_ONCE} concurrent allocations produced ${new Set(numbers).size} distinct numbers`,
    numbers.join(' '),
  );
  check(
    numbers.every((no) => /^TPT\/\d{4}$/.test(no)),
    'all of them from the mapped template’s series',
  );

  /* ---------------------------------------------------------------------- */
  /**
   * A series is retired, not deleted — 0126.
   *
   * This section used to delete one and assert that the design survived and
   * fell back to the school default. That behaviour was the bug: `next_number`
   * on the deleted row was the only record of how far the Transport book had
   * got, and falling back to the default counter meant the next receipt took a
   * number from a run that had never heard of the ones already printed.
   *
   * What is asserted now is the replacement: the row stays, the counter on it
   * stays, the design goes on drawing from it, and it stops being the school
   * default so nothing NEW falls onto it by accident.
   */
  console.log('\n5. A series is archived, not deleted');

  const refused = await db
    .from('fee_number_sequences')
    .delete()
    .eq('id', transport.id)
    .select('id');
  check(
    refused.error !== null && /never deleted/i.test(refused.error?.message ?? ''),
    'deleting a series is refused by the database, not merely hidden in the UI',
  );

  const beforeArchive = await must(
    db.from('fee_number_sequences').select('next_number').eq('id', transport.id).maybeSingle(),
    'read the Transport counter before archiving',
  );

  await must(
    db
      .from('fee_number_sequences')
      .update({ archived_at: new Date().toISOString(), is_default: false })
      .eq('id', transport.id),
    'archive the Transport series',
  );

  const survivor = await must(
    db.from('document_templates').select('id, sequence_id').eq('id', bOnly.id).maybeSingle(),
    'read the template back',
  );
  check(survivor !== null, 'the template is still there');
  check(
    survivor?.sequence_id === transport.id,
    'and still points at the archived series rather than being cut loose',
  );

  const afterArchive = await must(
    db.from('fee_number_sequences').select('next_number').eq('id', transport.id).maybeSingle(),
    'read the Transport counter after archiving',
  );
  check(
    afterArchive?.next_number === beforeArchive?.next_number,
    'archiving did not wind the counter back',
  );

  /* ---------------------------------------------------------------------- */
  console.log('\n6. The trigger is wired to the new allocator');

  /**
   * Not by inserting a receipt.
   *
   * `guard_receipt_delete` raises on every DELETE of a `fee_receipts` row, with
   * no exception for a cascade — which is right, a receipt is cancelled and
   * never removed, but it also means a school that has taken one payment can
   * never be deleted. A probe school with a receipt in it is permanent, so this
   * guard would leave a new one behind on every run.
   *
   * The one line connecting everything above to a real collection is
   * `assign_receipt_no` calling `next_fee_receipt_no` — leaving the trigger on
   * the old allocator would apply cleanly and silently ignore every sequence a
   * school ever creates. That is asserted from the catalogue by 0059's own
   * do-block, which runs on every deploy and refuses to apply without it.
   *
   * What is checked here is the half a migration cannot see: that the resolver
   * is reachable by the request role over PostgREST, which is what the print
   * path uses. The allocator itself is exercised for real, twelve times
   * concurrently, in section 4.
   */
  const wiring = await must(
    db.rpc('receipt_template_for', { p_school_id: school.id, p_class_id: classA.id }),
    'the resolver is callable by the request role',
  );
  check(wiring !== undefined, 'the resolver answers over the client, not only in psql');

  /* ---------------------------------------------------------------------- */
  /**
   * 7. A receipt book per fee head — migration 0132.
   *
   * The head is on the receipt row (`primary_fee_type_id`) rather than derived
   * from its allocations, because the numbering trigger fires before the
   * allocations exist. So this drives the resolver directly with a head, the
   * same way the trigger will.
   */
  console.log('\n7. Which book a fee head is issued from');

  const tuition = await must(
    db.from('fee_types').insert({ school_id: school.id, name: 'Tuition' }).select('id').single(),
    'create a tuition head',
  );
  const busHead = await must(
    db.from('fee_types').insert({ school_id: school.id, name: 'Transport' }).select('id').single(),
    'create a transport head',
  );

  const busBook = await must(
    db
      .from('document_templates')
      .insert({
        school_id: school.id,
        kind: 'receipt',
        name: 'Z Bus book',
        html: '<p>bus</p>',
        is_active: true,
      })
      .select('id')
      .single(),
    'create a transport receipt design',
  );

  await must(
    db
      .from('document_template_heads')
      .insert({ school_id: school.id, template_id: busBook.id, fee_type_id: busHead.id }),
    'map it to the transport head',
  );

  const forTransport = await must(
    db.rpc('receipt_template_for', {
      p_school_id: school.id,
      p_class_id: classA.id,
      p_fee_type: busHead.id,
    }),
    'resolve a transport receipt',
  );
  check(forTransport === busBook.id, 'a transport receipt comes from the transport book');

  const forTuition = await must(
    db.rpc('receipt_template_for', {
      p_school_id: school.id,
      p_class_id: classA.id,
      p_fee_type: tuition.id,
    }),
    'resolve a tuition receipt',
  );
  check(
    forTuition !== busBook.id,
    'a tuition receipt is NOT issued from the transport book',
  );

  const forMixed = await must(
    db.rpc('receipt_template_for', {
      p_school_id: school.id,
      p_class_id: classA.id,
      p_fee_type: null,
    }),
    'resolve a receipt with no single head',
  );
  check(
    forMixed !== busBook.id,
    'a receipt settling more than one head skips the head-specific book',
  );

  /* ---------------------------------------------------------------------- */
  /**
   * 8. The gallery is visible to the person who designs receipts.
   *
   * 0058 made `document_templates` reachable by `fees` as well as by
   * `admission_forms`, because the bursar who designs a fee receipt does not
   * hold the admission grant. It warned that re-running `apply_tenant_rls` on
   * these tables would silently revert it — and that is exactly what happened,
   * discovered while building 0132: every one of the twelve policies had lost
   * the condition, and a fees-only user saw an EMPTY receipt gallery for a
   * school with several designs.
   *
   * A comment in a migration did not prevent it. This does: the check runs as a
   * real fees-only user, over RLS, so the next regeneration fails here rather
   * than in front of a bursar.
   */
  console.log('\n8. A fees-only user can see the receipt gallery');

  const bursar = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  const signIn = await bursar.auth.signInWithPassword({
    email: 'accounts@demo.school',
    password: 'Demo@12345',
  });

  if (signIn.error) {
    console.log(`  … no seeded accountant to test with (${signIn.error.message}) — skipped`);
  } else {
    // Against the DEMO school, not the probe: the seeded accountant belongs to
    // it, and RLS scopes every read to the caller's own school.
    const demo = await must(
      db.from('schools').select('id').eq('code', 'DEMO01').maybeSingle(),
      'find the demo school',
    );

    const probe = await must(
      db
        .from('document_templates')
        .insert({
          school_id: demo.id,
          kind: 'receipt',
          name: 'ZZ G12 visibility probe',
          html: '<p>x</p>',
          is_active: true,
        })
        .select('id')
        .single(),
      'put a receipt design in the demo school',
    );

    const seen = await bursar.from('document_templates').select('id').eq('id', probe.id);
    check(
      (seen.data ?? []).length === 1,
      'a fees-only user sees a receipt design',
      seen.error?.message ?? 'the gallery was empty — apply_tenant_rls has reverted 0058/0061/0132',
    );

    // And the grant must not have widened: `fees` is not `admission_forms`.
    const form = await must(
      db
        .from('document_templates')
        .insert({
          school_id: demo.id,
          kind: 'admission',
          name: 'ZZ G12 admission probe',
          html: '<p>x</p>',
          is_active: true,
        })
        .select('id')
        .single(),
      'put an admission form in the demo school',
    );

    const leaked = await bursar.from('document_templates').select('id').eq('id', form.id);
    check(
      (leaked.data ?? []).length === 0,
      'and still cannot see an admission form',
      `saw ${(leaked.data ?? []).length}`,
    );

    await db.from('document_templates').delete().in('id', [probe.id, form.id]);
  }

} catch (error) {
  failures += 1;
  console.log(`\n  ✗ ${error.message}`);
} finally {
  if (school) {
    // `purge_school` (0128), not a plain delete. Every fee table refuses DELETE
    // since 0126, including the cascade from `schools`, and this function is
    // the one door through — it sets `app.purge_tenant` and removes the tenant
    // in the same transaction, which a PostgREST caller cannot do unaided.
    const removed = await db.rpc('purge_school', { p_school: school.id });
    if (removed.error) console.log(`  … cleanup: ${removed.error.message}`);
  }
  const { data: leftovers } = await db.from('schools').select('id').eq('code', CODE);
  if (leftovers?.length) {
    failures += 1;
    console.log('  ✗ the probe school was not cleaned up');
  }
}

console.log(
  failures === 0
    ? '\nG12: PASS — a receipt number comes from the series its template names, and never twice.'
    : `\nG12: FAIL — ${failures} problem(s).`,
);
process.exit(failures === 0 ? 0 : 1);

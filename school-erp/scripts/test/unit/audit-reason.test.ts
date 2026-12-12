/**
 * Every event that demands a justification must be able to receive one.
 *
 * ── The bug this pins ──────────────────────────────────────────────────────
 * `auditedAction` refuses an event whose `requiresReason` is true unless the
 * payload carries a justification of at least ten characters. It read that
 * justification from one field — `reason` — and Zod strips any key a schema
 * does not declare. So an action whose schema names the field something else
 * handed the audit layer a payload with no `reason` at all, and the event
 * failed FOR EVER with:
 *
 *     Give a reason of at least 10 characters — this is recorded permanently.
 *
 * shown to somebody who had just written one.
 *
 * Three shipped flows were structurally impossible because of it:
 *
 *   fee.waiver.decided    `waiverDecisionSchema` calls the field `remark`
 *   fee.wallet.adjusted   `walletAdjustmentSchema` calls it `note`
 *   fee.wallet.transfer   `walletTransferSchema` calls it `note`
 *
 * The first was measured end to end on 2026-09-18: `waiver-approve.tsx` sends
 * `{ id, decision, remark }`, so no fee waiver could be approved or refused in
 * this product at all.
 *
 * ── What this test actually checks ─────────────────────────────────────────
 * Not the extraction helper — that is not exported, and a test of a copy of it
 * proves nothing. It checks the INVARIANT that made the bug possible: for every
 * event in the registry that requires a reason, the schema the action parses
 * with must declare a field this layer will look at. A fourth schema with a
 * fourth name for the same sentence fails here rather than in a school's
 * accounts office.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { AUDIT_EVENTS } from '@/lib/audit/registry';

const root = (relative: string) => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));

/** The field names `auditedAction` will accept a justification under. */
const ACCEPTED = ['reason', 'remark', 'note'] as const;

const WITH_AUDIT = readFileSync(root('src/lib/audit/with-audit.ts'), 'utf8');

describe('the audit layer and the field a justification arrives in', () => {
  test('it looks at more than one field name', () => {
    /*
     * The guard, stated against the source rather than against a copy of the
     * logic: if somebody narrows this back to `payload.reason` alone, three
     * flows break silently and this fails loudly.
     */
    for (const field of ACCEPTED) {
      assert.ok(
        new RegExp(`['"]${field}['"]`).test(WITH_AUDIT),
        `with-audit.ts no longer mentions "${field}". Narrowing the accepted field names is ` +
          'what made fee waivers impossible to approve — see the header of this file.',
      );
    }
  });

  test('the error is keyed on a field the caller might have sent', () => {
    // Keying it on `reason` when the form's box is called `remark` puts the
    // message somewhere the person cannot see it.
    assert.match(
      WITH_AUDIT,
      /REASON_FIELDS\.find\(/,
      'The failure should be reported against the field the payload actually carried.',
    );
  });

  test('at least one event still requires a reason', () => {
    /* `requiresReason` is present on only some members of the union, so the
       registry is read through a narrow shape rather than indexed blindly. */
    const events = AUDIT_EVENTS as unknown as Record<string, { requiresReason?: boolean }>;
    const requiring = Object.values(events).filter((def) => def.requiresReason);
    assert.ok(
      requiring.length > 0,
      'No event requires a reason any more, so this whole guard is dead weight — delete it ' +
        'deliberately rather than leaving it passing vacuously.',
    );
  });
});

describe('every reason-requiring event can actually receive a reason', () => {
  /**
   * Schemas are matched to events by reading the action files, because that is
   * the only place the pairing exists: `auditedAction({ event, schema })`.
   */
  const SOURCES = [
    'src/features/fees/actions.ts',
    'src/features/fees/reallocation-actions.ts',
    'src/features/access/actions.ts',
    'src/features/numbering/actions.ts',
    'src/features/students/actions.ts',
    'src/features/admission/actions.ts',
    'src/features/library/actions.ts',
    'src/features/staff/actions.ts',
    'src/features/attendance/actions.ts',
    'src/features/platform/integrations/actions.ts',
  ];

  const pairings: Array<{ event: string; schema: string; file: string }> = [];
  for (const file of SOURCES) {
    let source: string;
    try { source = readFileSync(root(file), 'utf8'); } catch { continue; }
    // `event: 'x.y',` … `schema: someSchema,` within one options object.
    for (const match of source.matchAll(/event:\s*'([a-z_.]+)'[\s\S]{0,400}?schema:\s*(\w+)/g)) {
      pairings.push({ event: match[1], schema: match[2], file });
    }
  }

  test('the action files were readable and the pairings parse', () => {
    assert.ok(
      pairings.length >= 10,
      `Only ${pairings.length} event/schema pairings were found. The matcher above has stopped ` +
        'matching and this suite is no longer guarding anything.',
    );
  });

  test('each one names a field the audit layer will read', () => {
    const schemaSource = [
      'src/features/fees/schema.ts',
      'src/features/access/schema.ts',
      'src/features/students/schema.ts',
      'src/features/admission/schema.ts',
      'src/features/library/schema.ts',
      'src/features/staff/schema.ts',
      'src/features/attendance/schema.ts',
    ].map((f) => { try { return readFileSync(root(f), 'utf8'); } catch { return ''; } }).join('\n');

    const broken: string[] = [];
    for (const { event, schema } of pairings) {
      const def = (AUDIT_EVENTS as unknown as Record<string, { requiresReason?: boolean }>)[event];
      if (!def?.requiresReason) continue;

      const block = new RegExp(`export const ${schema}\\s*=[\\s\\S]{0,2000}?\\n\\}\\)?;`).exec(schemaSource);
      if (!block) continue;   // defined elsewhere; not something this test can judge

      const hasField = ACCEPTED.some((field) => new RegExp(`\\n\\s+${field}:`).test(block[0]));
      if (!hasField) broken.push(`${event} → ${schema}`);
    }

    assert.deepEqual(
      broken,
      [],
      `${broken.length} event(s) require a reason and parse with a schema that declares no field ` +
        `the audit layer reads (${ACCEPTED.join(', ')}):\n\n  ${broken.join('\n  ')}\n\n` +
        'Zod strips undeclared keys, so the justification never reaches `auditedAction` and the ' +
        'action fails permanently with "Give a reason of at least 10 characters". Either add the ' +
        'field to the schema or add its name to REASON_FIELDS in src/lib/audit/with-audit.ts.',
    );
  });
});

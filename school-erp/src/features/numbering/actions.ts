'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { SERIES_BY_KEY } from '@/features/numbering/catalogue';
import { numberSeriesSchema } from '@/features/numbering/schema';
import { describeError } from '@/lib/actions/result';
import { auditedAction } from '@/lib/audit/with-audit';
import { createClient } from '@/lib/supabase/server';
import type { NumberSeriesDocType } from '@/types/database';

/**
 * Saving one run of one document's numbering.
 *
 * ── Three rows, and why they are not one ────────────────────────────────────
 * `number_series` holds the SHAPE, `number_series_targets` holds WHICH
 * DOCUMENTS it claims, and `document_counters` holds the POSITION — because a
 * run counting per design and per class runs many counters at once (a bonafide
 * for Class V and one for Class VIII are two registers) and a single
 * `next_number` column could not say where each of them is. So a run counting
 * once writes a counter row; one counting many ways writes only where NEW
 * counters begin, which the screen says under the field rather than leaving it
 * to be discovered.
 *
 * ── The guard ───────────────────────────────────────────────────────────────
 * `series_highest_issued` is asked before anything is written. Winding a
 * counter back onto a number a school has already printed does not fail here —
 * the columns are unique and the number is stamped by a trigger — it fails at
 * the counter, later, in front of whoever is waiting for the document.
 *
 * ── Why the dimensions are filtered against the catalogue ───────────────────
 * A run cannot be split by something its issuing path never supplies. A receipt
 * is numbered by a trigger that cannot know the fee head — the allocations are
 * written after it — so a `by_fee_type` receipt run would put every receipt in
 * the school on one counter labelled GEN. The screen does not offer it; this
 * refuses it, because a screen is not a check.
 */
export async function saveNumberSeries(input: unknown) {
  return auditedAction({
    page: 'settings',
    event: 'settings.updated',
    schema: numberSeriesSchema,
    input,
    handler: async (values, session) => {
      const supabase = await createClient();
      const docType = values.doc_type as NumberSeriesDocType;
      const definition = SERIES_BY_KEY[docType];
      if (!definition) throw new Error('That is not a document this school numbers.');

      const allowed = new Set(definition.dimensions);
      const dimensions = {
        by_template: values.by_template && allowed.has('template'),
        by_class: values.by_class && allowed.has('class'),
        by_fee_type: values.by_fee_type && allowed.has('fee_type'),
        by_fee_category: values.by_fee_category && allowed.has('fee_category'),
      };
      const countsOnce = !Object.values(dimensions).some(Boolean);

      // Only the default run is compared against what has already been issued.
      // A named run is new by definition — nothing carries its numbers yet —
      // and the guard reads a column, not a run, so it would refuse a fresh
      // TPT/0001 because the school's default receipts reached 400.
      if (values.name === null) {
        const { data: highest, error: guardError } = await supabase.rpc('series_highest_issued', {
          p_school_id: session.schoolId,
          p_doc_type: docType,
          p_prefix: values.prefix,
          p_suffix: values.suffix,
          p_pad: values.padding,
        });
        if (guardError) throw new Error(describeError(guardError));

        const issued = Number(highest ?? 0);
        if (issued > 0 && values.next_number <= issued) {
          throw new Error(
            `${values.prefix}${String(issued).padStart(values.padding, '0')}${values.suffix} has already ` +
              `been issued. The next number must be above ${issued}.`,
          );
        }
      }

      const { data: before } = values.id
        ? await supabase.from('number_series').select('*').eq('id', values.id).maybeSingle()
        : { data: null };

      // Upserted on the run's identity rather than on its id, so the first save
      // of a document type the school has never configured creates the default
      // row instead of failing to find one. `name_key` is the generated
      // flattening of `name` — see 0094 for why the constraint is over it.
      const { data: saved, error } = await supabase
        .from('number_series')
        .upsert(
          {
            school_id: session.schoolId,
            doc_type: docType,
            name: values.name,
            prefix: values.prefix,
            suffix: values.suffix,
            padding: values.padding,
            start_number: values.next_number,
            ...dimensions,
            reset_period: values.reset_period,
            sort_order: values.sort_order,
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'school_id,doc_type,name_key' },
        )
        .select('id')
        .single();
      if (error) throw new Error(describeError(error));

      // Replaced wholesale rather than diffed. The list is small, it arrives
      // complete, and a diff would have to decide what an absent target means —
      // which is the question that makes a half-saved run claim documents
      // nobody pointed it at.
      const { error: clearError } = await supabase
        .from('number_series_targets')
        .delete()
        .eq('series_id', saved.id);
      if (clearError) throw new Error(describeError(clearError));

      // The default run claims nothing: it is what a document falls back to,
      // and a target on it would make it compete with the runs it backs up.
      const targets = values.name === null ? [] : values.targets;
      if (targets.length > 0) {
        const { error: targetError } = await supabase.from('number_series_targets').insert(
          targets.map((target) => ({
            series_id: saved.id,
            school_id: session.schoolId,
            kind: target.kind,
            ref_id: target.ref_id,
          })),
        );
        if (targetError) throw new Error(describeError(targetError));
      }

      // The counter itself, for a run that has exactly one. The key is the same
      // string `series_counter_key` builds for a run with nothing switched on.
      //
      // The session a yearly counter runs under is deliberately NOT written:
      // the allocator stamps it as the next document is issued and treats an
      // unstamped counter as current. That is what makes switching the yearly
      // restart on a decision about next session rather than an instruction to
      // restart this afternoon.
      if (countsOnce) {
        const key = `${docType}${values.name === null ? '' : `#${values.name}`}||`;
        const { error: counterError } = await supabase
          .from('document_counters')
          .upsert(
            { school_id: session.schoolId, series: key, next: values.next_number },
            { onConflict: 'school_id,series' },
          );
        if (counterError) throw new Error(describeError(counterError));
      }

      const { data: preview } = await supabase.rpc('preview_series_run', {
        p_series_id: saved.id,
        p_template: dimensions.by_template ? (definition.sample?.template ?? null) : null,
        p_class: dimensions.by_class ? (definition.sample?.scoped ?? null) : null,
        p_fee_type: dimensions.by_fee_type ? 'Transport Fee' : null,
        p_fee_category: dimensions.by_fee_category ? 'RTE' : null,
      });

      revalidateNumbering();

      return {
        before: before ?? null,
        preview: (preview as string | null) ?? '',
        label: values.name ? `${definition.label} — ${values.name}` : definition.label,
      };
    },
    describe: (result, values) => ({
      entityId: null,
      entityLabel: `${result.label} numbering`,
      before: result.before,
      after: {
        name: values.name,
        prefix: values.prefix,
        suffix: values.suffix,
        padding: values.padding,
        start_number: values.next_number,
        by_template: values.by_template,
        by_class: values.by_class,
        by_fee_type: values.by_fee_type,
        by_fee_category: values.by_fee_category,
        reset_period: values.reset_period,
        targets: values.targets.length,
      },
      summary: `${result.label} numbering — the next one will be ${result.preview}`,
    }),
  });
}

/**
 * Removing a named run.
 *
 * The counter it consumed is left where it is. A school that deletes the
 * transport run and recreates it a week later must not find TPT/0001 being
 * handed out over a book that already reached 40 — and a counter carries no
 * hint of which run wrote it, so keeping it costs nothing and losing it costs
 * a duplicated receipt.
 *
 * The default run cannot be deleted: it is what every unclaimed document falls
 * back to, and a document type with no default would number from the built-in
 * shape, which is not what the school configured and not what it would expect.
 */
export async function deleteNumberSeries(input: unknown) {
  return auditedAction({
    page: 'settings',
    event: 'settings.updated',
    schema: z.object({ id: z.uuid() }),
    input,
    handler: async (values, session) => {
      const supabase = await createClient();

      const { data: run } = await supabase
        .from('number_series')
        .select('*')
        .eq('id', values.id)
        .maybeSingle();

      if (!run) throw new Error('That run is no longer there.');
      if (run.school_id !== session.schoolId) throw new Error('That run belongs to another school.');
      if (run.name === null) {
        throw new Error(
          'This is the run every unclaimed document falls back to, so it cannot be removed. Change how it is built instead.',
        );
      }

      const { error } = await supabase.from('number_series').delete().eq('id', values.id);
      if (error) throw new Error(describeError(error));

      revalidateNumbering();
      return { run, label: `${SERIES_BY_KEY[run.doc_type]?.label ?? run.doc_type} — ${run.name}` };
    },
    describe: (result) => ({
      entityId: null,
      entityLabel: `${result.label} numbering`,
      before: result.run,
      after: null,
      summary: `${result.label} removed. Documents it claimed fall back to the default run.`,
    }),
  });
}

/**
 * Every screen that offers a number before it is taken reads the same
 * configuration, so all of them are stale the moment one is saved.
 */
function revalidateNumbering() {
  revalidatePath('/settings/numbering');
  revalidatePath('/admissions');
  revalidatePath('/settings/admission-setup');
  revalidatePath('/settings/fee-numbering');
}

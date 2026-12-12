'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { liveGatewaysFor, settlementDestinationsFor } from '@/lib/payments/gateway';
import { createAdminClient } from '@/lib/supabase/server';
import { selectAllIn } from '@/lib/supabase/select-all';

/**
 * Pulling the gateway's own payout report into the school's books.
 *
 * ── The hole this fills ────────────────────────────────────────────────────
 * 0314 built the settlements module — payouts, what the gateway kept, and the
 * variance against the payments this system says were in them — and gave it no
 * way to be filled in. `gateway_settlements` was READ in one place and written
 * nowhere in the whole repository; every figure on the screen came from the
 * migration's own demo rows. A bursar could look at a reconciliation they had
 * no way to perform.
 *
 * ── Why the provider's figures are stored, not recomputed ──────────────────
 * `gross`, `fee`, `tax` and `net` are written exactly as the gateway reported
 * them, including when they do not add up. The screen shows the variance on
 * purpose (see the header of 0314): a payout that disagrees with itself is a
 * fact about the gateway, and an importer that "fixed" it would hide the one
 * thing worth escalating.
 *
 * ── Run twice, changes nothing ─────────────────────────────────────────────
 * Payouts are keyed by `(school_id, provider_settlement_id)`, which is already
 * uniquely indexed, so a re-import updates the row it wrote last time. The
 * fee/tax itemisation is rewritten for each payout it touches rather than
 * appended, because two imports appending would double what the console
 * reports as kept — the exact double count `gateway-data` warns about.
 *
 * ── What it deliberately does not do ───────────────────────────────────────
 * It never invents a payment. `settlement_id` is stamped only on orders whose
 * `provider_payment_id` the gateway itself named in the recon report; a
 * provider that says nothing leaves every order exactly as it was.
 */
/**
 * Our own order ids are uuids, and a provider's `notes` are free text.
 *
 * Checked before anything is queried with them: `fee_payment_orders.id` is a
 * uuid column, so a note holding "Transport Q1" does not come back empty — it
 * fails the whole statement with a 22P02, taking the payout that mentioned it
 * down with it.
 */
const OUR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function importGatewaySettlements(input: {
  from: string;
  to: string;
}): Promise<
  ActionResult<{
    payouts: number;
    payments: number;
    skipped: string[];
  }>
> {
  const session = await requirePage('fees', 'edit');

  const from = String(input?.from ?? '').slice(0, 10);
  const to = String(input?.to ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return fail('Give a start and end date to fetch.');
  }
  if (from > to) return fail('The start date is after the end date.');

  try {
    const gateways = await liveGatewaysFor(session.schoolId);
    if (gateways.length === 0) {
      return fail('No payment gateway is switched on, so there are no payouts to fetch.');
    }

    /*
     * The service role, for the same reason the webhook uses it: this reads the
     * gateway's SECRET key to call the provider, and `payment_gateways.secrets`
     * is admin-only by RLS. Authority was settled by `requirePage` above, and
     * every write below is scoped to that session's own school.
     */
    const supabase = createAdminClient();

    let payouts = 0;
    let payments = 0;
    const skipped: string[] = [];

    for (const gateway of gateways) {
      const adapter = gateway.adapter;
      if (!adapter.fetchSettlements) {
        // Named rather than silently ignored: a school on Cashfree should be
        // told its payouts must still be keyed by hand.
        skipped.push(`${adapter.label} cannot report payouts yet — key those in by hand.`);
        continue;
      }

      /*
       * ── One merchant account, several payout streams ───────────────────────
       *
       * This loop used to ask the merchant account for its payouts and stop
       * there, which is the whole report for a school with no linked accounts
       * and HALF of it for a school running Route. The other half is a stream
       * per destination: transport fees split out at order time (0310) arrive in
       * the transport bank, under their own UTR, on the linked account's own
       * settlement cycle — and a merchant account does not report another
       * account's payouts, so none of that money was ever reconcilable. Every
       * split payment stayed in "awaiting settlement" for ever, and the
       * transport bank's statement had nothing here to match against.
       *
       * Worse than missing, the payouts that WERE imported all carried
       * `bank_account_id: gateway.bankAccountId` — the merchant's default bank —
       * so a school reading the settlements screen was told its transport money
       * had landed in the main collection account. Each stream now stamps the
       * bank it actually settles into, and the destination it came through.
       */
      const destinations = gateway.gatewayId
        ? await settlementDestinationsFor(gateway.gatewayId)
        : [];

      if (destinations.length > 0 && !adapter.settlementsByDestination) {
        /*
         * Said out loud, because the alternative is a reconciliation that looks
         * complete and is not. Fetching the merchant's payouts once per
         * destination would store the same payout several times over with a
         * different bank on each copy, which is the error this change exists to
         * remove — so the destinations are left out and named instead.
         */
        skipped.push(
          `${adapter.label} cannot report a linked account's payouts separately yet — key the ` +
            `payouts for ${destinations.map((row) => row.name).join(', ')} in by hand.`,
        );
      }

      const streams: {
        destination: { id: string; providerAccountId: string; name: string } | null;
        bankAccountId: string | null;
        label: string;
      }[] = [
        // The merchant account's own payouts, into the bank it is configured
        // with. The provider does not say which bank its payout went to, so the
        // school's own configuration is the only answer available.
        { destination: null, bankAccountId: gateway.bankAccountId, label: adapter.label },
        ...(adapter.settlementsByDestination
          ? destinations.map((row) => ({
              destination: {
                id: row.id,
                providerAccountId: row.providerAccountId,
                name: row.name,
              },
              // The destination's OWN bank — the one the mapping named when the
              // money was collected, not the merchant's default.
              bankAccountId: row.bankAccountId,
              label: row.name,
            }))
          : []),
      ];

      for (const stream of streams) {
        let reported;
        try {
          reported = await adapter.fetchSettlements(gateway.config, from, to, stream.destination);
        } catch (error) {
          /*
           * One stream refusing must not lose the others.
           *
           * A linked account whose id is wrong, or that belongs to a merchant
           * whose Route is not enabled, refuses every time — and it used to take
           * the whole import with it, including the merchant payouts already in
           * hand. Named and skipped, exactly as a provider without the API is.
           */
          skipped.push(
            `${stream.label}: ${error instanceof Error ? error.message : 'the payout report could not be fetched'}`,
          );
          continue;
        }

        /*
         * Which of these payouts we already hold, in ONE read.
         *
         * This was a lookup per payout inside the loop below. A bursar asking for
         * a year is several hundred payouts, so it was several hundred round
         * trips to answer a question one `in (…)` answers — and the answer cannot
         * go stale underneath us, because nothing in this loop inserts a payout
         * id that was not already in `reported`.
         */
        const known = new Map(
          (
            await selectAllIn<{ id: string; provider_settlement_id: string | null }>(
              reported.map((payout) => payout.providerSettlementId),
              (chunk) =>
                supabase
                  .from('gateway_settlements')
                  .select('id, provider_settlement_id')
                  .eq('school_id', session.schoolId)
                  .in('provider_settlement_id', chunk),
              { label: 'gateway_settlements/import' },
            )
          )
            .filter((row): row is { id: string; provider_settlement_id: string } =>
              Boolean(row.provider_settlement_id),
            )
            .map((row) => [row.provider_settlement_id, row.id] as const),
        );

        for (const payout of reported) {
          const figures = {
            gateway_id: gateway.gatewayId,
            /*
             * Which destination paid this out — null for the merchant account
             * itself, which is what a school without Route has and what every
             * imported row claimed before this existed.
             */
            linked_account_id: stream.destination?.id ?? null,
            // Where this stream settles, as the school configured it. The
            // provider does not say which bank its own payout went to.
            bank_account_id: stream.bankAccountId,
            utr: payout.utr,
            gross_amount: payout.gross,
            fee_amount: payout.fee,
            tax_amount: payout.tax,
            net_amount: payout.net,
            settled_on: payout.settledOn,
            status: payout.status,
            source: 'api' as const,
            note:
              `Fetched from ${adapter.label} on ${new Date().toISOString().slice(0, 10)}` +
              `${stream.destination ? ` for ${stream.destination.name}` : ''}.`,
          };

          /*
           * Found, then updated or inserted — NOT an upsert.
           *
           * `idx_gateway_settlement_provider_id` is a PARTIAL unique index (it
           * excludes the hand-keyed rows, which legitimately have no provider id)
           * and Postgres will not infer a partial index as an ON CONFLICT
           * arbiter: the upsert fails outright with 42P10, on the first real
           * payout and never in a test where the provider reports none.
           *
           * Two imports running at the same instant could both find nothing and
           * both insert; the index refuses the second, which lands in `skipped`
           * as itself rather than as a wrong figure.
           */
          const existingId = known.get(payout.providerSettlementId) ?? null;

          const { data: written, error } = existingId
            ? await supabase
                .from('gateway_settlements')
                .update(figures)
                .eq('id', existingId)
                .select('id')
                .single()
            : await supabase
                .from('gateway_settlements')
                .insert({
                  ...figures,
                  school_id: session.schoolId,
                  provider_settlement_id: payout.providerSettlementId,
                })
                .select('id')
                .single();

          if (error || !written) {
            skipped.push(
              `${payout.providerSettlementId}: ${error?.message ?? 'could not be saved'}`,
            );
            continue;
          }
          payouts += 1;

          /*
           * The itemisation of what was kept.
           *
           * Deleted and rewritten rather than added to — see the header. Only the
           * rows this importer owns are cleared: a chargeback somebody keyed by
           * hand against the same payout is not ours to remove.
           */
          await supabase
            .from('gateway_adjustments')
            .delete()
            .eq('settlement_id', written.id)
            .eq('source', 'api')
            .in('kind', ['fee', 'tax']);

          const itemised = [
            { kind: 'fee' as const, amount: -payout.fee, reason: `${adapter.label} commission` },
            { kind: 'tax' as const, amount: -payout.tax, reason: `GST on ${adapter.label} commission` },
          ].filter((row) => row.amount !== 0);

          if (itemised.length > 0) {
            await supabase.from('gateway_adjustments').insert(
              itemised.map((row) => ({
                school_id: session.schoolId,
                settlement_id: written.id,
                gateway_id: gateway.gatewayId,
                kind: row.kind,
                amount: row.amount,
                reason: row.reason,
                reference: payout.providerSettlementId,
                occurred_on: payout.settledOn,
                source: 'api',
              })),
            );
          }

          /*
           * Which of our payments this payout carried.
           *
           * ── Scoped to the stream's own destination, which is the point ─────
           * A split payment appears in BOTH reports: the merchant's, where it is
           * the payment that was collected, and the destination's, where it is
           * the transfer that took the money away. Stamping it from either one
           * would make the answer depend on which stream was read last — and the
           * merchant's payout is the wrong answer, because that money left for
           * the linked account.
           *
           * So each stream only claims the orders routed to it: the merchant
           * stream takes the ones with no destination, and a destination stream
           * takes its own. The order already records which it was (0310), so this
           * is a filter rather than a judgement.
           *
           * Two matching keys, because a destination's report may name only the
           * transfer: the provider's payment id where it gives one, and our own
           * order id out of the notes we attached to the split. Counted through a
           * set, so a payout naming the same order both ways counts it once.
           */
          const matched = new Set<string>();

          const claim = async (ids: string[], byOurId: boolean) => {
            if (ids.length === 0) return;

            const base = supabase
              .from('fee_payment_orders')
              .update({ settlement_id: written.id })
              .eq('school_id', session.schoolId);

            let query = byOurId ? base.in('id', ids) : base.in('provider_payment_id', ids);
            query = stream.destination
              ? query.eq('linked_account_id', stream.destination.id)
              : query.is('linked_account_id', null);

            const { data: stamped } = await query.select('id');
            for (const row of (stamped ?? []) as { id: string }[]) matched.add(row.id);
          };

          /*
           * An empty list means the provider did not say — nothing is
           * un-assigned on the strength of it.
           */
          await claim(payout.paymentIds, false);
          await claim(
            payout.orderReferences.filter((reference) => OUR_ID.test(reference)),
            true,
          );

          payments += matched.size;
        }
      }
    }

    await recordAudit({
      action: 'update',
      entityType: 'gateway_settlements',
      entityLabel: `${from} to ${to}`,
      summary: `Fetched ${payouts} payout(s) from the gateway; ${payments} payment(s) matched to one.`,
    });

    revalidatePath('/fees/gateway');
    return ok({ payouts, payments, skipped });
  } catch (error) {
    return failed(error, { action: 'importGatewaySettlements' });
  }
}

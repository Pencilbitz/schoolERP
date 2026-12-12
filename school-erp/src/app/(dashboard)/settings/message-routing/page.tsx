import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import { RoutingForm } from '@/features/communication/routing-form';
import {
  getRoutingSettings,
  routingSentence,
} from '@/features/communication/routing-settings';
import { configuredChannels } from '@/lib/messaging/send';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Channel policy' };

/**
 * Settings → Communication → Channel policy.
 *
 * ── Why this is its own screen ────────────────────────────────────────────
 * Because it is the only setting in this product whose value is money. Every
 * other communication screen answers "what does the school say and who signs
 * it off"; this one answers "what does saying it cost", and at five hundred
 * schools that is the largest running number in the business — larger than
 * servers, by an order of magnitude.
 *
 * It is also the one place where the answer belongs to the school rather than
 * to this software. Moving a school's families from SMS to WhatsApp needs a
 * Business account and every template approved by Meta; no migration may make
 * that decision for five hundred tenants, so it is made here, per school, by
 * somebody who works there.
 *
 * ── Why the WhatsApp gateway is checked ───────────────────────────────────
 * A school that prefers WhatsApp without one configured is not broken — every
 * message is refused and sent by SMS a second later, and the parents are still
 * reached. But nothing is saved, and the screen would be claiming a saving that
 * does not happen. `configuredChannels` answers by exactly the rule the sender
 * sends by, so the warning cannot disagree with reality.
 */
export default async function MessageRoutingPage() {
  const session = await requirePage('settings');
  const supabase = await createClient();

  const [state, channels, canEdit] = await Promise.all([
    getRoutingSettings(supabase, session.schoolId),
    configuredChannels(session.schoolId),
    canEditNow(session, 'communication'),
  ]);

  return (
    <>
      <PageHeader
        title="Channel policy"
        description="Which channel is used to send a message when more than one is available. Also what happens to the parents the cheaper channel cannot reach."
        breadcrumbs={[
          { label: 'Settings', href: '/settings' },
          { label: 'Communication', href: '/settings/communication' },
          { label: 'Channel policy' },
        ]}
        badge={
          <span
            className={
              state.settings.is_enabled
                ? 'inline-flex items-center gap-1.5 rounded-full bg-primary-subtle px-2 py-0.5 text-xs font-medium text-primary-subtle-foreground'
                : 'inline-flex items-center gap-1.5 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground'
            }
          >
            {state.settings.is_enabled ? 'One channel per message' : 'Every ticked channel sends'}
          </span>
        }
        actions={
          <p className="max-w-md text-right text-xs text-muted-foreground">
            {routingSentence(state.settings)}
          </p>
        }
      />

      <RoutingForm
        settings={state.settings}
        canEdit={canEdit}
        whatsappLive={channels.whatsapp}
      />
    </>
  );
}

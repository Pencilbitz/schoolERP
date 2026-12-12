'use client';

import { useRouter } from 'next/navigation';

import { Switch } from '@/components/ui/switch';
import { setWhatsappTicketMenu } from '@/features/communication/whatsapp-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * "Ticket menu on WhatsApp", on the conversations page (0665). When on, a
 * parent writing on WhatsApp is offered: 1. Raise a ticket, 2. Message the
 * school office; a ticket is then asked for field by field and filed in the
 * helpdesk, and its replies and status changes are sent back on WhatsApp.
 */
export function TicketMenuSwitch({
  enabled,
  canEdit,
  queuesOpen,
}: {
  enabled: boolean;
  canEdit: boolean;
  /** Helpdesk queues open to parents. With none, the menu has nothing to offer. */
  queuesOpen: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex max-w-sm items-start gap-3 rounded-none border border-border bg-card px-3 py-2">
      <Switch
        id="wa-ticket-menu"
        checked={enabled}
        disabled={!canEdit || pending}
        onCheckedChange={(next) =>
          startTransition(async () => {
            const result = await setWhatsappTicketMenu({ enabled: next });
            if (toastResult(result, next ? 'Parents will be offered the ticket menu.' : 'Ticket menu switched off.')) {
              router.refresh();
            }
          })
        }
        className="mt-0.5"
      />
      <label htmlFor="wa-ticket-menu" className="text-xs">
        <span className="block text-sm font-medium">Ticket menu on WhatsApp</span>
        <span className="text-muted-foreground">
          Parents can raise a helpdesk ticket by chat and get its updates here.
          {queuesOpen === 0 && (
            <span className="block text-warning-strong">
              No helpdesk queue is open to parents yet — open one on the Help Desk settings.
            </span>
          )}
        </span>
      </label>
    </div>
  );
}

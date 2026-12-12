'use client';

import { useState } from 'react';

import { Ban, CircleCheck, Clock, FlaskConical, Pencil } from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  ChangeStatusDialog,
  ChangeSubscriptionDialog,
  ExtendTrialDialog,
} from '@/features/platform/subscriptions/dialogs';
import type {
  PlanOption,
  SubscriptionRow,
  SubscriptionStatus,
} from '@/features/platform/subscriptions/types';

/**
 * The action rail on a tenant's subscription tab.
 *
 * Deliberately the same three dialogs the console list uses. An operator who
 * learns "change subscription" on the list should not meet a different form when
 * they arrive at the same decision from the tenant record.
 */
export function SubscriptionActions({
  row,
  plans,
  canEdit,
}: {
  row: SubscriptionRow;
  plans: PlanOption[];
  canEdit: boolean;
}) {
  const [changing, setChanging] = useState(false);
  const [extending, setExtending] = useState(false);
  const [statusIntent, setStatusIntent] = useState<SubscriptionStatus | null>(null);

  if (!canEdit) {
    return (
      <p className="rounded-lg border border-border bg-surface/60 px-4 py-6 text-sm text-muted-foreground">
        You can see this subscription but not change it. Changing a plan, a price or a status needs
        the subscriptions module with edit.
      </p>
    );
  }

  const moves: { status: SubscriptionStatus; label: string; icon: typeof Ban; destructive?: boolean }[] =
    [
      { status: 'active', label: 'Mark active', icon: CircleCheck },
      { status: 'past_due', label: 'Mark past due', icon: Clock },
      { status: 'suspended', label: 'Suspend', icon: Ban, destructive: true },
      { status: 'cancelled', label: 'Cancel', icon: Ban, destructive: true },
    ];

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-none border bg-card p-4">
        <Button className="w-full" onClick={() => setChanging(true)}>
          <Pencil className="size-4" aria-hidden />
          Change subscription
        </Button>
        <Button variant="outline" className="w-full" onClick={() => setExtending(true)}>
          <FlaskConical className="size-4" aria-hidden />
          Extend trial
        </Button>
      </div>

      <div className="space-y-2 rounded-none border bg-card p-4">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Move status
        </p>
        <div className="grid gap-2">
          {moves
            .filter((move) => move.status !== row.status)
            .map((move) => {
              const Icon = move.icon;
              return (
                <Button
                  key={move.status}
                  variant={move.destructive ? 'destructive' : 'outline'}
                  size="sm"
                  className="justify-start"
                  onClick={() => setStatusIntent(move.status)}
                >
                  <Icon className="size-4" aria-hidden />
                  {move.label}
                </Button>
              );
            })}
        </div>
        <p className="text-xs text-muted-foreground">
          Every status change asks for a reason and is recorded on the subscription.
        </p>
      </div>

      <ChangeSubscriptionDialog
        row={changing ? row : null}
        plans={plans}
        open={changing}
        onOpenChange={setChanging}
      />
      <ExtendTrialDialog
        row={extending ? row : null}
        open={extending}
        onOpenChange={setExtending}
      />
      <ChangeStatusDialog
        row={statusIntent ? row : null}
        intent={statusIntent}
        onClose={() => setStatusIntent(null)}
      />
    </div>
  );
}

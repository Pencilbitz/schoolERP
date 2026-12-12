import { Check, Clock, X } from '@/components/icon-set';

import { cn } from '@/lib/utils';

/**
 * Where a banded request has got to in its chain.
 *
 * ── Why a queue that used to say "pending" now has to say more ─────────────
 * Before amount bands, "pending" was the whole truth: one queue, one signature,
 * anybody holding the grant. With a chain, a row can be pending because nobody
 * has looked at it, or pending because the accountant signed on Monday and it
 * is sitting with the principal — and an approver who cannot tell the two apart
 * either signs things that are not theirs and is refused, or leaves things that
 * are theirs on the assumption somebody else is handling it.
 *
 * ── Why the viewer's own step is called out rather than merely enabled ─────
 * The buttons are already hidden when it is not this person's turn. That is
 * necessary and not sufficient: a screen with the buttons missing and no
 * explanation reads as a permissions problem, and the person goes looking for
 * an administrator instead of the colleague they are actually waiting on.
 *
 * ── The shape is defined here, not imported ───────────────────────────────
 * `approval-bands.ts` is `server-only`. These props cross to the client, so the
 * client-facing shape lives on the client side of the line where it can be read
 * beside the markup that renders it.
 */
export interface ChainStepView {
  step: number;
  approverName: string | null;
  status: 'pending' | 'approved' | 'rejected';
  isViewer: boolean;
}

export interface ChainView {
  steps: ChainStepView[];
  signed: number;
  total: number;
  /** Whose signature the request is waiting on, or null when it is complete. */
  waitingOn: string | null;
  /** Whether the person reading this screen is the one it is waiting on. */
  yours: boolean;
}

/**
 * One cell: the ladder, with the current rung marked.
 *
 * `null` renders the sentence for an unbanded request rather than nothing at
 * all — a blank cell in a column headed "Signatures" reads as missing data,
 * and "not banded" is a real and common answer.
 */
export function ApprovalChainCell({ chain }: { chain: ChainView | null }) {
  if (!chain || chain.total === 0) {
    return (
      <span className="text-xs text-muted-foreground">
        Not banded, so one approval from anyone who may approve is enough.
      </span>
    );
  }

  return (
    <div className="space-y-1">
      <p
        className={cn(
          'text-xs font-medium tabular-nums',
          chain.yours ? 'text-primary-strong' : 'text-muted-foreground',
        )}
      >
        {chain.signed} of {chain.total} signed
        {chain.waitingOn && (chain.yours ? ' — yours to sign' : ` — with ${chain.waitingOn}`)}
      </p>

      <ol className="space-y-0.5">
        {chain.steps.map((step) => (
          <li
            key={step.step}
            className={cn(
              'flex items-center gap-1.5 text-xs',
              step.status === 'approved' && 'text-success-strong',
              step.status === 'rejected' && 'text-destructive',
              step.status === 'pending' && 'text-muted-foreground',
              step.status === 'pending' && step.isViewer && 'font-medium text-primary-strong',
            )}
          >
            {step.status === 'approved' ? (
              <Check className="size-3 shrink-0" aria-hidden />
            ) : step.status === 'rejected' ? (
              <X className="size-3 shrink-0" aria-hidden />
            ) : (
              <Clock className="size-3 shrink-0" aria-hidden />
            )}
            <span className="tabular-nums">{step.step}.</span>
            {/* An approver whose account has gone is named as gone rather than
                left blank: the chain is stuck, and somebody has to be told why
                rather than shown a gap. */}
            <span>{step.approverName ?? 'Account removed'}</span>
            {step.isViewer && <span className="text-[0.65rem] uppercase">· you</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

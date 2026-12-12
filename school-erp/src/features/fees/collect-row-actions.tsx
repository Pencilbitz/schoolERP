import { IdCard } from '@/components/icons';
import Link from 'next/link';

import { Button } from '@/components/ui/button';

/**
 * The one thing a row offers besides opening the counter.
 *
 * ── Why this is a link and not a menu ───────────────────────────────────────
 * It was an Options dropdown with three items: Collect fee, Payment details,
 * Fee card. Collect has gone — a payment is taken at the counter, in one place,
 * where the arrears, the challans, the adhoc charges and the fines are all
 * visible; a quick dialog on a list row could show none of that and was a
 * second way to take money that had to be kept in step with the first.
 *
 * What was left did not earn a menu. "Payment details" is where the row already
 * goes when you click it — a menu whose first item repeats the click is a menu
 * that teaches people to open menus for nothing. So one destination remains,
 * and a destination is a link.
 *
 * ── Why it is quiet until the row is under the cursor ───────────────────────
 * Fifteen outlined buttons down the right-hand edge is fifteen repetitions of
 * two words, and they pull the eye away from the column that matters, which is
 * the balance. The control is legible on hover and on keyboard focus, and it is
 * always present for a screen reader — it is the emphasis that is conditional,
 * never the control.
 *
 * `prefetch={false}` and it matters: the fee card is one of the heaviest routes
 * in the module, and a mounted `<Link>` is prefetched. Fifteen rows would fetch
 * fifteen fee cards for a class nobody has acted on yet.
 */
export function CollectRowActions({ studentId, studentName }: {
  studentId: string;
  studentName: string;
}) {
  return (
    <Button
      asChild
      variant="ghost"
      size="sm"
      className="text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 md:opacity-60"
    >
      <Link href={`/students/${studentId}/fees`} prefetch={false}>
        <IdCard className="size-4" aria-hidden />
        Fee card
        <span className="sr-only"> for {studentName}</span>
      </Link>
    </Button>
  );
}

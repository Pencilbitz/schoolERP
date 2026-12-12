import { CheckCircle2, Circle } from '@/components/icons';
import { Badge } from '@/components/ui/badge';

/**
 * Two states, because that's what this schema can actually tell you: nothing
 * here flags a printed label as damaged or a value as invalid, so "Regeneration
 * Required" and "Invalid" would be decorative rather than real. Regenerate
 * stays available as a manual action on any Generated item instead.
 */
export function BarcodeStatusBadge({ generated }: { generated: boolean }) {
  return generated ? (
    <Badge variant="success">
      <CheckCircle2 aria-hidden />
      Generated
    </Badge>
  ) : (
    <Badge variant="secondary">
      <Circle aria-hidden />
      Not Generated
    </Badge>
  );
}

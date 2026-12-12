import { AssistantLauncher } from '@/features/assistant/assistant-launcher';
import { assistantReady } from '@/features/assistant/config';
import { assistantSettingsFor } from '@/features/assistant/context';
import type { AssistantAudience } from '@/types/database';

/**
 * The one line each shell adds.
 *
 * ── Why the two switches are checked HERE ──────────────────────────────────
 * A deployment with no `ANTHROPIC_API_KEY` and a school that has switched the
 * assistant off must both end in the same place: no button, nowhere. Deciding
 * that in the shells would be the same three lines in four layouts, and the day
 * a fifth shell is added it would be two lines.
 *
 * Rendering nothing is deliberate rather than rendering a disabled button. A
 * control that explains why it cannot be used is right on a settings screen and
 * wrong as permanent furniture on every page in the product.
 *
 * `assistantSettingsFor` is `cache()`d per request, so a shell that also reads
 * the settings elsewhere pays for one query, not two.
 */
export async function AssistantMount({
  audience,
  schoolId,
  firstName,
}: {
  audience: AssistantAudience;
  /** Null for an operator — the console's assistant belongs to the platform. */
  schoolId: string | null;
  firstName: string;
}) {
  if (!assistantReady()) return null;

  const settings = await assistantSettingsFor(schoolId);
  if (!settings.is_enabled) return null;

  return <AssistantLauncher audience={audience} firstName={firstName} />;
}

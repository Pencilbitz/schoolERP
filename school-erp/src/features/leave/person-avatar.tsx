import { initials } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The initials disc in front of a person's name.
 *
 * Deliberately not `components/ui/avatar` — that one is a Radix client
 * component built around an image with a fallback, and every leave screen here
 * is a server render with no photograph to show. A span costs no client
 * boundary.
 *
 * With no tone given the colour is derived from the name, so the same person is
 * the same colour in the approval queue, the overview and the balance list. A
 * row of identical grey discs is decoration; a row of stable ones is something
 * the eye can actually navigate by.
 */
const TONES = {
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  success: 'bg-success-subtle text-success-strong',
  warning: 'bg-warning-subtle text-warning-foreground',
  info: 'bg-info-subtle text-info-strong',
  neutral: 'bg-muted text-muted-foreground',
} as const;

const CYCLE = ['primary', 'info', 'success', 'warning'] as const;

export type AvatarTone = keyof typeof TONES;

function toneFor(name: string): AvatarTone {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) % 997;
  return CYCLE[hash % CYCLE.length];
}

export function PersonAvatar({
  name,
  tone,
  className,
}: {
  name: string;
  tone?: AvatarTone;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
        TONES[tone ?? toneFor(name)],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}

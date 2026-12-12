import { Eye } from '@/components/icons';

import { EmptyState } from '@/components/shared/states';

/**
 * What an administrator previewing the portal sees on a page that needs a child.
 *
 * The icon comes from `@/components/icons`, not from `@/components/icon-set`. This file
 * has no `'use client'` of its own, but `EmptyState` does — so the icon crosses
 * a boundary here, and a raw icon function cannot. G2.3 catches exactly this,
 * and caught it on the first run of this file.
 *
 * Every portal page draws this rather than inventing a fake family, for the same
 * reason the student portal does: an empty state that says "you are previewing"
 * is honest, and a screen full of placeholder marks is a screen somebody will
 * eventually screenshot and send to a parent.
 */
export function PreviewNotice({ what }: { what: string }) {
  return (
    <EmptyState
      icon={Eye}
      title="This account has no child linked to it"
      description={`Sign in with a parent account to see ${what}.`}
    />
  );
}

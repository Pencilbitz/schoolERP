/**
 * Who hears that APPROVED leave has been cancelled (0645).
 *
 * Approval is what other people plan around: a head of department arranges
 * cover, a class teacher stops expecting the child. Cancelling it quietly
 * leaves them planning around an absence that is no longer happening, so the
 * people who said yes are told, and so is whoever the leave was for when
 * somebody else cancelled it.
 *
 * Never the person who pressed Cancel: they know. And never "staff" at large:
 * one teacher's changed plans are not news to two hundred colleagues.
 *
 * Pure, so the web actions and `/api/mobile/alerts` share one rule and a unit
 * test can hold it.
 */
export function staffToTellOfCancelledLeave(people: {
  /** The staff member the leave was for (staff leave), or null (a child's). */
  applicant?: string | null;
  /** Everybody who signed: the chain's approvers, or the class teacher who decided. */
  approvers: readonly (string | null | undefined)[];
  /** The reporting head stamped on a staff request, or a child's class teacher. */
  watcher?: string | null;
  /** The staff record of whoever cancelled it, when they have one. */
  actor?: string | null;
}): string[] {
  const everyone = [people.applicant, people.watcher, ...people.approvers];
  const seen = new Set<string>();
  for (const id of everyone) {
    if (id && id !== people.actor) seen.add(id);
  }
  return [...seen];
}

/**
 * Was this cancelled request APPROVED before it was cancelled?
 *
 * `decided_at` is stamped only when the request reaches a final decision, and
 * a rejected request cannot be cancelled. So a cancelled row with a decision
 * date was approved, and one without was still pending: a pending request
 * that is withdrawn is nobody's news.
 */
export function wasApprovedBeforeCancel(row: {
  status: string;
  decided_at: string | null;
}): boolean {
  return row.status === 'cancelled' && row.decided_at !== null;
}

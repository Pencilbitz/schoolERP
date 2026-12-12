import type { PageKey } from '@/lib/auth/permissions';
import type { ParentPageKey } from '@/lib/auth/parent-permissions';
import type { AssistantAudience } from '@/types/database';

/**
 * Gate 1, on its own, with nothing to mock.
 *
 * ── Why this is a separate file ────────────────────────────────────────────
 * It is the rule that decides which tools a person is even offered, and it is
 * the one piece of the assistant worth a unit test: everything else in
 * `tools.ts` reaches a database, and a test that has to stub `next/headers` and
 * the fee loaders to assert "a parent is not offered the staff tool set" is a
 * test nobody will trust when it goes red.
 *
 * So the predicate lives here, takes plain data, and imports nothing but types.
 * `scripts/test/unit/assistant-tools.test.ts` exercises it directly.
 *
 * This is not the security boundary — RLS is, on every query the tools make.
 * It is the product rule: do not offer a door that cannot open.
 */

/** Just enough of a tool for the gate to decide. */
export interface GatedTool {
  name: string;
  audiences: AssistantAudience[];
  page?: PageKey;
  parentPage?: ParentPageKey;
  needsMemory?: boolean;
}

/** Just enough of a caller. `holds` is the caller's own grant check. */
export interface GatedCaller {
  audience: AssistantAudience;
  holds?: (page: never) => boolean;
}

export function isOffered(
  tool: GatedTool,
  caller: GatedCaller,
  options: { memoryEnabled: boolean },
): boolean {
  if (!tool.audiences.includes(caller.audience)) return false;
  if (tool.needsMemory && !options.memoryEnabled) return false;

  /*
    A staff grant on a tool makes it a staff tool, whatever its `audiences` say,
    and the same for a family grant. Both are checked rather than one, because
    the failure this prevents is a tool that drifts: somebody adds `'family'` to
    the `audiences` of a tool carrying a staff `page`, the family caller has no
    `canView` to answer it, and without this the tool is offered ungated.
  */
  if (tool.page) {
    if (caller.audience !== 'staff') return false;
    if (!caller.holds) return false;
    if (!caller.holds(tool.page as never)) return false;
  }

  if (tool.parentPage) {
    if (caller.audience !== 'family') return false;
    if (!caller.holds) return false;
    if (!caller.holds(tool.parentPage as never)) return false;
  }

  return true;
}

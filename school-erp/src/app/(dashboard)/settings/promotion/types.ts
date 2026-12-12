import type { PromotionAction, PromotionKind } from '@/types/database';

/** Shared by the three panels — plain data, so it crosses the server boundary. */

export interface SessionRecord {
  id: string;
  name: string;
  is_active: boolean;
}

export interface ClassRecord {
  id: string;
  name: string;
  academic_session_id: string;
  sort_order: number;
}

/**
 * The four head counts across the top of the page.
 *
 * All four are `head: true` counts — the page needs the numbers, never the
 * rows, and a register nobody opens should not be fetched to print a tile.
 */
export interface PromotionCounts {
  /** Active students in the register session who have not been promoted yet. */
  awaiting: number;
  /** Students of that session whose record has already been promoted forward. */
  promotedOut: number;
  /** Students who arrived in that session by promotion rather than admission. */
  arrived: number;
  /** Provisional promotions in that session still carrying their condition. */
  provisional: number;
}

export interface PromotionRun {
  id: string;
  action: PromotionAction;
  kind: PromotionKind;
  from_class_name: string | null;
  to_class_name: string | null;
  student_count: number;
  note: string | null;
  created_at: string;
}

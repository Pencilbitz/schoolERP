'use client';

import { useEffect } from 'react';

import { markNoticeRead } from '@/features/communication/notice-actions';

/**
 * Records the view when a notice is opened on its own — typically from a push
 * notification, which lands here without passing the board. Best effort, and
 * the first stamp wins (`markNoticeRead` ignores a repeat), so a second visit
 * neither errors nor moves the date.
 */
export function NoticeMarkRead({ id, read }: { id: string; read: boolean }) {
  useEffect(() => {
    if (!read) void markNoticeRead(id);
  }, [id, read]);
  return null;
}

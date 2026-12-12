'use client';

import { CircleHelp, Loader2, TriangleAlert, type AppIcon } from '@/components/icon-set';
import { useState, type ReactNode } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';

interface ConfirmDialogProps {
  /**
   * What opens it. Optional, because a confirmation raised from a dropdown
   * cannot own its trigger: Radix unmounts the menu's contents as the menu
   * closes, taking the trigger — and the dialog hanging off it — with it, so
   * the click that chose "Delete" would close the menu and open nothing. Those
   * callers keep the dialog outside the menu and drive `open` themselves.
   */
  trigger?: ReactNode;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /**
   * The glyph in the header's tile. Defaults to a warning triangle for a
   * destructive confirmation and a question mark otherwise; pass the action's
   * own icon (`Trash2`, `Ban`, `GraduationCap`) when there is a better one.
   */
  icon?: AppIcon;
  onConfirm: () => Promise<void> | void;
  /** Controlled mode. Pass both, or neither and give it a `trigger`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Guard for irreversible actions (delete a record, cancel a receipt, promote a
 * batch). Keeps its own pending state so the confirm button can't be double-fired.
 */
export function ConfirmDialog({
  trigger,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  icon,
  onConfirm,
  open: controlledOpen,
  onOpenChange,
}: ConfirmDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [pending, setPending] = useState(false);

  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : uncontrolledOpen;

  function setOpen(next: boolean) {
    if (controlled) onOpenChange?.(next);
    else setUncontrolledOpen(next);
  }

  async function handleConfirm(event: React.MouseEvent) {
    event.preventDefault();
    setPending(true);
    try {
      await onConfirm();
      setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent>
        {/*
          The band names the question; the white body under it carries the
          detail. Confirmation copy runs to two or three sentences — "this
          cannot be undone", what else goes with it — and as a band that would
          be a slab of colour taller than the answer buttons. Radix links the
          description by id, not by where it sits, so it is still announced.
        */}
        <AlertDialogHeader
          tone={destructive ? 'destructive' : 'brand'}
          icon={icon ?? (destructive ? TriangleAlert : CircleHelp)}
        >
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogDescription asChild>
          <div className="text-sm leading-relaxed text-foreground/80">{description}</div>
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          {/*
            The tone goes through the button's own `variant`, not a className.
            `AlertDialogAction` renders through `<Button asChild>`, and Slot
            concatenates the two class strings rather than merging them — so an
            override of `bg-destructive` landed in the attribute beside
            `bg-primary` and lost, in the stylesheet's order rather than the
            author's. Every "destructive" confirmation in the ERP was drawing a
            green Delete button.
          */}
          <AlertDialogAction
            onClick={handleConfirm}
            disabled={pending}
            variant={destructive ? 'destructive' : 'default'}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

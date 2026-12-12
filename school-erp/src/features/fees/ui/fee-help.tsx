import type { ReactNode } from 'react';
import { CircleAlert } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';

/**
 * A help button that opens its explanation in a dialog.
 *
 * `iconOnly` draws it as a round info icon beside a label or a band title, with
 * the title in its accessible name; otherwise it is an outlined "Help" button.
 */
export function FeeHelp({
  title,
  notes,
  children,
  iconOnly = false,
}: {
  title: string;
  notes?: string[];
  children?: ReactNode;
  iconOnly?: boolean;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={iconOnly ? 'ghost' : 'outline'}
          size={iconOnly ? 'icon-sm' : 'sm'}
          className={iconOnly ? 'size-11 shrink-0 rounded-full text-primary-strong hover:bg-primary/10 hover:text-primary-strong' : 'min-h-11 gap-2'}
          aria-label={iconOnly ? `Help for ${title}` : undefined}
        >
          <CircleAlert className={iconOnly ? 'size-5' : undefined} aria-hidden />
          {!iconOnly && 'Help'}
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children && <div className="text-sm leading-relaxed text-foreground">{children}</div>}
        {notes && (
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-foreground">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" className="min-h-11">
              Done
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

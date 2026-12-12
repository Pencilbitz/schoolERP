'use client';

import { History, Loader2, RotateCcw } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { restoreTemplateVersion } from '@/features/templates/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';

interface Version {
  id: string;
  page_size: string;
  note: string | null;
  created_at: string;
  /**
   * What a school calls "version 3" (0366). Null on a snapshot taken before
   * the column existed — shown as the date alone rather than as "version
   * null", which is what a bare `v{version_no}` would print.
   */
  version_no?: number | null;
}

/** Restore an earlier design. The current one is snapshotted before replacing. */
export function VersionHistory({
  templateId,
  versions,
  canEdit,
}: {
  templateId: string;
  versions: Version[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();

  function restore(versionId: string) {
    startTransition(async () => {
      toastResult(await restoreTemplateVersion(templateId, versionId), 'Design restored.');
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <History className="size-4" aria-hidden />
          History
          <Badge variant="secondary" className="ml-1">
            {versions.length}
          </Badge>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Design history</DialogTitle>
          <DialogDescription>
            Every published design is kept. Restoring one puts it back as unpublished changes, so
            nothing the office prints moves until you publish it.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="max-h-80">
          <ul className="divide-y">
            {versions.map((version) => (
              <li key={version.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {/* The number first: it is what a school says out loud. The
                        date stays, because it is what they recognise. */}
                    {typeof version.version_no === 'number' && (
                      <span className="mr-1.5 font-mono text-xs text-muted-foreground">
                        v{version.version_no}
                      </span>
                    )}
                    {formatDateTime(version.created_at)}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {version.page_size}
                    {version.note && ` · ${version.note}`}
                  </p>
                </div>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={() => restore(version.id)}
                  >
                    {pending ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <RotateCcw className="size-3.5" aria-hidden />
                    )}
                    Restore
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

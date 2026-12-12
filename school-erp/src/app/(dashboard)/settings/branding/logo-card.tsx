'use client';

import { Building2, ImageUp, Loader2, Trash2 } from '@/components/icon-set';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { updateSchoolLogo } from '@/features/school/actions';
import { toastResult } from '@/lib/forms';
import { createClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

/**
 * The crest, uploaded on the screen that is about the crest.
 *
 * It used to live only on `/settings/school-profile`, and this page carried a
 * line of small print pointing at it — which is the shape of a screen that was
 * named "Branding & theme" and could not change the brand. Somebody arriving to
 * put their logo on their ERP had to be told the logo was somewhere else.
 *
 * There is no second store and no second action: this is `updateSchoolLogo`
 * writing `schools.logo_url`, the same bucket, the same tenant-prefixed path.
 * Two doors onto one record, which is the same arrangement the Approvals hub
 * settled on, rather than a copy that can disagree.
 */
export function LogoCard({
  schoolId,
  schoolName,
  logoUrl,
  canEdit,
}: {
  schoolId: string;
  schoolName: string;
  logoUrl: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | null>(null);
  const [over, setOver] = useState(false);

  async function upload(file: File) {
    if (!ACCEPTED.includes(file.type)) {
      toast.error('Use a PNG, JPG, WebP or SVG.');
      return;
    }
    if (file.size > MAX_BYTES) {
      toast.error('The logo must be under 2 MB.');
      return;
    }

    setBusy('upload');
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'png';
      // Tenant-prefixed so one school's uploads stay out of another's way, and
      // timestamped because `upsert` alone does not defeat the CDN cache.
      const path = `${schoolId}/logo-${Date.now()}.${extension}`;

      const { error } = await supabase.storage
        .from('logos')
        .upload(path, file, { upsert: true, cacheControl: '3600' });

      if (error) {
        toast.error(error.message);
        return;
      }

      // The path, not `getPublicUrl()`: an address names this Supabase project
      // and breaks when the data moves to another one (`@/lib/storage/public`).
      toastResult(await updateSchoolLogo(path), 'Logo updated.');
      router.refresh();
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function remove() {
    setBusy('remove');
    try {
      toastResult(await updateSchoolLogo(null), 'Logo removed.');
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setOver(false);
    if (!canEdit || busy) return;
    const file = event.dataTransfer.files?.[0];
    if (file) void upload(file);
  }

  return (
    <div className="space-y-3">
      {/* The drop target IS the preview. A separate "drag here" strip under a
          picture asks the reader to aim at the smaller of two boxes that both
          look like the logo's home. */}
      <div
        onDragOver={(event) => {
          if (!canEdit) return;
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          'relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg border border-dashed bg-surface transition-colors',
          over && 'border-primary bg-primary-subtle',
          logoUrl && !over && 'border-solid border-border',
        )}
      >
        {logoUrl ? (
          <Image
            src={logoUrl}
            alt={`${schoolName} logo`}
            width={480}
            height={360}
            className="size-full object-contain p-5"
            unoptimized
          />
        ) : (
          <div className="space-y-1.5 px-4 text-center">
            <Building2 className="mx-auto size-10 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">No logo yet</p>
            <p className="text-xs text-muted-foreground">
              The sign-in page, every receipt and every mark sheet fall back to the school name.
            </p>
          </div>
        )}

        {busy === 'upload' && (
          <div className="absolute inset-0 flex items-center justify-center bg-background/70">
            <Loader2 className="size-6 animate-spin text-primary-strong" aria-hidden />
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        PNG, JPG, WebP or SVG · up to 2 MB. A square mark on a transparent ground survives being
        printed at 24px on a receipt; a wide wordmark does not.
      </p>

      {canEdit && (
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            id="brand-logo-upload"
            type="file"
            accept={ACCEPTED.join(',')}
            className="sr-only"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy !== null}
            onClick={() => inputRef.current?.click()}
          >
            <ImageUp className="size-4" aria-hidden />
            {logoUrl ? 'Replace' : 'Upload logo'}
          </Button>
          {logoUrl && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={() => void remove()}
              className="text-destructive hover:text-destructive"
            >
              {busy === 'remove' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Trash2 className="size-4" aria-hidden />
              )}
              Remove
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

'use client';

import { Camera, Loader2, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { setStudentPhoto } from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { createClient } from '@/lib/supabase/client';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const ACCEPTED = '.png,.jpg,.jpeg,.webp';

/**
 * The child's photograph.
 *
 * ── Why this is the fix for a bug and not a new feature ─────────────────────
 * `students.photo_url` was added in 0004 and is read by thirteen screens: the
 * identity card, the roll, the fee counter, the letters picker, the record
 * header, the sibling cards. Nothing in the application ever wrote it. Every
 * ID card this product has printed carries an empty box, and no amount of
 * clicking could fill it — staff had an upload, applicants had an upload, the
 * children did not.
 *
 * ── Why it sits on the header and not inside the record form ────────────────
 * A photograph is not a field on a tab. It is wanted from wherever you happen
 * to be looking at the child, and it saves on its own — a clerk who uploads a
 * photo and then abandons an unrelated edit to the parents' tab should not
 * lose the photo with it.
 */
export function StudentPhotoUpload({
  studentId,
  schoolId,
  name,
  photoUrl,
  canEdit,
}: {
  studentId: string;
  schoolId: string;
  name: string;
  photoUrl: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pending, startTransition] = useTransition();

  async function upload(file: File) {
    if (file.size > MAX_PHOTO_BYTES) {
      toast.error('Photographs must be under 5 MB.');
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
      // Epoch in the name rather than a fixed `photo.jpg`. It was written for
      // the CDN cache, when the bucket was public; it still earns its place
      // now that it is not, because a replaced photograph under the same path
      // would leave every signed link already in flight pointing at the new
      // face — and because the old file stays recoverable until it is swept.
      const path = `${schoolId}/${studentId}/photo-${Date.now()}.${extension}`;

      const { error } = await supabase.storage.from('student-docs').upload(path, file);
      if (error) {
        toast.error(error.message);
        return;
      }

      /* The PATH is what is stored, not a URL (0394). The bucket is private
         now, so a link has to be signed when a page or a card is built — and a
         signed link expires, which is exactly what must not be written into a
         column somebody reads next month. `signStored` does the signing at the
         point of use. */
      const done = toastResult(
        await setStudentPhoto({ student_id: studentId, photo_url: path }),
        'Photograph saved.',
      );
      if (done) router.refresh();
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  const working = busy || pending;

  return (
    <div className="flex items-center gap-3">
      <div className="relative">
        {photoUrl ? (
          <Dialog>
            <DialogTrigger
              type="button"
              aria-label={`View ${name}'s photograph`}
              className="cursor-zoom-in rounded-full"
            >
              <Avatar className="size-14">
                <AvatarImage src={photoUrl} alt="" />
                <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
              </Avatar>
            </DialogTrigger>
            <DialogContent className="w-auto max-w-[min(90vw,32rem)] p-2 sm:max-w-[min(90vw,32rem)]">
              <DialogTitle className="sr-only">{name}</DialogTitle>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photoUrl}
                alt={`${name}'s photograph`}
                className="max-h-[80dvh] w-full rounded-md object-contain"
              />
            </DialogContent>
          </Dialog>
        ) : (
          <Avatar className="size-14">
            <AvatarFallback>{name.slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
        )}

        {canEdit && (
          <>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload(file);
              }}
            />
            <button
              type="button"
              disabled={working}
              onClick={() => inputRef.current?.click()}
              aria-label={photoUrl ? `Change ${name}'s photograph` : `Add ${name}'s photograph`}
              className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full border border-border bg-background shadow-sm transition-colors hover:bg-accent disabled:opacity-60"
            >
              {working ? (
                <Loader2 className="size-3 animate-spin" aria-hidden />
              ) : (
                <Camera className="size-3" aria-hidden />
              )}
            </button>
          </>
        )}
      </div>

      <div>
        <p className="text-xs text-muted-foreground">Student name</p>
        <p className="text-lg font-semibold">{name}</p>
        {canEdit && photoUrl && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={working}
            className="-ml-2 h-6 px-2 text-xs text-muted-foreground"
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await setStudentPhoto({ student_id: studentId, photo_url: null }),
                  'Photograph removed.',
                );
                if (done) router.refresh();
              })
            }
          >
            <Trash2 className="size-3" aria-hidden />
            Remove photo
          </Button>
        )}
      </div>
    </div>
  );
}

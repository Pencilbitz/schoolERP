'use client';

import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { createLibraryReservation, findLibraryMemberByIdentifier } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

export function ReserveWidget({ bookId }: { bookId: string }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function reserve() {
    setError(null);
    startTransition(async () => {
      const member = await findLibraryMemberByIdentifier(identifier);
      if (!member.ok) {
        setError(member.error);
        return;
      }
      const result = await createLibraryReservation({ book_id: bookId, member_id: member.data.member_id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toastResult(result, `Reserved for ${member.data.display_name}.`);
      setIdentifier('');
      router.refresh();
    });
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <Label htmlFor="reserve-member">Reserve for a member</Label>
      <div className="flex gap-2">
        <Input
          id="reserve-member"
          value={identifier}
          onChange={(e) => setIdentifier(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && reserve()}
          placeholder="Admission / employee no."
        />
        <Button onClick={reserve} disabled={pending || !identifier.trim()}>
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Reserve
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

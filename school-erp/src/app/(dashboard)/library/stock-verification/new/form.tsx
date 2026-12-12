'use client';

import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { startLibraryStockVerification } from '@/features/library/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

interface LibraryOption {
  id: string;
  library_name: string;
}
interface LocationOption {
  id: string;
  library_id: string;
  name: string;
  code: string;
}

const WHOLE_LIBRARY = '__whole__';

export function StartSessionForm({
  libraries,
  locations,
}: {
  libraries: LibraryOption[];
  locations: LocationOption[];
}) {
  const router = useRouter();
  const [libraryId, setLibraryId] = useState(libraries[0]?.id ?? '');
  const [locationId, setLocationId] = useState(WHOLE_LIBRARY);
  const [notes, setNotes] = useState('');
  const [pending, startTransition] = useTransition();

  const locationOptions = useMemo(
    () => locations.filter((l) => l.library_id === libraryId),
    [locations, libraryId],
  );

  function submit() {
    startTransition(async () => {
      const result = await startLibraryStockVerification({
        library_id: libraryId,
        location_id: locationId === WHOLE_LIBRARY ? null : locationId,
        notes: notes || undefined,
      });
      toastResult(result, result.ok ? 'Session started.' : undefined);
      if (result.ok) router.push(`/library/stock-verification/${result.data.id}`);
    });
  }

  return (
    <Card className="mx-auto max-w-lg">
      <CardHeader>
        <CardTitle>Details</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label>Library</Label>
          <Select
            value={libraryId}
            onValueChange={(v) => {
              setLibraryId(v);
              setLocationId(WHOLE_LIBRARY);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue placeholder="Pick a library" />
            </SelectTrigger>
            <SelectContent>
              {libraries.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.library_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label>Scope</Label>
          <Select value={locationId} onValueChange={setLocationId} disabled={!libraryId}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={WHOLE_LIBRARY}>Whole library</SelectItem>
              {locationOptions.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.name} ({l.code}) and everything under it
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="sv-notes">Notes</Label>
          <Textarea
            id="sv-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            placeholder="Optional, for example annual check, or spot check after a complaint"
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => router.back()} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={pending || !libraryId}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Start scanning
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

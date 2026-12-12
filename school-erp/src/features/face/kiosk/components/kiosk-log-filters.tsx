'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { FilterX } from '@/components/icon-set';

import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/** Radix refuses an empty item value, so "no filter" has a name of its own. */
const EVERY = 'all';

/** Who, and which screen. The period and the result are links on the page itself. */
export function KioskLogFilters({
  people,
  kiosks,
}: {
  people: { id: string; name: string }[];
  kiosks: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value && value !== EVERY) next.set(key, value);
    else next.delete(key);
    next.delete('page');
    const query = next.toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const person = params.get('person') ?? '';
  const kiosk = params.get('kiosk') ?? '';
  const personName = people.find((p) => p.id === person)?.name;
  const kioskName = kiosks.find((k) => k.id === kiosk)?.name;
  const filtered = ['person', 'kiosk', 'result', 'range'].some((key) => params.get(key));

  return (
    <div className="flex flex-wrap items-center gap-2">
      {people.length > 0 && (
        <Select value={person || EVERY} onValueChange={(value) => set('person', value)}>
          <SelectTrigger size="sm" className="w-56" aria-label="Member of staff">
            {/* Passed in rather than read off the selected item: the items stay
                unmounted until the select opens, so the trigger would be blank. */}
            <SelectValue>{personName ?? 'Every member of staff'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERY}>Every member of staff</SelectItem>
            {people.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {kiosks.length > 1 && (
        <Select value={kiosk || EVERY} onValueChange={(value) => set('kiosk', value)}>
          <SelectTrigger size="sm" className="w-44" aria-label="Kiosk">
            <SelectValue>{kioskName ?? 'Every kiosk'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERY}>Every kiosk</SelectItem>
            {kiosks.map((k) => (
              <SelectItem key={k.id} value={k.id}>
                {k.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {filtered && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => router.push(pathname, { scroll: false })}
        >
          <FilterX className="size-4" aria-hidden />
          Clear
        </Button>
      )}
    </div>
  );
}

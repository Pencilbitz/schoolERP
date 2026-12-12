import Link from 'next/link';

import { cn } from '@/lib/utils';

/** Mark by hand / Upload a sheet — a URL, so each tab reads only its own data. */
export function RegisterTabs({
  active,
  date,
  kind,
}: {
  active: 'mark' | 'upload' | 'swaps';
  date: string;
  kind: string;
}) {
  const tabs = [
    { key: 'mark', label: 'Mark attendance' },
    { key: 'swaps', label: 'Bus & crew changes' },
    { key: 'upload', label: 'Bulk upload (Excel)' },
  ] as const;

  return (
    <div className="mt-4 mb-5 flex gap-1 border-b">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={`/transport/attendance?tab=${tab.key}&date=${date}&kind=${kind}`}
          className={cn(
            '-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors',
            active === tab.key
              ? 'border-primary text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}

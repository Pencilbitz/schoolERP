'use client';

import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';

export interface PortalCatalogueRow {
  id: string;
  title: string;
  authors: string;
  book_code: string | null;
  category_name: string | null;
  total_copies: number;
  available_copies: number;
}

/**
 * Catalogue search & availability for a family (brief §23). Read-only — no
 * reserve button here; a student places a hold through the library desk.
 */
export function PortalBookSearch({ books }: { books: PortalCatalogueRow[] }) {
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return books
      .filter((b) =>
        [b.title, b.authors, b.book_code, b.category_name]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 30);
  }, [books, query]);

  return (
    <div className="space-y-3">
      <Input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search by title, author or code…"
      />
      {query.trim() && (
        <ul className="divide-y rounded-lg border">
          {results.length === 0 ? (
            <li className="px-4 py-6 text-center text-sm text-muted-foreground">
              No titles match “{query}”.
            </li>
          ) : (
            results.map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{b.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {b.authors || 'Author not recorded'}
                    {b.category_name ? ` · ${b.category_name}` : ''}
                  </p>
                </div>
                <Badge variant={b.available_copies > 0 ? 'success' : 'outline'}>
                  {b.available_copies > 0
                    ? `${b.available_copies} of ${b.total_copies} available`
                    : 'All out'}
                </Badge>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

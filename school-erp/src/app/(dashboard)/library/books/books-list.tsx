'use client';

import { Plus } from '@/components/icons';
import type { ColumnDef } from '@tanstack/react-table';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DataTable } from '@/components/shared/data-table';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { LIBRARY_ACQUISITION_TYPES, LIBRARY_ACQUISITION_TYPE_LABELS } from '@/features/library/schema';
import type { LibraryBookCatalogueRow } from '@/types/database';

const ALL = '__all__';

interface Option {
  id: string;
  name: string;
}

export function BooksList({
  books,
  categories,
  bookTypes,
  languages,
  classNames,
  publishers,
  subjects,
  canEdit,
}: {
  books: LibraryBookCatalogueRow[];
  categories: Option[];
  bookTypes: Option[];
  languages: Option[];
  /** By name: a book outlives the year its class row was filed under. */
  classNames: string[];
  publishers: Option[];
  subjects: Option[];
  canEdit: boolean;
}) {
  const [category, setCategory] = useState(ALL);
  const [bookType, setBookType] = useState(ALL);
  const [language, setLanguage] = useState(ALL);
  const [klass, setKlass] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  const [publisher, setPublisher] = useState(ALL);
  const [subject, setSubject] = useState(ALL);
  const [acquisition, setAcquisition] = useState(ALL);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return books.filter((book) => {
      if (category !== ALL && book.category_id !== category) return false;
      if (bookType !== ALL && book.book_type_id !== bookType) return false;
      if (language !== ALL && book.primary_language_id !== language) return false;
      if (klass !== ALL && book.class_name !== klass) return false;
      if (status !== ALL && book.status !== status) return false;
      if (publisher !== ALL && book.publisher_id !== publisher) return false;
      if (subject !== ALL && !(book.subject_ids ?? []).includes(subject)) return false;
      if (acquisition !== ALL && book.acquisition_type !== acquisition) return false;
      if (q) {
        const haystack = [
          book.title,
          book.subtitle,
          book.authors,
          book.book_code,
          book.isbn_10,
          book.isbn_13,
          book.issn,
          book.subject_names,
          book.copy_codes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [books, category, bookType, language, klass, status, publisher, subject, acquisition, query]);

  const columns = useMemo<ColumnDef<LibraryBookCatalogueRow, unknown>[]>(
    () => [
      {
        accessorKey: 'title',
        header: 'Title',
        meta: 'Title',
        cell: ({ row }) => (
          <Link href={`/library/books/${row.original.id}`} className="min-w-0 block hover:underline">
            <p className="truncate font-medium">{row.original.title}</p>
            <p className="truncate text-xs text-muted-foreground">
              {row.original.authors || 'No author recorded'}
            </p>
          </Link>
        ),
      },
      {
        accessorKey: 'book_code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.book_code ?? '—'}</span>,
      },
      {
        accessorKey: 'category_name',
        header: 'Category',
        meta: 'Category',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.category_name ?? '—'}</span>
        ),
      },
      {
        accessorKey: 'book_type_name',
        header: 'Type',
        meta: 'Type',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{row.original.book_type_name ?? '—'}</span>
        ),
      },
      {
        id: 'copies',
        header: 'Copies',
        meta: 'Copies',
        cell: ({ row }) => (
          <span className="text-sm">
            {row.original.available_copies} / {row.original.total_copies} available
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            {row.original.digital_available && <Badge variant="info">Digital</Badge>}
            {row.original.reference_only && <Badge variant="warning">Reference only</Badge>}
            {row.original.status === 'inactive' && <Badge variant="outline">Inactive</Badge>}
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <DataTable
      columns={columns}
      data={filtered}
      getRowId={(row) => row.id}
      emptyTitle={books.length === 0 ? 'No books yet' : 'No books match these filters'}
      emptyDescription={
        books.length === 0
          ? 'Add the first title to this catalogue.'
          : 'Clear a filter to see more of the catalogue.'
      }
      emptyAction={
        books.length === 0 && canEdit ? (
          <Button asChild size="sm">
            <Link href="/library/books/new">
              <Plus className="size-4" aria-hidden />
              Add book
            </Link>
          </Button>
        ) : undefined
      }
      toolbar={() => (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, author, ISBN, accession, barcode…"
            className="h-8 w-64"
          />
          <FilterSelect label="Category" value={category} onChange={setCategory} options={categories} />
          <FilterSelect label="Book type" value={bookType} onChange={setBookType} options={bookTypes} />
          <FilterSelect label="Subject" value={subject} onChange={setSubject} options={subjects} />
          <FilterSelect label="Language" value={language} onChange={setLanguage} options={languages} />
          <FilterSelect
            label="Class"
            value={klass}
            onChange={setKlass}
            options={classNames.map((name) => ({ id: name, name }))}
          />
          <FilterSelect label="Publisher" value={publisher} onChange={setPublisher} options={publishers} />
          <FilterSelect
            label="Acquisition"
            value={acquisition}
            onChange={setAcquisition}
            options={LIBRARY_ACQUISITION_TYPES.map((t) => ({ id: t, name: LIBRARY_ACQUISITION_TYPE_LABELS[t] }))}
          />
          <FilterSelect
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { id: 'active', name: 'Active' },
              { id: 'inactive', name: 'Inactive' },
            ]}
          />
          {canEdit && (
            <Button asChild size="sm">
              <Link href="/library/books/new">
                <Plus className="size-4" aria-hidden />
                Add book
              </Link>
            </Button>
          )}
        </div>
      )}
    />
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger size="sm" className="w-40">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{label}: All</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>
            {option.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

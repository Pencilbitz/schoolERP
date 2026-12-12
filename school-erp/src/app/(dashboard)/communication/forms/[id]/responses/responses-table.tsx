'use client';

import { useMemo, useState } from 'react';

import { Download, FileSpreadsheet, Paperclip, Search } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/shared/states';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { ParentFormAnswerRow, ParentFormQuestionRow } from '@/types/database';
import { buildDownloadName } from '@/features/parent-forms/naming';
import { answerFromRow, isAnswerable } from '@/features/parent-forms/schema';

interface Row {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  status: 'submitted' | 'draft' | 'none';
  submittedAt: string | null;
  answers: Record<string, ParentFormAnswerRow>;
}

const STATUS: Record<Row['status'], { label: string; className: string }> = {
  submitted: { label: 'Replied', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' },
  draft: { label: 'Started', className: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
  none: { label: 'No reply', className: 'bg-muted text-muted-foreground' },
};

/**
 * The replies, wide.
 *
 * One row per child and one column per question — the same shape as the export,
 * on purpose. A screen that groups differently from the spreadsheet it produces
 * makes people check one against the other, which is the work this was supposed
 * to remove.
 */
export function ResponsesTable({
  formId,
  questions,
  rows,
  canExport,
  hasFiles,
}: {
  formId: string;
  questions: ParentFormQuestionRow[];
  rows: Row[];
  canExport: boolean;
  hasFiles: boolean;
}) {
  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<'all' | 'submitted' | 'none'>('all');

  const answerable = useMemo(() => questions.filter((q) => isAnswerable(q.kind)), [questions]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (only === 'submitted' && row.status !== 'submitted') return false;
      if (only === 'none' && row.status === 'submitted') return false;
      if (!q) return true;
      return (
        row.studentName.toLowerCase().includes(q) ||
        (row.admissionNo ?? '').toLowerCase().includes(q) ||
        (row.className ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, query, only]);

  /** How many files each child sent — drives the same naming rule as the ZIP. */
  const fileCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of rows) {
      let n = 0;
      for (const question of answerable) {
        if (question.kind !== 'file') continue;
        n += (row.answers[question.id]?.files ?? []).length;
      }
      counts.set(`${row.admissionNo ?? ''}|${row.studentName}`, n);
    }
    return counts;
  }, [rows, answerable]);

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="flex flex-col gap-3 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1 sm:max-w-72">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name, admission number or class"
                className="pl-8"
              />
            </div>
            <div className="flex gap-1">
              {(['all', 'submitted', 'none'] as const).map((key) => (
                <Button
                  key={key}
                  variant={only === key ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setOnly(key)}
                >
                  {key === 'all' ? 'Everyone' : key === 'submitted' ? 'Replied' : 'Outstanding'}
                </Button>
              ))}
            </div>
          </div>

          {canExport && (
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" asChild>
                <a href={`/api/parent-forms/${formId}/export`}>
                  <FileSpreadsheet className="mr-2 size-4" />
                  Excel
                </a>
              </Button>
              {hasFiles && (
                <Button asChild>
                  <a href={`/api/parent-forms/${formId}/files`}>
                    <Download className="mr-2 size-4" />
                    All files (ZIP)
                  </a>
                </Button>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {hasFiles && (
        <p className="text-xs text-muted-foreground">
          Every uploaded file is renamed after the child it belongs to — name, admission number and
          class — in both the single download and the ZIP. The file names shown below are exactly
          what you will find inside the archive.
        </p>
      )}

      {filtered.length === 0 ? (
        <EmptyState title="Nobody matches" description="Try a different search or filter." />
      ) : (
        <Card>
          <CardContent className="overflow-x-auto p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky left-0 bg-card">Student</TableHead>
                  <TableHead>Admission No</TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Replied on</TableHead>
                  {answerable.map((q) => (
                    <TableHead key={q.id} className="min-w-40">
                      {q.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((row) => {
                  const style = STATUS[row.status];
                  const disambiguate =
                    (fileCounts.get(`${row.admissionNo ?? ''}|${row.studentName}`) ?? 0) > 1;

                  return (
                    <TableRow key={row.studentId}>
                      <TableCell className="sticky left-0 bg-card font-medium">
                        {row.studentName}
                      </TableCell>
                      <TableCell className="tabular-nums">{row.admissionNo ?? '—'}</TableCell>
                      <TableCell>{row.className ?? '—'}</TableCell>
                      <TableCell>
                        <Badge className={cn('border-0', style.className)}>{style.label}</Badge>
                      </TableCell>
                      <TableCell>
                        {row.submittedAt ? formatDate(row.submittedAt) : '—'}
                      </TableCell>
                      {answerable.map((question) => (
                        <TableCell key={question.id} className="max-w-64 align-top">
                          <AnswerCell
                            question={question}
                            answer={row.answers[question.id]}
                            owner={{
                              studentName: row.studentName,
                              admissionNo: row.admissionNo,
                              className: row.className,
                            }}
                            disambiguate={disambiguate}
                          />
                        </TableCell>
                      ))}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function AnswerCell({
  question,
  answer,
  owner,
  disambiguate,
}: {
  question: ParentFormQuestionRow;
  answer: ParentFormAnswerRow | undefined;
  owner: { studentName: string; admissionNo: string | null; className: string | null };
  disambiguate: boolean;
}) {
  if (!answer) return <span className="text-muted-foreground">—</span>;

  if (question.kind === 'file') {
    const files = answer.files ?? [];
    if (files.length === 0) return <span className="text-muted-foreground">—</span>;
    return (
      <ul className="space-y-1">
        {files.map((file, i) => (
          <li key={file.path} className="flex items-start gap-1.5 text-xs">
            <Paperclip className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
            <a
              href={`/api/parent-forms/${question.form_id}/file?path=${encodeURIComponent(file.path)}`}
              className="break-all hover:underline"
            >
              {buildDownloadName({
                owner,
                questionLabel: question.label,
                originalName: file.name,
                index: i + 1,
                disambiguate,
              })}
            </a>
          </li>
        ))}
      </ul>
    );
  }

  /*
    Every remaining kind is read through the shared reader, not off the columns.

    ── Why ──────────────────────────────────────────────────────────────────
    `answerFromRow` is the write contract's reading end (see the header above
    it in `features/parent-forms/schema.ts`). The phone app writes EVERY answer
    into `answer_text` and names no other column, so a number, a rating, a date
    and a set of ticks filed from a phone sat in `answer_text` while this cell
    asked `answer_number`, `answer_date` and `answer_options` — and showed the
    office a dash. This was the third reading end of `parent_form_answers` and
    the last one still reading them raw: the spreadsheet (`workbook.ts`) and the
    portal's own filler already go through the function, so the SCREEN was the
    one surface still losing the answer.

    It is a plain module with no server imports, so a client component may call
    it. The `file` branch above is untouched — `files` is one column and there
    is nothing to repair.

    Anything that tallies answers per question ("how many said Yes") must count
    through the same function, for the same reason.
  */
  const value = answerFromRow(question, answer);

  if (question.kind === 'multi_choice') {
    const options = value.options ?? [];
    if (options.length === 0) return <span className="text-muted-foreground">—</span>;
    return (
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <Badge key={option} variant="outline" className="text-xs font-normal">
            {option}
          </Badge>
        ))}
      </div>
    );
  }

  if (question.kind === 'number' || question.kind === 'rating') {
    /* `value.text` is the escape hatch the reader keeps for "about five" — an
       unparseable figure stays visible rather than blanking the cell. */
    if (value.number !== null && value.number !== undefined) {
      return <span className="tabular-nums">{value.number}</span>;
    }
    return value.text ? (
      <span className="whitespace-pre-wrap">{value.text}</span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }

  if (question.kind === 'date') {
    if (value.date) return <span>{formatDate(value.date)}</span>;
    /* Stored text that is not a day at all — "after the holidays". Shown as
       written: the family answered, and a dash would say they had not. */
    return value.text ? (
      <span className="whitespace-pre-wrap">{value.text}</span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );
  }

  return value.text ? (
    <span className="whitespace-pre-wrap">{value.text}</span>
  ) : (
    <span className="text-muted-foreground">—</span>
  );
}

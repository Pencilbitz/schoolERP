'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  AlertTriangle,
  Ban,
  Flag,
  Loader2,
  Plus,
  ShieldAlert,
  Trash2,
} from '@/components/icons';
import { Figure, Tickable } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { notifyActionFailure } from '@/components/feedback/notice';
import { addKeywordFilter, deleteKeywordFilter, updateKeywordFilter } from '@/features/chat/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { wash } from '@/lib/hue';
import type { ChatKeywordFilterAction, ChatKeywordFilterRow } from '@/types/database';

const HUE = 265;

const ACTION_LABEL: Record<ChatKeywordFilterAction, string> = {
  flag: 'Flag for review',
  block: 'Refuse the message',
};

/**
 * `chat_keyword_hit` (0379), in the browser, for the try-it box only.
 *
 * A deliberate second implementation and not a round trip: the point of the box
 * is that a word is tested BEFORE it is saved, and a school that has to save
 * "hi" to discover it catches "this" has already had every message in the
 * building flagged for the afternoon.
 *
 * It is a preview, not the ruling. Postgres's `\m`/`\M` are locale-aware where
 * JavaScript's `\b` is ASCII — a word list in a non-Latin script may match
 * there and not here. The database is what actually decides.
 */
export function wouldHit(body: string, keyword: string, wholeWord: boolean): boolean {
  const word = keyword.trim();
  if (!body || !word) return false;
  if (!wholeWord) return body.toLowerCase().includes(word.toLowerCase());

  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const head = /^\w/.test(word) ? '\\b' : '';
  const tail = /\w$/.test(word) ? '\\b' : '';
  return new RegExp(`${head}${escaped}${tail}`, 'i').test(body);
}

/**
 * The word list.
 *
 * ── The two things this screen could not do ───────────────────────────────
 * It could add a word and delete one, and nothing else. Turning a flag into a
 * block meant deleting the entry and typing it again — which is destructive
 * framing for a one-field change, and drops the word entirely for as long as
 * the retype takes.
 *
 * And every word matched as a SUBSTRING. The one filter live in this database
 * is "HI", which flags "this", "children" and "everything" — a school would
 * have turned moderation on, watched the queue fill with ordinary sentences,
 * and concluded the feature was broken. `whole_word` (0379) is the fix, and the
 * box at the bottom is how somebody finds that out before they save rather than
 * after.
 */
export function WordList({
  filters,
  canEdit,
}: {
  filters: ChatKeywordFilterRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [keyword, setKeyword] = useState('');
  const [action, setAction] = useState<ChatKeywordFilterAction>('flag');
  const [wholeWord, setWholeWord] = useState(true);
  const [sample, setSample] = useState('');
  const [pending, startTransition] = useTransition();

  const blocking = filters.filter((row) => row.action === 'block').length;
  const loose = filters.filter((row) => !row.whole_word).length;

  /** Which of the saved words the sample sentence would trip, and how. */
  const hits = useMemo(
    () => (sample.trim() ? filters.filter((row) => wouldHit(sample, row.keyword, row.whole_word)) : []),
    [filters, sample],
  );

  /** Whether the word being typed would hit the sample — including before it is saved. */
  const draftHits = keyword.trim() && sample.trim() ? wouldHit(sample, keyword, wholeWord) : false;

  const duplicate = filters.some((row) => row.keyword.toLowerCase() === keyword.trim().toLowerCase());

  function add() {
    const word = keyword.trim();
    if (!word) return;
    startTransition(async () => {
      const result = await addKeywordFilter({ keyword: word, action, wholeWord });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      toast.success(`“${word}” added to the word list.`);
      setKeyword('');
      router.refresh();
    });
  }

  function change(row: ChatKeywordFilterRow, next: Partial<{ action: ChatKeywordFilterAction; wholeWord: boolean }>) {
    startTransition(async () => {
      const result = await updateKeywordFilter({
        id: row.id,
        action: next.action ?? row.action,
        wholeWord: next.wholeWord ?? row.whole_word,
      });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      router.refresh();
    });
  }

  function remove(row: ChatKeywordFilterRow) {
    startTransition(async () => {
      const result = await deleteKeywordFilter(row.id);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      toast.success(`“${row.keyword}” removed.`);
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
        <Figure
          icon={Flag}
          tone="info"
          value={filters.length - blocking}
          label="Words that flag"
          hint="The message goes through, and lands in the queue"
        />
        <Figure
          icon={Ban}
          tone={blocking > 0 ? 'destructive' : 'neutral'}
          value={blocking}
          label="Words that block"
          hint="The sender is refused as they press send"
        />
        <Figure
          icon={AlertTriangle}
          tone={loose > 0 ? 'warning' : 'success'}
          value={loose}
          label="Matching inside words"
          hint={loose > 0 ? '“hi” catches “this” — check these' : 'Every word must stand on its own'}
        />
      </div>

      <section className="surface-card overflow-hidden">
        <div className="space-y-3 border-b border-border px-4 py-4 sm:px-5" style={wash(HUE)}>
          <p className="text-sm text-muted-foreground">
            A <strong className="text-foreground">blocked</strong> word is refused before it sends and the sender
            is told which word did it. A <strong className="text-foreground">flagged</strong> word sends normally
            and the message lands in the review queue. Matching ignores capitals either way.
          </p>

          {canEdit && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="new-keyword">Word or phrase</Label>
                <Input
                  id="new-keyword"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      add();
                    }
                  }}
                  className="w-56"
                  maxLength={80}
                  placeholder="e.g. idiot"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="new-keyword-action">What it does</Label>
                <Select value={action} onValueChange={(value) => setAction(value as ChatKeywordFilterAction)}>
                  <SelectTrigger id="new-keyword-action" className="w-52">
                    {/* Label as children — a `SelectValue` left to resolve itself
                        paints blank on first render, app-wide. */}
                    <SelectValue>{ACTION_LABEL[action]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="flag">{ACTION_LABEL.flag}</SelectItem>
                    <SelectItem value="block">{ACTION_LABEL.block}</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label>Matching</Label>
                <Tickable
                  on={wholeWord}
                  onToggle={() => setWholeWord((previous) => !previous)}
                  className="h-9 w-auto rounded-md border border-input px-3"
                  title="Only match where the word stands on its own"
                >
                  <span className="text-sm">Whole word only</span>
                </Tickable>
              </div>

              <Button onClick={add} disabled={!keyword.trim() || duplicate || pending}>
                {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
                Add
              </Button>

              {duplicate && (
                <p className="w-full text-xs text-warning-foreground">
                  “{keyword.trim()}” is already on the list — change what it does in the table instead.
                </p>
              )}
            </div>
          )}
        </div>

        {filters.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={ShieldAlert}
              title="No words on the list"
              description="Nothing is being filtered. Add a word to flag it for review, or to refuse it outright."
              className="border-0 bg-transparent"
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Word</TableHead>
                  <TableHead className="w-56">What it does</TableHead>
                  <TableHead className="w-56">Matching</TableHead>
                  <TableHead className="w-32">Added</TableHead>
                  {canEdit && <TableHead className="w-16 text-right">Remove</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {filters.map((row) => {
                  const hit = sample.trim() ? wouldHit(sample, row.keyword, row.whole_word) : false;
                  return (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">
                        <span className="flex flex-wrap items-center gap-2">
                          {row.keyword}
                          {hit && <Badge variant="warning">Matches the sample</Badge>}
                        </span>
                      </TableCell>

                      <TableCell>
                        {canEdit ? (
                          <Select
                            value={row.action}
                            onValueChange={(value) => change(row, { action: value as ChatKeywordFilterAction })}
                          >
                            <SelectTrigger size="sm" className="w-52" aria-label={`What “${row.keyword}” does`}>
                              <SelectValue>{ACTION_LABEL[row.action]}</SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="flag">{ACTION_LABEL.flag}</SelectItem>
                              <SelectItem value="block">{ACTION_LABEL.block}</SelectItem>
                            </SelectContent>
                          </Select>
                        ) : (
                          <Badge variant={row.action === 'block' ? 'destructive' : 'info'}>
                            {ACTION_LABEL[row.action]}
                          </Badge>
                        )}
                      </TableCell>

                      <TableCell>
                        {canEdit ? (
                          <Tickable
                            on={row.whole_word}
                            onToggle={() => change(row, { wholeWord: !row.whole_word })}
                            disabled={pending}
                            title="Only match where the word stands on its own"
                          >
                            <span className="text-sm">
                              {row.whole_word ? 'Whole word only' : 'Anywhere inside a word'}
                            </span>
                          </Tickable>
                        ) : (
                          <span className="text-sm text-muted-foreground">
                            {row.whole_word ? 'Whole word only' : 'Anywhere inside a word'}
                          </span>
                        )}
                      </TableCell>

                      <TableCell className="text-sm whitespace-nowrap text-muted-foreground">
                        {formatDate(row.created_at)}
                      </TableCell>

                      {canEdit && (
                        <TableCell className="text-right">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="size-8 text-muted-foreground hover:bg-destructive-subtle hover:text-destructive"
                            disabled={pending}
                            title={`Remove “${row.keyword}”`}
                            aria-label={`Remove ${row.keyword}`}
                            onClick={() => remove(row)}
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        </TableCell>
                      )}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}

        <div className="space-y-2 border-t border-border px-4 py-4 sm:px-5">
          <Label htmlFor="keyword-sample" className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Try a sentence
          </Label>
          <Input
            id="keyword-sample"
            value={sample}
            onChange={(event) => setSample(event.target.value)}
            placeholder="Type a message the way a parent would, and see what this list does to it"
          />
          {sample.trim() && (
            <p className="text-sm">
              {hits.length === 0 && !draftHits ? (
                <span className="text-muted-foreground">Nothing on the list touches that sentence.</span>
              ) : (
                <span className="flex flex-wrap items-center gap-2">
                  {hits.some((row) => row.action === 'block') ? (
                    <Badge variant="destructive">This message would be refused</Badge>
                  ) : (
                    <Badge variant="warning">This message would be flagged</Badge>
                  )}
                  <span className="text-muted-foreground">
                    Caught by {hits.map((row) => `“${row.keyword}”`).join(', ') || '—'}
                    {draftHits && ` (and “${keyword.trim()}”, once you add it)`}
                  </span>
                </span>
              )}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

'use client';

import { Check, Loader2, Pencil, Plus, Search, Trash2, Users, X, Zap } from '@/components/icon-set';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ChatTemplate } from '@/features/chat/queries';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { cn } from '@/lib/utils';

export interface TemplateActions {
  listChatTemplates: () => Promise<ActionResult<ChatTemplate[]>>;
  saveChatTemplate: (input: unknown) => Promise<ActionResult<ChatTemplate[]>>;
  deleteChatTemplate: (id: string) => Promise<ActionResult<ChatTemplate[]>>;
  noteTemplateUsed: (id: string) => Promise<ActionResult<null>>;
}

interface Draft {
  id?: string;
  title: string;
  body: string;
  shortcut: string;
  isShared: boolean;
}

const EMPTY_DRAFT: Draft = { title: '', body: '', shortcut: '', isShared: false };

/**
 * The saved replies, and the whole of managing them.
 *
 * Deliberately not split between a picker here and an editor somewhere in
 * Settings: the moment you want a template is the moment you have just typed
 * the sentence for the third time, and a control that says "go to Settings" at
 * that moment is a control nobody uses. Creating, editing and deleting all
 * happen in this panel — the Settings tab renders the same component for people
 * who arrived the other way round.
 *
 * A SHARED template is the school speaking rather than one person, so the
 * switch is here but the permission is RLS's (`communication_chat` edit). A
 * refusal comes back as the action's own sentence rather than being predicted
 * in the UI, because a school can grant that to a role at any time and a button
 * hidden on stale session data is worse than one that explains itself.
 */
export function TemplatePicker({
  actions,
  onInsert,
  initialTemplates,
  /** Settings renders the list open and never inserts; the composer opens it as a popover. */
  variant = 'composer',
}: {
  actions: TemplateActions;
  onInsert?: (body: string) => void;
  initialTemplates?: ChatTemplate[];
  variant?: 'composer' | 'settings';
}) {
  const [templates, setTemplates] = useState<ChatTemplate[]>(initialTemplates ?? []);
  const [loaded, setLoaded] = useState(Boolean(initialTemplates));
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<ChatTemplate | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (loaded) return;
    let cancelled = false;
    void actions.listChatTemplates().then((result) => {
      if (cancelled) return;
      if (result.ok) setTemplates(result.data);
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [actions, loaded]);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return templates;
    return templates.filter(
      (t) =>
        t.title.toLowerCase().includes(term) ||
        t.body.toLowerCase().includes(term) ||
        (t.shortcut ?? '').includes(term),
    );
  }, [templates, query]);

  function save() {
    if (!draft) return;
    startTransition(async () => {
      const result = await actions.saveChatTemplate({
        id: draft.id,
        title: draft.title,
        body: draft.body,
        shortcut: draft.shortcut || undefined,
        isShared: draft.isShared,
      });
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setTemplates(result.data);
      setDraft(null);
      toast.success(draft.id ? 'Template updated' : 'Template saved');
    });
  }

  function remove(template: ChatTemplate) {
    startTransition(async () => {
      const result = await actions.deleteChatTemplate(template.id);
      if (!result.ok) {
        notifyActionFailure(result);
        return;
      }
      setTemplates(result.data);
      setDeleting(null);
    });
  }

  function use(template: ChatTemplate) {
    onInsert?.(template.body);
    // Fire and forget — a counter that failed to move is not worth telling
    // anybody about, and the sentence is already in the composer.
    void actions.noteTemplateUsed(template.id);
    setTemplates((previous) =>
      previous.map((t) => (t.id === template.id ? { ...t, usageCount: t.usageCount + 1 } : t)),
    );
  }

  if (draft) {
    return (
      <div className={cn('flex flex-col gap-3 p-3', variant === 'composer' && 'w-88')}>
        <div className="flex items-center justify-between">
          <p className="text-xs font-extrabold">{draft.id ? 'Edit template' : 'New template'}</p>
          <button
            type="button"
            onClick={() => setDraft(null)}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Cancel"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </div>

        <div className="space-y-1">
          <Label htmlFor="template-title" className="text-[11px]">
            Name
          </Label>
          <Input
            id="template-title"
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
            placeholder="Fee reminder"
            className="h-8 text-xs"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="template-body" className="text-[11px]">
            Message
          </Label>
          <Textarea
            id="template-body"
            value={draft.body}
            onChange={(event) => setDraft({ ...draft, body: event.target.value })}
            rows={4}
            placeholder="Good morning — this is a reminder that…"
            className="resize-none text-xs"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="template-shortcut" className="text-[11px]">
            Shortcut <span className="font-normal text-muted-foreground">— type /name in the composer</span>
          </Label>
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-muted-foreground">/</span>
            <Input
              id="template-shortcut"
              value={draft.shortcut}
              onChange={(event) => setDraft({ ...draft, shortcut: event.target.value })}
              placeholder="fees"
              className="h-8 text-xs"
            />
          </div>
        </div>

        {/* The switch and its text are paired by id, not nested. Radix renders
            the Switch as a <button>, and a <label> around one forwards every
            activation back into it until the tab stops answering — see
            `Tickable` in components/shared/board-atoms. */}
        <div className="flex items-center gap-2 rounded-xl border border-border/80 px-2.5 py-2">
          <Switch
            id="template-shared"
            checked={draft.isShared}
            onCheckedChange={(checked) => setDraft({ ...draft, isShared: checked })}
          />
          <label htmlFor="template-shared" className="cursor-pointer text-[11px] leading-tight">
            <span className="font-bold">Share with the school</span>
            <span className="block text-muted-foreground">
              Everyone can use it. Only a chat administrator can change it.
            </span>
          </label>
        </div>

        <Button size="sm" onClick={save} disabled={pending || !draft.title.trim() || !draft.body.trim()}>
          {pending ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
          Save template
        </Button>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col', variant === 'composer' && 'max-h-96 w-88')}>
      <div className="flex items-center gap-2 border-b border-border/80 p-2">
        <div className="relative flex-1">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search saved replies…"
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Button size="sm" variant="outline" onClick={() => setDraft(EMPTY_DRAFT)}>
          <Plus className="size-3.5" aria-hidden />
          New
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto p-1.5">
        {!loaded ? (
          <p className="px-2 py-8 text-center text-[11px] text-muted-foreground">Loading…</p>
        ) : visible.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <Zap className="mx-auto mb-2 size-5 text-muted-foreground" aria-hidden />
            <p className="text-[11px] font-bold">
              {templates.length === 0 ? 'No saved replies yet' : 'Nothing matches'}
            </p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {templates.length === 0
                ? 'Save the sentences you write every week, and give each one a /shortcut.'
                : 'Try a different word.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {visible.map((template) => (
              <li key={template.id} className="group/template rounded-xl px-2 py-1.5 hover:bg-accent/50">
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => use(template)}
                    disabled={!onInsert}
                    className="min-w-0 flex-1 text-left disabled:cursor-default"
                  >
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-bold">{template.title}</span>
                      {template.shortcut && (
                        <span className="shrink-0 rounded bg-muted px-1 py-px font-mono text-[9px] text-muted-foreground">
                          /{template.shortcut}
                        </span>
                      )}
                      {template.isShared && (
                        <Users className="size-3 shrink-0 text-muted-foreground" aria-label="Shared with the school" />
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">{template.body}</span>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/template:opacity-100">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          id: template.id,
                          title: template.title,
                          body: template.body,
                          shortcut: template.shortcut ?? '',
                          isShared: template.isShared,
                        })
                      }
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                      aria-label={`Edit ${template.title}`}
                    >
                      <Pencil className="size-3" aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleting(template)}
                      className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-destructive"
                      aria-label={`Delete ${template.title}`}
                    >
                      <Trash2 className="size-3" aria-hidden />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.title ?? ''}”?`}
        description={
          deleting?.isShared
            ? 'This is shared with the whole school — everyone loses it.'
            : 'This only removes the saved reply. Messages already sent are untouched.'
        }
        confirmLabel="Delete"
        destructive
        onConfirm={() => {
          if (deleting) remove(deleting);
        }}
      />
    </div>
  );
}

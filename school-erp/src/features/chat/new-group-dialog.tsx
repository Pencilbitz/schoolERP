'use client';

import { Loader2, Plus, X } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import type { ActionResult } from '@/lib/actions/types';
import type { ChatClassFilterOption, ChatContact, GroupInfo, SearchContactsFn } from '@/features/chat/queries';
import { ContactPicker, familyLine } from '@/features/chat/contact-picker';

export interface NewGroupDialogActions {
  createGroupConversation: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  searchContacts: SearchContactsFn;
}

export function NewGroupDialog({
  open,
  onOpenChange,
  actions,
  onCreated,
  classFilters,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: NewGroupDialogActions;
  onCreated: (id: string, group: GroupInfo) => void;
  /** The year's classes, for the picker's Parents filters. */
  classFilters?: ChatClassFilterOption[];
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [members, setMembers] = useState<ChatContact[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  function reset() {
    setName('');
    setDescription('');
    setMembers([]);
  }

  async function handleCreate() {
    if (!name.trim()) {
      toast.error('Give the group a name');
      return;
    }
    if (members.length === 0) {
      toast.error('Add at least one other member');
      return;
    }
    setCreating(true);
    const result = await actions.createGroupConversation({
      name: name.trim(),
      description: description.trim() || undefined,
      memberIds: members.map((m) => m.id),
    });
    setCreating(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    const createdName = name.trim();
    const createdDescription = description.trim();
    reset();
    onOpenChange(false);
    onCreated(result.data.id, {
      name: createdName,
      description: createdDescription || null,
      iconUrl: null,
      groupKind: 'custom',
      memberCount: members.length + 1,
      sendPolicy: 'everyone',
      addPolicy: 'admins_only',
      editPolicy: 'admins_only',
      isBroadcast: false,
    });
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          onOpenChange(next);
          if (!next) reset();
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New group</DialogTitle>
            <DialogDescription>Give it a name and add who&apos;s in it.</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-group-name">Name</Label>
              <Input
                id="new-group-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Sports Day Committee"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-group-description">Description (optional)</Label>
              <Textarea
                id="new-group-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={2}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Members</Label>
                <Button type="button" size="sm" variant="outline" onClick={() => setPickerOpen(true)}>
                  <Plus className="size-3.5" aria-hidden />
                  Add
                </Button>
              </div>
              {members.length === 0 ? (
                <p className="text-xs text-muted-foreground">No members added yet.</p>
              ) : (
                <ul className="space-y-1">
                  {members.map((person) => (
                    <li
                      key={person.id}
                      className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm"
                    >
                      <Avatar size="sm">
                        <AvatarFallback>{person.fullName.slice(0, 1).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{person.fullName}</span>
                        {person.family && (
                          <span className="block truncate text-[11px] text-muted-foreground">
                            {person.family.relation === 'guardian'
                              ? 'Guardian'
                              : person.family.relation === 'father'
                                ? 'Father'
                                : 'Mother'}{' '}
                            of {familyLine(person.family)}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() => setMembers((previous) => previous.filter((p) => p.id !== person.id))}
                        className="shrink-0 text-muted-foreground hover:text-foreground"
                        aria-label={`Remove ${person.fullName}`}
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={creating}>
              Cancel
            </Button>
            <Button type="button" onClick={handleCreate} disabled={creating}>
              {creating && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
              Create group
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Multi-select: a five-person group used to mean five round trips through this dialog. */}
      <ContactPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchContacts={actions.searchContacts}
        multiple
        onPickMany={(people) =>
          setMembers((previous) => [
            ...previous,
            ...people.filter((person) => !previous.some((p) => p.id === person.id)),
          ])
        }
        title="Add members"
        description="Tick everyone who should be in this group. To add a whole class's parents, open Parents, pick the class and Select all."
        excludeIds={members.map((m) => m.id)}
        classFilters={classFilters}
      />
    </>
  );
}

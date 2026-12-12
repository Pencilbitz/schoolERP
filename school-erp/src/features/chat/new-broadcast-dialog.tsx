'use client';

import { Loader2, Plus, X } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import type { ChatPerson, GroupInfo, SearchContactsFn } from '@/features/chat/queries';
import type { ScopeOption } from '@/features/chat/moderation-queries';
import { ContactPicker } from '@/features/chat/contact-picker';

export interface NewBroadcastDialogActions {
  createBroadcast: (input: unknown) => Promise<ActionResult<{ id: string }>>;
  resolveBroadcastRecipients: (sectionIds: string[], departmentIds: string[]) => Promise<ActionResult<ChatPerson[]>>;
  searchContacts: SearchContactsFn;
}

export function NewBroadcastDialog({
  open,
  onOpenChange,
  sections,
  departments,
  actions,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fetched server-side up front — these are plain query functions, not Server Actions a client component can call directly. */
  sections: ScopeOption[];
  departments: ScopeOption[];
  actions: NewBroadcastDialogActions;
  onCreated: (id: string, group: GroupInfo) => void;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedSectionIds, setSelectedSectionIds] = useState<string[]>([]);
  const [selectedDepartmentIds, setSelectedDepartmentIds] = useState<string[]>([]);
  const [recipients, setRecipients] = useState<ChatPerson[]>([]);
  const [resolving, setResolving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [creating, setCreating] = useState(false);

  function reset() {
    setName('');
    setDescription('');
    setSelectedSectionIds([]);
    setSelectedDepartmentIds([]);
    setRecipients([]);
  }

  function toggleSection(id: string, checked: boolean) {
    setSelectedSectionIds((previous) => (checked ? [...previous, id] : previous.filter((x) => x !== id)));
  }

  function toggleDepartment(id: string, checked: boolean) {
    setSelectedDepartmentIds((previous) => (checked ? [...previous, id] : previous.filter((x) => x !== id)));
  }

  async function resolveScope() {
    if (selectedSectionIds.length === 0 && selectedDepartmentIds.length === 0) return;
    setResolving(true);
    const result = await actions.resolveBroadcastRecipients(selectedSectionIds, selectedDepartmentIds);
    setResolving(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    setRecipients((previous) => {
      const existingIds = new Set(previous.map((p) => p.id));
      return [...previous, ...result.data.filter((p) => !existingIds.has(p.id))];
    });
  }

  async function handleCreate() {
    if (!name.trim()) {
      toast.error('Give the broadcast a name');
      return;
    }
    if (recipients.length === 0) {
      toast.error('Add at least one recipient');
      return;
    }
    setCreating(true);
    const result = await actions.createBroadcast({
      name: name.trim(),
      description: description.trim() || undefined,
      memberIds: recipients.map((r) => r.id),
    });
    setCreating(false);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    const createdName = name.trim();
    const createdDescription = description.trim();
    const recipientCount = recipients.length;
    reset();
    onOpenChange(false);
    onCreated(result.data.id, {
      name: createdName,
      description: createdDescription || null,
      iconUrl: null,
      groupKind: 'custom',
      memberCount: recipientCount + 1,
      sendPolicy: 'admins_only',
      addPolicy: 'admins_only',
      editPolicy: 'admins_only',
      isBroadcast: true,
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
            <DialogTitle>New broadcast</DialogTitle>
            <DialogDescription>A one-way announcement, so only you and other admins can post into it.</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="new-broadcast-name">Name</Label>
              <Input
                id="new-broadcast-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Class 5 Parents — Announcements"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-broadcast-description">Description (optional)</Label>
              <Textarea
                id="new-broadcast-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={2}
              />
            </div>

            {sections.length > 0 && (
              <div className="space-y-1.5">
                <Label>Classes</Label>
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                  {/* Paired by id rather than wrapped: Radix renders the
                      Checkbox as a <button>, and a <label> around one forwards
                      each activation back into it until the tab stops
                      answering. See `Tickable` in board-atoms. */}
                  {sections.map((s) => (
                    <div key={s.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`broadcast-section-${s.id}`}
                        checked={selectedSectionIds.includes(s.id)}
                        onCheckedChange={(checked) => toggleSection(s.id, checked === true)}
                      />
                      <label htmlFor={`broadcast-section-${s.id}`} className="cursor-pointer">
                        {s.label}
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {departments.length > 0 && (
              <div className="space-y-1.5">
                <Label>Departments</Label>
                <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                  {departments.map((d) => (
                    <div key={d.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        id={`broadcast-department-${d.id}`}
                        checked={selectedDepartmentIds.includes(d.id)}
                        onCheckedChange={(checked) => toggleDepartment(d.id, checked === true)}
                      />
                      <label htmlFor={`broadcast-department-${d.id}`} className="cursor-pointer">
                        {d.label}
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(selectedSectionIds.length > 0 || selectedDepartmentIds.length > 0) && (
              <Button type="button" size="sm" variant="outline" onClick={resolveScope} disabled={resolving}>
                {resolving && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                Add matching people
              </Button>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>Recipients {recipients.length > 0 && `(${recipients.length})`}</Label>
                <Button type="button" size="sm" variant="outline" onClick={() => setPickerOpen(true)}>
                  <Plus className="size-3.5" aria-hidden />
                  Add individually
                </Button>
              </div>
              {recipients.length === 0 ? (
                <p className="text-xs text-muted-foreground">No recipients yet.</p>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-y-auto">
                  {recipients.map((person) => (
                    <li
                      key={person.id}
                      className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-sm"
                    >
                      <Avatar size="sm">
                        <AvatarFallback>{person.fullName.slice(0, 1).toUpperCase()}</AvatarFallback>
                      </Avatar>
                      <span className="min-w-0 flex-1 truncate">{person.fullName}</span>
                      <button
                        type="button"
                        onClick={() => setRecipients((previous) => previous.filter((p) => p.id !== person.id))}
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
              Create broadcast
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ContactPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchContacts={actions.searchContacts}
        multiple
        onPickMany={(people) =>
          setRecipients((previous) => [
            ...previous,
            ...people.filter((person) => !previous.some((p) => p.id === person.id)),
          ])
        }
        title="Add recipients"
        description="Tick everyone this broadcast should reach."
        excludeIds={recipients.map((r) => r.id)}
      />
    </>
  );
}

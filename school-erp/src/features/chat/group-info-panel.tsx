'use client';

import {
  Loader2,
  Megaphone,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plus,
  Shield,
  ShieldOff,
  UserMinus,
  UserPlus,
  Users,
} from '@/components/icon-set';
import type { AppIcon } from '@/components/icon-set';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { notifyActionFailure } from '@/components/feedback/notice';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import type { ChatContact, GroupInfo, GroupMember, SearchContactsFn } from '@/features/chat/queries';
import { ContactPicker } from '@/features/chat/contact-picker';

/** One switch on the group-permissions card. Always phrased "only admins can …", so ON is the restrictive setting. */
function PermissionRow({
  icon: Icon,
  title,
  hint,
  checked,
  onCheckedChange,
}: {
  icon: AppIcon;
  title: string;
  hint: string;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold">{title}</p>
        <p className="text-[11px] text-muted-foreground">{hint}</p>
      </div>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}

export interface GroupInfoActions {
  getGroupMembers: (conversationId: string) => Promise<ActionResult<GroupMember[]>>;
  addGroupMember: (conversationId: string, profileId: string) => Promise<ActionResult<null>>;
  removeGroupMember: (conversationId: string, profileId: string) => Promise<ActionResult<null>>;
  setGroupAdmin: (conversationId: string, profileId: string, isAdmin: boolean) => Promise<ActionResult<null>>;
  updateGroupConversation: (
    conversationId: string,
    patch: {
      name?: string;
      description?: string;
      sendPolicy?: 'everyone' | 'admins_only';
      addPolicy?: 'everyone' | 'admins_only';
      editPolicy?: 'everyone' | 'admins_only';
    },
  ) => Promise<ActionResult<null>>;
  searchContacts: SearchContactsFn;
}

/**
 * Membership/admin controls only apply to `group_kind: 'custom'` — a Class or
 * Department group's roster is derived from the ERP (see the sync trigger),
 * so this renders a read-only roster for those instead of controls that
 * would just be refused server-side.
 */
export function GroupInfoPanel({
  open,
  onOpenChange,
  conversationId,
  group,
  currentProfileId,
  actions,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversationId: string;
  group: GroupInfo;
  currentProfileId: string;
  actions: GroupInfoActions;
}) {
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [loading, startLoad] = useTransition();
  /**
   * Which conversation's roster we actually hold. `isAdmin` is derived from
   * the roster, so before it lands every admin-only control is absent and the
   * panel renders exactly as it would for a non-admin — an editing form that
   * flashes to a read-only card once the fetch resolves. Nothing
   * admin-dependent is decided until `loaded` is true. Kept as an id rather
   * than a boolean so switching group invalidates it by derivation, with no
   * reset to run.
   */
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const loaded = loadedFor === conversationId;
  const [pickerOpen, setPickerOpen] = useState(false);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const [savingDetails, setSavingDetails] = useState(false);
  // The three permission switches, held locally so a toggle moves immediately
  // — `group` is a prop off the conversation list and only catches up on the
  // next refetch, which would otherwise snap the switch back under the finger.
  const [policies, setPolicies] = useState({
    send: group.sendPolicy,
    add: group.addPolicy,
    edit: group.editPolicy,
  });

  const isCustom = group.groupKind === 'custom';
  const me = members.find((m) => m.id === currentProfileId);
  const isAdmin = me?.memberRole === 'admin';
  // Who may press Add: an admin always, anyone in the group when it is open.
  const canAddMembers = isCustom && (isAdmin || policies.add === 'everyone');
  const canEditDetails = isCustom && (isAdmin || policies.edit === 'everyone');
  const adminCount = members.filter((m) => m.memberRole === 'admin').length;

  function load() {
    startLoad(async () => {
      const result = await actions.getGroupMembers(conversationId);
      if (result.ok) {
        setMembers(result.data);
        setLoadedFor(conversationId);
      }
      setName(group.name);
      setDescription(group.description ?? '');
      setPolicies({ send: group.sendPolicy, add: group.addPolicy, edit: group.editPolicy });
    });
  }

  useEffect(() => {
    if (open) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, conversationId]);

  async function saveDetails() {
    setSavingDetails(true);
    const result = await actions.updateGroupConversation(conversationId, {
      name: name.trim() || group.name,
      description: description.trim(),
    });
    setSavingDetails(false);
    if (!result.ok) notifyActionFailure(result);
    else toast.success('Group updated.');
  }

  /**
   * One switch handler for all three permissions. Each switch reads "only
   * admins can …", so ON means `admins_only`. A refusal puts the switch back
   * where it was rather than leaving the UI claiming something the server did
   * not do.
   */
  async function togglePolicy(key: 'send' | 'add' | 'edit', adminsOnly: boolean) {
    const previous = policies[key];
    const next = adminsOnly ? 'admins_only' : 'everyone';
    setPolicies((current) => ({ ...current, [key]: next }));
    const field = key === 'send' ? 'sendPolicy' : key === 'add' ? 'addPolicy' : 'editPolicy';
    const result = await actions.updateGroupConversation(conversationId, { [field]: next });
    if (!result.ok) {
      setPolicies((current) => ({ ...current, [key]: previous }));
      notifyActionFailure(result);
    }
  }

  async function toggleAdmin(member: GroupMember) {
    const result = await actions.setGroupAdmin(conversationId, member.id, member.memberRole !== 'admin');
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    load();
  }

  async function removeMember(member: GroupMember) {
    const result = await actions.removeGroupMember(conversationId, member.id);
    if (!result.ok) {
      notifyActionFailure(result);
      return;
    }
    load();
  }

  async function addMembers(contacts: ChatContact[]) {
    setPickerOpen(false);
    // Sequential rather than Promise.all: `add_group_member` is one RPC per
    // person and a partial failure has to name the person it refused.
    const refused: string[] = [];
    for (const contact of contacts) {
      const result = await actions.addGroupMember(conversationId, contact.id);
      if (!result.ok) refused.push(`${contact.fullName}: ${result.error}`);
    }
    if (refused.length > 0) toast.error(refused.join('; '));
    else if (contacts.length > 0) {
      toast.success(contacts.length === 1 ? `${contacts[0].fullName} added` : `${contacts.length} members added`);
    }
    load();
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto text-xs sm:max-w-lg">
          <DialogHeader icon={group.isBroadcast ? Megaphone : Users}>
            <DialogTitle>Group info</DialogTitle>
            <DialogDescription>
              {group.isBroadcast
                ? 'Broadcast list — a one-way announcement channel.'
                : isCustom
                  ? 'Manage this group, who may post and who may bring people in.'
                  : 'Membership follows the school record automatically.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {!loaded ? (
              <div className="space-y-2 rounded-none border border-border/80 bg-card p-4 shadow-xs" aria-hidden>
                <div className="h-4 w-40 animate-pulse rounded bg-muted" />
                <div className="h-3 w-56 animate-pulse rounded bg-muted" />
              </div>
            ) : canEditDetails ? (
              <div className="space-y-3 rounded-none border border-border/80 bg-card p-4 shadow-xs">
                <div className="space-y-1.5">
                  <Label htmlFor="group-name" className="text-[11px] font-semibold">Name</Label>
                  <Input
                    id="group-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    className="h-10 rounded-xl border-border/80 text-xs focus-visible:border-emerald-500 focus-visible:ring-1"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="group-description" className="text-[11px] font-semibold">Description</Label>
                  <Textarea
                    id="group-description"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={2}
                    className="resize-none rounded-xl border-border/80 text-xs focus-visible:border-emerald-500 focus-visible:ring-1"
                  />
                </div>
                <Button size="sm" className="rounded-xl" onClick={saveDetails} disabled={savingDetails}>
                  {savingDetails && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  Save
                </Button>
              </div>
            ) : (
              <div className="rounded-none border border-border/80 bg-card p-4 shadow-xs">
                <p className="text-sm font-extrabold">{group.name}</p>
                {group.description && <p className="mt-0.5 text-[11px] text-muted-foreground">{group.description}</p>}
                {isCustom && (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Only admins can edit this group&apos;s name and description.
                  </p>
                )}
              </div>
            )}

            {!isCustom && (
              <div className="flex items-start gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900 dark:bg-emerald-950/30">
                <Users className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
                <p className="text-[11px] text-emerald-900 dark:text-emerald-200">
                  {group.groupKind === 'class'
                    ? 'This is a class group: the parents of every active student, the class teacher and the subject teachers. It follows the school record by itself — mark a student inactive and their parents leave, mark them active and they return, change a teacher and the group changes with them. Teachers post; parents read.'
                    : group.groupKind === 'transport'
                    ? 'This is a transport group: the parents of every student riding this bus route, the staff who ride it, and its driver and attendant. It follows the transport record by itself — put a child on the bus and their parents join, end the ride or move them to another route and they leave, change the crew and the group changes with it. The crew posts; parents read.'
                    : 'This is a department group. Its members are kept in step with the school record automatically, so people cannot be added or removed here — change the department instead.'}
                </p>
              </div>
            )}

            {isCustom && group.isBroadcast && (
              <div className="flex items-start gap-3 rounded-2xl border border-border/80 bg-muted/50 p-4">
                <Megaphone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <p className="text-[11px] text-muted-foreground">
                  Broadcast list — always admin-managed. Only admins can post, add recipients or rename it, and that
                  can&apos;t be changed.
                </p>
              </div>
            )}

            {loaded && isCustom && isAdmin && !group.isBroadcast && (
              <div className="rounded-none border border-border/80 bg-card shadow-xs">
                <div className="flex items-center gap-2.5 border-b border-border/80 px-4 py-3">
                  <span className="flex size-9 items-center justify-center rounded-xl bg-purple-100 text-purple-600 dark:bg-purple-950/60">
                    <Shield className="size-4" aria-hidden />
                  </span>
                  <div>
                    <p className="text-xs font-extrabold">Group permissions</p>
                    <p className="text-[11px] text-muted-foreground">Who is allowed to do what in here.</p>
                  </div>
                </div>
                <div className="divide-y divide-border/70">
                  <PermissionRow
                    icon={MessageSquare}
                    title="Only admins can send messages"
                    hint="Turn on for an announcement-only group."
                    checked={policies.send === 'admins_only'}
                    onCheckedChange={(next) => togglePolicy('send', next)}
                  />
                  <PermissionRow
                    icon={UserPlus}
                    title="Only admins can add members"
                    hint="Turn off to let any member bring someone in."
                    checked={policies.add === 'admins_only'}
                    onCheckedChange={(next) => togglePolicy('add', next)}
                  />
                  <PermissionRow
                    icon={Pencil}
                    title="Only admins can edit group info"
                    hint="Covers the group's name and description."
                    checked={policies.edit === 'admins_only'}
                    onCheckedChange={(next) => togglePolicy('edit', next)}
                  />
                </div>
              </div>
            )}

            <div className="rounded-none border border-border/80 bg-card shadow-xs">
              <div className="flex items-center justify-between gap-2 border-b border-border/80 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex size-9 items-center justify-center rounded-xl bg-blue-100 text-blue-600 dark:bg-blue-950/60">
                    <Users className="size-4" aria-hidden />
                  </span>
                  <div>
                    <p className="text-xs font-extrabold">
                      {members.length} {members.length === 1 ? 'member' : 'members'}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {adminCount} {adminCount === 1 ? 'admin' : 'admins'}
                    </p>
                  </div>
                </div>
                {canAddMembers && (
                  <Button size="sm" className="rounded-xl" onClick={() => setPickerOpen(true)}>
                    <Plus className="size-3.5" aria-hidden />
                    Add member
                  </Button>
                )}
              </div>

              {loading ? (
                <div className="flex justify-center py-8">
                  <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />
                </div>
              ) : (
                <ul className="divide-y divide-border/70">
                  {members.map((member) => (
                    <li key={member.id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted text-xs font-extrabold">
                        {member.fullName.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-bold">
                          {member.fullName}
                          {member.id === currentProfileId && (
                            <span className="ml-1 font-semibold text-muted-foreground">(you)</span>
                          )}
                        </p>
                        <p className="truncate text-[11px] text-muted-foreground capitalize">{member.role}</p>
                      </div>
                      {member.memberRole === 'admin' && (
                        <Badge
                          variant="outline"
                          className="shrink-0 gap-1 rounded-full border-emerald-300 bg-emerald-50 text-[10px] font-bold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                        >
                          <Shield className="size-2.5" aria-hidden />
                          Admin
                        </Badge>
                      )}
                      {isCustom && isAdmin && member.id !== currentProfileId && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-8 shrink-0 rounded-lg"
                              aria-label={`Manage ${member.fullName}`}
                            >
                              <MoreVertical className="size-3.5" aria-hidden />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onSelect={() => toggleAdmin(member)}>
                              {member.memberRole === 'admin' ? (
                                <ShieldOff className="size-4" aria-hidden />
                              ) : (
                                <Shield className="size-4" aria-hidden />
                              )}
                              {member.memberRole === 'admin' ? 'Dismiss as admin' : 'Make group admin'}
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => removeMember(member)}>
                              <UserMinus className="size-4" aria-hidden />
                              Remove from group
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ContactPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchContacts={actions.searchContacts}
        multiple
        onPickMany={addMembers}
        title="Add members"
        description="Tick everyone who should join this group."
        excludeIds={members.map((m) => m.id)}
      />
    </>
  );
}

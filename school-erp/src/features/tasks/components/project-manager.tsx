'use client';

import { Archive, Check, FolderPlus, Loader2, Pencil, Plus, Trash2, UserPlus, X } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { deleteTaskProject, saveTaskProject } from '@/features/tasks/actions';
import type { TaskProject, TaskStaffOption } from '@/features/tasks/types';
import { shortDate } from '@/features/tasks/vocabulary';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { ink } from '@/lib/hue';
import { cn } from '@/lib/utils';

/** The colours a project can wear. Hues, through `@/lib/hue`. */
const HUES = [260, 215, 190, 160, 130, 85, 55, 25, 0, 330, 300];

/**
 * Projects: a named piece of work with a team. Coordinators see and steer
 * every task in it; members see its tasks and may add their own.
 *
 * Starting a project is oversight's (tasks:approve). A coordinator manages
 * their own project from here — its name, dates and team — which is why this
 * screen is gated on the Tasks key and not on Settings.
 */
export function ProjectManager({
  projects,
  staff,
  oversees,
}: {
  projects: TaskProject[];
  staff: TaskStaffOption[];
  oversees: boolean;
}) {
  const [editing, setEditing] = useState<TaskProject | 'new' | null>(null);
  const active = projects.filter((p) => !p.isArchived);
  const archived = projects.filter((p) => p.isArchived);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Projects</h2>
          <p className="text-sm text-muted-foreground">
            {oversees
              ? 'Group related tasks, name who coordinates them, and who is on the team.'
              : 'The projects you are on. Coordinators can change their project’s team here.'}
          </p>
        </div>
        {oversees && (
          <Button size="sm" onClick={() => setEditing('new')}>
            <FolderPlus className="size-4" aria-hidden />
            New project
          </Button>
        )}
      </div>

      {projects.length === 0 ? (
        <EmptyState
          icon={FolderPlus}
          title="No projects yet"
          description={
            oversees
              ? 'A project gathers the tasks for one piece of work — Annual Day, an inspection, a new term — under coordinators who can see all of it.'
              : 'You are not on any project. Whoever oversees Tasks in your school can add you to one.'
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {[...active, ...archived].map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              canEdit={oversees || project.myRole === 'coordinator'}
              canDelete={oversees && project.totalTasks === 0}
              onEdit={() => setEditing(project)}
            />
          ))}
        </div>
      )}

      {editing && (
        <ProjectDialog
          project={editing === 'new' ? null : editing}
          staff={staff}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function ProjectCard({
  project,
  canEdit,
  canDelete,
  onEdit,
}: {
  project: TaskProject;
  canEdit: boolean;
  canDelete: boolean;
  onEdit: () => void;
}) {
  const router = useRouter();
  const coordinators = project.members.filter((m) => m.role === 'coordinator');
  const members = project.members.filter((m) => m.role === 'member');

  return (
    <article className={cn('surface-card overflow-hidden', project.isArchived && 'opacity-70')}>
      <div className="h-1" style={{ backgroundColor: ink(project.hue) }} aria-hidden />
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 font-semibold">
              <span className="truncate">{project.name}</span>
              {project.isArchived && (
                <span className="inline-flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  <Archive className="size-3" aria-hidden />
                  Archived
                </span>
              )}
            </h3>
            {(project.startsOn || project.endsOn) && (
              <p className="text-xs text-muted-foreground">
                {project.startsOn ? shortDate(project.startsOn) : '…'} – {project.endsOn ? shortDate(project.endsOn) : '…'}
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-1">
            {canEdit && (
              <Button size="icon" variant="ghost" onClick={onEdit} aria-label={`Edit ${project.name}`}>
                <Pencil className="size-4" aria-hidden />
              </Button>
            )}
            {canDelete && (
              <ConfirmDialog
                destructive
                title={`Delete ${project.name}?`}
                description="It has no tasks, so nothing else is lost. Its team list goes with it."
                confirmLabel="Delete project"
                trigger={
                  <Button size="icon" variant="ghost" aria-label={`Delete ${project.name}`}>
                    <Trash2 className="size-4 text-destructive" aria-hidden />
                  </Button>
                }
                onConfirm={async () => {
                  const result = await deleteTaskProject(project.id);
                  if (handleActionResult(result, { successMessage: 'Project deleted.' }) !== undefined) {
                    router.refresh();
                  }
                }}
              />
            )}
          </div>
        </div>

        {project.description && <p className="text-sm text-muted-foreground">{project.description}</p>}

        <div className="space-y-1.5 text-sm">
          <p>
            <span className="text-xs text-muted-foreground">Coordinators · </span>
            {coordinators.map((m) => m.name).join(', ') || <span className="text-amber-700 dark:text-amber-400">None</span>}
          </p>
          <p>
            <span className="text-xs text-muted-foreground">Team · </span>
            {members.length ? members.map((m) => m.name).join(', ') : <span className="text-muted-foreground">Nobody else yet</span>}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span>
            {project.openTasks} open · {project.totalTasks} in all
            {project.myRole && <> · you are {project.myRole === 'coordinator' ? 'a coordinator' : 'on the team'}</>}
          </span>
          <Link href={`/tasks?tab=all&stage=all&project=${project.id}`} className="font-medium text-primary-strong hover:underline">
            See its tasks
          </Link>
        </div>
      </div>
    </article>
  );
}

function ProjectDialog({
  project,
  staff,
  onClose,
}: {
  project: TaskProject | null;
  staff: TaskStaffOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [hue, setHue] = useState(project?.hue ?? HUES[0]);
  const [startsOn, setStartsOn] = useState(project?.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(project?.endsOn ?? '');
  const [archived, setArchived] = useState(project?.isArchived ?? false);
  const [coordinators, setCoordinators] = useState<string[]>(
    project?.members.filter((m) => m.role === 'coordinator').map((m) => m.staffId) ?? [],
  );
  const [members, setMembers] = useState<string[]>(
    project?.members.filter((m) => m.role === 'member').map((m) => m.staffId) ?? [],
  );

  // Somebody already on the team who has since left the staff list still has
  // to be shown, or saving would silently drop them.
  const known = new Map(staff.map((s) => [s.id, s.name]));
  for (const m of project?.members ?? []) if (!known.has(m.staffId)) known.set(m.staffId, m.name);

  function save() {
    startTransition(async () => {
      const result = await saveTaskProject({
        id: project?.id ?? '',
        name,
        description,
        hue,
        startsOn,
        endsOn,
        isArchived: archived,
        coordinators,
        members: members.filter((id) => !coordinators.includes(id)),
      });
      if (handleActionResult(result, { successMessage: project ? 'Project saved.' : 'Project started.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{project ? `Edit ${project.name}` : 'New project'}</DialogTitle>
          <DialogDescription>
            Coordinators see and manage every task in the project. Team members see its tasks and can add their own.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Name</Label>
            <Input id="project-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Annual Day 2026" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="project-description">What it is for</Label>
            <Textarea id="project-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} />
          </div>

          <div className="space-y-1.5">
            <Label>Colour</Label>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
              {HUES.map((value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={hue === value}
                  aria-label={`Hue ${value}`}
                  onClick={() => setHue(value)}
                  className={cn('flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-background', hue === value && 'ring-2 ring-ring')}
                  style={{ backgroundColor: ink(value) }}
                >
                  {hue === value && <Check className="size-3.5 text-white" aria-hidden />}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="project-start">Starts</Label>
              <Input id="project-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-end">Ends</Label>
              <Input id="project-end" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} />
            </div>
          </div>

          <PeopleField
            label="Coordinators"
            hint="At least one. They manage every task in the project."
            staff={staff}
            names={known}
            value={coordinators}
            onChange={(next) => {
              setCoordinators(next);
              setMembers((current) => current.filter((id) => !next.includes(id)));
            }}
          />

          <PeopleField
            label="Team members"
            hint="Anyone given a task in the project joins the team on their own."
            staff={staff.filter((s) => !coordinators.includes(s.id))}
            names={known}
            value={members}
            onChange={setMembers}
          />

          {project && (
            <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <span>
                <span className="block text-sm font-medium">Archived</span>
                <span className="block text-xs text-muted-foreground">
                  An archived project keeps its tasks but takes no new ones.
                </span>
              </span>
              <Switch checked={archived} onCheckedChange={setArchived} />
            </label>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !name.trim() || coordinators.length === 0}>
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
            {project ? 'Save project' : 'Start project'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Several people, picked from a searchable list and shown as removable chips. */
function PeopleField({
  label,
  hint,
  staff,
  names,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  staff: TaskStaffOption[];
  names: Map<string, string>;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((id) => (
          <span key={id} className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/50 py-0.5 pr-1 pl-2.5 text-xs font-medium">
            {names.get(id) ?? 'Unknown'}
            <button type="button" onClick={() => toggle(id)} className="rounded-full p-0.5 hover:bg-accent" aria-label={`Remove ${names.get(id) ?? 'person'}`}>
              <X className="size-3" aria-hidden />
            </button>
          </span>
        ))}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="h-7 rounded-full text-xs">
              <UserPlus className="size-3.5" aria-hidden />
              Add
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-0" align="start">
            <Command>
              <CommandInput placeholder="Search staff" />
              <CommandList className="max-h-64">
                <CommandEmpty>Nobody by that name.</CommandEmpty>
                <CommandGroup>
                  {staff.map((person) => (
                    <CommandItem
                      key={person.id}
                      value={`${person.name} ${person.sub ?? ''} ${person.id}`}
                      onSelect={() => toggle(person.id)}
                      className="gap-2"
                    >
                      <Check className={cn('size-4 shrink-0', value.includes(person.id) ? 'opacity-100' : 'opacity-0')} aria-hidden />
                      <span className="min-w-0">
                        <span className="block truncate">{person.name}</span>
                        {person.sub && <span className="block truncate text-xs text-muted-foreground">{person.sub}</span>}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      </div>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

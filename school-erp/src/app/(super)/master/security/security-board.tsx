'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Ban, Copy, Loader2, Plus, Save, ShieldCheck, Trash2, TriangleAlert } from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
import { FieldGroup, SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Badge } from '@/components/ui/badge';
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
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  createApiKey,
  createIpRule,
  markSecretRotated,
  removeIpRule,
  revokeApiKey,
  toggleIpRule,
} from '@/features/platform/security/actions';
import {
  createApiKeySchema,
  createIpRuleSchema,
  type CreateApiKeyInput,
  type CreateIpRuleInput,
} from '@/features/platform/security/schema';
import {
  API_SCOPES,
  SCOPE_LABELS,
  type ApiKey,
  type IpRule,
  type SecretRotation,
} from '@/features/platform/security/types';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { formatDate, formatDateTime } from '@/lib/format';

/**
 * Keys, addresses and secret ages.
 *
 * ── A key is shown once, and that is the feature ──────────────────────────
 * The create dialog hands back the only copy that will ever exist. Everything
 * afterwards shows an eleven-character prefix, which is enough to recognise a
 * key in a log and useless to replay. An operator who loses it issues another
 * and revokes the first — which is also the correct response to one they think
 * may have leaked.
 */
export function SecurityBoard({
  keys,
  rules,
  secrets,
  schools,
  concerns,
  canEdit,
}: {
  keys: ApiKey[];
  rules: IpRule[];
  secrets: SecretRotation[];
  schools: { id: string; label: string }[];
  concerns: string[];
  canEdit: boolean;
}) {
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<ApiKey | null>(null);
  const [addingRule, setAddingRule] = useState(false);
  const [rotating, setRotating] = useState<SecretRotation | null>(null);

  const liveKeys = keys.filter((k) => k.status === 'active');
  const deadKeys = keys.filter((k) => k.status !== 'active');

  return (
    <>
      {concerns.length > 0 && (
        <ConsolePanel
          title="Worth looking at"
          hint="Specific things, not a score — a number invites somebody to optimise it; a list names what to do."
          module="security"
        >
          <ul className="space-y-2">
            {concerns.map((c) => (
              <li key={c} className="flex items-start gap-2 text-sm">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span className="text-muted-foreground">{c}</span>
              </li>
            ))}
          </ul>
        </ConsolePanel>
      )}

      <ConsolePanel
        title="API keys"
        hint="Shown once on creation and never again — only a hash and an 11-character prefix are stored."
        module="security"
        flush
        action={
          canEdit ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" />
              New key
            </Button>
          ) : undefined
        }
      >
        {keys.length === 0 ? (
          <div className="p-5">
            <ConsoleEmpty
              icon={ShieldCheck}
              title="No API keys"
              description="A key lets an outside system read or write a defined slice of one school's data."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Key</TableHead>
                  <TableHead>Reaches</TableHead>
                  <TableHead>Scopes</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Last used</TableHead>
                  {canEdit && <TableHead className="w-10" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...liveKeys, ...deadKeys].map((k) => (
                  <TableRow key={k.id} className={k.status !== 'active' ? 'opacity-55' : undefined}>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{k.name}</span>
                        {k.status !== 'active' && <Badge variant="outline">{k.status}</Badge>}
                        {k.lapsed && k.status === 'active' && (
                          <Badge variant="destructive">Past expiry</Badge>
                        )}
                        {k.unused && k.status === 'active' && (
                          <Badge variant="secondary">Never used</Badge>
                        )}
                      </div>
                      <code className="text-xs text-muted-foreground">{k.keyPrefix}…</code>
                      {k.revokedReason && (
                        <p className="text-xs text-muted-foreground">{k.revokedReason}</p>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      {k.schoolName ?? (
                        <span className="text-amber-700 dark:text-amber-500">Every school</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {k.scopes.length ? k.scopes.join(', ') : 'none'}
                    </TableCell>
                    <TableCell className="text-xs">
                      {k.expiresOn ? formatDate(k.expiresOn) : (
                        <span className="text-amber-700 dark:text-amber-500">Never</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {k.lastUsedAt ? formatDateTime(k.lastUsedAt) : '—'}
                    </TableCell>
                    {canEdit && (
                      <TableCell>
                        {k.status === 'active' && (
                          <Button size="sm" variant="ghost" onClick={() => setRevoking(k)}>
                            <Ban className="size-4" />
                          </Button>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </ConsolePanel>

      <div className="grid gap-5 lg:grid-cols-2">
        <ConsolePanel
          title="Address rules"
          hint="An active allow list refuses every address not on it — including yours."
          module="security"
          flush
          action={
            canEdit ? (
              <Button size="sm" onClick={() => setAddingRule(true)}>
                <Plus className="size-4" />
                Add
              </Button>
            ) : undefined
          }
        >
          {rules.length === 0 ? (
            <div className="p-5">
              <ConsoleEmpty title="No address rules" description="Every address may connect." />
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {rules.map((r) => (
                <li
                  key={r.id}
                  className={`flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5 ${
                    r.isActive ? '' : 'opacity-55'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant={r.kind === 'deny' ? 'destructive' : 'default'}>
                        {r.kind}
                      </Badge>
                      <code className="text-sm">{r.cidr}</code>
                    </div>
                    <p className="text-xs text-muted-foreground">{r.note}</p>
                  </div>
                  {canEdit && (
                    <div className="flex shrink-0 items-center gap-1">
                      <ToggleRuleButton id={r.id} active={r.isActive} />
                      <RemoveRuleButton id={r.id} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </ConsolePanel>

        <ConsolePanel
          title="Secrets"
          hint="When each was last changed. The value lives in the deployment's environment; this records only the fact."
          module="security"
          flush
        >
          <ul className="divide-y divide-border">
            {secrets.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-2.5 sm:px-5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{s.label}</span>
                    {s.overdue && <Badge variant="destructive">Overdue</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {s.rotatedOn
                      ? `Changed ${formatDate(s.rotatedOn)}${s.ageDays !== null ? ` · ${s.ageDays} days ago` : ''}`
                      : 'Never recorded'}
                    {s.intervalDays ? ` · every ${s.intervalDays} days` : ''}
                  </p>
                </div>
                {canEdit && (
                  <Button size="sm" variant="ghost" onClick={() => setRotating(s)}>
                    Record
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </ConsolePanel>
      </div>

      {creating && <CreateKeyDialog schools={schools} onClose={() => setCreating(false)} />}
      {revoking && <RevokeDialog apiKey={revoking} onClose={() => setRevoking(null)} />}
      {addingRule && <AddRuleDialog onClose={() => setAddingRule(false)} />}
      {rotating && <RotateDialog secret={rotating} onClose={() => setRotating(null)} />}
    </>
  );
}

function ToggleRuleButton({ id, active }: { id: string; active: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await toggleIpRule({ id, active: !active });
          toastResult(result, active ? 'Rule paused.' : 'Rule active.');
          if (result.ok) router.refresh();
        })
      }
    >
      {active ? 'Pause' : 'Enable'}
    </Button>
  );
}

function RemoveRuleButton({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      aria-label="Remove rule"
      onClick={() =>
        start(async () => {
          const result = await removeIpRule({ id });
          toastResult(result, 'Rule removed.');
          if (result.ok) router.refresh();
        })
      }
    >
      <Trash2 className="size-4" />
    </Button>
  );
}

function CreateKeyDialog({
  schools,
  onClose,
}: {
  schools: { id: string; label: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [secret, setSecret] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const form = useForm<CreateApiKeyInput>({
    resolver: zodResolver(createApiKeySchema),
    defaultValues: {
      name: '',
      schoolId: schools[0]?.id ?? '',
      scopes: [],
      expiresOn: '',
      rateLimit: 600,
    },
  });

  const scopes = useWatch({ control: form.control, name: 'scopes' }) ?? [];
  const schoolId = useWatch({ control: form.control, name: 'schoolId' });

  function onSubmit(values: CreateApiKeyInput) {
    start(async () => {
      const created = handleActionResult(form, await createApiKey(values), {
        successMessage: 'Key created.',
      });
      if (created) {
        setSecret(created.secret);
        router.refresh();
      }
    });
  }

  if (secret) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Copy this key now</DialogTitle>
            <DialogDescription>
              This is the only time it will ever be shown. Only a hash is stored, so nobody —
              including us — can read it back. Lose it and the remedy is to issue another and
              revoke this one.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 overflow-x-auto rounded-md border bg-muted/40 px-3 py-2 text-xs">
              {secret}
            </code>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(secret);
                setCopied(true);
              }}
            >
              <Copy className="size-4" />
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <DialogFooter>
            <Button onClick={onClose}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New API key</DialogTitle>
          <DialogDescription>
            Choose one school and an end date for the key unless access needs to be wider or last longer.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <TextField
                control={form.control}
                name="name"
                label="Name"
                required
                placeholder="Attendance kiosk"
              />
              <SelectField
                control={form.control}
                name="schoolId"
                label="Reaches"
                allowClear
                clearLabel="Every school (platform-wide)"
                options={schools.map((s) => ({ value: s.id, label: s.label }))}
              />
              <TextField
                control={form.control}
                name="expiresOn"
                label="Expires"
                type="date"
                description="Blank means it outlives whoever made it."
              />
              <TextField
                control={form.control}
                name="rateLimit"
                label="Requests per minute"
                type="number"
                min={1}
              />
            </FieldGroup>

            {!schoolId && (
              <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <p className="text-xs text-muted-foreground">
                  A platform-wide key can access every school. Limit it to one school unless the connection needs all schools.
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label>What it may do</Label>
              <div className="grid gap-2 rounded-md border p-3 sm:grid-cols-2">
                {API_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={scopes.includes(scope)}
                      onCheckedChange={(checked) =>
                        form.setValue(
                          'scopes',
                          checked ? [...scopes, scope] : scopes.filter((s) => s !== scope),
                          { shouldDirty: true },
                        )
                      }
                    />
                    {SCOPE_LABELS[scope]}
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
                Create key
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({ apiKey, onClose }: { apiKey: ApiKey; onClose: () => void }) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [pending, start] = useTransition();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Revoke {apiKey.name}?</DialogTitle>
          <DialogDescription>
            It stops working immediately and cannot be restored. Anything using it will start
            failing — which is the point if it has leaked.
          </DialogDescription>
        </DialogHeader>
        <textarea
          className="w-full rounded-md border bg-background px-3 py-2 text-sm"
          rows={2}
          placeholder="Why — leaked, rotated, integration retired…"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={pending || reason.trim().length < 3}
            onClick={() =>
              start(async () => {
                const result = await revokeApiKey({ id: apiKey.id, reason });
                toastResult(result, 'Key revoked.');
                if (result.ok) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Ban className="size-4" />}
            Revoke
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AddRuleDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<CreateIpRuleInput>({
    resolver: zodResolver(createIpRuleSchema),
    defaultValues: { kind: 'deny', cidr: '', note: '' },
  });

  const kind = useWatch({ control: form.control, name: 'kind' });

  function onSubmit(values: CreateIpRuleInput) {
    start(async () => {
      const created = handleActionResult(form, await createIpRule(values), {
        successMessage: 'Rule added.',
      });
      if (created) {
        router.refresh();
        onClose();
      }
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add an address rule</DialogTitle>
          <DialogDescription>
            {kind === 'allow'
              ? 'An active allow list refuses every address NOT on it. Add your own before relying on one.'
              : 'A deny rule refuses this address outright.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <FieldGroup columns={2}>
              <SelectField
                control={form.control}
                name="kind"
                label="Rule"
                required
                options={[
                  { value: 'deny', label: 'Deny this address' },
                  { value: 'allow', label: 'Allow only these' },
                ]}
              />
              <TextField
                control={form.control}
                name="cidr"
                label="Address or range"
                required
                placeholder="203.0.113.0/24"
                description="Host bits must be zero in a range — 203.0.113.0/24, not 203.0.113.4/24."
              />
            </FieldGroup>
            <TextAreaField control={form.control} name="note" label="What this is for" rows={2} required />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                Add rule
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function RotateDialog({ secret, onClose }: { secret: SecretRotation; onClose: () => void }) {
  const router = useRouter();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState('');
  const [pending, start] = useTransition();

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record a change to {secret.label}</DialogTitle>
          <DialogDescription>
            This records the FACT, never the value. Change the secret in the deployment&rsquo;s
            environment first, then note it here.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-2">
            <Label htmlFor="rotated-on">Changed on</Label>
            <input
              id="rotated-on"
              type="date"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <textarea
            className="w-full rounded-md border bg-background px-3 py-2 text-sm"
            rows={2}
            placeholder="Optional note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const result = await markSecretRotated({ id: secret.id, rotatedOn: date, note });
                toastResult(result, 'Recorded.');
                if (result.ok) {
                  router.refresh();
                  onClose();
                }
              })
            }
          >
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
            Record
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

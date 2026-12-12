'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  Archive,
  ArchiveRestore,
  Building2,
  Copy,
  IndianRupee,
  Loader2,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  Users,
} from '@/components/icons';
import { NotBuiltYet } from '@/components/console/console-page';
import {
  FilterBar,
  ResultCount,
  SavedViews,
  SortSelect,
  useListQuery,
  type SavedView,
} from '@/components/console/list-filters';
import { StatusPill } from '@/components/console/status-pill';
import { TextAreaField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Form } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';
import {
  createPlan,
  deletePlan,
  duplicatePlan,
  setPlanActive,
  updatePlan,
} from '@/features/platform/plans/actions';
import {
  createPlanSchema,
  duplicatePlanSchema,
  type CreatePlanInput,
  type DuplicatePlanInput,
} from '@/features/platform/plans/schema';
import {
  moduleCount,
  moduleLabels,
  PLAN_MODULE_WILDCARD,
  type PlanRow,
} from '@/features/platform/plans/types';
import { PLANNED_MODULES } from '@/features/platform/planned-modules';
import { useTransition } from '@/hooks/use-transition';
import { PERMISSION_MODULES } from '@/lib/auth/permissions';
import { formatNumber } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

interface PlansManagerProps {
  plans: PlanRow[];
  totalCount: number;
  statusOptions: { value: string; label: string; count: number }[];
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

const SORT_OPTIONS = [
  { value: 'order', label: 'Catalogue order' },
  { value: 'price', label: 'Highest price' },
  { value: 'subscribers', label: 'Most schools' },
  { value: 'mrr', label: 'Highest monthly fee' },
  { value: 'name', label: 'Name A–Z' },
];

const SAVED_VIEWS: SavedView[] = [
  { key: 'all', label: 'All', params: {} },
  {
    key: 'live',
    label: 'On sale',
    params: { status: 'active' },
    description: 'Offered to schools today',
  },
  {
    key: 'archived',
    label: 'Retired',
    params: { status: 'archived' },
    description: 'No longer sold, but schools already on it keep it',
  },
  {
    key: 'unused',
    label: 'Nobody on it',
    params: { status: 'unused' },
    description: 'No school is on this plan, so it is safe to edit or delete',
  },
  { key: 'revenue', label: 'Biggest earners', params: { sort: 'mrr' } },
];

/**
 * The catalogue is rendered as cards, not a table.
 *
 * A plan is a *proposition* — price, limits and what you can open — and those
 * facts have to be read together to mean anything. A row of columns invites
 * scanning one attribute across plans, which is the comparison a customer makes,
 * not the one an operator does before changing a price.
 */
export function PlansManager({
  plans,
  totalCount,
  statusOptions,
  canCreate,
  canEdit,
  canDelete,
}: PlansManagerProps) {
  const { get, set } = useListQuery();
  const [editing, setEditing] = useState<PlanRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [duplicating, setDuplicating] = useState<PlanRow | null>(null);
  const [deleting, setDeleting] = useState<PlanRow | null>(null);

  const deferred = PLANNED_MODULES.plans;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SavedViews views={SAVED_VIEWS} />
        {canCreate && (
          <Button size="sm" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            New plan
          </Button>
        )}
      </div>

      <FilterBar
        filters={[
          { key: 'status', label: 'Status', allLabel: 'Any status', options: statusOptions },
        ]}
        searchPlaceholder="Search plans by name or code…"
        trailing={
          <SortSelect
            value={get('sort') || 'order'}
            onChange={(value) => set('sort', value)}
            options={SORT_OPTIONS}
          />
        }
      />

      <ResultCount shown={plans.length} total={totalCount} noun="plans" />

      {plans.length === 0 ? (
        <EmptyState
          icon={Package}
          title={totalCount === 0 ? 'No plans yet' : 'No plans match these filters'}
          description={
            totalCount === 0
              ? 'Create the first plan to start selling. Until one exists, no school can be put on one.'
              : 'Try clearing a filter or widening the search.'
          }
          action={
            totalCount === 0 && canCreate ? (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                New plan
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
          {plans.map((plan) => (
            <li key={plan.id}>
              <PlanCard
                plan={plan}
                canEdit={canEdit}
                canDelete={canDelete}
                canCreate={canCreate}
                onEdit={() => setEditing(plan)}
                onDuplicate={() => setDuplicating(plan)}
                onDelete={() => setDeleting(plan)}
              />
            </li>
          ))}
        </ul>
      )}

      {deferred && (
        <NotBuiltYet summary="Not in plans yet" items={deferred.capabilities} spec={deferred.spec} />
      )}

      <PlanFormDialog
        plan={editing}
        open={creating || editing !== null}
        onOpenChange={(next) => {
          if (!next) {
            setCreating(false);
            setEditing(null);
          }
        }}
      />
      <DuplicatePlanDialog plan={duplicating} onClose={() => setDuplicating(null)} />
      <DeletePlanDialog plan={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Card                                                                        */
/* -------------------------------------------------------------------------- */

function PlanCard({
  plan,
  canEdit,
  canCreate,
  canDelete,
  onEdit,
  onDuplicate,
  onDelete,
}: {
  plan: PlanRow;
  canEdit: boolean;
  canCreate: boolean;
  canDelete: boolean;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function toggleArchive() {
    startTransition(async () => {
      const result = await setPlanActive({ id: plan.id, isActive: !plan.isActive });
      if (toastResult(result, plan.isActive ? `${plan.name} archived.` : `${plan.name} restored.`)) {
        router.refresh();
      }
    });
  }

  const quotas: [string, string][] = [
    ['Students', plan.maxStudents === null ? 'Unlimited' : formatNumber(plan.maxStudents)],
    ['Staff', plan.maxStaff === null ? 'Unlimited' : formatNumber(plan.maxStaff)],
    ['Storage', `${formatNumber(plan.storageQuotaMb)} MB`],
    ['SMS', `${formatNumber(plan.smsQuota)}/mo`],
    ['Email', `${formatNumber(plan.emailQuota)}/mo`],
  ];

  const labels = moduleLabels(plan.modules);

  return (
    <article
      className={cn(
        'flex h-full flex-col rounded-none border bg-card transition-colors',
        !plan.isActive && 'border-border bg-surface/60',
      )}
    >
      <header className="flex items-start gap-3 border-b p-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold tracking-tight">{plan.name}</h3>
            <StatusPill status={plan.isActive ? 'active' : 'archived'} size="sm" />
          </div>
          <p className="truncate font-mono text-xs text-muted-foreground">{plan.code}</p>
        </div>

        {(canEdit || canDelete || canCreate) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={`Actions for ${plan.name}`}
                disabled={pending}
              >
                {pending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <MoreHorizontal className="size-4" />
                )}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {canEdit && (
                <DropdownMenuItem onSelect={onEdit}>
                  <Pencil className="size-4" aria-hidden />
                  Edit plan
                </DropdownMenuItem>
              )}
              {canCreate && (
                <DropdownMenuItem onSelect={onDuplicate}>
                  <Copy className="size-4" aria-hidden />
                  Duplicate
                </DropdownMenuItem>
              )}
              <DropdownMenuItem asChild>
                <Link href={`/master/subscriptions?plan=${plan.code}`}>
                  <Building2 className="size-4" aria-hidden />
                  View subscribers
                </Link>
              </DropdownMenuItem>
              {canEdit && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={toggleArchive}>
                    {plan.isActive ? (
                      <>
                        <Archive className="size-4" aria-hidden />
                        Archive
                      </>
                    ) : (
                      <>
                        <ArchiveRestore className="size-4" aria-hidden />
                        Restore to catalogue
                      </>
                    )}
                  </DropdownMenuItem>
                </>
              )}
              {canDelete && (
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={onDelete}
                  disabled={plan.subscriberCount > 0}
                >
                  <Trash2 className="size-4" aria-hidden />
                  Delete
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>

      <div className="space-y-4 p-4">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
          <p className="text-2xl leading-none font-semibold tabular-nums">
            ₹{formatNumber(plan.priceMonthly)}
            <span className="ml-1 text-sm font-normal text-muted-foreground">/mo</span>
          </p>
          <p className="text-sm text-muted-foreground tabular-nums">
            {plan.priceHalfYearly > 0 && <>₹{formatNumber(plan.priceHalfYearly)}/6mo · </>}
            ₹{formatNumber(plan.priceYearly)}/yr
          </p>
          {plan.yearlyDiscountPercent !== null && plan.yearlyDiscountPercent > 0 && (
            <span className="rounded bg-success-subtle px-1.5 py-0.5 text-xs font-medium text-success-strong">
              {plan.yearlyDiscountPercent}% off yearly
            </span>
          )}
        </div>

        {plan.description && (
          <p className="line-clamp-2 text-sm text-muted-foreground">{plan.description}</p>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
          {quotas.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="truncate font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            Unlocks {moduleCount(plan.modules)} module
            {moduleCount(plan.modules) === 1 ? '' : 's'}
          </p>
          <div className="flex flex-wrap gap-1">
            {labels.slice(0, 4).map((label) => (
              <span key={label} className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem]">
                {label}
              </span>
            ))}
            {labels.length > 4 && (
              <span className="rounded bg-muted px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground">
                +{labels.length - 4} more
              </span>
            )}
          </div>
        </div>
      </div>

      <footer className="mt-auto flex items-center gap-4 border-t px-4 py-3 text-sm">
        <Link
          href={`/master/subscriptions?plan=${plan.code}`}
          className="inline-flex items-center gap-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Users className="size-4" aria-hidden />
          <span className="tabular-nums">{formatNumber(plan.subscriberCount)}</span>
          {plan.trialCount > 0 && (
            <span className="text-xs text-muted-foreground">({plan.trialCount} trial)</span>
          )}
        </Link>
        <span className="ml-auto inline-flex items-center gap-1 font-medium tabular-nums">
          <IndianRupee className="size-3.5 text-muted-foreground" aria-hidden />
          {formatNumber(Math.round(plan.mrr))}
          <span className="text-xs font-normal text-muted-foreground">/mo</span>
        </span>
      </footer>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* Editor                                                                      */
/* -------------------------------------------------------------------------- */

const EMPTY_PLAN: CreatePlanInput = {
  name: '',
  code: '',
  description: '',
  priceMonthly: 0,
  priceHalfYearly: 0,
  priceYearly: 0,
  maxStudents: null,
  maxStaff: null,
  storageQuotaMb: 1024,
  smsQuota: 0,
  emailQuota: 0,
  modules: [PLAN_MODULE_WILDCARD],
  isActive: true,
  sortOrder: 0,
};

function PlanFormDialog({
  plan,
  open,
  onOpenChange,
}: {
  /** Null creates; a row edits it. */
  plan: PlanRow | null;
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const editing = plan !== null;

  // Validated against the create schema in both modes; `updatePlan` simply does
  // not read `code`, which is what keeps it immutable after creation.
  const form = useForm<CreatePlanInput>({
    resolver: zodResolver(createPlanSchema),
    values: plan
      ? {
          name: plan.name,
          code: plan.code,
          description: plan.description ?? '',
          priceMonthly: plan.priceMonthly,
          priceHalfYearly: plan.priceHalfYearly,
          priceYearly: plan.priceYearly,
          maxStudents: plan.maxStudents,
          maxStaff: plan.maxStaff,
          storageQuotaMb: plan.storageQuotaMb,
          smsQuota: plan.smsQuota,
          emailQuota: plan.emailQuota,
          modules: plan.modules,
          isActive: plan.isActive,
          sortOrder: plan.sortOrder,
        }
      : EMPTY_PLAN,
  });

  const modules = form.watch('modules') ?? [];
  const monthly = Number(form.watch('priceMonthly') ?? 0);
  const yearly = Number(form.watch('priceYearly') ?? 0);
  const savingPercent =
    monthly > 0 && yearly > 0 ? Math.round(((monthly * 12 - yearly) / (monthly * 12)) * 1000) / 10 : null;

  function onSubmit(values: CreatePlanInput) {
    startTransition(async () => {
      const result = editing
        ? await updatePlan({ ...values, id: plan.id })
        : await createPlan(values);

      if (
        handleActionResult(form, result, {
          successMessage: editing ? 'Plan updated.' : 'Plan created.',
        })
      ) {
        onOpenChange(false);
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${plan.name}` : 'New plan'}</DialogTitle>
          <DialogDescription>
            {editing && plan.subscriberCount > 0
              ? `${plan.subscriberCount} school${plan.subscriberCount === 1 ? ' is' : 's are'} on this plan. Changes to the limits and the screens reach them straight away; a price change applies at their next renewal.`
              : 'A limit left blank means no limit. A plan can be created retired, and put on sale later.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="name" label="Plan name" required />
              <TextField
                control={form.control}
                name="code"
                label="Plan code"
                required
                disabled={editing}
                description={
                  editing
                    ? 'Fixed after creation — filter links and exports key on it.'
                    : 'Lowercase. Used in links and exports.'
                }
              />
            </div>

            <TextAreaField
              control={form.control}
              name="description"
              label="Description"
              rows={2}
              placeholder="For schools up to 500 students that need admissions and fees."
            />

            <fieldset className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Pricing</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                <TextField
                  control={form.control}
                  name="priceMonthly"
                  label="Monthly price (₹)"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                />
                <TextField
                  control={form.control}
                  name="priceHalfYearly"
                  label="Half-yearly price (₹)"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                />
                <TextField
                  control={form.control}
                  name="priceYearly"
                  label="Yearly price (₹)"
                  type="number"
                  min={0}
                  step="0.01"
                  required
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {savingPercent === null
                  ? 'Set both prices to show schools an annual saving.'
                  : savingPercent > 0
                    ? `A year costs ${savingPercent}% less than twelve months.`
                    : `A year costs ${Math.abs(savingPercent)}% more than twelve months — check the figures.`}
              </p>
            </fieldset>

            <fieldset className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Limits</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  control={form.control}
                  name="maxStudents"
                  label="Max students"
                  type="number"
                  min={0}
                  placeholder="Leave blank for unlimited"
                />
                <TextField
                  control={form.control}
                  name="maxStaff"
                  label="Max staff"
                  type="number"
                  min={0}
                  placeholder="Leave blank for unlimited"
                />
                <TextField
                  control={form.control}
                  name="storageQuotaMb"
                  label="Storage (MB)"
                  type="number"
                  min={0}
                  required
                />
                <TextField
                  control={form.control}
                  name="smsQuota"
                  label="SMS credits per month"
                  type="number"
                  min={0}
                  required
                />
                <TextField
                  control={form.control}
                  name="emailQuota"
                  label="Email per month"
                  type="number"
                  min={0}
                  required
                />
                <TextField
                  control={form.control}
                  name="sortOrder"
                  label="Catalogue position"
                  type="number"
                  min={0}
                  max={9999}
                  required
                  description="Lowest first, as schools will see it."
                />
              </div>
            </fieldset>

            <ModulePicker
              value={modules}
              error={form.formState.errors.modules?.message}
              onChange={(next) => form.setValue('modules', next, { shouldDirty: true })}
            />

            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">Live in the catalogue</p>
                <p className="text-xs text-muted-foreground">
                  Archived plans stay assigned to existing schools but are not offered to new ones.
                </p>
              </div>
              <Switch
                checked={Boolean(form.watch('isActive'))}
                onCheckedChange={(checked) =>
                  form.setValue('isActive', checked, { shouldDirty: true })
                }
                aria-label="Live in the catalogue"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {editing ? 'Save changes' : 'Create plan'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Entitlements, grouped exactly as the tenant's own roles editor groups them.
 *
 * The wildcard is a first-class choice rather than "tick everything": a plan
 * that means *all modules* should keep meaning that when the product grows a new
 * one, instead of silently falling behind the catalogue.
 */
function ModulePicker({
  value,
  error,
  onChange,
}: {
  value: string[];
  error?: string;
  onChange: (next: string[]) => void;
}) {
  const everything = value.includes(PLAN_MODULE_WILDCARD);

  // Plans predating the current page catalogue carry keys it no longer lists.
  // They are shown rather than quietly dropped on save, because removing an
  // entitlement is a commercial decision, not a tidy-up.
  const catalogue = new Set(
    PERMISSION_MODULES.flatMap((group) => group.items.map((item) => item.key as string)),
  );
  const unrecognised = value.filter(
    (key) => key !== PLAN_MODULE_WILDCARD && !catalogue.has(key),
  );

  function toggle(key: string, checked: boolean) {
    const next = checked ? [...value, key] : value.filter((item) => item !== key);
    onChange(next);
  }

  return (
    <fieldset className="space-y-3 rounded-lg border p-4">
      <legend className="px-1 text-sm font-medium">Modules unlocked</legend>

      {/* Every control here is paired to its text by id, never wrapped in a
          <label>. Radix renders a Switch and a Checkbox as a <button>, a button
          is a labelable element, and a <label> forwards activation to the
          control it wraps — so the control's own click bubbles to the label,
          the label re-fires it at the control, and the two loop until the tab
          stops answering. Paired, the label forwards once to a control that is
          not its descendant, so nothing comes back. */}
      <div className="flex items-center justify-between gap-4 rounded-lg bg-surface px-3 py-2">
        <label htmlFor="plan-modules-everything" className="cursor-pointer space-y-0.5">
          <span className="block text-sm font-medium">Every module</span>
          <span className="block text-xs text-muted-foreground">
            Including any module added to the product later.
          </span>
        </label>
        <Switch
          id="plan-modules-everything"
          checked={everything}
          onCheckedChange={(checked) => onChange(checked ? [PLAN_MODULE_WILDCARD] : [])}
          aria-label="Unlock every module"
        />
      </div>

      {!everything && (
        <div className="grid gap-4 sm:grid-cols-2">
          {PERMISSION_MODULES.map((group) => (
            <div key={group.label} className="space-y-1.5">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                {group.label}
              </p>
              {group.items.map((item) => (
                <div
                  key={item.key}
                  className="flex items-start gap-2 text-sm"
                  title={item.description}
                >
                  <Checkbox
                    id={`plan-module-${item.key}`}
                    checked={value.includes(item.key)}
                    onCheckedChange={(checked) => toggle(item.key, Boolean(checked))}
                    className="mt-0.5"
                  />
                  <label
                    htmlFor={`plan-module-${item.key}`}
                    className="min-w-0 cursor-pointer truncate"
                  >
                    {item.label}
                  </label>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {!everything && unrecognised.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-warning/40 bg-warning-subtle p-3">
          <p className="text-xs font-medium">
            Not in the page catalogue, and kept unless you remove them
          </p>
          {unrecognised.map((key) => (
            <div key={key} className="flex items-start gap-2 text-sm">
              <Checkbox
                id={`plan-module-extra-${key}`}
                checked
                onCheckedChange={() => toggle(key, false)}
                className="mt-0.5"
              />
              <label htmlFor={`plan-module-extra-${key}`} className="cursor-pointer font-mono text-xs">
                {key}
              </label>
            </div>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}
    </fieldset>
  );
}

/* -------------------------------------------------------------------------- */
/* Duplicate & delete                                                          */
/* -------------------------------------------------------------------------- */

function DuplicatePlanDialog({ plan, onClose }: { plan: PlanRow | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<DuplicatePlanInput>({
    resolver: zodResolver(duplicatePlanSchema),
    values: plan ? { id: plan.id, name: `${plan.name} (copy)`, code: `${plan.code}-copy` } : undefined,
  });

  function onSubmit(values: DuplicatePlanInput) {
    startTransition(async () => {
      const result = await duplicatePlan(values);
      if (handleActionResult(form, result, { successMessage: 'Plan duplicated, archived.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={plan !== null} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Duplicate {plan?.name}</DialogTitle>
          <DialogDescription>
            Copies the prices, quotas and entitlements. The copy is created archived, so it never
            appears in a school&rsquo;s upgrade screen before you have finished editing it.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField control={form.control} name="name" label="Name" required />
            <TextField control={form.control} name="code" label="Code" required />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Duplicate
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function DeletePlanDialog({ plan, onClose }: { plan: PlanRow | null; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const blocked = (plan?.subscriberCount ?? 0) > 0;

  function confirm() {
    if (!plan) return;
    startTransition(async () => {
      const result = await deletePlan({ id: plan.id });
      if (toastResult(result, `${plan.name} deleted.`)) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={plan !== null} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete {plan?.name}?</DialogTitle>
          <DialogDescription>
            {blocked
              ? 'This plan still has subscribers, so it cannot be deleted.'
              : 'Nothing is subscribed to this plan, so deleting it is safe. This cannot be undone.'}
          </DialogDescription>
        </DialogHeader>

        {blocked && (
          <div className="flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
            <p className="text-sm">
              Move its {plan?.subscriberCount} tenant
              {plan?.subscriberCount === 1 ? '' : 's'} to another plan first, or archive this one so
              they keep it while it leaves the catalogue.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={pending || blocked}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Delete plan
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

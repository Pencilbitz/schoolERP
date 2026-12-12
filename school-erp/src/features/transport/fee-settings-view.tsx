'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Check,
  RotateCcw,
  Loader2,
  Layers,
  Plus,
  Search,
  ExternalLink,
  CheckCircle2,
  Tag,
  SlidersHorizontal,
  Users,
  Calculator,
  TriangleAlert,
  ArrowRight,
} from '@/components/icon-set';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import { TransportFeeGuide } from './fee-guide';
import { saveTransportFeeSettings, getFeeSchedulesMatrixData } from './actions';
import {
  DEFAULT_TRANSPORT_FEE_SETTINGS,
  type TransportFeeSettingsData,
  type ClassItem,
  type FeeScheduleDetail,
} from './fee-settings-types';
import { toast } from 'sonner';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

type Mappings = Record<string, Record<string, string[]>>;

interface FeeSettingsViewProps {
  initialSettings: TransportFeeSettingsData;
  canEdit: boolean;
}

const SECTIONS = [
  { id: 'identity', label: 'Fee identity', icon: Tag },
  { id: 'instalments', label: 'Instalments per class', icon: Layers },
  { id: 'rules', label: 'Pricing rules', icon: Calculator },
  { id: 'portal', label: 'Parent portal', icon: Users },
] as const;

const rupees = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * A settings row: the control on the right, and — always — the sentence that
 * says what turning it on does to somebody's bill. A switch labelled
 * "Enable differential fee" is a question nobody in a school office can answer.
 */
function ToggleRow({
  title,
  description,
  checked,
  onChange,
  disabled,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border border-border bg-card p-3.5 transition-colors hover:bg-accent/25">
      <div className="min-w-0 space-y-0.5">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <Switch
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-label={title}
        className="mt-0.5 shrink-0"
      />
    </div>
  );
}

function Section({
  id,
  icon: Icon,
  title,
  description,
  action,
  children,
}: {
  id: string;
  icon: typeof Tag;
  title: string;
  description: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary-subtle-foreground">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            <p className="text-xs text-muted-foreground">{description}</p>
          </div>
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function FeeSettingsView({ initialSettings, canEdit }: FeeSettingsViewProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [settings, setSettings] = useState<TransportFeeSettingsData>(initialSettings);
  const [mappings, setMappings] = useState<Mappings>(
    initialSettings.class_schedule_mappings || {},
  );

  // The state as it stands on the server, so "unsaved" is a fact rather than
  // a flag somebody has to remember to set on every handler.
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify({
      settings: initialSettings,
      mappings: initialSettings.class_schedule_mappings || {},
    }),
  );

  const [classesList, setClassesList] = useState<ClassItem[]>([]);
  const [schedulesList, setSchedulesList] = useState<FeeScheduleDetail[]>([]);
  const [loadingMatrix, setLoadingMatrix] = useState(true);
  const [searchClass, setSearchClass] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [activeClass, setActiveClass] = useState<ClassItem | null>(null);
  const [activeSchedule, setActiveSchedule] = useState<FeeScheduleDetail | null>(null);
  const [selectedInstIds, setSelectedInstIds] = useState<string[]>([]);

  const [previewBaseFee, setPreviewBaseFee] = useState<number>(24000);
  const [previewDirection, setPreviewDirection] = useState<'both' | 'oneway'>('both');
  const [previewPickup, setPreviewPickup] = useState<number>(24000);
  const [previewDrop, setPreviewDrop] = useState<number>(18000);

  useEffect(() => {
    startTransition(async () => {
      setLoadingMatrix(true);
      const res = await getFeeSchedulesMatrixData();
      if (res.ok && res.data) {
        setClassesList(res.data.classes);
        setSchedulesList(res.data.schedules);

        // Whatever the server holds wins over what the page was rendered with:
        // the mapping is also written from the pricing screen.
        const saved = res.data.savedMappings || {};
        if (Object.keys(saved).length > 0) {
          setMappings(saved);
          setBaseline(JSON.stringify({ settings: initialSettings, mappings: saved }));
        }
      }
      setLoadingMatrix(false);
    });
  }, [initialSettings]);

  const dirty = useMemo(
    () => JSON.stringify({ settings, mappings }) !== baseline,
    [settings, mappings, baseline],
  );

  const set = <K extends keyof TransportFeeSettingsData>(
    key: K,
    value: TransportFeeSettingsData[K],
  ) => setSettings((prev) => ({ ...prev, [key]: value }));

  /* ---------------------------------------------------------------------- */
  /* Mapping                                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * The instalments a class pays transport in, for one schedule.
   *
   * ── Why the class is resolved BEFORE the schedule ──────────────────────────
   * This read `mappings[cls.id]?.[scheduleId] || mappings[cls.name]?.[scheduleId]`,
   * which falls back per SCHEDULE rather than per class. A class whose id-keyed
   * entry exists but carries no row for this schedule — which is exactly what
   * unticking every instalment for it produces — dropped through to the
   * name-keyed copy and got back the instalments that had just been removed.
   * The grid then showed a mapping the school had deleted, with nothing on
   * screen to say where it came from.
   *
   * One entry wins for the whole class: the id-keyed one where it exists, the
   * legacy name-keyed one otherwise. Within it, a missing schedule means none.
   */
  const mappedFor = useCallback(
    (cls: ClassItem, scheduleId: string): string[] => {
      const byClass = mappings[cls.id] ?? mappings[cls.name];
      return byClass?.[scheduleId] ?? [];
    },
    [mappings],
  );

  const classesMapped = useMemo(
    () =>
      classesList.filter((cls) =>
        schedulesList.some((sch) => mappedFor(cls, sch.id).length > 0),
      ).length,
    [classesList, schedulesList, mappedFor],
  );

  const filteredClasses = useMemo(() => {
    const q = searchClass.trim().toLowerCase();
    if (!q) return classesList;
    return classesList.filter((c) => c.name.toLowerCase().includes(q));
  }, [classesList, searchClass]);

  const openMapping = (cls: ClassItem, sch: FeeScheduleDetail, applicable: boolean) => {
    if (!applicable) {
      toast.info(
        `${sch.name} is not assigned to ${cls.name} in Fee Schedules, so transport cannot be billed in it.`,
      );
      return;
    }
    setActiveClass(cls);
    setActiveSchedule(sch);
    setSelectedInstIds(mappedFor(cls, sch.id));
    setModalOpen(true);
  };

  const applyMapping = () => {
    if (!activeClass || !activeSchedule) return;
    const bySchedule = {
      ...(mappings[activeClass.id] ?? mappings[activeClass.name] ?? {}),
      [activeSchedule.id]: selectedInstIds,
    };

    /*
      Under the class ID, and the legacy name key REMOVED.

      This used to write both, on the note that "the pricing grid still reads
      either". Both readers that matter — `slabs-manager` and `billableAxes` —
      already take the id first and only fall back to the name, so neither ever
      needed the second copy; what it actually bought was two records of one
      decision that drift apart the moment a class is renamed. Rename Class 2 to
      Grade 2 and the name-keyed half is orphaned, still holding the old
      mapping, still reachable by any reader that misses the id.
    */
    setMappings((prev) => {
      const next = { ...prev, [activeClass.id]: bySchedule };
      if (activeClass.name !== activeClass.id) delete next[activeClass.name];
      return next;
    });
    setModalOpen(false);
  };

  /* ---------------------------------------------------------------------- */
  /* Saving                                                                  */
  /* ---------------------------------------------------------------------- */

  const save = (thenLeave: boolean) => {
    if (!settings.feeName.trim()) {
      toast.error('Give the fee a name before saving');
      return;
    }
    const payload: TransportFeeSettingsData = { ...settings, class_schedule_mappings: mappings };
    startTransition(async () => {
      const res = await saveTransportFeeSettings(payload);
      if (!res.ok) {
        notifyActionFailure(res, { title: 'Could not save transport fee settings' });
        return;
      }
      setBaseline(JSON.stringify({ settings, mappings }));
      toast.success('Transport fee settings saved');
      if (thenLeave) router.push('/transport/fees');
      else router.refresh();
    });
  };

  /** Preferences only. The class mapping is work, not a preference. */
  const restoreDefaults = () => {
    setSettings((prev) => ({
      ...DEFAULT_TRANSPORT_FEE_SETTINGS,
      feeName: prev.feeName,
      displayName: prev.displayName,
      feeCode: prev.feeCode,
      class_schedule_mappings: mappings,
    }));
    toast.info('Rules and portal options are restored to their defaults, and your class mapping is not changed');
  };

  /* ---------------------------------------------------------------------- */
  /* Preview                                                                 */
  /* ---------------------------------------------------------------------- */

  const preview = useMemo(() => {
    const ratio = Math.min(Math.max(settings.oneWayFeePercentage || 0, 0), 100);
    const differentStops = previewPickup !== previewDrop;
    const combined =
      settings.pickupDropLogic === 'average'
        ? Math.round((previewPickup + previewDrop) / 2)
        : Math.max(previewPickup, previewDrop);
    const base = differentStops ? combined : previewBaseFee;
    const payable = previewDirection === 'both' ? base : Math.round((base * ratio) / 100);
    return { base, payable, ratio, combined };
  }, [
    settings.oneWayFeePercentage,
    settings.pickupDropLogic,
    previewBaseFee,
    previewDirection,
    previewPickup,
    previewDrop,
  ]);

  const noSchedules = !loadingMatrix && schedulesList.length === 0;

  return (
    <div className={cn('space-y-4', dirty && 'pb-20')}>
      <TransportFeeGuide step={1} />

      <div className="grid gap-4 lg:grid-cols-[1fr_18rem] xl:grid-cols-[1fr_20rem] lg:items-start">
        {/* ------------------------------------------------------------- */}
        <div className="min-w-0 space-y-4">
          {/* 1. Identity ------------------------------------------------ */}
          <Section
            id="identity"
            icon={Tag}
            title="Fee identity"
            description="What this charge is called wherever it is shown or printed"
          >
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="fee-name">
                  Fee name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="fee-name"
                  value={settings.feeName}
                  onChange={(e) => set('feeName', e.target.value)}
                  placeholder="Transport fee"
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">Used in reports and ledgers.</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="display-name">
                  Display name <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="display-name"
                  value={settings.displayName}
                  onChange={(e) => set('displayName', e.target.value)}
                  placeholder="Transport fee"
                  disabled={!canEdit}
                />
                <p className="text-xs text-muted-foreground">
                  What parents see on the portal and receipt.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="fee-code">
                  Fee code <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="fee-code"
                  value={settings.feeCode}
                  onChange={(e) => set('feeCode', e.target.value.toUpperCase())}
                  placeholder="FD"
                  disabled={!canEdit}
                  className="font-mono uppercase"
                />
                <p className="text-xs text-muted-foreground">
                  Short tag on challans and exports.
                </p>
              </div>
            </div>

            <div className="mt-4">
              <ToggleRow
                title="Transport fee is active"
                description="Switch off to stop this fee from being charged on new assignments. Bills already raised are not touched."
                checked={settings.isActive}
                onChange={(v) => set('isActive', v)}
                disabled={!canEdit}
              />
            </div>
          </Section>

          {/* 2. Instalment mapping -------------------------------------- */}
          <Section
            id="instalments"
            icon={Layers}
            title="Instalments per class"
            description="Which instalments of a fee schedule carry the transport charge"
            action={
              <div className="flex items-center gap-2">
                <div className="relative w-40">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={searchClass}
                    onChange={(e) => setSearchClass(e.target.value)}
                    placeholder="Filter classes…"
                    aria-label="Filter classes"
                    className="h-8 pl-8"
                  />
                </div>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/fees/schedules">
                    Fee Schedules <ExternalLink className="size-3" />
                  </Link>
                </Button>
              </div>
            }
          >
            <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
              Click a cell to tick the instalments a class pays transport in. This grid decides the
              columns on the pricing screen — a class with nothing ticked here cannot be priced or
              billed. Schedules come from Fees → Fee Schedules; a cell reads{' '}
              <span className="font-medium text-foreground">NA</span> when that schedule is not
              assigned to the class there.
            </p>

            {noSchedules && (
              <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2.5">
                <TriangleAlert className="size-4 shrink-0 text-warning-foreground" />
                <p className="min-w-0 flex-1 text-xs text-warning-foreground">
                  No active fee schedule exists yet. Create one, assign it to classes, and its
                  instalments will appear here.
                </p>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/fees/schedules">
                    Create a schedule <ArrowRight className="size-3.5" />
                  </Link>
                </Button>
              </div>
            )}

            {loadingMatrix ? (
              <div className="flex items-center justify-center gap-2 rounded-md border border-border py-14 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin text-primary-strong" /> Loading classes and fee
                schedules…
              </div>
            ) : (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface">
                      <th className="sticky left-0 z-20 min-w-[9rem] border-r border-border bg-surface px-3 py-2.5 text-left">
                        <span className="eyebrow">Class</span>
                      </th>
                      {schedulesList.map((sch) => (
                        <th
                          key={sch.id}
                          className="min-w-[8.5rem] border-l border-border px-3 py-2 text-center"
                        >
                          <p className="text-xs font-semibold text-foreground">{sch.name}</p>
                          <p className="text-[0.6875rem] text-muted-foreground">
                            {sch.installments?.length || 0} instalment
                            {(sch.installments?.length || 0) === 1 ? '' : 's'}
                          </p>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredClasses.length === 0 ? (
                      <tr>
                        <td
                          colSpan={schedulesList.length + 1}
                          className="px-3 py-10 text-center text-sm text-muted-foreground"
                        >
                          No class matches “{searchClass}”.
                        </td>
                      </tr>
                    ) : (
                      filteredClasses.map((cls) => (
                        <tr key={cls.id} className="group border-b border-border last:border-0">
                          <th
                            scope="row"
                            className="sticky left-0 z-10 border-r border-border bg-card px-3 py-2 text-left font-medium whitespace-nowrap group-hover:bg-accent/25"
                          >
                            {cls.name}
                          </th>

                          {schedulesList.map((sch) => {
                            const hasInstallments = (sch.installments?.length || 0) > 0;
                            const assigned =
                              !sch.mappedClassIds ||
                              sch.mappedClassIds.length === 0 ||
                              sch.mappedClassIds.includes(cls.id) ||
                              sch.mappedClassIds.includes(cls.name);
                            const applicable = hasInstallments && assigned && canEdit;
                            const count = mappedFor(cls, sch.id).length;

                            return (
                              <td
                                key={sch.id}
                                className="border-l border-border p-1.5 text-center"
                              >
                                {!hasInstallments || !assigned ? (
                                  <span
                                    className="text-xs text-muted-foreground"
                                    title={
                                      hasInstallments
                                        ? `${sch.name} is not assigned to ${cls.name} in Fee Schedules.`
                                        : `${sch.name} has no instalments yet.`
                                    }
                                  >
                                    NA
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openMapping(cls, sch, applicable)}
                                    disabled={!canEdit}
                                    className={cn(
                                      'inline-flex w-full items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors',
                                      count > 0
                                        ? 'border-success/30 bg-success-subtle font-medium text-success-strong hover:border-success/60'
                                        : 'border-dashed border-border text-muted-foreground hover:border-primary/50 hover:text-primary-strong',
                                      !canEdit && 'cursor-not-allowed opacity-60',
                                    )}
                                  >
                                    {count > 0 ? (
                                      <>
                                        <CheckCircle2 className="size-3.5" />
                                        {count} of {sch.installments.length}
                                      </>
                                    ) : (
                                      <>
                                        <Plus className="size-3" /> Map
                                      </>
                                    )}
                                  </button>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          {/* 3. Pricing rules ------------------------------------------- */}
          <Section
            id="rules"
            icon={Calculator}
            title="Pricing rules"
            description="How a stop price turns into what a particular child owes"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="multi-stop">Different pickup and drop stops</Label>
                <Select
                  value={settings.pickupDropLogic}
                  onValueChange={(v) => set('pickupDropLogic', v as 'average' | 'maximum')}
                  disabled={!canEdit}
                >
                  <SelectTrigger id="multi-stop" className="w-full">
                    <SelectValue>
                      {settings.pickupDropLogic === 'average'
                        ? 'Charge the average of the two'
                        : 'Charge the dearer of the two'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="maximum">Charge the dearer of the two</SelectItem>
                    <SelectItem value="average">Charge the average of the two</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  When a child boards at one stop and gets down at another with a different price.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="oneway">One-way share of the fee</Label>
                <div className="relative">
                  <Input
                    id="oneway"
                    type="number"
                    min="0"
                    max="100"
                    inputMode="numeric"
                    value={settings.oneWayFeePercentage}
                    onChange={(e) =>
                      set(
                        'oneWayFeePercentage',
                        Math.min(Math.max(Number(e.target.value) || 0, 0), 100),
                      )
                    }
                    disabled={!canEdit}
                    className="pr-8 tabular-nums"
                  />
                  <span className="absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">
                    %
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Pickup-only or drop-only children pay this share. At{' '}
                  {settings.oneWayFeePercentage}%, a {rupees(24000)} stop bills{' '}
                  {rupees(Math.round((24000 * (settings.oneWayFeePercentage || 0)) / 100))}.
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <ToggleRow
                title="Raise dues automatically"
                description="When a student is put on a route, their transport instalments are billed immediately. If this is off, you raise them manually."
                checked={settings.enableFeeDues}
                onChange={(v) => set('enableFeeDues', v)}
                disabled={!canEdit}
              />
              <ToggleRow
                title="Price by stop"
                description="Each stop has its own fare. If this is off, every stop on a route costs the same."
                checked={settings.enableDifferentialFee}
                onChange={(v) => set('enableDifferentialFee', v)}
                disabled={!canEdit}
              />
              <ToggleRow
                title="Apply fee categories"
                description="Let concession categories such as RTE or Staff Ward change the transport amount too."
                checked={settings.enableCategoryFilter}
                onChange={(v) => set('enableCategoryFilter', v)}
                disabled={!canEdit}
              />
            </div>
          </Section>

          {/* 4. Parent portal ------------------------------------------- */}
          <Section
            id="portal"
            icon={Users}
            title="Parent portal"
            description="What families can see and do with this fee"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <ToggleRow
                title="Show transport on the portal"
                description="Families see the transport line and its instalment dates in their fee breakdown."
                checked={settings.showInParentLogin}
                onChange={(v) => set('showInParentLogin', v)}
                disabled={!canEdit}
              />
              <ToggleRow
                title="Let parents pay online"
                description="Transport instalments can be paid from the portal. Needs the portal to be showing the fee."
                checked={settings.allowParentPayment && settings.showInParentLogin}
                onChange={(v) => set('allowParentPayment', v)}
                disabled={!canEdit || !settings.showInParentLogin}
              />
            </div>
            {!settings.showInParentLogin && settings.allowParentPayment && (
              <p className="mt-3 text-xs text-muted-foreground">
                Online payment stays off while the fee is hidden from the portal.
              </p>
            )}
          </Section>
        </div>

        {/* ------------------------------------------------------------- */}
        {/* Rail: where you are, what is left, and the arithmetic proved   */}
        <aside className="space-y-4 lg:sticky lg:top-20">
          <nav className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2" aria-label="Sections">
            {SECTIONS.map((s) => (
              <a
                key={s.id}
                href={`#${s.id}`}
                className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
              >
                <s.icon className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{s.label}</span>
              </a>
            ))}
          </nav>

          <div className="space-y-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="size-4 text-primary-strong" aria-hidden />
              <h2 className="text-sm font-semibold text-foreground">Readiness</h2>
            </div>

            <dl className="space-y-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Classes mapped</dt>
                <dd>
                  <Badge variant={classesMapped > 0 ? 'success' : 'warning'}>
                    {classesMapped} of {classesList.length}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Fee is</dt>
                <dd>
                  <Badge variant={settings.isActive ? 'success' : 'secondary'}>
                    {settings.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">Dues</dt>
                <dd>
                  <Badge variant={settings.enableFeeDues ? 'info' : 'secondary'}>
                    {settings.enableFeeDues ? 'Automatic' : 'Manual'}
                  </Badge>
                </dd>
              </div>
            </dl>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {classesMapped === 0
                ? 'Nothing can be priced until at least one class has instalments mapped above.'
                : 'Mapping done. Next, put an amount on each stop.'}
            </p>

            <Button variant="outline" size="sm" className="w-full" asChild>
              <Link href="/transport/fees">
                Go to stop pricing <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </div>

          {/* The rules above, run on numbers you choose. */}
          <div className="space-y-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
            <div className="flex items-center gap-2">
              <Calculator className="size-4 text-primary-strong" aria-hidden />
              <h2 className="text-sm font-semibold text-foreground">Try the rules</h2>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="p-pickup" className="text-xs">
                Pickup stop price, per year
              </Label>
              <Input
                id="p-pickup"
                type="number"
                min="0"
                value={previewPickup}
                onChange={(e) => {
                  const v = Number(e.target.value) || 0;
                  setPreviewPickup(v);
                  setPreviewBaseFee(v);
                }}
                className="tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="p-drop" className="text-xs">
                Drop stop price, per year
              </Label>
              <Input
                id="p-drop"
                type="number"
                min="0"
                value={previewDrop}
                onChange={(e) => setPreviewDrop(Number(e.target.value) || 0)}
                className="tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="p-direction" className="text-xs">
                Service taken
              </Label>
              <Select
                value={previewDirection}
                onValueChange={(v) => setPreviewDirection(v as 'both' | 'oneway')}
              >
                <SelectTrigger id="p-direction" className="w-full">
                  <SelectValue>
                    {previewDirection === 'both'
                      ? 'Both ways'
                      : `One way (${preview.ratio}%)`}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="both">Both ways</SelectItem>
                  <SelectItem value="oneway">One way ({preview.ratio}%)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5 rounded-md border border-border bg-surface/60 p-3">
              {previewPickup !== previewDrop && (
                <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    {settings.pickupDropLogic === 'average' ? 'Average of stops' : 'Dearer stop'}
                  </span>
                  <span className="tabular-nums">{rupees(preview.combined)}</span>
                </p>
              )}
              {previewDirection === 'oneway' && (
                <p className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>One-way share</span>
                  <span className="tabular-nums">{preview.ratio}%</span>
                </p>
              )}
              <p className="flex items-center justify-between gap-2 border-t border-border pt-2">
                <span className="text-sm font-medium text-foreground">Billed for the year</span>
                <span className="text-lg font-semibold tabular-nums text-foreground">
                  {rupees(preview.payable)}
                </span>
              </p>
            </div>
          </div>
        </aside>
      </div>

      {/* Instalment picker ---------------------------------------------- */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {activeClass?.name} · {activeSchedule?.name}
            </DialogTitle>
            <DialogDescription>
              Tick the instalments {activeClass?.name} pays transport in. Each ticked instalment
              becomes a column you price per stop.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {(() => {
              const all = activeSchedule?.installments ?? [];
              const allOn = all.length > 0 && selectedInstIds.length === all.length;
              return (
                <>
                  <button
                    type="button"
                    onClick={() => setSelectedInstIds(allOn ? [] : all.map((i) => i.id))}
                    aria-pressed={allOn}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-md border px-3 py-2 text-left transition-colors',
                      allOn
                        ? 'border-primary/40 bg-primary-subtle/40'
                        : 'border-border hover:bg-accent/40',
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-4 shrink-0 items-center justify-center rounded-[0.25rem] border',
                        allOn
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-input',
                      )}
                      aria-hidden
                    >
                      {allOn && <Check className="size-3" />}
                    </span>
                    <span className="text-sm font-medium">
                      Every instalment ({all.length})
                    </span>
                  </button>

                  <div className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto pr-0.5">
                    {all.map((inst) => {
                      const on = selectedInstIds.includes(inst.id);
                      return (
                        <button
                          key={inst.id}
                          type="button"
                          onClick={() =>
                            setSelectedInstIds((prev) =>
                              prev.includes(inst.id)
                                ? prev.filter((id) => id !== inst.id)
                                : [...prev, inst.id],
                            )
                          }
                          aria-pressed={on}
                          className={cn(
                            'flex items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors',
                            on
                              ? 'border-primary/40 bg-primary-subtle/40'
                              : 'border-border hover:bg-accent/40',
                          )}
                        >
                          <span
                            className={cn(
                              'flex size-4 shrink-0 items-center justify-center rounded-[0.25rem] border',
                              on
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-input',
                            )}
                            aria-hidden
                          >
                            {on && <Check className="size-3" />}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm">{inst.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              );
            })()}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              {selectedInstIds.length === 0
                ? 'Nothing ticked — this class will not be billed here.'
                : `${selectedInstIds.length} ticked`}
            </p>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" onClick={applyMapping}>
                Apply
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Save bar — present only while something is unsaved -------------- */}
      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-4 py-3 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Badge variant="warning">Unsaved changes</Badge>
              <span className="hidden sm:inline">
                Nothing is billed differently until you save.
              </span>
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={restoreDefaults}
                disabled={!canEdit || isPending}
              >
                <RotateCcw className="size-3.5" /> Restore defaults
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => save(false)}
                disabled={isPending || !canEdit}
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Check className="size-4" />
                )}
                Save
              </Button>
              <Button size="sm" onClick={() => save(true)} disabled={isPending || !canEdit}>
                Save and price stops <ArrowRight className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

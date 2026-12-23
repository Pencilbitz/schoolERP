'use client';

import {
  BadgeCheck,
  EyeOff,
  Pencil,
  Plus,
  Send,
  Siren,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { RecordDialog, type ManagedField } from '@/components/shared/record-manager';
import {
  createCommunicationTemplate,
  deleteCommunicationTemplate,
  updateCommunicationTemplate,
} from '@/features/communication/actions';
import {
  COMMUNICATION_AUDIENCES,
  COMMUNICATION_AUDIENCE_LABELS,
  COMMUNICATION_CHANNEL_LABELS,
  communicationTemplateSchema,
  isOfferedChannel,
  OFFERED_CHANNELS,
  templateAudiences,
  templateChannels,
  type CommunicationTemplateInput,
  type OfferedChannel,
} from '@/features/communication/schema';
import {
  ALERT_EVENTS,
  ALERT_MODULE_LABELS,
  alertModules,
} from '@/features/communication/alert-catalogue';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CommunicationTemplateRow } from '@/types/database';

import { DetailFacts, DetailHeader, MessageBody, TemplateSplit } from './template-split';

const CHANNEL_OPTIONS = OFFERED_CHANNELS.map((value) => ({
  value,
  label: COMMUNICATION_CHANNEL_LABELS[value],
}));

const AUDIENCE_OPTIONS = COMMUNICATION_AUDIENCES.map((value) => ({
  value,
  label: COMMUNICATION_AUDIENCE_LABELS[value],
}));

/**
 * The module a template belongs to, and — optionally — the automatic alert it
 * is the text for.
 *
 * `general` first, because most templates are a school's own notices and belong
 * to no module at all. The rest are the alert catalogue's modules, so that a
 * template written by hand for the fee reminder files itself beside the one
 * Automatic alerts installed rather than in a separate heap.
 */
const CATEGORY_OPTIONS = [
  { value: 'general', label: 'General notice' },
  ...alertModules().map((module) => ({
    value: module,
    label: ALERT_MODULE_LABELS[module].label,
  })),
];

const EVENT_OPTIONS = ALERT_EVENTS.map((event) => ({
  value: event.key,
  label: `${ALERT_MODULE_LABELS[event.module].label} · ${event.title}`,
}));

const FIELDS: ManagedField<CommunicationTemplateInput>[] = [
  {
    name: 'name',
    label: 'Template name',
    placeholder: 'Half-day Friday',
    required: true,
    wide: false,
    section: 'The message',
  },
  {
    name: 'title',
    label: 'Message title',
    placeholder: 'School closes at noon',
    required: true,
    wide: false,
    section: 'The message',
  },
  { name: 'body', label: 'Message', type: 'textarea', wide: true, required: true, section: 'The message' },
  {
    name: 'channels',
    label: 'Channel',
    type: 'multiselect',
    options: CHANNEL_OPTIONS,
    placeholder: 'Choose channels',
    required: true,
    wide: false,
    section: 'The message',
  },
  {
    name: 'audiences',
    label: 'Audience',
    type: 'multiselect',
    options: AUDIENCE_OPTIONS,
    exclusive: 'all',
    placeholder: 'Choose who it is for',
    required: true,
    wide: false,
    section: 'The message',
  },
  {
    name: 'category',
    label: 'Module',
    type: 'select',
    options: CATEGORY_OPTIONS,
    wide: false,
    description: 'Files this beside the other templates of the same part of the school.',
    section: 'The message',
  },
  {
    name: 'event_key',
    label: 'Automatic alert this is the text for',
    type: 'select',
    options: EVENT_OPTIONS,
    allowClear: true,
    clearLabel: 'None — composed by hand',
    wide: false,
    description:
      'Leave this blank for a normal notice. Pick an event to use these words in its automatic message. You can save one set of words for each event and each way you send it. Who gets the alert, and how, is set in Automatic Alerts.',
    section: 'The message',
  },

  {
    name: 'is_active',
    label: 'Available in the composer',
    type: 'switch',
    wide: false,
    section: 'Availability',
  },
  { name: 'sort_order', label: 'Order', type: 'number', min: 0, wide: false, section: 'Availability' },
];

/* -------------------------------------------------------------------------- */
/* The summary strip                                                          */
/* -------------------------------------------------------------------------- */

function Figure({
  icon: Icon,
  label,
  value,
  tone = 'neutral',
}: {
  icon: AppIcon;
  label: string;
  value: number | string;
  tone?: 'neutral' | 'good' | 'warn' | 'info';
}) {
  const TONES = {
    neutral: 'bg-muted text-muted-foreground',
    good: 'bg-success-subtle text-success-strong',
    warn: 'bg-warning-subtle text-warning-strong',
    info: 'bg-info-subtle text-info-strong',
  } as const;

  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/80 bg-card px-3.5 py-3 shadow-xs">
      <span
        className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', TONES[tone])}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-lg leading-none font-semibold tabular-nums tracking-tight">{value}</p>
        <p className="mt-1 truncate text-[11px] text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
  count,
  tone = 'default',
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  count: number;
  tone?: 'default' | 'warn';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors',
        active
          ? tone === 'warn'
            ? 'border-warning/50 bg-warning-subtle text-warning-strong'
            : 'border-primary/45 bg-primary/10 text-primary-strong'
          : cn(
              'border-border bg-card hover:border-foreground/25 hover:text-foreground',
              tone === 'warn' && count > 0 ? 'text-warning-strong' : 'text-muted-foreground',
            ),
      )}
    >
      {children}
      <span className="tabular-nums opacity-60">{count}</span>
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* The screen                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The notices a school sends every year.
 *
 * A saved body stops a wrong date being retyped to four hundred families.
 *
 * Only templates on an offered channel arrive here (the page filters them), so
 * every row can be edited and used.
 */
export function CommunicationTemplatesManager({
  templates,
  canEdit,
}: {
  templates: CommunicationTemplateRow[];
  canEdit: boolean;
}) {
  const [channel, setChannel] = useState<OfferedChannel | null>(null);
  const [only, setOnly] = useState<'hidden' | null>(null);
  const router = useRouter();

  const counts = useMemo(() => {
    const byChannel = new Map<string, number>();
    for (const template of templates) {
      for (const value of templateChannels(template)) {
        byChannel.set(value, (byChannel.get(value) ?? 0) + 1);
      }
    }
    return {
      byChannel,
      active: templates.filter((template) => template.is_active).length,
      hidden: templates.filter((template) => !template.is_active).length,
      automatic: templates.filter((template) => template.event_key).length,
    };
  }, [templates]);

  const rows = useMemo(
    () =>
      templates.filter((template) => {
        if (channel && !templateChannels(template).includes(channel)) return false;
        if (only === 'hidden' && template.is_active) return false;
        return true;
      }),
    [templates, channel, only],
  );

  const [dialog, setDialog] = useState<{ open: boolean; record: CommunicationTemplateRow | null; seq: number }>({
    open: false,
    record: null,
    seq: 0,
  });
  const openDialog = (record: CommunicationTemplateRow | null) =>
    setDialog((current) => ({ open: true, record, seq: current.seq + 1 }));

  const addButton = canEdit ? (
    <Button size="sm" className="h-8" onClick={() => openDialog(null)}>
      <Plus className="size-4" aria-hidden />
      Add
    </Button>
  ) : undefined;

  return (
    <div className="space-y-4">
      {/* ── What this library amounts to ─────────────────────────────────── */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Figure icon={BadgeCheck} label="In the composer" value={counts.active} tone="good" />
        <Figure icon={Siren} label="Backing an automatic alert" value={counts.automatic} tone="info" />
        <Figure icon={EyeOff} label="Hidden from the composer" value={counts.hidden} />
      </div>

      {/* ── Filters ───────────────────────────────────────────────────────
          Channel is how a school thinks about its templates ("what do we send
          by email"), and the status chip is the question worth one click:
          which are hidden from the composer. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip active={channel === null} onClick={() => setChannel(null)} count={templates.length}>
          All channels
        </Chip>
        {OFFERED_CHANNELS.map((value) => (
          <Chip
            key={value}
            active={channel === value}
            onClick={() => setChannel(channel === value ? null : value)}
            count={counts.byChannel.get(value) ?? 0}
          >
            {COMMUNICATION_CHANNEL_LABELS[value]}
          </Chip>
        ))}

        <span className="mx-1 hidden h-5 w-px bg-border sm:block" aria-hidden />

        <Chip
          active={only === 'hidden'}
          onClick={() => setOnly(only === 'hidden' ? null : 'hidden')}
          count={counts.hidden}
        >
          Hidden
        </Chip>
      </div>

      <TemplateSplit
        items={rows}
        toolbar={addButton}
        searchText={(t) => `${t.name} ${t.title} ${t.body}`}
        empty={
          <>
            <p className="text-sm font-medium">
              {channel || only ? 'No templates match these filters' : 'No templates yet'}
            </p>
            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
              {channel || only
                ? 'Clear the chips above to see the whole library.'
                : 'Save notices you send often, such as half-day, fee and sports day notices. Use the saved notice again and check the date before you send it.'}
            </p>
          </>
        }
        renderItem={(t) => (
          <>
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate text-sm font-medium">{t.name}</p>
              {!t.is_active && <EyeOff className="size-3.5 shrink-0 text-muted-foreground" aria-label="Hidden" />}
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="shrink-0 font-medium">
                {templateChannels(t)
                  .map((value) => COMMUNICATION_CHANNEL_LABELS[value])
                  .join(', ')}
              </span>
              <span aria-hidden>·</span>
              <span className="truncate">{t.title}</span>
            </p>
          </>
        )}
        renderDetail={(t) => (
          <SchoolTemplateDetail
            template={t}
            canEdit={canEdit}
            onEdit={() => openDialog(t)}
            onDeleted={() => router.refresh()}
          />
        )}
      />

      <RecordDialog
        key={dialog.seq}
        open={dialog.open}
        record={dialog.record}
        fields={FIELDS}
        schema={communicationTemplateSchema}
        // Ten fields under two headings: one narrow column was too tall.
        dialogClassName="sm:max-w-2xl"
        toDefaults={(record): CommunicationTemplateInput => ({
          name: record?.name ?? '',
          title: record?.title ?? '',
          body: record?.body ?? '',
          channels: record ? templateChannels(record).filter(isOfferedChannel) : ['notice'],
          audiences: record ? templateAudiences(record) : ['all'],
          category: record?.category ?? 'general',
          event_key: record?.event_key ?? '',
          is_active: record?.is_active ?? true,
          sort_order: record?.sort_order ?? 0,
        })}
        onCreate={createCommunicationTemplate}
        onUpdate={updateCommunicationTemplate}
        labels={{ singular: 'template', plural: 'templates' }}
        onClose={() => setDialog((current) => ({ ...current, open: false, record: null }))}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The right-hand pane                                                        */
/* -------------------------------------------------------------------------- */

function SchoolTemplateDetail({
  template: t,
  canEdit,
  onEdit,
  onDeleted,
}: {
  template: CommunicationTemplateRow;
  canEdit: boolean;
  onEdit: () => void;
  onDeleted: () => void;
}) {
  const event = t.event_key ? ALERT_EVENTS.find((candidate) => candidate.key === t.event_key) : null;
  const moduleLabel =
    CATEGORY_OPTIONS.find((option) => option.value === t.category)?.label ?? t.category;

  return (
    <>
      <DetailHeader
        title={t.name}
        subtitle={t.title}
        badges={
          <>
            {templateChannels(t).map((value) => (
              <Badge key={value} variant="outline">
                {COMMUNICATION_CHANNEL_LABELS[value]}
              </Badge>
            ))}
            {t.is_active ? <Badge variant="secondary">Active</Badge> : <Badge variant="outline">Hidden</Badge>}
          </>
        }
        actions={
          canEdit && (
            <>
              {t.is_active && (
                <Button asChild size="sm">
                  <Link href={`/communication/compose?template=${t.id}`}>
                    <Send className="size-4" aria-hidden />
                    Use
                  </Link>
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={onEdit}>
                <Pencil className="size-3.5" aria-hidden />
                Edit
              </Button>
              <ConfirmDialog
                trigger={
                  <Button size="icon" variant="ghost" className="size-8 text-destructive" aria-label="Delete template">
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                }
                title={`Delete “${t.name}”?`}
                description="This cannot be undone. Records that are still referenced elsewhere cannot be removed."
                confirmLabel="Delete"
                destructive
                onConfirm={async () => {
                  if (toastResult(await deleteCommunicationTemplate(t.id), 'Template deleted.')) onDeleted();
                }}
              />
            </>
          )
        }
      />

      <div className="space-y-5 px-5 py-4">
        <MessageBody>{t.body}</MessageBody>

        <DetailFacts
          facts={[
            {
              label: 'Audience',
              value: templateAudiences(t)
                .map((value) => COMMUNICATION_AUDIENCE_LABELS[value])
                .join(', '),
            },
            { label: 'Module', value: moduleLabel },
            {
              label: 'Automatic alert',
              // An event this build has never heard of still shows its key.
              value: t.event_key ? (event ? event.title : t.event_key) : 'None — composed by hand',
            },
            { label: 'Order', value: String(t.sort_order) },
          ]}
        />
      </div>
    </>
  );
}

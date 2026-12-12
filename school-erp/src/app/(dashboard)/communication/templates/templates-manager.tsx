'use client';

import {
  BadgeCheck,
  EyeOff,
  Pencil,
  Plus,
  Send,
  Siren,
  Trash2,
  TriangleAlert,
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
  COMMUNICATION_CHANNELS,
  COMMUNICATION_CHANNEL_LABELS,
  communicationTemplateSchema,
  SMS_LIKE_CHANNELS,
  TEMPLATE_APPROVAL_LABELS,
  TEMPLATE_APPROVAL_STATUSES,
  type CommunicationTemplateInput,
} from '@/features/communication/schema';
import {
  ALERT_EVENTS,
  ALERT_MODULE_LABELS,
  alertModules,
} from '@/features/communication/alert-catalogue';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { CommunicationChannel, CommunicationTemplateRow } from '@/types/database';

import { DetailFacts, DetailHeader, MessageBody, TemplateSplit } from './template-split';

const CHANNEL_OPTIONS = COMMUNICATION_CHANNELS.map((value) => ({
  value,
  label: COMMUNICATION_CHANNEL_LABELS[value],
}));

const AUDIENCE_OPTIONS = COMMUNICATION_AUDIENCES.map((value) => ({
  value,
  label: COMMUNICATION_AUDIENCE_LABELS[value],
}));

const APPROVAL_OPTIONS = TEMPLATE_APPROVAL_STATUSES.map((value) => ({
  value,
  label: TEMPLATE_APPROVAL_LABELS[value],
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

/** SMS and WhatsApp are the two whose text must be registered before it carries. */
function needsApproval(channel: string): boolean {
  return SMS_LIKE_CHANNELS.includes(channel as (typeof SMS_LIKE_CHANNELS)[number]);
}

/**
 * Whether this template would be accepted by the gateway and then dropped.
 *
 * The two cases are one fact: an unregistered SMS, and one marked approved with
 * no id to show for it. Both send successfully and arrive nowhere, which is why
 * this screen counts them at the top rather than leaving them to be found one
 * row at a time.
 */
function cannotCarry(template: CommunicationTemplateRow): boolean {
  if (!needsApproval(template.channel)) return false;
  return template.approval_status !== 'approved' || !template.dlt_template_id;
}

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
  { name: 'channel', label: 'Channel', type: 'select', options: CHANNEL_OPTIONS, wide: false, section: 'The message' },
  { name: 'audience', label: 'Audience', type: 'select', options: AUDIENCE_OPTIONS, wide: false, section: 'The message' },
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
      'Leave this blank for a normal notice. Pick an event to use these words in its automatic message. You can save one set of words for each event and each way you send it.',
    section: 'The message',
  },

  /* ── The registration trail ───────────────────────────────────────────────
   *
   * SMS and WhatsApp are the two channels whose text must be cleared before it
   * can carry, and an uncleared message is not refused — it is accepted by the
   * gateway and dropped downstream, so the sender sees "sent" and the family
   * sees nothing. These four fields are the only place in this application
   * where the weeks between writing a body and it being allowed to carry are
   * visible to the person who has to chase them.
   *
   * Under their own heading since they gained one: unlabelled, they read as
   * five more properties of the message rather than the paper trail of a
   * different process, and somebody filling in a notice-board template had no
   * way to know the whole run below did not apply to them. */

  {
    name: 'sender_id',
    label: 'Sender ID',
    placeholder: 'SCHOOL',
    wide: false,
    description:
      'Enter the sender code used to approve these words. On an Indian DLT account, it has six characters. If you use a different sender code, register the words again.',
    section: 'Registration — SMS & WhatsApp only',
  },
  {
    name: 'approval_status',
    label: 'Approval',
    type: 'select',
    options: APPROVAL_OPTIONS,
    wide: false,
    description: 'Where the registration has got to. The other channels need none.',
    section: 'Registration — SMS & WhatsApp only',
  },
  {
    name: 'dlt_template_id',
    label: 'DLT / template ID',
    wide: false,
    description:
      'Enter the ID your SMS company gives you after it approves the words. An approved template needs this ID. Without it, an SMS may show as sent even when it never arrives.',
    section: 'Registration — SMS & WhatsApp only',
  },
  {
    name: 'approval_date',
    label: 'Approved on',
    type: 'date',
    wide: false,
    section: 'Registration — SMS & WhatsApp only',
  },
  {
    name: 'approval_note',
    label: 'What the operator said',
    type: 'textarea',
    wide: true,
    description:
      'Most importantly, explain why it was refused, otherwise the next person will submit the same wording again.',
    section: 'Registration — SMS & WhatsApp only',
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
    <div className="flex items-center gap-3 rounded-none border border-border/80 bg-card px-3.5 py-3 shadow-xs">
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
 * A saved body stops a wrong date being retyped to four hundred families. The
 * DLT registration beside it is the half that decides whether an SMS arrives at
 * all — it is flagged on the row when a template is SMS and has none, because
 * that is the case where nothing appears to be wrong until a parent says they
 * were never told.
 *
 * ── Why the counts and the chips ───────────────────────────────────────────
 * The registration column has always told the truth one row at a time, and a
 * school with sixty templates reads it by scrolling. "How many of our SMS
 * templates cannot actually carry" is the question this screen exists to
 * answer, and it now answers it before the table starts — with a chip that
 * filters down to exactly those rows, because a count nobody can act on is
 * only an alarming number.
 */
export function CommunicationTemplatesManager({
  templates,
  canEdit,
}: {
  templates: CommunicationTemplateRow[];
  canEdit: boolean;
}) {
  const [channel, setChannel] = useState<CommunicationChannel | null>(null);
  const [only, setOnly] = useState<'risk' | 'hidden' | null>(null);
  const router = useRouter();

  const counts = useMemo(() => {
    const byChannel = new Map<CommunicationChannel, number>();
    for (const template of templates) {
      byChannel.set(template.channel, (byChannel.get(template.channel) ?? 0) + 1);
    }
    return {
      byChannel,
      active: templates.filter((template) => template.is_active).length,
      hidden: templates.filter((template) => !template.is_active).length,
      automatic: templates.filter((template) => template.event_key).length,
      risk: templates.filter(cannotCarry).length,
    };
  }, [templates]);

  const rows = useMemo(
    () =>
      templates.filter((template) => {
        if (channel && template.channel !== channel) return false;
        if (only === 'risk' && !cannotCarry(template)) return false;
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
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
        <Figure icon={BadgeCheck} label="In the composer" value={counts.active} tone="good" />
        <Figure icon={Siren} label="Backing an automatic alert" value={counts.automatic} tone="info" />
        <Figure
          icon={TriangleAlert}
          label="Registered nowhere — will not carry"
          value={counts.risk}
          tone={counts.risk > 0 ? 'warn' : 'neutral'}
        />
        <Figure icon={EyeOff} label="Hidden from the composer" value={counts.hidden} />
      </div>

      {counts.risk > 0 && (
        <p className="rounded-xl border border-warning/40 bg-warning-subtle px-3.5 py-2.5 text-[11.5px] leading-relaxed text-warning-foreground">
          <span className="font-semibold">
            {counts.risk === 1
              ? 'One SMS or WhatsApp template has no usable registration.'
              : `${counts.risk} SMS or WhatsApp templates have no usable registration.`}
          </span>{' '}
          The SMS company checks the words against the registered message. If they do not match, the message may show as sent and never reach the family. Select the label below to see which messages are affected.
        </p>
      )}

      {/* ── Filters ───────────────────────────────────────────────────────
          Channel is how a school thinks about its templates ("what do we send
          by SMS"), and the two status chips are the questions worth one click:
          which cannot carry, and which are hidden from the composer. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Chip active={channel === null} onClick={() => setChannel(null)} count={templates.length}>
          All channels
        </Chip>
        {COMMUNICATION_CHANNELS.map((value) => (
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
          active={only === 'risk'}
          onClick={() => setOnly(only === 'risk' ? null : 'risk')}
          count={counts.risk}
          tone="warn"
        >
          Cannot carry
        </Chip>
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
              {cannotCarry(t) && (
                <TriangleAlert className="size-3.5 shrink-0 text-warning-strong" aria-label="Cannot carry" />
              )}
              {!t.is_active && <EyeOff className="size-3.5 shrink-0 text-muted-foreground" aria-label="Hidden" />}
            </div>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="shrink-0 font-medium">{COMMUNICATION_CHANNEL_LABELS[t.channel]}</span>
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
        // Fifteen fields under three headings: one narrow column was two and a
        // half screens tall.
        dialogClassName="sm:max-w-2xl"
        toDefaults={(record) => ({
          name: record?.name ?? '',
          title: record?.title ?? '',
          body: record?.body ?? '',
          channel: record?.channel ?? 'notice',
          audience: record?.audience ?? 'all',
          dlt_template_id: record?.dlt_template_id ?? '',
          category: record?.category ?? 'general',
          event_key: record?.event_key ?? '',
          sender_id: record?.sender_id ?? '',
          approval_status: record?.approval_status ?? 'none',
          approval_date: record?.approval_date ?? '',
          approval_note: record?.approval_note ?? '',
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

/**
 * What the registration column used to say, one template at a time. An
 * approved template shows its id, because the id IS the approval.
 */
function registration(template: CommunicationTemplateRow): {
  label: string;
  variant: 'success' | 'warning' | 'destructive' | 'secondary';
} {
  if (!needsApproval(template.channel)) return { label: 'Not needed', variant: 'secondary' };
  if (template.approval_status === 'approved') {
    return template.dlt_template_id
      ? { label: 'Approved', variant: 'success' }
      : { label: 'Approved, but no ID on file', variant: 'destructive' };
  }
  if (template.approval_status === 'rejected') return { label: 'Rejected', variant: 'destructive' };
  if (template.approval_status === 'submitted') return { label: 'Awaiting approval', variant: 'secondary' };
  return { label: 'Not registered', variant: 'warning' };
}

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
  const reg = registration(t);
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
            <Badge variant="outline">{COMMUNICATION_CHANNEL_LABELS[t.channel]}</Badge>
            <Badge variant={reg.variant}>{reg.label}</Badge>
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
            { label: 'Audience', value: COMMUNICATION_AUDIENCE_LABELS[t.audience] },
            { label: 'Module', value: moduleLabel },
            {
              label: 'Automatic alert',
              // An event this build has never heard of still shows its key.
              value: t.event_key ? (event ? event.title : t.event_key) : 'None — composed by hand',
            },
            { label: 'Order', value: String(t.sort_order) },
          ]}
        />

        {needsApproval(t.channel) && (
          <div className="space-y-3 rounded-lg border border-border/60 px-4 py-3">
            <p className="text-xs font-semibold">Registration — SMS & WhatsApp</p>
            <DetailFacts
              facts={[
                { label: 'Sender ID', value: t.sender_id || '—' },
                {
                  label: 'Approval',
                  value: TEMPLATE_APPROVAL_LABELS[t.approval_status] ?? t.approval_status,
                },
                {
                  label: 'DLT / template ID',
                  value: t.dlt_template_id ? <span className="font-mono">{t.dlt_template_id}</span> : '—',
                },
                { label: 'Approved on', value: t.approval_date || '—' },
              ]}
            />
            {t.approval_note && (
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">What the operator said: </span>
                {t.approval_note}
              </p>
            )}
            {cannotCarry(t) && (
              <p className="text-xs text-warning-strong">
                This template has no usable registration. It may show as sent and never reach the family.
              </p>
            )}
          </div>
        )}
      </div>
    </>
  );
}

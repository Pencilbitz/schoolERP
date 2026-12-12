'use client';

import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FileUp,
  Loader2,
  Paperclip,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from '@/components/icon-set';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { notifyActionFailure } from '@/components/feedback/notice';
import {
  saveComplianceDocument,
  deleteComplianceDocument,
  transportDocumentLink,
} from '@/features/transport/actions';
import {
  BAND_LABELS,
  BAND_STYLES,
  DEFAULT_REMINDER_DAYS,
  DOCUMENT_ACCEPT,
  DOCUMENT_MAX_BYTES,
  DOCUMENT_TYPE_LABELS,
  VEHICLE_DOCUMENT_TYPES,
  documentHealth,
  formatFileSize,
  shiftIsoDate,
  todayIso,
} from '@/features/transport/documents';
import { useTransition } from '@/hooks/use-transition';
import { uploadTransportDocument } from '@/lib/supabase/storage';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

export interface VehicleDocumentRow {
  id: string;
  document_type: string;
  document_number: string;
  issue_date: string;
  expiry_date: string;
  reminder_days: number | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  file_mime: string | null;
  notes: string | null;
}

/** The lead times an office reaches for, rather than typing a number. */
const REMINDER_PRESETS = [7, 15, 30, 60, 90];

const TODAY = todayIso;
const IN_A_YEAR = () => shiftIsoDate(todayIso(), 365);

interface DraftFile {
  file: File;
  /** Set once the object is in the bucket. */
  path: string | null;
}

/**
 * A bus's papers.
 *
 * Six certificates make a bus legal to carry children, so the panel is laid
 * out as those six slots rather than as a list of whatever happens to have
 * been entered: a school needs to see the gap where the fitness certificate
 * should be, and a table of three rows shows a tidy three rows.
 */
export function VehicleDocumentsPanel({
  vehicleId,
  schoolId,
  documents,
  canEdit,
}: {
  vehicleId: string;
  schoolId: string;
  documents: VehicleDocumentRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<VehicleDocumentRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VehicleDocumentRow | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Form state
  const [docType, setDocType] = useState('insurance');
  const [docNumber, setDocNumber] = useState('');
  const [issueDate, setIssueDate] = useState(TODAY());
  const [expiryDate, setExpiryDate] = useState(IN_A_YEAR());
  const [reminderDays, setReminderDays] = useState(30);
  const [notes, setNotes] = useState('');
  const [draft, setDraft] = useState<DraftFile | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const byType = useMemo(() => {
    const map = new Map<string, VehicleDocumentRow>();
    for (const doc of documents) map.set(doc.document_type, doc);
    return map;
  }, [documents]);

  /**
   * The six slots, each either filled or a gap. Sorted so the loud ones come
   * first — an expired certificate is the only thing on this card that can
   * stop a bus, so it should never be below the fold.
   */
  const slots = useMemo(() => {
    const rows = VEHICLE_DOCUMENT_TYPES.map((type) => {
      const doc = byType.get(type.value) ?? null;
      const health = doc ? documentHealth(doc.expiry_date, doc.reminder_days ?? 30) : null;
      return { type, doc, health };
    });
    const rank = { expired: 0, expiring_soon: 1, missing: 2, valid: 3 } as const;
    return rows.sort(
      (a, b) => rank[a.health?.band ?? 'missing'] - rank[b.health?.band ?? 'missing'],
    );
  }, [byType]);

  const summary = useMemo(() => {
    let valid = 0;
    let soon = 0;
    let expired = 0;
    for (const doc of documents) {
      const { band } = documentHealth(doc.expiry_date, doc.reminder_days ?? 30);
      if (band === 'expired') expired += 1;
      else if (band === 'expiring_soon') soon += 1;
      else valid += 1;
    }
    return {
      valid,
      soon,
      expired,
      missing: VEHICLE_DOCUMENT_TYPES.length - byType.size,
      withFile: documents.filter((d) => d.file_path).length,
    };
  }, [documents, byType]);

  /** The date the nudge starts, recomputed as the form is typed into. */
  const remindFrom = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) return null;
    return shiftIsoDate(expiryDate, -reminderDays);
  }, [expiryDate, reminderDays]);

  const remindFromIsPast = useMemo(() => {
    if (!remindFrom) return false;
    return remindFrom <= TODAY();
  }, [remindFrom]);

  function resetForm(doc: VehicleDocumentRow | null, presetType?: string) {
    setEditing(doc);
    setDocType(doc?.document_type ?? presetType ?? 'insurance');
    setDocNumber(doc?.document_number ?? '');
    setIssueDate(doc?.issue_date ?? TODAY());
    setExpiryDate(doc?.expiry_date ?? IN_A_YEAR());
    setReminderDays(
      doc?.reminder_days ??
        DEFAULT_REMINDER_DAYS[presetType ?? 'insurance'] ??
        30,
    );
    setNotes(doc?.notes ?? '');
    setDraft(null);
    setDragging(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function openAdd(presetType?: string) {
    const firstGap = VEHICLE_DOCUMENT_TYPES.find((t) => !byType.has(t.value))?.value;
    resetForm(null, presetType ?? firstGap ?? 'insurance');
    setDialogOpen(true);
  }

  function openEdit(doc: VehicleDocumentRow) {
    resetForm(doc);
    setDialogOpen(true);
  }

  /**
   * Changing the type re-suggests that renewal's lead time, but only while the
   * form is a blank one. Silently overwriting a number the clerk typed would
   * be worse than not helping at all.
   */
  function onTypeChange(next: string) {
    setDocType(next);
    if (!editing && !docNumber.trim()) {
      setReminderDays(DEFAULT_REMINDER_DAYS[next] ?? 30);
    }
  }

  async function acceptFile(file: File) {
    if (file.size > DOCUMENT_MAX_BYTES) {
      toast.error(`"${file.name}" is ${formatFileSize(file.size)}. The limit is 10 MB.`);
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!['pdf', 'jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      toast.error('Attach a PDF or an image (JPG, PNG, WEBP).');
      return;
    }

    // Uploaded on selection rather than on save: the bucket write is the slow
    // half, and doing it here means Save is instant and a failed upload is
    // reported while the clerk is still looking at the file they picked.
    setDraft({ file, path: null });
    setUploading(true);
    const { path, error } = await uploadTransportDocument(schoolId, 'vehicle', vehicleId, file);
    setUploading(false);

    if (error || !path) {
      toast.error(error ?? 'The file could not be uploaded.');
      setDraft(null);
      return;
    }
    setDraft({ file, path });
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (uploading) {
      toast.error('Wait for the file to finish uploading.');
      return;
    }
    if (!docNumber.trim()) {
      toast.error('Enter the document number.');
      return;
    }
    if (expiryDate < issueDate) {
      toast.error('The expiry cannot fall before the issue date.');
      return;
    }

    startTransition(async () => {
      const res = await saveComplianceDocument(
        vehicleId,
        'vehicle',
        {
          document_type: docType,
          document_number: docNumber.trim(),
          issue_date: issueDate,
          expiry_date: expiryDate,
          reminder_days: reminderDays,
          notes: notes.trim() || null,
          file_path: draft?.path ?? null,
          file_name: draft?.file.name ?? null,
          file_size: draft?.file.size ?? null,
          file_mime: draft?.file.type ?? null,
        },
        editing?.id,
      );

      if (res.ok) {
        toast.success(editing ? 'Document updated.' : 'Document added.');
        setDialogOpen(false);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'The document could not be saved.' });
      }
    });
  }

  async function openFile(doc: VehicleDocumentRow, disposition: 'view' | 'download') {
    setOpeningId(doc.id);
    const res = await transportDocumentLink(doc.id, disposition);
    setOpeningId(null);
    if (!res.ok) {
      notifyActionFailure(res, { title: 'That file could not be opened.' });
      return;
    }
    window.open(res.data.url, '_blank', 'noopener,noreferrer');
  }

  function handleDelete() {
    if (!deleteTarget) return;
    startTransition(async () => {
      const res = await deleteComplianceDocument(deleteTarget.id);
      if (res.ok) {
        toast.success('Document removed.');
        setDeleteTarget(null);
        router.refresh();
      } else {
        notifyActionFailure(res, { title: 'The document could not be removed.' });
      }
    });
  }

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {/* ── Header: what is on file, and how much of it is in order ───────── */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary/10 text-primary-strong">
            <ShieldCheck className="size-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-foreground">Compliance Documents</h2>
            <p className="text-[11px] text-muted-foreground">
              {byType.size} of {VEHICLE_DOCUMENT_TYPES.length} certificates on file
              {summary.withFile > 0 && ` · ${summary.withFile} scanned`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {summary.expired > 0 && (
            <Badge variant="outline" className={cn('gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold', BAND_STYLES.expired)}>
              <AlertTriangle className="size-3" /> {summary.expired} expired
            </Badge>
          )}
          {summary.soon > 0 && (
            <Badge variant="outline" className={cn('gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold', BAND_STYLES.expiring_soon)}>
              <BellRing className="size-3" /> {summary.soon} renewing
            </Badge>
          )}
          {summary.valid > 0 && (
            <Badge variant="outline" className={cn('gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold', BAND_STYLES.valid)}>
              <CheckCircle2 className="size-3" /> {summary.valid} valid
            </Badge>
          )}
          {summary.missing > 0 && (
            <Badge variant="outline" className={cn('gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold', BAND_STYLES.missing)}>
              {summary.missing} not on file
            </Badge>
          )}

          {canEdit && (
            <Button onClick={() => openAdd()} size="sm" className="h-8 gap-1.5 text-xs font-semibold">
              <Plus className="size-3.5" /> Add document
            </Button>
          )}
        </div>
      </header>

      {/* ── The six slots ─────────────────────────────────────────────────── */}
      <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
        {slots.map(({ type, doc, health }) => {
          const band = health?.band ?? 'missing';

          if (!doc || !health) {
            return (
              <article
                key={type.value}
                className="flex flex-col items-center justify-center gap-2.5 rounded-lg border border-dashed border-border bg-muted/20 p-4 text-center"
              >
                <FileText className="size-5 text-muted-foreground/50" />
                <div>
                  <p className="text-xs font-semibold text-muted-foreground">{type.label}</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground/70">
                    {`Not on file — reminds ${DEFAULT_REMINDER_DAYS[type.value] ?? 30} days ahead once added`}
                  </p>
                </div>
                {canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openAdd(type.value)}
                    className="h-7 gap-1 px-3 text-[11px] font-semibold"
                  >
                    <Plus className="size-3" /> Record it
                  </Button>
                )}
              </article>
            );
          }

          const total = Math.max(
            1,
            Math.round(
              (new Date(doc.expiry_date).getTime() - new Date(doc.issue_date).getTime()) /
                86_400_000,
            ),
          );
          const consumed = Math.min(100, Math.max(0, ((total - health.daysLeft) / total) * 100));

          return (
            <article
              key={type.value}
              className={cn(
                'flex flex-col gap-3 rounded-none border bg-card p-4 transition-colors',
                band === 'expired'
                  ? 'border-destructive/40'
                  : band === 'expiring_soon'
                    ? 'border-amber-500/40'
                    : 'border-border hover:border-border/60',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-start gap-2.5">
                  <FileText
                    className={cn(
                      'mt-0.5 size-4 shrink-0',
                      band === 'expired'
                        ? 'text-destructive'
                        : band === 'expiring_soon'
                          ? 'text-amber-600'
                          : 'text-primary-strong',
                    )}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-foreground">{type.label}</p>
                    <p className="truncate font-mono text-[11px] text-muted-foreground">
                      {doc.document_number}
                    </p>
                  </div>
                </div>
                <Badge
                  variant="outline"
                  className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold', BAND_STYLES[band])}
                >
                  {BAND_LABELS[band]}
                </Badge>
              </div>

              {/* Validity, as a bar — "how much of this certificate is used up" */}
              <div className="space-y-1.5">
                <Progress
                  value={consumed}
                  className={cn(
                    'h-1.5',
                    band === 'expired'
                      ? '[&>*]:bg-destructive'
                      : band === 'expiring_soon'
                        ? '[&>*]:bg-amber-500'
                        : '[&>*]:bg-emerald-500',
                  )}
                />
                <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                  <span className="font-mono">{formatDate(doc.issue_date)}</span>
                  <span
                    className={cn(
                      'font-semibold',
                      band === 'expired'
                        ? 'text-destructive'
                        : band === 'expiring_soon'
                          ? 'text-amber-600'
                          : 'text-muted-foreground',
                    )}
                  >
                    {health.label}
                  </span>
                  <span className="font-mono">{formatDate(doc.expiry_date)}</span>
                </div>
              </div>

              {/* The nudge — the field this screen was missing */}
              <p className="flex items-center gap-1.5 rounded-md bg-muted/40 px-2 py-1.5 text-[10px] text-muted-foreground">
                <BellRing className="size-3 shrink-0" />
                <span className="truncate">
                  Reminder from{' '}
                  <span className="font-mono font-semibold text-foreground">
                    {formatDate(health.remindFrom)}
                  </span>{' '}
                  · {doc.reminder_days ?? 30} days before
                </span>
              </p>

              {/* The scan */}
              {doc.file_path ? (
                <div className="flex items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1.5">
                  <Paperclip className="size-3 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-[10px] font-medium text-foreground">
                    {doc.file_name ?? 'Attachment'}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {formatFileSize(doc.file_size)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="View"
                    disabled={openingId === doc.id}
                    onClick={() => openFile(doc, 'view')}
                    className="size-6 shrink-0 p-0 text-primary-strong"
                  >
                    {openingId === doc.id ? (
                      <Loader2 className="size-3 animate-spin" />
                    ) : (
                      <Eye className="size-3" />
                    )}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="Download"
                    onClick={() => openFile(doc, 'download')}
                    className="size-6 shrink-0 p-0 text-muted-foreground"
                  >
                    <Download className="size-3" />
                  </Button>
                </div>
              ) : (
                <p className="rounded-md border border-dashed border-border/60 px-2 py-1.5 text-[10px] text-muted-foreground">
                  No scan attached
                  {canEdit && ' — open this document to upload one.'}
                </p>
              )}

              {canEdit && (
                <div className="flex items-center justify-end gap-1 border-t border-border/40 pt-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openEdit(doc)}
                    className="h-7 gap-1 px-2 text-[11px] font-semibold text-primary-strong"
                  >
                    <Pencil className="size-3" /> Edit
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setDeleteTarget(doc)}
                    className="h-7 w-7 p-0 text-destructive hover:bg-destructive/10"
                    title="Remove"
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              )}
            </article>
          );
        })}
      </div>

      {/* ── Add / edit ────────────────────────────────────────────────────── */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto text-xs">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit document' : 'Add document'}</DialogTitle>
            <DialogDescription className="text-[11px]">
              Record the certificate, when it lapses, and how much notice you want before it does.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-muted-foreground">Document type *</Label>
              <Select value={docType} onValueChange={onTypeChange} disabled={!!editing}>
                <SelectTrigger className="h-10 text-xs">
                  <SelectValue>{DOCUMENT_TYPE_LABELS[docType] ?? 'Select document…'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {VEHICLE_DOCUMENT_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value} className="text-xs">
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {editing && (
                <p className="text-[10px] text-muted-foreground">
                  The type is fixed once saved, and there is one certificate of each kind per vehicle.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-muted-foreground">Document number *</Label>
              <Input
                value={docNumber}
                onChange={(e) => setDocNumber(e.target.value)}
                placeholder="e.g. IN-98472-A"
                required
                className="h-10 font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-[11px] font-semibold text-muted-foreground">Issue date *</Label>
                <Input
                  type="date"
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  required
                  className="h-10 text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[11px] font-semibold text-muted-foreground">Expiry date *</Label>
                <Input
                  type="date"
                  value={expiryDate}
                  min={issueDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  required
                  className="h-10 text-xs"
                />
              </div>
            </div>

            {/* ── Reminder lead time ───────────────────────────────────────── */}
            <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center gap-1.5">
                <BellRing className="size-3.5 text-primary-strong" />
                <Label className="text-[11px] font-semibold text-foreground">
                  Remind before expiry
                </Label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {REMINDER_PRESETS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setReminderDays(days)}
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors',
                      reminderDays === days
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-card text-muted-foreground hover:border-primary/40',
                    )}
                  >
                    {days}d
                  </button>
                ))}
                <div className="ml-auto flex items-center gap-1.5">
                  <Input
                    type="number"
                    min={0}
                    max={365}
                    value={reminderDays}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setReminderDays(Number.isFinite(next) ? Math.min(365, Math.max(0, next)) : 0);
                    }}
                    className="h-8 w-20 text-center font-mono text-xs"
                  />
                  <span className="text-[11px] text-muted-foreground">days</span>
                </div>
              </div>

              <p
                className={cn(
                  'flex items-center gap-1.5 text-[11px]',
                  remindFromIsPast ? 'text-amber-600' : 'text-muted-foreground',
                )}
              >
                <CalendarClock className="size-3 shrink-0" />
                {remindFrom ? (
                  remindFromIsPast ? (
                    <span>
                      That window has already opened — this document shows as due from{' '}
                      <span className="font-mono font-semibold">{formatDate(remindFrom)}</span>.
                    </span>
                  ) : (
                    <span>
                      Flagged as due for renewal from{' '}
                      <span className="font-mono font-semibold text-foreground">
                        {formatDate(remindFrom)}
                      </span>
                      .
                    </span>
                  )
                ) : (
                  <span>Pick an expiry date to see when the reminder starts.</span>
                )}
              </p>
            </div>

            {/* ── The scan ─────────────────────────────────────────────────── */}
            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-muted-foreground">
                Attach a scan {editing?.file_path && '(replaces the current file)'}
              </Label>

              <input
                ref={fileInputRef}
                type="file"
                accept={DOCUMENT_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void acceptFile(file);
                }}
              />

              {draft ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-border bg-muted/20 p-3">
                  <div
                    className={cn(
                      'flex size-9 shrink-0 items-center justify-center rounded-lg',
                      uploading ? 'bg-muted text-muted-foreground' : 'bg-emerald-500/10 text-emerald-600',
                    )}
                  >
                    {uploading ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-foreground">
                      {draft.file.name}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {formatFileSize(draft.file.size)} ·{' '}
                      {uploading ? 'Uploading…' : 'Ready to attach'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={uploading}
                    onClick={() => {
                      setDraft(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="size-7 shrink-0 p-0 text-muted-foreground"
                    title="Remove"
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => fileInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void acceptFile(file);
                  }}
                  className={cn(
                    'flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed p-6 transition-colors',
                    dragging
                      ? 'border-primary bg-primary/5'
                      : 'border-border hover:border-primary/50 hover:bg-muted/20',
                  )}
                >
                  <div className="flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary-strong">
                    <FileUp className="size-4" />
                  </div>
                  <span className="text-[11px] font-semibold text-foreground">
                    Drop the file here, or click to browse
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    PDF, JPG, PNG or WEBP · up to 10 MB
                  </span>
                </div>
              )}

              {editing?.file_path && !draft && (
                <p className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Paperclip className="size-3" />
                  Currently on file: {editing.file_name ?? 'attachment'} (
                  {formatFileSize(editing.file_size)}). Leave this empty to keep it.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label className="text-[11px] font-semibold text-muted-foreground">Notes</Label>
              <Textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                maxLength={300}
                placeholder="Insurer, agent and inspection centre, and anything else the next renewal needs."
                className="text-xs"
              />
            </div>

            <DialogFooter className="border-t border-border/40 pt-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDialogOpen(false)}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isPending || uploading}
                className="px-5 text-xs font-semibold"
              >
                {isPending ? <Loader2 className="size-4 animate-spin" /> : editing ? 'Save changes' : 'Add document'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Remove this document?"
        description={`"${
          DOCUMENT_TYPE_LABELS[deleteTarget?.document_type ?? ''] ?? 'This certificate'
        }" and any scan attached to it will be deleted. This cannot be undone.`}
        confirmLabel={isPending ? 'Removing…' : 'Remove'}
        destructive
        onConfirm={handleDelete}
      />
    </section>
  );
}

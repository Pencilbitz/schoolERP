'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import {
  Building2,
  CircleCheck,
  ExternalLink,
  Loader2,
  Paperclip,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Upload,
  X,
} from '@/components/icons';
import { ConsoleEmpty, ConsolePanel } from '@/components/console/console-page';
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
import {
  attachApplicationDocument,
  getDocumentLink,
  provisionFromApplication,
  removeDocument,
  reviewApplication,
  submitApplication,
  withdrawApplication,
} from '@/features/platform/onboarding/actions';
import {
  APPLICATION_DOCUMENT_KINDS,
  APPLICATION_DOCUMENT_LABELS,
  STEP_LABELS,
  type ApplicationDetail,
  type OnboardingStep,
} from '@/features/platform/onboarding/types';
import { useTransition } from '@/hooks/use-transition';
import type { ActionResult } from '@/lib/actions/types';
import { toastResult } from '@/lib/forms';
import { subdomainFromCode, TENANT_DOMAIN } from '@/lib/tenant-host';
import { formatDate, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/* -------------------------------------------------------------------------- */
/* The rail                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The sequence, drawn once.
 *
 * Four gates, always in this order, always visible — including the ones already
 * passed. A progress indicator that only shows what is left answers "what now"
 * but not "how did we get here", and the second question is the one asked when
 * somebody inherits an account mid-flight.
 */
const STAGES: { key: string; label: string; steps: OnboardingStep[] }[] = [
  { key: 'details', label: 'Details', steps: ['complete_details'] },
  { key: 'approval', label: 'Application approved', steps: ['await_application_approval'] },
  {
    key: 'order',
    label: 'Purchase order approved',
    steps: ['raise_purchase_order', 'await_purchase_order_approval'],
  },
  { key: 'code', label: 'School code created', steps: ['create_tenant'] },
  { key: 'billing', label: 'Billing', steps: ['live'] },
];

export function StageRail({ step }: { step: OnboardingStep }) {
  const currentIndex = STAGES.findIndex((stage) => stage.steps.includes(step));
  const dead = step === 'rejected' || step === 'closed';
  // `live` sits past the last gate: everything behind it is done.
  const reached = step === 'live' ? STAGES.length - 1 : currentIndex;

  return (
    <ol className="surface-card flex flex-wrap items-center gap-x-2 gap-y-2 p-3 sm:px-5">
      {STAGES.map((stage, index) => {
        const done = !dead && (reached < 0 || index < reached || (step === 'live' && index <= reached));
        const current = !dead && index === reached && step !== 'live';

        return (
          <li key={stage.key} className="flex items-center gap-2">
            <span
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full text-[0.625rem] font-semibold',
                done && 'bg-success/15 text-success-strong',
                current && 'bg-warning/20 text-warning-strong',
                !done && !current && 'bg-muted text-muted-foreground',
              )}
              aria-hidden
            >
              {done ? <CircleCheck className="size-3.5" /> : index + 1}
            </span>
            <span
              className={cn(
                'text-xs font-medium',
                current ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {stage.label}
            </span>
            {index < STAGES.length - 1 && (
              <span className="mx-1 hidden h-px w-6 bg-border sm:block" aria-hidden />
            )}
          </li>
        );
      })}
      {dead && (
        <li className="ml-auto text-xs font-medium text-destructive">{STEP_LABELS[step]}</li>
      )}
    </ol>
  );
}

/* -------------------------------------------------------------------------- */
/* The workspace                                                               */
/* -------------------------------------------------------------------------- */

export function ApplicationWorkspace({
  application,
  canEdit,
  canApprove,
  canCreateTenant,
  canRaiseOrder,
}: {
  application: ApplicationDetail;
  canEdit: boolean;
  canApprove: boolean;
  canCreateTenant: boolean;
  canRaiseOrder: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [reason, setReason] = useState('');

  const step = application.nextStep;

  function run(fn: () => Promise<ActionResult<unknown>>, message: string) {
    startTransition(async () => {
      if (toastResult(await fn(), message)) router.refresh();
    });
  }

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <ConsolePanel
          title="Next step"
          hint={STEP_LABELS[step]}
          module="tenants"
          icon={step === 'live' ? CircleCheck : TriangleAlert}
        >
          <div className="space-y-4">
            {application.reviewNote && (
              <p
                className={cn(
                  'rounded-md border px-3 py-2 text-sm',
                  application.status === 'rejected'
                    ? 'border-destructive/30 bg-destructive/5 text-destructive'
                    : 'border-border bg-muted/40 text-muted-foreground',
                )}
              >
                <span className="font-medium">
                  {application.status === 'rejected' ? 'Rejected' : 'Approved'}
                  {application.reviewedByName ? ` by ${application.reviewedByName}` : ''}
                  {application.reviewedAt ? ` on ${formatDate(application.reviewedAt)}` : ''}:
                </span>{' '}
                {application.reviewNote}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              {(step === 'complete_details' || application.status === 'rejected') && canEdit && (
                <>
                  <Button
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => submitApplication({ applicationId: application.id }),
                        'Sent for approval.',
                      )
                    }
                  >
                    {pending ? (
                      <Loader2 className="size-4 animate-spin" aria-hidden />
                    ) : (
                      <Send className="size-4" aria-hidden />
                    )}
                    Submit for approval
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => withdrawApplication({ applicationId: application.id }),
                        'Application withdrawn.',
                      )
                    }
                  >
                    <X className="size-4" aria-hidden />
                    Withdraw
                  </Button>
                </>
              )}

              {step === 'await_application_approval' &&
                (canApprove ? (
                  <>
                    <Button
                      size="sm"
                      disabled={pending}
                      onClick={() =>
                        run(
                          () =>
                            reviewApplication({
                              applicationId: application.id,
                              approve: true,
                              note: '',
                            }),
                          'Application approved.',
                        )
                      }
                    >
                      {pending ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <ShieldCheck className="size-4" aria-hidden />
                      )}
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => setRejecting(true)}
                    >
                      <X className="size-4" aria-hidden />
                      Reject
                    </Button>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Submitted
                    {application.submittedByName ? ` by ${application.submittedByName}` : ''}
                    {application.submittedAt ? ` on ${formatDate(application.submittedAt)}` : ''}.
                    Approval is someone else’s to give.
                  </p>
                ))}

              {step === 'raise_purchase_order' &&
                (canRaiseOrder ? (
                  <Button asChild size="sm">
                    <Link href={`/master/onboarding/purchase-orders/new?application=${application.id}`}>
                      <Plus className="size-4" aria-hidden />
                      Raise purchase order
                    </Link>
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Approved. A purchase order has to be raised before the school code can exist.
                  </p>
                ))}

              {step === 'await_purchase_order_approval' && application.purchaseOrderId && (
                <Button asChild variant="outline" size="sm">
                  <Link href={`/master/onboarding/purchase-orders/${application.purchaseOrderId}`}>
                    <ExternalLink className="size-4" aria-hidden />
                    Open the purchase order
                  </Link>
                </Button>
              )}

              {step === 'create_tenant' &&
                (canCreateTenant ? (
                  <Button size="sm" onClick={() => setProvisioning(true)}>
                    <Building2 className="size-4" aria-hidden />
                    Create the school code
                  </Button>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Both approvals are complete. Someone with school-create rights now makes the code.
                  </p>
                ))}

              {step === 'live' && application.schoolId && (
                <>
                  <Button asChild size="sm">
                    <Link href={`/master/tenants/${application.schoolId}`}>
                      <Building2 className="size-4" aria-hidden />
                      Open the school account
                    </Link>
                  </Button>
                  {application.purchaseOrderId && (
                    <Button asChild variant="outline" size="sm">
                      <Link href={`/master/onboarding/purchase-orders/${application.purchaseOrderId}`}>
                        <ExternalLink className="size-4" aria-hidden />
                        Purchase order
                      </Link>
                    </Button>
                  )}
                </>
              )}

              {step === 'closed' && (
                <p className="text-sm text-muted-foreground">
                  This order is closed. Its school code has been turned off. To work with this school again, make a new order with a new code.
                </p>
              )}
            </div>
          </div>
        </ConsolePanel>

        <DocumentsPanel application={application} canEdit={canEdit} />
      </div>

      <RejectDialog
        open={rejecting}
        pending={pending}
        reason={reason}
        onReason={setReason}
        onClose={() => setRejecting(false)}
        onConfirm={() =>
          run(() => {
            setRejecting(false);
            return reviewApplication({
              applicationId: application.id,
              approve: false,
              note: reason,
            });
          }, 'Application rejected.')
        }
      />

      <ProvisionDialog
        application={application}
        open={provisioning}
        onClose={() => setProvisioning(false)}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Documents                                                                   */
/* -------------------------------------------------------------------------- */

function DocumentsPanel({
  application,
  canEdit,
}: {
  application: ApplicationDetail;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  // Documents are part of the approved record. Removing one after approval
  // would change what was approved without leaving a trace.
  const locked = !['draft', 'submitted', 'rejected'].includes(application.status);

  function onUpload(formData: FormData) {
    formData.set('applicationId', application.id);
    startTransition(async () => {
      const result = await attachApplicationDocument(formData);
      if (toastResult(result, 'Document attached.')) {
        formRef.current?.reset();
        router.refresh();
      }
    });
  }

  function onOpen(documentId: string) {
    startTransition(async () => {
      const result = await getDocumentLink({ documentId });
      const data = toastResult(result);
      if (data) window.open(data.url, '_blank', 'noopener,noreferrer');
    });
  }

  return (
    <ConsolePanel
      title="Documents"
      hint="Registration, affiliation, PAN and GST, and anything else the approver needs to see."
      module="tenants"
      icon={Paperclip}
    >
      <div className="space-y-4">
        {application.documents.length === 0 ? (
          <ConsoleEmpty
            icon={Paperclip}
            title="Nothing attached yet"
            description="An application cannot be submitted without at least one supporting document."
          />
        ) : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {application.documents.map((doc) => (
              <li key={doc.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    className="truncate text-sm font-medium hover:underline"
                    onClick={() => onOpen(doc.id)}
                  >
                    {doc.label}
                  </button>
                  <p className="truncate text-xs text-muted-foreground">
                    {doc.kindLabel} · {formatDateTime(doc.uploadedAt)}
                    {doc.uploadedByName ? ` · ${doc.uploadedByName}` : ''}
                  </p>
                </div>
                {canEdit && !locked && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${doc.label}`}
                    disabled={pending}
                    onClick={() =>
                      startTransition(async () => {
                        const result = await removeDocument({ documentId: doc.id });
                        if (toastResult(result, 'Document removed.')) router.refresh();
                      })
                    }
                  >
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        {canEdit && !locked && (
          <form ref={formRef} action={onUpload} className="space-y-3 border-t border-border pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="doc-kind">Kind</Label>
                <select
                  id="doc-kind"
                  name="kind"
                  defaultValue="registration_certificate"
                  className="h-9 w-full rounded-md border bg-background px-2 text-sm shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {APPLICATION_DOCUMENT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {APPLICATION_DOCUMENT_LABELS[kind]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="doc-label">Name</Label>
                <Input id="doc-label" name="label" placeholder="Trust registration" required />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="doc-file">File</Label>
              <Input
                id="doc-file"
                name="file"
                type="file"
                required
                accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={pending}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Upload className="size-4" aria-hidden />
              )}
              Attach
            </Button>
          </form>
        )}
      </div>
    </ConsolePanel>
  );
}

/* -------------------------------------------------------------------------- */
/* Dialogs                                                                     */
/* -------------------------------------------------------------------------- */

function RejectDialog({
  open,
  pending,
  reason,
  onReason,
  onClose,
  onConfirm,
}: {
  open: boolean;
  pending: boolean;
  reason: string;
  onReason: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reject this application</DialogTitle>
          <DialogDescription>
            The reason is shown on the application and is what whoever picks it up next will read.
            It is not optional.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={reason}
          onChange={(event) => onReason(event.target.value)}
          placeholder="The GSTIN belongs to a different organisation. Obtain the trust's own certificate."
          rows={3}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={pending || reason.trim().length < 5}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Reject
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Creating the code.
 *
 * Asks for three things and no more: the code (confirmed here because it is
 * permanent from this moment), the administrator who will sign in first, and a
 * password. Everything else is read off the approved application — retyping any
 * of it would be a chance to disagree with what two people signed off.
 */
function ProvisionDialog({
  application,
  open,
  onClose,
}: {
  application: ApplicationDetail;
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    schoolCode: application.proposedCode ?? '',
    subdomain: application.subdomain ?? '',
    adminName: application.principalName ?? application.contactName ?? '',
    adminEmail: application.contactEmail ?? '',
    adminPassword: '',
  });

  function set(key: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function onConfirm() {
    startTransition(async () => {
      const result = await provisionFromApplication({
        applicationId: application.id,
        ...form,
      });
      const data = toastResult(result, 'School created.');
      if (data) {
        onClose();
        router.push(`/master/tenants/${data.tenantId}`);
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Create the school code</DialogTitle>
          <DialogDescription>
            {application.schoolName} is approved and its purchase order
            {application.purchaseOrderNumber ? ` (${application.purchaseOrderNumber})` : ''} is
            approved. This creates the school, its roles and settings, and the first administrator.
            The code is permanent, and this order will never carry another.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="prov-code">School code</Label>
              <Input
                id="prov-code"
                value={form.schoolCode}
                onChange={(event) => set('schoolCode', event.target.value.toUpperCase())}
                placeholder="GREENWOOD"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prov-subdomain">Subdomain</Label>
              <Input
                id="prov-subdomain"
                value={form.subdomain}
                onChange={(event) => set('subdomain', event.target.value.toLowerCase())}
                placeholder={subdomainFromCode(form.schoolCode) ?? 'greenwood'}
              />
              {/* The host it actually produces, so nobody guesses at it. Blank
                  falls back to the code, exactly as the server does. */}
              <p className="text-xs text-muted-foreground">
                {(() => {
                  const effective = form.subdomain || subdomainFromCode(form.schoolCode);
                  return effective
                    ? `${effective}.${TENANT_DOMAIN}${form.subdomain ? '' : ' (from the code)'}`
                    : `This code can't be a web address; the school signs in with its code.`;
                })()}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="prov-admin">Administrator</Label>
            <Input
              id="prov-admin"
              value={form.adminName}
              onChange={(event) => set('adminName', event.target.value)}
              placeholder="R. Meena"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="prov-email">Sign-in email</Label>
              <Input
                id="prov-email"
                type="email"
                value={form.adminEmail}
                onChange={(event) => set('adminEmail', event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="prov-password">Password</Label>
              <Input
                id="prov-password"
                type="password"
                value={form.adminPassword}
                onChange={(event) => set('adminPassword', event.target.value)}
                placeholder="At least 8 characters"
                autoComplete="new-password"
              />
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button onClick={onConfirm} disabled={pending}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Building2 className="size-4" aria-hidden />
            )}
            Create school
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Camera, CheckCircle2, Loader2, Printer, ShieldAlert, UserPlus, FileText, Upload } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { checkExistingVisitor, registerVisitor } from '@/features/front-office/actions';
import {
  registerVisitorSchema,
  VISITOR_ID_PROOF_LABELS,
  VISITOR_ID_PROOF_TYPES,
  type RegisterVisitorInput,
} from '@/features/front-office/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { createClient } from '@/lib/supabase/client';
import { VisitorBadge } from './visitor-badge';
import { WebcamCapture } from '@/components/shared/webcam-capture';

const ID_PROOF_OPTIONS: Option[] = VISITOR_ID_PROOF_TYPES.map((value) => ({
  value,
  label: VISITOR_ID_PROOF_LABELS[value],
}));

type ExistingVisitorInfo = {
  id: string;
  name: string;
  contact: string;
  id_proof_type: string | null;
  id_proof_no: string | null;
  photo_url: string | null;
  last_visit?: { host_id: string | null; check_in_at: string };
};

type SuccessState = {
  visitorId: string;
  logId: string;
  visitorName: string;
  purpose: string;
  hostName: string;
  checkInAt: string;
  badgeNo: string;
  photoUrl: string | null;
};

export function RegisterVisitorForm({
  schoolId,
  hostOptions,
  departmentOptions,
  defaultExpectedDurationMinutes,
}: {
  schoolId: string;
  hostOptions: Option[];
  departmentOptions: Option[];
  defaultExpectedDurationMinutes: number;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [uploading, setUploading] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [webcamOpen, setWebcamOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [existingVisitor, setExistingVisitor] = useState<ExistingVisitorInfo | null>(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);
  const [successData, setSuccessData] = useState<SuccessState | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const form = useForm<RegisterVisitorInput>({
    resolver: zodResolver(registerVisitorSchema),
    defaultValues: {
      name: '',
      contact: '',
      id_proof_type: null,
      id_proof_no: '',
      photo_url: '',
      vehicle_number: '',
      purpose: '',
      host_id: '',
      department_id: '',
      expected_duration_minutes: defaultExpectedDurationMinutes,
    },
  });

  const contact = form.watch('contact');
  const idProofNo = form.watch('id_proof_no');

  // Debounced duplicate check
  useEffect(() => {
    if (!contact && !idProofNo) {
      setExistingVisitor(null);
      return;
    }
    const timer = setTimeout(() => {
      setCheckingDuplicate(true);
      checkExistingVisitor(contact, idProofNo || null).then((result) => {
        setCheckingDuplicate(false);
        if (result.ok && result.data) {
          setExistingVisitor(result.data);
        } else {
          setExistingVisitor(null);
        }
      });
    }, 500);

    return () => clearTimeout(timer);
  }, [contact, idProofNo]);

  async function handlePhoto(file: File) {
    const objectUrl = URL.createObjectURL(file);
    setPreviewUrl(objectUrl);
    setUploading(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'jpg';
      const path = `${schoolId}/${Date.now()}.${extension}`;

      const { error } = await supabase.storage
        .from('visitor-photos')
        .upload(path, file, { upsert: true, cacheControl: '3600' });

      if (error) {
        form.setError('photo_url', { type: 'server', message: error.message });
        return;
      }

      form.setValue('photo_url', path, { shouldDirty: true });   // path, not URL — 0394
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleUseExisting() {
    if (!existingVisitor) return;
    form.setValue('name', existingVisitor.name, { shouldDirty: true });
    form.setValue('contact', existingVisitor.contact, { shouldDirty: true });
    if (existingVisitor.id_proof_type) {
      form.setValue('id_proof_type', existingVisitor.id_proof_type as any, { shouldDirty: true });
    }
    if (existingVisitor.id_proof_no) {
      form.setValue('id_proof_no', existingVisitor.id_proof_no, { shouldDirty: true });
    }
    if (existingVisitor.photo_url) {
      const stored = existingVisitor.photo_url;
      form.setValue('photo_url', stored, { shouldDirty: true });
      // `visitor-photos` is private since 0394, so the stored value is a path
      // and an `<img>` cannot point at it. Signed here for the tile; the form
      // still carries the path, which is what gets saved.
      setPreviewUrl(null);
      void createClient()
        .storage.from('visitor-photos')
        .createSignedUrl(stored, 60 * 60)
        .then(({ data }) => setPreviewUrl(data?.signedUrl ?? null));
    }
    setExistingVisitor(null);
  }

  function onSubmit(values: RegisterVisitorInput) {
    startTransition(async () => {
      const result = await registerVisitor(values);

      if (!result.ok && result.fieldErrors?._blacklist) {
        setBlockedReason(result.fieldErrors._blacklist[0]);
        return;
      }

      if (result.ok) {
        const hostName = hostOptions.find((h) => h.value === result.data.hostId)?.label || 'Unknown Host';
        setSuccessData({
          visitorId: result.data.visitorId,
          logId: result.data.logId,
          visitorName: values.name,
          purpose: result.data.purpose,
          hostName,
          checkInAt: result.data.checkInAt,
          badgeNo: result.data.badgeNo || 'N/A',
          // The badge prints the picture on screen, not the path behind it.
          photoUrl: previewUrl,
        });
      } else {
        handleActionResult(form, result, { successMessage: 'Visitor registered.' });
      }
    });
  }

  if (successData) {
    return (
      <div className="space-y-6">
        <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-8 text-center print:hidden">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-success-subtle text-success mb-4">
            <CheckCircle2 className="size-6" />
          </div>
          <h2 className="text-xl font-semibold mb-2">Visitor Registered Successfully</h2>
          <div className="text-muted-foreground mb-6">Status: On Campus</div>
          
          <div className="grid grid-cols-2 gap-4 max-w-lg mx-auto text-sm text-left bg-surface border rounded-lg p-4 mb-8">
            <div className="text-muted-foreground">Visitor Name</div>
            <div className="font-medium">{successData.visitorName}</div>
            <div className="text-muted-foreground">Badge Number</div>
            <div className="font-medium font-mono">{successData.badgeNo}</div>
            <div className="text-muted-foreground">Host</div>
            <div className="font-medium">{successData.hostName}</div>
            <div className="text-muted-foreground">Purpose</div>
            <div className="font-medium">{successData.purpose}</div>
          </div>

          <div className="flex flex-wrap justify-center gap-3">
            <Button onClick={() => window.print()} className="gap-2">
              <Printer className="size-4" /> Print Badge
            </Button>
            <Button variant="outline" onClick={() => router.push(`/front-office/visitors/${successData.visitorId}`)}>
              <FileText className="size-4 mr-2" /> View Visitor
            </Button>
            <Button variant="outline" onClick={() => {
              form.reset();
              setPreviewUrl(null);
              setSuccessData(null);
            }}>
              <UserPlus className="size-4 mr-2" /> Register Another Visitor
            </Button>
          </div>
        </div>

        {/* Printable Badge Area */}
        <VisitorBadge
          visitorName={successData.visitorName}
          hostName={successData.hostName}
          purpose={successData.purpose}
          badgeNo={successData.badgeNo}
          checkInAt={successData.checkInAt}
          photoUrl={successData.photoUrl}
        />
      </div>
    );
  }

  return (
    <>
      {existingVisitor && (
        <div className="mb-6 rounded-lg border border-info-subtle/50 bg-info-subtle/20 p-4">
          <div className="flex items-start justify-between">
            <div>
              <h3 className="font-medium text-info">Existing visitor found</h3>
              <p className="mt-1 text-sm text-info/80">
                {existingVisitor.name} has visited before. 
                {existingVisitor.last_visit && ` Last visit was with host ${hostOptions.find(h => h.value === existingVisitor.last_visit?.host_id)?.label || 'unknown'} on ${new Date(existingVisitor.last_visit.check_in_at).toLocaleDateString()}.`}
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={handleUseExisting}>
              Use Existing Visitor
            </Button>
          </div>
        </div>
      )}

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
          
          <div className="grid gap-6 lg:grid-cols-2">
            {/* LEFT SIDE: Visitor Information */}
            <div className="space-y-6 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-5">
              <h3 className="font-medium">Visitor Information</h3>
              
              <div className="flex flex-col sm:flex-row gap-6">
                <div className="space-y-3 shrink-0">
                  <div className="relative flex aspect-square w-[150px] items-center justify-center overflow-hidden rounded-lg border border-border bg-surface">
                    {previewUrl ? (
                      <>
                        <img
                          src={previewUrl}
                          alt=""
                          className={`size-full object-cover transition-opacity ${uploading ? 'opacity-50' : 'opacity-100'}`}
                        />
                        {uploading && (
                          <div className="absolute inset-0 flex items-center justify-center">
                            <Loader2 className="size-8 animate-spin text-primary-strong" />
                          </div>
                        )}
                      </>
                    ) : (
                      <Camera className="size-8 text-muted-foreground" aria-hidden />
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    id="visitor-photo"
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) handlePhoto(file);
                    }}
                  />
                  <div className="flex gap-2 w-full">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      disabled={uploading}
                      onClick={() => setWebcamOpen(true)}
                    >
                      <Camera className="size-4 mr-2" aria-hidden />
                      Capture
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      disabled={uploading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploading ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Upload className="size-4 mr-2" aria-hidden />
                      )}
                      Upload
                    </Button>
                  </div>
                </div>
                
                <div className="space-y-4 flex-1">
                  <TextField control={form.control} name="name" label="Visitor Name" required placeholder="Enter visitor full name" />
                  <TextField control={form.control} name="contact" label="Contact Number" required placeholder="Enter contact number" />
                  <SelectField
                    control={form.control}
                    name="id_proof_type"
                    label="ID Proof Type"
                    options={ID_PROOF_OPTIONS}
                    allowClear
                    clearLabel="Select ID proof type"
                  />
                  <TextField control={form.control} name="id_proof_no" label="ID Proof Number" placeholder="Enter ID number" />
                </div>
              </div>
            </div>

            {/* RIGHT SIDE: Visit Information */}
            <div className="space-y-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-5">
              <h3 className="font-medium">Visit Information</h3>
              <TextField
                control={form.control}
                name="purpose"
                label="Purpose of Visit"
                required
                placeholder="e.g. Meeting, Parent Visit, Delivery"
              />
              <SelectField
                control={form.control}
                name="host_id"
                label="Whom to Meet"
                options={hostOptions}
                required
              />
              <SelectField
                control={form.control}
                name="department_id"
                label="Department"
                options={departmentOptions}
                allowClear
                clearLabel="Select department"
              />
              <TextField control={form.control} name="vehicle_number" label="Vehicle Number (Optional)" placeholder="Optional" />
              <TextField
                control={form.control}
                name="expected_duration_minutes"
                label="Expected Visit Duration (minutes)"
                type="number"
                min={5}
                required
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push('/front-office/visitors')}
              disabled={pending}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={pending || uploading || checkingDuplicate}>
              {pending && <Loader2 className="size-4 animate-spin mr-2" aria-hidden />}
              Register & Check In
            </Button>
          </div>
        </form>
      </Form>

      <AlertDialog open={blockedReason !== null} onOpenChange={(open) => !open && setBlockedReason(null)}>
        <AlertDialogContent>
          <AlertDialogHeader icon={ShieldAlert} tone="destructive">
            <AlertDialogTitle>
              Visitor Registration Blocked
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>This visitor matches a blacklist record and cannot be registered.</p>
                <div className="rounded-md border border-destructive/25 bg-destructive-subtle px-3 py-2 text-destructive">
                  <span className="font-semibold block mb-1">Blacklist Reason:</span>
                  {blockedReason}
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setBlockedReason(null)}>Close</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <WebcamCapture
        open={webcamOpen}
        onOpenChange={setWebcamOpen}
        onCapture={handlePhoto}
      />
    </>
  );
}

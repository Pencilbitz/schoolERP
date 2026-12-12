'use client';

import { FileUp, Loader2, Paperclip } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/shared/states';
import { setEnquiryDocument } from '@/features/admission/actions';
import { DOCUMENT_STATUS_LABELS, stageCollectsDocuments } from '@/features/admission/constants';
import { toastResult } from '@/lib/forms';
import { StoredFileLink } from '@/lib/storage/stored-file-link';
import { createClient } from '@/lib/supabase/client';
import type {
  AdmissionDocumentRow,
  AdmissionEnquiryDocumentRow,
  AdmissionEnquiryRow,
  DocumentStatus,
} from '@/types/database';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ACCEPTED = '.pdf,.png,.jpg,.jpeg,.webp';

/**
 * Document collection for one enquiry.
 *
 * The master list is filtered to those that apply to the applicant's class — a
 * document with no class scope applies to every class, matching the reference
 * ERP's `appliesToClass` rule.
 */
export function DocumentsTab({
  enquiry,
  documentMaster,
  enquiryDocuments,
  canEdit,
}: {
  enquiry: AdmissionEnquiryRow;
  documentMaster: AdmissionDocumentRow[];
  enquiryDocuments: AdmissionEnquiryDocumentRow[];
  canEdit: boolean;
}) {
  const applicable = useMemo(
    () =>
      documentMaster.filter(
        (doc) =>
          doc.class_names.length === 0 ||
          (enquiry.class_applied !== null && doc.class_names.includes(enquiry.class_applied)),
      ),
    [documentMaster, enquiry.class_applied],
  );

  const statusByName = useMemo(
    () => new Map(enquiryDocuments.map((doc) => [doc.name, doc])),
    [enquiryDocuments],
  );

  if (!stageCollectsDocuments(enquiry.status)) {
    return (
      <EmptyState
        icon={Paperclip}
        title="Documents open at the application stage"
        description="Move this record to Application to start collecting the required documents."
      />
    );
  }

  if (applicable.length === 0) {
    return (
      <EmptyState
        icon={Paperclip}
        title="No documents set up"
        description="Define the documents to collect under Settings → Admission documents."
      />
    );
  }

  const collected = applicable.filter(
    (doc) => statusByName.get(doc.name)?.status === 'collected',
  ).length;
  const requiredOutstanding = applicable.filter(
    (doc) => doc.is_required && statusByName.get(doc.name)?.status !== 'collected',
  ).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Badge variant="secondary">
          {collected} of {applicable.length} collected
        </Badge>
        {requiredOutstanding > 0 && (
          <Badge variant="destructive">{requiredOutstanding} required outstanding</Badge>
        )}
      </div>

      <Card>
        <CardContent className="p-0">
          <ul className="divide-y">
            {applicable.map((doc) => (
              <DocumentRow
                key={doc.id}
                document={doc}
                enquiryId={enquiry.id}
                schoolScopedPath={`${enquiry.school_id}/${enquiry.id}`}
                record={statusByName.get(doc.name) ?? null}
                canEdit={canEdit}
              />
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

function DocumentRow({
  document,
  enquiryId,
  schoolScopedPath,
  record,
  canEdit,
}: {
  document: AdmissionDocumentRow;
  enquiryId: string;
  schoolScopedPath: string;
  record: AdmissionEnquiryDocumentRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const status: DocumentStatus = record?.status ?? 'pending';

  async function save(nextStatus: DocumentStatus, fileUrl?: string | null) {
    setBusy(true);
    const result = await setEnquiryDocument({
      enquiry_id: enquiryId,
      document_id: document.id,
      name: document.name,
      status: nextStatus,
      file_url: fileUrl ?? record?.file_url ?? null,
    });
    toastResult(result, `${document.name} marked ${DOCUMENT_STATUS_LABELS[nextStatus].toLowerCase()}.`);
    setBusy(false);
    router.refresh();
  }

  async function upload(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast.error('Files must be under 10 MB.');
      return;
    }

    setBusy(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'pdf';
      const safeName = document.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      const path = `${schoolScopedPath}/${safeName}-${Date.now()}.${extension}`;

      const { error } = await supabase.storage.from('admission-docs').upload(path, file);
      if (error) {
        toast.error(error.message);
        return;
      }

      await save('soft_copy', path);   // the path, not a URL — see 0394
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex items-center gap-2 truncate font-medium">
          {document.name}
          {document.is_required && (
            <Badge variant="outline" className="shrink-0 text-[0.65rem]">
              Required
            </Badge>
          )}
        </p>
        <p className="truncate text-xs text-muted-foreground">
          {document.class_names.length > 0
            ? `Applies to ${document.class_names.join(', ')}`
            : 'Applies to all classes'}
          {record?.file_url && ' · file attached'}
        </p>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {record?.file_url && (
          <StoredFileLink bucket="admission-docs" path={record.file_url} variant="ghost">
            View
          </StoredFileLink>
        )}

        {canEdit && (
          <>
            <Input
              ref={inputRef}
              type="file"
              accept={ACCEPTED}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) upload(file);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              aria-label={`Upload ${document.name}`}
            >
              {busy ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <FileUp className="size-3.5" aria-hidden />
              )}
              Upload
            </Button>

            <Select
              value={status}
              disabled={busy}
              onValueChange={(value) => save(value as DocumentStatus)}
            >
              <SelectTrigger size="sm" className="w-36" aria-label={`${document.name} status`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(DOCUMENT_STATUS_LABELS) as DocumentStatus[]).map((value) => (
                  <SelectItem key={value} value={value}>
                    {DOCUMENT_STATUS_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}

        {!canEdit && (
          <Badge variant={status === 'collected' ? 'default' : 'secondary'}>
            {DOCUMENT_STATUS_LABELS[status]}
          </Badge>
        )}
      </div>
    </li>
  );
}

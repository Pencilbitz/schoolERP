'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Info, Loader2, Paperclip, Plus, Trash2, Upload, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import {
  CheckboxField,
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
  type Option,
} from '@/components/shared/form-fields';
import { createIncident, searchStudentsForIncident } from '@/features/discipline/actions';
import { createIncidentSchema, SEVERITIES, SEVERITY_LABELS, type CreateIncidentInput } from '@/features/discipline/schema';
import { StudentPicker, type DisciplineStudent } from '@/features/discipline/student-picker';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { openStoredFile } from '@/lib/storage/stored-file-link';
import { createClient } from '@/lib/supabase/client';
import { initials } from '@/lib/format';

export function IncidentForm({ schoolId, incidentTypeOptions }: { schoolId: string; incidentTypeOptions: Option[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [students, setStudents] = useState<DisciplineStudent[]>([]);
  const [uploading, setUploading] = useState(false);

  const form = useForm<CreateIncidentInput>({
    resolver: zodResolver(createIncidentSchema),
    defaultValues: {
      incident_type_id: '',
      severity: 'minor',
      description: '',
      location: '',
      occurred_at: '',
      student_ids: [],
      witnesses: [],
      attachments: [],
      /*
        Ticked, both of them, and the asymmetry with the database's own
        defaults is deliberate.

        The COLUMN defaults to `visible_to_parents = false`, because its
        default governs the 50 rows filed before 0624 — working notes written
        for a reviewer, which must not become published documents retroactively.
        The FORM defaults to ticked, because an incident written from today
        onwards is written by somebody who can see this box and knows a parent
        will read it. Two different questions, two different answers.
      */
      notify_parents: true,
      visible_to_parents: true,
    },
  });

  const witnessFields = useFieldArray({ control: form.control, name: 'witnesses' });
  const attachments = form.watch('attachments') ?? [];
  const visibleToParents = form.watch('visible_to_parents');

  function addStudent(student: DisciplineStudent) {
    setPickerOpen(false);
    setStudents((previous) => (previous.some((s) => s.id === student.id) ? previous : [...previous, student]));
    const ids = form.getValues('student_ids') ?? [];
    if (!ids.includes(student.id)) {
      form.setValue('student_ids', [...ids, student.id], { shouldValidate: true, shouldDirty: true });
    }
  }

  function removeStudent(id: string) {
    setStudents((previous) => previous.filter((s) => s.id !== id));
    form.setValue(
      'student_ids',
      (form.getValues('student_ids') ?? []).filter((studentId) => studentId !== id),
      { shouldValidate: true, shouldDirty: true },
    );
  }

  async function handleAttachments(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const supabase = createClient();
      const uploaded: CreateIncidentInput['attachments'] = [...(form.getValues('attachments') ?? [])];

      for (const file of Array.from(files)) {
        const extension = file.name.split('.').pop() ?? 'bin';
        const path = `${schoolId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
        const { error } = await supabase.storage
          .from('discipline-attachments')
          .upload(path, file, { upsert: true, cacheControl: '3600' });
        if (error) continue;
        // `url` holds the storage PATH now (0394); readers sign it.
        uploaded.push({ url: path, name: file.name, uploaded_at: new Date().toISOString() });
      }

      form.setValue('attachments', uploaded, { shouldDirty: true });
    } finally {
      setUploading(false);
    }
  }

  function removeAttachment(index: number) {
    form.setValue(
      'attachments',
      attachments.filter((_, i) => i !== index),
      { shouldDirty: true },
    );
  }

  function onSubmit(values: CreateIncidentInput) {
    startTransition(async () => {
      const result = await createIncident(values);
      const data = handleActionResult(form, result, { successMessage: 'Incident reported.' });
      if (data) router.push(`/discipline/incidents/${data.id}`);
    });
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6" noValidate>
        <FieldGroup title="Students Involved" description="Add every student this incident concerns.">
          <div className="sm:col-span-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              {students.map((student) => (
                <span
                  key={student.id}
                  className="flex items-center gap-1.5 rounded-full border border-border bg-card py-1 pr-1 pl-1.5 text-sm"
                >
                  <Avatar size="sm">
                    <AvatarFallback className="text-[10px]">{initials(student.fullName)}</AvatarFallback>
                  </Avatar>
                  {student.fullName}
                  <button
                    type="button"
                    onClick={() => removeStudent(student.id)}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={`Remove ${student.fullName}`}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ))}
              <Button type="button" variant="outline" size="sm" onClick={() => setPickerOpen(true)}>
                <Plus className="size-4" aria-hidden />
                Add Student
              </Button>
            </div>
            {form.formState.errors.student_ids && (
              <p className="text-sm text-destructive">{form.formState.errors.student_ids.message}</p>
            )}
          </div>
        </FieldGroup>

        <FieldGroup title="Incident Information">
          <SelectField
            control={form.control}
            name="incident_type_id"
            label="Incident Type"
            options={incidentTypeOptions}
            required
          />
          <SelectField
            control={form.control}
            name="severity"
            label="Severity"
            required
            options={SEVERITIES.map((value) => ({ value, label: SEVERITY_LABELS[value] }))}
          />
          <TextField control={form.control} name="occurred_at" label="Date & Time" type="datetime-local" required />
          <TextField control={form.control} name="location" label="Location" placeholder="e.g. Playground, Classroom 6B" />
          <TextAreaField
            control={form.control}
            name="description"
            label="Description"
            required
            rows={4}
            className="sm:col-span-3"
            placeholder="Describe what happened"
          />
        </FieldGroup>

        {/*
          Above Witnesses and Attachments, not below them, because it changes
          how the Description is written: a teacher who knows the family will
          read this sentence writes a different sentence. Putting the question
          after the evidence would ask it once the account was already typed.
        */}
        <FieldGroup
          title="The Family"
          description="What the parents of the children involved are told about this."
        >
          <div className="sm:col-span-3 space-y-3">
            <CheckboxField
              control={form.control}
              name="notify_parents"
              label="Send an alert to the parents"
              description="An SMS, email and app notification saying an incident was recorded and asking them to speak to the class teacher. It carries no details. Sent once, now — unticking this later will not recall it."
            />
            <CheckboxField
              control={form.control}
              name="visible_to_parents"
              label="Show this in the parent app"
              description="The family sees the type, date, severity, where it happened, the description below and any action the school records — on their Conduct page, for their own child only. Can be withdrawn later from the incident's page."
            />
            {visibleToParents && (
              <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5 text-sm text-warning-foreground">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>
                  The description is shown to the family exactly as you write it. Do not name the
                  other children involved — each family sees only their own child on this page, and
                  a name typed into the description crosses that line.
                </span>
              </p>
            )}
          </div>
        </FieldGroup>

        <FieldGroup title="Witnesses" description="Optional. Anyone who saw what happened.">
          <div className="sm:col-span-3 space-y-3">
            {witnessFields.fields.map((field, index) => (
              <div key={field.id} className="grid grid-cols-1 gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1fr_2fr_auto]">
                <TextField control={form.control} name={`witnesses.${index}.name`} label="Name" srOnlyLabel placeholder="Witness name" />
                <TextField control={form.control} name={`witnesses.${index}.role`} label="Role" srOnlyLabel placeholder="Student / Staff / Other" />
                <TextField control={form.control} name={`witnesses.${index}.statement`} label="Statement" srOnlyLabel placeholder="What they saw (optional)" />
                <Button type="button" variant="ghost" size="icon" onClick={() => witnessFields.remove(index)} aria-label="Remove witness">
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => witnessFields.append({ name: '', role: '', statement: '' })}
            >
              <Plus className="size-4" aria-hidden />
              Add Witness
            </Button>
          </div>
        </FieldGroup>

        <FieldGroup title="Attachments" description="Optional. Photos or documents as evidence.">
          <div className="sm:col-span-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              {attachments.map((attachment, index) => (
                <span
                  key={`${attachment.url}-${index}`}
                  className="flex items-center gap-1.5 rounded-full border border-border bg-card py-1 pr-1 pl-2.5 text-sm"
                >
                  <Paperclip className="size-3.5 text-muted-foreground" aria-hidden />
                  {/* Signed on the click: `discipline-attachments` is private
                      since 0394 and the chip carries a storage path. */}
                  <button
                    type="button"
                    onClick={() => void openStoredFile('discipline-attachments', attachment.url)}
                    className="max-w-40 truncate hover:underline"
                  >
                    {attachment.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAttachment(index)}
                    className="rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    aria-label={`Remove ${attachment.name}`}
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </span>
              ))}
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-sm hover:bg-accent/40">
              {uploading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Upload className="size-4" aria-hidden />}
              {uploading ? 'Uploading…' : 'Upload file'}
              <input
                type="file"
                multiple
                className="hidden"
                disabled={uploading}
                onChange={(event) => handleAttachments(event.target.files)}
              />
            </label>
          </div>
        </FieldGroup>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={() => router.push('/discipline/incidents')} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending || uploading}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Submit Incident
          </Button>
        </div>
      </form>

      <StudentPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        searchStudents={searchStudentsForIncident}
        onPick={addStudent}
        excludeIds={students.map((s) => s.id)}
      />
    </Form>
  );
}

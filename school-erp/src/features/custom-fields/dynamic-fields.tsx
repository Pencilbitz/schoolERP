'use client';

import type { Control, FieldValues, Path } from 'react-hook-form';

import {
  CheckboxField,
  FieldGroup,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/shared/form-fields';
import type { CustomFieldForForm } from '@/types/database';

/**
 * Renders a school's custom fields as real form controls.
 *
 * `fields` comes from `custom_fields_for_form()`, so `is_required` is the
 * requirement *on this form* — the same field is routinely optional at enquiry
 * and mandatory on the application, and this component neither knows nor needs
 * to know which form it is on.
 *
 * Values bind under `custom_fields.<field_key>`, which is the key the value is
 * filed under in the record's JSONB bag and the path the validation errors are
 * reported on.
 */
export function DynamicCustomFields<TValues extends FieldValues>({
  control,
  fields,
  disabled,
  title = 'Extra information',
  description,
}: {
  control: Control<TValues>;
  fields: CustomFieldForForm[];
  disabled?: boolean;
  title?: string;
  description?: string;
}) {
  if (fields.length === 0) return null;

  return (
    <FieldGroup title={title} description={description} columns={3}>
      {fields.map((field) => {
        const name = `custom_fields.${field.field_key}` as Path<TValues>;
        const shared = {
          control,
          name,
          label: field.label,
          required: field.is_required,
          disabled,
          description: field.help_text ?? undefined,
        };

        switch (field.field_type) {
          case 'multiline':
            return (
              <TextAreaField
                key={field.id}
                {...shared}
                rows={3}
                className="sm:col-span-2 lg:col-span-3"
              />
            );
          case 'number':
            return <TextField key={field.id} {...shared} type="number" inputMode="decimal" />;
          case 'date':
            return <TextField key={field.id} {...shared} type="date" />;
          case 'dropdown':
            return (
              <SelectField
                key={field.id}
                {...shared}
                options={field.options.map((option) => ({ label: option, value: option }))}
                allowClear={!field.is_required}
                clearLabel="Not set"
              />
            );
          case 'boolean':
            return <CheckboxField key={field.id} {...shared} />;
          default:
            return <TextField key={field.id} {...shared} />;
        }
      })}
    </FieldGroup>
  );
}

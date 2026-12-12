'use server';

import { createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import { z } from 'zod';

/**
 * The vocabulary the DATABASE accepts, not a prettier version of it.
 *
 * `asset_verifications` carries check constraints on both of these columns, and
 * this schema used to disagree with every one of their values: Title Case where
 * the constraint wants lower snake_case, plus a `Requires Review` status the
 * constraint has never had. `verification_type` was a bare `z.string()`, so
 * anything at all passed validation and was then refused by the database.
 *
 * Nothing surfaced it because the inserts ran through `(supabase as any)`. The
 * filter UI in `components/fixed-assets/VerificationFilters.tsx` has been using
 * the correct words all along — this file was the only one out of step.
 */
const verificationSchema = z.object({
  fixed_asset_id: z.string().uuid(),
  verification_type: z.enum(['full', 'spot', 'annual', 'audit']),
  status: z.enum(['pending', 'verified', 'discrepancy', 'not_found', 'damaged']),
  expected_location_id: z.string().uuid().nullable(),
  observed_location_id: z.string().uuid().nullable(),
  expected_custodian_id: z.string().uuid().nullable(),
  observed_custodian_id: z.string().uuid().nullable(),
  expected_serial_number: z.string().nullable(),
  observed_serial_number: z.string().nullable(),
  expected_asset_tag: z.string().nullable(),
  observed_asset_tag: z.string().nullable(),
  expected_condition: z.string().nullable(),
  observed_condition: z.string().nullable(),
  notes: z.string().nullable(),
});

export async function createAssetVerification(data: z.infer<typeof verificationSchema>) {
  const session = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  // Insert verification record
  const { data: verification, error: verificationError } = await supabase
    .from('asset_verifications')
    .insert({
      ...data,
      // Both of these are NOT NULL with no default, and neither was being sent:
      // the insert could not have succeeded on any row, ever. It was invisible
      // because this statement used to run through `(supabase as any)`.
      school_id: session.schoolId,
      verified_by: session.userId ?? null,
    })
    .select()
    .single();

  if (verificationError) {
    console.error('Error creating verification:', verificationError);
    return { success: false, error: verificationError.message };
  }

  // Create discrepancies if there are mismatches
  const discrepancies: {
    school_id: string;
    verification_id: string;
    discrepancy_type: string;
    expected_value: string | null;
    observed_value: string | null;
    description: string;
  }[] = [];

  if (data.expected_location_id !== data.observed_location_id) {
    discrepancies.push({
      school_id: session.schoolId,
      verification_id: verification.id,
      discrepancy_type: 'location',
      expected_value: data.expected_location_id,
      observed_value: data.observed_location_id,
      description: 'Location mismatch detected during physical verification.',
    });
  }

  if (data.expected_custodian_id !== data.observed_custodian_id) {
    discrepancies.push({
      school_id: session.schoolId,
      verification_id: verification.id,
      discrepancy_type: 'custodian',
      expected_value: data.expected_custodian_id,
      observed_value: data.observed_custodian_id,
      description: 'Custodian mismatch detected during physical verification.',
    });
  }

  if (data.expected_serial_number !== data.observed_serial_number) {
    discrepancies.push({
      school_id: session.schoolId,
      verification_id: verification.id,
      discrepancy_type: 'serial_number',
      expected_value: data.expected_serial_number,
      observed_value: data.observed_serial_number,
      description: 'Serial number mismatch detected.',
    });
  }

  if (data.expected_asset_tag !== data.observed_asset_tag) {
    discrepancies.push({
      school_id: session.schoolId,
      verification_id: verification.id,
      discrepancy_type: 'asset_tag',
      expected_value: data.expected_asset_tag,
      observed_value: data.observed_asset_tag,
      description: 'Asset tag mismatch detected.',
    });
  }

  if (discrepancies.length > 0) {
    const { error: discrepancyError } = await supabase
      .from('asset_verification_discrepancies')
      .insert(discrepancies);

    if (discrepancyError) {
      console.error('Error creating discrepancies:', discrepancyError);
      return { success: false, error: discrepancyError.message };
    }
  }

  return { success: true, data: verification };
}

'use client';

/**
 * Uploading an inventory image from the browser.
 *
 * The directive is not decoration. This module imports `createClient` from
 * `@/lib/supabase/client`, which is itself `'use client'`, and a SERVER module
 * that imports a value from a client module receives a client-reference proxy
 * rather than the function — it type-checks, it builds, and it fails at run
 * time. G2 flags exactly that. The file was always browser-only (it takes a
 * `File`); this says so.
 */
import { createClient } from '@/lib/supabase/client';

/**
 * An inventory item's photograph.
 *
 * ── Nothing calls this ─────────────────────────────────────────────────────
 * Kept and corrected rather than deleted: `items-workspace.tsx` renders
 * `item.image_url`, so the READ half of the feature is written and waiting for
 * this. Both the bucket and `inventory_items` are empty.
 *
 * Two things were wrong with it and are fixed here so that whoever finishes the
 * feature does not inherit them:
 *
 *   - It wrote to the bucket ROOT, with no `<school_id>/` prefix. Every other
 *     bucket in this application is laid out that way, and it is what the
 *     storage policies read to decide which school an object belongs to (see
 *     `storage_object_school`, 0394). Without the prefix no tenancy check is
 *     possible at all.
 *   - It returned a public URL. `inventory-images` is private since 0398; the
 *     PATH is what gets stored, and `lib/storage/signed` signs it for display.
 */
export async function uploadInventoryImage(
  file: File,
  schoolId: string,
): Promise<{ path: string | null; error: string | null }> {
  try {
    const supabase = createClient();
    const fileExt = file.name.split('.').pop();
    const fileName = `${Math.random().toString(36).substring(2, 15)}_${Date.now()}.${fileExt}`;
    const filePath = `${schoolId}/${fileName}`;

    const { error: uploadError } = await supabase.storage
      .from('inventory-images')
      .upload(filePath, file);

    if (uploadError) {
      return { path: null, error: uploadError.message };
    }

    return { path: filePath, error: null };
  } catch (error) {
    // `catch (error: any)` reads as harmless and is not: a thrown string, or a
    // rejected promise carrying an object with no `message`, becomes
    // `undefined` here and the caller is told the upload succeeded with no URL.
    return { path: null, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Upload a Digital Library file to the private `library-digital` bucket.
 *
 * Returns the storage PATH, not a URL — the bucket is private (0218), so the
 * resource row stores the path and a signed URL is minted per view. Path is
 * `{schoolId}/{uuid}.{ext}`; the object policy re-derives the school segment
 * from the session rather than trusting this string.
 */
export async function uploadLibraryDigitalFile(
  schoolId: string,
  file: File,
): Promise<{ path: string | null; error: string | null }> {
  try {
    const supabase = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'bin';
    const path = `${schoolId}/${crypto.randomUUID()}.${ext}`;

    const { error } = await supabase.storage.from('library-digital').upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });

    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (err) {
    return { path: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Upload a Book cover image / attachment to the private `library-covers`
 * bucket (0220). Returns the storage PATH, not a URL — signed per view.
 */
export async function uploadLibraryCoverFile(
  schoolId: string,
  file: File,
): Promise<{ path: string | null; error: string | null }> {
  try {
    const supabase = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'bin';
    const path = `${schoolId}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from('library-covers').upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });
    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (err) {
    return { path: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Upload a vehicle photo to the private `transport-docs` bucket.
 *
 * Returns the storage PATH, not a URL. The bucket is private (0289) and its
 * object policy re-derives the school segment from the session, so the path is
 * `{schoolId}/vehicles/{vehicleId}/photo-{ts}.{ext}` — school first, because
 * that is the segment the policy checks. The timestamp is kept so a replaced
 * photo never collides with the CDN's copy of the old one.
 */
export async function uploadVehicleImage(
  schoolId: string,
  vehicleId: string,
  file: File,
): Promise<{ path: string | null; error: string | null }> {
  try {
    const supabase = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'jpg';
    const path = `${schoolId}/vehicles/${vehicleId}/photo-${Date.now()}.${ext}`;

    const { error } = await supabase.storage
      .from('transport-docs')
      .upload(path, file, { contentType: file.type || undefined, upsert: true });

    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (err) {
    return { path: null, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Upload a compliance certificate scan to the private `transport-docs` bucket.
 *
 * One object per upload rather than one per document row: a renewal replaces
 * the row's `file_path` and the superseded scan stays where it is, so a school
 * asked for "last year's cover note" after an accident still has it.
 */
export async function uploadTransportDocument(
  schoolId: string,
  ownerType: 'vehicle' | 'driver',
  ownerId: string,
  file: File,
): Promise<{ path: string | null; error: string | null }> {
  try {
    const supabase = createClient();
    const ext = file.name.split('.').pop()?.toLowerCase() ?? 'bin';
    const path = `${schoolId}/${ownerType}s/${ownerId}/docs/${crypto.randomUUID()}.${ext}`;

    const { error } = await supabase.storage.from('transport-docs').upload(path, file, {
      contentType: file.type || undefined,
      upsert: false,
    });

    if (error) return { path: null, error: error.message };
    return { path, error: null };
  } catch (err) {
    return { path: null, error: err instanceof Error ? err.message : String(err) };
  }
}

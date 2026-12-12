'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { requireSession } from '@/lib/auth/session';
import { canEdit } from '@/lib/auth/permissions';
import { inventoryUserSchema, type InventoryUserFormValues } from '../schema';



export async function createInventoryUser(data: InventoryUserFormValues) {
  const session = await requireSession();
  
  if (!canEdit({ role: session.role, permissions: session.permissions }, 'inventory')) {
    return { ok: false, error: 'Unauthorized to create inventory users.' } as const;
  }

  const result = inventoryUserSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: 'Invalid form data.' } as const;
  }

  const supabase = await createClient();

  const { data: user, error } = await supabase
    .from('inventory_users')
    .insert([
      {
        school_id: session.schoolId,
        ...result.data,
      },
    ])
    .select()
    .single();

  if (error) {
    console.error('Error creating inventory user:', error);
    return { ok: false, error: 'Failed to create user.' } as const;
  }

  revalidatePath('/settings/inventory/users');
  return { ok: true, data: user } as const;
}

export async function updateInventoryUser(id: string, data: InventoryUserFormValues) {
  const session = await requireSession();
  
  if (!canEdit({ role: session.role, permissions: session.permissions }, 'inventory')) {
    return { ok: false, error: 'Unauthorized to update inventory users.' } as const;
  }

  const result = inventoryUserSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: 'Invalid form data.' } as const;
  }

  const supabase = await createClient();

  const { data: user, error } = await supabase
    .from('inventory_users')
    .update({
      ...result.data,
    })
    .eq('id', id)
    .eq('school_id', session.schoolId)
    .select()
    .single();

  if (error) {
    console.error('Error updating inventory user:', error);
    return { ok: false, error: 'Failed to update user.' } as const;
  }

  revalidatePath('/settings/inventory/users');
  return { ok: true, data: user } as const;
}

export async function approveInventoryUser(id: string) {
  const session = await requireSession();
  
  if (!canEdit({ role: session.role, permissions: session.permissions }, 'inventory')) {
    return { ok: false, error: 'Unauthorized to approve inventory users.' } as const;
  }

  const supabase = await createClient();

  const { error } = await supabase
    .from('inventory_users')
    .update({ status: 'active' })
    .eq('id', id)
    .eq('school_id', session.schoolId);

  if (error) {
    console.error('Error approving inventory user:', error);
    return { ok: false, error: 'Failed to approve user.' } as const;
  }

  revalidatePath('/settings/inventory/users');
  return { ok: true, data: undefined } as const;
}

export async function deleteInventoryUser(id: string) {
  const session = await requireSession();
  
  if (!canEdit({ role: session.role, permissions: session.permissions }, 'inventory')) {
    return { ok: false, error: 'Unauthorized to delete inventory users.' } as const;
  }

  const supabase = await createClient();

  const { error } = await supabase
    .from('inventory_users')
    .delete()
    .eq('id', id)
    .eq('school_id', session.schoolId);

  if (error) {
    console.error('Error deleting inventory user:', error);
    return { ok: false, error: 'Failed to delete user.' } as const;
  }

  revalidatePath('/settings/inventory/users');
  return { ok: true, data: undefined } as const;
}

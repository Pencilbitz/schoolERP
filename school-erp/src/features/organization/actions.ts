'use server';


import { createCrudActions } from '@/lib/actions/crud';

import { departmentSchema, designationSchema } from '@/features/organization/schema';

// The staff dashboard counts departments with no head, and the leave chain
// editor marks the ones it cannot resolve — both go stale the moment a head is
// named here, so both are revalidated alongside the masters themselves.
const PATHS = ['/settings/departments', '/staff', '/staff/dashboard', '/settings/leave'];

const departmentCrud = createCrudActions({
  table: 'departments',
  page: 'departments',
  schema: departmentSchema,
  revalidate: PATHS,
  label: 'department',
});

const designationCrud = createCrudActions({
  table: 'designations',
  page: 'departments',
  schema: designationSchema,
  revalidate: PATHS,
  label: 'designation',
});

export async function createDepartment(input: unknown) {
  return departmentCrud.create(input);
}

export async function updateDepartment(id: string, input: unknown) {
  return departmentCrud.update(id, input);
}

export async function deleteDepartment(id: string) {
  return departmentCrud.remove(id);
}

export async function createDesignation(input: unknown) {
  return designationCrud.create(input);
}

export async function updateDesignation(id: string, input: unknown) {
  return designationCrud.update(id, input);
}

export async function deleteDesignation(id: string) {
  return designationCrud.remove(id);
}

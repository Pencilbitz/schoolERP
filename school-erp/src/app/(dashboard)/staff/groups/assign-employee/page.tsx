import { redirect } from 'next/navigation';

/** Moved with the groups screen it belongs to — see ../page.tsx. */
export default function AssignEmployeeRedirect() {
  redirect('/settings/staff-group/assign-employee');
}

import { redirect } from 'next/navigation';

import { requirePage } from '@/lib/auth/session';

export default async function LibraryIndexPage() {
  // The library has no menu row, so the page names its own grant here.
  await requirePage('library');
  redirect('/library/dashboard');
}

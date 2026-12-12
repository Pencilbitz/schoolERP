import type { Metadata } from 'next';
import { TemplateSettingsClient } from './template-settings-client';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Inventory Template Settings' };

export default async function InventoryTemplateSettingsPage() {
  await requirePage('inventory');
  return <TemplateSettingsClient />;
}

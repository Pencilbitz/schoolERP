import type { Metadata } from 'next';
import { requirePage } from '@/lib/auth/session';
import { PhysicalVerificationForm } from '@/components/fixed-assets/PhysicalVerificationForm';
import { Button } from '@/components/ui/button';
import { Box } from '@/components/icon-set';

export const metadata: Metadata = { title: 'Start Verification | Fixed Assets' };

export default async function StartAssetVerificationPage() {
  await requirePage('inventory');

  return (
    <div className="flex flex-col max-w-4xl gap-6 p-6 mx-auto">
      {/* Header */}
      <div className="flex flex-col gap-4">
        
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Start Asset Verification</h1>
          <p className="text-muted-foreground">
            Verify physical assets against the asset register.
          </p>
        </div>
      </div>

      {/* Asset Selection Placeholder */}
      <div className="p-4 border rounded-none bg-card flex items-center justify-between">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-primary/10 rounded-full">
            <Box className="w-6 h-6 text-primary-strong" />
          </div>
          <div>
            <h3 className="font-semibold">Selected Asset</h3>
            <p className="text-sm text-muted-foreground">FA-000124 • Dell Latitude 5440</p>
          </div>
        </div>
        <Button variant="outline">Change Asset</Button>
      </div>

      {/* Form */}
      <PhysicalVerificationForm />
    </div>
  );
}

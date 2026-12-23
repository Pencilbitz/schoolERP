'use client';

import { CreditCard } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  savePartnerKey,
  testPartnerKey,
  type PartnerKeyView,
} from '@/features/platform/integrations/partner-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * The SchoolDemo Razorpay partner key (0721).
 *
 * Entered once. A school's payment account reaches its own Razorpay account
 * with it when the account's Connection is "SchoolDemo partner key" — set
 * per account under Tenants → (school) → Payment accounts.
 */
export function PartnerKeyCard({ partner }: { partner: PartnerKeyView }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    key_id: partner.keyId,
    mode: partner.mode,
    key_secret: '',
    webhook_secret: '',
    is_enabled: partner.isEnabled,
  });

  const stored = (key: string) => partner.secretsSet.includes(key);

  function save() {
    startTransition(async () => {
      const result = await savePartnerKey({
        ...form,
        key_secret: form.key_secret || null,
        webhook_secret: form.webhook_secret || null,
      });
      if (toastResult(result, 'Partner key saved.')) {
        setForm((prev) => ({ ...prev, key_secret: '', webhook_secret: '' }));
        router.refresh();
      }
    });
  }

  function test() {
    startTransition(async () => {
      const result = await testPartnerKey();
      toastResult(result, result.ok ? result.data.detail : undefined);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <CreditCard className="size-4" aria-hidden />
            Razorpay partner key
          </CardTitle>
          <div className="flex gap-2">
            <Badge variant={partner.isEnabled ? 'default' : 'secondary'}>
              {partner.isEnabled ? 'On' : 'Off'}
            </Badge>
            {partner.verifiedAt && !partner.lastError && (
              <Badge variant="outline">Verified</Badge>
            )}
            <Badge variant="outline">
              {partner.accountsUsing} account{partner.accountsUsing === 1 ? '' : 's'} using it
            </Badge>
          </div>
        </div>
        <CardDescription>
          VisionBitz&rsquo;s partner credentials. A school&rsquo;s payment account set to
          &ldquo;VisionBitz partner key&rdquo; uses these, with that school&rsquo;s own Razorpay
          account id, so the money settles to the school. Webhook URL for the partner dashboard:{' '}
          {/* One unbroken 349px word: on a phone it pushed the card 12px past
              the screen. It may break anywhere instead. */}
          <span className="break-all">https://www.schooldemo.com/api/payments/razorpay</span>
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {partner.lastError && (
          <p className="rounded-md border border-destructive/40 bg-destructive-subtle px-3 py-2 text-sm text-destructive">
            {partner.lastError}
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="pk-key">Key ID</Label>
            <Input
              id="pk-key"
              value={form.key_id}
              placeholder="rzp_live_…"
              onChange={(event) => setForm((prev) => ({ ...prev, key_id: event.target.value.trim() }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pk-mode">Mode</Label>
            <Select
              value={form.mode}
              onValueChange={(value) => setForm((prev) => ({ ...prev, mode: value as 'test' | 'live' }))}
            >
              <SelectTrigger id="pk-mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="live">Live</SelectItem>
                <SelectItem value="test">Test</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pk-secret">Key secret{stored('key_secret') && ' — stored'}</Label>
            <Input
              id="pk-secret"
              type="password"
              autoComplete="new-password"
              value={form.key_secret}
              placeholder={stored('key_secret') ? 'Leave blank to keep' : ''}
              onChange={(event) => setForm((prev) => ({ ...prev, key_secret: event.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="pk-webhook">
              Webhook secret{stored('webhook_secret') && ' — stored'}
            </Label>
            <Input
              id="pk-webhook"
              type="password"
              autoComplete="new-password"
              value={form.webhook_secret}
              placeholder={stored('webhook_secret') ? 'Leave blank to keep' : ''}
              onChange={(event) => setForm((prev) => ({ ...prev, webhook_secret: event.target.value }))}
            />
          </div>

          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch
              id="pk-enabled"
              checked={form.is_enabled}
              onCheckedChange={(value) => setForm((prev) => ({ ...prev, is_enabled: value }))}
            />
            <Label htmlFor="pk-enabled" className="font-normal">
              Let partner-connected accounts take payments
            </Label>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={save} disabled={pending || !form.key_id}>
            Save partner key
          </Button>
          <Button variant="outline" onClick={test} disabled={pending || !stored('key_secret')}>
            Test with Razorpay
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

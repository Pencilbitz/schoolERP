'use client';

import { CheckCircle2, Clock, ExternalLink, RefreshCw, XCircle } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { WhatsappTemplate } from '@/lib/messaging/springedge-whatsapp-templates';

/**
 * Spring Edge's API only reads templates (POST and DELETE answer 405,
 * 2026-12-10), so they are written and deleted in its portal and only
 * listed here.
 */
const SPRING_EDGE_PORTAL = 'https://web.springedge.com';

const STATUS: Record<string, { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary'; icon: typeof Clock }> = {
  APPROVED: { label: 'Approved', variant: 'success', icon: CheckCircle2 },
  PENDING: { label: 'Waiting for approval', variant: 'warning', icon: Clock },
  IN_APPEAL: { label: 'In appeal', variant: 'warning', icon: Clock },
  REJECTED: { label: 'Rejected', variant: 'destructive', icon: XCircle },
  PAUSED: { label: 'Paused', variant: 'destructive', icon: XCircle },
  DISABLED: { label: 'Disabled', variant: 'destructive', icon: XCircle },
  DELETED: { label: 'Deleted', variant: 'secondary', icon: XCircle },
};

/** Meta's rejection codes, in words a school operator can act on. */
const REASONS: Record<string, string> = {
  INVALID_FORMAT: 'The format is not allowed — check the blanks and that it does not start or end with one.',
  TAG_CONTENT_MISMATCH: 'The wording does not fit the category chosen. Try Utility or Marketing instead.',
  ABUSIVE_CONTENT: 'WhatsApp judged the wording abusive or against its policy.',
  PROMOTIONAL: 'It reads as promotional. Submit it as Marketing.',
  SCAM: 'WhatsApp judged it as possibly misleading.',
  INCORRECT_CATEGORY: 'The category does not match the wording.',
};

const blanksIn = (body: string | null) =>
  new Set([...(body ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;

/**
 * Communication → New Message puts the whole message into `{{1}}` and sends
 * nothing else (see `sendViaMeta`), so only a one-blank template with no
 * button can carry it.
 */
const fitsNewMessage = (t: WhatsappTemplate) =>
  t.category !== 'AUTHENTICATION' && t.buttons.length === 0 && blanksIn(t.body) === 1;

/** The message as a parent would see it. */
function Preview({ template }: { template: WhatsappTemplate }) {
  return (
    <div className="rounded-lg bg-[#e5ddd5] p-3 dark:bg-muted">
      <div className="max-w-sm rounded-lg rounded-tl-none bg-white p-3 text-sm text-neutral-900 shadow-sm dark:bg-card dark:text-foreground">
        {template.header && <p className="mb-1 font-semibold">{template.header}</p>}
        <p className="whitespace-pre-wrap break-words">{template.body}</p>
        {template.footer && <p className="mt-2 text-xs text-neutral-500">{template.footer}</p>}
        {template.buttons.length > 0 && (
          <div className="mt-2 divide-y border-t text-center text-sm text-sky-600">
            {template.buttons.map((button) => (
              <p key={button} className="py-1.5">{button}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function WhatsappTemplatesManager({
  templates,
  defaultTemplate,
}: {
  templates: WhatsappTemplate[];
  defaultTemplate: string | null;
}) {
  const router = useRouter();
  const [filter, setFilter] = useState<'all' | 'APPROVED' | 'PENDING' | 'REJECTED'>('all');

  const shown = templates.filter((t) =>
    filter === 'all'
      ? true
      : filter === 'PENDING'
        ? t.status === 'PENDING' || t.status === 'IN_APPEAL'
        : t.status === filter,
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div className="space-y-1.5">
            <CardTitle>Add or delete a template on Spring Edge</CardTitle>
            <CardDescription>
              Spring Edge only lets this page read templates. Create or delete them on the Spring Edge
              website, then press Check status again to see them here.
            </CardDescription>
            <CardDescription>
              For Communication → New Message, a template needs exactly one blank, {'{{1}}'}, and no
              buttons. The whole message goes into that blank. For example: Utility,{' '}
              <span className="font-mono">Dear Parent, {'{{1}}'} - School office</span>. Then set its name
              as the template on Integrations → WhatsApp.
            </CardDescription>
          </div>
          <Button size="sm" asChild>
            <a href={SPRING_EDGE_PORTAL} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" aria-hidden /> Open Spring Edge
            </a>
          </Button>
        </CardHeader>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
          {(['all', 'APPROVED', 'PENDING', 'REJECTED'] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={filter === value ? 'default' : 'outline'}
              onClick={() => setFilter(value)}
            >
              {value === 'all' ? `All (${templates.length})` : STATUS[value].label}
            </Button>
          ))}
        </div>
        <Button size="sm" variant="outline" onClick={() => router.refresh()}>
          <RefreshCw className="size-4" aria-hidden /> Check status again
        </Button>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-card border border-card-border bg-card p-8 text-center text-sm text-muted-foreground">
          {templates.length === 0 ? 'No templates on this account yet.' : 'No templates with this status.'}
        </p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((template) => {
            const status = STATUS[template.status] ?? { label: template.status, variant: 'secondary' as const, icon: Clock };
            const Icon = status.icon;
            const reason = template.rejectedReason;
            return (
              <Card key={`${template.name}-${template.language}`} className="flex flex-col">
                <CardHeader className="space-y-2 pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="break-all font-mono text-sm">{template.name}</CardTitle>
                    <Badge variant={status.variant} className="shrink-0 gap-1">
                      <Icon className="size-3.5" aria-hidden /> {status.label}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="outline">{template.language}</Badge>
                    {template.category && <Badge variant="secondary">{template.category.toLowerCase()}</Badge>}
                    {defaultTemplate === template.name && <Badge variant="info">Default for schools</Badge>}
                    {fitsNewMessage(template) && <Badge variant="info">Fits New Message</Badge>}
                  </div>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col gap-3">
                  <Preview template={template} />
                  {template.status === 'REJECTED' && (
                    <div className="rounded-md border border-destructive/40 bg-destructive-subtle p-3 text-sm text-destructive">
                      <p className="font-medium">Why it was rejected</p>
                      <p className="mt-1">
                        {reason ? REASONS[reason.toUpperCase()] ?? reason : 'WhatsApp did not give a reason.'}
                      </p>
                      <p className="mt-1 text-xs opacity-80">Fix the wording on Spring Edge and submit it again under a new name.</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

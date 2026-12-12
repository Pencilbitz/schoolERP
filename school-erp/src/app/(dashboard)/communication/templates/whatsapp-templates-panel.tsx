'use client';

import { Badge } from '@/components/ui/badge';
import type { SchoolWhatsappTemplates } from '@/features/platform/whatsapp-templates/queries';
import type { WhatsappTemplate } from '@/lib/messaging/springedge-whatsapp-templates';

import { DetailFacts, DetailHeader, MessageBody, TemplateSplit } from './template-split';

const CATEGORY: Record<string, string> = {
  UTILITY: 'Utility',
  MARKETING: 'Marketing',
  AUTHENTICATION: 'Authentication',
};

const blanksIn = (body: string | null) =>
  new Set([...(body ?? '').matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size;

/**
 * The approved WhatsApp templates on the shared account, as one school sees
 * them. Read-only: the company writes them in Spring Edge's portal and WhatsApp
 * approves them. A school picks one when it sends a WhatsApp message.
 */
export function WhatsappTemplatesPanel({ data }: { data: SchoolWhatsappTemplates }) {
  if (data.kind !== 'shared') {
    return (
      <div className="rounded-none border border-dashed border-border bg-card px-4 py-10 text-center">
        <p className="text-sm font-medium">
          {data.kind === 'own' ? 'Your school has its own WhatsApp account' : 'No WhatsApp templates to show'}
        </p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          {data.kind === 'own'
            ? 'Your WhatsApp messages go out on your own number, so they use the templates approved on that account, not the shared ones.'
            : data.reason}
        </p>
      </div>
    );
  }

  // Name + language is the template's identity on WhatsApp; Meta's id may be missing.
  const items = data.templates.map((t) => ({ ...t, id: t.id ?? `${t.name}:${t.language}` }));

  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-info/30 bg-info-subtle px-3.5 py-2.5 text-[12px] leading-relaxed text-info-strong">
        WhatsApp templates approved on the shared WhatsApp account. Your school can send any of
        these. The company adds new ones; WhatsApp must approve them before they show here.
      </p>

      <TemplateSplit
        items={items}
        searchText={(t) => `${t.name} ${t.header ?? ''} ${t.body ?? ''} ${t.footer ?? ''}`}
        empty={
          <>
            <p className="text-sm font-medium">No approved WhatsApp templates yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              When WhatsApp approves a template on the shared account, it will appear here.
            </p>
          </>
        }
        renderItem={(t) => (
          <>
            <p className="truncate font-mono text-[13px] font-medium">{t.name}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{t.body}</p>
          </>
        )}
        renderDetail={(t) => <WhatsappDetail template={t} />}
      />
    </div>
  );
}

function WhatsappDetail({ template: t }: { template: WhatsappTemplate }) {
  const blanks = blanksIn(t.body);
  return (
    <>
      <DetailHeader
        title={t.name}
        badges={
          <>
            <Badge variant="outline">WhatsApp</Badge>
            <Badge variant="success">Approved</Badge>
            {t.category && <Badge variant="secondary">{CATEGORY[t.category] ?? t.category}</Badge>}
          </>
        }
      />
      <div className="space-y-5 px-5 py-4">
        {/* A chat bubble, the way a parent would see it. */}
        <div className="max-w-md rounded-2xl rounded-tl-sm bg-success-subtle px-4 py-3 text-sm leading-relaxed shadow-xs">
          {t.header && <p className="mb-1 font-semibold">{t.header}</p>}
          <p className="whitespace-pre-line break-words">{t.body}</p>
          {t.footer && <p className="mt-2 text-xs text-muted-foreground">{t.footer}</p>}
          {t.buttons.length > 0 && (
            <div className="mt-3 space-y-1 border-t border-border/60 pt-2">
              {t.buttons.map((button) => (
                <p key={button} className="text-center text-xs font-medium text-info-strong">
                  {button}
                </p>
              ))}
            </div>
          )}
        </div>
        {!t.body && <MessageBody>This template has no text body.</MessageBody>}
        <DetailFacts
          facts={[
            { label: 'Language', value: t.language || '—' },
            { label: 'Category', value: CATEGORY[t.category] ?? (t.category || '—') },
            { label: 'Parts to fill in', value: blanks === 0 ? 'None' : String(blanks) },
            { label: 'Buttons', value: t.buttons.length === 0 ? 'None' : String(t.buttons.length) },
          ]}
        />
      </div>
    </>
  );
}

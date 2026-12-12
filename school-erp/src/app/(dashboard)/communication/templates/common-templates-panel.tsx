'use client';

import { Copy, Loader2, Send } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { countDltBlanks } from '@/features/communication/blanks';
import { copyCommonSmsTemplate } from '@/features/communication/common-template-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { PlatformSmsTemplateRow } from '@/types/database';

import { DetailFacts, DetailHeader, MessageBody, TemplateSplit } from './template-split';

/**
 * The company's SMS wording, as one school sees it (0638): the Default tab.
 *
 * Read-only: the wording is approved on the company header and only the
 * platform changes it. What a school can do depends on the header it sends as.
 *
 *  - On the company header: "Use" opens the composer with the words in place,
 *    and only the {#var#} parts are filled in.
 *  - On its own header: the words would be refused, so the panel says so and
 *    offers a copy to register under the school's own header instead.
 *
 * Always shown, even to a school on its own header, so the tab is never a
 * blank: the copy is the way in.
 */
export function CommonTemplatesPanel({
  templates,
  header,
  companyHeader,
  onCompanyHeader,
  canEdit,
}: {
  templates: PlatformSmsTemplateRow[];
  /** What this school's SMS go out as. */
  header: string | null;
  companyHeader: string | null;
  onCompanyHeader: boolean;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [copying, setCopying] = useState<string | null>(null);

  function copy(id: string) {
    setCopying(id);
    startTransition(async () => {
      const result = await copyCommonSmsTemplate(id);
      setCopying(null);
      if (
        toastResult(
          result,
          'Copied to your templates as a draft. Register it under your sender, then enter its DLT ID.',
        )
      ) {
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      <p
        className={
          onCompanyHeader
            ? 'rounded-xl border border-info/30 bg-info-subtle px-3.5 py-2.5 text-[12px] leading-relaxed text-info-strong'
            : 'rounded-xl border border-warning/40 bg-warning-subtle px-3.5 py-2.5 text-[12px] leading-relaxed text-warning-foreground'
        }
      >
        {onCompanyHeader
          ? `Approved SMS wording on the company sender${companyHeader ? ` ${companyHeader}` : ''}. Your school sends as ${header}, so these are ready to use. Fill in the {#var#} parts and send.`
          : `Approved on the company sender${companyHeader ? ` ${companyHeader}` : ''}. Your school sends as ${header ?? 'its own sender'}, so this wording would be refused. Copy one to your school templates and register it under your own sender.`}
      </p>

      <TemplateSplit
        items={templates}
        searchText={(t) => `${t.name} ${t.title} ${t.body} ${t.dlt_template_id}`}
        empty={
          <>
            <p className="text-sm font-medium">No default templates yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              The company has not added any common SMS templates yet.
            </p>
          </>
        }
        renderItem={(t) => (
          <>
            <p className="truncate text-sm font-medium">{t.name}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{t.body}</p>
          </>
        )}
        renderDetail={(t) => {
          const blanks = countDltBlanks(t.body);
          return (
            <>
              <DetailHeader
                title={t.name}
                subtitle={t.title}
                badges={
                  <>
                    <Badge variant="outline">SMS</Badge>
                    <Badge variant="success">Approved</Badge>
                  </>
                }
                actions={
                  canEdit &&
                  (onCompanyHeader ? (
                    <Button asChild size="sm">
                      <Link href={`/communication/compose?template=${t.id}`}>
                        <Send className="size-4" aria-hidden />
                        Use
                      </Link>
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => copy(t.id)} disabled={pending}>
                      {copying === t.id ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Copy className="size-4" aria-hidden />
                      )}
                      Copy to my templates
                    </Button>
                  ))
                }
              />
              <div className="space-y-5 px-5 py-4">
                <MessageBody>{t.body}</MessageBody>
                <DetailFacts
                  facts={[
                    { label: 'Sender', value: companyHeader ?? '—' },
                    { label: 'DLT template ID', value: <span className="font-mono">{t.dlt_template_id}</span> },
                    {
                      label: 'Parts to fill in',
                      value: blanks === 0 ? 'None' : String(blanks),
                    },
                    {
                      label: 'Can your school send it?',
                      value: onCompanyHeader ? 'Yes' : 'No — copy it and register under your sender',
                    },
                  ]}
                />
              </div>
            </>
          );
        }}
      />
    </div>
  );
}

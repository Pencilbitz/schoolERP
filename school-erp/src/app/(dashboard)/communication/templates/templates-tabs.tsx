'use client';

import { Building2, MessageCircle, MessageSquareText } from '@/components/icon-set';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export const TEMPLATE_TABS = ['default', 'school', 'whatsapp'] as const;
export type TemplateTab = (typeof TEMPLATE_TABS)[number];

/**
 * Default (the company's SMS wording), School (the school's own) and WhatsApp.
 * All three always show, even empty, so a school can see what exists and why
 * it does or does not apply. The open tab is kept in `?tab=` so a link or a
 * refresh lands on it.
 */
export function TemplatesTabs({
  initial,
  counts,
  defaultTab,
  schoolTab,
  whatsappTab,
}: {
  initial: TemplateTab;
  counts: Record<TemplateTab, number | null>;
  defaultTab: ReactNode;
  schoolTab: ReactNode;
  whatsappTab: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  function change(value: string) {
    const next = new URLSearchParams(params.toString());
    next.set('tab', value);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  const label = (text: string, count: number | null) => (
    <>
      {text}
      {count !== null && <span className="text-xs tabular-nums opacity-60">{count}</span>}
    </>
  );

  return (
    <Tabs defaultValue={initial} onValueChange={change}>
      <TabsList className="h-auto w-full flex-wrap sm:w-fit">
        <TabsTrigger value="default">
          <MessageSquareText aria-hidden />
          {label('Default templates', counts.default)}
        </TabsTrigger>
        <TabsTrigger value="school">
          <Building2 aria-hidden />
          {label('School templates', counts.school)}
        </TabsTrigger>
        <TabsTrigger value="whatsapp">
          <MessageCircle aria-hidden />
          {label('WhatsApp templates', counts.whatsapp)}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="default">{defaultTab}</TabsContent>
      <TabsContent value="school">{schoolTab}</TabsContent>
      <TabsContent value="whatsapp">{whatsappTab}</TabsContent>
    </Tabs>
  );
}

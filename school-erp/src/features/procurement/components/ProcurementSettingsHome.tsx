'use client';

import Link from 'next/link';
import { Hash, UserCheck, ShoppingCart, CalendarClock, ChevronRight } from '@/components/icon-set';
import { Card, CardContent } from '@/components/ui/card';

const SETTINGS_CARDS = [
  {
    id: 'auto-numbering',
    title: 'Auto-Numbering',
    description: 'Number formats for quotations, purchase orders, GRNs and returns',
    icon: Hash,
    href: '/procurement/settings/auto-numbering',
    color: 'text-emerald-600',
    bgColor: 'bg-emerald-50',
    actionText: 'Configure',
  },
  {
    id: 'approver-settings',
    title: 'Approver Settings',
    description: 'Turn quotation and PO approval on or off, and who approves them',
    icon: UserCheck,
    href: '/procurement/settings/approvers',
    color: 'text-red-500',
    bgColor: 'bg-red-50',
  },
  {
    id: 'purchase-configuration',
    title: 'Purchase Settings',
    description: 'Default tax, rounding and terms applied to new purchase orders',
    icon: ShoppingCart,
    href: '/procurement/settings/purchase-configuration',
    color: 'text-blue-600',
    bgColor: 'bg-blue-50',
  },
  {
    id: 'transaction-date',
    title: 'Transaction Date Settings',
    description: 'How far back a GRN, issue or transfer may be back-dated',
    icon: CalendarClock,
    href: '/procurement/settings/transaction-date',
    color: 'text-amber-500',
    bgColor: 'bg-amber-50',
  },
];

export function ProcurementSettingsHome() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4 gap-4">
      {SETTINGS_CARDS.map((card) => {
        const Icon = card.icon;
        return (
          <Link href={card.href} key={card.id} className="block group outline-none">
            <Card className="h-full transition-all hover:shadow-md hover:border-slate-300 group-focus:ring-2 group-focus:ring-blue-500">
              <CardContent className="p-5 flex flex-col h-full">
                <div className="flex items-start justify-between mb-4">
                  <div className={`p-2.5 rounded-lg ${card.bgColor}`}>
                    <Icon className={`h-5 w-5 ${card.color}`} />
                  </div>
                  <ChevronRight className="h-5 w-5 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100 -mr-1" />
                </div>
                <div className="space-y-1.5 flex-1">
                  <h3 className="font-semibold text-slate-900 group-hover:text-blue-600 transition-colors">
                    {card.title}
                  </h3>
                  <p className="text-sm text-slate-500 leading-snug">
                    {card.description}
                  </p>
                </div>
                {card.actionText && (
                  <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between text-sm font-medium text-blue-600">
                    {card.actionText}
                  </div>
                )}
              </CardContent>
            </Card>
          </Link>
        );
      })}
    </div>
  );
}

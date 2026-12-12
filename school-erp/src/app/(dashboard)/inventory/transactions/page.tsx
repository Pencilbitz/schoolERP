import type { Metadata } from 'next';
import Link from 'next/link';
import { BookUser, HandCoins, PackagePlus, ShoppingCart, Store, Truck } from '@/components/icon-set';

export const metadata: Metadata = { title: 'Transactions' };

const TRANSACTIONS_MENU = [
  {
    title: 'Purchase Order',
    href: '/purchases',
    icon: PackagePlus,
  },
  {
    title: 'Goods Receipt Note',
    href: '/purchases/grn',
    icon: Truck,
  },
  {
    title: 'Purchase',
    href: '/purchases',
    icon: ShoppingCart,
  },
  {
    title: 'Payment',
    href: '/purchases/payments',
    icon: HandCoins,
  },
  {
    title: 'Sale',
    href: '/sales/orders',
    icon: Store,
  },
  {
    title: 'Issue',
    href: '/sales/issues',
    icon: BookUser,
  },
];

export default function TransactionsPage() {
  return (
    <div className="mx-auto w-full max-w-6xl">
      <div className="mb-6 mt-2">
        <h1 className="text-xl font-bold tracking-tight text-[#16294b]">Transactions</h1>
      </div>

      <div className="grid gap-5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-fill-4">
        {TRANSACTIONS_MENU.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.title}
              href={item.href}
              className="group flex flex-col overflow-hidden rounded-[3px] border border-border bg-white shadow-sm transition-all hover:border-gray-300 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <div className="flex h-[130px] items-center justify-center bg-[#f6f6f6] transition-colors group-hover:bg-[#f1f1f1]">
                <Icon className="h-16 w-16 text-gray-800 stroke-[1.25]" />
              </div>
              <div className="border-t bg-white px-4 py-4">
                <span className="text-[13px] font-bold text-gray-900">{item.title}</span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

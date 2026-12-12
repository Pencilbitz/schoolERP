import type { ComponentProps } from 'react';

import { PageHeader } from '@/components/shared/page-header';
import { cn } from '@/lib/utils';

export function FeePageHeader({ className, ...props }: ComponentProps<typeof PageHeader>) {
  return <PageHeader {...props} className={cn('fee-page-header min-w-0', className)} />;
}

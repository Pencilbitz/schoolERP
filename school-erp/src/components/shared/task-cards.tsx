import { ChevronRight, type AppIcon } from '@/components/icons';
import Link from 'next/link';

import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

interface TaskCard {
  href: string;
  title: string;
  description: string;
  icon: AppIcon;
  primary?: boolean;
}

export function TaskCards({ label, tasks }: { label: string; tasks: TaskCard[] }) {
  const compact = tasks.length <= 2;
  return (
    <nav aria-label={label} className={cn('grid gap-3 sm:grid-cols-2', !compact && (tasks.length === 3 ? 'lg:grid-cols-3' : 'xl:grid-cols-4'))}>
      {tasks.map(({ href, title, description, icon: Icon, primary }) => (
        <Link
          key={href}
          href={href}
          className="group min-w-0 rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Card
            className={cn(
              'relative h-full flex-row items-center gap-3 p-4 pr-10 transition-colors group-hover:border-primary/50 group-hover:bg-primary-subtle/45',
              !compact && 'sm:flex-col sm:items-start sm:pr-4',
              primary && 'border-primary/35 bg-primary-subtle/65',
            )}
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
              <Icon className="size-5" aria-hidden />
            </span>
            <ChevronRight
              className={cn(
                'absolute top-1/2 right-4 size-4 -translate-y-1/2 text-muted-foreground group-hover:text-primary-strong',
                !compact && 'sm:top-7 sm:translate-y-0',
              )}
              aria-hidden
            />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold leading-tight text-foreground">{title}</p>
              <p className="text-sm leading-snug text-muted-foreground">{description}</p>
            </div>
          </Card>
        </Link>
      ))}
    </nav>
  );
}

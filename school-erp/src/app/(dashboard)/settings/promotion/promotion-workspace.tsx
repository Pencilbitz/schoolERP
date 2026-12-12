'use client';

import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  ClipboardCheck,
  History,
  Undo2,
  UploadCloud,
  Users,
} from '@/components/icon-set';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatCard, type StatTone } from '@/components/shared/stat-card';
import { formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

import { PromotedPanel } from './promoted-panel';
import { PromotePanel } from './promote-panel';
import { ProvisionalPanel } from './provisional-panel';
import type { ClassRecord, PromotionCounts, PromotionRun, SessionRecord } from './types';

const ACTION_LABELS: Record<PromotionRun['action'], string> = {
  promote: 'Promoted',
  clear: 'Cleared',
  revert: 'Undone',
};

/** Each verb gets its own glyph and wash, so the feed is scannable by colour. */
const ACTION_VISUALS: Record<PromotionRun['action'], { icon: typeof ArrowUpRight; wash: string }> =
  {
    promote: {
      icon: ArrowUpRight,
      wash: 'bg-primary-subtle text-primary-subtle-foreground',
    },
    clear: { icon: BadgeCheck, wash: 'bg-success-subtle text-success-strong' },
    revert: { icon: Undo2, wash: 'bg-destructive-subtle text-destructive' },
  };

export function PromotionWorkspace({
  sessions,
  classes,
  recentRuns,
  counts,
  defaultRegisterSessionId,
  canEdit,
}: {
  sessions: SessionRecord[];
  classes: ClassRecord[];
  recentRuns: PromotionRun[];
  counts: PromotionCounts;
  defaultRegisterSessionId: string;
  canEdit: boolean;
}) {
  const [tab, setTab] = useState('promote');

  const registerSessionName =
    sessions.find((s) => s.id === defaultRegisterSessionId)?.name ?? 'this session';

  /*
   * Four numbers, in the order the work happens: who has not moved yet, who
   * has, who landed here by promotion, and what is still owed. Read as a row
   * they answer "how far through the year-end are we" before any tab is
   * opened, which is the question this page is usually opened with.
   */
  const tiles: {
    label: string;
    value: number;
    hint: string;
    icon: typeof Users;
    tone: StatTone;
  }[] = [
    {
      label: 'Awaiting promotion',
      value: counts.awaiting,
      hint: `Still active in ${registerSessionName}`,
      icon: Users,
      tone: 'primary',
    },
    {
      label: 'Already moved on',
      value: counts.promotedOut,
      hint: `Promoted out of ${registerSessionName}`,
      icon: ArrowUpRight,
      tone: 'success',
    },
    {
      label: 'Arrived by promotion',
      value: counts.arrived,
      hint: `Into ${registerSessionName}`,
      icon: History,
      tone: 'info',
    },
    {
      label: 'Conditions waiting to be cleared',
      value: counts.provisional,
      hint: 'Conditions not yet cleared',
      icon: ClipboardCheck,
      tone: counts.provisional > 0 ? 'warning' : 'neutral',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        {tiles.map((tile, index) => (
          <StatCard
            key={tile.label}
            label={tile.label}
            value={tile.value}
            hint={tile.hint}
            icon={tile.icon}
            tone={tile.tone}
            index={index}
          />
        ))}
      </div>

      <Tabs value={tab} onValueChange={setTab} className="gap-5">
        <TabsList variant="line" className="w-full justify-start overflow-x-auto">
          <TabsTrigger value="promote" className="flex-none gap-2 px-1">
            <UploadCloud className="size-4" aria-hidden />
            Promote
          </TabsTrigger>
          <TabsTrigger value="provisional" className="flex-none gap-2 px-1">
            <ClipboardCheck className="size-4" aria-hidden />
            Provisional
            {counts.provisional > 0 && (
              <Badge variant="warning" className="ml-0.5 px-1.5 py-0 tabular-nums">
                {counts.provisional}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="promoted" className="flex-none gap-2 px-1">
            <Undo2 className="size-4" aria-hidden />
            Undo
          </TabsTrigger>
        </TabsList>

        <TabsContent value="promote">
          <PromotePanel sessions={sessions} classes={classes} canEdit={canEdit} />
        </TabsContent>

        <TabsContent value="provisional">
          <ProvisionalPanel
            sessions={sessions}
            classes={classes}
            defaultSessionId={defaultRegisterSessionId}
            canEdit={canEdit}
          />
        </TabsContent>

        <TabsContent value="promoted">
          <PromotedPanel
            sessions={sessions}
            classes={classes}
            defaultSessionId={defaultRegisterSessionId}
            canEdit={canEdit}
          />
        </TabsContent>
      </Tabs>

      {recentRuns.length > 0 && (
        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row items-center gap-2 border-b py-4">
            <History className="size-4 text-muted-foreground" aria-hidden />
            <CardTitle>Recent activity</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <ul className="divide-y divide-border">
              {recentRuns.map((run) => {
                const { icon: Icon, wash } = ACTION_VISUALS[run.action];

                return (
                  <li key={run.id} className="flex items-start gap-3 px-4 py-3 sm:px-5">
                    <span
                      className={cn(
                        'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md',
                        wash,
                      )}
                      aria-hidden
                    >
                      <Icon className="size-3.5" />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
                        <span className="font-medium">{ACTION_LABELS[run.action]}</span>
                        <span className="text-muted-foreground">{run.from_class_name ?? '—'}</span>
                        <ArrowRight className="size-3 text-border" aria-hidden />
                        <span className="text-muted-foreground">{run.to_class_name ?? '—'}</span>
                      </p>
                      {run.note && (
                        <p className="truncate text-xs text-muted-foreground">{run.note}</p>
                      )}
                      <p className="text-xs text-muted-foreground sm:hidden">
                        {formatDateTime(run.created_at)}
                      </p>
                    </div>

                    <span className="flex shrink-0 items-center gap-2">
                      {run.action === 'promote' && run.kind === 'provisional' && (
                        <Badge variant="warning">Provisional</Badge>
                      )}
                      <Badge variant="secondary" className="tabular-nums">
                        {run.student_count} {run.student_count === 1 ? 'student' : 'students'}
                      </Badge>
                      <span className="hidden text-xs whitespace-nowrap text-muted-foreground sm:inline">
                        {formatDateTime(run.created_at)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

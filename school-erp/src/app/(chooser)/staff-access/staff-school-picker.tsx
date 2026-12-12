'use client';

import { ChevronRight, Eye, Loader2, PencilLine, School, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Input } from '@/components/ui/input';
import { signOut } from '@/features/auth/actions';
import { enterSchoolAsStaff } from '@/features/internal-staff/actions';
import type { StaffSchoolOption } from '@/features/internal-staff/queries';
import { guardFormAction, useTransition } from '@/hooks/use-transition';
import type { StaffMode } from '@/lib/auth/internal-staff';
import { toastResult } from '@/lib/forms';

function accessLine(mode: StaffMode, writeUntil: string | null): string {
  if (mode === 'read') return 'Your access is view only. You can see every school’s data but not change it.';
  if (!writeUntil) return 'You can view and edit every school’s data.';
  const date = new Date(writeUntil).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
  return `You can view and edit every school’s data until ${date}. After that you can view only.`;
}

export function StaffSchoolPicker({
  schools,
  userName,
  mode,
  writeUntil,
  lockedSchoolName,
}: {
  schools: StaffSchoolOption[];
  userName: string;
  mode: StaffMode;
  writeUntil: string | null;
  lockedSchoolName: string | null;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return schools;
    return schools.filter((school) => `${school.name} ${school.code}`.toLowerCase().includes(needle));
  }, [schools, query]);

  function open(school: StaffSchoolOption) {
    if (busy) return;
    setBusy(school.id);
    startTransition(async () => {
      const result = await enterSchoolAsStaff(school.id);
      setBusy(null);
      if (!result.ok) {
        toastResult(result);
        router.refresh();
        return;
      }
      router.replace(result.data.redirectTo);
      router.refresh();
    });
  }

  return (
    <div className="auth-rise mx-auto w-full max-w-4xl space-y-7 [--rise-index:1]">
      <header className="space-y-3">
        <p className="inline-flex max-w-full items-center gap-2 rounded-full border border-emerald-400/25 bg-emerald-400/10 px-3 py-1 text-[11px] font-medium tracking-[0.14em] text-emerald-300 uppercase">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_2px_rgba(52,211,153,0.7)]"
          />
          <span className="truncate">SchoolRadar team · {userName}</span>
        </p>

        <h1 className="text-[2rem] leading-[1.15] font-light tracking-tight text-white sm:text-[2.5rem]">
          Open a{' '}
          <span className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text font-medium text-transparent">
            school
          </span>
        </h1>

        <p className="max-w-2xl text-sm leading-relaxed text-white/60">
          {accessLine(mode, writeUntil)}
        </p>
      </header>

      {!lockedSchoolName && schools.length > 5 && (
        <div className="relative max-w-md">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search by school name or code"
            aria-label="Search schools"
            className="pl-9"
          />
        </div>
      )}

      {shown.length === 0 ? (
        <p className="text-sm text-white/60">
          {schools.length === 0 ? 'There are no active schools to open.' : 'No school matches that search.'}
        </p>
      ) : (
        <ul className="grid items-stretch gap-3 sm:grid-cols-2">
          {shown.map((school) => {
            const pending = busy === school.id;
            return (
              <li key={school.id}>
                <button
                  type="button"
                  onClick={() => open(school)}
                  disabled={Boolean(busy)}
                  className="group flex h-full w-full items-start gap-4 rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.09] to-white/[0.03] p-4 text-left shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)] transition-colors hover:border-emerald-400/40 hover:from-white/[0.14] hover:to-white/[0.06] focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none disabled:opacity-60 sm:p-5"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06]">
                    <School className="size-6 text-emerald-300/70" aria-hidden />
                  </span>

                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block truncate text-base font-medium text-white">{school.name}</span>
                    <span className="block truncate text-xs text-white/50">Code {school.code}</span>
                    <span
                      className={
                        mode === 'write'
                          ? 'inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-200'
                          : 'inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-xs font-medium text-white/75'
                      }
                    >
                      {mode === 'write' ? (
                        <PencilLine className="size-3" aria-hidden />
                      ) : (
                        <Eye className="size-3" aria-hidden />
                      )}
                      {mode === 'write' ? 'View and edit' : 'View only'}
                    </span>
                  </span>

                  {pending ? (
                    <Loader2 className="size-4 animate-spin text-emerald-300" aria-hidden />
                  ) : (
                    <ChevronRight
                      className="size-4 text-white/35 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-300 motion-reduce:transition-none"
                      aria-hidden
                    />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex justify-center text-sm text-white/60">
        <form action={guardFormAction(signOut)}>
          <button
            type="submit"
            className="rounded underline-offset-4 transition-colors hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-emerald-400/60 focus-visible:outline-none"
          >
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

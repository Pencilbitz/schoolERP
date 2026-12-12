/* -------------------------------------------------------------------------- */
/* 1. Counseling Follow-ups                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_counseling_followups (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  case_id          uuid not null references public.discipline_counseling_cases(id) on delete cascade,
  session_id       uuid references public.discipline_counseling_sessions(id) on delete set null,
  counselor_id     uuid references public.profiles(id) on delete set null,
  follow_up_date   timestamptz not null,
  purpose          text not null,
  status           text not null default 'upcoming' check (status in ('upcoming', 'due_today', 'overdue', 'completed')),
  completed_at     timestamptz,
  notes            text,
  created_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists idx_discipline_counseling_followups_case
  on public.discipline_counseling_followups(case_id, follow_up_date desc);
create index if not exists idx_discipline_counseling_followups_counselor
  on public.discipline_counseling_followups(school_id, counselor_id, status);

create trigger trg_discipline_counseling_followups_touch before update on public.discipline_counseling_followups
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('discipline_counseling_followups', 'discipline_counseling');

/* -------------------------------------------------------------------------- */
/* 2. Counseling Access Logs                                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.discipline_counseling_access_logs (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  case_id          uuid not null references public.discipline_counseling_cases(id) on delete cascade,
  session_id       uuid references public.discipline_counseling_sessions(id) on delete cascade,
  viewed_by        uuid not null references public.profiles(id) on delete cascade,
  viewed_at        timestamptz not null default now(),
  action           text not null
);

create index if not exists idx_discipline_counseling_access_logs_case
  on public.discipline_counseling_access_logs(case_id, viewed_at desc);

-- Since this is an audit log, it should be insert-only and accessible by authorized personnel.
-- We apply tenant RLS with discipline_counseling.
select public.apply_tenant_rls('discipline_counseling_access_logs', 'discipline_counseling');

notify pgrst, 'reload schema';

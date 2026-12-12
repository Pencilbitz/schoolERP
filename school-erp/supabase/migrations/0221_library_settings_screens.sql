-- =============================================================================
-- 0221 — LIBRARY MANAGEMENT: Barcode Settings (§4.12) and Notification
-- Settings (§22) — the two configuration screens the brief lists that L1/L11
-- shipped with fixed behaviour instead of a settings row.
--
-- Both are one-row-per-school masters, same shape as `library_fine_settings`
-- and `library_issue_rules` (0205): school-wide, no archive, `apply_tenant_rls`
-- legacy shape on the `library` page key. A row is created lazily by the
-- screen's save action (upsert), matching how Fine Settings / Issue Rules
-- already behave.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Barcode / label settings (§4.12)
-- -----------------------------------------------------------------------------
create table if not exists public.library_barcode_settings (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null unique references public.schools(id) on delete cascade,

  barcode_format         text not null default 'CODE128'
                           check (barcode_format in ('CODE128', 'CODE39', 'EAN13')),
  qr_enabled             boolean not null default true,

  -- Label composition — what the print sheet renders per copy
  label_size             text not null default 'medium'
                           check (label_size in ('small', 'medium', 'large')),
  show_school_name       boolean not null default true,
  show_book_title        boolean not null default true,
  show_accession_number  boolean not null default true,
  show_rack_shelf        boolean not null default true,

  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

drop trigger if exists trg_library_barcode_settings_touch on public.library_barcode_settings;
create trigger trg_library_barcode_settings_touch
  before update on public.library_barcode_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('library_barcode_settings', 'library');


-- -----------------------------------------------------------------------------
-- 2. Notification settings (§22)
-- -----------------------------------------------------------------------------
-- The L11 dispatch route (0216) fires every category unconditionally once a
-- condition is met. This row lets a school turn a category off and set the
-- due-reminder lead time. The route reads it per school and skips a category
-- whose flag is false; a school with no row keeps the L11 default (all on,
-- 1-day lead).
create table if not exists public.library_notification_settings (
  id                        uuid primary key default gen_random_uuid(),
  school_id                 uuid not null unique references public.schools(id) on delete cascade,

  due_reminder_enabled      boolean not null default true,
  due_reminder_lead_days    integer not null default 1 check (due_reminder_lead_days between 0 and 7),
  overdue_enabled           boolean not null default true,
  reservation_ready_enabled boolean not null default true,
  fine_due_enabled          boolean not null default true,
  stock_verification_enabled boolean not null default true,

  -- Channels the school wants used, intersected with what messaging supports
  channel_sms               boolean not null default true,
  channel_whatsapp          boolean not null default true,
  channel_email             boolean not null default true,

  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

drop trigger if exists trg_library_notification_settings_touch on public.library_notification_settings;
create trigger trg_library_notification_settings_touch
  before update on public.library_notification_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('library_notification_settings', 'library');


-- -----------------------------------------------------------------------------
-- 3. Notification log — support the stock-verification category (§22)
-- -----------------------------------------------------------------------------
-- 0216's log only knew the four L11 categories. The brief's §22 also lists a
-- "Stock Verification — completed / requires approval" notice; add the
-- category and a session target so the dispatch route can log it once.
alter table public.library_notification_log
  drop constraint if exists library_notification_log_category_check;
alter table public.library_notification_log
  add constraint library_notification_log_category_check
  check (category in ('due_reminder', 'overdue', 'reservation_ready', 'fine_due', 'stock_verification'));

alter table public.library_notification_log
  add column if not exists session_id uuid references public.library_stock_verification_sessions(id) on delete cascade;

alter table public.library_notification_log
  drop constraint if exists library_notification_log_one_target;
alter table public.library_notification_log
  add constraint library_notification_log_one_target check (
    (loan_id is not null)::int + (reservation_id is not null)::int + (session_id is not null)::int = 1
  );

-- member_id is required today; a stock-verification notice goes to staff, so
-- allow it to be null for that category.
alter table public.library_notification_log alter column member_id drop not null;

create unique index if not exists idx_library_notification_log_session
  on public.library_notification_log (category, session_id) where session_id is not null;


-- -----------------------------------------------------------------------------
-- 4. Verification
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'library_barcode_settings') then
    raise exception '0221: library_barcode_settings missing';
  end if;
  if not exists (select 1 from pg_tables where schemaname = 'public' and tablename = 'library_notification_settings') then
    raise exception '0221: library_notification_settings missing';
  end if;
  if not exists (
    select 1 from pg_policies where tablename = 'library_barcode_settings' and policyname = 'library_barcode_settings_select'
  ) then
    raise exception '0221: RLS not applied to library_barcode_settings';
  end if;
  raise notice '0221: verified — barcode + notification settings tables with RLS';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0638 — COMMON SMS TEMPLATES, REGISTERED ONCE ON THE COMPANY HEADER.
--
-- Since 2026-12-02 every school sends SMS on the company's own header (EDORBQ,
-- `platform_integrations.config ->> 'sender_id'`) unless it states one of its
-- own on its profile. The header was shared. The WORDING was not: an approved
-- template could only live on `communication_templates`, which belongs to one
-- school, so the holiday notice approved on EDORBQ had to be typed into every
-- school by hand, and a school created tomorrow started with none.
--
-- This table is the wording that goes with the shared header. The platform
-- registers it once and every school sending on the company header can pick it
-- in the composer.
--
-- ── Who sees these ─────────────────────────────────────────────────────────
-- Under DLT a template is registered against a HEADER. A body approved on
-- EDORBQ sent under a school's own header is not refused politely: Spring Edge
-- answers "Invalid Template Match", and other gateways accept it and let the
-- carrier drop it. So the composer offers these only to a school that is
-- actually sending on the company header. A school with its own header uses
-- its own templates (Communication → Templates), and can copy one of these as
-- the starting point for registering the same wording under its own header.
-- That decision is made in `lib/messaging/sms-sender.ts`; the table only
-- stores the wording.
--
-- ── Why `dlt_template_id` is NOT NULL here and nullable on the school table ─
-- A school's template may be a notice or an email, or an SMS still waiting for
-- approval. Nothing goes in here until it is approved: a common template is a
-- promise to every school that the wording will carry, and the id is the proof
-- of the approval.
--
-- ── Why reads need no tenant predicate ─────────────────────────────────────
-- Same as `template_library` (0240): it belongs to no school, and every signed-
-- in user may read the active rows. Only platform operators write, and the
-- console's actions check that again with `requireModule('integrations')`.
-- =============================================================================

create table if not exists public.platform_sms_templates (
  id uuid primary key default gen_random_uuid(),

  -- What the composer's picker shows. Unique so the picker never offers the
  -- same name twice.
  name text not null unique check (length(btrim(name)) > 0),
  -- The subject the campaign is filed under. SMS has no subject line; the
  -- mailbox and the log need one.
  title text not null check (length(btrim(title)) > 0),
  -- The approved wording, character for character, with its `{#var#}` blanks.
  body text not null check (length(btrim(body)) > 0),

  -- The module it belongs to, as on `communication_templates` (0298).
  category text not null default 'general',
  audience text not null default 'all'
    check (audience in ('all', 'students', 'staff', 'parents', 'class')),

  -- The id the DLT portal gave this wording on the company's header.
  dlt_template_id text not null check (length(btrim(dlt_template_id)) > 0),

  -- For the operator: where and when it was approved, or what to watch for.
  note text,

  -- Off hides it from every composer without deleting it.
  is_active boolean not null default true,
  sort_order int not null default 0,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.platform_sms_templates is
  'SMS wording registered on the company''s default header, offered to every school that sends on that header. A school with its own header uses its own communication_templates instead. See 0638.';

comment on column public.platform_sms_templates.dlt_template_id is
  'The DLT id of this wording on the company header. Required: only approved wording is common.';

create index if not exists idx_platform_sms_templates_order
  on public.platform_sms_templates (sort_order, name);

drop trigger if exists trg_platform_sms_templates_touch on public.platform_sms_templates;
create trigger trg_platform_sms_templates_touch
  before update on public.platform_sms_templates
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* Row level security                                                         */
/* -------------------------------------------------------------------------- */

alter table public.platform_sms_templates enable row level security;

drop policy if exists platform_sms_templates_read on public.platform_sms_templates;
create policy platform_sms_templates_read on public.platform_sms_templates
  for select to authenticated
  using (is_active or (select iam.is_platform_operator()));

drop policy if exists platform_sms_templates_write on public.platform_sms_templates;
create policy platform_sms_templates_write on public.platform_sms_templates
  for all to authenticated
  using ((select iam.is_platform_operator()))
  with check ((select iam.is_platform_operator()));

/* -------------------------------------------------------------------------- */
/* The common templates that fit the caller's school                          */
/*                                                                            */
/* For the phone app, which reads under a school login and so cannot see the  */
/* two facts the decision needs: whether the school has a gateway account of  */
/* its own (`school_integrations`, platform-only since 0146) and what the     */
/* company header is (`platform_integrations`, platform-only since 0309).     */
/*                                                                            */
/* The rule is `resolveSmsSender` in `lib/messaging/sms-sender-rules.ts`:     */
/*  - a school with its own gateway account gets none;                        */
/*  - otherwise it gets them when its own header is blank or IS the company   */
/*    header (case-blind), and a company header is set.                       */
/* Only active rows, and only the template columns, leave the function.       */
/* -------------------------------------------------------------------------- */

create or replace function public.my_common_sms_templates()
returns setof public.platform_sms_templates
language sql
stable
security definer
set search_path = public
as $$
  select t.*
    from public.platform_sms_templates t
   where t.is_active
     and not exists (
       select 1
         from public.school_integrations si
        where si.school_id = public.current_school_id()
          and si.kind = 'sms'
     )
     and exists (
       select 1
         from public.schools s
         join public.platform_integrations p on p.kind = 'sms'
        where s.id = public.current_school_id()
          and nullif(btrim(p.config ->> 'sender_id'), '') is not null
          and upper(coalesce(nullif(btrim(s.sms_sender_id), ''), btrim(p.config ->> 'sender_id')))
              = upper(btrim(p.config ->> 'sender_id'))
     )
   order by t.sort_order, t.name;
$$;

comment on function public.my_common_sms_templates() is
  'The common SMS templates that carry for the caller''s school: none on its own gateway account or its own header. Same rule as resolveSmsSender. See 0638.';

revoke all on function public.my_common_sms_templates() from public, anon;
grant execute on function public.my_common_sms_templates() to authenticated;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* Written and put straight back. No school is involved, so there is nothing  */
/* here that purge_school() or 0126 has to clean up after.                    */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_id uuid;
  v_refused_duplicate boolean := false;
  v_refused_blank_id boolean := false;
begin
  insert into public.platform_sms_templates (name, title, body, dlt_template_id)
  values ('zz 0638 probe', 'Probe', 'Dear Parent, {#var#}.', '1707000000000000000')
  returning id into v_id;

  -- Two templates with one name would show twice in every school's picker.
  begin
    insert into public.platform_sms_templates (name, title, body, dlt_template_id)
    values ('zz 0638 probe', 'Probe', 'Other words.', '1707000000000000001');
  exception
    when unique_violation then v_refused_duplicate := true;
  end;

  -- Wording with no approval id is not common wording.
  begin
    insert into public.platform_sms_templates (name, title, body, dlt_template_id)
    values ('zz 0638 probe 2', 'Probe', 'Other words.', '  ');
  exception
    when check_violation then v_refused_blank_id := true;
  end;

  delete from public.platform_sms_templates where id = v_id;

  if not v_refused_duplicate then
    raise exception '0638: two common templates were allowed to share a name';
  end if;

  if not v_refused_blank_id then
    raise exception '0638: a common template was accepted without a DLT id';
  end if;

  raise notice '0638: verified — names unique, and every common template carries its DLT id';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0119 — COMMUNICATION TEMPLATES: the notices a school sends every year.
--
-- The last piece of CM-2 (docs/architecture/18-communication-module.md).
--
-- ── Why a template is more than a saved draft ─────────────────────────────
-- Half-day Friday, fees due, sports day, exam timetable out. A school retypes
-- these, and retyping is where a wrong date gets sent to four hundred families.
-- That alone would justify a saved body.
--
-- The other half is the one that decides whether an SMS arrives at all. An
-- Indian gateway will only carry a message whose text matches a template
-- REGISTERED with DLT, word for word. `features/fees/sms-template.ts` says this
-- about the fee reminder and composes its text in one place for that reason —
-- but a campaign is free text a school typed, so `deliver.ts` has been sending
-- SMS with no template key and letting the carrier decide.
--
-- A template can carry its registration. A campaign composed from one can pass
-- that key to the gateway; a campaign typed into the box cannot, and the two
-- are now distinguishable instead of being hopefully identical.
--
-- ── Why the registration is nullable ──────────────────────────────────────
-- A notice needs no DLT anything — it is a board. An email needs none either.
-- Requiring it would make the feature unusable for the two channels that do not
-- need it, so it is asked for where it matters and explained where it is not.
-- =============================================================================

create table if not exists public.communication_templates (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  name        text not null check (length(btrim(name)) > 0),
  title       text not null check (length(btrim(title)) > 0),
  body        text not null check (length(btrim(body)) > 0),

  channel     text not null default 'notice'
                check (channel in ('push', 'sms', 'email', 'notice')),
  audience    text not null default 'all'
                check (audience in ('all', 'students', 'staff', 'parents', 'class')),

  /**
   * The DLT registration this exact body was approved under.
   *
   * Null for a notice or an email, which need none. For an SMS it is the
   * difference between a message the carrier carries and one it silently drops
   * — and "silently" is the whole problem: the gateway accepts the request and
   * the family never hears.
   */
  dlt_template_id text,

  is_active   boolean not null default true,
  sort_order  int not null default 0,

  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (school_id, name)
);

create index if not exists idx_communication_templates_school
  on public.communication_templates (school_id, sort_order);

drop trigger if exists trg_communication_templates_touch on public.communication_templates;
create trigger trg_communication_templates_touch before update
  on public.communication_templates
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* Which template a campaign came from                                        */
/*                                                                            */
/* Nullable and `on delete set null`: a campaign composed from a template that */
/* has since been deleted is still a campaign that was sent, and the record of */
/* it must not vanish with the template. The body was copied at compose time,  */
/* so the sent text is unaffected — this only says where it started.           */
/* -------------------------------------------------------------------------- */

alter table public.communications
  add column if not exists template_id uuid
    references public.communication_templates(id) on delete set null;

comment on column public.communications.template_id is
  'Where this campaign''s text came from. The sender reads the template''s '
  'dlt_template_id from it, so a registered SMS is sent as one and free text '
  'is not pretended to be.';

/* -------------------------------------------------------------------------- */
/* Row-level security                                                         */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('communication_templates', 'communication');

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_admin  uuid;
  v_tpl    uuid;
  v_comm   uuid;
  v_left   uuid;
begin
  select s.id into v_school from public.schools s limit 1;
  select p.id into v_admin from public.profiles p
   where p.role = 'admin' and p.school_id = v_school limit 1;

  if v_school is null then
    raise notice '0119: no school to verify against; structure only';
    return;
  end if;

  insert into public.communication_templates
    (school_id, name, title, body, channel, dlt_template_id)
  values (v_school, '0119 half day', 'Half day Friday', 'School closes at noon.',
          'sms', 'DLT-0119')
  returning id into v_tpl;

  -- A campaign composed from it remembers where it came from.
  insert into public.communications
    (school_id, title, body, channel, audience, template_id)
  values (v_school, 'Half day Friday', 'School closes at noon.', 'sms', 'all', v_tpl)
  returning id into v_comm;

  if not exists (
    select 1 from public.communications c
      join public.communication_templates t on t.id = c.template_id
     where c.id = v_comm and t.dlt_template_id = 'DLT-0119'
  ) then
    raise exception '0119: a campaign could not find the registration it was sent under';
  end if;

  ---------------------------------------------------------------------------
  -- Deleting the template must not delete the campaign. A message that went
  -- out went out, and the record of it is the only thing a school has when a
  -- parent asks what they were told.
  ---------------------------------------------------------------------------
  delete from public.communication_templates where id = v_tpl;

  select template_id into v_left from public.communications where id = v_comm;
  if not found then
    raise exception '0119: deleting a template deleted a campaign that had been composed from it';
  end if;
  if v_left is not null then
    raise exception '0119: a campaign still points at a template that no longer exists';
  end if;

  -- ... and the text it actually said is untouched.
  if (select body from public.communications where id = v_comm) <> 'School closes at noon.' then
    raise exception '0119: deleting a template changed what a sent campaign said';
  end if;

  -- Two templates may not share a name, or a picker offers the same thing twice.
  insert into public.communication_templates (school_id, name, title, body)
  values (v_school, '0119 dup', 't', 'b');
  begin
    insert into public.communication_templates (school_id, name, title, body)
    values (v_school, '0119 dup', 't', 'b');
    raise exception '0119: two templates were allowed to share a name';
  exception when unique_violation then
    null;
  end;

  delete from public.communications where id = v_comm;
  delete from public.communication_templates where school_id = v_school and name = '0119 dup';

  raise notice '0119: verified — registration reachable, template deletion spares the campaign, names unique';
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0007 — DOCUMENT TEMPLATES: admission forms, student letters, merge fields.
--
-- One table backs both admission forms and letters via a `kind` discriminator,
-- exactly as the reference ERP does. A template holds designer HTML containing
-- {{token}} placeholders that are substituted at print time from the record's
-- data. Every save snapshots a version so a school can roll back.
-- =============================================================================

create table if not exists public.document_templates (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  kind       text not null default 'admission' check (kind in ('admission', 'letter', 'receipt')),
  name       text not null,
  page_size  text not null default 'A4' check (page_size in ('A4', 'A5', 'A6', 'Letter')),
  -- which admission stage this form is printable at
  stage      text not null default 'application' check (stage in ('enquiry', 'application', 'both')),
  html       text not null default '',
  is_active  boolean not null default true,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (school_id, kind, name)
);

-- Class mapping — drives the "Mapped N classes" badge and print eligibility.
create table if not exists public.document_template_classes (
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references public.document_templates(id) on delete cascade,
  class_id    uuid not null references public.classes(id) on delete cascade,
  primary key (template_id, class_id)
);

create table if not exists public.document_template_versions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references public.document_templates(id) on delete cascade,
  page_size   text not null default 'A4',
  html        text not null default '',
  note        text,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

drop trigger if exists trg_templates_touch on public.document_templates;
create trigger trg_templates_touch before update on public.document_templates
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Merge fields ("VM table") — the school-editable Labels panel of the designer.
-- Each row maps a {{token}} to a source_key the renderer resolves at print time.
-- -----------------------------------------------------------------------------
create table if not exists public.template_merge_fields (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  category   text not null default 'Custom',
  label      text not null,
  token      text not null,
  source_key text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (school_id, token),
  constraint template_merge_fields_token_format check (token ~ '^[a-z][a-z0-9_]*$')
);

-- -----------------------------------------------------------------------------
-- Generated student letters — audit + class-wise numbering
-- -----------------------------------------------------------------------------
create table if not exists public.student_letters (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  student_id    uuid references public.students(id) on delete set null,
  template_id   uuid references public.document_templates(id) on delete set null,
  template_name text,
  class_name    text,
  letter_no     text,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

-- Letter numbers run per class per template: <TEMPLATE>/<CLASS>/<n>.
create or replace function public.next_letter_no(
  p_school_id uuid, p_template_name text, p_class_name text)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(upper(left(regexp_replace(p_template_name, '[^A-Za-z]', '', 'g'), 3)), 'LTR')
         || '/' || coalesce(nullif(p_class_name, ''), 'GEN') || '/'
         || lpad((
              select count(*) + 1
              from public.student_letters sl
              where sl.school_id = p_school_id
                and sl.template_name is not distinct from p_template_name
                and sl.class_name is not distinct from p_class_name
            )::text, 3, '0')
$$;

grant execute on function public.next_letter_no(uuid, text, text) to authenticated;

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('document_templates',         'admission_forms');
select public.apply_tenant_rls('document_template_classes',  'admission_forms');
select public.apply_tenant_rls('document_template_versions', 'admission_forms');
select public.apply_tenant_rls('template_merge_fields',      'admission_forms');
select public.apply_tenant_rls('student_letters',            'student_letters');

create index if not exists idx_templates_school on public.document_templates(school_id, kind);
create index if not exists idx_template_classes_tpl on public.document_template_classes(template_id);
create index if not exists idx_template_versions_tpl
  on public.document_template_versions(template_id, created_at desc);
create index if not exists idx_merge_fields_school
  on public.template_merge_fields(school_id, category, sort_order);
create index if not exists idx_student_letters_student
  on public.student_letters(student_id, created_at desc);
create index if not exists idx_student_letters_school
  on public.student_letters(school_id, created_at desc);

notify pgrst, 'reload schema';

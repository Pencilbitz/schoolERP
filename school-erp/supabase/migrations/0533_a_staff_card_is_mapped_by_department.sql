-- =============================================================================
-- 0533 — a staff identity card is mapped by department
--
-- ── The defect ─────────────────────────────────────────────────────────────
-- Every design gallery maps its designs to CLASSES, because classes were the
-- only axis when `document_template_classes` was written (0007) and every kind
-- added since has inherited the picker. Settings → Staff identity card
-- therefore asks a school which CLASSES its staff card is for.
--
-- There is no such thing as a staff class. The readiness checklist already says
-- so in as many words — "neither staff kind is chosen by class" — and the
-- printer agreed with it by ignoring the mapping altogether: `loadStaffIdCard
-- Template` took the first active design whose html was not blank, whatever had
-- been ticked. So the control was both wrong and inert: a school ticking
-- Class 5 against its teaching-staff card was configuring nothing.
--
-- ── Why a table rather than a column ───────────────────────────────────────
-- The same shape the other two axes have: a design may serve several
-- departments, and a department may be served by exactly one design. That is a
-- join table, on precisely the terms `document_template_classes` (0007) and
-- `document_template_heads` (0132) already use — including the rule that
-- matters most:
--
--     NO ROWS MEANS EVERY DEPARTMENT.
--
-- An unmapped design is the school-wide card, and a department-mapped one
-- overrides it for that department. That is the same "unmapped is universal"
-- ranking every other resolver in this repo implements, so the staff card
-- resolver reads the way the receipt and report card resolvers read.
--
-- ── Why `departments` and not the text on the staff row ────────────────────
-- `staff.department` is a denormalised NAME, rewritten from `departments.name`
-- every time a person is saved (see `resolveLabels`). Keying a mapping on that
-- text would mean a department renamed in Settings silently unmaps every design
-- pointed at it. The id is the thing that survives a rename.
--
-- ── Why the `staff` grant and not `admission_forms` ────────────────────────
-- `document_template_classes` answers to `admission_forms`, which is the grant
-- held by whoever lays out the children's letters. A staff identity card
-- answers to `staff` — that is what `PAGE_FOR_KIND` says, what the settings
-- page requires, and who this mapping is actually for. A clerk who may design
-- the card but not read the staffroom is not a case anybody has.
-- =============================================================================

create table if not exists public.document_template_departments (
  school_id     uuid not null references public.schools(id) on delete cascade,
  template_id   uuid not null references public.document_templates(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  created_at    timestamptz not null default now(),

  primary key (template_id, department_id)
);

comment on table public.document_template_departments is
  'Which departments a staff design is printed for (0533). No rows means the '
  'design serves every department — the same "unmapped is universal" rule '
  'document_template_classes uses for classes. Deliberately keyed on '
  'departments.id and not on the denormalised staff.department text, so a '
  'renamed department does not unmap the designs pointed at it.';

create index if not exists idx_template_departments_template
  on public.document_template_departments (template_id);

create index if not exists idx_template_departments_department
  on public.document_template_departments (department_id);

select public.apply_tenant_rls('document_template_departments', 'staff');

notify pgrst, 'reload schema';

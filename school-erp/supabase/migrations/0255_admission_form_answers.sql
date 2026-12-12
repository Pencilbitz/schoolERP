-- =============================================================================
-- 0255 — What the clerk typed on an admission form, kept.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Every other printed document in this product remembers the lines a person
-- filled in by hand. A student letter keeps them in `issued_documents.fields`,
-- a transfer certificate in `student_exits.certificate_fields`, and both keep
-- them for the same reason: a reprint has to say what the original said. A
-- school asked for the same certificate twice and handed a family two
-- documents that disagreed would have no way to explain which was right.
--
-- Admission forms were the exception. `renderAdmissionDocument` merged the
-- record into the design and printed, and any token the record could not
-- answer printed as itself — the literal text `{{interview_remarks}}` in the
-- middle of an application form — or, worse, as nothing at all. There was no
-- box to fill it in, so there was nothing to keep.
--
-- Now there is a box, on the preview, and this is where what goes in it lives.
--
-- ── Why a table and not a column on the enquiry ────────────────────────────
-- The answers belong to the PAIR: this applicant, this design. A school
-- printing an enquiry form and an application form for the same child asks two
-- different sets of questions, and one `jsonb` column on the enquiry would
-- make the second print overwrite the first's answers. The next reprint of the
-- enquiry form would then carry the application form's remarks.
--
-- ── Why not `issued_documents` ─────────────────────────────────────────────
-- That table is a REGISTER: one row per document handed over, each with a
-- number the school can be asked about later. An admission form is not
-- numbered and not issued — it is printed, re-printed, and printed again with
-- a correction, and every one of those is the same piece of paper. Recording
-- each as an issued document would put a register of forms nobody counts next
-- to a register of certificates a school is answerable for. So this is keyed
-- on the pair and updated in place: one row, the current answers, however many
-- times the form has been through the printer.
--
-- ── The grant, and why it is not the usual one ─────────────────────────────
-- Reading takes `admissions` view, like the record itself: nobody who cannot
-- see the applicant should be able to read what was written about them.
--
-- Writing takes `admissions` PRINT, which `apply_tenant_rls` cannot express —
-- it gates every write on `can_edit`. That would be wrong here in a way that
-- would have shipped silently. The person who fills in an interview remark is
-- the person printing the form, and a front-desk role that may view admissions
-- and print the counter's forms without editing anybody's record is the most
-- ordinary role a school has. Under the edit bar, that clerk's typing would be
-- refused by RLS on the way to the table while the form printed perfectly —
-- and the loss would only surface a week later, when the reprint came out
-- blank.
--
-- So this migration adds `can_print(page_key)` — `can_access` with `can_print`
-- in place of `can_edit` — and writes the policies by hand against it. Print is
-- also strictly narrower than edit is here: it does not let anyone change the
-- applicant's own record, and what it does let them write only ever appears on
-- a form they were already entitled to produce.
-- =============================================================================

create table if not exists public.admission_form_answers (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  enquiry_id   uuid not null references public.admission_enquiries(id) on delete cascade,
  template_id  uuid not null references public.document_templates(id) on delete cascade,
  -- Keyed by the template token each answer fills, exactly as
  -- `issued_documents.fields` is. The same preview writes both.
  fields       jsonb not null default '{}'::jsonb,
  updated_by   uuid references auth.users(id) on delete set null,
  updated_at   timestamptz not null default now(),
  -- One row per applicant per design: printing the same form again corrects
  -- what is on it rather than adding a second, disagreeing copy.
  constraint admission_form_answers_pair unique (enquiry_id, template_id)
);

comment on table public.admission_form_answers is
  'What a clerk typed on the preview of an admission form, kept per applicant '
  'per design so a reprint says what the original said. Not a register: an '
  'admission form is printed, not issued, and carries no number.';

create index if not exists idx_admission_form_answers_enquiry
  on public.admission_form_answers(enquiry_id);

/**
 * `can_access`, but asking about the print grant rather than the edit grant.
 *
 * Deliberately a copy of `can_access`'s two arms rather than a call into it:
 * the two arms are the direct-profile role and the `school_members` role (0195),
 * and a version of this that knew about only the first would quietly refuse
 * every user who reached this school by switching into it.
 */
create or replace function public.can_print(p_page_key text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when public.is_school_admin() then true
    else
      exists (
        select 1
        from public.role_permissions rp
        join public.profiles p on p.role_id = rp.role_id
        join public.roles    r on r.id = rp.role_id and r.school_id = p.school_id
        where p.id = auth.uid()
          and rp.page_key = p_page_key
          and rp.can_view
          and rp.can_print
      )
      or exists (
        select 1
        from public.profiles p
        join public.school_members m
          on m.user_id = p.id and m.school_id = p.school_id and m.is_active
        join public.school_member_roles mr on mr.member_id = m.id
        join public.roles r  on r.id = mr.role_id and r.school_id = m.school_id
        join public.role_permissions rp on rp.role_id = mr.role_id
        where p.id = auth.uid()
          and rp.page_key = p_page_key
          and rp.can_view
          and rp.can_print
      )
  end
$$;

comment on function public.can_print(text) is
  'Page-level print authorisation. `can_access` gates on can_view/can_edit and '
  'cannot see can_print, which is the grant a printed document actually needs.';

grant execute on function public.can_print(text) to authenticated;

alter table public.admission_form_answers enable row level security;

drop policy if exists admission_form_answers_select on public.admission_form_answers;
create policy admission_form_answers_select on public.admission_form_answers
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('admissions', false)));

drop policy if exists admission_form_answers_insert on public.admission_form_answers;
create policy admission_form_answers_insert on public.admission_form_answers
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_print('admissions')));

drop policy if exists admission_form_answers_update on public.admission_form_answers;
create policy admission_form_answers_update on public.admission_form_answers
  for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_print('admissions')))
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_print('admissions')));

/*
 * No delete policy, so deleting is refused for everybody.
 *
 * An answer is corrected by printing the form again, not removed — and the row
 * has no life of its own to end: it goes when the applicant does, through the
 * foreign key's cascade, which is a referential action and does not consult
 * these policies.
 */

drop trigger if exists touch_admission_form_answers on public.admission_form_answers;
create trigger touch_admission_form_answers
  before update on public.admission_form_answers
  for each row execute function public.touch_updated_at();

-- ── Self-verification ──────────────────────────────────────────────────────
-- The table either exists with its uniqueness intact or this migration failed;
-- a table created without the constraint would let two rows race for the same
-- pair and a reprint would pick whichever the planner returned first.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'admission_form_answers_pair'
      and conrelid = 'public.admission_form_answers'::regclass
  ) then
    raise exception '0255: admission_form_answers is missing its (enquiry_id, template_id) key';
  end if;

  -- The write policies must be the PRINT ones. If a later migration re-ran
  -- `apply_tenant_rls` over this table it would replace them with edit-gated
  -- policies of the same names, and the front-desk clerk's typing would start
  -- being dropped without anything failing.
  if not exists (
    select 1 from pg_policies
    where tablename = 'admission_form_answers'
      and policyname = 'admission_form_answers_insert'
      and with_check like '%can_print%'
  ) then
    raise exception '0255: admission_form_answers writes are not gated on the print grant';
  end if;
end $$;

-- =============================================================================
-- 0246 — the counter needs a short form, and the school decides how short.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- There is one way to start an admission record and it is the full enquiry
-- form: eight tabs, every custom field the school has ever added, and a layout
-- resolved per stage. That form is right for a completed application handed in
-- at the counter. It is wrong for the thing that actually happens forty times a
-- day in season — a telephone rings, somebody wants to know about Grade 5, and
-- the clerk has a name, a mobile number and about eleven seconds.
--
-- What an office does with a form that long is not fill it in. They write the
-- name on paper and mean to type it later, and the enquiry either arrives in
-- the system days afterwards or does not arrive at all. A pipeline is only as
-- honest as its first step, and the first step was too expensive to take.
--
-- ── Why the field list is stored and not hard-coded ────────────────────────
-- A short form is only short if it asks what THIS school asks. A day school
-- taking walk-ins wants name, parent, mobile, class. A residential school
-- wants the previous school on the first contact because that is what decides
-- whether the conversation continues. A school running a referral scheme wants
-- the source, always, because that is what the marketing spend is judged on.
--
-- Ship one list and every school gets a form that is either missing the field
-- they need — in which case they go back to the long form and this was pointless
-- — or carrying three they do not, which is how a quick form stops being quick.
--
-- ── Why it names the enquiry form's own fields ─────────────────────────────
-- This column first held a list of its own — twelve columns picked from a
-- catalogue in the application, chosen on a card in Admission setup. Two things
-- were wrong with that and they were the same thing.
--
-- A school's enquiry form is not twelve columns. It is whatever that school
-- arranged under Settings → Form fields: its renamed labels, its own sections,
-- and its own custom questions, which is the entire point of that screen. A
-- catalogue of its own could never offer a custom field, so the one question a
-- school actually invented for first contact was the one question the short
-- form could not ask.
--
-- And it put the same decision in two places. "Which fields does the enquiry
-- form have" was answered on one screen and "which of them are quick" on
-- another, so a field added on the first did not exist on the second until
-- somebody thought to go and look.
--
-- So an entry is `source:key` — `column:phone`, `detail:father_mobile`,
-- `custom:blood_group` — the same identity the Form fields editor gives a row,
-- and the switch sits on that row beside Visible and Mandatory. A field added
-- to the enquiry form appears there the moment it exists.
--
-- Required is deliberately NOT stored here. The short form is the enquiry form
-- in miniature, so a field the school insists on is insisted on in both, and
-- Mandatory on that same row already says so. One requirement, one switch, no
-- way for the two to disagree.
--
-- ── Why jsonb and not a text[] ─────────────────────────────────────────────
-- It began as objects carrying a second flag, and `resolveQuickAddKeys` still
-- reads that shape so the fortnight of rows written under it keep working. The
-- column stays jsonb rather than being narrowed to `text[]`: rewriting a live
-- column's type to save four characters an entry is a migration whose only
-- product is risk.
--
-- ── Why the default is empty rather than a starter list ────────────────────
-- Empty means "this school has not decided", and the application answers that
-- with a sensible built-in set — so quick add works on the day this ships, for
-- every school, without a migration writing an opinion into six hundred rows
-- that the schools would then have to undo.
--
-- It is unambiguous as a sentinel: `student_name` is always on the form and the
-- application refuses a set with no way to contact anybody, so the shortest
-- list a school can actually save is one field long and never zero. An empty
-- array is therefore never something a school chose.
-- =============================================================================

alter table public.admission_settings
  add column if not exists quick_add_fields jsonb not null default '[]'::jsonb;

comment on column public.admission_settings.quick_add_fields is
  'Fields the quick-add form repeats from the enquiry form, as source:key — e.g. '
  '["column:phone","custom:blood_group"]. Ticked per field under Settings -> Form '
  'fields -> Enquiry form. Empty means the school has not chosen and the '
  'application default set applies; see resolveQuickAddKeys, which also reads the '
  '{key,required} objects 0246 first shipped.';

-- An object would parse as "no fields" everywhere that iterates it, silently.
-- The shape is the contract between this column and the form that reads it, and
-- a constraint is the only place that contract can be enforced for every writer.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'admission_settings_quick_add_fields_is_array'
  ) then
    alter table public.admission_settings
      add constraint admission_settings_quick_add_fields_is_array
      check (jsonb_typeof(quick_add_fields) = 'array');
  end if;
end $$;

-- =============================================================================
-- Verification
--
-- Runs against the table as it now stands rather than against a probe school,
-- because this migration adds a column and a check and creates no rows — there
-- is nothing here that a probe would exercise that the constraint itself does
-- not. See `purge_school()` for the migrations that do need one.
-- =============================================================================
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'admission_settings'
      and column_name = 'quick_add_fields'
      and is_nullable = 'NO'
  ) then
    raise exception '0246: quick_add_fields must be NOT NULL';
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'admission_settings_quick_add_fields_is_array'
  ) then
    raise exception '0246: the array-shape constraint is missing';
  end if;

  raise notice '0246 OK — admission_settings.quick_add_fields is present, NOT NULL and array-shaped.';
end $$;

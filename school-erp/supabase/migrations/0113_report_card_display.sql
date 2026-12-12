-- =============================================================================
-- 0113 — WHAT A REPORT CARD SHOWS: marks, grade, rank, result.
--
-- Closes §3.2 and the toggle line of §5.3, the last two things in the handover
-- document the examination module did not answer.
--
-- ── Why the toggles live on the TEMPLATE and not on the class ─────────────
-- §3.2 asks for numeric and grade-only cards "per class policy"; §5.3 asks for
-- show/hide switches for marks, grade, rank and pass-fail. Those are the same
-- requirement seen from two ends, and the template already carries the class
-- axis (`document_template_classes`, since 0007) plus the term and assessment
-- axes (0108). A second per-class policy table would mean a school could set a
-- class to grade-only and then map it to a template built around marks, with
-- nothing to say which won.
--
-- So: a primary card and a senior card are two designs mapped to different
-- classes, and the primary one has `show_marks` off. Cloning a design and
-- flipping a switch is the act a school actually performs — §5.1's "one
-- template can be cloned and adjusted".
--
-- ── Why hiding is done by the renderer and not by the design ──────────────
-- A designer could simply leave `{{line_marks}}` out. But a school that
-- switches a class to grade-only mid-year would then have to edit the layout,
-- and a school that switches back would have to put it in again — and every
-- one of those edits is a chance to break a table that was working. The tokens
-- stay in the design and resolve to nothing, so the switch is reversible and
-- the layout never moves.
-- =============================================================================

alter table public.document_templates
  add column if not exists show_marks  boolean not null default true;
alter table public.document_templates
  add column if not exists show_grade  boolean not null default true;
alter table public.document_templates
  add column if not exists show_rank   boolean not null default true;
alter table public.document_templates
  add column if not exists show_result boolean not null default true;

comment on column public.document_templates.show_marks is
  'Report cards only. Off gives §3.2''s grade-only card: the marks tokens '
  'resolve to nothing and the design is left untouched, so the switch is '
  'reversible.';
comment on column public.document_templates.show_grade is
  'Report cards only. Off gives a purely numeric card.';
comment on column public.document_templates.show_rank is
  'Report cards only, and the one a primary school turns off first.';
comment on column public.document_templates.show_result is
  'Report cards only. Hides the Pass/Fail/Compartment badge (§3.5''s labels).';

do $$
begin
  -- Every existing card must be unchanged by this migration: a school that has
  -- been printing marks for a year must not find them gone on Monday.
  if exists (
    select 1 from public.document_templates
     where kind = 'report_card'
       and not (show_marks and show_grade and show_rank and show_result)
  ) then
    raise exception '0113: an existing report card had something switched off by default';
  end if;

  if exists (
    select 1 from public.document_templates
     where show_marks is null or show_grade is null
        or show_rank is null or show_result is null
  ) then
    raise exception '0113: a template was left with an undecided display switch';
  end if;

  raise notice '0113: verified — four display switches, all on, nothing existing changed';
end $$;

notify pgrst, 'reload schema';

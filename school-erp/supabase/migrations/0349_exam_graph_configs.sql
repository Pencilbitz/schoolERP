/**
 * 0349 — a school states the graph once, and every class draws it.
 *
 * ── What a result analysis actually needs ──────────────────────────────────
 * The examination module can already answer every question about a result as a
 * TABLE — the rank list, the subject performance report, the term result. What
 * a head of school reads is none of those: it is one picture of a child's
 * subjects against the class average, or one picture of a class term over
 * term. Those pictures were hard-coded on the dashboard, one shape, chosen
 * here rather than by the school.
 *
 * A picture has more decisions in it than a table does — what is on each axis,
 * which subjects are in it, which lines are drawn, whether it is columns or a
 * trend — and every school answers them differently. So the answer is a saved
 * definition rather than a page of toggles that resets each visit.
 *
 * ── The shape ──────────────────────────────────────────────────────────────
 * One row is one named graph. `class_id` null means "every class", the same
 * inheritance the result rules use; a class with its own definition has one
 * that names it. Nothing in this table holds results — it holds the QUESTION,
 * and the marks are read when the graph is drawn, so a definition made in
 * April is still true in March.
 *
 * ── Why the periods are arrays and not a child table ───────────────────────
 * "Term 1 and Term 2, not the total" is one sentence of one setting, edited
 * whole on one form and never referenced from anywhere else. A child table
 * would give it an identity nothing needs, and three more joins to draw one
 * chart. The foreign keys those arrays imply are checked when the graph is
 * drawn — a term deleted after the fact simply drops out of the picture, which
 * is the behaviour a dangling reference should have had anyway.
 */

create table if not exists public.exam_graph_configs (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  /** The year this definition belongs to. Null is "every year". */
  academic_session_id uuid references public.academic_sessions(id) on delete cascade,

  /** Null is every class — the same inheritance 0106's rules use. */
  class_id            uuid references public.classes(id) on delete cascade,

  name                text not null check (btrim(name) <> '' and length(name) <= 70),

  chart_type          text not null default 'column'
                        check (chart_type in ('column', 'line', 'bar')),

  /**
   * How wide a span the graph covers. `session` is the whole year rolled up;
   * `terms` and `assessments` name the periods below.
   */
  level               text not null default 'terms'
                        check (level in ('session', 'terms', 'assessments')),

  term_ids            uuid[] not null default '{}',
  exam_ids            uuid[] not null default '{}',

  /** The "total" box beside the terms — draw the year's roll-up as well. */
  include_total       boolean not null default false,

  x_label             text not null default '' check (length(x_label) <= 70),

  /**
   * What one position on the x-axis IS. Subjects reads a child across their
   * papers; terms and assessments read them across time.
   */
  x_basis             text not null default 'subjects'
                        check (x_basis in ('terms', 'assessments', 'subjects')),

  /**
   * Which subjects are drawn, by the ONE subject list's own vocabulary (0015).
   * `core`, `elective` and `language` are the scholastic ones; `co_scholastic`
   * and `non_scholastic` print without moving a percentage. Stated as the
   * types rather than as a list of subjects so a definition survives a subject
   * being added — which is the whole reason it is a definition.
   */
  subject_types       text[] not null default '{core,elective,language}'
                        check (subject_types <@ array[
                          'core', 'elective', 'language',
                          'co_scholastic', 'non_scholastic']::text[]),

  y_label             text not null default '' check (length(y_label) <= 70),

  /**
   * The figure the height of a mark means. `scaled` brings every subject to a
   * common hundred before it is drawn — the same word, and the same
   * arithmetic, as 0348's rank rule.
   */
  y_measure           text not null default 'percent'
                        check (y_measure in ('percent', 'marks', 'scaled')),

  /**
   * Which lines are drawn. `student` is the child the graph is being read for
   * and is what makes a graph belong on a report card; the other three are the
   * class-section's figures and need no child at all.
   */
  series              text[] not null default '{student,average}'
                        check (series <@ array[
                          'student', 'average', 'highest', 'lowest']::text[]
                          and cardinality(series) > 0),

  is_active           boolean not null default true,
  sort_order          int not null default 0,

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

/*
  A name is how a graph is chosen from a list, so two graphs may not share one
  within a class. Two partial indexes rather than one over a nullable column:
  Postgres treats nulls as distinct, so "every class" would otherwise admit any
  number of graphs called Term Comparison.
*/
create unique index if not exists uq_exam_graph_configs_class
  on public.exam_graph_configs (school_id, class_id, lower(btrim(name)))
  where class_id is not null;

create unique index if not exists uq_exam_graph_configs_all_classes
  on public.exam_graph_configs (school_id, lower(btrim(name)))
  where class_id is null;

create index if not exists idx_exam_graph_configs_school
  on public.exam_graph_configs (school_id, is_active, sort_order);

create index if not exists idx_exam_graph_configs_class
  on public.exam_graph_configs (class_id) where class_id is not null;

drop trigger if exists trg_exam_graph_configs_touch on public.exam_graph_configs;
create trigger trg_exam_graph_configs_touch before update on public.exam_graph_configs
  for each row execute function public.touch_updated_at();

/*
  The same page key the rest of the examination module is gated by: a person
  who may read results may read the graphs of them, and one who may edit
  results may define one.
*/
select public.apply_tenant_rls('exam_graph_configs', 'exams');

comment on table public.exam_graph_configs is
  'A named, saved chart definition for the examination module — what is on '
  'each axis, which periods and subjects are in it, and which series are '
  'drawn. Holds no results: the marks are read when it is drawn. 0349.';

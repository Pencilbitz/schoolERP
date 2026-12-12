/*
 * 0367 — the commentary a holistic card is mostly made of.
 *
 * ── What was missing ────────────────────────────────────────────────────────
 * `exam_remarks` holds three kinds of remark and only three: a subject
 * teacher's, a class teacher's, and the principal's. That is the whole of what
 * a marks card needs, and almost none of what a HOLISTIC card is.
 *
 * A real HPC, brought across from the ERP whose vocabulary this product has
 * adopted, opens with a page of lines like these — every one of them a
 * sentence a teacher writes about one child:
 *
 *     Things I like            My friends are        My favourite colours
 *     My favourite foods       My favourite games    My favourite animal
 *     My height                My weight
 *
 * It writes them `$!cs_thingsilike`, `$!cs_myfavouritecolours`, and so on.
 * There was nowhere to put any of it, so every one of those tokens printed
 * blank — quietly, because `$!` is the quiet reference, leaving a page of
 * ruled empty lines under headings the school had asked for.
 *
 * ── Why this reuses `exam_remarks` rather than adding a table ───────────────
 * Because a commentary field IS a remark: one free-text answer, about one
 * child, for one assessment, written by a member of staff. `exam_remarks`
 * already does all the hard parts — per-student scope filled by trigger,
 * versioning so an edit after approval is tracked, the two partial unique
 * indexes that stop two teachers both writing version 2, and tenant RLS. A
 * second table would be a second, worse copy of every one of those.
 *
 * So the CHECK on `remark_type` is widened from a fixed list of three to a key
 * SHAPE, and the school's own kinds are declared in a small definitions table
 * beside it. Nothing that exists moves: `subject_teacher`, `class_teacher` and
 * `principal` are still legal values and still mean what they meant.
 *
 * ── The `cs_` prefix ────────────────────────────────────────────────────────
 * Stored keys carry no prefix — `thingsilike`. The prefix belongs to the
 * TOKEN, added when the card's values are built, so `cs_` cannot collide with
 * the card's own vocabulary: a school naming a field "grade" gets
 * `$!cs_grade`, which is a different thing from `$!grade` and stays that way.
 */

-- ── The kinds a school has defined ──────────────────────────────────────────
create table if not exists public.report_card_comment_fields (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,

  /*
    What the token says. Lower-case, no prefix: the card builds `cs_` + this.
    Constrained to the same shape `template_merge_fields.token` uses, because a
    key with a space or a capital in it is a token nobody can type.
  */
  field_key  text not null check (field_key ~ '^[a-z][a-z0-9_]*$'),

  /** What a teacher sees above the box. "Things I like". */
  label      text not null check (length(btrim(label)) > 0),

  /*
    `text` is one line, `multiline` a paragraph, `number` a figure such as a
    height, `image` a picture the child drew or a photograph pasted in — the
    HPC asks for all four, and a card that can only hold sentences cannot carry
    "A glimpse of my family".
  */
  field_type text not null default 'text'
               check (field_type in ('text', 'multiline', 'number', 'image')),

  sort_order int not null default 0,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),

  unique (school_id, field_key)
);

comment on table public.report_card_comment_fields is
  'School-defined commentary on a report card. The card prints them as $!cs_<field_key>.';

/*
 * The exams grant, like `exam_graph_configs` and every other table the report
 * card is configured from. `apply_tenant_rls` takes the page key as its second
 * argument and enables RLS itself — calling it without one leaves the table
 * readable by anybody in the tenant, which for a teacher's sentences about a
 * named child is not an acceptable default.
 */
select public.apply_tenant_rls('report_card_comment_fields', 'exams');

-- ── A remark may now be one of the school's own kinds ───────────────────────
/*
 * The old constraint named three literals. The new one accepts any key of the
 * same shape, which the three literals already satisfy — so no existing row is
 * touched and no code that writes them changes.
 *
 * Deliberately NOT a foreign key onto the definitions table: retiring a field
 * must not delete the sentences teachers wrote about children under it. The
 * card stops printing it; the record keeps it.
 */
alter table public.exam_remarks
  drop constraint if exists exam_remarks_remark_type_check;

alter table public.exam_remarks
  add constraint exam_remarks_remark_type_check
    check (remark_type ~ '^[a-z][a-z0-9_]*$');

/*
 * The subject-teacher rule still holds, and still only for that one type. A
 * school-defined kind is about the CHILD, like a class teacher's remark, so it
 * carries no subject map and falls under the same partial index that already
 * serves `class_teacher` and `principal`.
 */

-- ── Verification ────────────────────────────────────────────────────────────
do $$
declare
  v_ok boolean;
begin
  -- The three that already exist must still be accepted.
  select true into v_ok
  where 'class_teacher' ~ '^[a-z][a-z0-9_]*$'
    and 'subject_teacher' ~ '^[a-z][a-z0-9_]*$'
    and 'principal' ~ '^[a-z][a-z0-9_]*$';
  if not coalesce(v_ok, false) then
    raise exception '0367: the widened check would reject an existing remark type';
  end if;

  -- And a key nobody can type must still be refused.
  if 'My Favourite Colours' ~ '^[a-z][a-z0-9_]*$' then
    raise exception '0367: the widened check accepts a key that is not a token';
  end if;
end $$;

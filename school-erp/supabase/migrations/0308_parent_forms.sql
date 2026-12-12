-- =============================================================================
-- 0308 — PARENT FORMS: a question the school asks a family, and the answer
--        coming back down the same wire.
--
-- ── The gap this closes ───────────────────────────────────────────────────
-- Everything this system sends a family today is one-directional. A circular
-- goes out (0008), an alert fires (0298), a notice lands on the board (0117) —
-- and when the school needs something BACK, the answer arrives as four hundred
-- WhatsApp replies to the principal's personal number, or as a Google Form
-- whose responses live in somebody's private Drive under a column headed
-- "Untitled Question 3", with the uploaded birth certificates named
-- `IMG_20260902_114233.jpg`.
--
-- The office's real job is not collecting the answers. It is matching them to
-- children. A Google Form cannot do that, because it has never heard of the
-- roll: it knows an email address, and the email address belongs to a parent
-- who has two children in the school and typed one of their names into a free
-- text box, spelled differently from the register.
--
-- So the form is issued to a STUDENT, not to an email. Every answer is already
-- attached to an admission number before anybody reads it, every uploaded file
-- can be named after the child it belongs to, and "who hasn't replied" is a
-- query rather than an afternoon.
--
-- ── Why the recipient list is materialised at publish ─────────────────────
-- The tempting design stores the audience as a rule ("class VI") and evaluates
-- it live. That makes the denominator move: a child admitted on Tuesday joins
-- the form retroactively, a child who leaves on Wednesday vanishes from it
-- along with the answer they already gave, and "312 of 400 replied" is a
-- different fraction every time it is read. A form is a thing that was ISSUED,
-- to a list, on a date. `parent_form_recipients` is that list, frozen at
-- publish — and 0308 gives the school an explicit re-issue instead, so
-- widening the audience is a decision somebody makes rather than a side effect
-- of the roll changing underneath them.
--
-- ── Why files are stored opaque and named at download ─────────────────────
-- The requirement is that a downloaded file is called
-- `Arjun_Kumar_ADM1042_VI-A.pdf`. The obvious implementation writes that name
-- into storage — and then the child moves to VI-B in January, and the bucket
-- holds a file asserting a class the child is not in. The name is not a
-- property of the bytes; it is a property of the child AT THE MOMENT OF
-- DOWNLOAD. So the object keeps a stable opaque path and the readable name is
-- derived on the way out, by both the single download and the bulk ZIP. See
-- `src/features/forms/files.ts`.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The form                                                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.parent_forms (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  title       text not null,
  /** Shown above the first question. Markdown is NOT rendered; this is prose. */
  description text,

  /**
   * draft → published → closed.
   *
   * `draft` is invisible to families and freely editable. `published` is the
   * only state a parent can see or answer, and it FREEZES the question list:
   * re-ordering questions under a form that already has answers would silently
   * re-attach every answer to the wrong column of the export. `closed` keeps
   * everything readable and refuses new answers.
   */
  status      text not null default 'draft'
              check (status in ('draft', 'published', 'closed')),

  /**
   * When answering opens and shuts.
   *
   * `closes_on` is the date after which the portal stops accepting — and it is
   * a DATE, not a timestamp, because a school says "by Friday" and means the
   * end of Friday in its own timezone. The comparison below adds the day.
   * Null means open until somebody closes it by hand.
   */
  opens_on    date,
  closes_on   date,

  /**
   * The audience as the school CHOSE it, kept for the record and for re-issue.
   * The audience as it was ISSUED lives in `parent_form_recipients`.
   *
   * `{"kind":"all"}` | `{"kind":"classes","classes":[...],"sections":[...]}`
   * | `{"kind":"students","students":[...]}`
   */
  audience    jsonb not null default '{"kind":"all"}'::jsonb,

  /**
   * Whether a family may revise an answer it has already sent.
   *
   * True by default. A parent who mis-typed a blood group and cannot fix it
   * rings the office, and the office edits the database — which is worse for
   * everybody than letting them correct it before the form closes. A school
   * collecting something that must not move after signature turns this off.
   */
  allow_edit  boolean not null default true,

  published_at timestamptz,
  closed_at    timestamptz,

  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.parent_forms is
  'A questionnaire the school issues to families through the parent portal. '
  'Issued per STUDENT, so every answer arrives already attached to an admission '
  'number.';
comment on column public.parent_forms.audience is
  'The audience as chosen, for the record and for re-issue. The audience as '
  'issued is parent_form_recipients — frozen at publish so the denominator on '
  '"312 of 400 replied" does not move.';

create index if not exists parent_forms_school_status_idx
  on public.parent_forms (school_id, status, created_at desc);


/* -------------------------------------------------------------------------- */
/* 2. The questions                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.parent_form_questions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  form_id     uuid not null references public.parent_forms(id) on delete cascade,

  /** Dense, 1-based, rewritten wholesale by the builder on every save. */
  position    int  not null,

  /**
   * What kind of answer this asks for.
   *
   * `section` is not a question at all — it is a titled break with descriptive
   * text, and it is in this table rather than a second one because a form is
   * ONE ordered list and splitting it across two tables makes every renderer,
   * every re-order and every export merge them back together first.
   */
  kind        text not null check (kind in (
                'short_text', 'long_text', 'number', 'date',
                'single_choice', 'multi_choice', 'dropdown',
                'yes_no', 'rating', 'file', 'section'
              )),

  label       text not null,
  /** The grey line under the question. Where "as printed on the certificate" goes. */
  help_text   text,
  is_required boolean not null default false,

  /** Choices, for the three choice kinds. `["Yes, by bus", "No"]`. */
  options     jsonb not null default '[]'::jsonb,

  /**
   * Per-kind knobs, kept as one document rather than eleven mostly-null columns:
   *   number → {"min":0,"max":100}
   *   rating → {"scale":5}
   *   file   → {"maxFiles":3,"accept":["application/pdf","image/jpeg"]}
   */
  settings    jsonb not null default '{}'::jsonb,

  /* ── Conditional display ────────────────────────────────────────────────
   * "Show this only when question X was answered with one of these values."
   *
   * One level deep and backwards only — the referenced question must sit
   * EARLIER in the list, which `parent_form_questions_condition_order` does not
   * enforce in the database (it cannot see position across rows cheaply) but
   * the builder does, and the renderer treats a forward or missing reference as
   * "always show" rather than hiding the question forever.
   *
   * A hidden question is never required. That rule lives in the renderer and
   * in `submit`, and it is the whole reason this is a column rather than a
   * client-side nicety: a form that demands an answer to a question it is not
   * showing cannot be submitted, and the parent cannot see why.
   */
  show_when_question_id uuid references public.parent_form_questions(id) on delete set null,
  show_when_values      text[] not null default '{}'::text[],

  created_at  timestamptz not null default now(),

  unique (form_id, position) deferrable initially deferred
);

comment on table public.parent_form_questions is
  'The ordered blocks of a form. `section` is a titled break rather than a '
  'question; it lives here so a form stays one ordered list.';
comment on column public.parent_form_questions.show_when_question_id is
  'Conditional display: show this only when that question holds one of '
  'show_when_values. A dangling or forward reference means "always show" — '
  'failing open, because a permanently hidden required question is unanswerable.';

create index if not exists parent_form_questions_form_idx
  on public.parent_form_questions (form_id, position);


/* -------------------------------------------------------------------------- */
/* 3. Who it was issued to                                                    */
/* -------------------------------------------------------------------------- */

create table if not exists public.parent_form_recipients (
  form_id     uuid not null references public.parent_forms(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,

  /**
   * The child's class AT ISSUE.
   *
   * Denormalised on purpose, and it is not laziness. A form issued to VI-A in
   * September is answered by the children who were in VI-A in September; if the
   * export reads the class live, a promotion in April silently rewrites the
   * history of who was asked. This column is what the file name and the
   * spreadsheet are built from.
   */
  class_at_issue text,
  issued_at   timestamptz not null default now(),

  primary key (form_id, student_id)
);

comment on table public.parent_form_recipients is
  'The list a form was issued to, frozen at publish. Re-issuing to a widened '
  'audience adds rows; it never removes them.';

create index if not exists parent_form_recipients_student_idx
  on public.parent_form_recipients (student_id, form_id);


/* -------------------------------------------------------------------------- */
/* 4. The answer                                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.parent_form_responses (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  form_id      uuid not null references public.parent_forms(id) on delete cascade,
  student_id   uuid not null references public.students(id) on delete cascade,

  /**
   * draft → submitted.
   *
   * A `draft` exists because a form with a file upload cannot be filled in one
   * sitting on a phone: the parent needs to go and photograph the certificate.
   * It is invisible to the school's response table and counts as "not yet
   * replied", which is the honest reading — nobody has told the school anything.
   */
  status       text not null default 'draft'
               check (status in ('draft', 'submitted')),

  /** The profile that pressed Send. A family may have two logins. */
  submitted_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (form_id, student_id)
);

comment on table public.parent_form_responses is
  'One per child per form. A draft is a half-filled form on somebody''s phone '
  'and counts as no reply at all.';

create index if not exists parent_form_responses_form_idx
  on public.parent_form_responses (form_id, status);

create table if not exists public.parent_form_answers (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  response_id   uuid not null references public.parent_form_responses(id) on delete cascade,
  question_id   uuid not null references public.parent_form_questions(id) on delete cascade,

  /* ── Why five typed columns and not one jsonb ────────────────────────────
   * Because the answer leaves this building as a spreadsheet. A date stored in
   * jsonb arrives in Excel as the text "2026-09-02" and does not sort; a number
   * arrives as text and does not sum. `report-workbook.ts` writes real cell
   * types from a declared format, and it can only do that if the column it is
   * handed already knows what it is.
   */
  answer_text   text,
  answer_number numeric,
  answer_date   date,
  /** The ticked choices, for multi_choice. Single choice uses answer_text. */
  answer_options text[] not null default '{}'::text[],

  /**
   * Uploaded files: `[{"path":"…","name":"…","size":123,"type":"…"}]`.
   *
   * `path` is a key inside the private `parent-form-uploads` bucket — never a
   * URL, for the reason `communication/attachments.ts` sets out at length: a
   * stored signed URL is a link that rots, and the file somebody digs up two
   * terms later is exactly the one whose link has died. `name` is what the
   * parent's phone called it, kept only so the parent recognises their own
   * upload; the school never sees it. What the school downloads is named from
   * the child.
   */
  files         jsonb not null default '[]'::jsonb,

  updated_at    timestamptz not null default now(),

  unique (response_id, question_id)
);

comment on column public.parent_form_answers.files is
  'Paths inside the private parent-form-uploads bucket, plus the name the '
  'parent''s device gave the file. The school''s download is renamed from the '
  'child — see src/features/forms/files.ts.';

create index if not exists parent_form_answers_response_idx
  on public.parent_form_answers (response_id);
create index if not exists parent_form_answers_question_idx
  on public.parent_form_answers (question_id);


/* -------------------------------------------------------------------------- */
/* 5. Is this form still taking answers?                                      */
/*                                                                            */
/* One function, because four callers need the same answer and they must not   */
/* drift: the portal's list, the portal's form page, the RLS write policies    */
/* below, and the submit action. A school that closes a form at 4pm and finds  */
/* answers still arriving at 5 has been failed by a second opinion somewhere.  */
/* -------------------------------------------------------------------------- */

create or replace function public.parent_form_is_open(p_form_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select f.status = 'published'
     and (f.opens_on  is null or f.opens_on  <= (now() at time zone 'Asia/Kolkata')::date)
     -- `closes_on` is inclusive: "by Friday" means Friday still counts.
     and (f.closes_on is null or f.closes_on >= (now() at time zone 'Asia/Kolkata')::date)
    from public.parent_forms f
   where f.id = p_form_id
$$;

comment on function public.parent_form_is_open(uuid) is
  'The single opinion on whether a form accepts answers. Read by the portal, '
  'the submit action and the RLS write policies, so they cannot disagree.';

grant execute on function public.parent_form_is_open(uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 6. updated_at                                                              */
/* -------------------------------------------------------------------------- */

drop trigger if exists parent_forms_touch on public.parent_forms;
create trigger parent_forms_touch before update on public.parent_forms
  for each row execute function public.touch_updated_at();

drop trigger if exists parent_form_responses_touch on public.parent_form_responses;
create trigger parent_form_responses_touch before update on public.parent_form_responses
  for each row execute function public.touch_updated_at();

drop trigger if exists parent_form_answers_touch on public.parent_form_answers;
create trigger parent_form_answers_touch before update on public.parent_form_answers
  for each row execute function public.touch_updated_at();


/* -------------------------------------------------------------------------- */
/* 7. RLS — the staff arm                                                     */
/*                                                                            */
/* Forms are gated by `communication`, not by a page key of their own. A form  */
/* is the school asking families a question; the person who sends the circular */
/* is the person who sends the form, and minting a twelfth permission would    */
/* mean every school has to go and grant it before anybody can see the         */
/* feature. `apply_tenant_rls` gives the four staff policies in the house      */
/* idiom; the family arms are added on top of each.                           */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('parent_forms',            'communication');
select public.apply_tenant_rls('parent_form_questions',   'communication');
select public.apply_tenant_rls('parent_form_recipients',  'communication');
select public.apply_tenant_rls('parent_form_responses',   'communication');
select public.apply_tenant_rls('parent_form_answers',     'communication');


/* -------------------------------------------------------------------------- */
/* 8. RLS — the family arm                                                    */
/*                                                                            */
/* Every clause below hangs off `iam.guardian_student_ids()` (0133), which is  */
/* EMPTY for everybody who is not a parent or a student. That is what makes    */
/* these fail closed: a staff login gets nothing extra from them, and a family */
/* login gets exactly the children it is linked to.                            */
/* -------------------------------------------------------------------------- */

/* ── The form itself: readable once published, to a child it was issued to ── */
drop policy if exists parent_forms_select on public.parent_forms;
create policy parent_forms_select on public.parent_forms for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', false))
      or (
        status in ('published', 'closed')
        and (select public.can_access('parent_forms', false))
        and exists (
          select 1 from public.parent_form_recipients r
           where r.form_id = parent_forms.id
             and r.student_id = any ((select iam.guardian_student_ids())::uuid[])
        )
      )
    )
  );

/*
 * A closed form stays READABLE to the family that answered it.
 *
 * The alternative — dropping it off the portal the moment it closes — is the
 * behaviour every parent reads as "my submission was lost". They filled in a
 * medical declaration, they want to see that it went, and the school wants
 * them to be able to check rather than ring. Writing is a separate question,
 * and `parent_form_is_open()` answers it in the policies below.
 */

drop policy if exists parent_form_questions_select on public.parent_form_questions;
create policy parent_form_questions_select on public.parent_form_questions for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', false))
      or exists (
        select 1 from public.parent_forms f
         where f.id = parent_form_questions.form_id
           and f.status in ('published', 'closed')
      )
    )
  );

/* A family may see that it was issued the form — for its own children only. */
drop policy if exists parent_form_recipients_select on public.parent_form_recipients;
create policy parent_form_recipients_select on public.parent_form_recipients for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', false))
      or (student_id = any ((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_forms', false)))
    )
  );

/* ── The response: the one thing a family WRITES ──────────────────────────── */

drop policy if exists parent_form_responses_select on public.parent_form_responses;
create policy parent_form_responses_select on public.parent_form_responses for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', false))
      or (student_id = any ((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_forms', false)))
    )
  );

/*
 * Insert requires all four of: the child is mine, the school granted `edit` on
 * the portal page, the form was actually issued to this child, and the form is
 * open. The third is the one that matters most — without it a parent who knows
 * a form id could answer a form addressed to somebody else's class.
 */
drop policy if exists parent_form_responses_insert on public.parent_form_responses;
create policy parent_form_responses_insert on public.parent_form_responses for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or (
        student_id = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.can_access('parent_forms', true))
        and (select public.parent_form_is_open(form_id))
        and exists (
          select 1 from public.parent_form_recipients r
           where r.form_id = parent_form_responses.form_id
             and r.student_id = parent_form_responses.student_id
        )
      )
    )
  );

/*
 * Update is how a draft becomes a submission, and how a parent revises one
 * before the form closes. `allow_edit` is read HERE rather than only in the
 * action, because "final on submit" is a promise the school makes to whoever
 * signs the form — a promise kept in application code is kept until the next
 * code path learns to write.
 */
drop policy if exists parent_form_responses_update on public.parent_form_responses;
create policy parent_form_responses_update on public.parent_form_responses for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or (
        student_id = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.can_access('parent_forms', true))
        and (select public.parent_form_is_open(form_id))
        and (
          status = 'draft'
          or exists (select 1 from public.parent_forms f
                      where f.id = parent_form_responses.form_id and f.allow_edit)
        )
      )
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or (student_id = any ((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_forms', true))
          and (select public.parent_form_is_open(form_id)))
    )
  );

/*
 * No family delete arm, deliberately. A parent withdrawing a submitted consent
 * by deleting the row would leave the school unable to tell "never answered"
 * from "answered and thought better of it". Revision is the supported move.
 */
drop policy if exists parent_form_responses_delete on public.parent_form_responses;
create policy parent_form_responses_delete on public.parent_form_responses for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('communication', true))
  );

/* ── The answers follow their response, on all four verbs ─────────────────── */

create or replace function public.parent_form_answer_is_mine(p_response_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
      from public.parent_form_responses resp
      join public.parent_forms f on f.id = resp.form_id
     where resp.id = p_response_id
       and resp.student_id = any ((select iam.guardian_student_ids())::uuid[])
       and public.parent_form_is_open(resp.form_id)
       and (resp.status = 'draft' or f.allow_edit)
  )
$$;

comment on function public.parent_form_answer_is_mine(uuid) is
  'Whether the caller''s family owns this response AND may still write to it. '
  'Definer only to reach iam.guardian_student_ids(), which is empty for '
  'everybody who is not a family login.';

grant execute on function public.parent_form_answer_is_mine(uuid) to authenticated;

drop policy if exists parent_form_answers_select on public.parent_form_answers;
create policy parent_form_answers_select on public.parent_form_answers for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', false))
      or (
        (select public.can_access('parent_forms', false))
        and exists (
          select 1 from public.parent_form_responses resp
           where resp.id = parent_form_answers.response_id
             and resp.student_id = any ((select iam.guardian_student_ids())::uuid[])
        )
      )
    )
  );

drop policy if exists parent_form_answers_insert on public.parent_form_answers;
create policy parent_form_answers_insert on public.parent_form_answers for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or ((select public.can_access('parent_forms', true))
          and (select public.parent_form_answer_is_mine(response_id)))
    )
  );

drop policy if exists parent_form_answers_update on public.parent_form_answers;
create policy parent_form_answers_update on public.parent_form_answers for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or ((select public.can_access('parent_forms', true))
          and (select public.parent_form_answer_is_mine(response_id)))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or ((select public.can_access('parent_forms', true))
          and (select public.parent_form_answer_is_mine(response_id)))
    )
  );

/* A parent un-ticking every box on a multi-choice deletes the answer row. */
drop policy if exists parent_form_answers_delete on public.parent_form_answers;
create policy parent_form_answers_delete on public.parent_form_answers for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_access('communication', true))
      or ((select public.can_access('parent_forms', true))
          and (select public.parent_form_answer_is_mine(response_id)))
    )
  );


/* -------------------------------------------------------------------------- */
/* 9. The portal page key                                                     */
/*                                                                            */
/* `parent_forms` joins the eleven of 0133 and the `parent_library` of 0217.   */
/* It carries `edit`, and edit means something specific here: submit an answer.*/
/* A school that wants families to READ a form and reply on paper leaves edit  */
/* off, and the portal shows the questions with no Send button.                */
/* -------------------------------------------------------------------------- */

create or replace function public.ensure_parent_role(p_school_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, description, is_system, scope)
    values (p_school_id, 'Parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  update public.roles set scope = 'parent', is_system = true
   where id = v_role_id and scope <> 'parent';

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values
      (p_school_id, v_role_id, v_page,
       v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

grant execute on function public.ensure_parent_role(uuid) to authenticated;

/*
 * ── And now for the schools that already exist ────────────────────────────
 *
 * Editing `ensure_parent_role` grants nothing to anybody. It runs when a
 * school is created, and every school on this system was created before this
 * migration — so without the block below, `parent_forms` would be a page key
 * that no Parent role holds, in every tenant, and the feature would ship
 * invisible. That has happened here before; it is worth the eight lines.
 *
 * `do nothing` on conflict, so a school that has already made up its own mind
 * about this page keeps its decision.
 */
insert into public.role_permissions (school_id, role_id, page_key, can_view, can_edit, can_print)
select r.school_id, r.id, 'parent_forms', true, true, false
  from public.roles r
 where r.scope = 'parent'
on conflict (role_id, page_key) do nothing;


/* -------------------------------------------------------------------------- */
/* 10. The bucket                                                             */
/*                                                                            */
/* Private, 10 MB a file — the same ceiling `transport-docs` and               */
/* `communication-attachments` use, and for the same reason: it is comfortably */
/* more than a phone photograph of a certificate and comfortably less than a   */
/* video somebody uploads by accident.                                        */
/*                                                                            */
/* Every object is addressed `{school}/{form}/{student}/{uuid}.{ext}`. The     */
/* readable name — Arjun_Kumar_ADM1042_VI-A.pdf — is NOT in the path; it is    */
/* derived at download from the child as they are on that day. See the header  */
/* of this file.                                                              */
/* -------------------------------------------------------------------------- */

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'parent-form-uploads',
  'parent-form-uploads',
  false,
  10485760, -- 10 MB
  array[
    'application/pdf',
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/heic',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

/*
 * `image/heic` is on that list because half the parents in this country are on
 * an iPhone, and a photograph of a birth certificate taken on one is a HEIC.
 * Rejecting it produces a support call, not a JPEG.
 */

-- The tenant guard is the first folder segment re-derived from the session,
-- never trusted from the path the browser sent. The family arm additionally
-- checks the THIRD segment — the student — against the caller's own children.
drop policy if exists parent_form_uploads_select on storage.objects;
create policy parent_form_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', false))
      or (
        (select public.can_access('parent_forms', false))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
      )
    )
  );

drop policy if exists parent_form_uploads_insert on storage.objects;
create policy parent_form_uploads_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', true))
      or (
        (select public.can_access('parent_forms', true))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.parent_form_is_open(
               (storage.foldername(objects.name))[2]::uuid))
      )
    )
  );

drop policy if exists parent_form_uploads_update on storage.objects;
create policy parent_form_uploads_update on storage.objects for update to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('communication', true))
  );

/*
 * A parent replacing a file DELETES the old one and uploads a new one, rather
 * than updating in place — the path carries a fresh uuid every time, so there
 * is nothing to update. The delete arm is what makes "remove this attachment"
 * work before submitting.
 */
drop policy if exists parent_form_uploads_delete on storage.objects;
create policy parent_form_uploads_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', true))
      or (
        (select public.can_access('parent_forms', true))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.parent_form_is_open(
               (storage.foldername(objects.name))[2]::uuid))
      )
    )
  );


/* -------------------------------------------------------------------------- */
/* 11. Publishing — where an audience becomes a list of children              */
/*                                                                            */
/* A definer function rather than a loop in the action, for two reasons. It    */
/* must be ATOMIC: a form that flips to `published` and then fails halfway     */
/* through writing its recipients is visible to nobody and counted against a   */
/* denominator of forty. And it must be RE-RUNNABLE: "publish" and "re-issue   */
/* to the children admitted since" are the same operation, so the insert is    */
/* additive and conflicts do nothing.                                         */
/* -------------------------------------------------------------------------- */

create or replace function public.parent_form_publish(
  p_form_id  uuid,
  p_audience jsonb default null
)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school   uuid;
  v_audience jsonb;
  v_kind     text;
  v_added    integer;
begin
  select school_id, coalesce(p_audience, audience)
    into v_school, v_audience
    from public.parent_forms
   where id = p_form_id;

  if v_school is null then
    raise exception 'That form no longer exists.';
  end if;

  -- Definer, so the caller's grant is checked HERE rather than by the RLS this
  -- function bypasses. `communication` + edit is the same gate the screen uses.
  if v_school <> public.current_school_id()
     or not public.can_access('communication', true) then
    raise exception 'You do not have permission to publish forms.';
  end if;

  if not exists (select 1 from public.parent_form_questions
                  where form_id = p_form_id and kind <> 'section') then
    raise exception 'Add at least one question before publishing this form.';
  end if;

  v_kind := coalesce(v_audience ->> 'kind', 'all');

  /*
   * `promoted = false` and `status = 'active'` on every arm.
   *
   * The promoted row is last year's copy of the child and is read-only history
   * (0004); issuing a form to it would put the same family in the list twice,
   * once against a class they left in March. An inactive student has left.
   */
  with chosen as (
    select s.id,
           nullif(trim(coalesce(s.class_name, '') || ' ' || coalesce(s.section, '')), '') as class_at_issue
      from public.students s
     where s.school_id = v_school
       and s.status = 'active'
       and s.promoted = false
       and (
         v_kind = 'all'
         or (v_kind = 'classes'
             and s.class_name = any (
               select jsonb_array_elements_text(coalesce(v_audience -> 'classes', '[]'::jsonb))))
         or (v_kind = 'students'
             and s.id::text = any (
               select jsonb_array_elements_text(coalesce(v_audience -> 'students', '[]'::jsonb))))
       )
  )
  insert into public.parent_form_recipients (form_id, student_id, school_id, class_at_issue)
  select p_form_id, chosen.id, v_school, chosen.class_at_issue
    from chosen
  on conflict (form_id, student_id) do nothing;

  get diagnostics v_added = row_count;

  update public.parent_forms
     set status       = 'published',
         audience     = v_audience,
         -- Kept from the FIRST publish. A re-issue is not a new form, and the
         -- date on the parent's screen should not jump when the office adds
         -- three children admitted last week.
         published_at = coalesce(published_at, now()),
         closed_at    = null
   where id = p_form_id;

  return v_added;
end $$;

comment on function public.parent_form_publish(uuid, jsonb) is
  'Turns the chosen audience into frozen recipient rows and opens the form. '
  'Additive and re-runnable — the same call re-issues to children admitted '
  'since. Returns how many were newly added.';

grant execute on function public.parent_form_publish(uuid, jsonb) to authenticated;


/* -------------------------------------------------------------------------- */
/* 12. The counts the list screen needs                                       */
/*                                                                            */
/* Three numbers per form, for a page that shows twenty of them. Doing this in */
/* the action means twenty round trips, or one query that pulls every          */
/* recipient row in the school to count them in JavaScript.                    */
/* -------------------------------------------------------------------------- */

create or replace function public.parent_form_counts(p_form_ids uuid[])
returns table (form_id uuid, issued integer, submitted integer, drafted integer)
language sql stable security definer set search_path = '' as $$
  select f.id,
         (select count(*)::int from public.parent_form_recipients r where r.form_id = f.id),
         (select count(*)::int from public.parent_form_responses resp
           where resp.form_id = f.id and resp.status = 'submitted'),
         (select count(*)::int from public.parent_form_responses resp
           where resp.form_id = f.id and resp.status = 'draft')
    from public.parent_forms f
   where f.id = any (p_form_ids)
     and f.school_id = public.current_school_id()
     and public.can_access('communication', false)
$$;

comment on function public.parent_form_counts(uuid[]) is
  'Issued / submitted / drafted per form, in one round trip for a whole list '
  'screen. Definer, but it re-checks the school and the grant itself.';

grant execute on function public.parent_form_counts(uuid[]) to authenticated;

-- =============================================================================
-- 0226 — the school profile grows up, and a class learns which board it runs.
--
-- ── What a school profile could not say ────────────────────────────────────
-- `schools` (0001) held a name, one free-text address line, a phone, an email
-- and a single `board` string. That is the letterhead of a one-wing school and
-- nothing else. Three things it could not record:
--
--   * Where the school actually is. "Address" was one box, so the city, the
--     state and the PIN went into it in whatever order the person typing
--     preferred — and every printed document, TC and receipt that wants the
--     town on its own line had nowhere to read it from.
--   * How to reach it beyond one number. A school has a landline and a mobile,
--     and a website that belongs on the sign-in page and on every letter.
--   * More than one affiliation. `board` is a single text column, and a school
--     running a CBSE wing and a state-board wing has to pick one and lie about
--     the other. This is the common case in India, not an exotic one.
--
-- ── Why `boards` is an array and `board` stays ─────────────────────────────
-- The affiliations of a school are a short, unordered set that is read far
-- more often than it is written and is never joined against anything — an
-- array is the right shape, and a `school_boards` table would be a join on
-- every letterhead render to answer a question with three rows in it.
--
-- `board` is NOT dropped. The platform console (`master/tenants`) filters and
-- exports on it, `school_by_code` and `school_by_subdomain` return it to the
-- unauthenticated sign-in page, and both were written against a scalar. It is
-- kept as the PRIMARY affiliation — `boards[1]` — and a trigger holds the two
-- in step so neither side can drift, whichever one a caller happens to write.
--
-- ── Why a class carries a board rather than a board carrying classes ───────
-- A school with two affiliations runs two ladders of classes, and until now
-- both landed in one undifferentiated list. `classes.board` tags each rung
-- with the wing it belongs to, which is all the Classes screen needs to show
-- one tab per board and all the Terms screen needs to group its class picker.
--
-- The `unique (academic_session_id, name)` constraint from 0002 is deliberately
-- LEFT ALONE. Students carry their class as a NAME (`students.class_name`), as
-- do fee structures and the timetable; two classes called "Class 1" in one
-- session would silently merge every roll count, fee mapping and mark sheet
-- between the two wings. So the board is a tag on a rung that is still uniquely
-- named — "Class 1 (CBSE)" and "Class 1 (State)" — and the class dialog
-- suggests exactly that name when a rung is taken under another board.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The profile columns                                                     */
/* -------------------------------------------------------------------------- */

alter table public.schools add column if not exists boards          text[] not null default '{}';
alter table public.schools add column if not exists website         text;
alter table public.schools add column if not exists photo_url       text;
alter table public.schools add column if not exists alternate_phone text;
alter table public.schools add column if not exists city            text;
alter table public.schools add column if not exists state           text;
alter table public.schools add column if not exists pincode         text;
alter table public.schools add column if not exists country         text;
alter table public.schools add column if not exists affiliation_no  text;

comment on column public.schools.boards is
  'Every board this school is affiliated to (0226). boards[1] is the primary one and mirrors the legacy scalar `board`.';
comment on column public.schools.board is
  'The PRIMARY affiliation. Kept in step with boards[1] by trg_schools_boards (0226); read by school_by_code, school_by_subdomain and the platform console.';
comment on column public.schools.photo_url is
  'A photograph of the school itself — the building or campus (0226). Distinct from logo_url, which is the crest.';
comment on column public.schools.affiliation_no is
  'The affiliation / recognition number the board issued. Printed on transfer certificates and mark sheets (0226).';

-- Blank is not an affiliation. An empty string in the array would render as a
-- nameless tab on the Classes screen and as a stray comma on a letterhead.
alter table public.schools drop constraint if exists schools_boards_non_empty;
alter table public.schools add constraint schools_boards_non_empty check (
  not (boards && array['']::text[])
);

-- A website is stored as an absolute URL so every consumer can put it straight
-- into an href. "www.school.com" typed into the form is normalised to one by
-- the server action before it ever reaches this check.
alter table public.schools drop constraint if exists schools_website_format;
alter table public.schools add constraint schools_website_format check (
  website is null or website ~ '^https?://[^\s]+$'
);

/* -------------------------------------------------------------------------- */
/* 2. Backfill, then keep the scalar and the array honest                     */
/* -------------------------------------------------------------------------- */

-- Existing schools already answered the question once, in the scalar.
update public.schools
   set boards = array[btrim(board)]
 where cardinality(boards) = 0
   and board is not null
   and btrim(board) <> '';

/**
 * One affiliation, written in two places, reconciled in one.
 *
 * The settings form writes `boards`; the platform console and the 0001 setup
 * form write `board`. Rather than teach every caller about the other column,
 * whichever side moved wins and the other follows:
 *
 *   * `boards` changed → `board` becomes its first element.
 *   * only `board` changed → it is folded into `boards`, replacing the old
 *     primary and keeping any secondary affiliations behind it.
 *
 * A school genuinely affiliated to nothing clears both, which is why the null
 * branch sets `board` to null rather than leaving the previous value standing.
 */
create or replace function public.sync_school_boards()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_boards text[];
begin
  -- Trim, drop blanks, de-duplicate, and keep the order as it was given: the
  -- first element is the primary affiliation, not an alphabetical accident.
  if new.boards is not null then
    select coalesce(array_agg(b order by ord), '{}'::text[])
      into v_boards
      from (
        select distinct on (lower(btrim(b))) btrim(b) as b, ord
          from unnest(new.boards) with ordinality as t(b, ord)
         where btrim(coalesce(b, '')) <> ''
         order by lower(btrim(b)), ord
      ) deduped;
    new.boards := v_boards;
  else
    new.boards := '{}';
  end if;

  if tg_op = 'INSERT' and cardinality(new.boards) = 0
     and btrim(coalesce(new.board, '')) <> '' then
    -- Only the scalar was supplied. This is every INSERT that predates 0226 —
    -- the first-run setup form and the platform console both write `board` and
    -- have never heard of the array. Seeding it here is what stops a school
    -- created through either of them coming out with no affiliation at all.
    --
    -- Restricted to INSERT deliberately. Firing on UPDATE too made removing the
    -- last board impossible: School profile writes `boards = '{}'`, the scalar
    -- still held the old value, and this branch put it straight back — the form
    -- reported success and the board reappeared on the next render. An UPDATE
    -- that moves only the scalar is the `elsif` below; an UPDATE that empties
    -- the array means what it says.
    new.boards := array[btrim(new.board)];

  elsif tg_op = 'UPDATE'
     and new.boards is not distinct from old.boards
     and new.board is distinct from old.board then
    -- Only the scalar moved. Fold it in as the primary, keeping the rest.
    if btrim(coalesce(new.board, '')) = '' then
      new.boards := (select coalesce(array_agg(b), '{}'::text[])
                       from unnest(new.boards) as b
                      where lower(b) <> lower(btrim(coalesce(old.board, '~none~'))));
    else
      new.boards := array[btrim(new.board)] || (
        select coalesce(array_agg(b), '{}'::text[])
          from unnest(new.boards) as b
         where lower(b) <> lower(btrim(new.board))
           and lower(b) <> lower(btrim(coalesce(old.board, '~none~')))
      );
    end if;
  end if;

  new.board := nullif(new.boards[1], '');
  return new;
end $$;

comment on function public.sync_school_boards() is
  'Holds schools.board (primary affiliation) in step with schools.boards (0226).';

drop trigger if exists trg_schools_boards on public.schools;
create trigger trg_schools_boards before insert or update on public.schools
  for each row execute function public.sync_school_boards();

/* -------------------------------------------------------------------------- */
/* 3. The class board                                                         */
/* -------------------------------------------------------------------------- */

alter table public.classes add column if not exists board text;

comment on column public.classes.board is
  'Which of the school''s boards this class runs under (0226). Null means it is not tied to one — the only value a single-affiliation school ever has.';

-- The Classes screen reads one board''s ladder at a time, and the Terms picker
-- groups by the same column.
create index if not exists idx_classes_session_board
  on public.classes (academic_session_id, board);

-- Same reasoning as the array: a blank tag is a tab with no name on it.
alter table public.classes drop constraint if exists classes_board_non_empty;
alter table public.classes add constraint classes_board_non_empty check (
  board is null or btrim(board) <> ''
);

/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Proved against a throwaway school, inside a block that is rolled back.
 *
 * ── Why not a real tenant ──────────────────────────────────────────────────
 * An earlier version borrowed the oldest school, wrote test boards over it and
 * put the original back at the end. That restore ran through the very trigger
 * the block exists to test, which is circular — and when the trigger
 * misbehaved the restore misbehaved with it, leaving a live school carrying an
 * affiliation ("ICSE") that only this block ever writes.
 *
 * ── Why rolled back rather than deleted ────────────────────────────────────
 * A school cannot simply be deleted: inserting one seeds its tenant defaults,
 * and `refuse_fee_delete` (0044) blocks the cascade into `fee_types` on the way
 * out — correctly, since receipts are allocated against fee heads. So the probe
 * is undone instead of removed. A PL/pgSQL block with an `exception` clause is
 * a savepoint, so raising a sentinel at the end of it rewinds every row the
 * probe touched, seeded defaults included, and leaves the database exactly as
 * it was found.
 *
 * A genuine assertion failure is caught by the same handler, so it is stashed
 * and re-raised outside the block — otherwise the rollback would swallow the
 * failure it exists to report.
 */
do $$
declare
  v_school uuid;
  v_error  text;
begin
  begin
    insert into public.schools (name, code, is_active)
    values ('0226 probe', 'ZZ0226PROBE', false)
    returning id into v_school;

    -- Writing the array must set the scalar, de-duplicate and drop blanks.
    update public.schools
       set boards = array['CBSE', ' cbse ', '', 'State Board']
     where id = v_school;

    if (select board from public.schools where id = v_school) is distinct from 'CBSE' then
      raise exception 'boards[1] did not reach the board scalar';
    end if;
    if (select boards from public.schools where id = v_school)
       is distinct from array['CBSE', 'State Board'] then
      raise exception 'boards were not de-duplicated, got %',
        (select boards from public.schools where id = v_school);
    end if;

    -- Writing only the scalar must fold it in front without losing the rest.
    update public.schools set board = 'ICSE' where id = v_school;

    if (select boards from public.schools where id = v_school)
       is distinct from array['ICSE', 'State Board'] then
      raise exception 'the board scalar was not folded into boards, got %',
        (select boards from public.schools where id = v_school);
    end if;

    -- Emptying the array must actually empty it. The scalar still holds the old
    -- primary here, and an earlier version of this trigger read that as "only
    -- the scalar was supplied" and put back the board just removed — so School
    -- profile could never drop a school's last affiliation.
    update public.schools set boards = '{}' where id = v_school;

    if (select cardinality(boards) from public.schools where id = v_school) <> 0 then
      raise exception 'clearing boards did not stick, got %',
        (select boards from public.schools where id = v_school);
    end if;
    if (select board from public.schools where id = v_school) is not null then
      raise exception 'the board scalar survived its array being cleared';
    end if;

    -- An INSERT that knows only the scalar — the first-run setup form, and the
    -- platform console — must still come out with the array filled in.
    insert into public.schools (name, code, is_active, board)
    values ('0226 probe two', 'ZZ0226PROBE2', false, 'CBSE')
    returning id into v_school;

    if (select boards from public.schools where id = v_school)
       is distinct from array['CBSE'] then
      raise exception 'an insert with only `board` did not seed `boards`, got %',
        (select boards from public.schools where id = v_school);
    end if;

    -- Everything above is undone here. Nothing this block wrote survives.
    raise exception 'ZZ_0226_ROLLBACK';
  exception
    when others then
      if sqlerrm <> 'ZZ_0226_ROLLBACK' then
        v_error := sqlerrm;
      end if;
  end;

  if v_error is not null then
    raise exception '0226 verification failed: %', v_error;
  end if;

  raise notice '0226: school profile columns and board sync verified';
end $$;

notify pgrst, 'reload schema';

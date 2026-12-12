-- =============================================================================
-- 0094 — MORE THAN ONE RUN PER DOCUMENT, AND MORE THAN ONE THING TO SPLIT IT BY.
--
-- ── What 0089 built, and where it stops ────────────────────────────────────
-- 0089 gave each kind of document ONE series: one prefix, one width, one
-- counter shape, and a choice between counting once for the school, once per
-- design, or once per design and class. That covers a school with one fee
-- counter and one register per certificate. It does not cover the school this
-- was written for:
--
--   * The transport desk issues its own receipts and keeps its own book. Its
--     numbers are TPT/0001, and they are not the tuition counter's.
--   * A fee due certificate for the senior school is filed apart from the
--     junior one, under a different letterhead and a different run.
--   * The RTE register is kept separately from the general one, because it is
--     inspected separately.
--
-- Each is the same request: MORE THAN ONE named run for one kind of document,
-- and a rule that says which documents fall into which run.
--
-- ── The model ──────────────────────────────────────────────────────────────
-- Two additions, both to the shape rather than to the position:
--
--   1. `number_series` may now hold several rows per document type. The one
--      with a null `name` is the default — what a document falls back to when
--      no rule claims it, and the row 0089 already wrote. Every other row is a
--      named run.
--
--   2. `number_series_targets` says which documents a named run claims: a
--      design, a class, a fee head, a student fee category, or several of
--      each. A run carrying targets of two kinds claims only documents that
--      match BOTH, which is how "transport fees, senior school" is expressed.
--
-- And the counter shape stops being an enum of three and becomes four
-- independent switches — by design, by class, by fee head, by fee category —
-- because 'template_class' could not express "per class, whatever the design"
-- and had nowhere to put a fee head at all.
--
-- ── The rule this migration must not break ─────────────────────────────────
-- Not one counter in any school may move.
--
-- That is why the default series keeps the counter keys 0089 and 0084 built —
-- `receipt||`, `letter|Bonafide Certificate|V` — byte for byte, and why the
-- name only enters the key for a NAMED run, which by definition has no history
-- to preserve. It is also why the fee-head and fee-category segments are
-- appended only when one of those switches is on: a school that never asks for
-- them has a key identical to yesterday's.
--
-- And it is why nothing is seeded. 0089's rule stands: a school with no row for
-- a document type still numbers from `number_series_defaults`, and
-- `next_employee_no` still reads the absence of a row as "this school types its
-- own staff codes". Seeding a default row per school per document type would
-- have been tidier and would have silently taken over every school's staff
-- numbering on the afternoon this was applied.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A series gets an identity, a name and four switches                     */
/* -------------------------------------------------------------------------- */

alter table public.number_series
  add column if not exists id uuid not null default gen_random_uuid(),
  -- Null is the default run. Not the empty string: '' is a name a school could
  -- type by accident, and a partial unique index can say "exactly one row with
  -- no name per document type" in a way a magic string cannot.
  add column if not exists name text
    constraint number_series_name_format
    check (name is null or (btrim(name) <> '' and name !~ '[[:cntrl:]]' and length(name) <= 40)),
  add column if not exists by_template boolean not null default false,
  add column if not exists by_class boolean not null default false,
  add column if not exists by_fee_type boolean not null default false,
  add column if not exists by_fee_category boolean not null default false,
  -- Which named run is tried first when two claim the same document equally
  -- well. Without it the tie is broken by name, which is alphabetical order
  -- pretending to be a decision.
  add column if not exists sort_order int not null default 0;

comment on column public.number_series.name is
  'What the school calls this run. Null is the default run — the one a document '
  'falls back to when no target claims it. See 0094.';

-- The three-way scope becomes four switches, carried across exactly.
--
--   school          → nothing on
--   template        → by_template
--   template_class  → by_template + by_class
--
-- Done before the column is dropped and guarded by `where scope is not null`,
-- so re-running this migration over a table that has already been converted
-- changes nothing.
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'number_series' and column_name = 'scope'
  ) then
    update public.number_series
       set by_template = scope in ('template', 'template_class'),
           by_class    = scope = 'template_class'
     where scope is not null;

    alter table public.number_series drop column scope;
  end if;
end $$;

-- The primary key moves to the surrogate, because the natural key now has a
-- nullable column in it and a nullable column cannot sit in a primary key.
-- Two partial indexes say what the old key said and more: one default run per
-- document type, and no two named runs sharing a name.
do $$
declare
  v_name text;
begin
  select con.conname into v_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
   where ns.nspname = 'public' and rel.relname = 'number_series' and con.contype = 'p';

  if v_name is not null and v_name <> 'number_series_pkey_id' then
    execute format('alter table public.number_series drop constraint %I', v_name);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
     where rel.relname = 'number_series' and con.conname = 'number_series_pkey_id'
  ) then
    alter table public.number_series add constraint number_series_pkey_id primary key (id);
  end if;
end $$;

-- ── Why a generated column and not two partial indexes ────────────────────
-- "One row with no name, and no two rows sharing one" is exactly two partial
-- unique indexes, and that is how this was first written. It cannot be upserted
-- onto: `ON CONFLICT` needs a real unique constraint, PostgREST names one by its
-- columns, and a partial index answers neither. The settings screen would have
-- had to read the row before deciding between an insert and an update, which is
-- a race with itself.
--
-- So the two rules become one constraint over a column that is the name with
-- its null flattened. Null still means the default run everywhere it is read;
-- '' is simply how that fact is indexed.
alter table public.number_series
  add column if not exists name_key text
    generated always as (coalesce(name, '')) stored;

drop index if exists public.number_series_one_default;
drop index if exists public.number_series_named_unique;

alter table public.number_series drop constraint if exists number_series_run_unique;
alter table public.number_series
  add constraint number_series_run_unique unique (school_id, doc_type, name_key);

/* -------------------------------------------------------------------------- */
/* 2. Which documents a named run claims                                      */
/* -------------------------------------------------------------------------- */

-- ── Why targets rather than columns on the series ──────────────────────────
-- Because a run claims SETS. "Senior school" is classes XI and XII, not one
-- class, and a transport counter may cover two fee heads. Four nullable id
-- columns would hold one of each and would have to be widened the first time a
-- school said "and also".
--
-- ── How a document is matched ──────────────────────────────────────────────
-- For every KIND of target a run carries, the document must match one of them.
-- A run targeted at {class: XI, XII} claims any senior document; add
-- {fee_type: Transport} and it claims only senior transport. So specificity is
-- the number of kinds, and the run carrying most kinds wins — see
-- `resolve_number_series`.
create table if not exists public.number_series_targets (
  series_id uuid not null references public.number_series(id) on delete cascade,

  -- Carried on the row rather than reached through the series, because every
  -- tenant policy in this database is written against a `school_id` on the
  -- table it protects, and a policy that has to join to find one is a policy
  -- that gets the join wrong once.
  school_id uuid not null references public.schools(id) on delete cascade,

  kind      text not null check (kind in ('template', 'class', 'fee_type', 'fee_category')),

  -- Deliberately not a foreign key. It points at four different tables
  -- depending on `kind`, and the alternative — four nullable columns with four
  -- references and a check that exactly one is set — is the shape
  -- `issued_documents` rejected for two subjects and would be worse for four.
  -- A target whose row is gone simply stops matching, which is the behaviour a
  -- deleted class should have anyway.
  ref_id    uuid not null,

  primary key (series_id, kind, ref_id)
);

comment on table public.number_series_targets is
  'Which documents a named number series claims: designs, classes, fee heads '
  'or student fee categories. A document must match one target of every kind '
  'the series carries. See 0094.';

create index if not exists idx_number_series_targets_school
  on public.number_series_targets(school_id, kind, ref_id);

select public.apply_tenant_rls('number_series_targets', 'settings');

/* -------------------------------------------------------------------------- */
/* 3. Four more things a prefix may stand in for                              */
/* -------------------------------------------------------------------------- */

-- The 0089 signature stays, delegating, because it is granted and because a
-- four-argument call site that suddenly means something else is the kind of
-- change that is only found in production.
create or replace function public.expand_series_tokens(
  p_text text, p_session text, p_template text, p_class text,
  p_fee_type text, p_fee_category text)
returns text language sql immutable set search_path = '' as $$
  select replace(
           replace(
             public.expand_series_tokens(p_text, p_session, p_template, p_class),
             '{fee_type}',
             coalesce(nullif(upper(regexp_replace(coalesce(p_fee_type, ''),
                                                  '[^A-Za-z0-9]', '', 'g')), ''), 'GEN')),
           '{category}',
           coalesce(nullif(upper(regexp_replace(coalesce(p_fee_category, ''),
                                                '[^A-Za-z0-9]', '', 'g')), ''), 'GEN'));
$$;

grant execute on function
  public.expand_series_tokens(text, text, text, text, text, text) to authenticated;

create or replace function public.format_series_no(
  p_prefix text, p_suffix text, p_pad int, p_n int,
  p_session text, p_template text, p_class text,
  p_fee_type text, p_fee_category text)
returns text language sql immutable set search_path = '' as $$
  select public.expand_series_tokens(p_prefix, p_session, p_template, p_class,
                                     p_fee_type, p_fee_category)
      || lpad(p_n::text, greatest(coalesce(p_pad, 4), 1), '0')
      || public.expand_series_tokens(p_suffix, p_session, p_template, p_class,
                                     p_fee_type, p_fee_category);
$$;

grant execute on function
  public.format_series_no(text, text, int, int, text, text, text, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. The counter key, widened without moving anything                        */
/* -------------------------------------------------------------------------- */

-- ── The compatibility rule, stated once ────────────────────────────────────
-- For the default run with only the two old switches, this returns exactly
-- what 0089's three-way version returned:
--
--   nothing on                → 'receipt||'
--   by_template               → 'letter|Bonafide Certificate|'
--   by_template + by_class    → 'letter|Bonafide Certificate|V'
--
-- A named run inserts '#name' after the document type; a fee switch appends two
-- more segments. Neither can collide with a key that already exists, because
-- neither shape could be produced before this migration.
create or replace function public.series_counter_key(
  p_doc_type text, p_name text,
  p_by_template boolean, p_by_class boolean,
  p_by_fee_type boolean, p_by_fee_category boolean,
  p_template text, p_class text, p_fee_type text, p_fee_category text)
returns text language sql immutable set search_path = '' as $$
  select p_doc_type
      || case when p_name is null then '' else '#' || p_name end
      || '|' || case when p_by_template then coalesce(p_template, '') else '' end
      || '|' || case when p_by_class    then coalesce(p_class, '')    else '' end
      || case
           when p_by_fee_type or p_by_fee_category
           then '|' || case when p_by_fee_type     then coalesce(p_fee_type, '')     else '' end
             || '|' || case when p_by_fee_category then coalesce(p_fee_category, '') else '' end
           else ''
         end;
$$;

grant execute on function
  public.series_counter_key(text, text, boolean, boolean, boolean, boolean,
                            text, text, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Which run a document falls into                                         */
/* -------------------------------------------------------------------------- */

-- Returns the series row a document draws from, or nothing at all when the
-- school has never configured this document type — in which case the caller
-- falls back to `number_series_defaults`, exactly as it did before.
--
-- Definer, and it reads four of the school's own tables to turn ids into the
-- names a prefix token needs. Doing that in the caller would mean the allocator
-- — which runs inside a trigger, under whatever grant the writer holds — had to
-- be able to read the fee heads table in order to stamp a receipt.
create or replace function public.resolve_number_series(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null,
  p_fee_type uuid default null, p_fee_category uuid default null,
  p_template_id uuid default null, p_class_id uuid default null)
returns public.number_series language plpgsql stable security definer set search_path = '' as $$
declare
  v_row public.number_series;
begin
  -- The best-matching named run: every kind of target it carries must be
  -- matched by this document. `not exists (… and not exists (…))` is the
  -- relational spelling of that — for no kind is there no match.
  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id
     and s.doc_type = p_doc_type
     and s.name is not null
     and exists (select 1 from public.number_series_targets t where t.series_id = s.id)
     and not exists (
       select 1
         from (select distinct t.kind from public.number_series_targets t
                where t.series_id = s.id) k
        where not exists (
          select 1 from public.number_series_targets t
           where t.series_id = s.id
             and t.kind = k.kind
             and t.ref_id = case k.kind
                              when 'template'     then p_template_id
                              when 'class'        then p_class_id
                              when 'fee_type'     then p_fee_type
                              when 'fee_category' then p_fee_category
                            end))
   order by (select count(distinct t.kind) from public.number_series_targets t
              where t.series_id = s.id) desc,
            s.sort_order,
            s.name
   limit 1;

  if found then
    return v_row;
  end if;

  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id and s.doc_type = p_doc_type and s.name is null;

  if found then
    return v_row;
  end if;

  return null;
end $$;

revoke all on function
  public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid) to authenticated;

-- The two names a prefix token needs, resolved from ids. Separate from the
-- resolver because a school-scoped series needs the names for `{fee_type}` in
-- its prefix even when it carries no targets at all.
create or replace function public.series_dimension_name(p_kind text, p_ref_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_name text;
begin
  if p_ref_id is null then
    return null;
  end if;

  if p_kind = 'fee_type' then
    select f.name into v_name from public.fee_types f where f.id = p_ref_id;
  elsif p_kind = 'fee_category' then
    select c.name into v_name from public.student_fee_categories c where c.id = p_ref_id;
  end if;

  return v_name;
end $$;

revoke all on function public.series_dimension_name(text, uuid) from public, anon;
grant execute on function public.series_dimension_name(text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The allocator, and the preview that must agree with it                  */
/* -------------------------------------------------------------------------- */

-- ── Why eight arguments and no defaults ────────────────────────────────────
-- 0089's four-argument `next_series_no` is wired into triggers, into
-- `next_tc_no`, `next_admission_number` and `assign_refund_no`, and into the
-- generated client types. It stays, and delegates. This one takes the two ids
-- the fee switches need plus the design and class ids the targets are matched
-- on — and takes them all as REQUIRED arguments, because a version with
-- defaults could be called with four and Postgres would refuse the call as
-- ambiguous rather than pick one.
create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_key       text;
  v_token     text;
  v_next      int;
begin
  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    -- A school that has configured nothing. 0089's built-in shape, and its
    -- three-way scope translated into the four switches.
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  v_key := public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                     v_by_ftype, v_by_fcat,
                                     p_template, p_class, v_fee_name, v_cat_name);

  insert into public.document_counters (school_id, series, next, session_token)
  values (p_school_id, v_key, v_start,
          case when v_reset = 'yearly' then v_token else null end)
  on conflict (school_id, series) do nothing;

  -- Unchanged from 0089, down to the reading of an unstamped counter as
  -- current: turning the yearly restart on is a decision about next session,
  -- never an instruction to restart this afternoon.
  update public.document_counters c
     set next = case
                  when v_reset = 'yearly'
                       and c.session_token is not null
                       and c.session_token <> v_token
                  then v_start + 1
                  else c.next + 1
                end,
         session_token = case when v_reset = 'yearly' then v_token else null end
   where c.school_id = p_school_id and c.series = v_key
  returning c.next - 1 into v_next;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $$;

comment on function public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) is
  'The next number for a document, from whichever run claims it. Consumes the '
  'counter. See 0094.';

revoke all on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) to authenticated;

-- 0089's signature, now a caller of the one above. Every trigger and every
-- delegating function in 0089 arrives here and comes out with the number it
-- would have had, because a document with no fee head and no category in hand
-- resolves to the default run and the legacy counter key.
create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null)
returns text language sql security definer set search_path = '' as $$
  select public.next_series_no(p_school_id, p_doc_type, p_template, p_class,
                               null::uuid, null::uuid, null::uuid, null::uuid);
$$;

revoke all on function public.next_series_no(uuid, text, text, text) from public, anon;
grant execute on function public.next_series_no(uuid, text, text, text) to authenticated;

-- The same answer, without taking it.
create or replace function public.preview_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_token     text;
  v_next      int;
  v_seen      text;
begin
  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  select c.next, c.session_token into v_next, v_seen
    from public.document_counters c
   where c.school_id = p_school_id
     and c.series = public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                              v_by_ftype, v_by_fcat,
                                              p_template, p_class, v_fee_name, v_cat_name);

  if v_next is null
     or (v_reset = 'yearly' and v_seen is not null and v_seen <> v_token) then
    v_next := v_start;
  end if;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $$;

revoke all on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid) to authenticated;

create or replace function public.preview_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null)
returns text language sql stable security definer set search_path = '' as $$
  select public.preview_series_no(p_school_id, p_doc_type, p_template, p_class,
                                  null::uuid, null::uuid, null::uuid, null::uuid);
$$;

revoke all on function public.preview_series_no(uuid, text, text, text) from public, anon;
grant execute on function public.preview_series_no(uuid, text, text, text) to authenticated;

-- One named run, previewed on its own terms.
--
-- `preview_series_no` answers "what will THIS document get", which is the right
-- question at a counter and the wrong one on a settings screen: there, a school
-- is looking at a run it has just described and wants to know what that run
-- will produce. Resolving by targets would mean inventing a document that
-- happens to match, and inventing one that matches a run with no targets yet is
-- not possible at all.
--
-- Takes names rather than ids for the two fee dimensions, because nothing is
-- being consumed and the screen already has the names in the picker it drew
-- them from.
create or replace function public.preview_series_run(
  p_series_id uuid, p_template text, p_class text, p_fee_type text, p_fee_category text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_row   public.number_series;
  v_token text;
  v_key   text;
  v_next  int;
  v_seen  text;
begin
  select * into v_row
    from public.number_series s
   where s.id = p_series_id
     and s.school_id = (select public.current_school_id());

  if not found then
    return null;
  end if;

  v_token := public.school_session_token(v_row.school_id);
  v_key := public.series_counter_key(v_row.doc_type, v_row.name,
                                     v_row.by_template, v_row.by_class,
                                     v_row.by_fee_type, v_row.by_fee_category,
                                     p_template, p_class, p_fee_type, p_fee_category);

  select c.next, c.session_token into v_next, v_seen
    from public.document_counters c
   where c.school_id = v_row.school_id and c.series = v_key;

  if v_next is null
     or (v_row.reset_period = 'yearly' and v_seen is not null and v_seen <> v_token) then
    v_next := v_row.start_number;
  end if;

  return public.format_series_no(v_row.prefix, v_row.suffix, v_row.padding, v_next,
                                 v_token, p_template, p_class, p_fee_type, p_fee_category);
end $$;

revoke all on function
  public.preview_series_run(uuid, text, text, text, text) from public, anon;
grant execute on function
  public.preview_series_run(uuid, text, text, text, text) to authenticated;

-- Everything a target picker can offer, in one list.
--
-- Definer for the reason `numbering_designs` is: the numbering screen is
-- reached with `settings`, and classes, fee heads and fee categories are read
-- under `academics` and `fees`. A picker that showed the principal four fee
-- heads and the registrar none would be read as the heads not existing.
create or replace function public.numbering_target_options(p_school_id uuid)
returns table (kind text, id uuid, name text, detail text)
language sql stable security definer set search_path = '' as $$
  with allowed as (
    select p_school_id = (select public.current_school_id())
       and (select public.can_access('settings', false)) as ok
  )
  select 'template'::text, t.id, t.name, t.kind
    from public.document_templates t, allowed a
   where a.ok and t.school_id = p_school_id
  union all
  select 'class'::text, c.id, c.name, null
    from public.classes c, allowed a
   where a.ok and c.school_id = p_school_id
  union all
  select 'fee_type'::text, f.id, f.name, null
    from public.fee_types f, allowed a
   where a.ok and f.school_id = p_school_id and f.is_active
  union all
  select 'fee_category'::text, g.id, g.name, null
    from public.student_fee_categories g, allowed a
   where a.ok and g.school_id = p_school_id
$$;

comment on function public.numbering_target_options(uuid) is
  'Designs, classes, fee heads and student fee categories a number series may '
  'be targeted at. See 0094.';

revoke all on function public.numbering_target_options(uuid) from public, anon;
grant execute on function public.numbering_target_options(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Verification                                                            */
/* -------------------------------------------------------------------------- */

-- Deliberately only what can be asserted without inventing a school. The
-- behaviour that needs one — which run claims a document, and that two callers
-- at once still cannot be handed the same number — is exercised by G14, which
-- builds a probe school and deletes it. Same split 0089 chose, and the reason
-- is the same: a migration that inserts a school to test itself is a migration
-- that leaves one behind the day an assertion below it fails.
do $$
declare
  v_key text;
begin
  /* -- The three shapes 0089 could produce, byte for byte ------------------ */
  v_key := public.series_counter_key('receipt', null, false, false, false, false,
                                     null, null, null, null);
  if v_key <> 'receipt||' then
    raise exception '0094: the whole-school key changed shape: %', v_key;
  end if;

  v_key := public.series_counter_key('letter', null, true, false, false, false,
                                     'Bonafide Certificate', 'V', null, null);
  if v_key <> 'letter|Bonafide Certificate|' then
    raise exception '0094: the per-design key changed shape: %', v_key;
  end if;

  v_key := public.series_counter_key('letter', null, true, true, false, false,
                                     'Bonafide Certificate', 'V', null, null);
  if v_key <> 'letter|Bonafide Certificate|V' then
    raise exception '0094: the per-design-and-class key changed shape: %', v_key;
  end if;

  -- 0088's staff letter key, which is the one with the most history behind it.
  v_key := public.series_counter_key('staff_letter', null, true, true, false, false,
                                     'Experience Certificate', 'Science', null, null);
  if v_key <> 'staff_letter|Experience Certificate|Science' then
    raise exception '0094: the staff letter key changed shape: %', v_key;
  end if;

  /* -- And the shapes only this migration can produce ---------------------- */
  v_key := public.series_counter_key('receipt', 'Transport desk', false, false, false, false,
                                     null, null, null, null);
  if v_key <> 'receipt#Transport desk||' then
    raise exception '0094: a named run is not keyed by its name: %', v_key;
  end if;

  v_key := public.series_counter_key('receipt', null, false, false, true, false,
                                     null, null, 'Transport Fee', 'RTE');
  if v_key <> 'receipt|||Transport Fee|' then
    raise exception '0094: the fee head segment is wrong: %', v_key;
  end if;

  v_key := public.series_counter_key('receipt', null, false, false, false, true,
                                     null, null, 'Transport Fee', 'RTE');
  if v_key <> 'receipt||||RTE' then
    raise exception '0094: the fee category segment is wrong: %', v_key;
  end if;

  -- The fee segments must not appear at all when neither switch is on, or every
  -- counter in every school moves the moment this is applied.
  if public.series_counter_key('receipt', null, false, false, false, false,
                               null, null, 'Transport Fee', 'RTE') <> 'receipt||' then
    raise exception '0094: fee segments appear on a series that did not ask for them';
  end if;

  /* -- The two new tokens -------------------------------------------------- */
  if public.expand_series_tokens('RCP/{fee_type}/{category}/', '2025-26', null, null,
                                 'Transport Fee', 'Staff Ward')
       <> 'RCP/TRANSPORTFEE/STAFFWARD/' then
    raise exception '0094: the fee tokens do not expand: %',
      public.expand_series_tokens('RCP/{fee_type}/{category}/', '2025-26', null, null,
                                  'Transport Fee', 'Staff Ward');
  end if;

  -- Absent, they read GEN — the same answer `{class}` has given since 0089 for
  -- a document about no class, so a school mid-register sees no change.
  if public.expand_series_tokens('RCP/{fee_type}/', null, null, null, null, null)
       <> 'RCP/GEN/' then
    raise exception '0094: an absent fee head does not read GEN';
  end if;

  -- The 0089 signature is untouched, which is what every existing prefix is
  -- expanded through.
  if public.expand_series_tokens('ADM/{session}/', '2025-26', null, null) <> 'ADM/2025-26/' then
    raise exception '0094: the four-argument token expansion changed';
  end if;

  /* -- The table is shaped as claimed ------------------------------------- */
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'number_series' and column_name = 'scope'
  ) then
    raise exception '0094: the three-way scope column is still there';
  end if;

  if not exists (
    select 1 from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
     where rel.relname = 'number_series' and con.conname = 'number_series_run_unique'
  ) then
    raise exception '0094: nothing stops a school having two default runs';
  end if;

  if not exists (select 1 from pg_tables
                  where schemaname = 'public' and tablename = 'number_series_targets') then
    raise exception '0094: the targets table was not created';
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'number_series_targets'
       and policyname = 'number_series_targets_select'
  ) then
    raise exception '0094: the targets table is not behind RLS';
  end if;

  -- Every row 0089 wrote is now a default run, and none of them lost its shape.
  if exists (select 1 from public.number_series where name is null and prefix is null) then
    raise exception '0094: a migrated series lost its prefix';
  end if;
end $$;

notify pgrst, 'reload schema';

/* -------------------------------------------------------------------------- */
/* 8. Reaching the two documents whose numbers a trigger stamps               */
/* -------------------------------------------------------------------------- */

-- ── The problem this section solves ────────────────────────────────────────
-- A named run is worth nothing if nothing ever hands it the facts it is matched
-- on. Letters and certificates already pass a design and a class. Receipts and
-- challans are stamped by a BEFORE INSERT trigger and pass neither a student
-- fee category nor a fee head — which are the two dimensions a school actually
-- asked for.
--
-- ── What is knowable at the moment the number is stamped ───────────────────
-- More than it looks. The trigger holds the whole row: the student, the class,
-- and for a challan the lines it is demanding, because those are frozen onto
-- the row at issue rather than written afterwards. So a challan raised for one
-- fee head can be numbered on that head's run.
--
-- A RECEIPT cannot. Its allocations are separate rows written after it, so at
-- the instant the number is decided nobody — not this function, not the ledger
-- — knows which heads the money will land against. A receipt is therefore
-- matched on its class and the family's fee category, and a fee-head target
-- will not claim one. That is a fact about when a receipt number is stamped,
-- not a gap in the model, and the settings screen says so rather than offering
-- a switch that would never fire.

create or replace function public.series_student_category(p_student_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select s.fee_category_id from public.students s where s.id = p_student_id
$$;

revoke all on function public.series_student_category(uuid) from public, anon;
grant execute on function public.series_student_category(uuid) to authenticated;

-- The one head a challan is about, or nothing when it demands several.
--
-- Matched by name because that is what a challan line carries: the lines are a
-- frozen copy of what was demanded, written for a document that must go on
-- saying what it said even after the head is renamed. A renamed head therefore
-- stops matching, which is the same behaviour a deleted class has, and the
-- right one — a run should not silently claim a document it was not set up for.
create or replace function public.series_single_head(p_school_id uuid, p_lines jsonb)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare
  v_count int;
  v_head  text;
  v_id    uuid;
begin
  select count(distinct l->>'head'), min(l->>'head')
    into v_count, v_head
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) l
   where l->>'head' is not null;

  if coalesce(v_count, 0) <> 1 then
    return null;
  end if;

  select f.id into v_id
    from public.fee_types f
   where f.school_id = p_school_id and f.name = v_head;

  return v_id;
end $$;

revoke all on function public.series_single_head(uuid, jsonb) from public, anon;
grant execute on function public.series_single_head(uuid, jsonb) to authenticated;

-- A number from a NAMED run, or null.
--
-- Null is the whole point: it means no run claimed this document, and the
-- caller falls through to the chain it has always used — a receipt template's
-- own series, then the school's default series, then the school counter. A
-- school that creates no named runs cannot tell this function exists.
create or replace function public.next_fee_targeted_no(
  p_school_id uuid, p_doc_type text,
  p_class_id uuid, p_student_id uuid, p_fee_type uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_class    text;
  v_category uuid;
  v_row      public.number_series;
begin
  select c.name into v_class from public.classes c where c.id = p_class_id;
  v_category := public.series_student_category(p_student_id);

  v_row := public.resolve_number_series(p_school_id, p_doc_type, null, v_class,
                                        p_fee_type, v_category, null, p_class_id);

  -- Only a NAMED run short-circuits the existing chain. The default run is the
  -- last thing in that chain, not the first, and putting it first here would
  -- take every receipt in every school off its template's series.
  if v_row.id is null or v_row.name is null then
    return null;
  end if;

  return public.next_series_no(p_school_id, p_doc_type, null, v_class,
                               p_fee_type, v_category, null, p_class_id);
end $$;

revoke all on function
  public.next_fee_targeted_no(uuid, text, uuid, uuid, uuid) from public, anon;
grant execute on function
  public.next_fee_targeted_no(uuid, text, uuid, uuid, uuid) to authenticated;

-- A refund voucher, matched on the family it goes back to.
--
-- 0089 passed this allocator nothing but a school, so `{class}` in a refund
-- prefix printed GEN and no run could ever claim one. The row holds a student
-- and a class; there is no reason not to use them. A school with neither
-- dimension switched on and no token in its prefix sees the identical number
-- off the identical counter, because `series_counter_key` ignores both
-- arguments until a switch is on.
create or replace function public.assign_refund_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class text;
begin
  if new.refund_no is null then
    select c.name into v_class from public.classes c where c.id = new.class_id;

    new.refund_no := public.next_series_no(
      new.school_id, 'refund', null, v_class,
      null::uuid, public.series_student_category(new.student_id),
      null::uuid, new.class_id);
  end if;
  return new;
end $$;

drop trigger if exists trg_refund_no on public.fee_refunds;
create trigger trg_refund_no before insert on public.fee_refunds
  for each row execute function public.assign_refund_no();

create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    new.receipt_no := coalesce(
      public.next_fee_targeted_no(new.school_id, 'receipt', new.class_id, new.student_id, null),
      public.next_fee_receipt_no(new.school_id, new.class_id));
  end if;
  return new;
end $$;

create or replace function public.assign_challan_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.challan_no is null then
    new.challan_no := coalesce(
      public.next_fee_targeted_no(
        new.school_id, 'challan', new.class_id, new.student_id,
        public.series_single_head(new.school_id, new.lines)),
      public.next_fee_challan_no(new.school_id, new.class_id));
  end if;
  return new;
end $$;

-- 0093's certificate issuer, now passing the family's fee category too. A
-- school keeping its RTE register apart wants the certificates in it as well as
-- the receipts, and the category is one lookup away from a student id.
create or replace function public.issue_fee_certificate_no(
  p_student_id uuid, p_kind text, p_template_id uuid, p_template_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_school   uuid;
  v_class    text;
  v_class_id uuid;
  v_sec      text;
  v_category uuid;
  v_no       text;
begin
  if p_kind not in ('fee_paid_certificate', 'fee_due_certificate') then
    raise exception 'Not a fee certificate: %', p_kind;
  end if;

  v_school := public.current_school_id();
  if v_school is null then
    raise exception 'No school in context';
  end if;

  if not public.can_access('fees', false) then
    raise exception 'Not allowed to issue fee certificates';
  end if;

  select s.class_name, s.section, s.class_id, s.fee_category_id
    into v_class, v_sec, v_class_id, v_category
    from public.students s
   where s.id = p_student_id
     and s.school_id = v_school;

  if not found then
    raise exception 'That student is not on this school''s roll';
  end if;

  v_no := public.next_series_no(v_school, p_kind, p_template_name, v_class,
                                null::uuid, v_category, p_template_id, v_class_id);

  insert into public.issued_documents
    (school_id, student_id, kind, template_id, template_name,
     class_name, section, document_no, issued_by)
  values (v_school, p_student_id, p_kind, p_template_id, p_template_name,
          v_class, v_sec, v_no, auth.uid());

  return v_no;
end $$;

revoke all on function public.issue_fee_certificate_no(uuid, text, uuid, text) from public, anon;
grant execute on function public.issue_fee_certificate_no(uuid, text, uuid, text) to authenticated;

do $$
begin
  if to_regprocedure('public.next_fee_targeted_no(uuid, text, uuid, uuid, uuid)') is null then
    raise exception '0094: the targeted allocator was not created';
  end if;

  -- Both triggers must still be the ones on the tables, or a receipt gets no
  -- number at all.
  if not exists (select 1 from pg_trigger where tgname = 'trg_receipt_no')
     or not exists (select 1 from pg_trigger where tgname = 'trg_challan_no') then
    raise exception '0094: a fee document lost its numbering trigger';
  end if;

  -- A challan spanning two heads has no single head, and one spanning none has
  -- no head either. Both must read null rather than picking one.
  if public.series_single_head(
       (select id from public.schools limit 1),
       '[{"head":"Tuition Fee"},{"head":"Transport Fee"}]'::jsonb) is not null then
    raise exception '0094: a mixed challan was given a single fee head';
  end if;

  if public.series_single_head((select id from public.schools limit 1), '[]'::jsonb) is not null then
    raise exception '0094: an empty challan was given a fee head';
  end if;
end $$;

notify pgrst, 'reload schema';

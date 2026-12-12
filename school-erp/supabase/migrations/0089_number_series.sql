-- =============================================================================
-- 0089 — ONE PLACE WHERE EVERY DOCUMENT NUMBER IS DECIDED.
--
-- ── What exists today ──────────────────────────────────────────────────────
-- Four unrelated mechanisms, none of which a school can see in one place:
--
--   0005  `admission_settings` — four prefixes and ONE padding, for enquiry,
--         application, admission and receipt.
--   0059  `fee_number_sequences` — named receipt series, chosen by the receipt
--         template that prints them. 0062 gave challans the same chain.
--   0084  `document_counters` — a forward-only counter per arbitrary series
--         string, used for letters and certificates, whose prefix is computed
--         in TypeScript from the template's name.
--   and three documents with no counter of their own at all: a transfer
--         certificate is 'TC' glued to the ADMISSION counter (0069), a refund
--         voucher is 'RF' glued to the RECEIPT counter (0067), and a challan
--         with no fee series falls through to the receipt counter too.
--
-- The last group is the part that actually hurts. Issuing a TC advances the
-- admission counter, so a school that issued four TCs finds its next admission
-- number is ADM0031 when its register says thirty admissions. Nobody can
-- explain the gap, and the office stops trusting the number.
--
-- ── The model ──────────────────────────────────────────────────────────────
-- Config and position, kept apart:
--
--   `number_series`      — per school, per document type: what the number LOOKS
--                          like. Prefix, suffix, width, when it restarts, and
--                          whether one counter serves the whole school or one
--                          per certificate design and class.
--   `document_counters`  — 0084's table, unchanged in shape: where each counter
--                          has GOT to. Every series in the product now draws
--                          from it, so "issued twice" stays impossible for the
--                          same reason it already was: `update … returning`
--                          holds the row lock while the number is taken.
--
-- One allocator, `next_series_no`, reads the first and consumes the second.
-- Everything that stamps a number calls it — including the four functions that
-- previously had their own arithmetic, which now delegate rather than being
-- deleted, because their names are wired into triggers and into the generated
-- client types.
--
-- ── Why the format lives in SQL ────────────────────────────────────────────
-- The same reason 0059 gave for the template resolver. The number is stamped by
-- a trigger as the row is written; the settings screen has to show the school
-- what that trigger is about to produce. Two copies of the formatting rule
-- would drift, and the symptom of drift is a preview that promises ADM/2025-26/
-- 0031 over a record that comes out ADM0031. `format_series_no` is the single
-- copy and `preview_series_no` is how a screen asks it without consuming.
--
-- ── What this migration deliberately does NOT change ───────────────────────
-- Named receipt series still win for receipts and challans. A school that made
-- TPT/0001 for the transport desk in 0059 keeps it: the template's series is
-- asked first, the school default series second, and only a school with no
-- series at all reaches the configuration this migration adds. Consolidating
-- those into `number_series` would renumber live receipt books, which is not a
-- thing a settings screen may do to a school overnight.
--
-- ── What it DOES change, on purpose, and how the change is made safe ───────
-- Transfer certificates, refunds and unsequenced challans stop borrowing
-- somebody else's counter. Each gets its own, seeded at one past the highest
-- number that document has already been issued under, so no school can collide
-- with its own history — see the seed block at the end.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The configuration                                                       */
/* -------------------------------------------------------------------------- */

create table if not exists public.number_series (
  school_id    uuid not null references public.schools(id) on delete cascade,

  -- The document this series numbers. A closed list rather than free text: an
  -- unrecognised value here is a row nothing will ever read, and the screen
  -- that wrote it would look like it had saved.
  doc_type     text not null check (doc_type in (
                 'enquiry', 'application', 'admission',
                 'receipt', 'challan', 'refund',
                 'transfer_certificate', 'letter',
                 'employee', 'staff_letter'
               )),

  -- What goes in front of and behind the digits. May carry the tokens
  -- {session}, {code}, {class} and {dept} — see `expand_series_tokens`.
  --
  -- Control characters only. An earlier draft of this table allowed a fixed
  -- alphabet — letters, digits, / . -, and no LIKE wildcards, since the prefix
  -- travels into the "already issued" guard. That would have aborted this
  -- migration on apply for any school holding something outside it, because
  -- `admission_settings.enquiry_prefix` has never been constrained at all and
  -- has accepted whatever a school typed since 0005. The wildcard problem is
  -- solved where it actually lives instead: the guard compares with `left()`
  -- rather than LIKE, so there is no pattern for a prefix to smuggle anything
  -- into. What remains banned is what cannot be printed on a certificate.
  prefix       text not null default ''
                 constraint number_series_prefix_format
                 check (prefix !~ '[[:cntrl:]]'),
  suffix       text not null default ''
                 constraint number_series_suffix_format
                 check (suffix !~ '[[:cntrl:]]'),

  padding      int  not null default 4 check (padding between 1 and 10),

  -- Where a counter STARTS. Not where it has got to — that is
  -- `document_counters.next`, because a series with a per-class scope has many
  -- counters and one column could not hold their positions.
  start_number int  not null default 1 check (start_number >= 1),

  -- How many counters this series runs.
  --   school          one for the school
  --   template        one per design    — CHAR/001, BONA/001
  --   template_class  one per design and class — how 0007 numbered letters,
  --                   and per design and department for staff letters, which
  --                   is the same shape with the other side of the school in it
  scope        text not null default 'school'
                 check (scope in ('school', 'template', 'template_class')),

  -- 'yearly' restarts each academic session. The session a counter last ran
  -- under is remembered on the counter, so the restart happens once, on the
  -- first document of the new session, rather than every time the setting is
  -- read.
  reset_period text not null default 'never'
                 check (reset_period in ('never', 'yearly')),

  updated_at   timestamptz not null default now(),

  primary key (school_id, doc_type)
);

comment on table public.number_series is
  'What each kind of document number looks like, per school. The position of '
  'each counter lives in document_counters. See 0089.';

drop trigger if exists trg_number_series_touch on public.number_series;
create trigger trg_number_series_touch before update on public.number_series
  for each row execute function public.touch_updated_at();

-- Bound to `settings`, not to each owning module. The whole point of the screen
-- this table exists for is that one person sets ALL of these in one sitting; a
-- table gated on `fees` for one row and `students` for the next could not be
-- read by that screen in a single query. Nothing outside the screen reads it
-- directly — the allocator is definer and reads it as the owner.
select public.apply_tenant_rls('number_series', 'settings');

/* -------------------------------------------------------------------------- */
/* 2. The counters                                                            */
/* -------------------------------------------------------------------------- */

-- Which session a counter is currently running under. Null for a series that
-- never restarts, which is every counter 0084 created.
alter table public.document_counters
  add column if not exists session_token text;

comment on column public.document_counters.session_token is
  'The academic session this counter last issued under, for series that '
  'restart yearly. Null means the series does not restart. See 0089.';

-- 0084 gave this table SELECT for the tenant and nothing else, because the only
-- writer was a definer function. A school setting its next admission number is
-- a second, legitimate writer — and doing that through a definer function would
-- move the permission check out of the database, where an RLS policy can state
-- it, and into whichever action happened to call it.
drop policy if exists document_counters_insert on public.document_counters;
create policy document_counters_insert on public.document_counters
  for insert to authenticated
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

drop policy if exists document_counters_update on public.document_counters;
create policy document_counters_update on public.document_counters
  for update to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('settings', true)))
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

-- Deliberately no DELETE policy. Removing a counter is how a number gets issued
-- twice; a school that wants a series to start again edits where it has got to.

/* -------------------------------------------------------------------------- */
/* 3. The built-in catalogue                                                  */
/* -------------------------------------------------------------------------- */

-- What a school gets before it has ever opened the numbering screen.
--
-- A function rather than seeded rows, so a school that never configures
-- anything has no rows at all and still numbers exactly as it did yesterday —
-- and so a new document type ships working rather than needing a backfill
-- across every tenant.
--
-- `letter` reproduces, to the character, what TypeScript computed for letters
-- before this migration: three initials of the design, then the class, then
-- three digits — ABC/V/001 — counted per design per class.
create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',              'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',          'APP',            '', 4, 1, 'school',         'never'),
      ('admission',            'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',              'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',              'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',               'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate', 'TC',             '', 4, 1, 'school',         'never'),
      ('letter',               '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',             'EMP',            '', 4, 1, 'school',         'never'),
      -- The staff side of `letter`, and deliberately the same shape: 0088
      -- numbered a relieving letter EXP/MATHEM/001 — by design, then by
      -- department — and `{dept}` shortens exactly as that code did, so the
      -- register carries on rather than starting again.
      ('staff_letter',         '{code}/{dept}/', '', 3, 1, 'template_class', 'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

comment on function public.number_series_defaults(text) is
  'The numbering a school gets before it configures any. See 0089.';

grant execute on function public.number_series_defaults(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Formatting — the single copy                                            */
/* -------------------------------------------------------------------------- */

-- The academic session, in the form schools write it on paper: 2025-26.
--
-- Definer, because the numbering screen is reached with the `settings` grant
-- and a school may well not have given that person the `academics` one; a
-- preview that came out blank for the registrar but right for the principal
-- would be read as a bug in the numbering, not in the permissions.
create or replace function public.school_session_token(p_school_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select case
              when a.name ~ '^\s*\d{4}\s*-\s*\d{4}\s*$'
                then left(btrim(a.name), 4) || '-' || right(btrim(a.name), 2)
              else btrim(a.name)
            end
       from public.academic_sessions a
      where a.school_id = p_school_id and a.is_active
      order by a.start_date desc nulls last
      limit 1),
    to_char(now(), 'YYYY'));
$$;

revoke all on function public.school_session_token(uuid) from public, anon;
grant execute on function public.school_session_token(uuid) to authenticated;

-- The three things a prefix or suffix may stand in for.
--
--   {session}  2025-26          the active academic session
--   {code}     BON              three letters of the design's name
--   {class}    V                the class the document is about
--
-- {code} falls back to LTR and {class} to GEN, which is what the TypeScript
-- that numbered letters before this did — a bonafide printed for a child with
-- no class on their record has always come out BON/GEN/001, and must go on
-- doing so rather than silently changing series.
create or replace function public.expand_series_tokens(
  p_text text, p_session text, p_template text, p_class text)
returns text language sql immutable set search_path = '' as $$
  select replace(
           replace(
             replace(
               replace(coalesce(p_text, ''), '{session}', coalesce(p_session, '')),
               '{code}',
               coalesce(nullif(upper(left(regexp_replace(coalesce(p_template, ''),
                                                         '[^A-Za-z]', '', 'g'), 3)), ''), 'LTR')),
             '{class}', coalesce(nullif(btrim(coalesce(p_class, '')), ''), 'GEN')),
           -- `{dept}` reads the same argument as `{class}` — a series is scoped
           -- by ONE thing besides its design, and for a staff letter that thing
           -- is the department. It shortens where `{class}` does not, because
           -- that is what staff letters did before this migration: a school
           -- holding EXP/MATHEM/007 keeps getting EXP/MATHEM/008, not
           -- EXP/Mathematics/008. Two tokens, two rules, each matching the
           -- register it belongs to.
           '{dept}',
           coalesce(nullif(upper(left(regexp_replace(coalesce(p_class, ''),
                                                     '[^A-Za-z0-9]', '', 'g'), 6)), ''), 'GEN'));
$$;

grant execute on function public.expand_series_tokens(text, text, text, text) to authenticated;

-- One number, assembled. Every screen and every trigger in the product that
-- shows or stamps a document number ends up here.
create or replace function public.format_series_no(
  p_prefix text, p_suffix text, p_pad int, p_n int,
  p_session text default null, p_template text default null, p_class text default null)
returns text language sql immutable set search_path = '' as $$
  select public.expand_series_tokens(p_prefix, p_session, p_template, p_class)
      || lpad(p_n::text, greatest(coalesce(p_pad, 4), 1), '0')
      || public.expand_series_tokens(p_suffix, p_session, p_template, p_class);
$$;

grant execute on function public.format_series_no(text, text, int, int, text, text, text)
  to authenticated;

-- Which counter a document draws from, as one string.
--
-- The `template_class` shape is byte-for-byte the key 0084 used for letters —
-- 'letter|Bonafide Certificate|V' — and the one 0088 used for staff letters,
-- 'staff_letter|Experience Certificate|Science'. Every counter a school already
-- has keeps counting where it left off rather than restarting at 001 under a
-- new key. That continuity is the whole reason the doc_types are spelled
-- `letter` and `staff_letter` here rather than something tidier.
create or replace function public.series_counter_key(
  p_doc_type text, p_scope text, p_template text, p_class text)
returns text language sql immutable set search_path = '' as $$
  select case p_scope
           when 'template' then
             p_doc_type || '|' || coalesce(p_template, '') || '|'
           when 'template_class' then
             p_doc_type || '|' || coalesce(p_template, '') || '|' || coalesce(p_class, '')
           else
             p_doc_type || '||'
         end;
$$;

grant execute on function public.series_counter_key(text, text, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. The allocator                                                           */
/* -------------------------------------------------------------------------- */

-- Take the next number in a series.
--
-- Definer for the same reason 0084's was: the counter must move for a caller
-- who is not allowed to write the counter table. The `update … returning` takes
-- the row lock, so two clerks pressing the same button at the same moment queue
-- rather than collide.
--
-- The yearly restart is applied HERE rather than by a scheduled job, because a
-- job that has not run yet is a number issued in the wrong series. A counter
-- whose remembered session is not the current one is reset by the first
-- document of the new session, inside the same locked update that consumes it.
create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_prefix  text;
  v_suffix  text;
  v_pad     int;
  v_start   int;
  v_scope   text;
  v_reset   text;
  v_key     text;
  v_token   text;
  v_next    int;
begin
  select s.prefix, s.suffix, s.padding, s.start_number, s.scope, s.reset_period
    into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
    from public.number_series s
   where s.school_id = p_school_id and s.doc_type = p_doc_type;

  if not found then
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;
  end if;

  -- An unknown document type is a programming error, not a school's problem:
  -- returning something plausible would put an unnumbered document into a
  -- register nobody is watching.
  if v_prefix is null then
    raise exception 'Unknown numbering series: %', p_doc_type;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_key   := public.series_counter_key(p_doc_type, v_scope, p_template, p_class);

  insert into public.document_counters (school_id, series, next, session_token)
  values (p_school_id, v_key, v_start,
          case when v_reset = 'yearly' then v_token else null end)
  on conflict (school_id, series) do nothing;

  -- The restart fires only for a counter that has ALREADY issued under a
  -- different session. A counter carrying no session at all — every counter in
  -- the product until this migration, and every one belonging to a series the
  -- day a school switches the restart on — is stamped with the current session
  -- and left where it is.
  --
  -- The alternative reading, that an unstamped counter is stale, is the one
  -- that hurts: a school ticking "restart every session" in January would have
  -- its receipt numbers drop back to 1 that afternoon, over receipts it had
  -- already printed. Turning the setting on does not restart anything; the
  -- change of session does, once.
  --
  -- Both branches leave `next` one past the number being handed out, which is
  -- why the RETURNING is the same expression either way.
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
                                 v_token, p_template, p_class);
end $$;

comment on function public.next_series_no(uuid, text, text, text) is
  'The next number for a document type, consumed atomically. The one allocator '
  'behind every document number in the product. See 0089.';

revoke all on function public.next_series_no(uuid, text, text, text) from public, anon;
grant execute on function public.next_series_no(uuid, text, text, text) to authenticated;

-- The same answer, without taking it.
--
-- Every screen that offers to pre-fill a number calls this instead of building
-- one out of a prefix and a counter it read separately — which is what the
-- admission confirm dialog and three receipt screens each did, in four places,
-- with four opportunities to disagree with the trigger.
create or replace function public.preview_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text default null, p_class text default null)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_prefix text;
  v_suffix text;
  v_pad    int;
  v_start  int;
  v_scope  text;
  v_reset  text;
  v_token  text;
  v_next   int;
  v_seen   text;
begin
  select s.prefix, s.suffix, s.padding, s.start_number, s.scope, s.reset_period
    into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
    from public.number_series s
   where s.school_id = p_school_id and s.doc_type = p_doc_type;

  if not found then
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;
  end if;

  if v_prefix is null then
    raise exception 'Unknown numbering series: %', p_doc_type;
  end if;

  v_token := public.school_session_token(p_school_id);

  select c.next, c.session_token into v_next, v_seen
    from public.document_counters c
   where c.school_id = p_school_id
     and c.series = public.series_counter_key(p_doc_type, v_scope, p_template, p_class);

  -- A counter that has not been reached yet, and one that is about to restart,
  -- both answer with where the series starts. The same reading of an unstamped
  -- counter as the allocator: no session recorded means nothing to restart from.
  if v_next is null
     or (v_reset = 'yearly' and v_seen is not null and v_seen <> v_token) then
    v_next := v_start;
  end if;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class);
end $$;

revoke all on function public.preview_series_no(uuid, text, text, text) from public, anon;
grant execute on function public.preview_series_no(uuid, text, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Everything that stamps a number now asks the same question              */
/* -------------------------------------------------------------------------- */

-- 0005's four-way case, delegating. The name stays because it is wired into
-- `assign_enquiry_numbers`, into 0009's `confirm_admission`, and into the
-- generated client types; what it does no longer lives here.
create or replace function public.next_admission_number(p_school_id uuid, p_kind text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_kind not in ('enquiry', 'application', 'admission', 'receipt') then
    raise exception 'Unknown sequence kind: %', p_kind;
  end if;

  return public.next_series_no(p_school_id, p_kind);
end $$;

grant execute on function public.next_admission_number(uuid, text) to authenticated;

-- A transfer certificate stops advancing the admission counter. 0069 glued 'TC'
-- to the front of an admission number because there was no other counter to
-- reach for; there is one now.
create or replace function public.next_tc_no(p_school_id uuid)
returns text language sql security definer set search_path = '' as $$
  select public.next_series_no(p_school_id, 'transfer_certificate');
$$;

revoke all on function public.next_tc_no(uuid) from public, anon;
grant execute on function public.next_tc_no(uuid) to authenticated;

-- And a refund stops advancing the receipt counter, for the same reason: a
-- receipt book with numbers missing is a question at audit, and 'the missing
-- ones are refunds' is an answer nobody can produce from the receipt register.
create or replace function public.assign_refund_no()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.refund_no is null then
    new.refund_no := public.next_series_no(new.school_id, 'refund');
  end if;
  return new;
end $$;

drop trigger if exists trg_refund_no on public.fee_refunds;
create trigger trg_refund_no before insert on public.fee_refunds
  for each row execute function public.assign_refund_no();

-- A challan with no fee series of its own no longer shares the receipt counter.
-- The rest of 0062's chain is untouched: a challan template's own series wins,
-- then the school's default series, and only a school with neither arrives
-- here.
create or replace function public.next_fee_challan_no(p_school_id uuid, p_class_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_sequence uuid;
  v_next     int;
  v_prefix   text;
  v_pad      int;
begin
  select t.sequence_id
    into v_sequence
    from public.document_templates t
   where t.id = public.fee_document_template_for(p_school_id, p_class_id, 'fee_challan');

  if v_sequence is null then
    select s.id into v_sequence
      from public.fee_number_sequences s
     where s.school_id = p_school_id and s.is_default
     limit 1;
  end if;

  if v_sequence is null then
    return public.next_series_no(p_school_id, 'challan');
  end if;

  update public.fee_number_sequences
     set next_number = next_number + 1, updated_at = now()
   where id = v_sequence and school_id = p_school_id
   returning next_number - 1, prefix, padding
        into v_next, v_prefix, v_pad;

  if v_next is null then
    return public.next_series_no(p_school_id, 'challan');
  end if;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $$;

revoke all on function public.next_fee_challan_no(uuid, uuid) from public, anon;
grant execute on function public.next_fee_challan_no(uuid, uuid) to authenticated;

-- Staff codes. 0015 derived one by reading the highest existing code, which
-- cannot be configured and cannot be restarted; a school now decides the shape
-- on the same screen as everything else. The old behaviour is kept for the
-- school that has not configured a series, because its staff numbers were
-- produced that way and must go on running from where they got to.
create or replace function public.next_employee_no(p_prefix text default 'EMP')
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_school_id uuid := public.current_school_id();
  v_max       integer;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;

  if exists (select 1 from public.number_series s
              where s.school_id = v_school_id and s.doc_type = 'employee') then
    return public.next_series_no(v_school_id, 'employee');
  end if;

  select coalesce(max(substring(s.employee_no from '[0-9]+$')::integer), 0)
    into v_max
    from public.staff s
   where s.school_id = v_school_id
     and s.employee_no ~ ('^' || p_prefix || '[0-9]+$');

  return p_prefix || lpad((v_max + 1)::text, 4, '0');
end $$;

grant execute on function public.next_employee_no(text) to authenticated;

-- A staff record saved with the code left blank gets one.
--
-- Only when blank. A school that types its own codes — which is every school
-- using this today — sees no change at all, and one that wants them issued sets
-- the series up and stops typing.
create or replace function public.assign_employee_no()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if nullif(btrim(coalesce(new.employee_no, '')), '') is null
     and exists (select 1 from public.number_series s
                  where s.school_id = new.school_id and s.doc_type = 'employee') then
    new.employee_no := public.next_series_no(new.school_id, 'employee');
  end if;
  return new;
end $$;

drop trigger if exists trg_staff_employee_no on public.staff;
create trigger trg_staff_employee_no before insert on public.staff
  for each row execute function public.assign_employee_no();

/* -------------------------------------------------------------------------- */
/* 6b. The guard that stops a counter being wound back onto a real document   */
/* -------------------------------------------------------------------------- */

-- The greatest number this school has ALREADY issued of one kind, under a given
-- prefix and width. Zero when it has issued none.
--
-- ── Why this is asked at all ────────────────────────────────────────────────
-- Every one of these columns has a unique index and is stamped by a trigger as
-- the row is written. So setting the counter back to a number already used does
-- not fail on this screen — it fails later, at the counter, with a constraint
-- violation in front of a parent holding out cash. The collision is found here
-- instead, and refused with the document that already holds the number.
--
-- It does not walk forward looking for the next free slot: skipping a school's
-- chosen number silently is worse than refusing, because a gap nobody decided
-- on is a question at year end.
--
-- ── Why it is one SQL function and not nine queries in the action ───────────
-- Which table a document number lives in is a fact about the schema, and this
-- is the copy of it that cannot go stale — a table renamed under a migration
-- takes this function with it, where a list of table names held in TypeScript
-- would go on returning "nothing issued" and quietly stop guarding anything.
--
-- Definer, because the person configuring numbering holds `settings` and need
-- not hold `fees` or `students`, and a guard that silently sees no receipts for
-- the registrar but all of them for the principal is worse than no guard.
create or replace function public.series_highest_issued(
  p_school_id uuid, p_doc_type text, p_prefix text, p_suffix text, p_pad int)
returns int language plpgsql stable security definer set search_path = '' as $$
declare
  r        record;
  v_found  text;
  v_max    int := 0;
  v_this   int;
begin
  -- A prefix carrying a token spans several namespaces at once — ADM/2025-26/
  -- and ADM/2026-27/ are different runs — so "the highest issued" has no single
  -- answer and the caller is told nothing rather than something wrong.
  if p_prefix is null
     or p_prefix like '%{%'
     or coalesce(p_suffix, '') like '%{%' then
    return 0;
  end if;

  for r in
    select src.tbl, src.col
      from (values
        ('enquiry',              'admission_enquiries', 'enquiry_no'),
        ('application',          'admission_enquiries', 'application_no'),
        ('admission',            'admission_enquiries', 'admission_no'),
        ('admission',            'students',            'admission_no'),
        ('receipt',              'fee_receipts',        'receipt_no'),
        ('challan',              'fee_challans',        'challan_no'),
        ('refund',               'fee_refunds',         'refund_no'),
        ('transfer_certificate', 'student_exits',       'tc_no'),
        ('employee',             'staff',               'employee_no')
      ) as src(doc, tbl, col)
     where src.doc = p_doc_type
  loop
    -- Only numbers of exactly the shape being configured are comparable — same
    -- prefix, same width, same suffix — and among those, for a fixed width, the
    -- lexicographically greatest is also the numerically greatest. That is what
    -- makes this one indexed row rather than a scan of the receipt book.
    --
    -- Reset first: `execute … into` assigns null when a source has no rows, but
    -- relying on that for a variable read after the loop is the kind of thing
    -- that is true until somebody adds an early `continue`.
    v_found := null;

    -- `left()` and `right()` rather than LIKE: a prefix is a literal, and the
    -- moment it goes into a pattern a school with an underscore in its receipt
    -- prefix is silently asking a different question. The ORDER BY still walks
    -- the column's index from the top and stops at the first row that matches,
    -- so this stays one row read rather than a scan of the receipt book.
    execute format(
      'select t.%I from public.%I t
        where t.school_id = $1
          and left(t.%I, $2) = $3
          and right(t.%I, $4) = $5
          and length(t.%I) = $6
          and substring(t.%I from $7 for $8) ~ ''^[0-9]+$''
        order by t.%I desc
        limit 1',
      r.col, r.tbl, r.col, r.col, r.col, r.col, r.col)
      into v_found
      using p_school_id,
            length(p_prefix),
            p_prefix,
            length(coalesce(p_suffix, '')),
            coalesce(p_suffix, ''),
            length(p_prefix) + greatest(coalesce(p_pad, 4), 1) + length(coalesce(p_suffix, '')),
            length(p_prefix) + 1,
            greatest(coalesce(p_pad, 4), 1);

    if v_found is not null then
      v_this := substring(v_found
                          from length(p_prefix) + 1
                          for greatest(coalesce(p_pad, 4), 1))::int;
      if v_this > v_max then
        v_max := v_this;
      end if;
    end if;
  end loop;

  return v_max;
end $$;

comment on function public.series_highest_issued(uuid, text, text, text, int) is
  'The highest number already issued for a document type under a prefix and '
  'width, so a counter cannot be set back onto a document that exists. See 0089.';

revoke all on function public.series_highest_issued(uuid, text, text, text, int) from public, anon;
grant execute on function public.series_highest_issued(uuid, text, text, text, int) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Seeding — nobody's numbers move                                         */
/* -------------------------------------------------------------------------- */

-- Two separate jobs, and they fail differently, so they are written apart.
--
--   (a) Carry `admission_settings` across. A school with ADM at 31 and a
--       padding of 5 must go on issuing ADM00031. The config row records the
--       shape; the counter row records the position.
--
--   (b) Give the three borrowers their own counters, each starting one past the
--       highest number that document has ALREADY been issued under. Starting at
--       1 would be tidier and would collide: TC0001 may well be sitting in
--       `student_exits` from the day the admission counter happened to be at 1.
--
-- Both are `on conflict do nothing`, so a re-run of this migration changes
-- nothing — and so a school that has already opened the numbering screen is
-- never overwritten by a backfill running after them.

insert into public.number_series
  (school_id, doc_type, prefix, suffix, padding, start_number, scope, reset_period)
select a.school_id, k.doc_type, k.prefix, '', a.number_padding, 1, 'school', 'never'
  from public.admission_settings a
  cross join lateral (values
    ('enquiry',     a.enquiry_prefix),
    ('application', a.application_prefix),
    ('admission',   a.admission_prefix),
    ('receipt',     a.receipt_prefix)
  ) as k(doc_type, prefix)
on conflict (school_id, doc_type) do nothing;

insert into public.document_counters (school_id, series, next)
select a.school_id, k.doc_type || '||', k.next
  from public.admission_settings a
  cross join lateral (values
    ('enquiry',     a.enquiry_next),
    ('application', a.application_next),
    ('admission',   a.admission_next),
    ('receipt',     a.receipt_next)
  ) as k(doc_type, next)
on conflict (school_id, series) do nothing;

-- The borrowers. `substring(… from '[0-9]+$')` reads the trailing digits of the
-- numbers already issued and ignores anything hand-entered that does not end in
-- digits, which is the same reading 0015 applied to staff codes.
do $$
declare
  r record;
begin
  for r in
    select s.id as school_id,
           coalesce((select max(substring(e.tc_no from '[0-9]+$')::bigint)
                       from public.student_exits e
                      where e.school_id = s.id and e.tc_no ~ '[0-9]+$'), 0) + 1 as tc_next,
           coalesce((select max(substring(f.refund_no from '[0-9]+$')::bigint)
                       from public.fee_refunds f
                      where f.school_id = s.id and f.refund_no ~ '[0-9]+$'), 0) + 1 as refund_next,
           coalesce((select max(substring(c.challan_no from '[0-9]+$')::bigint)
                       from public.fee_challans c
                      where c.school_id = s.id and c.challan_no ~ '[0-9]+$'), 0) + 1 as challan_next
      from public.schools s
  loop
    insert into public.document_counters (school_id, series, next)
    values (r.school_id, 'transfer_certificate||', least(r.tc_next, 2147483647)::int),
           (r.school_id, 'refund||',               least(r.refund_next, 2147483647)::int),
           (r.school_id, 'challan||',              least(r.challan_next, 2147483647)::int)
    on conflict (school_id, series) do nothing;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 8. Self-verification                                                       */
/* -------------------------------------------------------------------------- */

-- Catalogue and wiring only, for the reason 0059 set out at length: a do-block
-- runs as the migration owner, for whom RLS is not enforced, so a behavioural
-- assertion here proves the least interesting half — and `supabase db push`
-- swallows the message a failing block raises, so it fails illegibly.
--
-- The behaviour — that a TC no longer moves the admission counter, that a
-- yearly series restarts exactly once, that two callers cannot take the same
-- number, that a school which never opens the screen numbers as it did — is
-- proven by scripts/ci/number-series.mjs against the live database.
do $$
declare
  v_missing text;
begin
  select string_agg(needed.what, ', ')
    into v_missing
    from (values
            ('table number_series'),
            ('column document_counters.session_token'),
            ('function number_series_defaults'),
            ('function school_session_token'),
            ('function expand_series_tokens'),
            ('function format_series_no'),
            ('function series_counter_key'),
            ('function next_series_no'),
            ('function preview_series_no'),
            ('function series_highest_issued'),
            ('trigger trg_staff_employee_no')
         ) as needed(what)
   where case needed.what
     when 'table number_series' then
       to_regclass('public.number_series') is null
     when 'column document_counters.session_token' then
       not exists (select 1 from information_schema.columns
                    where table_schema = 'public' and table_name = 'document_counters'
                      and column_name = 'session_token')
     when 'function number_series_defaults' then
       to_regprocedure('public.number_series_defaults(text)') is null
     when 'function school_session_token' then
       to_regprocedure('public.school_session_token(uuid)') is null
     when 'function expand_series_tokens' then
       to_regprocedure('public.expand_series_tokens(text, text, text, text)') is null
     when 'function format_series_no' then
       to_regprocedure('public.format_series_no(text, text, int, int, text, text, text)') is null
     when 'function series_counter_key' then
       to_regprocedure('public.series_counter_key(text, text, text, text)') is null
     when 'function next_series_no' then
       to_regprocedure('public.next_series_no(uuid, text, text, text)') is null
     when 'function preview_series_no' then
       to_regprocedure('public.preview_series_no(uuid, text, text, text)') is null
     when 'function series_highest_issued' then
       to_regprocedure('public.series_highest_issued(uuid, text, text, text, int)') is null
     when 'trigger trg_staff_employee_no' then
       not exists (select 1 from pg_trigger where tgname = 'trg_staff_employee_no')
   end;

  if v_missing is not null then
    raise exception '0089: not applied: %', v_missing;
  end if;

  -- Every allocator must actually be delegating. Leaving any of them on its own
  -- arithmetic would apply cleanly and quietly ignore everything the numbering
  -- screen saves — the failure this migration is least likely to notice, since
  -- the numbers would still look right until a school changed one.
  if exists (
    select 1 from pg_proc
     where proname in ('next_admission_number', 'next_tc_no', 'assign_refund_no',
                       'next_fee_challan_no', 'assign_employee_no')
       and prosrc not like '%next_series_no%'
  ) then
    raise exception '0089: an allocator still carries its own counter arithmetic';
  end if;

  -- The seed must have produced a config row for every school that had one of
  -- 0005's counters, or that school's next admission number would silently jump
  -- back to ADM0001.
  if exists (
    select 1 from public.admission_settings a
     where not exists (select 1 from public.number_series s
                        where s.school_id = a.school_id and s.doc_type = 'admission')
  ) then
    raise exception '0089: admission_settings was not carried across for every school';
  end if;
end $$;

notify pgrst, 'reload schema';

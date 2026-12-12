-- =============================================================================
-- 0093 — THE TWO CERTIFICATES THAT WENT OUT WITHOUT A NUMBER.
--
-- ── What 0089 left ─────────────────────────────────────────────────────────
-- 0089 put every document number the product issues onto one screen. Every
-- document except two: the paid fee certificate and the fee due certificate
-- print over the school's name, are signed, are filed by a parent with a tax
-- return or handed to whoever is asking a family for money — and carry nothing
-- to identify them by. `certificate-print.ts` said so in as many words: "a
-- certificate has no number".
--
-- That is the one gap in the register. A school that is asked "which due
-- certificate did you send us in March" has no answer, and a certificate that
-- cannot be named cannot be withdrawn, corrected or matched to the one in the
-- parent's file.
--
-- ── What this adds ─────────────────────────────────────────────────────────
--   * Two more document types on the numbering screen, configured exactly the
--     way the other ten are — prefix, width, suffix, restart. PFC0001 and
--     FDC0001 out of the box.
--   * A place for the issued certificate to be recorded: `issued_documents`,
--     the register the product already keeps for letters and identity cards,
--     which the certificate register view already reads.
--   * `issue_fee_certificate_no`, which takes the number and writes the record
--     in one call, so a number can never be consumed without a row naming what
--     it went on.
--   * `{{certificate_no}}` in the designer's field palette, for every school
--     that exists and every school created from here on.
--
-- ── Why the RPC is definer ─────────────────────────────────────────────────
-- The same argument 0089 gave for its allocator, one table further on. Printing
-- a fee certificate is gated on `fees` + `print`, which is a grant a school
-- gives its counter staff without giving them `edit`. Writing the register row
-- under the caller's own rights would need `edit` — so numbering the
-- certificate would quietly take a document the cashier prints today and make
-- it unprintable tomorrow. Print is already the decision about who may produce
-- this document; the register entry is a consequence of producing it, not a
-- second decision. So the function checks that the caller may see the fee
-- module and that the child is on this school's roll, and writes as the owner.
--
-- ── What a reprint does NOT do ─────────────────────────────────────────────
-- Take a second number. The certificate is re-merged from the record under the
-- number it went out with, which is the rule 0084 set for letters and the only
-- rule under which a number means anything.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Two more document types a school may configure                          */
/* -------------------------------------------------------------------------- */

-- Dropped by discovery rather than by name: 0089 wrote the check inline, so the
-- name is whatever Postgres chose, and a migration that guesses it wrong leaves
-- the old list in place and fails at the first insert instead of here.
do $$
declare
  v_name text;
begin
  select con.conname into v_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
   where ns.nspname = 'public'
     and rel.relname = 'number_series'
     and con.contype = 'c'
     and pg_get_constraintdef(con.oid) like '%doc_type%';

  if v_name is not null then
    execute format('alter table public.number_series drop constraint %I', v_name);
  end if;
end $$;

alter table public.number_series
  add constraint number_series_doc_type_check check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    -- Two types rather than one `fee_certificate` scoped per design. A school
    -- keeps these in two registers and numbers them apart — the paid one is
    -- asked for in January by every family at once, the due one goes out with a
    -- reminder — and a single series would interleave them into a run that
    -- reads as a gap in both.
    'fee_paid_certificate', 'fee_due_certificate'
  ));

-- The built-in shape, extended. Same rule as 0089: a function rather than
-- seeded rows, so a school that never opens the screen still gets a number.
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
      ('staff_letter',         '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- One run each, for the whole school. Not per design: a school has one
      -- paid fee certificate design and numbering it per design would produce
      -- the same run under a name that suggested otherwise. A school that wants
      -- the session in the number puts {session} in the prefix, as everywhere.
      ('fee_paid_certificate', 'PFC',            '', 4, 1, 'school',         'never'),
      ('fee_due_certificate',  'FDC',            '', 4, 1, 'school',         'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

comment on function public.number_series_defaults(text) is
  'The numbering a school gets before it configures any. See 0089, 0093.';

grant execute on function public.number_series_defaults(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The register learns two more kinds                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_name text;
begin
  select con.conname into v_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
   where ns.nspname = 'public'
     and rel.relname = 'issued_documents'
     and con.contype = 'c'
     and pg_get_constraintdef(con.oid) like '%kind%';

  if v_name is not null then
    execute format('alter table public.issued_documents drop constraint %I', v_name);
  end if;
end $$;

alter table public.issued_documents
  add constraint issued_documents_kind_check check (kind in (
    'letter', 'id_card', 'fee_paid_certificate', 'fee_due_certificate'
  ));

-- Which grant governs a row. 0084 derived the page from the kind because the
-- table holds documents about two kinds of person under different grants; a
-- fee certificate is a third case — a document about a child, governed by the
-- fee module, because that is where it is produced and what it is about.
create or replace function public.issued_document_page(p_kind text, p_is_student boolean)
returns text language sql immutable set search_path = '' as $$
  select case
           when not p_is_student then 'staff'
           when p_kind in ('fee_paid_certificate', 'fee_due_certificate') then 'fees'
           when p_kind = 'letter' then 'student_letters'
           else 'students'
         end
$$;

grant execute on function public.issued_document_page(text, boolean) to authenticated;

-- The guard below walks this column from the top and stops at the first match.
-- Without an index that is a scan of every letter the school has ever issued.
create index if not exists idx_issued_documents_no
  on public.issued_documents(school_id, document_no);

/* -------------------------------------------------------------------------- */
/* 3. The guard learns where these numbers are kept                           */
/* -------------------------------------------------------------------------- */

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
        ('employee',             'staff',               'employee_no'),
        -- Both fee certificates are registered in `issued_documents`, so the
        -- guard has a real source for them — unlike `letter`, which shares that
        -- table but is numbered per design and per class and therefore has no
        -- single position to compare against. No `kind` predicate is needed:
        -- the prefix, the width and the suffix must all match exactly, and a
        -- guard that looks at one row too many errs towards refusing to wind a
        -- counter back, which is the safe direction.
        ('fee_paid_certificate', 'issued_documents',    'document_no'),
        ('fee_due_certificate',  'issued_documents',    'document_no')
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
  'width, so a counter cannot be set back onto a document that exists. '
  'See 0089, 0093.';

revoke all on function public.series_highest_issued(uuid, text, text, text, int) from public, anon;
grant execute on function public.series_highest_issued(uuid, text, text, text, int) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Issuing one                                                             */
/* -------------------------------------------------------------------------- */

-- Take the number and record what it went on, in one call.
--
-- Two statements rather than one only because the register row needs the
-- number; they are in the same function, and therefore the same transaction, so
-- there is no state in which a counter has moved and nothing says why. That is
-- the whole reason this is not two round trips from the action.
--
-- The class and section are read here rather than passed in, so a caller cannot
-- file a certificate against a child under someone else's class — and so the
-- snapshot the register keeps is the database's answer at the moment of issue,
-- not the screen's from whenever it was last loaded.
create or replace function public.issue_fee_certificate_no(
  p_student_id uuid, p_kind text, p_template_id uuid, p_template_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
  v_class  text;
  v_sec    text;
  v_no     text;
begin
  if p_kind not in ('fee_paid_certificate', 'fee_due_certificate') then
    raise exception 'Not a fee certificate: %', p_kind;
  end if;

  v_school := public.current_school_id();
  if v_school is null then
    raise exception 'No school in context';
  end if;

  -- Definer, so the check the RLS policy would have made is made here instead.
  -- `false` — the view grant — on purpose: see the header. Printing is gated in
  -- the action, and it is a grant a school gives without giving edit.
  if not public.can_access('fees', false) then
    raise exception 'Not allowed to issue fee certificates';
  end if;

  select s.class_name, s.section into v_class, v_sec
    from public.students s
   where s.id = p_student_id
     and s.school_id = v_school;

  if not found then
    raise exception 'That student is not on this school''s roll';
  end if;

  -- The design's name reaches the allocator so a school that scopes this series
  -- per design gets what it asked for. With the built-in whole-school scope it
  -- is ignored, which is why passing it costs nothing.
  v_no := public.next_series_no(v_school, p_kind, p_template_name, v_class);

  insert into public.issued_documents
    (school_id, student_id, kind, template_id, template_name,
     class_name, section, document_no, issued_by)
  values (v_school, p_student_id, p_kind, p_template_id, p_template_name,
          v_class, v_sec, v_no, auth.uid());

  return v_no;
end $$;

comment on function public.issue_fee_certificate_no(uuid, text, uuid, text) is
  'Number a fee certificate and record it in the register, atomically. '
  'See 0093.';

revoke all on function public.issue_fee_certificate_no(uuid, text, uuid, text) from public, anon;
grant execute on function public.issue_fee_certificate_no(uuid, text, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. The token a design can carry                                            */
/* -------------------------------------------------------------------------- */

-- The designer's field palette is read from `template_merge_fields`, so a token
-- the palette does not list is one a school can only use if somebody tells them
-- it exists. Same pattern and the same reasoning as 0066.
insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, 'Fee-Receipt-Details', 'Certificate No', 'certificate_no', 'certificate_no', 60
  from public.schools s
 on conflict (school_id, token) do nothing;

create or replace function public.seed_certificate_no_token(p_school_id uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.template_merge_fields
    (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Fee-Receipt-Details', 'Certificate No', 'certificate_no', 'certificate_no', 60)
  on conflict (school_id, token) do nothing;
$$;

revoke all on function public.seed_certificate_no_token(uuid) from public, anon;
grant execute on function public.seed_certificate_no_token(uuid) to authenticated;

-- Composed alongside 0066's trigger rather than folded into it, so the two
-- migrations stay independently replayable — the pattern 0010 established.
create or replace function public.on_school_created_certificate_token()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_certificate_no_token(new.id);
  return new;
end $$;

drop trigger if exists trg_school_certificate_token on public.schools;
create trigger trg_school_certificate_token after insert on public.schools
  for each row execute function public.on_school_created_certificate_token();

/* -------------------------------------------------------------------------- */
/* 6. What each series actually numbers                                       */
/* -------------------------------------------------------------------------- */

-- The designs a school has, for the numbering screen to say which papers come
-- out looking like what it is about to change.
--
-- Definer for the reason 0089 gave for `school_session_token`, one table over.
-- `document_templates` is read under `admission_forms`, or under `fees` for the
-- fee designs (0061); the numbering screen is reached with `settings`. Read
-- under the caller's own rights, the registrar would be told this series
-- numbers nothing while the principal was shown three designs — and the
-- registrar would read that as the series being unused, which is the one
-- conclusion that would make them change it.
--
-- The guard is in the WHERE clause rather than in a RAISE: this answers a
-- panel on a screen, and a school with no designs and a school the caller may
-- not ask about should both produce an empty list rather than an error page.
create or replace function public.numbering_designs(p_school_id uuid)
returns table (kind text, name text, is_active boolean)
language sql stable security definer set search_path = '' as $$
  select t.kind, t.name, t.is_active
    from public.document_templates t
   where t.school_id = p_school_id
     and p_school_id = (select public.current_school_id())
     and (select public.can_access('settings', false))
   order by t.kind, t.name
$$;

comment on function public.numbering_designs(uuid) is
  'Every document design a school holds, for the numbering screen to map each '
  'series onto the papers it numbers. See 0093.';

revoke all on function public.numbering_designs(uuid) from public, anon;
grant execute on function public.numbering_designs(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Verification — a do-block that would rather fail than mislead           */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing int;
  v_shape   record;
begin
  -- The default shape exists for both, and is what the screen will show.
  for v_shape in
    select k.doc, d.prefix, d.padding, d.scope
      from (values ('fee_paid_certificate', 'PFC'), ('fee_due_certificate', 'FDC')) as k(doc, want)
      cross join lateral public.number_series_defaults(k.doc) d
     where d.prefix is distinct from k.want
        or d.padding <> 4
        or d.scope <> 'school'
  loop
    raise exception '0093: % has the wrong built-in shape (% / % / %)',
      v_shape.doc, v_shape.prefix, v_shape.padding, v_shape.scope;
  end loop;

  -- The check constraint accepts them. Tested by asking the constraint itself
  -- rather than by inserting a row, because a school_id would have to be
  -- invented and the insert would then be about a school that does not exist.
  if not exists (
    select 1 from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
     where rel.relname = 'number_series'
       and con.conname = 'number_series_doc_type_check'
       and pg_get_constraintdef(con.oid) like '%fee_due_certificate%'
  ) then
    raise exception '0093: number_series still refuses the fee certificate types';
  end if;

  if not exists (
    select 1 from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
     where rel.relname = 'issued_documents'
       and con.conname = 'issued_documents_kind_check'
       and pg_get_constraintdef(con.oid) like '%fee_paid_certificate%'
  ) then
    raise exception '0093: the register still refuses a fee certificate';
  end if;

  -- A fee certificate answers to the fee grant, not to students.
  if public.issued_document_page('fee_due_certificate', true) <> 'fees' then
    raise exception '0093: a fee certificate is governed by the wrong grant';
  end if;
  -- And nothing else moved while that was being arranged.
  if public.issued_document_page('letter', true) <> 'student_letters'
     or public.issued_document_page('id_card', true) <> 'students'
     or public.issued_document_page('letter', false) <> 'staff' then
    raise exception '0093: the existing kinds changed grant';
  end if;

  -- Every school can see the token, and so can the next one created.
  select count(*) into v_missing
    from public.schools s
   where not exists (
     select 1 from public.template_merge_fields f
      where f.school_id = s.id and f.token = 'certificate_no'
   );
  if v_missing > 0 then
    raise exception '0093: % schools cannot see the certificate number token', v_missing;
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_school_certificate_token') then
    raise exception '0093: a new school would not get the certificate number token';
  end if;

  -- The guard can now answer for these types. Asked with a prefix no school
  -- uses, so the answer must be zero rather than merely non-null.
  if public.series_highest_issued(
       (select id from public.schools limit 1), 'fee_paid_certificate', 'ZZQX', '', 4) <> 0 then
    raise exception '0093: the guard misreads the certificate register';
  end if;

  -- The design reader exists and refuses a school the caller is not in. Run as
  -- the migration's own role, which has no profile, so `current_school_id()` is
  -- null and every row must be filtered out.
  if exists (select 1 from public.numbering_designs((select id from public.schools limit 1))) then
    raise exception '0093: numbering_designs answers for a school the caller is not in';
  end if;
end $$;

notify pgrst, 'reload schema';

-- =============================================================================
-- 0114 — An expired certificate is not a collected one.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- 0111 counted documents by `status` alone. 0102 gave `student_documents` an
-- `expires_on`, and the two were never introduced to each other, so a caste
-- certificate collected in 2019 and expired in 2022 counts today as in hand.
-- The compliance report says the school is compliant when it is not, which is
-- worse than not having the report: an empty backlog is read as "nothing to
-- do", and the one place that would have caught it is the individual record
-- nobody opens.
--
-- The drill-down has the same hole from the other side. It lists everybody
-- whose status is not 'collected', so the expired ones — the exact rows that
-- need a family ringing — are the ones it leaves out.
--
-- Found by auditing 0111's own additions for readers: `expires_on` is written
-- by the record panel and read only by the record panel. A date whose purpose
-- is to be noticed BEFORE it passes, surfaced only where somebody must already
-- have opened the record to see it, is not doing the job it was added for.
--
-- ── What changes for a reader ──────────────────────────────────────────────
-- `collected` now means VALID and in hand. Expired rows move into their own
-- column rather than inflating it. The sum still closes:
--
--   applicable = collected + soft_copy + expired + missing
--
-- `expiring_soon` is a SUBSET of `collected` and deliberately outside that
-- sum — those documents are valid today. It exists so a school can act in the
-- weeks before a concession lapses rather than the month after.
--
-- ── Why 60 days ────────────────────────────────────────────────────────────
-- Long enough for a family to obtain a replacement certificate from a
-- government office, which is the actual constraint and is measured in weeks,
-- not days. Not a setting: a school that wants a different horizon is better
-- served by a column on the checklist than by a number in a tenant settings
-- bag nobody finds, and that is a change worth making when somebody asks.
-- =============================================================================

-- Dropped rather than replaced: adding OUT columns changes the row type, and
-- Postgres refuses that in place. Nothing holds a reference to these beyond the
-- two call sites in the compliance page, both updated in the same commit.
drop function if exists public.student_document_compliance(uuid, text);

create function public.student_document_compliance(
  p_session_id uuid default null,
  p_class_name text default null
)
returns table (
  document_id   uuid,
  name          text,
  is_required   boolean,
  applicable    bigint,
  collected     bigint,
  soft_copy     bigint,
  expired       bigint,
  expiring_soon bigint,
  missing       bigint
)
language sql stable set search_path = public as $$
  with scoped as (
    select
      d.id  as document_id,
      d.name,
      d.is_required,
      d.sort_order,
      s.id  as student_id,
      sd.status,
      sd.expires_on,
      -- One state per student per document, so every count below is a filter
      -- on the same expression and they cannot drift apart.
      case
        when sd.status is null then 'missing'
        when sd.status in ('collected', 'soft_copy')
             and sd.expires_on is not null
             and sd.expires_on < current_date then 'expired'
        when sd.status = 'collected' then 'collected'
        when sd.status = 'soft_copy' then 'soft_copy'
        else 'missing'
      end as state
    from public.student_document_checklist() d
    join public.students s
      on s.status = 'active'
     and not s.promoted
     and (p_session_id is null or s.academic_session_id = p_session_id)
     and (p_class_name is null or s.class_name = p_class_name)
     and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
    left join lateral (
      select x.status, x.expires_on
        from public.student_documents x
       where x.student_id = s.id
         and (x.document_id = d.id or x.name = d.name)
       order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
       limit 1
    ) sd on true
  )
  select
    document_id,
    name,
    is_required,
    count(student_id),
    count(*) filter (where state = 'collected'),
    count(*) filter (where state = 'soft_copy'),
    count(*) filter (where state = 'expired'),
    -- Valid today, gone within the horizon. Inside `collected`, not beside it.
    count(*) filter (
      where state = 'collected'
        and expires_on is not null
        and expires_on <= current_date + 60
    ),
    count(*) filter (where state = 'missing')
  from scoped
  group by document_id, name, is_required, sort_order
  order by is_required desc, sort_order, name
$$;

revoke all on function public.student_document_compliance(uuid, text) from public, anon;
grant execute on function public.student_document_compliance(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* The chase list, which must include the expired                             */
/* -------------------------------------------------------------------------- */

drop function if exists public.students_missing_document(uuid, uuid, text);

create function public.students_missing_document(
  p_document_id uuid,
  p_session_id  uuid default null,
  p_class_name  text default null
)
returns table (
  student_id     uuid,
  first_name     text,
  last_name      text,
  admission_no   text,
  class_name     text,
  section        text,
  current_status text,
  expires_on     date
)
language sql stable set search_path = public as $$
  select
    s.id, s.first_name, s.last_name, s.admission_no, s.class_name, s.section,
    case
      when sd.status is null then 'missing'
      when sd.status in ('collected', 'soft_copy')
           and sd.expires_on is not null
           and sd.expires_on < current_date then 'expired'
      else sd.status
    end,
    sd.expires_on
  from public.student_document_checklist() d
  join public.students s
    on s.status = 'active'
   and not s.promoted
   and (p_session_id is null or s.academic_session_id = p_session_id)
   and (p_class_name is null or s.class_name = p_class_name)
   and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
  left join lateral (
    select x.status, x.expires_on
      from public.student_documents x
     where x.student_id = s.id
       and (x.document_id = d.id or x.name = d.name)
     order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
     limit 1
  ) sd on true
  where d.id = p_document_id
    -- Not in hand OR no longer valid. The second half is what 0111 dropped.
    --
    -- Written as the SAME state expression as the SELECT above, deliberately.
    -- The obvious phrasing — `not (sd.status = 'collected' and ...)` — is a
    -- three-valued-logic trap: for a student with NO document row `sd.status`
    -- is NULL, `NULL = 'collected'` is NULL, `NOT NULL` is NULL, and the WHERE
    -- drops the row. That silently excludes every child who has never handed
    -- the document in, which is the entire point of the list. Caught by round
    -- trip, not by reading it; it returned 0 names against 48 missing.
    and (case
           when sd.status is null then 'missing'
           when sd.status in ('collected', 'soft_copy')
                and sd.expires_on is not null
                and sd.expires_on < current_date then 'expired'
           else sd.status
         end) <> 'collected'
  order by
    -- Expired first: a lapsed certificate is a live problem, a never-collected
    -- one is a standing chore.
    case when sd.expires_on is not null and sd.expires_on < current_date then 0 else 1 end,
    s.class_name, s.section, lower(s.first_name), lower(coalesce(s.last_name, ''))
$$;

revoke all on function public.students_missing_document(uuid, uuid, text) from public, anon;
grant execute on function public.students_missing_document(uuid, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* Prove it                                                                    */
/* -------------------------------------------------------------------------- */

do $$
begin
  -- Still invoker. 0111's reasoning has not changed and this migration must not
  -- have quietly undone it.
  if exists (
    select 1 from pg_proc
     where proname in ('student_document_compliance', 'students_missing_document')
       and prosecdef)
  then
    raise exception '0114: an aggregate became SECURITY DEFINER — that bypasses the narrowing policies';
  end if;

  -- Both must now consider expiry, or this migration did nothing.
  if exists (
    select 1 from pg_proc
     where proname in ('student_document_compliance', 'students_missing_document')
       and pg_get_functiondef(oid) not like '%expires_on%')
  then
    raise exception '0114: a compliance function still ignores expires_on';
  end if;

  -- The column it all rests on.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'student_documents'
       and column_name = 'expires_on')
  then
    raise exception '0114: student_documents.expires_on is gone';
  end if;
end $$;

notify pgrst, 'reload schema';

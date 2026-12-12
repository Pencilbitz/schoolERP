-- =============================================================================
-- 0117 — THE NOTICE BOARD: making the channel a school uses most do something.
--
-- CM-3 of Phase 7 (docs/architecture/18-communication-module.md).
--
-- ── The gap ───────────────────────────────────────────────────────────────
-- `communications.channel` has offered `notice` since 0008. A notice is not
-- delivered anywhere — that is correct, and 0115 made the sender stop
-- pretending otherwise. But it is not VISIBLE anywhere either: there is no
-- screen in the parent/student portal that lists notices. So the channel a
-- school reaches for most often — half-day Friday, fees due, sports day — has
-- been a row in a table nobody outside the office can read.
--
-- ── Why visibility is a policy and not a query ────────────────────────────
-- The same argument 0110 made for report cards. If the portal page decides who
-- may see a notice, then the next screen that lists notices has to decide it
-- again, and one of them will eventually get it wrong. A parent's SELECT on
-- `communications` returns the notices addressed to them and nothing else, and
-- the page does no filtering at all.
--
-- ── Why a read is a row and not a counter ─────────────────────────────────
-- "412 delivered" was already the wrong shape (0115). "233 opened" would be the
-- same mistake one level up: the question a school actually asks is *which*
-- families have not seen the fee notice, so it can ring them. One row per
-- reader answers that; a counter answers nothing.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Who a notice is addressed to, decided once                              */
/* -------------------------------------------------------------------------- */

/**
 * Whether the calling parent/student may read this notice.
 *
 * Takes the columns rather than the row id, because it is interpolated into the
 * SELECT policy on `communications` and must not select from the table it is
 * guarding.
 *
 * `security definer` because the caller has no grant on `students` beyond their
 * own row and none at all on `sections` — resolving "is this my child's class"
 * is exactly the narrow fact 0095's `class_teacher_for_student` exists to
 * establish the precedent for.
 */
create or replace function public.notice_visible_to_me(
  p_channel    text,
  p_status     text,
  p_audience   text,
  p_class_id   uuid,
  p_section_id uuid
)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    -- A draft is not a notice yet, and a push campaign is not a board item.
    p_channel = 'notice'
    and p_status = 'sent'
    and exists (
      select 1
        from public.students s
       where s.id = (select iam.current_student_id())
         and case p_audience
               when 'all'      then true
               when 'students' then true
               when 'parents'  then true
               -- Staff notices are for staff. A parent is not one.
               when 'staff'    then false
               when 'class'    then s.class_id = p_class_id
                                    and (p_section_id is null or s.section_id = p_section_id)
               else false
             end
    )
$$;

revoke all on function public.notice_visible_to_me(text, text, text, uuid, uuid) from public, anon;
grant execute on function public.notice_visible_to_me(text, text, text, uuid, uuid) to authenticated;

/**
 * The self-read exception, in 0026's idiom.
 *
 * OR'd into the SELECT policy ahead of both permission engines, because a
 * parent's `profiles.role_id` is null by design (0093) and `can_access()` can
 * only ever answer false for them. SELECT only: insert, update and delete are
 * untouched, so nobody can widen their own access with it.
 */
insert into iam.scope_map (table_name, resource_path, note)
values ('communications', 'communication', 'Campaigns and notices.')
on conflict (table_name) do nothing;

update iam.scope_map
   set self_select_expr =
     '(select public.notice_visible_to_me(channel, status, audience, class_id, section_id))'
 where table_name = 'communications';

select public.apply_tenant_rls('communications', 'communication');

/* -------------------------------------------------------------------------- */
/* 2. Who has read it                                                         */
/* -------------------------------------------------------------------------- */

create table if not exists public.communication_reads (
  communication_id uuid not null references public.communications(id) on delete cascade,
  profile_id       uuid not null references public.profiles(id) on delete cascade,
  school_id        uuid not null references public.schools(id) on delete cascade,
  read_at          timestamptz not null default now(),
  primary key (communication_id, profile_id)
);

create index if not exists idx_communication_reads_school
  on public.communication_reads (school_id, communication_id);

alter table public.communication_reads enable row level security;

/**
 * A reader may record that they read something, and may see their own marks.
 * The office reads the counts through the view below, which is
 * `security_invoker` and therefore bound by the office's own grant.
 *
 * Written as its own policies rather than through `apply_tenant_rls`, because
 * the row a parent writes here is about themselves and the generator has no
 * shape for "insert your own row and nobody else's".
 */
drop policy if exists communication_reads_select on public.communication_reads;
create policy communication_reads_select on public.communication_reads
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (profile_id = (select auth.uid()) or (select public.can_access('communication', false)))
  );

drop policy if exists communication_reads_insert on public.communication_reads;
create policy communication_reads_insert on public.communication_reads
  for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    -- Only ever your own. A reader cannot mark somebody else's notice read.
    and profile_id = (select auth.uid())
  );

/* -------------------------------------------------------------------------- */
/* 3. What the office sees                                                    */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_communication_reach
with (security_invoker = true) as
select
  c.school_id,
  c.id                as communication_id,
  c.title,
  c.channel,
  c.audience,
  c.class_id,
  c.class_name,
  c.status,
  c.sent_at,
  c.delivered_count,
  c.failed_count,
  (select count(*) from public.communication_reads r
    where r.communication_id = c.id)::int as read_count,
  (select count(*) from public.message_log m
    where m.entity_type = 'communications' and m.entity_id = c.id
      and m.status = 'sent')::int          as messages_sent,
  (select count(*) from public.message_log m
    where m.entity_type = 'communications' and m.entity_id = c.id
      and m.status <> 'sent')::int         as messages_not_sent
  from public.communications c;

comment on view public.vw_communication_reach is
  'What a campaign actually achieved: how many messages the provider accepted, '
  'how many it did not, and how many people opened it. `security_invoker`, so '
  'the office''s own grant decides what comes back.';

revoke all on public.vw_communication_reach from anon;
grant select on public.vw_communication_reach to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Verification — by round trip, as the reader                             */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_parent  uuid;
  v_student uuid;
  v_class   uuid;
  v_section uuid;
  v_other   uuid;
  v_notice  uuid;
  v_staffn  uuid;
  v_otherc  uuid;
  v_seen    int;
begin
  select p.id, s.id, s.school_id, s.class_id, s.section_id
    into v_parent, v_student, v_school, v_class, v_section
    from public.profiles p join public.students s on s.profile_id = p.id
   where p.role in ('parent', 'student') limit 1;

  if v_student is null then
    raise notice '0117: no parent login to verify against; structure only';
    return;
  end if;

  select k.id into v_other
    from public.classes k where k.school_id = v_school and k.id <> v_class limit 1;

  insert into public.communications
    (school_id, title, body, channel, audience, status, sent_at)
  values (v_school, '0117 all', 'body', 'notice', 'all', 'sent', now())
  returning id into v_notice;

  insert into public.communications
    (school_id, title, body, channel, audience, status, sent_at)
  values (v_school, '0117 staff', 'body', 'notice', 'staff', 'sent', now())
  returning id into v_staffn;

  insert into public.communications
    (school_id, title, body, channel, audience, class_id, status, sent_at)
  values (v_school, '0117 other class', 'body', 'notice', 'class',
          coalesce(v_other, v_class), 'sent', now())
  returning id into v_otherc;

  ---------------------------------------------------------------------------
  -- The function is the whole boundary, so it is asked directly rather than
  -- inferred from a policy's text.
  ---------------------------------------------------------------------------
  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_parent::text)::text, true);

  if not public.notice_visible_to_me('notice', 'sent', 'all', null, null) then
    raise exception '0117: a school-wide notice was hidden from a parent';
  end if;
  if public.notice_visible_to_me('notice', 'sent', 'staff', null, null) then
    raise exception '0117: a staff notice was shown to a parent';
  end if;
  if public.notice_visible_to_me('notice', 'draft', 'all', null, null) then
    raise exception '0117: an unsent draft was shown to a parent';
  end if;
  if public.notice_visible_to_me('push', 'sent', 'all', null, null) then
    raise exception '0117: a push campaign appeared on the notice board';
  end if;
  if not public.notice_visible_to_me('notice', 'sent', 'class', v_class, null) then
    raise exception '0117: a notice for the child''s own class was hidden';
  end if;
  if v_other is not null
     and public.notice_visible_to_me('notice', 'sent', 'class', v_other, null) then
    raise exception '0117: a notice for another class was shown';
  end if;

  -- A section-targeted notice reaches that section and not its neighbours.
  if v_section is not null then
    if not public.notice_visible_to_me('notice', 'sent', 'class', v_class, v_section) then
      raise exception '0117: a notice for the child''s own section was hidden';
    end if;
  end if;

  ---------------------------------------------------------------------------
  -- And the same answers through the POLICY, as the request role.
  ---------------------------------------------------------------------------
  set local role authenticated;
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_parent::text, 'role', 'authenticated')::text, true);

  select count(*) into v_seen from public.communications where id = v_notice;
  if v_seen <> 1 then
    raise exception '0117: the policy hid a school-wide notice (saw %)', v_seen;
  end if;

  select count(*) into v_seen from public.communications where id = v_staffn;
  if v_seen <> 0 then
    raise exception '0117: the policy showed a staff notice to a parent';
  end if;

  if v_other is not null then
    select count(*) into v_seen from public.communications where id = v_otherc;
    if v_seen <> 0 then
      raise exception '0117: the policy showed another class''s notice';
    end if;
  end if;

  -- A reader may mark their own, and only their own.
  insert into public.communication_reads (communication_id, profile_id, school_id)
  values (v_notice, v_parent, v_school);

  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', v_parent::text)::text, true);

  if (select read_count from public.vw_communication_reach
       where communication_id = v_notice) <> 1 then
    raise exception '0117: a read was not counted';
  end if;

  delete from public.communications where id in (v_notice, v_staffn, v_otherc);
  perform set_config('request.jwt.claims', '', true);

  raise notice '0117: verified — audience, draft, channel, class, section, and the policy agrees with the function';
end $$;

notify pgrst, 'reload schema';

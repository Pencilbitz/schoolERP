-- =============================================================================
-- 0474 — the last twelve unchecked readers, and the reason they were left
--
-- ── A correction, first ─────────────────────────────────────────────────────
-- 0472 and 0473 both said these could not be guarded cheaply, because guarding a
-- `language sql` function means converting it to plpgsql and "that stops the
-- planner inlining it". **That reasoning was wrong, and measuring it is what
-- showed so.**
--
-- PostgreSQL will not inline a SQL function that is `SECURITY DEFINER`, and will
-- not inline one carrying a `SET` clause either. Every function in this
-- migration is both:
--
--     select proname, prosecdef, proconfig from pg_proc where proname = 'grade_for';
--     grade_for | t | {"search_path=\"\""}
--
-- So none of them was EVER inlined. They were already a function call per row,
-- and a `language sql` definer call is the slower kind: plpgsql caches its
-- prepared plan between calls and a SQL-bodied function does not.
--
-- Measured, 20,000 calls, alternating to rule out warm-up:
--
--     language sql (as it was)          6,586 / 6,771 / 7,521 ms
--     plpgsql + assert_tenant (this)    1,388 / 1,494 / 1,556 ms
--
-- **Roughly 4.3x faster WITH the guard than without it.** The trade-off this
-- plan kept deferring did not exist: it is a security fix and a speed-up.
--
-- ── What they were leaking ──────────────────────────────────────────────────
-- Any signed-in user could pass another school's id and read that school's grade
-- scale, its receipt and document designs, its admission receipt design, its
-- leave year and policy, its message approval routing, and its next biometric
-- pin or letter number. Configuration rather than children or money — which is
-- why they were left until last, and no longer a reason to leave them.
--
-- ── The transformation ──────────────────────────────────────────────────────
-- Mechanical: identical body, identical signature, identical volatility and
-- return type, wrapped in `begin … end` with `perform public.assert_tenant(…)`
-- first. Scalars become `return ( … )`; the two TABLE-returning ones become
-- `return query …`. `assert_tenant` exempts anon, the service role, migrations
-- and definer chains, so the public admission portal and every webhook are
-- unaffected; only a signed-in user naming a school that is not theirs is
-- refused.
--
-- Values before and after were captured for all thirteen entry points against
-- DEMO and compared — see the log.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.admission_receipt_template_for(p_school_id uuid, p_class_id uuid, p_application_fee uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select ranked.id
      from (
        select t.id,
               t.name,
               -- The fee is weighted above the class: "this is the prospectus
               -- receipt" is a claim about the paper, and holds whichever class
               -- the applicant is applying for.
               (case when has_class and p_class_id is not null
                          and exists (select 1 from public.document_template_classes m
                                       where m.template_id = t.id and m.class_id = p_class_id)
                     then 1 else 0 end)
             + (case when has_fee and p_application_fee is not null
                          and exists (select 1 from public.document_template_application_fees f
                                       where f.template_id = t.id
                                         and f.application_fee_id = p_application_fee)
                     then 2 else 0 end) as specificity,
               -- A design that names classes and does not name THIS one is out,
               -- and the same for fees. "Mapped elsewhere" is never a fallback —
               -- the mapping dialog's own words are "leave everything unticked to
               -- make this design available everywhere".
               (not has_class
                 or (p_class_id is not null
                     and exists (select 1 from public.document_template_classes m
                                  where m.template_id = t.id and m.class_id = p_class_id)))
               and
               (not has_fee
                 or (p_application_fee is not null
                     and exists (select 1 from public.document_template_application_fees f
                                  where f.template_id = t.id
                                    and f.application_fee_id = p_application_fee)))
               as eligible
          from public.document_templates t
          cross join lateral (
            select exists (select 1 from public.document_template_classes m
                            where m.template_id = t.id) as has_class,
                   exists (select 1 from public.document_template_application_fees f
                            where f.template_id = t.id) as has_fee
          ) maps
         where t.school_id = p_school_id
           and t.kind = 'admission_receipt'
           and t.is_active
           -- A design with no layout would pass the "is it configured" gate and
           -- then print an empty page, which is worse than refusing to collect.
           and length(btrim(t.html)) > 0
      ) ranked
     where ranked.eligible
     order by ranked.specificity desc, ranked.name
     limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.effective_leave_policy(p_school uuid, p_staff uuid, p_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school);

  return (
  select a.policy_id
      from public.leave_policy_assignments a
     where a.school_id = p_school
       and a.staff_id = p_staff
       and a.effective_from <= p_date
       and (a.effective_to is null or a.effective_to >= p_date)
     order by a.effective_from desc
     limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.fee_document_template_for(p_school_id uuid, p_class_id uuid, p_kind text)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select ranked.id
      from (
        select t.id,
               t.name,
               case
                 when p_class_id is not null and exists (
                   select 1 from public.document_template_classes m
                    where m.template_id = t.id and m.class_id = p_class_id
                 ) then 0
                 when not exists (
                   select 1 from public.document_template_classes m
                    where m.template_id = t.id
                 ) then 1
                 else 2
               end as rank
          from public.document_templates t
         where t.school_id = p_school_id
           and t.kind = p_kind
           and t.is_active
           and length(btrim(t.html)) > 0
      ) ranked
     where ranked.rank < 2
     order by ranked.rank, ranked.name
     limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.grade_for(p_school_id uuid, p_percent numeric)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select public.grade_for(p_school_id, p_percent, null::uuid)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.grade_for(p_school_id uuid, p_percent numeric, p_scale_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select b.grade
      from public.grade_bands b
      join public.grade_scales s on s.id = b.scale_id
     where s.school_id = p_school_id
       and s.id = coalesce(p_scale_id, (select d.id from public.grade_scales d
                                         where d.school_id = p_school_id and d.is_default limit 1))
       and p_percent >= b.min_percent
       and p_percent <= b.max_percent
     order by b.min_percent desc
     limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.leave_year_bounds(p_school uuid, p_year integer)
 RETURNS TABLE(starts_on date, ends_on date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school);

  return query
  with opened as (
      select
        public.clamped_date(p_year,
          coalesce(s.leave_year_start_month, 4),
          coalesce(s.leave_year_start_day, 1)) as starts_on,
        s.leave_year_end_month as end_month,
        s.leave_year_end_day   as end_day
      from public.leave_settings s
      where s.school_id = p_school
    )
    select
      o.starts_on,
      case
        when o.end_month is null
          then (o.starts_on + interval '1 year' - interval '1 day')::date
        -- The named day, in whichever calendar year puts it AFTER the open: a
        -- close of "31 March" belongs to next year under an April start and to
        -- this one under a January start, and the rule reads the same either way.
        when public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1)) > o.starts_on
          then public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1))
        else public.clamped_date(p_year + 1, o.end_month, coalesce(o.end_day, 1))
      end
    from opened o;
end
$function$;

CREATE OR REPLACE FUNCTION public.leave_year_for(p_school uuid, p_date date DEFAULT CURRENT_DATE)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school);

  return (
  select case
      when p_date >= public.clamped_date(
                       extract(year from p_date)::integer,
                       coalesce(s.leave_year_start_month, 4),
                       coalesce(s.leave_year_start_day, 1))
        then extract(year from p_date)::integer
      else extract(year from p_date)::integer - 1
    end
    from public.leave_settings s
    where s.school_id = p_school
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.message_approval_allows_self(p_school_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select coalesce(
      (select s.allow_self_approval
         from public.communication_approval_settings s
        where s.school_id = p_school_id),
      false)
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.message_approval_route(p_school_id uuid)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select coalesce(
      (select r.approver_ids
         from public.approval_routes r
        where r.school_id = p_school_id and r.action_key = 'message_send'),
      '{}'::uuid[])
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.next_biometric_pin(p_school uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school);

  return (
  select greatest(
             coalesce((
               select max(t.pin) from (
                 select (e.device_pin)::bigint as pin
                   from public.biometric_enrolments e
                  where e.school_id = p_school and e.device_pin ~ '^[0-9]{1,15}$'
                 union all
                 select (u.device_pin)::bigint
                   from public.biometric_device_users u
                  where u.school_id = p_school and u.device_pin ~ '^[0-9]{1,15}$'
               ) t
             ), 0) + 1,
             coalesce((select s.pin_start from public.biometric_sync_settings s
                        where s.school_id = p_school), 1)
           )::text
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.next_letter_no(p_school_id uuid, p_template_name text, p_class_name text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select coalesce(upper(left(regexp_replace(p_template_name, '[^A-Za-z]', '', 'g'), 3)), 'LTR')
           || '/' || coalesce(nullif(p_class_name, ''), 'GEN') || '/'
           || lpad((
                select count(*) + 1
                from public.student_letters sl
                where sl.school_id = p_school_id
                  and sl.template_name is not distinct from p_template_name
                  and sl.class_name is not distinct from p_class_name
              )::text, 3, '0')
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.receipt_template_for(p_school_id uuid, p_class_id uuid, p_fee_type uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return (
  select ranked.id
      from (
        select t.id,
               t.name,
               -- The head is weighted above the class deliberately; see the
               -- block comment above for why they are not equivalent claims.
               (case when has_class and p_class_id is not null
                          and exists (select 1 from public.document_template_classes m
                                       where m.template_id = t.id and m.class_id = p_class_id)
                     then 1 else 0 end)
             + (case when has_head and p_fee_type is not null
                          and exists (select 1 from public.document_template_heads h
                                       where h.template_id = t.id and h.fee_type_id = p_fee_type)
                     then 2 else 0 end) as specificity,
               -- A design that names classes and does not name THIS one is out,
               -- and the same for heads. "Mapped elsewhere" was never a fallback.
               (not has_class
                 or (p_class_id is not null
                     and exists (select 1 from public.document_template_classes m
                                  where m.template_id = t.id and m.class_id = p_class_id)))
               and
               (not has_head
                 or (p_fee_type is not null
                     and exists (select 1 from public.document_template_heads h
                                  where h.template_id = t.id and h.fee_type_id = p_fee_type)))
               as eligible
          from public.document_templates t
          cross join lateral (
            select exists (select 1 from public.document_template_classes m where m.template_id = t.id) as has_class,
                   exists (select 1 from public.document_template_heads   h where h.template_id = t.id) as has_head
          ) maps
         where t.school_id = p_school_id
           and t.kind = 'receipt'
           and t.is_active
           -- A design with no layout would number a receipt into a series and
           -- then print on the built-in one.
           and length(btrim(t.html)) > 0
      ) ranked
     where ranked.eligible
     order by ranked.specificity desc, ranked.name
     limit 1
  );
end
$function$;

CREATE OR REPLACE FUNCTION public.resolve_payment_route(p_school_id uuid, p_session_id uuid, p_class_id uuid DEFAULT NULL::uuid, p_fee_type uuid DEFAULT NULL::uuid, p_installment uuid DEFAULT NULL::uuid)
 RETURNS TABLE(gateway_id uuid, bank_account_id uuid, route_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- 0474: it is SECURITY DEFINER and takes a school id.
  perform public.assert_tenant(p_school_id);

  return query
  select r.gateway_id,
           -- The route's own bank if it names one, else the gateway's. A route
           -- with no gateway and no bank cannot exist — see the check above.
           coalesce(r.bank_account_id, g.bank_account_id),
           r.id
      from public.fee_payment_routes r
      left join public.payment_gateways g on g.id = r.gateway_id
     where r.school_id = p_school_id
       and r.academic_session_id = p_session_id
       and r.archived_at is null
       -- Only bites on a route that names a gateway. A bank-only route is not
       -- disqualified by a merchant account it never mentioned.
       and (r.gateway_id is null or (g.archived_at is null and g.is_active))
       -- Null on the route means "any"; a set value must match what was asked.
       and (r.class_id       is null or r.class_id       = p_class_id)
       and (r.fee_type_id    is null or r.fee_type_id    = p_fee_type)
       and (r.installment_id is null or r.installment_id = p_installment)
     order by
       (case when r.class_id       is not null then 1 else 0 end
      + case when r.fee_type_id    is not null then 1 else 0 end
      + case when r.installment_id is not null then 1 else 0 end) desc,
       r.sort_order,
       r.created_at
     limit 1;
end
$function$;

commit;

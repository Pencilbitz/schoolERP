# 06 — RLS and Permissions

Row-level security is the security boundary. Not middleware, not a `where` clause, not a code review
habit.

---

## 6.1 The isolation model

Six layers, applied in this order. Every policy composes them; none is optional.

```
1. Tenant       school_id = current tenant           always
2. Org unit     org_unit_id within the caller's subtree   multi-campus tenants
3. Permission   iam.can('admission.x', 'view')       the action verb
4. Scope        all | org | department | own | assigned    who's rows
5. Lifecycle    deleted_at is null                   soft delete
6. Session      archived academic year is read-only  write policies only
```

**Layer 6 is the one most easily forgotten.** The Flutter reference enforces it
(`viewReadOnlyProvider`), the UI enforces it, and it must be enforced in the database too — otherwise
a direct API call edits a closed year's admissions.

---

## 6.2 Helper functions

```sql
create or replace function adm.current_school_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select school_id from public.profiles where id = (select auth.uid())
$$;

-- Every org unit at or below the caller's, via the IAM closure table.
create or replace function adm.scoped_org_units() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.descendant_id), '{}')
  from public.profiles p
  join iam.org_closure c on c.ancestor_id = p.org_unit_id
  where p.id = (select auth.uid())
$$;

-- Is this session writable? Archived years are read-only (reference parity §13.5).
create or replace function adm.session_writable(p_session_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.is_active or s.admission_enabled
     from public.academic_sessions s
     where s.id = p_session_id
       and s.school_id = (select school_id from public.profiles where id = (select auth.uid()))),
    false)
$$;

-- The caller's own applicant/parent identity, for the portal.
create or replace function adm.is_applicant() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select user_type from public.profiles where id = (select auth.uid()))
                  in ('applicant','parent'), false)
$$;

grant execute on function adm.current_school_id(), adm.scoped_org_units(),
                          adm.session_writable(uuid), adm.is_applicant()
  to authenticated;
```

All `security definer` with `set search_path = ''`, all called as `(select fn())` in policies so the
planner hoists them to an InitPlan and evaluates once per query rather than once per row
(`01-standards.md` §1.12).

---

## 6.3 The canonical policy set

Applied to every business table by a generator, so 47 tables cannot drift from each other.

```sql
create or replace function adm.apply_policies(
  p_table       text,
  p_resource    text,                    -- iam.resources path
  p_owner_col   text default 'owner_id',
  p_session_col text default 'academic_session_id',
  p_org_col     text default 'org_unit_id'
) returns void language plpgsql as $$
begin
  execute format('alter table adm.%I enable row level security', p_table);
  execute format('alter table adm.%I force row level security', p_table);

  -- SELECT ------------------------------------------------------------------
  execute format($f$
    drop policy if exists %1$s_select on adm.%1$I;
    create policy %1$s_select on adm.%1$I for select to authenticated
    using (
      school_id = (select adm.current_school_id())
      and deleted_at is null
      and (select iam.can(%2$L, 'view'))
      and (
        (select iam.scope_of(%2$L, 'view')) in ('all','school')
        or ((select iam.scope_of(%2$L, 'view')) = 'org'
            and (%5$I is null or %5$I = any (select adm.scoped_org_units())))
        or ((select iam.scope_of(%2$L, 'view')) = 'own'
            and %3$I = (select auth.uid()))
        or ((select iam.scope_of(%2$L, 'view')) = 'assigned'
            and %3$I = (select auth.uid()))
      )
    )$f$, p_table, p_resource, p_owner_col, p_session_col, p_org_col);

  -- INSERT ------------------------------------------------------------------
  execute format($f$
    drop policy if exists %1$s_insert on adm.%1$I;
    create policy %1$s_insert on adm.%1$I for insert to authenticated
    with check (
      school_id = (select adm.current_school_id())
      and (select iam.can(%2$L, 'create'))
      and (%4$I is null or (select adm.session_writable(%4$I)))
    )$f$, p_table, p_resource, p_owner_col, p_session_col, p_org_col);

  -- UPDATE ------------------------------------------------------------------
  execute format($f$
    drop policy if exists %1$s_update on adm.%1$I;
    create policy %1$s_update on adm.%1$I for update to authenticated
    using (
      school_id = (select adm.current_school_id())
      and deleted_at is null
      and (select iam.can(%2$L, 'edit'))
      and (%4$I is null or (select adm.session_writable(%4$I)))
    )
    with check (
      school_id = (select adm.current_school_id())
      and (select iam.can(%2$L, 'edit'))
    )$f$, p_table, p_resource, p_owner_col, p_session_col, p_org_col);

  -- DELETE: soft only. No hard delete grant to authenticated, anywhere.
  execute format('revoke delete on adm.%I from authenticated', p_table);
  execute format('grant select, insert, update on adm.%I to authenticated', p_table);
end $$;
```

**`force row level security`** matters: without it the table owner (which migrations run as) bypasses
policies, and a `security definer` function owned by that role silently sees everything.

**No `delete` grant to `authenticated`, on any table.** Deletion is `update … set deleted_at = now()`,
which the update policy governs and the audit trigger records. Hard delete exists only in retention
jobs running as `service_role`.

---

## 6.4 Policies that are not generated

Five tables need hand-written policies because their access rule is not the standard shape.

### Applications — own, assigned, and applicant

```sql
create policy applications_select on adm.applications for select to authenticated
using (
  deleted_at is null
  and (
    -- staff
    (school_id = (select adm.current_school_id())
     and (select iam.can('admission.applications','view'))
     and (
       (select iam.scope_of('admission.applications','view')) in ('all','school')
       or ((select iam.scope_of('admission.applications','view')) = 'org'
           and org_unit_id = any (select adm.scoped_org_units()))
       or ((select iam.scope_of('admission.applications','view')) in ('own','assigned')
           and owner_id = (select auth.uid()))
     ))
    -- applicant / parent: only their own application
    or exists (
      select 1 from adm.application_parties p
      where p.application_id = adm.applications.id
        and p.profile_id = (select auth.uid())
    )
  )
);
```

**The applicant branch is keyed on identity, not on a permission** (ADR-A9). An applicant holds no
`admission.*` grant at all; their access derives entirely from being a party to the application. That
is what keeps the portal from being one misconfigured role away from reading the tenant.

### Document files — scan status gates read

```sql
create policy document_files_select on adm.document_files for select to authenticated
using (
  school_id = (select adm.current_school_id())
  and scan_status <> 'infected'          -- never served, to anyone
  and exists (
    select 1 from adm.application_documents d
    where d.id = application_document_id
      and (select iam.can('admission.documents','view'))
  )
);
```

An infected file is unreachable by policy, not by application logic. There is no permission that
grants it.

### Interview scores — the anti-anchoring rule

```sql
create policy interview_scores_select on adm.interview_scores for select to authenticated
using (
  school_id = (select adm.current_school_id())
  and (
    -- your own row, always
    panelist_staff_id = (select id from public.staff where profile_id = (select auth.uid()))
    -- others' rows, only once you have submitted yours
    or exists (
      select 1 from adm.interview_scores mine
      where mine.interview_id = adm.interview_scores.interview_id
        and mine.panelist_staff_id = (select id from public.staff
                                      where profile_id = (select auth.uid()))
        and mine.submitted_at is not null and not mine.is_draft
    )
    -- coordinators see everything
    or (select iam.can('admission.assessment','approve'))
  )
);
```

**The no-anchoring rule from `ux/04-screens-process.md` S8, enforced in the database.** Hiding other
panelists' scores in the UI while the API returns them is not a rule, it is a decoration.

### Medical — read-audited and narrowly permitted

```sql
create policy medical_select on adm.application_medical for select to authenticated
using (
  school_id = (select adm.current_school_id())
  and (select iam.can('admission.applications.medical','view'))
);
```

A separate resource path from `admission.applications`, so medical data is a distinct grant that most
admission staff do not hold. Reads are logged by an `after select` audit hook at the query layer
(`01-standards.md` §1.6).

### Comments — visibility

```sql
create policy comments_select on adm.comments for select to authenticated
using (
  school_id = (select adm.current_school_id())
  and deleted_at is null
  and (
    (visibility in ('internal','shared') and (select iam.can('admission.applications','view')))
    or (visibility = 'applicant' and exists (
          select 1 from adm.application_parties p
          where p.application_id = entity_id and p.profile_id = (select auth.uid())))
  )
);
```

Default `internal`. A staff note about a family cannot reach the portal unless someone deliberately
marks it applicant-visible.

---

## 6.5 The public enquiry form

An anonymous insert policy on a tenant table is a spam vector and a tenant-enumeration vector. There
is none. Submission goes through a `security definer` function with no table grants to `anon`:

```sql
create or replace function public.submit_public_enquiry(
  p_school_code text, p_payload jsonb, p_captcha_token text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_school uuid; v_count integer; v_lead uuid;
begin
  select id into v_school from public.schools
   where upper(code) = upper(btrim(p_school_code)) and is_active;
  if not found then
    -- Deliberately identical to the rate-limit response: no tenant enumeration.
    return jsonb_build_object('ok', false, 'message', 'Unable to submit right now.');
  end if;

  if not public.verify_captcha(p_captcha_token) then
    return jsonb_build_object('ok', false, 'message', 'Verification failed.');
  end if;

  -- 5 per IP per hour, 20 per school per hour.
  select count(*) into v_count from adm.public_submissions
   where ip_hash = public.request_ip_hash() and created_at > now() - interval '1 hour';
  if v_count >= 5 then
    return jsonb_build_object('ok', false, 'message', 'Unable to submit right now.');
  end if;

  -- validate, dedupe, insert the lead …
  return jsonb_build_object('ok', true, 'reference', (select lead_no from adm.leads where id = v_lead));
end $$;

revoke all on function public.submit_public_enquiry(text, jsonb, text) from public;
grant execute on function public.submit_public_enquiry(text, jsonb, text) to anon;
```

**A wrong school code and a rate-limit hit return the same message.** Distinguishing them lets an
attacker enumerate which school codes exist.

**The function returns only a reference**, never a row. Nothing about the tenant leaks back.

---

## 6.6 The permission map

Thirteen verbs against fourteen admission resources. Resource paths are nodes in the IAM tree
(`iam.resources`), so grants inherit down the subtree.

| Resource | view | create | edit | delete | approve | reject | export | import | print | share | configure | invoke | restore |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| `admission` | ✓ | | | | | | | | | | | | |
| `admission.dashboard` | ✓ | | | | | | ✓ | | | | ✓ | | |
| `admission.leads` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | | | | ✓ |
| `admission.applications` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | ✓ | | | | ✓ |
| `admission.applications.medical` | ✓ | | ✓ | | | | ✓ | | | | | | |
| `admission.applications.amend` | ✓ | ✓ | | | ✓ | ✓ | | | | | | | |
| `admission.engagement` | ✓ | ✓ | ✓ | ✓ | | | ✓ | | | | | | |
| `admission.documents` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | | ✓ | | |
| `admission.assessment` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ | | ✓ | ✓ | |
| `admission.seats` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | | ✓ | | ✓ | ✓ | |
| `admission.decisions` | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ | | ✓ | | | | ✓ |
| `admission.fees` | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | | ✓ | | ✓ | | ✓ |
| `admission.onboarding` | ✓ | ✓ | ✓ | | ✓ | | ✓ | | ✓ | | | ✓ | ✓ |
| `admission.reports` | ✓ | | | | | | ✓ | | ✓ | ✓ | ✓ | ✓ | |
| `admission.settings` | ✓ | ✓ | ✓ | ✓ | | | ✓ | ✓ | | | ✓ | | |
| `admission.audit` | ✓ | | | | | | ✓ | | | | | | |

### Verb semantics, so they are not reinvented per module

| Verb | Means | Explicitly does **not** mean |
|---|---|---|
| `view` | Open and read | See sensitive sub-resources |
| `create` | Add a record | Approve it |
| `edit` | Change an existing record | Change stage, or approve |
| `delete` | Soft delete | Hard delete — which nobody has |
| `approve` | Sign off. Also: verify a document, allocate a seat | Never implied by `edit` |
| `reject` | Refuse. Paired with `approve` | |
| `export` | Take data out as a file | View — an exporter must also hold view |
| `import` | Bring data in | Overwrite existing records |
| `print` | Generate a printable document | Export the underlying data |
| `share` | Give one person access to one record | Change permissions |
| `configure` | Change how the feature behaves | Use it |
| `invoke` | Run a job or a report | Change its definition |
| `restore` | Undelete | Delete |

**`approve` is never implied by `edit`.** A clerk who may correct an enquiry is not thereby allowed to
sign off an admission. This is the existing model's rule (migration 0014) and it carries forward.

### Default role grants

| Role | Grants |
|---|---|
| Counsellor | `leads` CRUD **scope own** · `applications` view+edit own · `engagement` CRUD · `documents` view |
| Front desk | `leads` create+view · `applications` create+view · `engagement` create · `fees` create |
| Verifier | `documents` view+edit+approve+reject **scope all** · `applications` view |
| Exam coordinator | `assessment` full + configure + invoke · `applications` view |
| Interview panelist | `assessment` view+edit **scope assigned** |
| Accounts | `fees` full · `decisions` view · `applications` view |
| Registrar | `onboarding` full · `applications` view+edit · `seats` view |
| Admission head | Everything except `settings:configure` and `applications.medical` |
| Principal | Everything including `decisions:approve` and `applications.medical` |
| Applicant / parent | **No grants.** Access is identity-derived (§6.4) |

**The admission head does not hold medical by default.** It is a separate resource so that access to a
child's allergies and conditions is a deliberate grant, not a side effect of running admissions.

---

## 6.7 Storage policies

Buckets are private. Access is through signed URLs issued by a server function that re-checks
permission (`07-realtime-storage-queues.md` §7.4). The bucket policies are a second line:

```sql
create policy adm_docs_read on storage.objects for select to authenticated
using (
  bucket_id = 'admission-documents'
  and (storage.foldername(name))[1] = (select adm.current_school_id())::text
  and (select iam.can('admission.documents','view'))
);

create policy adm_docs_write on storage.objects for insert to authenticated
with check (
  bucket_id = 'admission-documents'
  and (storage.foldername(name))[1] = (select adm.current_school_id())::text
  and (select iam.can('admission.documents','edit'))
);
```

**The first path segment is the tenant id**, so a path traversal cannot cross tenants even if the
application layer is wrong.

---

## 6.8 Testing RLS

Policies are asserted, not assumed. `scripts/ci/rls-check.mjs` extends the existing G6 guard:

| Assertion | Method |
|---|---|
| Every `adm.*` table has RLS enabled **and forced** | `pg_class.relrowsecurity` + `relforcerowsecurity` |
| Every table has ≥ 1 policy per operation it grants | `pg_policies` |
| No table grants `delete` to `authenticated` | `information_schema.role_table_grants` |
| Cross-tenant read returns 0 rows | Sign in as tenant A, query tenant B's ids, expect empty |
| Scope `own` returns only own rows | Seeded fixture with two counsellors |
| Applicant sees exactly one application | Portal fixture |
| Panelist cannot read peer scores before submitting | Two-panelist fixture |
| Archived session rejects writes | Insert against a closed year, expect failure |
| Infected file is unreadable | Fixture with `scan_status = 'infected'` |
| Every `security definer` function sets `search_path = ''` | `pg_proc.proconfig` |

The last one has caught real vulnerabilities in this codebase's history and costs one query to check.

-- =============================================================================
-- 0107 — An admission enquiry could not be moved between stages. At all.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- `admission_enquiry_history` has had exactly one policy since 0005 created
-- it: a SELECT. There is no INSERT policy, and none was ever intended —
-- history is written by triggers, and the trigger that writes it,
-- `log_enquiry_history`, is SECURITY DEFINER precisely so it can.
--
-- `log_enquiry_stage_change` does the same job — it appends the row that says
-- a record moved forward, or moved back and why — and it is NOT security
-- definer. So it runs as the signed-in user, whose only right on that table is
-- to read it, and the insert is refused:
--
--   new row violates row-level security policy for table
--   "admission_enquiry_history"
--
-- The refusal aborts the statement that fired it. That statement is the UPDATE
-- setting the new stage. So the stage change does not happen — not for an
-- admin, not for anybody, because nobody using this application is the table
-- owner. `setEnquiryStage` has never been able to move a record from Enquiry
-- to Application, and `confirm_admission` cannot be reached, because reaching
-- it requires a record standing at the confirmation stage.
--
-- ── How it hid ─────────────────────────────────────────────────────────────
-- The demo data is seeded straight into the stages it wants, as the owner, so
-- every screen looks right. G1 asks for pages and reads what comes back; this
-- is a mutation, and no guard performs one. The two loggers sit in different
-- migrations, so nothing ever showed them side by side with one attribute set
-- and the other not.
--
-- Found while proving 0102's document carry-forward end to end: the probe
-- created an enquiry, tried to walk it to confirmation the way a clerk does,
-- and could not.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Give the function the two attributes its sibling has. Not an INSERT policy:
-- adding one would let any authenticated user write directly into the audit
-- trail, which is the opposite of what an audit trail is for. The trigger is
-- the only thing that should write there, and SECURITY DEFINER is how the
-- other one already says so.
--
-- Body otherwise unchanged, except the arrow. It is stored as the mojibake
-- 'â' — a UTF-8 em dash that went through a Latin-1 round trip somewhere
-- between an editor and the database — and it is printed to the user on every
-- reverted stage. Rewriting the function is the moment to spell it correctly.
-- =============================================================================

create or replace function public.log_enquiry_stage_change()
returns trigger language plpgsql
security definer set search_path = public as $$
declare
  stages constant text[] := public.admission_stages();
  v_back boolean;
begin
  if new.status is distinct from old.status then
    v_back := array_position(stages, new.status) < array_position(stages, old.status);

    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (
      new.school_id, new.id,
      case when v_back then 'stage_reverted' else 'stage_changed' end,
      case
        when v_back then
          'Moved back from ' || old.status || ' to ' || new.status ||
          ' — ' || coalesce(new.stage_change_reason, 'no reason given')
        else 'Moved from ' || old.status || ' to ' || new.status
      end,
      auth.uid());
  end if;
  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* Prove it                                                                    */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from pg_proc
     where proname = 'log_enquiry_stage_change'
       and prosecdef)
  then
    raise exception 'log_enquiry_stage_change is still not SECURITY DEFINER';
  end if;

  -- Both loggers write the same table and must both be able to.
  if exists (
    select 1 from pg_proc p
     join pg_trigger t on t.tgfoid = p.oid
     join pg_class  c on c.oid = t.tgrelid
    where c.relname = 'admission_enquiries'
      and not t.tgisinternal
      and p.proname like 'log_enquiry%'
      and not p.prosecdef)
  then
    raise exception 'an enquiry history logger is still running as the caller';
  end if;

  -- And the audit trail must still be trigger-only.
  if exists (
    select 1 from pg_policies
     where tablename = 'admission_enquiry_history'
       and cmd = 'INSERT')
  then
    raise exception 'admission_enquiry_history gained an INSERT policy — history must stay trigger-only';
  end if;
end $$;

notify pgrst, 'reload schema';

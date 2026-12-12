-- =============================================================================
-- 0144 — COMMUNICATION: WhatsApp becomes a channel that can actually carry.
--
-- ── The trap this closes ──────────────────────────────────────────────────
-- `school_integrations` has stored WhatsApp credentials since the integrations
-- screen was built: provider, phone number id, WABA id, access token. There is
-- a tab for it, a status dot, and a save button. NOTHING HAS EVER READ THEM.
-- A school could fill that screen in, see it go green, and no message would
-- ever travel that way — the same shape of silent failure as 0115, where four
-- channels were offered and one transport existed.
--
-- The adapter is `lib/messaging/whatsapp.ts`. What the database has to change
-- is the two check constraints that would otherwise refuse to record it.
--
-- ── Why the constraints are rebuilt rather than dropped ───────────────────
-- Same guard as 0115: a channel that already has rows must never be removed
-- from the list, because the log is the evidence of what was sent. The do-block
-- below fails loudly if this migration would drop one.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A campaign may name it                                                  */
/* -------------------------------------------------------------------------- */

alter table public.communications drop constraint if exists communications_channel_check;

alter table public.communications
  add constraint communications_channel_check
  check (channel in ('push', 'sms', 'email', 'notice', 'whatsapp'));

/* -------------------------------------------------------------------------- */
/* 2. The log may record it                                                   */
/* -------------------------------------------------------------------------- */

alter table public.message_log drop constraint if exists message_log_channel_check;

alter table public.message_log
  add constraint message_log_channel_check
  check (channel in ('sms', 'email', 'push', 'whatsapp'));

do $$
declare
  v_def text;
  v_channel text;
begin
  select pg_get_constraintdef(oid) into v_def
    from pg_constraint where conname = 'message_log_channel_check';

  -- Never remove a channel that already has rows: the log is the evidence.
  foreach v_channel in array array['sms', 'email', 'push'] loop
    if v_def not like '%''' || v_channel || '''%' then
      raise exception '0144: channel % was dropped from the log constraint', v_channel;
    end if;
  end loop;

  select pg_get_constraintdef(oid) into v_def
    from pg_constraint where conname = 'communications_channel_check';

  foreach v_channel in array array['push', 'sms', 'email', 'notice'] loop
    if v_def not like '%''' || v_channel || '''%' then
      raise exception '0144: channel % was dropped from the campaign constraint', v_channel;
    end if;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Verification — by round trip                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_comm   uuid;
  v_log    uuid;
begin
  select s.id into v_school from public.schools s limit 1;

  if v_school is null then
    raise notice '0144: no school to verify against; structure only';
    return;
  end if;

  -- A WhatsApp campaign can be stored, and its outcome recorded against it.
  insert into public.communications
    (school_id, title, body, channel, audience, mode, channels)
  values (v_school, '0144 verification', 'body', 'whatsapp', 'all', 'normal',
          array['whatsapp'])
  returning id into v_comm;

  insert into public.message_log
    (school_id, channel, purpose, recipient, status, entity_type, entity_id)
  values (v_school, 'whatsapp', 'communication.send', '919632123456', 'sent',
          'communications', v_comm)
  returning id into v_log;

  if not exists (
    select 1 from public.message_log
     where id = v_log and channel = 'whatsapp'
  ) then
    raise exception '0144: a WhatsApp outcome could not be recorded';
  end if;

  -- And nonsense is still refused, on both tables.
  begin
    update public.communications set channel = 'telepathy' where id = v_comm;
    raise exception '0144: an unknown campaign channel was accepted';
  exception when check_violation then null;
  end;

  begin
    update public.message_log set channel = 'carrier_pigeon' where id = v_log;
    raise exception '0144: an unknown log channel was accepted';
  exception when check_violation then null;
  end;

  delete from public.message_log where id = v_log;
  delete from public.communications where id = v_comm;

  raise notice '0144: verified — whatsapp stores and logs, nonsense still refused';
end $$;

notify pgrst, 'reload schema';

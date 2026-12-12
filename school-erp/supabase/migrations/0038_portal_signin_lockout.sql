-- =============================================================================
-- 0038 — The lockout that never locked
--
-- 0037's `portal_sign_in` counts failed attempts and locks a credential after
-- five. It does not, and could not. The counting update is followed immediately
-- by `raise exception`, and a raise rolls back its own transaction — taking the
-- increment with it. `failed_attempts` was still zero after a thousand guesses.
--
-- The galling part is that this exact trap is documented, by me, in 0036:
--
--     "Rejections are deliberately NOT recorded: the function raises, and a
--      raise rolls its own transaction back, so a row written just before it
--      would vanish anyway. Pretending otherwise would leave a table that looks
--      like an audit trail and is missing exactly the entries somebody would go
--      looking for."
--
-- 0037 then wrote a lockout that looks like a lockout and is missing exactly the
-- attempts somebody would be locked out for. A brute-force guard that silently
-- does nothing is worse than none, because the code says the risk is handled.
--
-- Nothing in a DO block would have found this — the owner can raise and roll
-- back like anybody else. It took signing in wrongly five times as an anonymous
-- caller and then signing in correctly, which succeeded.
--
-- ── The fix ──────────────────────────────────────────────────────────────────
-- Sign-in stops raising and starts RETURNING a result. A refusal is now an
-- ordinary return value, so the transaction commits and the counter with it.
-- The web tier turns `ok: false` into the error the parent sees, exactly as it
-- does for every other action in this system.
--
-- Refusals stay indistinguishable from each other: wrong passcode, unknown
-- reference and locked credential all produce the same sentence, so this is
-- still not a way to discover which references exist.
-- =============================================================================

create or replace function public.portal_sign_in(
  p_school_id uuid,
  p_login_id  text,
  p_secret    text,
  p_ip_hash   text default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  -- One sentence for every way of failing to sign in. Deliberately.
  c_refused constant text :=
    'That reference and passcode do not match. Check both, or ask the school office.';
  v_cred  record;
  v_token text;
  v_ok    boolean := false;
begin
  if not exists (select 1 from public.portal_config(p_school_id)) then
    return jsonb_build_object(
      'ok', false,
      'message', 'This admission form is not available at the moment.'
    );
  end if;

  select * into v_cred
    from public.admission_portal_credentials c
   where c.school_id = p_school_id
     and upper(btrim(c.login_id)) = upper(btrim(coalesce(p_login_id, '')))
     and c.revoked_at is null;

  if v_cred.id is not null
     and (v_cred.locked_until is null or v_cred.locked_until < now())
     and v_cred.secret_hash = crypt(coalesce(p_secret, ''), v_cred.secret_hash) then
    v_ok := true;
  end if;

  if not v_ok then
    -- This update now survives, because what follows is a return and not a
    -- raise. That single difference is the whole migration.
    if v_cred.id is not null then
      update public.admission_portal_credentials
         set failed_attempts = failed_attempts + 1,
             locked_until = case
               when failed_attempts + 1 >= 5 then now() + interval '15 minutes'
               else locked_until
             end
       where id = v_cred.id;
    end if;

    return jsonb_build_object('ok', false, 'message', c_refused);
  end if;

  update public.admission_portal_credentials
     set failed_attempts = 0, locked_until = null, last_used_at = now()
   where id = v_cred.id;

  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.admission_portal_sessions
    (school_id, enquiry_id, token_hash, expires_at, ip_hash)
  values
    (p_school_id, v_cred.enquiry_id,
     encode(digest(v_token, 'sha256'), 'hex'),
     now() + interval '12 hours', p_ip_hash);

  return jsonb_build_object('ok', true, 'token', v_token);
end $$;

comment on function public.portal_sign_in(uuid, text, text, text) is
  'Exchanges a reference and passcode for a session token. RETURNS its refusals '
  'rather than raising them, so the failed-attempt counter survives — see 0038. '
  'Wrong passcode, unknown reference and locked credential are one sentence.';

grant execute on function public.portal_sign_in(uuid, text, text, text) to anon, authenticated;

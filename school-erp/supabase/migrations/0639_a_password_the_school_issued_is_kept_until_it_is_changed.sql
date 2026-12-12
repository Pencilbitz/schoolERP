-- =============================================================================
-- 0639 — A PASSWORD THE SCHOOL ISSUED IS KEPT UNTIL ITS OWNER CHANGES IT.
--
-- Until now a password created on Settings → User accounts existed in readable
-- form for exactly one moment: the results panel of the run that created it.
-- The office asked for it to stay visible, because "what was the password you
-- gave my wife?" is the most common call it takes after a parents' evening and
-- the only answer was to reset it again.
--
-- So the password the SCHOOL chose is kept here, sealed (AES-256-GCM, done in
-- the app with a key derived from a server secret; this table never sees the
-- plain text), and an administrator can reveal it on the accounts screen.
--
-- ── What is never kept ─────────────────────────────────────────────────────
-- A password the PERSON chose. The trigger below deletes the row the moment the
-- auth server's hash changes, so once somebody sets their own password —
-- through /activate with an OTP, the profile page, the forgotten-password flow
-- or the phone app — the school can no longer read it, and the screen says
-- "Changed by the user" instead. An administrator reset that follows writes a
-- fresh row AFTER updating the hash, so the trigger clears the old one and the
-- new one lands behind it.
--
-- ── Who can read it ────────────────────────────────────────────────────────
-- Nobody through PostgREST. RLS is on and there are no policies, so only the
-- service role reaches it, and the app does that only after checking the
-- caller is an administrator of `school_id`.
--
-- ── must_change ────────────────────────────────────────────────────────────
-- "Change this password at the next sign-in". Read at sign-in; cleared by the
-- same trigger, because changing the password is what satisfies it.
-- =============================================================================

create table if not exists public.issued_passwords (
  profile_id  uuid primary key references auth.users (id) on delete cascade,
  school_id   uuid not null references public.schools (id) on delete cascade,
  -- `v1.<iv>.<ciphertext+tag>`; null when nobody at the school knows it (an OTP
  -- was sent and the person is choosing their own).
  sealed      text,
  source      text not null default 'created'
              check (source in ('created', 'reset', 'admin_set', 'otp')),
  must_change boolean not null default false,
  issued_by   uuid references auth.users (id) on delete set null,
  issued_at   timestamptz not null default now()
);

comment on table public.issued_passwords is
  'The password the school last issued to a login, sealed by the app. Deleted when the hash changes (0639).';

create index if not exists idx_issued_passwords_school on public.issued_passwords (school_id);

alter table public.issued_passwords enable row level security;
-- No policies on purpose: service role only.
revoke all on public.issued_passwords from anon, authenticated;

create or replace function public.forget_issued_password()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.issued_passwords where profile_id = new.id;
  return new;
end;
$$;

revoke all on function public.forget_issued_password() from public, anon, authenticated;

drop trigger if exists on_auth_password_changed on auth.users;
create trigger on_auth_password_changed
  after update of encrypted_password on auth.users
  for each row
  when (old.encrypted_password is distinct from new.encrypted_password)
  execute function public.forget_issued_password();

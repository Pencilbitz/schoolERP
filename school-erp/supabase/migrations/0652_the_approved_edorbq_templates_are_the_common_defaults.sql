-- =============================================================================
-- 0652 — THE FOUR TEMPLATES APPROVED ON EDORBQ BECOME THE COMMON DEFAULTS.
--
-- 0638 made `platform_sms_templates` and left it empty for the operator to fill
-- in. On 2026-12-02 DLT approved four bodies on the company header EDORBQ. This
-- migration loads them, so every school that sends on the company header gets
-- them from the start, a school created later included, and nobody has to type
-- them into the console.
--
-- ── The bodies are copied character for character ──────────────────────────
-- Spring Edge checks the body against the registration and answers "Invalid
-- Template Match" when they differ. Spacing, punctuation and case all count:
-- "Powered by Eduorbiq Tech" and "Powered by Schoolradar - Eduorbiq tech" are
-- written here exactly as they were registered. Do not tidy them.
--
-- ── The two OTP bodies are loaded switched OFF ──────────────────────────────
-- Sign-in and reset codes are sent by the login flow
-- (`features/auth/otp-template.ts`), never typed in the composer. If they were
-- active, any school could send a made-up "OTP" to any parent. They are stored
-- here so the console shows every approved id in one place. Their ids also go
-- under `platform_integrations.config.dlt_templates`, where the login flow
-- reads them (keys `staff_login_otp` and `parent_login_otp`, as defined in
-- otp-template.ts).
--
-- ── Re-runnable ─────────────────────────────────────────────────────────────
-- Upsert on `name` (unique since 0638). A second run puts the approved wording
-- and id back. It does not change `is_active` or `sort_order` on a row that
-- already exists, so an operator who switched one off keeps it off.
-- =============================================================================

insert into public.platform_sms_templates
  (name, title, body, category, audience, dlt_template_id, note, is_active, sort_order)
values
  (
    'School closure notice',
    'School closure notice',
    'Dear Parent, This is to inform you that {#var#} will be a {#var#} due to {#var#}. For more details, please contact the school office. - Sent From {#var#} Powered by Eduorbiq Tech',
    'general',
    'parents',
    '1077055070030548057',
    'Approved on EDORBQ 2026-12-02. Blanks: date, holiday or closure, reason, school name.',
    true,
    10
  ),
  (
    'School closure notice (contact person)',
    'School closure notice',
    'Dear Parent, This is to inform you that {#var#} will be a {#var#} due to {#var#}. For more details, please contact {#var#}. Powered by Schoolradar - Eduorbiq tech',
    'general',
    'parents',
    '1077443840030561263',
    'Approved on EDORBQ 2026-12-02. Blanks: date, holiday or closure, reason, who to contact.',
    true,
    20
  ),
  (
    'Staff portal login OTP',
    'Staff portal login OTP',
    'Dear {#var#} Your OTP to log in to SchoolRadar Staff Portal is {#var#}. Do not share it with anyone. This OTP is valid for 60 minutes. Sent From {#var#} Powered By Eduorbiq Tech',
    'general',
    'staff',
    '1077130330023642972',
    'Approved on EDORBQ 2026-12-02. Sent automatically by the login flow, so it stays off in the composer.',
    false,
    900
  ),
  (
    'Parent portal login OTP',
    'Parent portal login OTP',
    'Dear {#var#} Your OTP to log in to SchoolRadar Parent Portal is {#var#}. Do not share it with anyone. This OTP is valid for 60 minutes. Sent From {#var#} Powered By Eduorbiq Tech',
    'general',
    'parents',
    '1077173810027887118',
    'Approved on EDORBQ 2026-12-02. Sent automatically by the login flow, so it stays off in the composer.',
    false,
    910
  )
on conflict (name) do update
  set title           = excluded.title,
      body            = excluded.body,
      category        = excluded.category,
      audience        = excluded.audience,
      dlt_template_id = excluded.dlt_template_id,
      note            = excluded.note;

/* -------------------------------------------------------------------------- */
/* The OTP ids where the login flow reads them                                */
/*                                                                            */
/* Merged into the existing bag, so any other keys stay as they are. If the   */
/* shared SMS account has not been set up yet there is no row and nothing     */
/* changes.                                                                   */
/* -------------------------------------------------------------------------- */

update public.platform_integrations
   set config = jsonb_set(
         coalesce(config, '{}'::jsonb),
         '{dlt_templates}',
         coalesce(config -> 'dlt_templates', '{}'::jsonb)
           || jsonb_build_object(
                'staff_login_otp',  '1077130330023642972',
                'parent_login_otp', '1077173810027887118'
              )
       )
 where kind = 'sms';

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_count int;
begin
  select count(*) into v_count
    from public.platform_sms_templates
   where dlt_template_id in (
     '1077055070030548057', '1077443840030561263',
     '1077130330023642972', '1077173810027887118'
   );

  if v_count <> 4 then
    raise exception '0652: expected the 4 EDORBQ templates, found %', v_count;
  end if;

  raise notice '0652: verified. 4 EDORBQ templates loaded (2 notices on, 2 OTP off)';
end $$;

notify pgrst, 'reload schema';

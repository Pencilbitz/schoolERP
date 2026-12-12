-- The SchoolRadar Razorpay partner key, held once for the whole platform.
--
-- A school's merchant account can now be reached two ways:
--
--   own      the school's own Key ID / Key Secret, stored on its
--            `payment_gateways` row (everything before this migration)
--   partner  the platform's partner key, with the school's Razorpay account id
--            (`acc_…`) in `payment_gateways.config.account_id`. Every API call
--            names that account in `X-Razorpay-Account`, so the order, the
--            payment and the settlement all belong to the school. The partner
--            key only authorises SchoolRadar to act for it.
--
-- The choice is per account (`payment_gateways.config.connection`), so one
-- school can run both, and moving a school is a change to one row. No column
-- is added there: `config` is already the open bag the gateway resolver reads.
--
-- The partner key itself is a platform credential, so it lives beside the
-- shared SMS / WhatsApp / mail accounts in `platform_integrations`, under the
-- same rule: `secrets` never reaches a browser.

alter table public.platform_integrations
  drop constraint if exists platform_integrations_kind_known;

alter table public.platform_integrations
  add constraint platform_integrations_kind_known
    check (kind in ('sms', 'whatsapp', 'smtp', 'payment_partner'));

-- Off until somebody enters the key. An enabled row with no key would make
-- every partner-connected account fail at the counter instead of saying why.
insert into public.platform_integrations (kind, provider, is_enabled, config, secrets)
values ('payment_partner', 'razorpay', false, '{}'::jsonb, '{}'::jsonb)
on conflict (kind) do nothing;

do $$
begin
  if not exists (
    select 1 from public.platform_integrations where kind = 'payment_partner'
  ) then
    raise exception '0721: payment_partner row is missing';
  end if;
end
$$;

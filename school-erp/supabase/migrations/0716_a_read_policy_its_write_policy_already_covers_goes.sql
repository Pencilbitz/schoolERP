-- Supabase's advisor flagged multiple permissive policies (lint 0006). On six
-- tables the SELECT policy is an exact copy of the FOR ALL policy beside it:
-- same roles, same condition. FOR ALL already covers SELECT, so the copy adds
-- nothing and each read evaluated the same condition twice. Dropping it
-- changes no answer.
--
-- The other flagged pairs are not copies: a FOR ALL write policy grants read
-- access a SELECT policy does not (leaves:update does not imply leaves:view),
-- so merging them would mean pasting each write condition into its read policy
-- for an OR that Postgres already forms. Those stay as they are.

set local lock_timeout = '5s';

drop policy if exists "Enable read for users in same org" on public.inventory_adjustment_items;
drop policy if exists "Enable read for users in same org" on public.inventory_adjustments;
drop policy if exists payment_gateways_select on public.payment_gateways;
drop policy if exists payment_linked_accounts_select on public.payment_linked_accounts;
drop policy if exists platform_integrations_select on public.platform_integrations;
drop policy if exists school_integrations_select on public.school_integrations;

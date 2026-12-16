-- 0723 — platform invoices name VisionBitz as the seller.
--
-- The company behind the product is VisionBitz since 2026-12-16; it was
-- EduOrbiq. `billing_settings.seller_legal_name` is the name at the top of
-- every invoice the platform raises to a school. Its default now says
-- VisionBitz, and so does the singleton row if it still holds the old
-- default. A name somebody typed in the console is kept.
--
-- Invoices are drawn from these settings each time they are opened, so an
-- invoice issued earlier shows the new name when it is downloaded again.
--
-- Not touched here:
--   * the seller's GSTIN and PAN — a tax invoice's legal name must be the one
--     they are registered to, so they are set with it in Master → Settings;
--   * the UPI id and payee name — where schools send money, entered there too;
--   * the SMS wording registered on the DLT portal (0652), which a carrier
--     refuses unless it matches word for word.

begin;

alter table public.billing_settings
  alter column seller_legal_name set default 'VisionBitz';

update public.billing_settings
   set seller_legal_name = 'VisionBitz'
 where seller_legal_name = 'EduOrbiq Technologies';

commit;

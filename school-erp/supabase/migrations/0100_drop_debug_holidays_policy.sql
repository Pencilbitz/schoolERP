-- 0100 — drop 0098's diagnostic function, its job done.
drop function if exists public.__debug_holidays_policy();

notify pgrst, 'reload schema';

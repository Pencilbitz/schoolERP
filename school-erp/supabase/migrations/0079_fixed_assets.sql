-- =============================================================================
-- 0079 — INVENTORY MODULE: Fixed Assets & Physical Verification.
--
-- An asset master (location, category, the asset itself) plus a verification
-- log: each physical check is one row recording what was expected against
-- what was actually observed, and a discrepancy is a separate row per field
-- that did not match — never inferred client-side, always computed inside
-- inventory_create_asset_verification so the record can be trusted.
--
-- Tenancy follows every other table in this module: school_id, not a
-- standalone organization_id (this codebase has no organizations table), and
-- apply_tenant_rls rather than a hand-written policy that (as first written)
-- checked only "is this a signed-in user" and granted every school's users
-- full access to every other school's assets.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. asset_locations / asset_categories — simple masters.
-- ---------------------------------------------------------------------------
create table if not exists public.asset_locations (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  description  text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, name)
);

create index if not exists idx_asset_locations_school on public.asset_locations(school_id);

drop trigger if exists trg_asset_locations_touch on public.asset_locations;
create trigger trg_asset_locations_touch before update on public.asset_locations
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('asset_locations', 'inventory');

create table if not exists public.asset_categories (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  description  text,
  status       text not null default 'active' check (status in ('active', 'inactive')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, name)
);

create index if not exists idx_asset_categories_school on public.asset_categories(school_id);

drop trigger if exists trg_asset_categories_touch on public.asset_categories;
create trigger trg_asset_categories_touch before update on public.asset_categories
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('asset_categories', 'inventory');

-- ---------------------------------------------------------------------------
-- 2. fixed_assets — the asset register.
-- ---------------------------------------------------------------------------
create table if not exists public.fixed_assets (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  asset_code           text not null,
  asset_name           text not null,
  category_id          uuid references public.asset_categories(id) on delete set null,
  serial_number        text,
  asset_tag            text,
  purchase_date        date,
  purchase_cost        numeric(14,2),
  current_book_value   numeric(14,2),
  location_id          uuid references public.asset_locations(id) on delete set null,
  custodian_id         uuid references public.profiles(id) on delete set null,
  condition            text check (condition is null or condition in ('new', 'good', 'fair', 'poor', 'damaged')),
  status               text not null default 'active'
                         check (status in ('active', 'under_repair', 'disposed', 'lost')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (school_id, asset_code),
  unique (school_id, asset_tag)
);

comment on table public.fixed_assets is
  'The asset register. condition/status reflect the asset''s last known state — updated by inventory_create_asset_verification, not edited freely once a verification exists.';

create index if not exists idx_fixed_assets_school on public.fixed_assets(school_id);
create index if not exists idx_fixed_assets_asset_code on public.fixed_assets(asset_code);
create index if not exists idx_fixed_assets_asset_tag on public.fixed_assets(asset_tag);
create index if not exists idx_fixed_assets_serial_number on public.fixed_assets(serial_number);
create index if not exists idx_fixed_assets_category on public.fixed_assets(category_id);
create index if not exists idx_fixed_assets_location on public.fixed_assets(location_id);

drop trigger if exists trg_fixed_assets_touch on public.fixed_assets;
create trigger trg_fixed_assets_touch before update on public.fixed_assets
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('fixed_assets', 'inventory');

-- ---------------------------------------------------------------------------
-- 3. asset_verifications — one row per physical check of one asset.
-- ---------------------------------------------------------------------------
create table if not exists public.asset_verifications (
  id                      uuid primary key default gen_random_uuid(),
  school_id               uuid not null references public.schools(id) on delete cascade,
  fixed_asset_id          uuid not null references public.fixed_assets(id) on delete cascade,
  verification_date       timestamptz not null default now(),
  verification_type       text not null check (verification_type in ('full', 'spot', 'annual', 'audit')),
  status                  text not null check (status in ('pending', 'verified', 'discrepancy', 'not_found', 'damaged')),
  expected_location_id    uuid references public.asset_locations(id) on delete set null,
  observed_location_id    uuid references public.asset_locations(id) on delete set null,
  expected_custodian_id   uuid references public.profiles(id) on delete set null,
  observed_custodian_id   uuid references public.profiles(id) on delete set null,
  expected_serial_number  text,
  observed_serial_number  text,
  expected_asset_tag      text,
  observed_asset_tag      text,
  expected_condition      text,
  observed_condition      text,
  notes                   text,
  verified_by             uuid references public.profiles(id) on delete set null,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

comment on table public.asset_verifications is
  'One physical check of one asset. expected_* is a snapshot of the asset master at the moment of verification; observed_* is what the verifier actually found. Written only by inventory_create_asset_verification.';

create index if not exists idx_asset_verifications_school on public.asset_verifications(school_id);
create index if not exists idx_asset_verifications_asset on public.asset_verifications(fixed_asset_id);
create index if not exists idx_asset_verifications_status on public.asset_verifications(status);
create index if not exists idx_asset_verifications_date on public.asset_verifications(verification_date);

drop trigger if exists trg_asset_verifications_touch on public.asset_verifications;
create trigger trg_asset_verifications_touch before update on public.asset_verifications
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('asset_verifications', 'inventory');

-- ---------------------------------------------------------------------------
-- 4. asset_verification_discrepancies — one row per field that did not match.
-- ---------------------------------------------------------------------------
create table if not exists public.asset_verification_discrepancies (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  verification_id   uuid not null references public.asset_verifications(id) on delete cascade,
  discrepancy_type  text not null
                      check (discrepancy_type in ('location', 'custodian', 'serial_number', 'asset_tag', 'condition')),
  expected_value    text,
  observed_value    text,
  description       text,
  status            text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by       uuid references public.profiles(id) on delete set null,
  resolved_at       timestamptz,
  resolution_notes  text,
  created_at        timestamptz not null default now()
);

comment on table public.asset_verification_discrepancies is
  'One mismatched field from one verification. Written only by inventory_create_asset_verification, one row per field that differed.';

create index if not exists idx_asset_verification_discrepancies_school on public.asset_verification_discrepancies(school_id);
create index if not exists idx_asset_verification_discrepancies_verification on public.asset_verification_discrepancies(verification_id);
create index if not exists idx_asset_verification_discrepancies_status on public.asset_verification_discrepancies(status);

select public.apply_tenant_rls('asset_verification_discrepancies', 'inventory');

-- ---------------------------------------------------------------------------
-- 5. vw_fixed_asset_status — each asset with its most recent verification.
--    Inherits RLS from the tables it reads (same convention as 0074's
--    inventory_current_stock), so it needs no policy of its own.
-- ---------------------------------------------------------------------------
create or replace view public.vw_fixed_asset_status as
select
  fa.id as fixed_asset_id,
  fa.school_id,
  fa.asset_code,
  fa.asset_name,
  fa.category_id,
  fa.location_id,
  fa.custodian_id,
  fa.serial_number,
  fa.asset_tag,
  fa.status as asset_status,
  fa.condition,
  latest.id as last_verification_id,
  latest.verification_date as last_verification_date,
  latest.status as last_verification_status
from public.fixed_assets fa
left join lateral (
  select av.id, av.verification_date, av.status
    from public.asset_verifications av
   where av.fixed_asset_id = fa.id
   order by av.verification_date desc
   limit 1
) latest on true;

comment on view public.vw_fixed_asset_status is
  'Every fixed asset with its most recent verification, if any. last_verification_status is null for an asset never verified.';

grant select on public.vw_fixed_asset_status to authenticated;

-- ---------------------------------------------------------------------------
-- 6. inventory_create_asset_verification — the RPC does the comparison.
--
-- Reads the asset's current master values server-side and compares them
-- against what the verifier observed — never trusts a client-computed
-- "these differ" flag. One verification row, plus one discrepancy row per
-- field that did not match, inserted together.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_create_asset_verification(
  p_fixed_asset_id         uuid,
  p_verification_type      text,
  p_observed_location_id   uuid,
  p_observed_custodian_id  uuid,
  p_observed_serial_number text,
  p_observed_asset_tag     text,
  p_observed_condition     text,
  p_notes                  text
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_asset public.fixed_assets%rowtype;
  v_verification_id uuid;
  v_has_discrepancy boolean := false;
begin
  select * into v_asset from public.fixed_assets where id = p_fixed_asset_id;
  if v_asset.id is null then
    raise exception 'Asset not found';
  end if;

  if p_observed_location_id is distinct from v_asset.location_id
     or p_observed_custodian_id is distinct from v_asset.custodian_id
     or coalesce(p_observed_serial_number, '') is distinct from coalesce(v_asset.serial_number, '')
     or coalesce(p_observed_asset_tag, '') is distinct from coalesce(v_asset.asset_tag, '')
     or coalesce(p_observed_condition, '') is distinct from coalesce(v_asset.condition, '') then
    v_has_discrepancy := true;
  end if;

  insert into public.asset_verifications (
    school_id, fixed_asset_id, verification_type, status,
    expected_location_id, observed_location_id,
    expected_custodian_id, observed_custodian_id,
    expected_serial_number, observed_serial_number,
    expected_asset_tag, observed_asset_tag,
    expected_condition, observed_condition,
    notes, verified_by
  ) values (
    v_asset.school_id, p_fixed_asset_id, p_verification_type,
    case when v_has_discrepancy then 'discrepancy' else 'verified' end,
    v_asset.location_id, p_observed_location_id,
    v_asset.custodian_id, p_observed_custodian_id,
    v_asset.serial_number, p_observed_serial_number,
    v_asset.asset_tag, p_observed_asset_tag,
    v_asset.condition, p_observed_condition,
    p_notes, auth.uid()
  ) returning id into v_verification_id;

  if p_observed_location_id is distinct from v_asset.location_id then
    insert into public.asset_verification_discrepancies
      (school_id, verification_id, discrepancy_type, expected_value, observed_value)
    values (
      v_asset.school_id, v_verification_id, 'location',
      (select name from public.asset_locations where id = v_asset.location_id),
      (select name from public.asset_locations where id = p_observed_location_id)
    );
  end if;

  if p_observed_custodian_id is distinct from v_asset.custodian_id then
    insert into public.asset_verification_discrepancies
      (school_id, verification_id, discrepancy_type, expected_value, observed_value)
    values (
      v_asset.school_id, v_verification_id, 'custodian',
      (select full_name from public.profiles where id = v_asset.custodian_id),
      (select full_name from public.profiles where id = p_observed_custodian_id)
    );
  end if;

  if coalesce(p_observed_serial_number, '') is distinct from coalesce(v_asset.serial_number, '') then
    insert into public.asset_verification_discrepancies
      (school_id, verification_id, discrepancy_type, expected_value, observed_value)
    values (v_asset.school_id, v_verification_id, 'serial_number', v_asset.serial_number, p_observed_serial_number);
  end if;

  if coalesce(p_observed_asset_tag, '') is distinct from coalesce(v_asset.asset_tag, '') then
    insert into public.asset_verification_discrepancies
      (school_id, verification_id, discrepancy_type, expected_value, observed_value)
    values (v_asset.school_id, v_verification_id, 'asset_tag', v_asset.asset_tag, p_observed_asset_tag);
  end if;

  if coalesce(p_observed_condition, '') is distinct from coalesce(v_asset.condition, '') then
    insert into public.asset_verification_discrepancies
      (school_id, verification_id, discrepancy_type, expected_value, observed_value)
    values (v_asset.school_id, v_verification_id, 'condition', v_asset.condition, p_observed_condition);
  end if;

  -- The asset's own current/condition reflect what was actually just observed.
  update public.fixed_assets
     set location_id  = coalesce(p_observed_location_id, location_id),
         custodian_id = p_observed_custodian_id,
         condition    = coalesce(p_observed_condition, condition)
   where id = p_fixed_asset_id;

  return v_verification_id;
end $$;

revoke all on function public.inventory_create_asset_verification(uuid, text, uuid, uuid, text, text, text, text) from public;
grant execute on function public.inventory_create_asset_verification(uuid, text, uuid, uuid, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';

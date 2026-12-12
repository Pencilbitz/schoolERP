-- 0102_inventory_users.sql

CREATE TABLE IF NOT EXISTS public.inventory_users (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    email text,
    phone text,
    password_hash text,
    role text NOT NULL,
    permissions text[],
    status text NOT NULL DEFAULT 'pending', -- pending, active, inactive
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_inventory_users_touch BEFORE UPDATE ON public.inventory_users
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

SELECT public.apply_tenant_rls('inventory_users', 'inventory');

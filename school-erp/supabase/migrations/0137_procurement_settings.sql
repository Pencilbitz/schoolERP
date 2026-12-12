-- 0099_procurement_settings.sql

-- 1. Auto-Numbering Settings
CREATE TABLE IF NOT EXISTS public.procurement_auto_numbering (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    entity_type text NOT NULL, -- 'PurchaseOrder', 'GoodsReceiptNote', 'Purchase', 'SaleOrder', etc.
    prefix text,
    starting_number integer NOT NULL DEFAULT 1001,
    number_length integer NOT NULL DEFAULT 4,
    separator text NOT NULL DEFAULT '-',
    is_system_generated boolean NOT NULL DEFAULT true,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, entity_type)
);

CREATE TRIGGER trg_procurement_auto_numbering_touch BEFORE UPDATE ON public.procurement_auto_numbering
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

SELECT public.apply_tenant_rls('procurement_auto_numbering', 'inventory');


-- 2. Approver Settings
CREATE TABLE IF NOT EXISTS public.procurement_approvers (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE, -- Uses auth.users or profiles depending on setup. Using auth.users here, can join with profiles for name.
    department_id uuid, -- Reference to a department table if it exists
    approval_type text NOT NULL, -- 'issue', 'purchase_order', 'quotation', 'requirement'
    min_amount numeric,
    max_amount numeric,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_procurement_approvers_touch BEFORE UPDATE ON public.procurement_approvers
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

SELECT public.apply_tenant_rls('procurement_approvers', 'inventory');


-- 3. Purchase Configuration Workflow
CREATE TABLE IF NOT EXISTS public.procurement_purchase_config (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    require_purchase_request boolean NOT NULL DEFAULT true,
    require_purchase_request_approval boolean NOT NULL DEFAULT true,
    require_quotation_request boolean NOT NULL DEFAULT true,
    require_quotation_request_approval boolean NOT NULL DEFAULT true,
    require_purchase_order boolean NOT NULL DEFAULT true,
    require_purchase_bill boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id)
);

CREATE TRIGGER trg_procurement_purchase_config_touch BEFORE UPDATE ON public.procurement_purchase_config
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

SELECT public.apply_tenant_rls('procurement_purchase_config', 'inventory');


-- 4. Transaction Date Controls
CREATE TABLE IF NOT EXISTS public.procurement_transaction_dates (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    transaction_type text NOT NULL, -- 'sales', 'issue', 'grn', 'transfer'
    no_limit boolean NOT NULL DEFAULT true,
    past_days integer NOT NULL DEFAULT 0,
    future_days integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, transaction_type)
);

CREATE TRIGGER trg_procurement_transaction_dates_touch BEFORE UPDATE ON public.procurement_transaction_dates
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

SELECT public.apply_tenant_rls('procurement_transaction_dates', 'inventory');

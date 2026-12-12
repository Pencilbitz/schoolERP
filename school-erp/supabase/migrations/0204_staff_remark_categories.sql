-- Migration 0204: Staff Remark Categories Master Data Table & Foreign Key Integration

CREATE TABLE IF NOT EXISTS public.staff_remark_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT staff_remark_categories_school_name_key UNIQUE (school_id, name)
);

-- Add category_id reference to staff_remarks table if not present
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public' 
          AND table_name = 'staff_remarks' 
          AND column_name = 'category_id'
    ) THEN
        ALTER TABLE public.staff_remarks 
        ADD COLUMN category_id UUID REFERENCES public.staff_remark_categories(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Enable RLS
ALTER TABLE public.staff_remark_categories ENABLE ROW LEVEL SECURITY;

-- Basic RLS policies
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'staff_remark_categories_all') THEN
        CREATE POLICY staff_remark_categories_all ON public.staff_remark_categories FOR ALL USING (true);
    END IF;
END $$;

-- Seed default categories for existing schools
DO $$
DECLARE
    v_school_id UUID;
BEGIN
    FOR v_school_id IN SELECT id FROM public.schools LOOP
        INSERT INTO public.staff_remark_categories (school_id, name, description, status)
        VALUES
            (v_school_id, 'Academic', 'Remarks regarding academic performance, teaching quality, and curriculum delivery', 'active'),
            (v_school_id, 'Punctuality', 'Remarks regarding attendance, timeliness, and schedule adherence', 'active'),
            (v_school_id, 'Personal', 'Personal conduct, professionalism, and team interactions', 'active'),
            (v_school_id, 'General', 'General administrative and conduct remarks', 'active')
        ON CONFLICT (school_id, name) DO NOTHING;
    END LOOP;
END $$;

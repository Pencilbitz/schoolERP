-- Migration 0202: Staff Groups and Staff Group Members

CREATE TABLE IF NOT EXISTS public.staff_groups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    group_name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT staff_groups_school_name_key UNIQUE (school_id, group_name)
);

CREATE TABLE IF NOT EXISTS public.staff_group_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    group_id UUID NOT NULL REFERENCES public.staff_groups(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT staff_group_members_unique UNIQUE (group_id, staff_id)
);

-- Enable RLS
ALTER TABLE public.staff_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_group_members ENABLE ROW LEVEL SECURITY;

-- Basic RLS policies
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'staff_groups_all') THEN
        CREATE POLICY staff_groups_all ON public.staff_groups FOR ALL USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'staff_group_members_all') THEN
        CREATE POLICY staff_group_members_all ON public.staff_group_members FOR ALL USING (true);
    END IF;
END $$;

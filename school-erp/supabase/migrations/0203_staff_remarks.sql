-- Migration 0203: Staff Remarks Module with Scoring, Categories, Tags, and Image Attachments

CREATE TABLE IF NOT EXISTS public.staff_remarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    remark_type TEXT NOT NULL DEFAULT 'general',
    category TEXT NOT NULL DEFAULT 'General',
    score INTEGER NOT NULL DEFAULT 5 CHECK (score >= 1 AND score <= 5),
    subject VARCHAR(40) NOT NULL,
    event_date DATE NOT NULL DEFAULT CURRENT_DATE,
    description TEXT,
    image_url TEXT,
    academic_year TEXT,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.staff_remark_tags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    remark_id UUID NOT NULL REFERENCES public.staff_remarks(id) ON DELETE CASCADE,
    staff_id UUID NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT staff_remark_tags_unique UNIQUE (remark_id, staff_id)
);

-- Enable RLS
ALTER TABLE public.staff_remarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_remark_tags ENABLE ROW LEVEL SECURITY;

-- Basic RLS policies
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'staff_remarks_all') THEN
        CREATE POLICY staff_remarks_all ON public.staff_remarks FOR ALL USING (true);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'staff_remark_tags_all') THEN
        CREATE POLICY staff_remark_tags_all ON public.staff_remark_tags FOR ALL USING (true);
    END IF;
END $$;

-- Seed 2 sample staff remarks if staff exist
DO $$
DECLARE
    v_school_id UUID;
    v_staff_id1 UUID;
    v_staff_id2 UUID;
BEGIN
    SELECT id INTO v_school_id FROM public.schools LIMIT 1;
    SELECT id INTO v_staff_id1 FROM public.staff ORDER BY first_name ASC LIMIT 1;
    SELECT id INTO v_staff_id2 FROM public.staff ORDER BY first_name DESC LIMIT 1;

    IF v_school_id IS NOT NULL AND v_staff_id1 IS NOT NULL THEN
        INSERT INTO public.staff_remarks (school_id, staff_id, remark_type, category, score, subject, event_date, description, image_url, academic_year)
        VALUES
        (
            v_school_id,
            v_staff_id1,
            'appreciation',
            'Academic',
            5,
            'Outstanding Exam Management',
            CURRENT_DATE - INTERVAL '2 days',
            'Demonstrated exemplary leadership and coordination during the term examinations.',
            'https://images.unsplash.com/photo-1577896851231-70ef18881754?w=500&auto=format&fit=crop&q=60',
            '2025-2026'
        )
        ON CONFLICT DO NOTHING;
    END IF;

    IF v_school_id IS NOT NULL AND v_staff_id2 IS NOT NULL AND v_staff_id2 <> v_staff_id1 THEN
        INSERT INTO public.staff_remarks (school_id, staff_id, remark_type, category, score, subject, event_date, description, image_url, academic_year)
        VALUES
        (
            v_school_id,
            v_staff_id2,
            'performance',
            'Punctuality',
            4,
            'Consistent Timely Attendance',
            CURRENT_DATE - INTERVAL '5 days',
            'Maintained excellent punctuality and complete class attendance records for the month.',
            NULL,
            '2025-2026'
        )
        ON CONFLICT DO NOTHING;
    END IF;
END $$;

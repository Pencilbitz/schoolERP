-- Create the saved_reports table
CREATE TABLE IF NOT EXISTS public.saved_reports (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  selected_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  filters JSONB NOT NULL DEFAULT '[]'::jsonb,
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- Enable Row Level Security
ALTER TABLE public.saved_reports ENABLE ROW LEVEL SECURITY;

-- Create policy for users to see only their own reports
CREATE POLICY "Users can view their own reports"
  ON public.saved_reports
  FOR SELECT
  USING (auth.uid() = created_by);

-- Create policy for users to insert their own reports
CREATE POLICY "Users can insert their own reports"
  ON public.saved_reports
  FOR INSERT
  WITH CHECK (auth.uid() = created_by);

-- Create policy for users to update their own reports
CREATE POLICY "Users can update their own reports"
  ON public.saved_reports
  FOR UPDATE
  USING (auth.uid() = created_by)
  WITH CHECK (auth.uid() = created_by);

-- Create policy for users to delete their own reports
CREATE POLICY "Users can delete their own reports"
  ON public.saved_reports
  FOR DELETE
  USING (auth.uid() = created_by);
  
-- Add an index for faster lookups by user
CREATE INDEX IF NOT EXISTS idx_saved_reports_created_by ON public.saved_reports (created_by);

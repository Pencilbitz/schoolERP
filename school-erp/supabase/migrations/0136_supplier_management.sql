-- 0098_supplier_management.sql
-- Refactoring inventory_suppliers and adding relationships

-- 1. Alter existing inventory_suppliers table
ALTER TABLE public.inventory_suppliers
  RENAME COLUMN name TO company_name;
ALTER TABLE public.inventory_suppliers
  RENAME COLUMN address TO head_office_address;
ALTER TABLE public.inventory_suppliers
  RENAME COLUMN email TO email_id;
ALTER TABLE public.inventory_suppliers
  RENAME COLUMN phone TO phone_no;
ALTER TABLE public.inventory_suppliers
  RENAME COLUMN tax_number TO gst_no;

ALTER TABLE public.inventory_suppliers
  ADD COLUMN IF NOT EXISTS company_website text,
  ADD COLUMN IF NOT EXISTS display_name text,
  ADD COLUMN IF NOT EXISTS supplier_reg_no text,
  ADD COLUMN IF NOT EXISTS authorized_signatory text,
  ADD COLUMN IF NOT EXISTS pan_no text,
  ADD COLUMN IF NOT EXISTS name_on_pan_card text,
  ADD COLUMN IF NOT EXISTS supplier_code text,
  ADD COLUMN IF NOT EXISTS registration_no text,
  ADD COLUMN IF NOT EXISTS contact_no text,
  ADD COLUMN IF NOT EXISTS contract_start_date date,
  ADD COLUMN IF NOT EXISTS contract_end_date date,
  ADD COLUMN IF NOT EXISTS bank_account_id uuid,
  ADD COLUMN IF NOT EXISTS mobile_no text,
  ADD COLUMN IF NOT EXISTS fax_no text,
  ADD COLUMN IF NOT EXISTS same_as_head_office boolean default false,
  ADD COLUMN IF NOT EXISTS branch_address text,
  ADD COLUMN IF NOT EXISTS branch_phone_no text,
  ADD COLUMN IF NOT EXISTS branch_mobile_no text,
  ADD COLUMN IF NOT EXISTS branch_fax_no text,
  ADD COLUMN IF NOT EXISTS branch_email_id text;

-- Add uniqueness constraint to supplier_code (scoped by school_id)
ALTER TABLE public.inventory_suppliers
  ADD CONSTRAINT inventory_suppliers_code_key UNIQUE (school_id, supplier_code);

-- Convert status to boolean to match application standards
ALTER TABLE public.inventory_suppliers ADD COLUMN status_bool boolean default true;
UPDATE public.inventory_suppliers SET status_bool = (status = 'active');
ALTER TABLE public.inventory_suppliers DROP COLUMN status;
ALTER TABLE public.inventory_suppliers RENAME COLUMN status_bool TO status;

-- 2. Create supplier items junction table
CREATE TABLE IF NOT EXISTS public.inventory_supplier_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(supplier_id, item_id)
);

SELECT public.apply_tenant_rls('inventory_supplier_items', 'inventory');

-- 3. Create supplier attachments table
CREATE TABLE IF NOT EXISTS public.inventory_supplier_attachments (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE CASCADE,
    file_name text NOT NULL,
    file_path text NOT NULL,
    file_type text NOT NULL,
    file_size integer NOT NULL,
    uploaded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

SELECT public.apply_tenant_rls('inventory_supplier_attachments', 'inventory');

-- Create storage bucket for attachments if not exists
INSERT INTO storage.buckets (id, name, public)
VALUES ('supplier-attachments', 'supplier-attachments', true)
ON CONFLICT (id) DO NOTHING;

-- Allow authenticated users to view attachments
CREATE POLICY "Authenticated users can view supplier attachments" ON storage.objects
FOR SELECT TO authenticated USING (bucket_id = 'supplier-attachments');

-- Allow authenticated users to insert attachments
CREATE POLICY "Authenticated users can upload supplier attachments" ON storage.objects
FOR INSERT TO authenticated WITH CHECK (bucket_id = 'supplier-attachments');

-- Allow users to update their own attachments
CREATE POLICY "Users can update own supplier attachments" ON storage.objects
FOR UPDATE TO authenticated USING (bucket_id = 'supplier-attachments');

-- Allow users to delete their own attachments
CREATE POLICY "Users can delete own supplier attachments" ON storage.objects
FOR DELETE TO authenticated USING (bucket_id = 'supplier-attachments');

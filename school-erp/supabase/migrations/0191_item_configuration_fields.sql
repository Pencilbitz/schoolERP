-- 0191_item_configuration_fields.sql
--
-- Renumbered from 0096 on 2026-08-28. It shared that number with
-- 0096_biometric_template_restore.sql, so Supabase recorded 0096 as applied and
-- this file never ran. Verified against the linked project: inventory_items has
-- neither `description` nor `show_online`, and the `inventory-images` bucket
-- does not exist.
--
-- Three features have therefore been dead since it was written:
--   * the Show online toggle (`toggleItemOnline`) updates a column that is not
--     there, so it errors on every click;
--   * the item description field has nowhere to save to;
--   * item image upload has no bucket to upload into.
--
-- G12 did not catch this because it looks for tables and views, and this
-- migration only adds columns and a bucket.

-- 1. Add new columns to inventory_items
ALTER TABLE public.inventory_items 
ADD COLUMN IF NOT EXISTS description TEXT,
ADD COLUMN IF NOT EXISTS show_online BOOLEAN NOT NULL DEFAULT false;

-- 2. Create the storage bucket for inventory images if it doesn't exist
INSERT INTO storage.buckets (id, name, public)
VALUES ('inventory-images', 'inventory-images', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Set up Storage RLS for inventory-images
-- Allow public read access to images
CREATE POLICY "Public Access" 
ON storage.objects FOR SELECT 
USING (bucket_id = 'inventory-images');

-- Allow authenticated users (staff) to upload/update/delete images
CREATE POLICY "Authenticated users can upload images" 
ON storage.objects FOR INSERT 
TO authenticated 
WITH CHECK (bucket_id = 'inventory-images');

CREATE POLICY "Authenticated users can update images" 
ON storage.objects FOR UPDATE 
TO authenticated 
USING (bucket_id = 'inventory-images');

CREATE POLICY "Authenticated users can delete images" 
ON storage.objects FOR DELETE 
TO authenticated 
USING (bucket_id = 'inventory-images');

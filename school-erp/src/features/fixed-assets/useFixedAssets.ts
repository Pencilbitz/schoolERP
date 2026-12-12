'use client';

import { useState, useEffect } from 'react';
import { likeOperand } from '@/lib/db/filter-text';
import { createClient } from '@/lib/supabase/client';

export type FixedAsset = {
  id: string;
  asset_code: string;
  asset_name: string;
  category_id: string;
  serial_number: string | null;
  asset_tag: string | null;
  purchase_date: string | null;
  purchase_cost: number | null;
  current_book_value: number | null;
  location_id: string | null;
  custodian_id: string | null;
  condition: string | null;
  status: string;
  category?: { name: string };
  location?: { name: string };
  custodian?: { full_name: string };
};

interface UseFixedAssetsProps {
  page: number;
  pageSize: number;
  globalSearch: string;
  filters: Record<string, string>;
}

export function useFixedAssets({ page, pageSize, globalSearch, filters }: UseFixedAssetsProps) {
  const [data, setData] = useState<FixedAsset[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let isMounted = true;
    const fetchAssets = async () => {
      setIsLoading(true);
      setError(null);
      try {
        const supabase = createClient();
        
        let query = supabase
          .from('fixed_assets')
          .select(`
            *,
            category:asset_categories(name),
            location:asset_locations(name),
            custodian:profiles(full_name)
          `, { count: 'exact' });

        // Apply Search
        if (globalSearch) {
          const like = likeOperand(globalSearch);
          query = query.or(
            `asset_code.ilike.${like},asset_name.ilike.${like},serial_number.ilike.${like},asset_tag.ilike.${like}`,
          );
        }

        // Apply Filters
        Object.entries(filters).forEach(([key, value]) => {
          if (value && value !== 'all') {
            query = query.eq(key, value);
          }
        });

        // Pagination
        const from = (page - 1) * pageSize;
        const to = from + pageSize - 1;
        query = query.order('created_at', { ascending: false }).range(from, to);

        const { data: result, error: fetchError, count } = await query;

        if (fetchError) throw fetchError;
        
        if (isMounted) {
          setData(result as any);
          if (count !== null) setTotalCount(count);
        }
      } catch (err: any) {
        if (isMounted) setError(err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    const debounceTimeout = setTimeout(fetchAssets, 300);
    return () => {
      isMounted = false;
      clearTimeout(debounceTimeout);
    };
  }, [page, pageSize, globalSearch, filters]);

  return { data, totalCount, isLoading, error };
}

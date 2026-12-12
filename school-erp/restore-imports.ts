import fs from 'fs';
import path from 'path';

const filesToFix = [
  'd:/school-erp/src/app/(dashboard)/inventory/grn/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-orders/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-request/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-returns/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/quotations/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/purchase-return/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/purchase-tax/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/requisition/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/supplier/client-page.tsx'
];

const importBlock = `
import { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import { 
  RefreshCw, Plus, Filter, Search, Download, Printer, FileText, ArrowLeft, Calendar,
  MoreVertical, X, ChevronLeft, ChevronRight, Eye, Edit, Trash2, CheckCircle, FileOutput, Share2
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
`;

for (const file of filesToFix) {
  if (fs.existsSync(file)) {
    let content = fs.readFileSync(file, 'utf8');
    
    // Check if useState is missing
    if (!content.includes('import { useState')) {
      // Find where to insert (after 'use client';)
      content = content.replace(/'use client';\r?\n/, "'use client';\n" + importBlock);
      fs.writeFileSync(file, content, 'utf8');
      console.log('Restored imports in', file);
    }
  }
}

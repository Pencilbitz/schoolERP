import fs from 'fs';

const filesToFix = [
  'd:/school-erp/src/app/(dashboard)/inventory/reports/supplier/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/requisition/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/purchase-return/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/reports/purchase-order/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/quotations/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-returns/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-request/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/purchase-orders/client-page.tsx',
  'd:/school-erp/src/app/(dashboard)/inventory/grn/client-page.tsx'
];

for (const file of filesToFix) {
  if (fs.existsSync(file)) {
    const content = fs.readFileSync(file, 'utf8');
    const newContent = content.replace(/query\.eq\('status', activeStatus\);/g, "query.eq('status', activeStatus as any);");
    if (content !== newContent) {
      fs.writeFileSync(file, newContent, 'utf8');
      console.log('Fixed', file);
    }
  }
}

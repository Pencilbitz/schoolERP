const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const env = fs.readFileSync('.env.local', 'utf8');
const urlMatch = env.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);
const keyMatch = env.match(/NEXT_PUBLIC_SUPABASE_ANON_KEY=(.*)/);
const supabase = createClient(urlMatch[1].trim(), keyMatch[1].trim());

async function run() {
  const { data, error } = await supabase
        .from('inventory_purchase_bills')
        .select(`
          id, bill_number, supplier_invoice_number, bill_date,
          subtotal, tax, discount, total, status,
          supplier:inventory_suppliers(id, company_name),
          po:inventory_purchase_orders(id, store_id, status, inventory_stores(id, name)),
          items:inventory_purchase_bill_items(
            id, quantity,
            item:inventory_items(id, name, category:inventory_categories(id, name))
          )
        `).limit(1);
  console.log('Error:', error);
  console.log('Data:', data);
}
run();

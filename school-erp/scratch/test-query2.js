const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const env = fs.readFileSync('.env.local', 'utf8');
const urlMatch = env.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);
const keyMatch = env.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);
const supabase = createClient(urlMatch[1].trim(), keyMatch[1].trim());

async function run() {
  const { data, error } = await supabase
        .from('inventory_purchase_returns')
        .select(`
          id, return_number, created_at, reason, status,
          supplier:inventory_suppliers(id, company_name),
          store:inventory_stores(id, name),
          items:inventory_purchase_return_items(
            id, returned_quantity, unit_price,
            item:inventory_items(id, name, category:inventory_categories(id, name), sub_category_id)
          ),
          purchase_order:inventory_purchase_orders(id, order_number)
        `);
  console.log('Error:', error);
  console.log('Data count:', data ? data.length : 0);
}
run();

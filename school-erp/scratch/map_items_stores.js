const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');

const env = fs.readFileSync('.env.local', 'utf8');
const urlMatch = env.match(/NEXT_PUBLIC_SUPABASE_URL=(.*)/);
const keyMatch = env.match(/SUPABASE_SERVICE_ROLE_KEY=(.*)/);

if (!urlMatch || !keyMatch) {
  console.error("Missing credentials");
  process.exit(1);
}

const supabase = createClient(urlMatch[1].trim(), keyMatch[1].trim());

async function run() {
  const { data: schools } = await supabase.from('schools').select('id');
  
  for (const school of schools) {
    const { data: items } = await supabase.from('inventory_items').select('id').eq('school_id', school.id);
    const { data: stores } = await supabase.from('inventory_stores').select('id').eq('school_id', school.id);
    
    if (items && stores) {
      const mappings = [];
      for (const item of items) {
        for (const store of stores) {
          mappings.push({
            school_id: school.id,
            item_id: item.id,
            store_id: store.id,
            opening_qty: 0,
            reorder_level: 10,
            is_active: true
          });
        }
      }
      
      if (mappings.length > 0) {
        // Upsert to ignore duplicates
        const { error } = await supabase.from('inventory_item_stores').upsert(mappings, { onConflict: 'item_id, store_id' });
        if (error) console.error("Error mapping:", error.message);
        else console.log(`Mapped ${mappings.length} items to stores for school ${school.id}`);
      }
    }
  }
}
run();

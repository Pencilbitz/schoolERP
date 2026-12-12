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

async function seed() {
  console.log("Fetching schools...");
  const { data: schools } = await supabase.from('schools').select('id');
  if (!schools || schools.length === 0) {
    console.error("No schools found.");
    return;
  }

  // Optional: Clean up existing dummy data first
  // It's safer to just wipe and re-insert for clean state.
  console.log("Cleaning up old dummy data...");
  await supabase.from('inventory_purchase_returns').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_purchase_bills').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_purchase_grns').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_purchase_orders').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_quotations').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_purchase_requests').delete().neq('id', '00000000-0000-0000-0000-000000000000');
  await supabase.from('inventory_stores').delete().like('code', 'ST-%');
  await supabase.from('inventory_suppliers').delete().like('supplier_reg_no', 'SUP-%');

  for (const school of schools) {
    const school_id = school.id;
    console.log(`\n--- Seeding 10 records for school_id: ${school_id} ---`);

    // Insert 2 Suppliers
    const { data: suppliers, error: supErr } = await supabase.from('inventory_suppliers').insert([
      { school_id, company_name: "Acme Supplies Ltd", email_id: "contact@acme.com", phone_no: "1234567891", status: true, supplier_reg_no: `SUP-${Date.now()}-1` },
      { school_id, company_name: "Global Hardware Co", email_id: "sales@global.com", phone_no: "0987654322", status: true, supplier_reg_no: `SUP-${Date.now()}-2` },
    ]).select('id');
    if (supErr) { console.error("Supplier error", supErr); continue; }
    const sup1 = suppliers[0].id;
    const sup2 = suppliers[1].id;

    // Insert 2 Stores
    const { data: stores, error: errStores } = await supabase.from('inventory_stores').insert([
      { school_id, code: "ST-" + Date.now() + "1", name: "Main Warehouse", location: "Block A", is_active: true },
      { school_id, code: "ST-" + Date.now() + "2", name: "Stationery Store", location: "Block B", is_active: true }
    ]).select('id');
    if (errStores) { console.error("Store error:", errStores); continue; }
    const store1 = stores[0].id;
    const store2 = stores[1].id;

    const ts = Date.now().toString().slice(-5);

    // Array of statuses
    const statusesPR = ["pending", "approved", "rejected", "fulfilled", "draft", "pending", "approved", "fulfilled", "draft", "approved"];
    const statusesQT = ["pending", "approved", "rejected", "approved", "draft", "approved", "pending", "approved", "rejected", "approved"];
    const statusesPO = ["completed", "pending_approval", "cancelled", "approved", "draft", "approved", "completed", "pending_approval", "draft", "approved"];
    const statusesGRN = ["processed", "processed", "draft", "cancelled", "processed", "processed", "draft", "processed", "processed", "cancelled"];
    const statusesBill = ["paid", "pending_payment", "partially_paid", "pending_payment", "draft", "paid", "pending_payment", "paid", "partially_paid", "draft"];
    const statusesRet = ["processed", "draft", "draft", "processed", "cancelled", "processed", "draft", "cancelled", "processed", "draft"];

    // 10 PRs
    const prs = [];
    for(let i=1; i<=10; i++) {
      prs.push({ school_id, store_id: i%2===0 ? store2 : store1, code: `PR-${ts}-00${i}`, requested_by: "User", status: statusesPR[i-1] });
    }
    await supabase.from('inventory_purchase_requests').insert(prs);

    // 10 QTs
    const qts = [];
    for(let i=1; i<=10; i++) {
      qts.push({ school_id, supplier_id: i%2===0 ? sup2 : sup1, quotation_number: `QT-${ts}-00${i}`, valid_until: "2026-12-31", subtotal: i*1000, tax: i*100, total: i*1100, status: statusesQT[i-1] });
    }
    await supabase.from('inventory_quotations').insert(qts);

    // 10 POs
    const pos = [];
    for(let i=1; i<=10; i++) {
      pos.push({ school_id, supplier_id: i%2===0 ? sup2 : sup1, store_id: i%2===0 ? store2 : store1, order_number: `PO-${ts}-00${i}`, expected_delivery_date: `2026-08-${10+i}`, total: i*1100, status: statusesPO[i-1] });
    }
    const { data: poRes, error: poErr } = await supabase.from('inventory_purchase_orders').insert(pos).select('id');
    if (poErr) console.error("PO Error:", poErr);
    
    // 10 GRNs
    const grns = [];
    for(let i=1; i<=10; i++) {
      grns.push({ school_id, supplier_id: i%2===0 ? sup2 : sup1, store_id: i%2===0 ? store2 : store1, purchase_order_id: poRes[i-1].id, grn_number: `GRN-${ts}-00${i}`, supplier_challan_number: `CH-100${i}`, status: statusesGRN[i-1] });
    }
    await supabase.from('inventory_purchase_grns').insert(grns);

    // 10 Bills
    const bills = [];
    for(let i=1; i<=10; i++) {
      bills.push({ school_id, supplier_id: i%2===0 ? sup2 : sup1, purchase_order_id: poRes[i-1].id, bill_number: `BILL-${ts}-00${i}`, supplier_invoice_number: `INV-100${i}`, bill_date: `2026-08-${10+i}`, due_date: `2026-09-${10+i}`, total: i*1100, status: statusesBill[i-1] });
    }
    await supabase.from('inventory_purchase_bills').insert(bills);

    // 10 Returns
    const returns = [];
    for(let i=1; i<=10; i++) {
      returns.push({ school_id, supplier_id: i%2===0 ? sup2 : sup1, store_id: i%2===0 ? store2 : store1, purchase_order_id: poRes[i-1].id, return_number: `RET-${ts}-00${i}`, reason: "Issue " + i, status: statusesRet[i-1] });
    }
    await supabase.from('inventory_purchase_returns').insert(returns);
  }

  console.log("\nDone seeding 10 dummy data per table for all schools!");
}

seed();

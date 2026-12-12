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

  for (const school of schools) {
    const school_id = school.id;
    console.log(`\n--- Seeding for school_id: ${school_id} ---`);

  // Fetch or insert suppliers
  let { data: suppliers } = await supabase.from('inventory_suppliers').select('id').limit(2);
  if (!suppliers || suppliers.length < 2) {
    const res = await supabase.from('inventory_suppliers').insert([
      { school_id, company_name: "Acme Supplies Ltd 2", email_id: "contact2@acme.com", phone_no: "1234567891", status: true, supplier_reg_no: "SUP-003" },
      { school_id, company_name: "Global Hardware Co 2", email_id: "sales2@global.com", phone_no: "0987654322", status: true, supplier_reg_no: "SUP-004" },
    ]).select('id');
    suppliers = res.data;
  }
  const sup1 = suppliers[0].id;
  const sup2 = suppliers[1].id;

  // Insert Stores
  const { data: stores, error: errStores } = await supabase.from('inventory_stores').insert([
    { school_id, code: "ST-" + Date.now(), name: "Main Warehouse", location: "Block A", is_active: true },
    { school_id, code: "ST-" + (Date.now()+1), name: "Stationery Store", location: "Block B", is_active: true }
  ]).select('id');
  
  if (errStores) { console.error("Error stores:", errStores); return; }
  const store1 = stores[0].id;
  const store2 = stores[1].id;

  const ts = Date.now().toString().slice(-4);

  console.log("Seeding Purchase Requests...");
  await supabase.from('inventory_purchase_requests').insert([
    { school_id, store_id: store1, code: `PR-${ts}-001`, requested_by: "John Doe", status: "pending", notes: "Urgent supplies" },
    { school_id, store_id: store2, code: `PR-${ts}-002`, requested_by: "Jane Smith", status: "approved", decided_by: "Admin" },
    { school_id, store_id: store1, code: `PR-${ts}-003`, requested_by: "Bob Wilson", status: "rejected", decided_by: "Admin" },
    { school_id, store_id: store2, code: `PR-${ts}-004`, requested_by: "Alice Brown", status: "fulfilled", decided_by: "Admin" },
    { school_id, store_id: store1, code: `PR-${ts}-005`, requested_by: "John Doe", status: "draft" }
  ]);

  console.log("Seeding Quotations...");
  await supabase.from('inventory_quotations').insert([
    { school_id, supplier_id: sup1, quotation_number: `QT-${ts}-001`, valid_until: "2026-12-31", subtotal: 5000, tax: 500, total: 5500, status: "pending" },
    { school_id, supplier_id: sup2, quotation_number: `QT-${ts}-002`, valid_until: "2026-12-31", subtotal: 12000, tax: 1200, total: 13200, status: "approved" },
    { school_id, supplier_id: sup1, quotation_number: `QT-${ts}-003`, valid_until: "2026-10-15", subtotal: 3000, tax: 300, total: 3300, status: "rejected" },
    { school_id, supplier_id: sup2, quotation_number: `QT-${ts}-004`, valid_until: "2026-11-20", subtotal: 8000, tax: 800, total: 8800, status: "approved" },
    { school_id, supplier_id: sup1, quotation_number: `QT-${ts}-005`, valid_until: "2026-09-30", subtotal: 1500, tax: 150, total: 1650, status: "draft" }
  ]);

  console.log("Seeding Purchase Orders...");
  const { data: pos, error: poErr } = await supabase.from('inventory_purchase_orders').insert([
    { school_id, supplier_id: sup1, store_id: store1, order_number: `PO-${ts}-001`, expected_delivery_date: "2026-08-10", total: 5500, status: "approved" },
    { school_id, supplier_id: sup2, store_id: store2, order_number: `PO-${ts}-002`, expected_delivery_date: "2026-08-15", total: 13200, status: "pending_approval" },
    { school_id, supplier_id: sup1, store_id: store1, order_number: `PO-${ts}-003`, expected_delivery_date: "2026-08-20", total: 3300, status: "draft" },
    { school_id, supplier_id: sup2, store_id: store2, order_number: `PO-${ts}-004`, expected_delivery_date: "2026-08-22", total: 8800, status: "approved" },
    { school_id, supplier_id: sup1, store_id: store1, order_number: `PO-${ts}-005`, expected_delivery_date: "2026-08-25", total: 1650, status: "draft" }
  ]).select();

  if (poErr) console.error("PO Error:", poErr);
  const po1 = pos?.[0]?.id;
  const po2 = pos?.[1]?.id;

  console.log("Seeding GRN...");
  const { data: grns, error: grnErr } = await supabase.from('inventory_purchase_grns').insert([
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, grn_number: `GRN-${ts}-001`, supplier_challan_number: "CH-1001", status: "processed" },
    { school_id, supplier_id: sup2, store_id: store2, purchase_order_id: po2, grn_number: `GRN-${ts}-002`, supplier_challan_number: "CH-1002", status: "processed" },
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, grn_number: `GRN-${ts}-003`, supplier_challan_number: "CH-1003", status: "draft" },
    { school_id, supplier_id: sup2, store_id: store2, purchase_order_id: po2, grn_number: `GRN-${ts}-004`, supplier_challan_number: "CH-1004", status: "cancelled" },
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, grn_number: `GRN-${ts}-005`, supplier_challan_number: "CH-1005", status: "processed" }
  ]).select();

  if (grnErr) console.error("GRN Error:", grnErr);

  console.log("Seeding Bills...");
  await supabase.from('inventory_purchase_bills').insert([
    { school_id, supplier_id: sup1, purchase_order_id: po1, bill_number: `BILL-${ts}-001`, supplier_invoice_number: "INV-1001", bill_date: "2026-08-15", due_date: "2026-09-15", total: 5500, status: "paid" },
    { school_id, supplier_id: sup2, purchase_order_id: po2, bill_number: `BILL-${ts}-002`, supplier_invoice_number: "INV-1002", bill_date: "2026-08-16", due_date: "2026-09-16", total: 13200, status: "pending_payment" },
    { school_id, supplier_id: sup1, bill_number: `BILL-${ts}-003`, supplier_invoice_number: "INV-1003", bill_date: "2026-08-18", due_date: "2026-09-18", total: 3300, status: "partially_paid" },
    { school_id, supplier_id: sup2, bill_number: `BILL-${ts}-004`, supplier_invoice_number: "INV-1004", bill_date: "2026-08-20", due_date: "2026-09-20", total: 8800, status: "pending_payment" },
    { school_id, supplier_id: sup1, bill_number: `BILL-${ts}-005`, supplier_invoice_number: "INV-1005", bill_date: "2026-08-22", due_date: "2026-09-22", total: 1650, status: "draft" }
  ]);

  console.log("Seeding Returns...");
  await supabase.from('inventory_purchase_returns').insert([
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, return_number: `RET-${ts}-001`, reason: "Damaged goods", status: "processed" },
    { school_id, supplier_id: sup2, store_id: store2, purchase_order_id: po2, return_number: `RET-${ts}-002`, reason: "Wrong item delivered", status: "draft" },
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, return_number: `RET-${ts}-003`, reason: "Excess quantity", status: "draft" },
    { school_id, supplier_id: sup2, store_id: store2, purchase_order_id: po2, return_number: `RET-${ts}-004`, reason: "Expired product", status: "processed" },
    { school_id, supplier_id: sup1, store_id: store1, purchase_order_id: po1, return_number: `RET-${ts}-005`, reason: "Quality issues", status: "cancelled" }
  ]);
  }

  console.log("\nDone seeding dummy data for all schools!");
}

seed();

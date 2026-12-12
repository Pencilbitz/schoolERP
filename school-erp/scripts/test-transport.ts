import { createClient } from '@supabase/supabase-js';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Parse .env manually
try {
  const envPath = path.resolve(process.cwd(), '.env');
  const envContent = fs.readFileSync(envPath, 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const splitIndex = trimmed.indexOf('=');
    if (splitIndex === -1) continue;
    const key = trimmed.substring(0, splitIndex).trim();
    const value = trimmed.substring(splitIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    process.env[key] = value;
  }
} catch (e) {
  console.error('Could not load .env file:', e);
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!supabaseUrl || !supabaseKey) {
  console.error('Missing Supabase credentials in process.env');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: false }
});

async function runTests() {
  console.log('--- Testing Transport Schema & Queries ---');
  
  // 1. Verify vehicles and routes
  const { data: vehicles, error: vErr } = await supabase.from('transport_vehicles').select('id, registration_no').limit(1);
  if (vErr) {
    console.error('X Failed to query transport_vehicles:', vErr.message);
  } else {
    console.log('✓ Successfully queried transport_vehicles. Count:', vehicles?.length);
  }

  const { data: routes, error: rErr } = await supabase.from('transport_routes').select('id, name').limit(1);
  if (rErr) {
    console.error('X Failed to query transport_routes:', rErr.message);
  } else {
    console.log('✓ Successfully queried transport_routes. Count:', routes?.length);
  }

  // 2. Verify new extensions tables from 0182
  const { data: services, error: sErr } = await supabase.from('transport_services').select('id, name').limit(1);
  if (sErr) {
    console.error('X Failed to query transport_services:', sErr.message);
  } else {
    console.log('✓ Successfully queried transport_services. Count:', services?.length);
  }

  const { data: serviceStops, error: ssErr } = await supabase.from('transport_service_stops').select('id').limit(1);
  if (ssErr) {
    console.error('X Failed to query transport_service_stops:', ssErr.message);
  } else {
    console.log('✓ Successfully queried transport_service_stops. Count:', serviceStops?.length);
  }

  const { data: compliance, error: cErr } = await supabase.from('transport_compliance_documents').select('id').limit(1);
  if (cErr) {
    console.error('X Failed to query transport_compliance_documents:', cErr.message);
  } else {
    console.log('✓ Successfully queried transport_compliance_documents. Count:', compliance?.length);
  }

  const { data: slabs, error: slErr } = await supabase.from('transport_fee_slabs').select('id').limit(1);
  if (slErr) {
    console.error('X Failed to query transport_fee_slabs:', slErr.message);
  } else {
    console.log('✓ Successfully queried transport_fee_slabs. Count:', slabs?.length);
  }

  const { data: trips, error: tErr } = await supabase.from('transport_trips').select('id').limit(1);
  if (tErr) {
    console.error('X Failed to query transport_trips:', tErr.message);
  } else {
    console.log('✓ Successfully queried transport_trips. Count:', trips?.length);
  }

  const { data: attendance, error: aErr } = await supabase.from('transport_attendance').select('id').limit(1);
  if (aErr) {
    console.error('X Failed to query transport_attendance:', aErr.message);
  } else {
    console.log('✓ Successfully queried transport_attendance. Count:', attendance?.length);
  }

  const { data: alerts, error: alErr } = await supabase.from('transport_missed_pickup_alerts').select('id').limit(1);
  if (alErr) {
    console.error('X Failed to query transport_missed_pickup_alerts:', alErr.message);
  } else {
    console.log('✓ Successfully queried transport_missed_pickup_alerts. Count:', alerts?.length);
  }

  console.log('--- Transport tests completed ---');
}

runTests();
